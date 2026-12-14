/**
 * A股行情数据服务（多源 + 熔断自动切换）
 *
 * 数据源：
 *  1. 东方财富（主源，前复权，质量高；限流较激进，需要抖动+熔断）
 *  2. 新浪财经（备源，不复权，限流宽松）
 *
 * 熔断机制：东财连续失败 N 次后熔断 T 秒，期间自动切新浪；冷却后自动恢复东财。
 */
import { execFile } from 'node:child_process'
import type { RawKline } from '../chanlun/core'

/* ---------------- curl 基础请求 ---------------- */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'

function curlOnce(url: string, referer: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'curl',
      ['-s', '--compressed', '--http1.1', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-H', `User-Agent: ${UA}`, '-H', `Referer: ${referer}`, url],
      { maxBuffer: 20 * 1024 * 1024, timeout: timeoutMs + 3000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message).slice(0, 100)))
        if (!stdout || stdout.length < 2) return reject(new Error('empty response'))
        resolve(stdout)
      }
    )
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 带重试的 curl JSON 请求 */
async function curlJson<T = any>(url: string, referer: string, retries = 2, timeoutMs = 12000): Promise<T> {
  let lastErr: Error | null = null
  for (let i = 0; i <= retries; i++) {
    try {
      const raw = await curlOnce(url, referer, timeoutMs)
      return JSON.parse(raw) as T
    } catch (e) {
      lastErr = e as Error
      if (i < retries) await sleep(250 + i * 400)
    }
  }
  throw lastErr ?? new Error('request failed')
}

/* ---------------- 源状态管理（熔断器） ---------------- */

type SourceName = 'eastmoney' | 'sina'

interface SourceState {
  failStreak: number
  openUntil: number // 熔断开启截止时间戳
}

const sourceState: Record<SourceName, SourceState> = {
  eastmoney: { failStreak: 0, openUntil: 0 },
  sina: { failStreak: 0, openUntil: 0 },
}

const THRESHOLD = 4 // 连续失败阈值
const COOLDOWN = 75_000 // 熔断冷却 75s

function reportFailure(s: SourceName) {
  const st = sourceState[s]
  st.failStreak++
  if (st.failStreak >= THRESHOLD) {
    st.openUntil = Date.now() + COOLDOWN
    st.failStreak = 0
  }
}

function reportSuccess(s: SourceName) {
  const st = sourceState[s]
  st.failStreak = 0
  st.openUntil = 0
}

function sourceAvailable(s: SourceName): boolean {
  return Date.now() >= sourceState[s].openUntil
}

function pickOrder(preferred: SourceName): SourceName[] {
  const other: SourceName = preferred === 'eastmoney' ? 'sina' : 'eastmoney'
  return [preferred, other]
}

/** 双源依序请求，自动熔断跳过不可用源 */
async function fetchWithFailover<T>(
  preferred: SourceName,
  spec: Record<SourceName, () => { url: string; referer: string; parse: (raw: any) => T }>
): Promise<T> {
  const order = pickOrder(preferred).filter(sourceAvailable)
  const fallback = pickOrder(preferred).filter((s) => !order.includes(s))
  const seq = [...order, ...fallback]
  let lastErr: Error | null = null
  for (const s of seq) {
    try {
      const { url, referer, parse } = spec[s]()
      const result = await curlJson<any>(url, referer, s === 'eastmoney' ? 1 : 2)
      const parsed = parse(result)
      reportSuccess(s)
      return parsed
    } catch (e) {
      lastErr = e as Error
      reportFailure(s)
    }
  }
  throw lastErr ?? new Error('all sources unavailable')
}

/* ---------------- K线 ---------------- */

export type KlinePeriod = 'daily' | 'min30'

interface KlineOpts {
  lmt: number
  /** 偏好源，默认 eastmoney */
  prefer?: SourceName
}

