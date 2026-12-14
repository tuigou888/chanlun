"""
缠论核心算法库（纯函数，可单测）· Python 实现

流水线：原始K线 → 包含关系合并 → 顶底分型 → 笔 → 线段 → 笔中枢 → MACD背驰 → 三类买卖点

本模块为 TypeScript 版 core.ts 的逐行等价移植：
  - 数据结构使用与 API 契约一致的 camelCase 字段字典
  - Math.round 以 js_round（floor(x+0.5)）模拟，保证与 JS 四舍五入行为一致
"""

import math
from datetime import date as _date, timedelta

BI_MIN_GAP = 4  # 顶底分型中间K线最小间隔（笔成立规则）

BUY_TYPES = ('B1', 'B2', 'B3')


def js_round(x: float) -> int:
    """模拟 JS Math.round：half-up（Python round 为 banker's rounding，不能直接用）"""
    return math.floor(x + 0.5)


def _fmt2(x: float) -> str:
    """模拟 JS toFixed(2)"""
    return f'{x:.2f}'


def _is_buy(t: str) -> bool:
    return t in BUY_TYPES


# ------------------------------------------------------------------
# 1. K线包含关系合并
# ------------------------------------------------------------------

def merge_klines(raw):
    out = []
    for i, k in enumerate(raw):
        if not out:
            out.append({
                'idx': 0,
                'date': k['date'],
                'dateStart': k['date'],
                'high': k['high'],
                'low': k['low'],
                'open': k['open'],
                'close': k['close'],
                'volume': k['volume'],
                'srcIdxs': [i],
            })
            continue
        last = out[-1]
        contains_ab = k['high'] >= last['high'] and k['low'] <= last['low']
        contains_ba = last['high'] >= k['high'] and last['low'] <= k['low']
        if contains_ab or contains_ba:
            prev = out[-2] if len(out) >= 2 else None
            if prev is None:
                direction = 'up' if k['high'] >= last['high'] else 'down'
            elif last['high'] > prev['high'] or last['low'] > prev['low']:
                direction = 'up'
            else:
                direction = 'down'
            if direction == 'up':
                last['high'] = max(last['high'], k['high'])
                last['low'] = max(last['low'], k['low'])
            else:
                last['high'] = min(last['high'], k['high'])
                last['low'] = min(last['low'], k['low'])
            last['date'] = k['date']
            last['close'] = k['close']
            last['volume'] += k['volume']
            last['srcIdxs'].append(i)
        else:
            out.append({
                'idx': len(out),
                'date': k['date'],
                'dateStart': k['date'],
                'high': k['high'],
                'low': k['low'],
                'open': k['open'],
                'close': k['close'],
                'volume': k['volume'],
                'srcIdxs': [i],
            })
    for i, m in enumerate(out):
        m['idx'] = i
    return out


# ------------------------------------------------------------------
# 2. 分型识别
# ------------------------------------------------------------------

def find_fractals(merged):
    fs = []
    for i in range(1, len(merged) - 1):
        a = merged[i - 1]
        b = merged[i]
        c = merged[i + 1]
        if b['high'] > a['high'] and b['high'] > c['high']:
            fs.append({'type': 'top', 'idx': i, 'date': b['date'], 'price': b['high']})
        elif b['low'] < a['low'] and b['low'] < c['low']:
            fs.append({'type': 'bottom', 'idx': i, 'date': b['date'], 'price': b['low']})
    return fs


# ------------------------------------------------------------------
# 3. 笔（状态机）
# ------------------------------------------------------------------

def _more_extreme(f, g):
    """同类型分型取更极值者（返回对象本身，保持与 TS 的引用比较一致）"""
    if f['type'] == 'top':
        return f if f['price'] >= g['price'] else g
    return f if f['price'] <= g['price'] else g


