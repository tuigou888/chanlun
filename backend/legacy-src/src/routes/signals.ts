/**
 * 信号榜单接口
 * GET /api/signals?runId=&type=B1|B2|B3&minScore=&sort=score|date&limit=
 */
import { Router } from 'express'
import { db } from '../lib/db'

const router = Router()

router.get('/', async (req, res) => {
  try {
    const sp = req.query
    const type = (sp.type as string) ?? 'ALL'
    const minScore = parseFloat((sp.minScore as string) ?? '0') || 0
    const sort = sp.sort === 'date' ? 'date' : 'score'
    const limit = Math.min(parseInt((sp.limit as string) ?? '100', 10) || 100, 300)

    let runId = (sp.runId as string) ?? undefined
    if (!runId) {
      const latest = await db.scanRun.findFirst({
        where: { status: { in: ['done', 'running', 'cancelled'] } },
        orderBy: { createdAt: 'desc' },
      })
      if (!latest) return res.json({ signals: [], run: null })
      runId = latest.id
    }
    const run = await db.scanRun.findUnique({ where: { id: runId } })

    const where: Record<string, unknown> = { runId, score: { gte: minScore } }
    if (type !== 'ALL') where.types = { contains: type }

    const signals = await db.signal.findMany({
      where,
      orderBy: sort === 'score' ? [{ score: 'desc' }, { signalDate: 'desc' }] : [{ signalDate: 'desc' }, { score: 'desc' }],
      take: limit,
    })

    return res.json({
      run,
      signals: signals.map((s) => ({
        ...s,
        types: JSON.parse(s.types),
        detail: JSON.parse(s.detail),
      })),
    })
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message })
  }
})

export default router
