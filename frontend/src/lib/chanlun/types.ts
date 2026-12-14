/**
 * 前后端 API 契约类型 + 信号元数据（纯 UI 前端使用）
 *
 * 前后端分离架构：缠论算法实现已全部迁至独立后端服务
 * backend/（Django），本文件仅为后端 REST 接口的类型契约，
 * 保持前端与后端响应结构对齐（纯类型，无运行时逻辑）。
 */

/* ---------------- 缠论结构类型（与后端 core.ts 对齐） ---------------- */

export interface RawKline {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface MergedKline {
  idx: number // 合并后K线序号
  date: string // 该组合并K线的结束日期
  dateStart: string // 开始日期
  high: number
  low: number
  open: number
  close: number
  volume: number
  srcIdxs: number[] // 对应原始K线下标
}

export interface Fractal {
  type: 'top' | 'bottom'
  idx: number // 分型中间合并K线序号
  date: string
  price: number // 顶=高点，底=低点
}

export interface Bi {
  i: number // 笔序号
  dir: 'up' | 'down'
  confirmed: boolean
  sIdx: number
  eIdx: number // 起止合并K线序号（分型中间K线）
  sDate: string
  eDate: string
  sPrice: number
  ePrice: number
  high: number
  low: number // 该笔范围内合并K线的最高/最低
  srcStart: number
  srcEnd: number // 对应原始K线区间（用于MACD切片）
}

export interface Segment {
  i: number
  dir: 'up' | 'down'
  sIdx: number
  eIdx: number
  sDate: string
  eDate: string
  sPrice: number
  ePrice: number
  biStart: number
  biEnd: number
  confirmed: boolean
}

export interface Pivot {
  i: number
  sIdx: number
  eIdx: number
  sDate: string
  eDate: string
  zg: number // 中枢上沿 = min(前三笔高点)
  zd: number // 中枢下沿 = max(前三笔低点)
  gg: number // 震荡最高
  dd: number // 震荡最低
  biStart: number
  biEnd: number
}

export type PointType = 'B1' | 'B2' | 'B3' | 'S1' | 'S2' | 'S3' | 'DIV_B' | 'DIV_S'

export interface ChanPoint {
  type: PointType
  idx: number // 合并K线序号
  date: string
  price: number
  note: string
  score: number // 信号贡献分
}

export interface MacdData {
  dif: number[]
  dea: number[]
  hist: number[] // MACD柱 = 2*(DIF-DEA)，与原始K线对齐
}

/* ---------------- 接口响应类型 ---------------- */

export type Period = 'daily' | 'weekly' | 'min30'

export interface Advice {
  verdict: 'buy' | 'watch' | 'reduce' | 'avoid'
  label: string
  bias: 'bullish' | 'neutral' | 'bearish'
  confidence: number
  position: string
  horizon: string
  reasons: string[]
  risks: string[]
  invalidations: string[]
  levels: { support: number | null; resistance: number | null; stop: number | null }
  rule: string
  dataDate: string
  lastClose: number
  changePct: number
}

export interface AnalysisResponse {
  stock: { code: string; name: string; market: number }
  period: Period
  klines: RawKline[]
  merged: MergedKline[]
  fractals: Fractal[]
  bis: Bi[]
  segs: Segment[]
  pivots: Pivot[]
  points: ChanPoint[]
  macd: MacdData
  summary: string
  weeklyContext: { direction: 'up' | 'down' | 'osc'; note: string } | null
  lastClose: number
  changePct: number
  advice?: Advice | null
  error?: string
}

export interface SignalRow {
  id: string
  code: string
  name: string
  mainType: 'B1' | 'B2' | 'B3'
  types: string[]
  score: number
  price: number
  changePct: number
  signalDate: string
  detail: {
    reasons: string[]
    mainNote: string
    weekly: { direction: 'up' | 'down' | 'osc'; note: string }
    lastPivot: { zg: number; zd: number; sDate: string; eDate: string } | null
    biCount: number
    pivotCount: number
    source: string
    summary: string
  }
  runId: string
  createdAt: string
}

export interface ScanRunRow {
  id: string
  status: string
  pool: string
  total: number
  processed: number
  okCount: number
  failCount: number
  signalCount: number
  error: string | null
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
}

export interface ScanStatusResponse {
  current: {
    runId: string | null
    status: 'idle' | 'preparing' | 'running' | 'done' | 'failed' | 'cancelled'
    phase: string
    total: number
    processed: number
    okCount: number
    failCount: number
    found: number
    startedAt: number | null
    finishedAt: number | null
    error: string | null
    running: boolean
  }
  lastRuns: ScanRunRow[]
  sources: {
    eastmoney: { available: boolean; cooldownRemainMs: number }
    sina: { available: boolean; cooldownRemainMs: number }
  }
}

/* ---------------- 展示元数据 ---------------- */

export const SIGNAL_META: Record<string, { label: string; desc: string }> = {
  B3: { label: '三买', desc: '中枢突破回抽确认，趋势启动型' },
  B2: { label: '二买', desc: '回调不破前低，趋势延续型' },
  B1: { label: '一买', desc: '底背驰反转，抄底型' },
}
