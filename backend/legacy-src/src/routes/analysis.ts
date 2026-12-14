/**
 * 个股缠论分析接口（含 60s 进程内缓存）
 * GET /api/analysis?code=600519&market=1&period=daily|weekly|min30
 */
import { Router } from 'express'
import { db } from '../lib/db'
import { fetchKlines, type KlinePeriod } from '../lib/market/eastmoney'
import {
  runChanlun,
  synthesizeWeekly,
  weeklyContext,
  type RawKline,
} from '../lib/chanlun/core'

const router = Router()

const CACHE_TTL = 60_000
const globalForCache = globalThis as unknown as {
  __analysisCache?: Map<string, { at: number; data: unknown }>
}

interface CacheEntry {
  at: number
  data: unknown
}

function getCache(): Map<string, CacheEntry> {
  if (!globalForCache.__analysisCache) globalForCache.__analysisCache = new Map()
  return globalForCache.__analysisCache
}

const PERIODS: Record<string, { klinePeriod: KlinePeriod | 'weekly'; lmt: number }> = {
  daily: { klinePeriod: 'daily', lmt: 320 },
  weekly: { klinePeriod: 'weekly', lmt: 520 },
  min30: { klinePeriod: 'min30', lmt: 480 },
}

router.get('/', async (req, res) => {
  const sp = req.query
  const code = String(sp.code ?? '').trim()
  const period = String(sp.period ?? 'daily')
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: '股票代码不合法' })
  }
  if (!PERIODS[period]) {
    return res.status(400).json({ error: '不支持的周期' })
  }

  const stock = await db.stock.findUnique({ where: { code } })
  const market = stock?.market ?? (/^(6|9)/.test(code) ? 1 : 0)
  const name = stock?.name ?? code

  const cacheKey = `${code}:${period}`
  const cache = getCache()
  const cached = cache.get(cacheKey)
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return res.json({ ...(cached.data as object), stock: { code, name, market } })
  }

  const { klinePeriod, lmt } = PERIODS[period]
  let bars: RawKline[]
  let weekly: ReturnType<typeof weeklyContext> | null = null

  try {
    if (klinePeriod === 'weekly') {
      const daily = await fetchKlines(code, market, 'daily', { lmt, prefer: 'eastmoney' })
      bars = synthesizeWeekly(daily)
    } else {
      bars = await fetchKlines(code, market, klinePeriod, { lmt, prefer: 'eastmoney' })
    }
  } catch (e) {
    return res.status(502).json({ error: `K线拉取失败：${(e as Error).message}` })
  }

  if (bars.length < 30) {
    return res.status(422).json({ error: `K线数据不足（仅${bars.length}根）` })
  }

  const r = runChanlun(bars)
  if (!r) {
    return res.status(422).json({ error: '缠论结构计算失败' })
  }

  if (period === 'daily') {
    // 多级联立：由更长日线合成周线判定方向
    try {
      const longer = await fetchKlines(code, market, 'daily', { lmt: 520, prefer: 'eastmoney' })
      weekly = weeklyContext(synthesizeWeekly(longer.length > bars.length ? longer : bars))
    } catch {
      weekly = weeklyContext(synthesizeWeekly(bars))
    }
  }

  const lastClose = bars[bars.length - 1].close
  const prevClose = bars.length > 1 ? bars[bars.length - 2].close : lastClose
  const data = {
    stock: { code, name, market },
    period,
    klines: bars,
    merged: r.merged,
    fractals: r.fractals,
    bis: r.bis,
    segs: r.segs,
    pivots: r.pivots,
    points: r.points,
    macd: r.macd,
    summary: r.summary,
    weeklyContext: weekly,
    lastClose,
    changePct: prevClose > 0 ? ((lastClose - prevClose) / prevClose) * 100 : 0,
  }
  cache.set(cacheKey, { at: Date.now(), data })
  return res.json(data)
})

export default router
