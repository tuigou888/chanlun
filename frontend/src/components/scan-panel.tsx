'use client'

/**
 * 扫描设置：股票池 / 策略 / 评分门槛 / 启停 / 运行进度
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Loader2, Play, Square } from 'lucide-react'
import type { ScanStatusResponse } from '@/lib/chanlun/types'

export interface ScanForm {
  pool: 'all' | 'main' | 'growth' | 'custom'
  customCodes: string
  buy1: boolean
  buy2: boolean
  buy3: boolean
  score: boolean
  minScore: number
  excludeST: boolean
}

const POOL_LABEL: Record<ScanForm['pool'], string> = {
  all: '沪深全 A（约 5 500 只）',
  main: '主板（60 / 00 开头）',
  growth: '创业板 + 科创板（30 / 68）',
  custom: '自定义代码池',
}

const STRATEGIES: Array<{ key: 'buy3' | 'buy2' | 'buy1' | 'score'; label: string; desc: string }> = [
  { key: 'buy3', label: '三买突破', desc: '中枢突破回抽确认' },
  { key: 'buy2', label: '二买回调', desc: '回调不破前低' },
  { key: 'buy1', label: '一买背驰', desc: '底背驰反转' },
  { key: 'score', label: '综合评分', desc: '多信号加权排序' },
]

function SourceState({ ok }: { ok: boolean | undefined }) {
  const text = ok === undefined ? '检测中' : ok ? '正常' : '限流'
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
      <span
        className={`size-1.5 rounded-full ${ok === false ? 'bg-muted-foreground/40' : 'bg-primary'}`}
        aria-hidden
      />
      {text}
    </span>
  )
}

export default function ScanPanel({
  status,
  onStart,
  onStop,
  starting,
}: {
  status: ScanStatusResponse | null
  onStart: (form: ScanForm) => void
  onStop: () => void
  starting: boolean
}) {
  const [form, setForm] = useState<ScanForm>({
    pool: 'all',
    customCodes: '',
    buy3: true,
    buy2: true,
    buy1: true,
    score: true,
    minScore: 35,
    excludeST: true,
  })

  const running = status?.current.running ?? false
  const cur = status?.current
  const pct = cur && cur.total > 0 ? Math.min(100, (cur.processed / cur.total) * 100) : 0
  const eta =
    cur && cur.processed > 5 && cur.startedAt
      ? Math.round(((cur.total - cur.processed) / cur.processed) * ((Date.now() - cur.startedAt) / 1000))
      : null

  const set = <K extends keyof ScanForm>(k: K, v: ScanForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  const finished = !running && cur && (cur.status === 'done' || cur.status === 'cancelled' || cur.status === 'failed')

  return (
    <section className="shrink-0 rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-hairline px-4 py-2">
        <h2 className="text-[13.5px] font-semibold tracking-[0.01em]">扫描设置</h2>
        <div className="flex items-center gap-2.5">
          <span className="text-[11.5px] text-muted-foreground">东财</span>
          <SourceState ok={status?.sources.eastmoney.available} />
          <span className="h-3 w-px bg-hairline" aria-hidden />
          <span className="text-[11.5px] text-muted-foreground">新浪</span>
          <SourceState ok={status?.sources.sina.available} />
        </div>
      </div>

      <div className="space-y-3 px-4 py-3">
        {/* 股票池 */}
        <div className="space-y-1.5">
          <Label htmlFor="pool" className="text-[12px] font-normal text-muted-foreground">
            股票池
          </Label>
          <Select value={form.pool} onValueChange={(v) => set('pool', v as ScanForm['pool'])}>
            <SelectTrigger
              id="pool"
              className="h-8 w-full rounded-md border-input bg-surface-sunk px-2.5 text-[12.5px] focus-visible:border-ring"
            >
              <SelectValue>{POOL_LABEL[form.pool]}</SelectValue>
            </SelectTrigger>
            <SelectContent className="border-border bg-popover text-[12.5px]">
              {(Object.keys(POOL_LABEL) as ScanForm['pool'][]).map((key) => (
                <SelectItem key={key} value={key} className="text-[12.5px]">
                  {POOL_LABEL[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {form.pool === 'custom' && (
            <Input
              aria-label="自定义股票代码"
              placeholder="代码以逗号分隔，如 600519, 000001"
              value={form.customCodes}
              onChange={(e) => set('customCodes', e.target.value)}
              className="h-8 border-input bg-surface-sunk text-[12.5px] placeholder:text-muted-foreground"
            />
          )}
        </div>

        {/* 策略 */}
        <div className="space-y-1.5">
          <Label className="text-[12px] font-normal text-muted-foreground">选股策略</Label>
          <div className="grid grid-cols-2 gap-1.5">
            {STRATEGIES.map(({ key, label, desc }) => {
              const on = form[key]
              return (
                <label
                  key={key}
                  className={`flex cursor-pointer items-start gap-1.5 rounded-md border px-2 py-1.5 transition-colors ${
                    on
                      ? 'border-primary/35 bg-accent'
                      : 'border-border bg-surface-sunk/60 hover:border-input'
                  }`}
                >
                  <Checkbox
                    checked={on}
                    onCheckedChange={(v) => set(key, !!v as never)}
                    className="mt-px size-3.5 rounded-[3px]"
                  />
                  <span className="min-w-0 leading-tight">
                    <span className="block text-[12.5px] font-medium text-foreground">{label}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{desc}</span>
                  </span>
                </label>
              )
            })}
          </div>
        </div>

        {/* 评分门槛 */}
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <Label className="text-[12px] font-normal text-muted-foreground">最低评分</Label>
            <span className="nums text-[13.5px] font-semibold text-primary-text">
              {form.minScore}
              <span className="ml-0.5 text-[11px] font-normal text-muted-foreground">分</span>
            </span>
          </div>
          <Slider
            aria-label="最低评分门槛"
            value={[form.minScore]}
            min={0}
            max={100}
            step={5}
            onValueChange={([v]) => set('minScore', v)}
            className="[&_[data-slot=slider-range]]:bg-primary [&_[data-slot=slider-track]]:h-1 [&_[data-slot=slider-thumb]]:size-3.5"
          />
          <div className="mt-0.5 flex justify-between text-[10.5px] text-muted-foreground/80" aria-hidden>
            <span>0</span>
            <span>100</span>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-hairline pt-2.5">
          <Label htmlFor="exclude-st" className="text-[12.5px] font-normal text-foreground">
            剔除 ST 与退市股
          </Label>
          <Switch
            id="exclude-st"
            checked={form.excludeST}
            onCheckedChange={(v) => set('excludeST', v)}
            className="data-[state=checked]:bg-primary"
          />
        </div>

        <div className="flex gap-1.5">
          <Button
            onClick={() => onStart(form)}
            disabled={running || starting}
            className="h-9 flex-1 gap-1.5 rounded-md bg-primary text-[12.5px] font-semibold text-primary-foreground hover:bg-primary/90"
          >
            {starting || running ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Play className="size-3.5" />
            )}
            {running ? '扫描中' : '开始选股'}
          </Button>
          <Button
            onClick={onStop}
            disabled={!running}
            variant="outline"
            size="icon"
            aria-label="停止扫描"
            className="size-9 rounded-md border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Square className="size-3.5" />
          </Button>
        </div>

        {/* 进度 */}
        {running && cur && (
          <div className="space-y-2 border-t border-hairline pt-3" aria-live="polite">
            <div className="flex items-baseline justify-between gap-2 text-[12px]">
              <span className="truncate text-muted-foreground">{cur.phase}</span>
              <span className="nums shrink-0 font-semibold text-primary-text">{Math.round(pct)}%</span>
            </div>
            <Progress
              value={pct}
              className="h-1 rounded-full bg-border [&_[data-slot=progress-indicator]]:bg-primary"
            />
            <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
              <span className="nums">
                已处理 {cur.processed} / {cur.total}
              </span>
              <span className="nums">
                命中 <b className="font-semibold text-signal-b3">{cur.found}</b>
              </span>
            </div>
            {eta !== null && (
              <p className="nums text-[11.5px] text-muted-foreground">
                {eta > 90 ? `预计还需约 ${Math.round(eta / 60)} 分钟` : `预计还需 ${eta} 秒`}
              </p>
            )}
          </div>
        )}

        {finished && cur && (
          <div className="border-t border-hairline pt-3" aria-live="polite">
            <p className="text-[12px] leading-relaxed text-muted-foreground">{cur.phase}</p>
          </div>
        )}
      </div>
    </section>
  )
}
