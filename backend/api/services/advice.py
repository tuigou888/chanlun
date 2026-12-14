"""操作建议：基于缠论结构的规则引擎（纯函数，可离线单测）

定位：只做“结构 → 操作倾向”的可复现判断，不预测行情。
输出同时作为 AI 解读的事实依据，AI 不覆盖这里的结论。
"""

from datetime import date

BUY_TYPES = ('B1', 'B2', 'B3')
SELL_TYPES = ('S1', 'S2', 'S3')

# 各周期下“仍然有效”的信号回看窗口（K 线根数）
WINDOW = {'daily': 10, 'weekly': 5, 'min30': 24}

HORIZON = {
    'daily': '波段 · 数周',
    'weekly': '中期 · 数月',
    'min30': '短线 · 数日',
}

TYPE_NAME = {
    'B1': '一买（底背驰）',
    'B2': '二买（回调不破前低）',
    'B3': '三买（中枢突破回抽）',
    'S1': '一卖（顶背驰）',
    'S2': '二卖（反弹不创新高）',
    'S3': '三卖（跌破中枢反抽）',
}

ZONE_TEXT = {'above': '上方', 'below': '下方', 'inside': '内部'}


def _f(v, default=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _stale_days(last_date: str):
    try:
        d = date.fromisoformat(str(last_date)[:10])
        return (date.today() - d).days
    except (TypeError, ValueError):
        return None


def build_advice(analysis: dict):
    """由 /api/analysis 的返回结构推导操作建议；数据不足时返回 None。"""
    if not analysis:
        return None

    klines = analysis.get('klines') or []
    if len(klines) < 30:
        return None

    period = analysis.get('period') or 'daily'
    close = _f(klines[-1].get('close'))
    if close is None or close <= 0:
        return None
    prev_close = _f(klines[-2].get('close'), close) if len(klines) > 1 else close
    change_pct = ((close - prev_close) / prev_close * 100) if prev_close else 0.0

    pivots = analysis.get('pivots') or []
    last_pivot = pivots[-1] if pivots else None
    zg = _f(last_pivot.get('zg')) if last_pivot else None
    zd = _f(last_pivot.get('zd')) if last_pivot else None

    if zg is not None and close > zg:
        zone = 'above'
    elif zd is not None and close < zd:
        zone = 'below'
    elif zg is not None and zd is not None:
        zone = 'inside'
    else:
        zone = None

    weekly = analysis.get('weeklyContext') or {}
    wdir = weekly.get('direction') or 'osc'

    bis = analysis.get('bis') or []
    last_bi = bis[-1] if bis else None

    macd = analysis.get('macd') or {}
    dif_list = macd.get('dif') or []
    hist_list = macd.get('hist') or []
    dif = _f(dif_list[-1]) if dif_list else None
    hist = _f(hist_list[-1]) if hist_list else None

    # ---- 近期有效买卖点 ----
    date_idx = {k.get('date'): i for i, k in enumerate(klines)}
    last_i = len(klines) - 1
    window = WINDOW.get(period, 10)
    recent = []
    for p in analysis.get('points') or []:
        t = p.get('type')
        if t not in BUY_TYPES + SELL_TYPES:
            continue
        i = date_idx.get(p.get('date'))
        if i is None:
            continue
        gap = last_i - i
        if 0 <= gap <= window:
            recent.append((gap, p))
    recent.sort(key=lambda x: x[0])
    point = recent[0][1] if recent else None
    point_type = point.get('type') if point else None
    point_note = (point.get('note') or '') if point else ''
    invalidated = '结构已破坏' in point_note

    # ---- 结论 ----
    verdict = 'watch'
    label = '观望'
    bias = 'neutral'
    base = 46
    position = '暂不建仓，等待新的买卖点'

    if point_type in BUY_TYPES:
        if point_type == 'B3':
            if invalidated:
                label, base = '结构待确认', 42
                position = '三买结构已破坏，暂不参与'
            elif wdir == 'up' or (wdir == 'osc' and zone != 'below'):
                verdict, label, bias, base = 'buy', '关注买入', 'bullish', 72
                position = '试仓 2 成，突破前高再加'
            elif wdir == 'down':
                label, base = '观望', 50
                position = '周线逆势，暂不参与'
            else:
                label, bias, base = '回踩关注', 'bullish', 55
                position = '等待企稳，不追突破'
        elif point_type == 'B2':
            if invalidated:
                label, base = '结构待确认', 42
                position = '二买结构已破坏，暂不参与'
            elif wdir == 'up' and zone != 'below':
                verdict, label, bias, base = 'buy', '关注买入', 'bullish', 66
                position = '试仓 2 成，回踩不破可加'
            else:
                label = '回踩关注' if zone != 'below' else '观望'
                bias = 'bullish' if zone != 'below' else 'neutral'
                base = 52
                position = '等待周线转强或二次确认'
        else:  # B1
            label, bias, base = '左侧观察', 'neutral', 48
            position = '等待二买确认，暂不建仓'
            if wdir == 'up':
                bias, base = 'bullish', 54

    elif point_type in SELL_TYPES:
        verdict, label, bias, base = 'reduce', '减仓', 'bearish', 64
        position = '反弹减仓，不新增'
        if zone == 'below' or wdir == 'down':
            verdict, label, base = 'avoid', '回避', 68
            position = '不参与，等待底背驰'

    else:
        if wdir == 'up' and zone == 'above' and last_bi and last_bi.get('dir') == 'up':
            label, bias, base = '回踩关注', 'bullish', 54
            position = '回踩中枢上沿不破可低吸'
        elif wdir == 'down' and zone == 'below':
            verdict, label, bias, base = 'avoid', '回避', 'bearish', 60
            position = '不参与，等待底背驰'
        elif zone == 'inside':
            base = 45
            position = '中枢内震荡，等待方向选择'
        elif zone is None:
            base = 44
            position = '尚未形成有效中枢，等待结构清晰'

    # ---- 置信度修正 ----
    if verdict == 'buy':
        if wdir == 'up':
            base += 8
        elif wdir == 'down':
            base -= 10
        if zone == 'above':
            base += 4
        elif zone == 'below':
            base -= 8
    elif verdict in ('reduce', 'avoid'):
        if wdir == 'down':
            base += 8
        if zone == 'below':
            base += 5
    if invalidated:
        base -= 8
    if last_bi and not last_bi.get('confirmed'):
        base -= 3
    if not pivots:
        base -= 6

    last_date = str(klines[-1].get('date') or '')[:10]
    stale = _stale_days(last_date)
    stale_limit = 3 if period == 'min30' else 10
    if stale is not None and stale > stale_limit:
        base -= 4
    confidence = max(30, min(85, int(round(base))))

    # ---- 依据 ----
    reasons = []
    if point:
        short = {'B1': '一买', 'B2': '二买', 'B3': '三买', 'S1': '一卖', 'S2': '二卖', 'S3': '三卖'}.get(point_type, '')
        if short and point_note.startswith(short):
            reasons.append(f"{point_note}（{point.get('date')}）")
        else:
            reasons.append(f"{TYPE_NAME.get(point_type, point_type)}（{point.get('date')}）：{point_note}")
    else:
        reasons.append(f"最近 {window} 根 K 线内没有新的三类买卖点")
    if zg is not None and zd is not None:
        reasons.append(
            f"现价 {close:.2f} 位于最近中枢 {zd:.2f}~{zg:.2f} 的{ZONE_TEXT[zone] if zone else '附近'}"
        )
    if weekly.get('note'):
        reasons.append(f"周线：{weekly['note']}")
    if last_bi:
        dir_text = '上涨' if last_bi.get('dir') == 'up' else '下跌'
        confirmed = '' if last_bi.get('confirmed') else '（未确认）'
        reasons.append(f"最新一笔为{dir_text}笔{confirmed}（{last_bi.get('sDate')} → {last_bi.get('eDate')}）")
    elif dif is not None:
        side = '零轴上方' if dif >= 0 else '零轴下方'
        reasons.append(f"MACD：DIF {dif:.3f}，{side}")
    reasons = reasons[:4]

    # ---- 风险 ----
    risks = []
    if wdir == 'down' and (bias == 'bullish' or point_type in BUY_TYPES):
        risks.append('周线仍为下跌笔，日线买点可能只是反弹')
    if wdir == 'up' and (bias == 'bearish' or point_type in SELL_TYPES):
        risks.append('周线仍为多头，减仓后注意反抽')
    if zone == 'above' and zg and close > zg * 1.12:
        risks.append(f"现价高于中枢上沿 {((close / zg - 1) * 100):.0f}%，追高风险偏高")
    if invalidated:
        risks.append('该买点的结构已被后续走势破坏，信号失效')
    if last_bi and not last_bi.get('confirmed'):
        risks.append('最新一笔尚未确认，结构可能随下一笔变化')
    if stale is not None and stale > 10:
        risks.append(f'行情数据截至 {last_date}，可能滞后')
    if not pivots:
        risks.append('尚未形成有效中枢，结构判断置信度偏低')
    risks = risks[:4]

    # ---- 失效条件 ----
    invalidations = []
    if verdict == 'buy' and point:
        p_price = _f(point.get('price'))
        stop = min(x for x in (p_price, zd) if x is not None) if (p_price is not None or zd is not None) else None
        if stop is not None:
            invalidations.append(f"跌破 {stop:.2f}（买点低点与中枢下沿取低），买入依据失效")
    elif verdict in ('reduce', 'avoid') and zg is not None:
        invalidations.append(f"重新站上 {zg:.2f} 并出现新的三买，偏空判断失效")
    elif zg is not None and zd is not None:
        if zone == 'above':
            invalidations.append(f"有效跌破 {zd:.2f} 回到中枢内部，转为观望")
        elif zone == 'below':
            invalidations.append(f"重新站上 {zg:.2f}，弱势判断失效")
        else:
            invalidations.append(f"放量突破 {zg:.2f} 或跌破 {zd:.2f} 后重新评估")

    stop_level = None
    if verdict == 'buy' and point:
        p_price = _f(point.get('price'))
        candidates = [x for x in (p_price, zd) if x is not None]
        stop_level = min(candidates) if candidates else None

    return {
        'verdict': verdict,
        'label': label,
        'bias': bias,
        'confidence': confidence,
        'position': position,
        'horizon': HORIZON.get(period, HORIZON['daily']),
        'reasons': reasons,
        'risks': risks,
        'invalidations': invalidations,
        'levels': {'support': zd, 'resistance': zg, 'stop': stop_level},
        'rule': point_type or 'structure',
        'dataDate': last_date,
        'lastClose': close,
        'changePct': round(change_pct, 2),
    }
