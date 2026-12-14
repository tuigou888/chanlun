/**
 * 扫描任务接口（原 Next.js API Route 迁移为独立后端 REST 路由）
 */
import { Router } from 'express'
import { db } from '../lib/db'
import { getScanState, isRunning, requestStop, startScan, type ScanParams } from '../lib/scan/engine'
import { sourceStatus } from '../lib/market/eastmoney'

const router = Router()

/** GET /api/scan —— 当前扫描状态 + 最近任务 + 数据源状态 */
router.get('/', async (_req, res) => {
  try {
    const state = getScanState()
    const lastRuns = await db.scanRun.findMany({ orderBy: { createdAt: 'desc' }, take: 8 })
    res.json({
      current: { ...state, running: isRunning() },
      lastRuns,
      sources: sourceStatus(),
    })
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
})

/** POST /api/scan —— 启动扫描 */
router.post('/', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const params: ScanParams = {
    pool: ['all', 'main', 'growth', 'custom'].includes(String(body.pool)) ? (body.pool as ScanParams['pool']) : 'all',
    customCodes: typeof body.customCodes === 'string' ? body.customCodes : '',
    buy1: !!body.buy1,
    buy2: !!body.buy2,
    buy3: !!body.buy3,
    score: !!body.score,
    minScore: typeof body.minScore === 'number' ? Math.max(0, Math.min(100, body.minScore)) : 30,
    excludeST: body.excludeST !== false,
    minBars: typeof body.minBars === 'number' ? Math.max(60, Math.min(320, body.minBars)) : 90,
  }
  if (!params.buy1 && !params.buy2 && !params.buy3 && !params.score) {
    return res.status(400).json({ ok: false, message: '请至少选择一种选股策略' })
  }
  if (params.pool === 'custom' && !params.customCodes?.trim()) {
    return res.status(400).json({ ok: false, message: '自定义股票池需输入代码' })
  }
  const r = startScan(params)
  return res.status(r.ok ? 200 : 409).json(r)
})

/** DELETE /api/scan —— 停止扫描 */
router.delete('/', (_req, res) => {
  if (!isRunning()) return res.json({ ok: false, message: '当前没有运行中的扫描' })
  requestStop()
  return res.json({ ok: true, message: '已发送停止指令' })
})

export default router
