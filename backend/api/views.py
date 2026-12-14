"""REST 接口（前后端分离 · 纯 JSON API）

接口清单（与原 TS 后端契约一致）：
  GET    /api/health          健康检查
  GET    /api/scan            扫描状态 + 最近任务 + 数据源熔断状态
  POST   /api/scan            启动扫描
  DELETE /api/scan            停止扫描
  GET    /api/signals         信号榜单（可按 runId/type/minScore/sort/limit 过滤）
  GET    /api/analysis        个股缠论分析（60s 缓存）
  GET    /api/stock/search    代码/名称模糊搜索
"""
import json
import re
import threading
from datetime import datetime, timezone as _tz

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt

from api.models import ScanRun, Signal, Stock
from api.services.advice import build_advice
from api.services.chanlun import run_chanlun, synthesize_weekly, weekly_context
from api.services.market import fetch_klines, source_status
from api.services.scanner import get_scan_state, is_running, request_stop, start_scan


def _iso(dt):
    """Django datetime → JS 兼容 ISO 字符串（毫秒 + Z）"""
    if dt is None:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(_tz.utc)
    return dt.strftime('%Y-%m-%dT%H:%M:%S.') + f'{dt.microsecond // 1000:03d}' + 'Z'


def _error(msg, status):
    return AsciiJsonResponse({'error': msg}, status=status)


class AsciiJsonResponse(JsonResponse):
    """中文直接输出的 JSON 响应（提升 API 可读性，浏览器解析行为不变）"""

    def __init__(self, data, **kwargs):
        kwargs.setdefault('json_dumps_params', {'ensure_ascii': False})
        super().__init__(data, **kwargs)


# ------------------------------------------------------------------
# 健康检查
# ------------------------------------------------------------------

@csrf_exempt
def health(request):
    return AsciiJsonResponse({'ok': True, 'service': 'chanlun-server',
                         'time': datetime.now(_tz.utc).strftime('%Y-%m-%dT%H:%M:%S.') + f'{datetime.now(_tz.utc).microsecond // 1000:03d}Z'})


# ------------------------------------------------------------------
# 扫描任务
# ------------------------------------------------------------------

@csrf_exempt
def scan(request):
    if request.method == 'GET':
        state = get_scan_state()
        runs = ScanRun.objects.order_by('-created_at')[:8]
        return AsciiJsonResponse({
            'current': {**state, 'running': is_running()},
            'lastRuns': [_run_row(r) for r in runs],
            'sources': source_status(),
        })

    if request.method == 'POST':
        try:
            body = json.loads(request.body or b'{}')
        except json.JSONDecodeError:
            body = {}
        if not isinstance(body, dict):
            body = {}
        params = {
            'pool': body.get('pool') if body.get('pool') in ('all', 'main', 'growth', 'custom') else 'all',
            'customCodes': body.get('customCodes') if isinstance(body.get('customCodes'), str) else '',
            'buy1': bool(body.get('buy1')),
            'buy2': bool(body.get('buy2')),
            'buy3': bool(body.get('buy3')),
            'score': bool(body.get('score')),
            'minScore': max(0, min(100, body.get('minScore'))) if isinstance(body.get('minScore'), (int, float)) else 30,
            'excludeST': body.get('excludeST') is not False,
            'minBars': max(60, min(320, body.get('minBars'))) if isinstance(body.get('minBars'), (int, float)) else 90,
        }
        if not (params['buy1'] or params['buy2'] or params['buy3'] or params['score']):
            return AsciiJsonResponse({'ok': False, 'message': '请至少选择一种选股策略'}, status=400)
        if params['pool'] == 'custom' and not (params['customCodes'] or '').strip():
            return AsciiJsonResponse({'ok': False, 'message': '自定义股票池需输入代码'}, status=400)
        r = start_scan(params)
        return AsciiJsonResponse(r, status=200 if r.get('ok') else 409)

    if request.method == 'DELETE':
        if not is_running():
            return AsciiJsonResponse({'ok': False, 'message': '当前没有运行中的扫描'})
        request_stop()
        return AsciiJsonResponse({'ok': True, 'message': '已发送停止指令'})

    return AsciiJsonResponse({'error': 'method not allowed'}, status=405)


def _run_row(r: ScanRun):
    return {
        'id': r.id,
        'status': r.status,
        'pool': r.pool,
        'params': r.params,
        'total': r.total,
        'processed': r.processed,
        'okCount': r.ok_count,
        'failCount': r.fail_count,
        'signalCount': r.signal_count,
        'error': r.error,
        'startedAt': _iso(r.started_at),
        'finishedAt': _iso(r.finished_at),
        'createdAt': _iso(r.created_at),
    }


# ------------------------------------------------------------------
# 信号榜单
# ------------------------------------------------------------------

