"""数据模型：股票 / 扫描任务 / 选股信号"""
import uuid

from django.db import models


def gen_id() -> str:
    return 'c' + uuid.uuid4().hex[:24]


class Stock(models.Model):
    """股票基础信息（来自东方财富股票列表）"""
    code = models.CharField(max_length=10, primary_key=True)  # 6位代码，如 600519
    name = models.CharField(max_length=64)
    market = models.IntegerField()  # 0=深 1=沪
    industry = models.CharField(max_length=64, null=True, blank=True)  # 东财行业板块
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'stock'


class ScanRun(models.Model):
    """一次全市场扫描任务"""
    id = models.CharField(max_length=32, primary_key=True, default=gen_id)
    status = models.CharField(max_length=16)  # running / done / failed / cancelled
    pool = models.CharField(max_length=16)  # all / main / growth / custom
    params = models.TextField()  # JSON 扫描参数
    total = models.IntegerField(default=0)
    processed = models.IntegerField(default=0)
    ok_count = models.IntegerField(default=0)
    fail_count = models.IntegerField(default=0)
    signal_count = models.IntegerField(default=0)
    error = models.TextField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'scan_run'


class Signal(models.Model):
    """选股信号"""
    id = models.CharField(max_length=32, primary_key=True, default=gen_id)
    run = models.ForeignKey(ScanRun, on_delete=models.CASCADE, related_name='signals', db_column='run_id')
    code = models.CharField(max_length=10)
    name = models.CharField(max_length=64)
    main_type = models.CharField(max_length=8)  # BUY1 / BUY2 / BUY3（存 B1/B2/B3）
    types = models.TextField()  # JSON 数组，命中的全部信号类型
    score = models.FloatField()  # 综合评分 0-100
    price = models.FloatField()  # 最新收盘价
    change_pct = models.FloatField()  # 最新涨跌幅
    signal_date = models.CharField(max_length=32)  # 主信号日期
    detail = models.TextField()  # JSON：中枢/背驰/周线方向等明细
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'signal'
        indexes = [
            models.Index(fields=['run', 'score']),
            models.Index(fields=['code']),
        ]