def build_bis(merged, fractals):
    bis = []
    if len(fractals) < 2:
        return bis

    a = None  # 最后一笔终点（或首起点）
    b = None  # 候选下一终点（与a类型相反）

    def push_bi(from_f, to_f, confirmed=True):
        direction = 'up' if to_f['type'] == 'top' else 'down'
        lo = min(from_f['idx'], to_f['idx'])
        hi = max(from_f['idx'], to_f['idx'])
        high = -math.inf
        low = math.inf
        for i in range(lo, hi + 1):
            high = max(high, merged[i]['high'])
            low = min(low, merged[i]['low'])
        bis.append({
            'i': len(bis),
            'dir': direction,
            'confirmed': confirmed,
            'sIdx': from_f['idx'],
            'eIdx': to_f['idx'],
            'sDate': from_f['date'],
            'eDate': to_f['date'],
            'sPrice': from_f['price'],
            'ePrice': to_f['price'],
            'high': high,
            'low': low,
            'srcStart': merged[from_f['idx']]['srcIdxs'][0],
            'srcEnd': merged[to_f['idx']]['srcIdxs'][-1],
        })

    def extend_last_bi(f):
        last = bis[-1]
        last['eIdx'] = f['idx']
        last['eDate'] = f['date']
        last['ePrice'] = f['price']
        high = -math.inf
        low = math.inf
        for i in range(last['sIdx'], last['eIdx'] + 1):
            high = max(high, merged[i]['high'])
            low = min(low, merged[i]['low'])
        last['high'] = high
        last['low'] = low
        last['srcEnd'] = merged[f['idx']]['srcIdxs'][-1]
        nonlocal a
        a = f

    def last_end_type_matches(f):
        if not bis:
            return False
        last = bis[-1]
        return last['dir'] == 'up' if f['type'] == 'top' else last['dir'] == 'down'

    for f in fractals:
        if a is None:
            a = f
            continue
        if f['type'] == a['type']:
            if b is None:
                # 无候选终点：同向极值 → 延伸最后一笔或更新起点
                if last_end_type_matches(f):
                    last = bis[-1]
                    end_f = {'type': f['type'], 'idx': last['eIdx'], 'date': last['eDate'], 'price': last['ePrice']}
                    if _more_extreme(f, end_f) is f:
                        extend_last_bi(f)
                else:
                    a = _more_extreme(f, a)
            else:
                # 有候选终点 b：f 与 b 间隔足够即可确认 a→b（经典笔规则：顶底交替+独立K线）
                if f['idx'] - b['idx'] >= BI_MIN_GAP:
                    push_bi(a, b)
                    a = b
                    b = f
                elif _more_extreme(f, a) is f:
                    # 间隔不足但越过前极值：延伸最后一笔，丢弃 b
                    if last_end_type_matches(f):
                        last = bis[-1]
                        end_f = {'type': f['type'], 'idx': last['eIdx'], 'date': last['eDate'], 'price': last['ePrice']}
                        if _more_extreme(f, end_f) is f:
                            extend_last_bi(f)
                            b = None
                # 其余：次级同向分型，忽略
        else:
            # f 与 b 同类型（候选更新）
            if b is None:
                # 设置新候选需满足：与 a 间隔足够，且价格方向有效（底必须低于顶）
                gap_ok = f['idx'] - a['idx'] >= BI_MIN_GAP
                price_ok = f['price'] < a['price'] if f['type'] == 'bottom' else f['price'] > a['price']
                if gap_ok and price_ok:
                    b = f
                elif last_end_type_matches(f):
                    # 无法成笔：若 f 越过当前笔起点极值则延伸（回撤未达笔标准）
                    last = bis[-1]
                    start_f = {'type': f['type'], 'idx': last['sIdx'], 'date': last['sDate'], 'price': last['sPrice']}
                    if _more_extreme(f, start_f) is f and f['idx'] - last['eIdx'] >= BI_MIN_GAP:
                        extend_last_bi(f)
            else:
                b = _more_extreme(f, b)

    # 尾部未确认笔（展示与实时信号用）
    if a is not None and b is not None:
        push_bi(a, b, False)
    return bis


# ------------------------------------------------------------------
# 4. 线段（特征序列分型法，简化缺口处理）
# ------------------------------------------------------------------

