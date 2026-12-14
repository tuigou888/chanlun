'use client'

/**
 * 个股缠论详情：多级联立（周线定方向 / 日线出信号 / 30 分钟定位）
 */
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Loader2, TrendingDown, TrendingUp, CircleAlert } from 'lucide-react'
import { AiSheet } from '@/components/ai-sheet'
import { AdviceStrip } from '@/components/advice-strip'
import ChanChart from '@/components/chan-chart'
import { SignalBadge, WeeklyBadge } from '@/components/signal-badge'
import { type AnalysisResponse, type SignalRow, type Period } from '@/lib/chanlun/types'

const PERIOD_LABEL: Record<Period, string> = {
  daily: '日线',
  weekly: '周线',
  min30: '30 分钟',
}

const PERIODS: Array<{ value: Period; label: string }> = [
  { value: 'daily', label: '日线' },
  { value: 'weekly', label: '周线' },
  { value: 'min30', label: '30 分钟' },
]

function StructureSketch() {
  const candles = [
    [18, 112, 96, 102, 100],
    [46, 100, 88, 94, 90],
    [74, 112, 78, 82, 86],
    [102, 96, 72, 86, 78],
    [130, 90, 68, 74, 84],
    [158, 88, 62, 82, 68],
    [186, 104, 82, 90, 98],
    [214, 110, 86, 96, 92],
    [242, 100, 76, 82, 92],
    [270, 86, 52, 60, 78],
    [298, 96, 58, 78, 66],
    [326, 102, 66, 72, 90],
  ]

  return (
    <svg
      role="img"
      aria-label="缠论结构示意：底分型与顶分型连成笔，笔的重叠区间构成中枢，突破中枢回抽后出现三买"
      viewBox="0 0 344 150"
      className="h-auto w-full max-w-[470px]"
    >
      {[40, 70, 100, 130].map((y) => (
        <line
          key={y}
          x1="8"
          x2="336"
          y1={y}
          y2={y}
          stroke="var(--chart-grid)"
          strokeDasharray="4 6"
        />
      ))}

      {/* 中枢：笔的重叠区间 */}
      <rect
        x="176"
        y="88"
        width="66"
        height="22"
        fill="var(--chart-pivot-fill)"
        stroke="var(--chart-pivot-line)"
        strokeDasharray="3 3"
      />
      <text x="180" y="103" fontSize="9" fill="var(--chart-pivot-label)">
        中枢
      </text>

      {/* K 线 */}
      {candles.map(([x, low, high, open, close], i) => {
        const up = close <= open
        const color = up ? 'var(--market-up)' : 'var(--market-down)'
        const top = Math.min(open, close)
        const body = Math.max(3, Math.abs(open - close))
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={high} y2={low} stroke={color} strokeWidth="1" opacity="0.75" />
            <rect x={x - 3.5} y={top} width="7" height={body} fill={color} opacity="0.9" />
          </g>
        )
      })}

      {/* 笔 */}
      <polyline
        points="74,112 158,64 214,108 270,54"
        fill="none"
        stroke="var(--chart-bi)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <polyline
        points="270,54 298,68 326,88"
        fill="none"
        stroke="var(--chart-bi)"
        strokeWidth="1.6"
        strokeLinejoin="round"
        opacity="0.5"
      />

      {/* 分型 */}
      {[
        [74, 112],
        [158, 64],
        [214, 108],
        [270, 54],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="2.5" fill="var(--chart-bi)" />
      ))}

      {/* 买卖点 */}
      <polygon points="78,118 84,118 81,112" fill="var(--market-up)" />
      <text x="86" y="120" fontSize="8.5" fill="var(--market-up)" fontWeight="600">
        B1
      </text>
      <polygon points="246,82 252,82 249,76" fill="var(--market-up)" />
      <text x="254" y="84" fontSize="8.5" fill="var(--market-up)" fontWeight="600">
        B3
      </text>
    </svg>
  )
}

