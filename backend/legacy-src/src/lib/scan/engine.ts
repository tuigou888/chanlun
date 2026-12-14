/**
 * 多级联立选股引擎
 *
 * 评级体系（多级联立）：
 *  - 周线（由日线合成）：判定大级别方向，作为约束与加分项
 *  - 日线：主信号层，识别一买/二买/三买与背驰
 *  - 30分钟：详情页按需拉取，用于次级别精确确认
 */
import { db } from '../db'
import { fetchStockList, fetchKlines, createLimiter, type StockBrief } from '../market/eastmoney'
import {
  runChanlun,
  synthesizeWeekly,
  weeklyContext,
  type ChanPoint,
  type ChanlunResult,
  type RawKline,
} from '../chanlun/core'

export interface ScanParams {
  pool: 'all' | 'main' | 'growth' | 'custom'
  customCodes?: string
  buy1: boolean
  buy2: boolean
  buy3: boolean
  score: boolean // 综合评分模式（输出TopN榜单）
  minScore: number
  excludeST: boolean
  minBars: number
}

export interface ScanState {
  runId: string | null
  status: 'idle' | 'preparing' | 'running' | 'done' | 'failed' | 'cancelled'
  phase: string // 当前阶段描述
  params: ScanParams | null
  total: number
  processed: number
  okCount: number
  failCount: number
  found: number
  startedAt: number | null
  finishedAt: number | null
  error: string | null
  abort: boolean
}

const globalForScan = globalThis as unknown as { __chanlunScan?: ScanState }

function getState(): ScanState {
  if (!globalForScan.__chanlunScan) {
    globalForScan.__chanlunScan = {
      runId: null,
      status: 'idle',
      phase: '',
      params: null,
      total: 0,
      processed: 0,
      okCount: 0,
      failCount: 0,
      found: 0,
      startedAt: null,
      finishedAt: null,
      error: null,
      abort: false,
    }
  }
  return globalForScan.__chanlunScan
}

export function getScanState(): ScanState {
  const s = { ...getState() }
  delete (s as any).abort
  return s
}

export function isRunning(): boolean {
  const s = getState()
  return s.status === 'running' || s.status === 'preparing'
}

export function requestStop() {
  getState().abort = true
}

/* ------------------------------------------------------------------ */
/* 股票池                                                              */
/* ------------------------------------------------------------------ */

/** 确保股票列表已入库（24h缓存），返回筛选后的股票池 */
async function ensurePool(params: ScanParams): Promise<StockBrief[]> {
  const now = Date.now()
  const count = await db.stock.count()
  let list: StockBrief[] = []
  if (count === 0) {
    const fetched = await fetchStockList()
    if (fetched.length === 0) throw new Error('股票列表拉取失败')
    // 分批入库（空表直接插入）
    for (let i = 0; i < fetched.length; i += 500) {
      await db.stock.createMany({
        data: fetched.slice(i, i + 500).map((s) => ({ code: s.code, name: s.name, market: s.market, industry: s.industry ?? null })),
      })
    }
    list = fetched
  } else {
    const rows = await db.stock.findMany()
    list = rows.map((r) => ({ code: r.code, name: r.name, market: r.market, industry: r.industry ?? undefined }))
    // 后台静默刷新（不阻塞扫描）：清空重插
    if (rows[0] && now - rows[0].updatedAt.getTime() > 24 * 3600 * 1000) {
      fetchStockList()
        .then(async (fresh) => {
          if (fresh.length === 0) return
          await db.stock.deleteMany({})
          for (let i = 0; i < fresh.length; i += 500) {
            await db.stock.createMany({
              data: fresh.slice(i, i + 500).map((s) => ({ code: s.code, name: s.name, market: s.market, industry: s.industry ?? null })),
            })
          }
        })
        .catch(() => {})
    }
  }

  let pool = list
  if (params.pool === 'main') pool = pool.filter((s) => /^(60|00)/.test(s.code))
  else if (params.pool === 'growth') pool = pool.filter((s) => /^(30|68)/.test(s.code))
  else if (params.pool === 'custom') {
    const codes = (params.customCodes ?? '')
      .split(/[,，\s]+/)
      .map((c) => c.trim())
      .filter(Boolean)
    const set = new Set(codes)
    if (set.size > 0) pool = pool.filter((s) => set.has(s.code))
  }
  if (params.excludeST) pool = pool.filter((s) => !s.name.includes('ST') && !s.name.includes('退'))
  return pool
}

/* ------------------------------------------------------------------ */
/* 信号评分（多级联立）                                                 */
/* ------------------------------------------------------------------ */

