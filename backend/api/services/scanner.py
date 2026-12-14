"""
多级联立选股引擎 · Python 实现（与 TS 版 engine.ts 等价移植）

评级体系（多级联立）：
 - 周线（由日线合成）：判定大级别方向，作为约束与加分项
 - 日线：主信号层，识别一买/二买/三买与背驰
 - 30分钟：详情页按需拉取，用于次级别精确确认

并发模型：10 个工作线程共享游标取任务，Limiter(10) 限制同时拉取K线的并发；
GIL 对 IO 密集型拉取影响很小，CPU 段为轻量计算，整体吞吐与 TS 版同量级。
"""

import json
import random
import re
import threading
import time
import uuid

from .chanlun import js_round, run_chanlun, synthesize_weekly, weekly_context
from .market import Limiter, fetch_klines, fetch_stock_list


def _now_ms() -> int:
    return int(time.time() * 1000)


def _gen_id() -> str:
    return 'c' + uuid.uuid4().hex[:24]


class CancelledError(Exception):
    pass


# ------------------------------------------------------------------
# 扫描状态（进程内单例）
# ------------------------------------------------------------------

_state_lock = threading.Lock()
_state = {
    'runId': None,
    'status': 'idle',
    'phase': '',
    'params': None,
    'total': 0,
    'processed': 0,
    'okCount': 0,
    'failCount': 0,
    'found': 0,
    'startedAt': None,
    'finishedAt': None,
    'error': None,
    'abort': False,
}


def get_scan_state():
    with _state_lock:
        s = {k: v for k, v in _state.items() if k != 'abort'}
    return s


def is_running() -> bool:
    return _state['status'] in ('running', 'preparing')


def request_stop():
    _state['abort'] = True


def _set_state(**kwargs):
    with _state_lock:
        _state.update(kwargs)


# ------------------------------------------------------------------
# 股票池
# ------------------------------------------------------------------

def ensure_pool(params):
    """确保股票列表已入库（24h缓存），返回筛选后的股票池"""
    from api.models import Stock

    now = _now_ms()
    count = Stock.objects.count()
    stock_list = []
    if count == 0:
        fetched = fetch_stock_list()
        if not fetched:
            raise RuntimeError('股票列表拉取失败')
        # 分批入库（空表直接插入）
        _bulk_insert_stocks(fetched)
        stock_list = fetched
    else:
        rows = list(Stock.objects.all().order_by('code'))
        stock_list = [{'code': r.code, 'name': r.name, 'market': r.market, 'industry': r.industry} for r in rows]
        # 后台静默刷新（不阻塞扫描）：清空重插
        if rows and (now - int(rows[0].updated_at.timestamp() * 1000) > 24 * 3600 * 1000):
            threading.Thread(target=_refresh_stock_list, daemon=True).start()

    pool = stock_list
    if params['pool'] == 'main':
        pool = [s for s in pool if re.match(r'^(60|00)', s['code'])]
    elif params['pool'] == 'growth':
        pool = [s for s in pool if re.match(r'^(30|68)', s['code'])]
    elif params['pool'] == 'custom':
        codes = [c.strip() for c in re.split(r'[,，\s]+', params.get('customCodes') or '') if c.strip()]
        code_set = set(codes)
        if code_set:
            pool = [s for s in pool if s['code'] in code_set]
    if params['excludeST']:
        pool = [s for s in pool if 'ST' not in s['name'] and '退' not in s['name']]
    return pool


def _bulk_insert_stocks(fetched):
    from api.models import Stock
    batch = []
    for s in fetched:
        batch.append(Stock(code=s['code'], name=s['name'], market=s['market'], industry=s.get('industry')))
        if len(batch) >= 500:
            Stock.objects.bulk_create(batch, batch_size=500)
            batch = []
    if batch:
        Stock.objects.bulk_create(batch, batch_size=500)


def _refresh_stock_list():
    """后台静默刷新股票列表（清空重插）"""
    from api.models import Stock
    from django.db import transaction

    try:
        fresh = fetch_stock_list()
        if not fresh:
            return
        with transaction.atomic():
            Stock.objects.all().delete()
        _bulk_insert_stocks(fresh)
    except Exception:  # noqa: BLE001
        pass


# ------------------------------------------------------------------
# 信号评分（多级联立）
# ------------------------------------------------------------------

def _last_zg(r):
    return r['pivots'][-1]['zg'] if r['pivots'] else None


