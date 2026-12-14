'use client'

/**
 * 选股结果：类型筛选 + 排序 + 点击查看详情
 */
import { useMemo } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Loader2, ScanSearch } from 'lucide-react'
import { SignalBadge, WeeklyBadge } from '@/components/signal-badge'
import { SIGNAL_META, type SignalRow } from '@/lib/chanlun/types'

const FILTERS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: '全部' },
  { value: 'B3', label: '三买' },
  { value: 'B2', label: '二买' },
  { value: 'B1', label: '一买' },
]

export default function SignalList({
  signals,
  typeFilter,
  onTypeFilter,
  sort,
  onSort,
  selectedCode,
  onSelect,
  loading = false,
}: {
  signals: SignalRow[]
  typeFilter: string
  onTypeFilter: (t: string) => void
  sort: 'score' | 'date'
  onSort: (s: 'score' | 'date') => void
  selectedCode: string | null
  onSelect: (code: string) => void
  loading?: boolean
}) {
  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: signals.length, B3: 0, B2: 0, B1: 0 }
    for (const s of signals) c[s.mainType] = (c[s.mainType] ?? 0) + 1
    return c
  }, [signals])

  return (
    <section className="flex max-h-[440px] min-h-[220px] flex-col rounded-lg border border-border bg-card lg:min-h-0 lg:flex-1">
      <div className="shrink-0 px-4 pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold tracking-[0.01em]">
            选股结果
            {loading && (
              <Loader2 className="size-3 animate-spin text-muted-foreground" aria-label="正在刷新结果" />
            )}
          </h2>
          <div
            role="group"
            aria-label="结果排序方式"
            className="inline-flex rounded border border-border bg-surface-sunk p-px"
          >
            {(
              [
                ['score', '评分'],
                ['date', '日期'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onSort(value)}
                aria-pressed={sort === value}
                className={`rounded-[3px] px-2 py-0.5 text-[11.5px] transition-colors ${
                  sort === value
                    ? 'bg-card font-medium text-primary-text'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <Tabs value={typeFilter} onValueChange={onTypeFilter} className="mt-1.5">
          <TabsList
            aria-label="按信号类型筛选"
            className="h-auto w-full justify-start gap-4 rounded-none border-b border-hairline bg-transparent p-0"
          >
            {FILTERS.map((f) => (
              <TabsTrigger
                key={f.value}
                value={f.value}
                className="h-auto flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0.5 pb-1.5 pt-1 text-[12.5px] font-normal text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
              >
                {f.label}
                <span className="nums ml-1 text-[11px] text-muted-foreground">{counts[f.value] ?? 0}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {signals.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <ScanSearch className="size-7 text-muted-foreground/50" strokeWidth={1.5} />
            <p className="text-[13.5px] font-medium">还没有选股结果</p>
            <p className="max-w-[26ch] text-[12px] leading-relaxed text-muted-foreground">
              在上方启动一次扫描，符合策略的股票会按评分排在这里。
            </p>
          </div>
        ) : (
          signals.map((s, i) => {
            const selected = selectedCode === s.code
            const otherTypes = s.types.filter((t) => t !== s.mainType && SIGNAL_META[t])
            const up = s.changePct >= 0

            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelect(s.code)}
                aria-pressed={selected}
                title={`信号日 ${s.signalDate}：价格与涨跌幅为当日数据`}
                className={`relative flex w-full items-start gap-2.5 border-b border-hairline px-4 py-2.5 text-left transition-colors last:border-0 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 ${
                  selected ? 'bg-accent' : 'hover:bg-accent/50'
                }`}
              >
                {selected && (
                  <span className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-primary" aria-hidden />
                )}
                <span className="nums w-4 shrink-0 pt-0.5 text-right text-[11px] text-muted-foreground/70">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold text-foreground">{s.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{s.code}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <SignalBadge type={s.mainType} score={s.score} />
                    {otherTypes.map((t) => (
                      <span
                        key={t}
                        className="inline-flex h-5 items-center rounded border border-border px-1 text-[10.5px] text-muted-foreground"
                      >
                        {SIGNAL_META[t].label}
                      </span>
                    ))}
                    <WeeklyBadge direction={s.detail?.weekly?.direction} />
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`nums text-[13px] font-semibold ${up ? 'text-market-up' : 'text-market-down'}`}>
                    {up ? '+' : ''}
                    {s.changePct.toFixed(2)}%
                  </div>
                  <div className="nums mt-1 text-[11px] text-muted-foreground">¥ {s.price.toFixed(2)}</div>
                  <div className="nums mt-0.5 font-mono text-[10.5px] text-muted-foreground/80">{s.signalDate}</div>
                </div>
              </button>
            )
          })
        )}
      </div>

    </section>
  )
}