/** 拉取K线（自动多源切换） */
export async function fetchKlines(code: string, market: number, period: KlinePeriod, opts: KlineOpts): Promise<RawKline[]> {
  const { lmt, prefer = 'eastmoney' } = opts
  const result = await fetchWithFailover<RawKline[]>(prefer, {
    eastmoney: () => {
      const secid = `${market}.${code}`
      const klt = period === 'daily' ? 101 : 30
      return {
        url: `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&klt=${klt}&fqt=1&end=20500101&lmt=${lmt}`,
        referer: 'https://quote.eastmoney.com/',
        parse: (j: any) => {
          const klines: string[] = j?.data?.klines ?? []
          if (klines.length === 0) throw new Error('eastmoney klines empty')
          return klines.map((s) => {
            const p = s.split(',')
            return { date: p[0], open: +p[1], close: +p[2], high: +p[3], low: +p[4], volume: +p[5] }
          })
        },
      }
    },
    sina: () => {
      const symbol = `${market === 1 ? 'sh' : 'sz'}${code}`
      const scale = period === 'daily' ? 240 : 30
      return {
        url: `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${symbol}&scale=${scale}&ma=no&datalen=${lmt}`,
        referer: 'https://finance.sina.com.cn/',
        parse: (arr: any[]) => {
          if (!Array.isArray(arr) || arr.length === 0) throw new Error('sina klines empty')
          return arr.map((k: any) => ({
            date: k.day.length > 10 ? k.day.slice(0, 16).replace(/:\d\d$/, '') : k.day,
            open: +k.open,
            close: +k.close,
            high: +k.high,
            low: +k.low,
            volume: +k.volume,
          }))
        },
      }
    },
  })
  return result
}

/* ---------------- 股票列表 ---------------- */

export interface StockBrief {
  code: string
  name: string
  market: number // 0=深 1=沪
  changePct?: number // 当日涨跌幅
  industry?: string
}

/** 沪深A股列表（东财优先，新浪兜底；自动剔除北交所） */
export async function fetchStockList(onProgress?: (got: number, total: number) => void): Promise<StockBrief[]> {
  // 东财列表（1-3页内快速失败到新浪）
  try {
    if (sourceAvailable('eastmoney')) {
      return await fetchEmList(onProgress)
    }
  } catch {
    reportFailure('eastmoney')
  }
  return await fetchSinaList(onProgress)
}

async function fetchEmList(onProgress?: (got: number, total: number) => void): Promise<StockBrief[]> {
  const out: StockBrief[] = []
  const pageSize = 100
  let total = 0
  let page = 1
  while (true) {
    const url = `https://push2delay.eastmoney.com/api/qt/clist/get?pn=${page}&pz=${pageSize}&po=1&np=1&fltt=2&invt=2&fid=f12&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f14,f13,f100`
    const j = await curlJson<any>(url, 'https://quote.eastmoney.com/', 1)
    const data = j?.data
    if (!data) throw new Error(`list page ${page} no data`)
    total = data.total ?? 0
    for (const d of data.diff ?? []) {
      const code = String(d.f12)
      if (/^(4|8|92)/.test(code)) continue // 剔除北交所/三板
      out.push({ code, name: String(d.f14), market: Number(d.f13), industry: d.f100 ? String(d.f100) : undefined })
    }
    onProgress?.(out.length, total)
    if (out.length >= total || (data.diff ?? []).length === 0) break
    page++
    if (page > 80) break
  }
  return out
}

async function fetchSinaList(onProgress?: (got: number, total: number) => void): Promise<StockBrief[]> {
  const out: StockBrief[] = []
  const num = 80
  const countRaw = await curlJson<string>(
    'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount?node=hs_a',
    'https://vip.stock.finance.sina.com.cn/',
    2
  )
  const total = parseInt(String(countRaw).replace(/"/g, ''), 10) || 5200
  const pages = Math.ceil(total / num)
  for (let page = 1; page <= pages; page++) {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${page}&num=${num}&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page`
    const arr = await curlJson<any[]>(url, 'https://vip.stock.finance.sina.com.cn/', 2)
    if (!Array.isArray(arr) || arr.length === 0) break
    for (const d of arr) {
      const code = String(d.code)
      const symbol = String(d.symbol)
      if (symbol.startsWith('bj') || /^(4|8|92)/.test(code)) continue // 北交所
      out.push({ code, name: String(d.name), market: symbol.startsWith('sh') ? 1 : 0, changePct: +d.changepercent })
    }
    onProgress?.(out.length, total)
    await sleep(60) // 新浪列表限速保护
  }
  return out
}

/* ---------------- 并发限制器 ---------------- */

export function createLimiter(concurrency: number) {
  let active = 0
  const queue: Array<() => void> = []
  const next = () => {
    active--
    queue.shift()?.()
  }
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    while (active >= concurrency) {
      await new Promise<void>((r) => queue.push(r))
    }
    active++
    try {
      return await fn()
    } finally {
      next()
    }
  }
}

/** 当前源状态（用于监控面板） */
export function sourceStatus() {
  const now = Date.now()
  return {
    eastmoney: { available: now >= sourceState.eastmoney.openUntil, cooldownRemainMs: Math.max(0, sourceState.eastmoney.openUntil - now) },
    sina: { available: now >= sourceState.sina.openUntil, cooldownRemainMs: Math.max(0, sourceState.sina.openUntil - now) },
  }
}
