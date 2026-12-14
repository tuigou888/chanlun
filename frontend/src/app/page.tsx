'use client'

/**
 * 缠论选股系统 · 主页
 * 左侧：扫描设置 + 选股结果；右侧：个股多级联立详情
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import ScanPanel, { type ScanForm } from '@/components/scan-panel'
import SignalList from '@/components/signal-list'
import StockDetail from '@/components/stock-detail'
import { ThemeToggle } from '@/components/theme-toggle'
import { Input } from '@/components/ui/input'
import { useToast } from '@/hooks/use-toast'
import { apiGet, apiSend } from '@/lib/api'
import type { AnalysisResponse, Period, ScanStatusResponse, SignalRow } from '@/lib/chanlun/types'

const STRUCTURE_STAGES = ['分型', '笔', '线段', '中枢', '背驰', '买卖点']

export default function Home() {
  const { toast } = useToast()

  // 扫描状态轮询
  const [status, setStatus] = useState<ScanStatusResponse | null>(null)
  const [starting, setStarting] = useState(false)

  // 信号列表
  const [signals, setSignals] = useState<SignalRow[]>([])
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [sort, setSort] = useState<'score' | 'date'>('score')
  const [signalsLoading, setSignalsLoading] = useState(false)

  // 详情
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [period, setPeriod] = useState<Period>('daily')
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null)
  const [analysisLoading, setAnalysisLoading] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [searchInput, setSearchInput] = useState('')

  const prevStatusRef = useRef<string>('idle')

  const fetchStatus = useCallback(async () => {
    try {
      const data = await apiGet<ScanStatusResponse>('/api/scan')
      setStatus(data)
      const st = data.current.status
      if (st !== prevStatusRef.current) {
        if (st === 'done') {
          toast({ title: '扫描完成', description: data.current.phase })
        } else if (st === 'failed') {
          toast({ title: '扫描失败', description: data.current.error ?? '未知错误', variant: 'destructive' })
        }
        prevStatusRef.current = st
      }
    } catch {
      /* 网络波动忽略 */
    }
  }, [toast])

  const fetchSignals = useCallback(async () => {
    setSignalsLoading(true)
    try {
      const data = await apiGet<{ signals?: SignalRow[]; run?: ScanStatusResponse['lastRuns'][number] | null }>('/api/signals', {
        type: typeFilter,
        sort,
        limit: '150',
      })
      setSignals(data.signals ?? [])
    } catch {
      /* 忽略 */
    } finally {
      setSignalsLoading(false)
    }
  }, [typeFilter, sort])

  // 轮询：运行中 1.2 秒，空闲 6 秒
  useEffect(() => {
    fetchStatus()
    const running = status?.current.running
    const t = setInterval(fetchStatus, running ? 1200 : 6000)
    return () => clearInterval(t)
  }, [fetchStatus, status?.current.running])

  // 信号列表：筛选/排序变化 + 扫描结束时刷新；扫描中每新增约 30 个信号刷新一次
  const foundTick = status?.current.found ? Math.floor(status.current.found / 30) : 0
  useEffect(() => {
    fetchSignals()
  }, [fetchSignals, status?.current.status, foundTick])

  // 首个信号自动选中
  useEffect(() => {
    if (!selectedCode && signals.length > 0) setSelectedCode(signals[0].code)
  }, [signals, selectedCode])

  // 分析请求
  useEffect(() => {
    if (!selectedCode) {
      setAnalysis(null)
      return
    }
    let cancelled = false
    setAnalysisLoading(true)
    setAnalysisError(null)
    apiGet<AnalysisResponse>('/api/analysis', { code: selectedCode, period })
      .then((data) => {
        if (cancelled) return
        if (data.error) {
          setAnalysisError(data.error)
          setAnalysis(null)
        } else {
          setAnalysis(data)
        }
      })
      .catch((e) => {
        if (!cancelled) setAnalysisError(String(e))
      })
      .finally(() => {
        if (!cancelled) setAnalysisLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedCode, period])

  const relatedSignal = signals.find((s) => s.code === selectedCode) ?? null

  const handleStart = async (form: ScanForm) => {
    setStarting(true)
    try {
      const data = await apiSend<{ ok: boolean; message?: string }>('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      if (data.ok) {
        toast({ title: '扫描已启动', description: form.pool === 'all' ? '正在扫描沪深全 A，可在进度条查看' : '扫描进行中' })
        fetchStatus()
      } else {
        toast({ title: '无法启动', description: data.message, variant: 'destructive' })
      }
    } catch (e) {
      toast({ title: '网络错误', description: String(e), variant: 'destructive' })
    } finally {
      setStarting(false)
    }
  }

  const handleStop = async () => {
    await apiSend('/api/scan', { method: 'DELETE' })
    toast({ title: '正在停止扫描' })
  }

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const code = searchInput.trim().replace(/\D/g, '')
    if (/^\d{6}$/.test(code)) {
      setSelectedCode(code)
      setSearchInput('')
    } else {
      toast({ title: '请输入 6 位股票代码', variant: 'destructive' })
    }
  }

  const running = status?.current.running ?? false
  const cur = status?.current
  const runPct = cur && cur.total > 0 ? Math.round((cur.processed / cur.total) * 100) : 0

  const searchForm = (
    <form onSubmit={handleSearch} className="order-last w-full md:order-none md:ml-auto md:w-[248px] md:max-w-[248px]">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="输入 6 位代码，如 600519"
          aria-label="按股票代码查询"
          className="h-8 rounded-md border-input bg-card pl-8 text-[12.5px] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
        />
      </div>
    </form>
  )

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 md:h-14 md:flex-nowrap md:px-6 md:py-0">
          <div className="flex items-baseline gap-3">
            <span className="font-serif text-[18px] font-semibold leading-none tracking-[0.04em]">
              缠论选股
            </span>
            <nav
              aria-label="缠论结构层级"
              className="hidden items-center text-[11px] text-muted-foreground xl:flex"
            >
              {STRUCTURE_STAGES.map((stage, i) => (
                <Fragment key={stage}>
                  {i > 0 && <span className="mx-1.5 h-px w-3 bg-border" aria-hidden />}
                  <span>{stage}</span>
                </Fragment>
              ))}
            </nav>
          </div>

          {searchForm}

          <div className="ml-auto flex items-center gap-3 md:ml-0">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span
                className={`size-1.5 rounded-full ${
                  running ? 'animate-pulse bg-primary' : 'bg-muted-foreground/40'
                }`}
                aria-hidden
              />
              <span className="nums">{running ? `扫描中 ${runPct}%` : '待机'}</span>
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1680px] flex-1 px-4 py-4 lg:px-6">
        <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
          {/* 左列 */}
          <aside className="flex flex-col gap-3 lg:sticky lg:top-[4.5rem] lg:h-[calc(100dvh-5.5rem)] lg:self-start">
            <ScanPanel status={status} onStart={handleStart} onStop={handleStop} starting={starting} />
            <SignalList
              signals={signals}
              typeFilter={typeFilter}
              onTypeFilter={setTypeFilter}
              sort={sort}
              onSort={setSort}
              selectedCode={selectedCode}
              onSelect={setSelectedCode}
              loading={signalsLoading}
            />
          </aside>

          {/* 右列：详情 */}
          <StockDetail
            code={selectedCode}
            period={period}
            onPeriod={setPeriod}
            analysis={analysis}
            loading={analysisLoading}
            error={analysisError}
            relatedSignal={relatedSignal}
          />
        </div>
      </main>

      <footer className="mt-auto border-t border-border bg-card/40">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 text-[11px] text-muted-foreground lg:px-6">
          <span>数据：东方财富（前复权）/ 新浪财经</span>
          <span className="text-destructive">
            仅供学习研究，不构成投资建议。股市有风险，入市需谨慎。
          </span>
        </div>
      </footer>
    </div>
  )
}