function EmptyState() {
  return (
    <section className="flex min-h-[480px] flex-col items-center justify-center rounded-lg border border-border bg-card px-6 py-10 lg:min-h-[calc(100dvh-9.5rem)]">
      <StructureSketch />
      <div className="mt-5 max-w-[34ch] text-center">
        <h2 className="text-[15.5px] font-semibold">选择一只股票，读它的结构</h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
          点击左侧信号，或在上方输入 6 位代码。图表会标注分型、笔、线段、中枢与三类买卖点。
        </p>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[1.5px] w-4 bg-[var(--chart-bi)]" aria-hidden />
          笔
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[1.5px] w-4 bg-[var(--chart-seg)]" aria-hidden />
          线段
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-4 rounded-[2px] border border-dashed border-[var(--chart-pivot-line)] bg-[var(--chart-pivot-fill)]"
            aria-hidden
          />
          中枢
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="text-[11px] text-market-up" aria-hidden>
            ▲
          </span>
          买点
        </span>
      </div>
    </section>
  )
}

export default function StockDetail({
  code,
  period,
  onPeriod,
  analysis,
  loading,
  error,
  relatedSignal,
}: {
  code: string | null
  period: Period
  onPeriod: (p: Period) => void
  analysis: AnalysisResponse | null
  loading: boolean
  error: string | null
  relatedSignal: SignalRow | null
}) {
  const [aiOpen, setAiOpen] = useState(false)

  if (!code) return <EmptyState />

  const stock = analysis?.stock
  const weekly = analysis?.weeklyContext?.direction
  const up = (analysis?.changePct ?? 0) >= 0

  const stats: Array<[string, number]> = analysis
    ? [
        ['合并 K 线', analysis.merged.length],
        ['分型', analysis.fractals.length],
        ['笔', analysis.bis.length],
        ['线段', analysis.segs.length],
        ['中枢', analysis.pivots.length],
        [
          '买卖点',
          analysis.points.filter((p) => p.type.startsWith('B') || p.type.startsWith('S')).length,
        ],
      ]
    : []

  return (
    <section className="flex min-h-[520px] flex-col overflow-hidden rounded-lg border border-border bg-card lg:min-h-[calc(100dvh-9.5rem)]">
      <header className="shrink-0 border-b border-hairline px-4 pb-2.5 pt-3 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h2 className="truncate text-[17px] font-semibold leading-tight">
                {stock?.name ?? (loading ? '读取中' : '—')}
              </h2>
              <span className="font-mono text-[11.5px] text-muted-foreground">
                {stock?.code ?? code}
              </span>
              {analysis && (
                <span
                  className={`nums flex items-baseline gap-1 text-[13px] font-semibold ${
                    up ? 'text-market-up' : 'text-market-down'
                  }`}
                >
                  {up ? (
                    <TrendingUp className="size-3.5 shrink-0 self-center" />
                  ) : (
                    <TrendingDown className="size-3.5 shrink-0 self-center" />
                  )}
                  {analysis.lastClose.toFixed(2)}
                  <span className="text-[11px] font-medium">
                    {up ? '+' : ''}
                    {analysis.changePct.toFixed(2)}%
                  </span>
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {relatedSignal && <SignalBadge type={relatedSignal.mainType} score={relatedSignal.score} />}
              {weekly && <WeeklyBadge direction={weekly} />}
              {!relatedSignal && analysis && (
                <Badge
                  variant="outline"
                  className="h-6 border-border bg-transparent px-1.5 text-[11.5px] font-normal text-muted-foreground"
                >
                  未命中当前选股条件
                </Badge>
              )}
              {loading && !analysis && (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" />
                  正在计算结构
                </span>
              )}
            </div>
          </div>

          <Tabs value={period} onValueChange={(v) => onPeriod(v as Period)} className="ml-auto shrink-0">
            <TabsList
              aria-label="切换 K 线周期"
              className="h-auto gap-3 rounded-none border-b border-hairline bg-transparent p-0"
            >
              {PERIODS.map((p) => (
                <TabsTrigger
                  key={p.value}
                  value={p.value}
                  className="h-auto flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0.5 pb-1 text-[12px] font-normal text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
                >
                  {p.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </header>

      {!loading && !error && analysis?.advice && (
        <AdviceStrip advice={analysis.advice} onOpenAi={() => setAiOpen(true)} />
      )}

      {loading ? (
        <div className="flex min-h-[360px] flex-1 flex-col gap-3 px-4 py-4 sm:px-5" role="status">
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary-text" />
            正在拉取 K 线并计算缠论结构
          </div>
          <div className="mt-2 flex flex-1 flex-col gap-2" aria-hidden>
            <div className="h-[62%] animate-pulse rounded bg-muted/70" />
            <div className="h-[18%] animate-pulse rounded bg-muted/50" />
          </div>
        </div>
      ) : error ? (
        <div className="flex flex-1 items-center justify-center px-6 py-16">
          <div
            role="alert"
            className="w-full max-w-[420px] rounded-md border border-destructive/30 bg-destructive/[0.06] p-3"
          >
            <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-destructive">
              <CircleAlert className="size-3.5" />
              暂时无法读取这只股票
            </p>
            <p className="mt-1.5 break-words text-[12px] leading-relaxed text-muted-foreground">{error}</p>
            <p className="mt-1.5 text-[11.5px] text-muted-foreground">可稍后重试，或切换周期再试一次。</p>
          </div>
        </div>
      ) : analysis ? (
        <>
          <div className="flex min-h-[320px] flex-1 flex-col px-1.5 pt-1 sm:px-2.5">
            <div className="flex items-center justify-between gap-3 px-2 pt-2 text-[11px] text-muted-foreground">
              <span className="truncate">
                {PERIOD_LABEL[period]}，前复权
                {analysis.pivots.length > 0 && (
                  <span className="text-foreground/70">
                    {' · 中枢 '}
                    {analysis.pivots
                      .slice(-2)
                      .map((p) => `${p.zd.toFixed(2)}–${p.zg.toFixed(2)}`)
                      .join('、')}
                  </span>
                )}
              </span>
              <span className="hidden shrink-0 sm:inline">红涨绿跌，滚轮缩放，拖动平移</span>
            </div>
            <div className="min-h-0 flex-1">
              <ChanChart analysis={analysis} />
            </div>
          </div>

          <div className="shrink-0 border-t border-hairline px-4 py-3 sm:px-5">
            <div>
              <h3 className="text-[12px] font-semibold tracking-[0.01em] text-primary-text">缠论解读</h3>
              <p className="mt-1 max-w-[78ch] text-[12.5px] leading-[1.8] text-muted-foreground">
                {analysis.summary}
              </p>
            </div>

            <div className="mt-3 border-t border-hairline pt-2.5">
              <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5">
                <h3 className="shrink-0 text-[12px] font-semibold tracking-[0.01em] text-primary-text">
                  结构统计
                </h3>
                {stats.map(([label, value]) => (
                  <span key={label} className="inline-flex items-baseline gap-1.5">
                    <span className="text-[11px] text-muted-foreground">{label}</span>
                    <span className="nums text-[13.5px] font-semibold text-foreground">{value}</span>
                  </span>
                ))}
                {analysis.weeklyContext && period === 'daily' && (
                  <p className="w-full min-w-0 whitespace-normal text-[11px] leading-relaxed text-muted-foreground sm:ml-auto sm:w-auto sm:truncate sm:whitespace-nowrap sm:leading-normal">
                    <span className="text-foreground/70">多级联立：</span>
                    {analysis.weeklyContext.note}
                  </p>
                )}
              </div>
            </div>

            {relatedSignal?.detail?.reasons && relatedSignal.detail.reasons.length > 0 && (
              <div className="mt-3 border-t border-hairline pt-2.5">
                <h3 className="text-[12px] font-semibold tracking-[0.01em] text-primary-text">命中依据</h3>
                <ul className="mt-1 space-y-1">
                  {relatedSignal.detail.reasons.map((r, i) => (
                    <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-muted-foreground">
                      <span className="mt-[7px] size-1 shrink-0 rounded-full bg-primary/60" aria-hidden />
                      {r}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center px-6 py-16 text-[12.5px] text-muted-foreground">
          正在读取这只股票的结构…
        </div>
      )}

      <AiSheet
        key={`${code}:${period}`}
        open={aiOpen}
        onOpenChange={setAiOpen}
        code={code}
        name={stock?.name ?? ''}
        period={period}
        advice={analysis?.advice ?? null}
      />
    </section>
  )
}
