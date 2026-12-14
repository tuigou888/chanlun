/**
 * 股票搜索接口
 * GET /api/stock/search?q= —— 代码/名称模糊搜索
 */
import { Router } from 'express'
import { db } from '../lib/db'

const router = Router()

router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q ?? '').trim()
    if (!q) return res.json({ stocks: [] })
    const stocks = await db.stock.findMany({
      where: {
        OR: [{ code: { startsWith: q } }, { name: { contains: q } }],
      },
      take: 20,
      orderBy: { code: 'asc' },
    })
    return res.json({ stocks })
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message })
  }
})

export default router