@csrf_exempt
def signals(request):
    try:
        sp = request.GET
        type_filter = sp.get('type', 'ALL')
        min_score = float(sp.get('minScore') or 0) or 0
        sort = 'date' if sp.get('sort') == 'date' else 'score'
        try:
            limit = min(int(sp.get('limit') or 100), 300)
        except ValueError:
            limit = 100

        run_id = sp.get('runId') or None
        if not run_id:
            latest = ScanRun.objects.filter(status__in=['done', 'running', 'cancelled']).order_by('-created_at').first()
            if latest is None:
                return AsciiJsonResponse({'signals': [], 'run': None})
            run_id = latest.id
        run = ScanRun.objects.filter(id=run_id).first()

        qs = Signal.objects.filter(run_id=run_id, score__gte=min_score)
        if type_filter != 'ALL':
            qs = qs.filter(types__contains=type_filter)
        if sort == 'score':
            qs = qs.order_by('-score', '-signal_date')
        else:
            qs = qs.order_by('-signal_date', '-score')
        rows = qs[:limit]

        return AsciiJsonResponse({
            'run': _run_row(run) if run else None,
            'signals': [_signal_row(s) for s in rows],
        })
    except Exception as e:  # noqa: BLE001
        return _error(str(e), 500)


def _signal_row(s: Signal):
    return {
        'id': s.id,
        'runId': s.run_id,
        'code': s.code,
        'name': s.name,
        'mainType': s.main_type,
        'types': json.loads(s.types),
        'score': s.score,
        'price': s.price,
        'changePct': s.change_pct,
        'signalDate': s.signal_date,
        'detail': json.loads(s.detail),
        'createdAt': _iso(s.created_at),
    }


# ------------------------------------------------------------------
# 个股缠论分析（60s 进程内缓存）
# ------------------------------------------------------------------

_CACHE_TTL = 60_000
_analysis_cache: dict = {}
_cache_lock = threading.Lock()

_PERIODS = {
    'daily': {'klinePeriod': 'daily', 'lmt': 320},
    'weekly': {'klinePeriod': 'weekly', 'lmt': 520},
    'min30': {'klinePeriod': 'min30', 'lmt': 480},
}


@csrf_exempt
def analysis(request):
    sp = request.GET
    code = (sp.get('code') or '').strip()
    period = sp.get('period') or 'daily'
    if not re.match(r'^\d{6}$', code):
        return _error('股票代码不合法', 400)
    if period not in _PERIODS:
        return _error('不支持的周期', 400)

    stock = Stock.objects.filter(code=code).first()
    market = stock.market if stock else (1 if re.match(r'^(6|9)', code) else 0)
    name = stock.name if stock else code

    cache_key = f'{code}:{period}'
    now_ms = int(datetime.now(_tz.utc).timestamp() * 1000)
    with _cache_lock:
        cached = _analysis_cache.get(cache_key)
    if cached and now_ms - cached['at'] < _CACHE_TTL:
        return AsciiJsonResponse({**cached['data'], 'stock': {'code': code, 'name': name, 'market': market}})

    conf = _PERIODS[period]
    kline_period = conf['klinePeriod']
    lmt = conf['lmt']
    weekly = None

    try:
        if kline_period == 'weekly':
            daily = fetch_klines(code, market, 'daily', lmt=lmt, prefer='eastmoney')
            bars = synthesize_weekly(daily)
        else:
            bars = fetch_klines(code, market, kline_period, lmt=lmt, prefer='eastmoney')
    except Exception as e:  # noqa: BLE001
        return _error(f'K线拉取失败：{e}', 502)

    if len(bars) < 30:
        return _error(f'K线数据不足（仅{len(bars)}根）', 422)

    r = run_chanlun(bars)
    if r is None:
        return _error('缠论结构计算失败', 422)

    if period == 'daily':
        # 多级联立：由更长日线合成周线判定方向
        try:
            longer = fetch_klines(code, market, 'daily', lmt=520, prefer='eastmoney')
            weekly = weekly_context(synthesize_weekly(longer if len(longer) > len(bars) else bars))
        except Exception:  # noqa: BLE001
            weekly = weekly_context(synthesize_weekly(bars))

    last_close = bars[-1]['close']
    prev_close = bars[-2]['close'] if len(bars) > 1 else last_close
    data = {
        'stock': {'code': code, 'name': name, 'market': market},
        'period': period,
        'klines': bars,
        'merged': r['merged'],
        'fractals': r['fractals'],
        'bis': r['bis'],
        'segs': r['segs'],
        'pivots': r['pivots'],
        'points': r['points'],
        'macd': r['macd'],
        'summary': r['summary'],
        'weeklyContext': weekly,
        'lastClose': last_close,
        'changePct': ((last_close - prev_close) / prev_close) * 100 if prev_close > 0 else 0,
    }
    try:
        data['advice'] = build_advice(data)
    except Exception:  # noqa: BLE001 — 建议失败不应影响结构展示
        data['advice'] = None
    with _cache_lock:
        _analysis_cache[cache_key] = {'at': now_ms, 'data': data}
    return AsciiJsonResponse(data)


# ------------------------------------------------------------------
# 股票搜索
# ------------------------------------------------------------------

@csrf_exempt
def stock_search(request):
    try:
        q = (request.GET.get('q') or '').strip()
        if not q:
            return AsciiJsonResponse({'stocks': []})
        from django.db.models import Q
        stocks = Stock.objects.filter(Q(code__startswith=q) | Q(name__contains=q)).order_by('code')[:20]
        return AsciiJsonResponse({'stocks': [
            {'code': s.code, 'name': s.name, 'market': s.market, 'industry': s.industry, 'updatedAt': _iso(s.updated_at)}
            for s in stocks
        ]})
    except Exception as e:  # noqa: BLE001
        return _error(str(e), 500)
