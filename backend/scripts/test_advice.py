"""操作建议规则引擎校验（离线，无需网络/行情）

运行：python3 scripts/test_advice.py
"""
import os
import sys
from datetime import date, timedelta

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)

from api.services.advice import build_advice  # noqa: E402


def make_analysis(
    *,
    points=None,
    weekly='up',
    close=11.5,
    zg=11.0,
    zd=10.0,
    bi_dir='up',
    confirmed=True,
    pivots=True,
    last_date=None,
    n=60,
):
    end = last_date or date.today()
    klines = []
    for i in range(n):
        d = end - timedelta(days=n - 1 - i)
        klines.append(
            {
                'date': d.isoformat(),
                'open': 10.0,
                'high': 11.6,
                'low': 9.8,
                'close': close if i == n - 1 else 10.5,
                'volume': 1000,
            }
        )
    data = {
        'period': 'daily',
        'klines': klines,
        'pivots': (
            [
                {
                    'zd': zd,
                    'zg': zg,
                    'sDate': klines[-20]['date'],
                    'eDate': klines[-10]['date'],
                }
            ]
            if pivots
            else []
        ),
        'points': points or [],
        'bis': [
            {
                'dir': bi_dir,
                'confirmed': confirmed,
                'sDate': klines[-6]['date'],
                'eDate': klines[-1]['date'],
            }
        ],
        'macd': {'dif': [0.12], 'dea': [0.08], 'hist': [0.08]},
        'weeklyContext': {'direction': weekly, 'note': f'周线方向 {weekly}'},
    }
    return data


def recent_point(data, *, type_, note, price):
    return {
        'type': type_,
        'date': data['klines'][-3]['date'],
        'price': price,
        'note': note,
        'score': 30,
    }


CASES = []


def case(fn):
    CASES.append(fn)
    return fn


@case
def b3_weekly_up_is_buy():
    d = make_analysis(weekly='up')
    d['points'] = [recent_point(d, type_='B3', note='三买：突破中枢 10.00~11.00 后回抽至 11.10 不回中枢', price=11.1)]
    a = build_advice(d)
    assert a['verdict'] == 'buy', a
    assert a['label'] == '关注买入', a
    assert a['confidence'] >= 70, a
    assert '2 成' in a['position'], a
    assert a['levels']['resistance'] == 11.0, a
    assert a['reasons'], a


@case
def b3_weekly_down_is_watch_with_risk():
    d = make_analysis(weekly='down')
    d['points'] = [recent_point(d, type_='B3', note='三买：突破中枢 10.00~11.00 后回抽至 11.10 不回中枢', price=11.1)]
    a = build_advice(d)
    assert a['verdict'] == 'watch', a
    assert any('周线' in r for r in a['risks']), a


@case
def sell_point_below_pivot_is_bearish():
    d = make_analysis(weekly='down', close=9.5)
    d['points'] = [recent_point(d, type_='S3', note='三卖：跌破中枢后反抽至 10.10 不回中枢', price=10.1)]
    a = build_advice(d)
    assert a['verdict'] in ('reduce', 'avoid'), a
    assert a['bias'] == 'bearish', a
    assert a['confidence'] >= 60, a


@case
def no_point_above_pivot_is_pullback_watch():
    d = make_analysis(weekly='up', close=11.5, bi_dir='up', confirmed=True)
    a = build_advice(d)
    assert a['verdict'] == 'watch', a
    assert a['label'] == '回踩关注', a
    assert a['bias'] == 'bullish', a


@case
def no_pivot_lowers_confidence():
    d = make_analysis(weekly='osc', pivots=False)
    a = build_advice(d)
    assert a['confidence'] <= 45, a
    assert any('中枢' in r for r in a['risks']), a
    assert a['levels']['support'] is None, a


@case
def invalidated_b3_downgrades():
    d = make_analysis(weekly='up')
    d['points'] = [
        recent_point(d, type_='B3', note='三买：突破中枢 10.00~11.00 后回抽至 11.10 不回中枢（结构已破坏）', price=11.1)
    ]
    a = build_advice(d)
    assert a['verdict'] == 'watch', a
    assert a['label'] == '结构待确认', a
    assert any('结构' in r for r in a['risks']), a


@case
def stale_data_flagged():
    d = make_analysis(last_date=date.today() - timedelta(days=40))
    a = build_advice(d)
    assert any('滞后' in r for r in a['risks']), a


@case
def insufficient_data_returns_none():
    assert build_advice({'klines': []}) is None
    assert build_advice(None) is None


def main():
    failed = 0
    for fn in CASES:
        try:
            fn()
            print(f'  PASS  {fn.__name__}')
        except AssertionError as e:
            failed += 1
            print(f'  FAIL  {fn.__name__}: {e}')
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f'  ERROR {fn.__name__}: {e!r}')
    print(f'\n{len(CASES) - failed}/{len(CASES)} passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
