# chanlun-server · 缠论选股系统独立后端（Python Django）

前后端分离架构中的**后端服务**，监听 `3001` 端口，纯 JSON REST API。

## 目录结构

```
backend/
├── manage.py                 # Django 管理入口
├── requirements.txt          # 仅依赖 Django>=5.2
├── chanlun_server/           # Django 工程（settings/urls/wsgi）
├── api/                      # 唯一业务 app
│   ├── models.py             # Stock / ScanRun / Signal
│   ├── views.py              # 5 个 REST 接口（契约与前端 types.ts 对齐）
│   ├── cors.py               # 自研 CORS 中间件（直连部署模式用）
│   └── services/
│       ├── chanlun.py        # 缠论核心：包含合并→分型→笔→线段→中枢→MACD背驰→三类买卖点
│       ├── market.py         # 行情：东财主源+新浪备源，curl 子进程传输，熔断自动切换
│       └── scanner.py        # 多级联立选股引擎：10 线程并发 + 评分 + 分批入库
├── db/custom.db              # SQLite 数据库（已含 5224 只股票池与历史扫描信号）
├── legacy/legacy-prisma.db   # 原 TS/Prisma 后端的历史数据库（存档）
├── legacy-src/               # 原 TS/Express 后端实现（仅作对照参考，不再维护）
└── scripts/
    ├── test_chanlun.py       # 缠论结构 6 项离线校验（基于固定夹具）
    ├── verify_port.py        # Python / TS 缠论算法等价性验证（基于固定夹具）
    ├── verify_backend.sh     # 后端 REST 全链路验证（需服务运行）
    ├── fixtures/fixture.json # 缠论引擎离线测试夹具
    └── import_legacy.py      # 从 legacy-prisma.db 导入历史数据（已执行过）
```

## 快速开始

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py migrate            # 数据库已就绪时可跳过
.venv/bin/python scripts/test_chanlun.py      # 缠论引擎 6 项结构校验
.venv/bin/python manage.py runserver 0.0.0.0:3001 --noreload
```

标准用法是在两个终端分别启动本后端与 `frontend/` 前端；根目录的 `npm run dev:all`（或 `bash scripts/dev-with-backend.sh`）只是可选的编排便利脚本。

## REST 接口（与前端 `frontend/src/lib/chanlun/types.ts` 契约一致）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/scan` | 扫描状态 + 最近 8 次任务 + 数据源熔断状态 |
| POST | `/api/scan` | 启动扫描（pool: all/main/growth/custom） |
| DELETE | `/api/scan` | 停止当前扫描 |
| GET | `/api/signals` | 信号榜单（runId/type/minScore/sort/limit） |
| GET | `/api/analysis` | 个股缠论分析（60s 缓存），period: daily/weekly/min30 |
| GET | `/api/stock/search` | 代码/名称模糊搜索 |

## 关于 legacy-src/

上一代后端为 TypeScript（Express + Prisma）实现，已完成向 Django 的整体迁移，
接口契约、缠论算法行为、评分逻辑保持等价。该目录仅保留作为算法对照参考，
**不再维护**，运行时请使用本目录的 Django 实现。