def _merge_fs(fs, direction):
    out = []
    for e in fs:
        if not out:
            out.append({'h': e['h'], 'l': e['l'], 'bi': e['bi']})
            continue
        last = out[-1]
        inc_ab = e['h'] >= last['h'] and e['l'] <= last['l']
        inc_ba = last['h'] >= e['h'] and last['l'] <= e['l']
        if inc_ab or inc_ba:
            if direction == 'up':
                last['h'] = max(last['h'], e['h'])
                last['l'] = max(last['l'], e['l'])
            else:
                last['h'] = min(last['h'], e['h'])
                last['l'] = min(last['l'], e['l'])
        else:
            out.append({'h': e['h'], 'l': e['l'], 'bi': e['bi']})
    return out


def build_segments(bis):
    segs = []
    n = len(bis)
    if n < 3:
        return segs

    def mk_seg(bi_start, bi_end, confirmed):
        s = bis[bi_start]
        e = bis[bi_end]
        return {
            'i': len(segs),
            'dir': s['dir'],
            'sIdx': s['sIdx'],
            'eIdx': e['eIdx'],
            'sDate': s['sDate'],
            'eDate': e['eDate'],
            'sPrice': s['sPrice'],
            'ePrice': e['ePrice'],
            'biStart': bi_start,
            'biEnd': bi_end,
            'confirmed': confirmed,
        }

    i = 0
    while i < n - 2:
        direction = bis[i]['dir']
        fs = []
        end_bi = -1
        for j in range(i + 1, n):
            if bis[j]['dir'] != direction:
                fs.append({'h': bis[j]['high'], 'l': bis[j]['low'], 'bi': j})
                mfs = _merge_fs(fs, direction)
                if len(mfs) >= 3:
                    prev = mfs[-3]
                    p = mfs[-2]
                    nxt = mfs[-1]
                    is_top = direction == 'up' and p['h'] > prev['h'] and p['h'] > nxt['h']
                    is_bottom = direction == 'down' and p['l'] < prev['l'] and p['l'] < nxt['l']
                    if is_top or is_bottom:
                        cand = p['bi'] - 1
                        if cand - i + 1 >= 3:
                            end_bi = cand
                            break
        if end_bi >= 0:
            segs.append(mk_seg(i, end_bi, True))
            i = end_bi + 1
        else:
            segs.append(mk_seg(i, n - 1, False))
            break
    return segs


# ------------------------------------------------------------------
# 5. 笔中枢
# ------------------------------------------------------------------

def build_pivots(bis):
    pivots = []
    i = 0
    while i <= len(bis) - 3:
        a = bis[i]
        b = bis[i + 1]
        c = bis[i + 2]
        zg = min(a['high'], b['high'], c['high'])
        zd = max(a['low'], b['low'], c['low'])
        if zg > zd:
            last = i + 2
            gg = max(a['high'], b['high'], c['high'])
            dd = min(a['low'], b['low'], c['low'])
            j = i + 3
            while j < len(bis) and bis[j]['low'] <= zg and bis[j]['high'] >= zd:
                gg = max(gg, bis[j]['high'])
                dd = min(dd, bis[j]['low'])
                last = j
                j += 1
            pivots.append({
                'i': len(pivots),
                'sIdx': a['sIdx'],
                'eIdx': bis[last]['eIdx'],
                'sDate': a['sDate'],
                'eDate': bis[last]['eDate'],
                'zg': zg,
                'zd': zd,
                'gg': gg,
                'dd': dd,
                'biStart': i,
                'biEnd': last,
            })
            i = last + 1
        else:
            i += 1
    return pivots


# ------------------------------------------------------------------
# 6. MACD（EMA12/26，DEA9，柱=2*(DIF-DEA)）
# ------------------------------------------------------------------

def calc_macd(closes):
    n = len(closes)
    dif = []
    dea = []
    hist = []
    ema12 = closes[0] if closes else 0
    ema26 = closes[0] if closes else 0
    dea_prev = 0
    for i in range(n):
        ema12 = closes[0] if i == 0 else (2 * closes[i] + 11 * ema12) / 13
        ema26 = closes[0] if i == 0 else (2 * closes[i] + 25 * ema26) / 27
        d = ema12 - ema26
        dea_prev = d if i == 0 else (2 * d + 8 * dea_prev) / 10
        dif.append(d)
        dea.append(dea_prev)
        hist.append(2 * (d - dea_prev))
    return {'dif': dif, 'dea': dea, 'hist': hist}


