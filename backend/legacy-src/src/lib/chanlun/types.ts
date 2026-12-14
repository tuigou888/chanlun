/**
 * 前后端共享的分析响应类型（仅类型，无运行时代码）
 */
import type {
  RawKline,
  MergedKline,
  Fractal,
  Bi,
  Segment,
  Pivot,
  ChanPoint,
  MacdData,
} from './core'

export type Period = 'daily' | 'weekly' | 'min30'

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

export const SIGNAL_META: Record<string, { label: string; color: string; desc: string }> = {
  B3: { label: '三买', color: '#dc2626', desc: '中枢突破回抽确认，趋势启动型' },
  B2: { label: '二买', color: '#ea580c', desc: '回调不破前低，趋势延续型' },
  B1: { label: '一买', color: '#c2410c', desc: '底背驰反转，抄底型' },
}
