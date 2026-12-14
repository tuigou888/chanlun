"""
A股行情数据服务（多源 + 熔断自动切换）· Python 实现

数据源：
 1. 东方财富（主源，前复权，质量高；限流较激进，需要抖动+熔断）
 2. 新浪财经（备源，不复权，限流宽松）

熔断机制：东财连续失败 N 次后熔断 T 秒，期间自动切新浪；冷却后自动恢复东财。

传输层沿用 curl 子进程方案（与 TS 版一致）：避免 Python TLS 栈与东财服务器的
指纹兼容问题，行为与前一版完全相同、稳定可控。
"""

import json as _json
import math
import random
import re
import subprocess
import threading
import time

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'


class MarketError(Exception):
    pass


def _sleep_ms(ms: float):
    time.sleep(ms / 1000)


# ------------------------------------------------------------------
# curl 基础请求
# ------------------------------------------------------------------

def curl_once(url: str, referer: str, timeout_ms: int) -> str:
    timeout_s = math.ceil(timeout_ms / 1000)
    try:
        res = subprocess.run(
            ['curl', '-s', '--compressed', '--http1.1', '--max-time', str(timeout_s),
             '-H', f'User-Agent: {UA}', '-H', f'Referer: {referer}', url],
            capture_output=True, text=True, timeout=timeout_ms / 1000 + 3,
        )
    except subprocess.TimeoutExpired:
        raise MarketError('curl timeout')
    if res.returncode != 0:
        msg = (res.stderr or f'curl exit {res.returncode}')
        raise MarketError(msg[:100])
    out = res.stdout or ''
    if len(out) < 2:
        raise MarketError('empty response')
    return out


def curl_json(url: str, referer: str, retries: int = 2, timeout_ms: int = 12000):
    last_err = None
    for i in range(retries + 1):
        try:
            raw = curl_once(url, referer, timeout_ms)
            return _json.loads(raw)
        except Exception as e:  # noqa: BLE001
            last_err = e
            if i < retries:
                _sleep_ms(250 + i * 400)
    raise last_err if last_err else MarketError('request failed')


# ------------------------------------------------------------------
# 源状态管理（熔断器）
# ------------------------------------------------------------------

_source_lock = threading.Lock()
_source_state = {
    'eastmoney': {'failStreak': 0, 'openUntil': 0},
    'sina': {'failStreak': 0, 'openUntil': 0},
}

THRESHOLD = 4  # 连续失败阈值
COOLDOWN_MS = 75_000  # 熔断冷却 75s


def _now_ms() -> int:
    return int(time.time() * 1000)


def report_failure(s: str):
    with _source_lock:
        st = _source_state[s]
        st['failStreak'] += 1
        if st['failStreak'] >= THRESHOLD:
            st['openUntil'] = _now_ms() + COOLDOWN_MS
            st['failStreak'] = 0


def report_success(s: str):
    with _source_lock:
        st = _source_state[s]
        st['failStreak'] = 0
        st['openUntil'] = 0


def source_available(s: str) -> bool:
    return _now_ms() >= _source_state[s]['openUntil']


def _pick_order(preferred: str):
    other = 'sina' if preferred == 'eastmoney' else 'eastmoney'
    return [preferred, other]


def fetch_with_failover(preferred: str, spec: dict):
    """双源依序请求，自动熔断跳过不可用源。spec: {source: () -> (url, referer, parse)}"""
    order = [s for s in _pick_order(preferred) if source_available(s)]
    fallback = [s for s in _pick_order(preferred) if s not in order]
    last_err = None
    for s in order + fallback:
        try:
            url, referer, parse = spec[s]()
            result = curl_json(url, referer, retries=1 if s == 'eastmoney' else 2)
            parsed = parse(result)
            report_success(s)
            return parsed
        except Exception as e:  # noqa: BLE001
            last_err = e
            report_failure(s)
    raise last_err if last_err else MarketError('all sources unavailable')


# ------------------------------------------------------------------
# K线
# ------------------------------------------------------------------

def fetch_klines(code: str, market: int, period: str, lmt: int, prefer: str = 'eastmoney'):
    """拉取K线（自动多源切换）。period: 'daily' | 'min30'。返回 RawKline 字典列表。"""
    spec = {
        'eastmoney': lambda: _em_kline_spec(code, market, period, lmt),
        'sina': lambda: _sina_kline_spec(code, market, period, lmt),
    }
    return fetch_with_failover(prefer, spec)