# ------------------------------------------------------------------
# 7. 背驰与三类买卖点
# ------------------------------------------------------------------

def _bi_macd_stat(bi, macd):
    area = 0.0
    ext_dif = math.inf if bi['dir'] == 'down' else -math.inf
    end = min(bi['srcEnd'], len(macd['hist']) - 1)
    for i in range(bi['srcStart'], end + 1):
        h = macd['hist'][i]
        if bi['dir'] == 'down':
            if h < 0:
                area += -h
            ext_dif = min(ext_dif, macd['dif'][i])
        else:
            if h > 0:
                area += h
            ext_dif = max(ext_dif, macd['dif'][i])
    return {'area': area, 'extDif': ext_dif}


def _is_divergence(prev, cur, direction):
    """背驰：价格创新极值而同向动能衰竭（面积显著缩小，或略缩且DIF极值未创新低/高）"""
    if prev['area'] <= 0 or cur['area'] <= 0:
        return False
    area_much_weaker = cur['area'] < prev['area'] * 0.92
    dif_weaker = cur['extDif'] > prev['extDif'] if direction == 'down' else cur['extDif'] < prev['extDif']
    return area_much_weaker or (cur['area'] < prev['area'] and dif_weaker)


def detect_points(bis, pivots, macd):
    pts = []
    n = len(bis)
    if n < 3:
        return pts

    def spacing_ok(t, idx, min_gap=5):
        """同类型信号最小间隔（合并K线），避免密集重复"""
        return not any(p['type'] == t and abs(p['idx'] - idx) < min_gap for p in pts)

    # ---------- 一买/一卖（背驰） ----------
    for k in range(2, n):
        cur = bis[k]
        prev = bis[k - 2]
        if cur['dir'] != prev['dir']:
            continue
        last_pivot = next((p for p in reversed(pivots) if p['biEnd'] <= k - 2), None)
        if last_pivot is None:
            continue

        if cur['dir'] == 'down' and cur['ePrice'] < prev['ePrice'] and cur['ePrice'] < last_pivot['zd']:
            mc = _bi_macd_stat(cur, macd)
            mp = _bi_macd_stat(prev, macd)
            if _is_divergence(mp, mc, 'down') and spacing_ok('B1', cur['eIdx']):
                trend_count = sum(1 for p in pivots if p['i'] < last_pivot['i'] and p['gg'] < last_pivot['zd'])
                is_trend = trend_count >= 1
                decay = max(0, js_round((1 - mc['area'] / mp['area']) * 100))
                pts.append({
                    'type': 'B1',
                    'idx': cur['eIdx'],
                    'date': cur['eDate'],
                    'price': cur['ePrice'],
                    'note': f"{'趋势' if is_trend else '盘整'}底背驰一买：价格新低而MACD面积较前笔衰减 {decay}%",
                    'score': 30 if is_trend else 22,
                })
                pts.append({'type': 'DIV_B', 'idx': cur['eIdx'], 'date': cur['eDate'], 'price': cur['ePrice'],
                            'note': '底背驰：MACD动能衰竭', 'score': 0})
        if cur['dir'] == 'up' and cur['ePrice'] > prev['ePrice'] and cur['ePrice'] > last_pivot['zg']:
            mc = _bi_macd_stat(cur, macd)
            mp = _bi_macd_stat(prev, macd)
            if _is_divergence(mp, mc, 'up') and spacing_ok('S1', cur['eIdx']):
                trend_count = sum(1 for p in pivots if p['i'] < last_pivot['i'] and p['dd'] > last_pivot['zg'])
                is_trend = trend_count >= 1
                pts.append({
                    'type': 'S1', 'idx': cur['eIdx'], 'date': cur['eDate'], 'price': cur['ePrice'],
                    'note': f"{'趋势' if is_trend else '盘整'}顶背驰一卖", 'score': 0,
                })
                pts.append({'type': 'DIV_S', 'idx': cur['eIdx'], 'date': cur['eDate'], 'price': cur['ePrice'],
                            'note': '顶背驰：MACD动能衰竭', 'score': 0})

    # ---------- 二买/二卖（回调不破前低 / 反弹不破前高） ----------
    for k in range(2, n):
        pullback = bis[k]
        rebound = bis[k - 1]
        prior = bis[k - 2]
        if pullback['dir'] == 'down' and rebound['dir'] == 'up':
            higher_low = pullback['ePrice'] > prior['ePrice']
            strong_rebound = rebound['ePrice'] > prior['sPrice']
            if higher_low and strong_rebound and spacing_ok('B2', pullback['eIdx']):
                b1_here = any(p['type'] == 'B1' and prior['eIdx'] - 2 <= p['idx'] <= prior['eIdx'] + 2 for p in pts)
                pts.append({
                    'type': 'B2',
                    'idx': pullback['eIdx'],
                    'date': pullback['eDate'],
                    'price': pullback['ePrice'],
                    'note': f"二买：回调低点 {_fmt2(pullback['ePrice'])} 高于前低 {_fmt2(prior['ePrice'])}{'，且前低为一买' if b1_here else ''}",
                    'score': 30 if b1_here else 25,
                })
        if pullback['dir'] == 'up' and rebound['dir'] == 'down':
            lower_high = pullback['ePrice'] < prior['ePrice']
            weak_rebound = rebound['ePrice'] < prior['sPrice']
            if lower_high and weak_rebound and spacing_ok('S2', pullback['eIdx']):
                pts.append({'type': 'S2', 'idx': pullback['eIdx'], 'date': pullback['eDate'],
                            'price': pullback['ePrice'], 'note': '二卖：反弹不创新高', 'score': 0})

    # ---------- 三买/三卖（中枢突破回抽确认） ----------
    for p in pivots:
        for k in range(p['biEnd'] + 1, n - 1):
            leave = bis[k]
            back = bis[k + 1]
            if leave['dir'] == 'up' and back['dir'] == 'down':
                if leave['low'] > p['zg'] and leave['high'] > p['gg'] and back['low'] > p['zg'] and spacing_ok('B3', back['eIdx']):
                    invalidated = any(x['dir'] == 'down' and x['low'] <= back['low'] for x in bis[k + 2:])
                    pts.append({
                        'type': 'B3',
                        'idx': back['eIdx'],
                        'date': back['eDate'],
                        'price': back['ePrice'],
                        'note': f"三买：突破中枢 {_fmt2(p['zd'])}~{_fmt2(p['zg'])} 后回抽至 {_fmt2(back['low'])} 不回中枢{'（结构已破坏）' if invalidated else ''}",
                        'score': 18 if invalidated else 35,
                    })
                    break
            if leave['dir'] == 'down' and back['dir'] == 'up':
                if leave['high'] < p['zd'] and leave['low'] < p['dd'] and back['high'] < p['zd'] and spacing_ok('S3', back['eIdx']):
                    invalidated = any(x['dir'] == 'up' and x['high'] >= back['high'] for x in bis[k + 2:])
                    pts.append({
                        'type': 'S3',
                        'idx': back['eIdx'],
                        'date': back['eDate'],
                        'price': back['ePrice'],
                        'note': f"三卖：跌破中枢后反抽至 {_fmt2(back['high'])} 不回中枢{'（结构已破坏）' if invalidated else ''}",
                        'score': 0,
                    })
                    break

    # 买点按时间排序
    pts.sort(key=lambda x: x['idx'])
    return pts


