"""
缠论结构校验（6项）· 基于固定夹具离线运行

校验项：
 1. 笔顶底交替
 2. 笔的分型间隔 >= BI_MIN_GAP(4)
 3. 中枢区间合法（zg > zd）
 4. MACD 数组与原始K线对齐
 5. 买点位于笔端点且类型合法
 6. 周线合成数量合理 且 summary 非空

运行：.venv/bin/python scripts/test_chanlun.py
"""
import json
import os
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'chanlun_server.settings')

import django  # noqa: E402

django.setup()

from api.services.chanlun import (  # noqa: E402
    BI_MIN_GAP,
    BUY_TYPES,
    run_chanlun,
    synthesize_weekly,
)

FIXTURE = os.path.join(BASE, 'scripts', 'fixtures', 'fixture.json')


def check(case):
    label = f"{case['code']}:{case['period']}"
    r = run_chanlun(case['bars'])
    assert r is not None, f'{label}: run_chanlun 失败'
    errors = []

    # 1. 笔顶底交替（dir 相邻交替）
    for i in range(1, len(r['bis'])):
        if r['bis'][i]['dir'] == r['bis'][i - 1]['dir']:
            errors.append(f'笔{i}未交替: {r["bis"][i]["dir"]}')

    # 2. 笔的分型间隔 >= BI_MIN_GAP
    for b in r['bis']:
        if b['eIdx'] - b['sIdx'] < BI_MIN_GAP:
            errors.append(f'笔{b["i"]}间隔不足: {b["eIdx"] - b["sIdx"]}')

    # 3. 中枢区间合法
    for p in r['pivots']:
        if p['zg'] <= p['zd']:
            errors.append(f'中枢{p["i"]}区间非法: zg={p["zg"]} zd={p["zd"]}')
        if p['gg'] < p['zg'] or p['dd'] > p['zd']:
            errors.append(f'中枢{p["i"]}极值非法: gg={p["gg"]} dd={p["dd"]}')

    # 4. MACD 数组与原始K线对齐
    n = len(case['bars'])
    for key in ('dif', 'dea', 'hist'):
        if len(r['macd'][key]) != n:
            errors.append(f'MACD.{key}长度 {len(r["macd"][key])} != K线数 {n}')

    # 5. 买点类型合法且位于笔端点
    bi_end_idxs = {b['eIdx'] for b in r['bis']}
    for pt in r['points']:
        if pt['type'] in BUY_TYPES and pt['idx'] not in bi_end_idxs:
            errors.append(f'买点{pt["type"]}@{pt["idx"]}不在笔端点')

    # 6. 周线合成数量合理 且 summary 非空
    weekly = synthesize_weekly(case['bars'])
    if case['period'] == 'daily' and not (0 < len(weekly) <= n):
        errors.append(f'周线合成数量异常: {len(weekly)}')
    if not r['summary'] or '；' not in r['summary']:
        errors.append(f'summary 异常: {r["summary"][:30]}')

    return label, errors


def main():
    with open(FIXTURE, encoding='utf-8') as f:
        cases = json.load(f)
    all_ok = True
    for case in cases:
        label, errors = check(case)
        status = 'PASS' if not errors else 'FAIL'
        if errors:
            all_ok = False
        print(f'[{status}] {label}' + ('' if not errors else '  ' + '; '.join(errors[:5])))
    print('=' * 50)
    print('6项结构校验：' + ('全部 PASS' if all_ok else '存在 FAIL'))
    sys.exit(0 if all_ok else 1)


if __name__ == '__main__':
    main()