export interface SignalCandidate {
  code: string
  name: string
  mainType: 'B1' | 'B2' | 'B3'
  types: string[]
  score: number
  price: number
  changePct: number
  signalDate: string
  detail: Record<string, unknown>
}

/** 最近中枢上沿（价格位置加分用） */
function lastZg(r: ChanlunResult): number | null {
  return r.pivots.length ? r.pivots[r.pivots.length - 1].zg : null
}

function scorePoints(
  r: ChanlunResult,
  weekly: { direction: 'up' | 'down' | 'osc'; note: string },
  params: ScanParams,
  source: string
): SignalCandidate | null {
  const raw = r.merged.length
  const lastBar = raw - 1
  const lastClose = r.merged[lastBar]?.close ?? 0
  const prevClose = r.merged[Math.max(0, lastBar - 1)]?.close ?? lastClose
  const changePct = prevClose > 0 ? ((lastClose - prevClose) / prevClose) * 100 : 0
  const zg = lastZg(r)
  const lastDif = r.macd.dif[r.macd.dif.length - 1] ?? 0

  // 仅取近端信号（最近12根合并K线内的买点视为"当前有效"）
  const recent = r.points.filter(
    (p) => (p.type === 'B1' || p.type === 'B2' || p.type === 'B3') && p.idx >= lastBar - 12
  )
  if (recent.length === 0) return null

  // 周线方向加成
  const weeklyBonus = weekly.direction === 'up' ? 12 : weekly.direction === 'osc' ? 6 : 0

  let best: ChanPoint | null = null
  let bestScore = 0
  const reasons: string[] = []

  for (const p of recent) {
    let sc = p.score
    const why: string[] = []
    if (p.type === 'B3') {
      why.push('三买：中枢突破回抽确认')
    } else if (p.type === 'B2') {
      why.push('二买：回调不破前低')
    } else if (p.type === 'B1') {
      why.push('一买：底背驰')
    }
    if (weekly.direction === 'up') why.push('周线多头共振')
    else if (weekly.direction === 'osc') why.push('周线震荡中性')
    if (p.idx >= lastBar - 6) {
      sc += 5
      why.push('信号新鲜（近端出现）')
    }
    if (zg !== null && lastClose > zg) {
      sc += 3
      why.push('价格站上中枢上沿')
    }
    if (lastDif > 0) {
      sc += 2
      why.push('MACD零轴上方')
    }
    sc += weeklyBonus
    if (sc > bestScore) {
      bestScore = sc
      best = p
    }
    reasons.push(`${p.type}(${p.date}): ${p.note}`)
  }

  if (!best) return null
  const score = Math.min(100, Math.round(bestScore * 10) / 10)
  if (score < params.minScore) return null

  const types = [...new Set(recent.map((p) => p.type))]
  const weeklyNote = weekly.note

  return {
    code: '',
    name: '',
    mainType: best.type as 'B1' | 'B2' | 'B3',
    types,
    score,
    price: lastClose,
    changePct,
    signalDate: best.date,
    detail: {
      reasons,
      mainNote: best.note,
      weekly: { direction: weekly.direction, note: weeklyNote },
      lastPivot: r.pivots.length
        ? (() => {
            const p = r.pivots[r.pivots.length - 1]
            return { zg: p.zg, zd: p.zd, sDate: p.sDate, eDate: p.eDate }
          })()
        : null,
      biCount: r.bis.length,
      pivotCount: r.pivots.length,
      source,
      summary: r.summary,
    },
  }
}

/* ------------------------------------------------------------------ */
/* 单只股票分析                                                        */
/* ------------------------------------------------------------------ */

function strategyMatch(mainType: string, params: ScanParams): boolean {
  // 综合评分模式下所有类型都参与榜单；否则需命中勾选的策略
  if (params.score && !params.buy1 && !params.buy2 && !params.buy3) return true
  if (mainType === 'B3' && params.buy3) return true
  if (mainType === 'B2' && params.buy2) return true
  if (mainType === 'B1' && params.buy1) return true
  return false
}

async function analyzeStock(stock: StockBrief, params: ScanParams, limiter: ReturnType<typeof createLimiter>): Promise<SignalCandidate | null> {
  return limiter(async () => {
    // 源间抖动，降低限流概率
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 90))
    let source = 'eastmoney'
    let daily: RawKline[] = []
    try {
      daily = await fetchKlines(stock.code, stock.market, 'daily', { lmt: 320, prefer: 'eastmoney' })
    } catch {
      source = 'sina'
      daily = await fetchKlines(stock.code, stock.market, 'daily', { lmt: 320, prefer: 'sina' })
    }
    if (daily.length < params.minBars) return null

    const r = runChanlun(daily)
    if (!r) return null
    const weekly = weeklyContext(synthesizeWeekly(daily))
    const cand = scorePoints(r, weekly, params, source)
    if (!cand || !strategyMatch(cand.mainType, params)) return null
    cand.code = stock.code
    cand.name = stock.name
    return cand
  })
}