# ------------------------------------------------------------------
# 8. 汇总流水线
# ------------------------------------------------------------------

def run_chanlun(raw):
    if len(raw) < 30:
        return None
    merged = merge_klines(raw)
    if len(merged) < 20:
        return None
    fractals = find_fractals(merged)
    bis = build_bis(merged, fractals)
    segs = build_segments(bis)
    pivots = build_pivots(bis)
    macd = calc_macd([k['close'] for k in raw])
    points = detect_points(bis, pivots, macd)
    summary = _build_summary(merged, bis, pivots, points, macd)
    return {
        'merged': merged,
        'fractals': fractals,
        'bis': bis,
        'segs': segs,
        'pivots': pivots,
        'points': points,
        'macd': macd,
        'summary': summary,
    }


def _build_summary(merged, bis, pivots, points, macd):
    parts = []
    last_close = merged[-1]['close'] if merged else None
    last_pivot = pivots[-1] if pivots else None
    last_bi = bis[-1] if bis else None

    if last_pivot is not None:
        if last_close is not None and last_close > last_pivot['zg']:
            pos = '中枢上方'
        elif last_close is not None and last_close < last_pivot['zd']:
            pos = '中枢下方'
        else:
            pos = '中枢内部震荡'
        parts.append(f"最近笔中枢（{last_pivot['sDate']}~{last_pivot['eDate']}）区间 {_fmt2(last_pivot['zd'])}~{_fmt2(last_pivot['zg'])}，现价位于{pos}")
    if last_bi is not None:
        parts.append(
            f"最新一笔为{'上涨' if last_bi['dir'] == 'up' else '下跌'}笔{'' if last_bi['confirmed'] else '（未确认）'}（{last_bi['sDate']} → {last_bi['eDate']}）"
        )
    last_dif = macd['dif'][-1] if macd['dif'] else None
    last_hist = macd['hist'][-1] if macd['hist'] else None
    if last_dif is not None and last_hist is not None:
        dif_str = f'{last_dif:.3f}'
        bar = '红柱' if last_hist >= 0 else '绿柱'
        side = '（零轴上方）' if last_dif >= 0 else '（零轴下方）'
        parts.append(f'MACD：DIF {dif_str}，柱体{bar}{side}')
    buy_pts = [p for p in points if _is_buy(p['type'])]
    if buy_pts:
        recent_str = '、'.join('{}({})'.format(p['type'], p['date']) for p in buy_pts[-3:])
        parts.append(f'检测到买点：{recent_str}')
    else:
        parts.append('近期未检测到明确买点')
    return '；'.join(parts) + '。'


