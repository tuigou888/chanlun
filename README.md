# 缠论选股系统 · 前后端分离架构

基于**缠论**（分型 → 笔 → 线段 → 中枢 → 背驰 → 三类买卖点）的 A 股选股系统，
前端为纯 UI 层（Next.js 16），后端为独立的 **Python Django** 服务，二者仅通过 REST API 通信。

```
┌────────────────────────┐         REST (JSON)          ┌──────────────────────────┐
│  前端 chanlun-frontend │  ── /api/* ───────────────▶  │ 后端 chanlun-server      │
│  Next.js 16 :3000      │  ◀── ECharts 标注图数据 ───  │ Django 5.2 :3001         │
│  纯展示 · 无业务逻辑    │                              │ 缠论引擎/行情/扫描/SQLite │
└────────────────────────┘                              └──────────────────────────┘
```

## 目录结构

```
├── frontend/                   # 前端源码（Next.js 纯 UI 层）
│   ├── src/
│   │   ├── app/page.tsx        # 单页主界面
│   │   ├── components/         # chan-chart / scan-panel / signal-list / stock-detail
│   │   └── lib/
│   │       ├── api.ts          # API 客户端（网关模式 / 直连模式自适应）
│   │       └── chanlun/types.ts # 与后端契约对齐的纯类型定义
│   ├── public/
│   └── package.json            # 前端依赖与构建脚本
├── backend/                    # Django 后端（详见 backend/README.md）
│   ├── api/services/chanlun.py # 缠论核心算法（纯函数，可单测）
│   ├── api/services/market.py  # 行情多源（东财主源+新浪备源）+ 熔断
│   ├── api/services/scanner.py # 全市场扫描引擎（10 线程并发）
│   ├── db/custom.db            # 预置 5224 只股票池与历史信号
│   ├── legacy-src/             # 旧 TS/Express 实现存档（仅供参考）
│   └── scripts/                # 离线测试、等价性校验、全链路验证
├── scripts/
│   ├── dev-with-backend.sh     # 一键同时启动后端(3001)+前端(3000)
│   └── package_code.py         # 源码打包脚本
├── package.json                # 仓库级编排脚本（dev/build/verify）
└── Caddyfile                   # 沙箱网关：XTransformPort 查询参数端口转发
```

## 快速开始

### 方式一：分别启动（标准用法，前后端完全独立）

先安装依赖：

```bash
# 前端依赖
cd frontend
bun install            # 或 npm install / pnpm install
cd ..

# 后端依赖
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ..
```

然后开两个终端分别启动：

```bash
# 终端 1 —— 后端（端口 3001）
cd backend
.venv/bin/python manage.py runserver 0.0.0.0:3001 --noreload

# 终端 2 —— 前端（端口 3000，直连模式）
cd frontend
cp .env.example .env.local        # 设置 NEXT_PUBLIC_API_BASE=http://127.0.0.1:3001
npm run dev                       # 仅启动前端自身
```

### 方式二：根目录一键编排（可选便利脚本）

前后端仍按上述方式启动，只是由脚本替你在一个终端里依次拉起：

```bash
npm run dev:all        # 或 bash scripts/dev-with-backend.sh
# 另有：npm run dev:backend / npm run dev:frontend
```

### 接入模式说明（frontend/src/lib/api.ts 自动适配）

| 模式 | 条件 | 说明 |
| --- | --- | --- |
| 网关模式（默认） | 未设置 `NEXT_PUBLIC_API_BASE` | 请求为相对路径并自动携带 `XTransformPort=3001`，由 Caddy 网关转发，同源免 CORS |
| 直连模式 | 设置 `NEXT_PUBLIC_API_BASE` | 前端直接跨域访问后端，后端已启用 CORS |

## REST 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET/POST/DELETE | `/api/scan` | 扫描状态 / 启动扫描 / 停止扫描 |
| GET | `/api/signals` | 信号榜单（runId/type/minScore/sort/limit） |
| GET | `/api/analysis` | 个股缠论分析（daily/weekly/min30，60s 缓存） |
| GET | `/api/stock/search` | 代码/名称模糊搜索 |

响应字段与前端 `frontend/src/lib/chanlun/types.ts` 严格对齐。

## 测试

```bash
# 缠论引擎 6 项结构校验（离线夹具，无需网络）
cd backend && python3 scripts/test_chanlun.py

# Python / TypeScript 缠论算法等价性验证（离线夹具）
cd backend && python3 scripts/verify_port.py

# 后端全链路验证（启动服务→接口→真实扫描→停止）
bash backend/scripts/verify_backend.sh
```

## 数据说明

- `backend/db/custom.db`：已预置 **5224 只沪深A股** 股票池
  （来自东方财富，自动剔除北交所/三板）与历史扫描信号，开箱即用。
- 股票池超过 24 小时会在扫描时后台静默刷新。
- 行情数据：东方财富前复权 K 线为主源（curl 子进程传输以规避 TLS 指纹拦截），
  新浪财经为备源；连续失败 4 次熔断 75 秒自动切换，无需人工干预。

## 常见问题

- **端口冲突**：后端 3001、前端 3000，被占用时先释放端口或修改对应配置。
- **东财限流**：引擎内置限流（并发 10 + 随机抖动 + 熔断），全 A 扫描约需 10-20 分钟。
- **Python 版本**：要求 3.10+（Django 5.2）。