def score_points(r, weekly, params, source):
    """综合评分：近端买点 + 周线共振 + 新鲜度 + 中枢位置 + MACD零轴"""
    raw = len(r['merged'])
    last_bar = raw - 1
    last_close = r['merged'][last_bar].get('close', 0) if last_bar >= 0 else 0
    prev_close = r['merged'][max(0, last_bar - 1)].get('close', last_close)
    change_pct = ((last_close - prev_close) / prev_close) * 100 if prev_close > 0 else 0
    zg = _last_zg(r)
    last_dif = r['macd']['dif'][-1] if r['macd']['dif'] else 0

    # 仅取近端信号（最近12根合并K线内的买点视为"当前有效"）
    recent = [p for p in r['points']
              if p['type'] in ('B1', 'B2', 'B3') and p['idx'] >= last_bar - 12]
    if not recent:
        return None

    # 周线方向加成
    weekly_bonus = 12 if weekly['direction'] == 'up' else 6 if weekly['direction'] == 'osc' else 0

    best = None
    best_score = 0
    reasons = []

    for p in recent:
        sc = p['score']
        why = []
        if p['type'] == 'B3':
            why.append('三买：中枢突破回抽确认')
        elif p['type'] == 'B2':
            why.append('二买：回调不破前低')
        elif p['type'] == 'B1':
            why.append('一买：底背驰')
        if weekly['direction'] == 'up':
            why.append('周线多头共振')
        elif weekly['direction'] == 'osc':
            why.append('周线震荡中性')
        if p['idx'] >= last_bar - 6:
            sc += 5
            why.append('信号新鲜（近端出现）')
        if zg is not None and last_close > zg:
            sc += 3
            why.append('价格站上中枢上沿')
        if last_dif > 0:
            sc += 2
            why.append('MACD零轴上方')
        sc += weekly_bonus
        if sc > best_score:
            best_score = sc
            best = p
        reasons.append(f"{p['type']}({p['date']}): {p['note']}")

    if best is None:
        return None
    score = min(100, js_round(best_score * 10) / 10)
    if score < params['minScore']:
        return None

    types = list(dict.fromkeys(p['type'] for p in recent))  # 去重保序（与 TS Set 一致）
    last_pivot = None
    if r['pivots']:
        p = r['pivots'][-1]
        last_pivot = {'zg': p['zg'], 'zd': p['zd'], 'sDate': p['sDate'], 'eDate': p['eDate']}

    return {
        'code': '',
        'name': '',
        'mainType': best['type'],
        'types': types,
        'score': score,
        'price': last_close,
        'changePct': change_pct,
        'signalDate': best['date'],
        'detail': {
            'reasons': reasons,
            'mainNote': best['note'],
            'weekly': {'direction': weekly['direction'], 'note': weekly['note']},
            'lastPivot': last_pivot,
            'biCount': len(r['bis']),
            'pivotCount': len(r['pivots']),
            'source': source,
            'summary': r['summary'],
        },
    }


# ------------------------------------------------------------------
# 单只股票分析
# ------------------------------------------------------------------

def strategy_match(main_type, params):
    """综合评分模式下所有类型都参与榜单；否则需命中勾选的策略"""
    if params['score'] and not params['buy1'] and not params['buy2'] and not params['buy3']:
        return True
    if main_type == 'B3' and params['buy3']:
        return True
    if main_type == 'B2' and params['buy2']:
        return True
    if main_type == 'B1' and params['buy1']:
        return True
    return False


def analyze_stock(stock, params, limiter):
    def work():
        # 源间抖动，降低限流概率
        time.sleep((40 + random.random() * 90) / 1000)
        source = 'eastmoney'
        try:
            daily = fetch_klines(stock['code'], stock['market'], 'daily', lmt=320, prefer='eastmoney')
        except Exception:  # noqa: BLE001
            source = 'sina'
            daily = fetch_klines(stock['code'], stock['market'], 'daily', lmt=320, prefer='sina')
        if len(daily) < params['minBars']:
            return None
        r = run_chanlun(daily)
        if r is None:
            return None
        weekly = weekly_context(synthesize_weekly(daily))
        cand = score_points(r, weekly, params, source)
        if cand is None or not strategy_match(cand['mainType'], params):
            return None
        cand['code'] = stock['code']
        cand['name'] = stock['name']
        return cand

    return limiter.run(work)


# ------------------------------------------------------------------
# 扫描主流程
# ------------------------------------------------------------------