# ------------------------------------------------------------------
# 9. 周线合成与多级联立
# ------------------------------------------------------------------

def synthesize_weekly(daily):
    """由日线合成周线（自然周，周一为起点）"""
    weeks = {}
    for k in daily:
        d = _date.fromisoformat(k['date'][:10])
        day = d.weekday()  # 周一=0（与 TS 的 (getDay()+6)%7 一致）
        week_start = d - timedelta(days=day)
        key = f'{week_start.year}-{week_start.month:02d}-{week_start.day:02d}'
        w = weeks.get(key)
        if w is None:
            weeks[key] = dict(k)
        else:
            w['high'] = max(w['high'], k['high'])
            w['low'] = min(w['low'], k['low'])
            w['close'] = k['close']
            w['volume'] += k['volume']
    return sorted(weeks.values(), key=lambda x: x['date'])


def weekly_context(raw):
    """周线方向判断（多级联立的上级约束）"""
    r = run_chanlun(raw)
    if r is None or len(r['bis']) < 2:
        return {'direction': 'osc', 'note': '周线数据不足'}
    last_close = raw[-1]['close']
    last_pivot = r['pivots'][-1] if r['pivots'] else None
    last_bi = r['bis'][-1]
    if last_pivot is None:
        return {
            'direction': 'up' if last_bi['dir'] == 'up' else 'down',
            'note': f"周线最新一笔为{'上涨' if last_bi['dir'] == 'up' else '下跌'}笔",
        }
    if last_close > last_pivot['zg'] and last_bi['dir'] == 'up':
        return {'direction': 'up', 'note': f"周线于中枢 {_fmt2(last_pivot['zd'])}~{_fmt2(last_pivot['zg'])} 上方运行上涨笔，多头"}
    if last_close < last_pivot['zd'] and last_bi['dir'] == 'down':
        return {'direction': 'down', 'note': f"周线于中枢 {_fmt2(last_pivot['zd'])}~{_fmt2(last_pivot['zg'])} 下方运行下跌笔，空头"}
    return {'direction': 'osc', 'note': f"周线于中枢 {_fmt2(last_pivot['zd'])}~{_fmt2(last_pivot['zg'])} 内震荡"}