/* ------------------------------------------------------------------ */
/* 扫描主流程                                                          */
/* ------------------------------------------------------------------ */

async function runScan(params: ScanParams) {
  const st = getState()
  try {
    st.status = 'preparing'
    st.phase = '获取股票列表…'
    const pool = await ensurePool(params)
    if (st.abort) throw new Error('CANCELLED')
    st.status = 'running'
    st.phase = '扫描K线与缠论结构…'
    st.total = pool.length
    st.processed = 0
    st.okCount = 0
    st.failCount = 0
    st.found = 0

    const run = await db.scanRun.create({
      data: {
        status: 'running',
        pool: params.pool,
        params: JSON.stringify(params),
        total: pool.length,
        startedAt: new Date(),
      },
    })
    st.runId = run.id

    const limiter = createLimiter(10)
    const CONCURRENCY_SIGNALS = 10
    const buffer: SignalCandidate[] = []
    let persisted = 0

    const flushSignals = async () => {
      if (buffer.length === 0) return
      const rows = buffer.splice(0, buffer.length).map((c) => ({
        runId: run.id,
        code: c.code,
        name: c.name,
        mainType: c.mainType,
        types: JSON.stringify(c.types),
        score: c.score,
        price: c.price,
        changePct: c.changePct,
        signalDate: c.signalDate,
        detail: JSON.stringify(c.detail),
      }))
      await db.signal.createMany({ data: rows })
      persisted += rows.length
      st.found = persisted
    }

    let cursor = 0
    const workers = Array.from({ length: CONCURRENCY_SIGNALS }, () =>
      (async () => {
        while (true) {
          if (st.abort) return
          const next = takeNext()
          if (next === null) return
          try {
            const cand = await analyzeStock(next, params, limiter)
            st.okCount++
            if (cand) buffer.push(cand)
          } catch {
            st.failCount++
          }
          st.processed++
          if (buffer.length >= 40) await flushSignals()
          if (st.processed % 60 === 0) {
            await db.scanRun.update({ where: { id: run.id }, data: { processed: st.processed, okCount: st.okCount, failCount: st.failCount, signalCount: st.found } })
            await flushSignals()
          }
        }
      })()
    )

    function takeNext(): StockBrief | null {
      if (cursor >= pool.length) return null
      return pool[cursor++]
    }

    await Promise.all(workers)
    await flushSignals()

    if (st.abort) {
      await db.scanRun.update({ where: { id: run.id }, data: { status: 'cancelled', processed: st.processed, okCount: st.okCount, failCount: st.failCount, signalCount: st.found, finishedAt: new Date() } })
      st.status = 'cancelled'
      st.phase = '已取消'
    } else {
      await db.scanRun.update({ where: { id: run.id }, data: { status: 'done', processed: st.processed, okCount: st.okCount, failCount: st.failCount, signalCount: st.found, finishedAt: new Date() } })
      st.status = 'done'
      st.phase = `完成：扫描 ${st.okCount} 只，命中 ${st.found} 个信号`
    }
    st.finishedAt = Date.now()
  } catch (e) {
    const st2 = getState()
    if ((e as Error).message === 'CANCELLED') {
      st2.status = 'cancelled'
      st2.phase = '已取消'
    } else {
      st2.status = 'failed'
      st2.error = (e as Error).message
      st2.phase = `失败：${st2.error}`
      if (st2.runId) {
        await db.scanRun.update({ where: { id: st2.runId }, data: { status: 'failed', error: st2.error, finishedAt: new Date() } }).catch(() => {})
      }
    }
    st2.finishedAt = Date.now()
  }
}

export function startScan(params: ScanParams): { ok: boolean; message: string } {
  const st = getState()
  if (st.status === 'running' || st.status === 'preparing') {
    return { ok: false, message: '已有扫描任务在运行中' }
  }
  st.status = 'preparing'
  st.phase = '初始化…'
  st.params = params
  st.runId = null
  st.total = 0
  st.processed = 0
  st.okCount = 0
  st.failCount = 0
  st.found = 0
  st.startedAt = Date.now()
  st.finishedAt = null
  st.error = null
  st.abort = false
  // 异步启动
  runScan(params).catch((e) => {
    const st2 = getState()
    st2.status = 'failed'
    st2.error = (e as Error).message
  })
  return { ok: true, message: '扫描已启动' }
}