def run_scan(params):
    from api.models import ScanRun, Signal

    st = _state
    run = None
    try:
        _set_state(status='preparing', phase='获取股票列表…')
        pool = ensure_pool(params)
        if st['abort']:
            raise CancelledError()
        _set_state(status='running', phase='扫描K线与缠论结构…',
                   total=len(pool), processed=0, okCount=0, failCount=0, found=0)

        run = ScanRun.objects.create(
            status='running',
            pool=params['pool'],
            params=json.dumps(params, ensure_ascii=False),
            total=len(pool),
            started_at=_now_ms_py_dt(),
        )
        _set_state(runId=run.id)

        limiter = Limiter(10)
        buffer = []
        buf_lock = threading.Lock()
        cursor = [0]
        cursor_lock = threading.Lock()
        persisted = [0]

        def flush_signals():
            nonlocal_persisted = persisted
            with buf_lock:
                if not buffer:
                    return
                rows_src = buffer[:]
                buffer.clear()
            Signal.objects.bulk_create([
                Signal(
                    id=_gen_id(),
                    run_id=run.id,
                    code=c['code'],
                    name=c['name'],
                    main_type=c['mainType'],
                    types=json.dumps(c['types'], ensure_ascii=False),
                    score=c['score'],
                    price=c['price'],
                    change_pct=c['changePct'],
                    signal_date=c['signalDate'],
                    detail=json.dumps(c['detail'], ensure_ascii=False),
                ) for c in rows_src
            ], batch_size=100)
            with _state_lock:
                nonlocal_persisted[0] += len(rows_src)
                st['found'] = nonlocal_persisted[0]

        def worker():
            while True:
                if st['abort']:
                    return
                with cursor_lock:
                    if cursor[0] >= len(pool):
                        return
                    nxt = pool[cursor[0]]
                    cursor[0] += 1
                try:
                    cand = analyze_stock(nxt, params, limiter)
                    with _state_lock:
                        st['okCount'] += 1
                    if cand:
                        with buf_lock:
                            buffer.append(cand)
                except Exception:  # noqa: BLE001
                    with _state_lock:
                        st['failCount'] += 1
                with _state_lock:
                    st['processed'] += 1
                    processed_now = st['processed']
                try:
                    if len(buffer) >= 40:
                        flush_signals()
                    if processed_now % 60 == 0:
                        ScanRun.objects.filter(id=run.id).update(
                            processed=st['processed'], ok_count=st['okCount'],
                            fail_count=st['failCount'], signal_count=st['found'])
                        flush_signals()
                except Exception:  # noqa: BLE001
                    pass  # 周期性入库失败不中断扫描

        threads = [threading.Thread(target=worker, daemon=True) for _ in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        flush_signals()

        finished = _now_ms_py_dt()
        if st['abort']:
            ScanRun.objects.filter(id=run.id).update(
                status='cancelled', processed=st['processed'], ok_count=st['okCount'],
                fail_count=st['failCount'], signal_count=st['found'], finished_at=finished)
            _set_state(status='cancelled', phase='已取消', finishedAt=_now_ms())
        else:
            ScanRun.objects.filter(id=run.id).update(
                status='done', processed=st['processed'], ok_count=st['okCount'],
                fail_count=st['failCount'], signal_count=st['found'], finished_at=finished)
            _set_state(status='done', phase=f'完成：扫描 {st["okCount"]} 只，命中 {st["found"]} 个信号',
                       finishedAt=_now_ms())
    except CancelledError:
        _set_state(status='cancelled', phase='已取消', finishedAt=_now_ms())
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        _set_state(status='failed', error=msg, phase=f'失败：{msg}', finishedAt=_now_ms())
        if st.get('runId'):
            try:
                from api.models import ScanRun as SR
                SR.objects.filter(id=st['runId']).update(status='failed', error=msg, finished_at=_now_ms_py_dt())
            except Exception:  # noqa: BLE001
                pass


def _now_ms_py_dt():
    from datetime import datetime, timezone as _tz
    return datetime.now(_tz.utc)


def start_scan(params):
    st = _state
    if st['status'] in ('running', 'preparing'):
        return {'ok': False, 'message': '已有扫描任务在运行中'}
    _set_state(status='preparing', phase='初始化…', params=params, runId=None,
               total=0, processed=0, okCount=0, failCount=0, found=0,
               startedAt=_now_ms(), finishedAt=None, error=None, abort=False)
    # 后台线程启动
    threading.Thread(target=_run_scan_safe, args=(params,), daemon=True).start()
    return {'ok': True, 'message': '扫描已启动'}


def _run_scan_safe(params):
    try:
        run_scan(params)
    except Exception as e:  # noqa: BLE001
        _set_state(status='failed', error=str(e))
