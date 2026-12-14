"""
等价性验证：Python 版缠论算法 vs TypeScript 版基准结果（fixture.json）

比对维度（逐项精确比对）：
  合并K线 / 分型 / 笔 / 线段 / 中枢 / 买卖点（含note文案）/ MACD数组 / summary文案 / 周线方向

运行：backend/.venv/bin/python backend/scripts/verify_port.py
  （或任意 Python：python backend/scripts/verify_port.py）
"""
import json
import math
import os
import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
FIXTURE = BACKEND_ROOT / 'scripts' / 'fixtures' / 'fixture.json'
sys.path.insert(0, str(BACKEND_ROOT))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'chanlun_server.settings')

import django  # noqa: E402

django.setup()

from api.services.chanlun import run_chanlun, synthesize_weekly, weekly_context  # noqa: E402

TOL = 1e-9


def eq(a, b, path, fails):
    """结构化逐项比对（浮点用容差，字符串精确）"""
    if isinstance(a, float) or isinstance(b, float):
        if a is None or b is None or not math.isclose(a, b, rel_tol=0, abs_tol=TOL):
            fails.append(f'{path}: py={a!r} ts={b!r}')
        return
    if isinstance(a, dict) and isinstance(b, dict):
        keys = set(a) | set(b)
        for k in sorted(keys):
            eq(a.get(k), b.get(k), f'{path}.{k}', fails)
        return
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            fails.append(f'{path}: len py={len(a)} ts={len(b)}')
            return
        for i, (x, y) in enumerate(zip(a, b)):
            eq(x, y, f'{path}[{i}]', fails)
        return
    if a != b:
        fails.append(f'{path}: py={a!r} ts={b!r}')


def main():
    with open(FIXTURE, encoding='utf-8') as f:
        cases = json.load(f)

    total_fails = 0
    for case in cases:
        label = f"{case['code']}:{case['period']}"
        py = run_chanlun(case['bars'])
        ts = case['result']
        fails = []
        if py is None:
            fails.append('run_chanlun returned None')
        else:
            eq({k: v for k, v in py.items() if k != 'summary'}, {k: v for k, v in ts.items() if k != 'summary'}, label, fails)
            if py['summary'] != ts['summary']:
                fails.append(f'{label}.summary:\n  py={py["summary"]}\n  ts={ts["summary"]}')
        py_weekly = weekly_context(synthesize_weekly(case['bars']))
        eq(py_weekly, case['weekly'], f'{label}.weekly', fails)

        status = 'PASS' if not fails else 'FAIL'
        print(f'[{status}] {label}: merged={len(ts["merged"])} bis={len(ts["bis"])} segs={len(ts["segs"])} '
              f'pivots={len(ts["pivots"])} points={len(ts["points"])}')
        for msg in fails[:10]:
            print('   ', msg)
        total_fails += len(fails)

    print('=' * 60)
    print(f'结果：{"全部等价 PASS" if total_fails == 0 else f"共 {total_fails} 处不一致 FAIL"}')
    sys.exit(0 if total_fails == 0 else 1)


if __name__ == '__main__':
    main()
