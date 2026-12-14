"""
一次性数据迁移：将原 TS/Prisma 后端的 SQLite 数据导入 Django 数据库
（保留 5030 只股票池与历史全A扫描的 878 个信号）

运行：.venv/bin/python scripts/import_legacy.py
"""
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'chanlun_server.settings')

import django  # noqa: E402

django.setup()

from api.models import ScanRun, Signal, Stock  # noqa: E402

LEGACY_DB = BASE / 'legacy' / 'legacy-prisma.db'


def parse_dt(s):
    if not s:
        return None
    if isinstance(s, (int, float)):  # Prisma 在 SQLite 中以毫秒时间戳存储 DateTime
        return datetime.fromtimestamp(s / 1000, tz=timezone.utc)
    return datetime.fromisoformat(str(s).replace('Z', '+00:00')).astimezone(timezone.utc)


def main():
    con = sqlite3.connect(LEGACY_DB)
    con.row_factory = sqlite3.Row

    stocks = con.execute('SELECT * FROM "Stock"').fetchall()
    runs = con.execute('SELECT * FROM "ScanRun"').fetchall()
    signals = con.execute('SELECT * FROM "Signal"').fetchall()
    print(f'legacy: {len(stocks)} stocks, {len(runs)} runs, {len(signals)} signals')

    Stock.objects.all().delete()
    ScanRun.objects.all().delete()
    Signal.objects.all().delete()

    batch = []
    for r in stocks:
        batch.append(Stock(code=r['code'], name=r['name'], market=r['market'],
                           industry=r['industry'], updated_at=parse_dt(r['updatedAt'])))
        if len(batch) >= 500:
            Stock.objects.bulk_create(batch, batch_size=500)
            batch = []
    if batch:
        Stock.objects.bulk_create(batch, batch_size=500)

    for r in runs:
        ScanRun.objects.create(
            id=r['id'], status=r['status'], pool=r['pool'], params=r['params'],
            total=r['total'], processed=r['processed'], ok_count=r['okCount'],
            fail_count=r['failCount'], signal_count=r['signalCount'], error=r['error'],
            started_at=parse_dt(r['startedAt']), finished_at=parse_dt(r['finishedAt']),
            created_at=parse_dt(r['createdAt']))

    batch = []
    for s in signals:
        batch.append(Signal(
            id=s['id'], run_id=s['runId'], code=s['code'], name=s['name'],
            main_type=s['mainType'], types=s['types'], score=s['score'],
            price=s['price'], change_pct=s['changePct'], signal_date=s['signalDate'],
            detail=s['detail'], created_at=parse_dt(s['createdAt'])))
        if len(batch) >= 500:
            Signal.objects.bulk_create(batch, batch_size=500)
            batch = []
    if batch:
        Signal.objects.bulk_create(batch, batch_size=500)

    print(f'django: {Stock.objects.count()} stocks, {ScanRun.objects.count()} runs, {Signal.objects.count()} signals')
    print('import OK')


if __name__ == '__main__':
    main()