def _em_kline_spec(code, market, period, lmt):
    secid = f'{market}.{code}'
    klt = 101 if period == 'daily' else 30

    def parse(j):
        klines = (j.get('data') or {}).get('klines') or []
        if not klines:
            raise MarketError('eastmoney klines empty')
        out = []
        for s in klines:
            p = s.split(',')
            out.append({'date': p[0], 'open': float(p[1]), 'close': float(p[2]),
                        'high': float(p[3]), 'low': float(p[4]), 'volume': float(p[5])})
        return out

    url = (f'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid={secid}'
           f'&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'
           f'&klt={klt}&fqt=1&end=20500101&lmt={lmt}')
    return url, 'https://quote.eastmoney.com/', parse


def _sina_kline_spec(code, market, period, lmt):
    symbol = f'{"sh" if market == 1 else "sz"}{code}'
    scale = 240 if period == 'daily' else 30

    def parse(arr):
        if not isinstance(arr, list) or len(arr) == 0:
            raise MarketError('sina klines empty')
        out = []
        for k in arr:
            day = k['day']
            # 与 TS 一致：len>10 时截取前16字符并去掉尾部 ":MM"
            date = re.sub(r':\d\d$', '', day[:16]) if len(day) > 10 else day
            out.append({'date': date, 'open': float(k['open']), 'close': float(k['close']),
                        'high': float(k['high']), 'low': float(k['low']), 'volume': float(k['volume'])})
        return out

    url = (f'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData'
           f'?symbol={symbol}&scale={scale}&ma=no&datalen={lmt}')
    return url, 'https://finance.sina.com.cn/', parse


# ------------------------------------------------------------------
# 股票列表
# ------------------------------------------------------------------

def fetch_stock_list(on_progress=None):
    """沪深A股列表（东财优先，新浪兜底；自动剔除北交所）"""
    try:
        if source_available('eastmoney'):
            return fetch_em_list(on_progress)
    except Exception:  # noqa: BLE001
        report_failure('eastmoney')
    return fetch_sina_list(on_progress)


def fetch_em_list(on_progress=None):
    out = []
    page_size = 100
    total = 0
    page = 1
    while True:
        url = (f'https://push2delay.eastmoney.com/api/qt/clist/get?pn={page}&pz={page_size}'
               f'&po=1&np=1&fltt=2&invt=2&fid=f12&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23'
               f'&fields=f12,f14,f13,f100')
        j = curl_json(url, 'https://quote.eastmoney.com/', retries=1)
        data = j.get('data')
        if not data:
            raise MarketError(f'list page {page} no data')
        total = data.get('total') or 0
        for d in (data.get('diff') or []):
            code = str(d.get('f12'))
            if re.match(r'^(4|8|92)', code):
                continue  # 剔除北交所/三板
            industry = d.get('f100')
            out.append({'code': code, 'name': str(d.get('f14')), 'market': int(d.get('f13')),
                        'industry': str(industry) if industry else None})
        if on_progress:
            on_progress(len(out), total)
        if len(out) >= total or not (data.get('diff') or []):
            break
        page += 1
        if page > 80:
            break
    return out


def fetch_sina_list(on_progress=None):
    out = []
    num = 80
    count_raw = curl_json(
        'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount?node=hs_a',
        'https://vip.stock.finance.sina.com.cn/', retries=2)
    try:
        total = int(str(count_raw).replace('"', ''))
    except ValueError:
        total = 5200
    pages = math.ceil(total / num)
    for page in range(1, pages + 1):
        url = (f'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
               f'?page={page}&num={num}&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page')
        arr = curl_json(url, 'https://vip.stock.finance.sina.com.cn/', retries=2)
        if not isinstance(arr, list) or len(arr) == 0:
            break
        for d in arr:
            code = str(d.get('code'))
            symbol = str(d.get('symbol'))
            if symbol.startswith('bj') or re.match(r'^(4|8|92)', code):
                continue  # 北交所
            out.append({'code': code, 'name': str(d.get('name')),
                        'market': 1 if symbol.startswith('sh') else 0,
                        'changePct': float(d.get('changepercent') or 0)})
        if on_progress:
            on_progress(len(out), total)
        _sleep_ms(60)  # 新浪列表限速保护
    return out


# ------------------------------------------------------------------
# 并发限制器
# ------------------------------------------------------------------

class Limiter:
    """并发限制器（与 TS createLimiter 语义一致：最多 concurrency 个任务同时执行）"""

    def __init__(self, concurrency: int):
        self._sem = threading.Semaphore(concurrency)

    def run(self, fn):
        with self._sem:
            return fn()


def source_status():
    now = _now_ms()
    return {
        'eastmoney': {'available': now >= _source_state['eastmoney']['openUntil'],
                      'cooldownRemainMs': max(0, _source_state['eastmoney']['openUntil'] - now)},
        'sina': {'available': now >= _source_state['sina']['openUntil'],
                 'cooldownRemainMs': max(0, _source_state['sina']['openUntil'] - now)},
    }
