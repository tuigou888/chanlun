/**
 * 缠论选股系统 · 独立后端服务（前后端分离架构）
 *
 * 职责：缠论识别引擎 + 行情数据服务 + 扫描引擎 + 数据库，全部收敛在本服务内。
 * 前端（Next.js 纯 UI 层）仅通过 HTTP REST 调用本服务，两者可独立开发/部署。
 *
 * 两种接入方式：
 *  1. 沙箱网关：GET /api/xxx?XTransformPort=3001 → Caddy 反代到 localhost:3001
 *  2. 直连部署：前端设置 NEXT_PUBLIC_API_BASE=http://后端地址:3001（本服务已开启 CORS）
 */
import express from 'express'
import cors from 'cors'
import scanRouter from './routes/scan'
import signalsRouter from './routes/signals'
import analysisRouter from './routes/analysis'
import stockRouter from './routes/stock'

const app = express()

// 前后端分离：允许前端跨域直连（生产部署建议收紧为白名单 origin）
app.use(cors())
app.use(express.json({ limit: '1mb' }))

/** GET /api/health —— 健康检查 */
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'chanlun-server', time: new Date().toISOString() })
})

app.use('/api/scan', scanRouter)
app.use('/api/signals', signalsRouter)
app.use('/api/analysis', analysisRouter)
app.use('/api/stock', stockRouter)

// 404 兜底
app.use((_req, res) => {
  res.status(404).json({ error: '接口不存在' })
})

// 统一错误兜底
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[server] unhandled error:', err.message)
  res.status(500).json({ error: '服务器内部错误' })
})

// 独立后端固定端口（沙箱网关按此端口转发，勿改）
const PORT = 3001

app.listen(PORT, () => {
  console.log(`[chanlun-server] 独立后端已启动: http://localhost:${PORT}`)
  console.log('[chanlun-server] 接口清单: /api/health /api/scan /api/signals /api/analysis /api/stock/search')
})
