'use client'

/**
 * 缠论 K 线图表（ECharts）
 * 主图：K 线 + 分型 + 笔 + 线段 + 中枢 + 三类买卖点；副图：MACD
 * 颜色全部取自主题变量，浅色/深色切换时随主题重绘。
 */
import { useEffect, useRef, useState } from 'react'
import * as echarts from 'echarts'
import { useTheme } from 'next-themes'
import type { AnalysisResponse } from '@/lib/chanlun/types'

function cssVar(name: string, fallback: string) {
  if (typeof window === 'undefined') return fallback
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

function readPalette() {
  return {
    up: cssVar('--market-up', '#b8232d'),
    down: cssVar('--market-down', '#0b6b3d'),
    bi: cssVar('--chart-bi', '#3f5aa6'),
    seg: cssVar('--chart-seg', '#7c5fb4'),
    axis: cssVar('--chart-axis', '#5f6978'),
    grid: cssVar('--chart-grid', 'rgba(20,25,34,0.08)'),
    pivotFill: cssVar('--chart-pivot-fill', 'rgba(63,79,140,0.07)'),
    pivotLine: cssVar('--chart-pivot-line', 'rgba(63,79,140,0.5)'),
    cross: cssVar('--chart-cross', '#98a2b3'),
    tooltipBg: cssVar('--chart-tooltip-bg', 'rgba(255,255,255,0.97)'),
    tooltipBorder: cssVar('--chart-tooltip-border', '#d9dfe7'),
    tooltipText: cssVar('--chart-tooltip-text', '#141922'),
    border: cssVar('--border', '#d9dfe7'),
    font: getComputedStyle(document.body).fontFamily,
  }
}

export default function ChanChart({
  analysis,
  className = '',
}: {
  analysis: AnalysisResponse | null
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    if (!ref.current) return
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' })
    chartRef.current = chart
    let raf = 0
    const ro = new ResizeObserver(() => {
      chart.resize()
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const el = ref.current
        if (el) setSize({ w: el.clientWidth, h: el.clientHeight })
      })
    })
    ro.observe(ref.current)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !analysis) return

    const pal = readPalette()
    const narrow = (ref.current?.clientWidth ?? 900) < 560
    const fs = narrow ? 10.5 : 9.5
    const { klines, bis, segs, fractals, pivots, points, macd } = analysis
    const dates = klines.map((k) => k.date)
    const dateIdx = new Map<string, number>()
    dates.forEach((d, i) => dateIdx.set(d, i))
    const xOf = (d: string) => dateIdx.get(d) ?? -1

    const candle = klines.map((k) => [k.open, k.close, k.low, k.high])

    // 笔与线段：相邻段共享端点 → 连续折线
    const biPts: Array<[number, number]> = []
    if (bis.length > 0) {
      biPts.push([xOf(bis[0].sDate), bis[0].sPrice])
      for (const b of bis) biPts.push([xOf(b.eDate), b.ePrice])
    }
    const segPts: Array<[number, number]> = []
    if (segs.length > 0) {
      segPts.push([xOf(segs[0].sDate), segs[0].sPrice])
      for (const s of segs) segPts.push([xOf(s.eDate), s.ePrice])
    }

    const topF = fractals.filter((f) => f.type === 'top').map((f) => [xOf(f.date), f.price])
    const botF = fractals.filter((f) => f.type === 'bottom').map((f) => [xOf(f.date), f.price])

    const pick = (types: string[]) =>
      points
        .filter((p) => types.includes(p.type))
        .map((p) => ({ value: [xOf(p.date), p.price], name: p.type, note: p.note }))

    const buyPts = pick(['B1', 'B2', 'B3'])
    const sellPts = pick(['S1', 'S2', 'S3'])
    const divPts = pick(['DIV_B', 'DIV_S'])

    // 中枢 markArea
    type MarkAreaItem = NonNullable<echarts.MarkAreaComponentOption['data']>[number]
    const pivotAreas: MarkAreaItem[] = pivots.map((p) => [
      {
        xAxis: xOf(p.sDate),
        yAxis: p.zd,
        itemStyle: {
          color: pal.pivotFill,
          borderColor: pal.pivotLine,
          borderWidth: 1,
          borderType: 'dashed' as const,
        },
      },
      { xAxis: xOf(p.eDate), yAxis: p.zg },
    ])

    const total = dates.length
    const windowBars = narrow ? 60 : 120
    const startPct = total > windowBars ? Math.max(0, ((total - windowBars) / total) * 100) : 0

    // 网格用像素排布：主图取剩余高度，保证日期轴与 MACD 面板不重叠
    const H = (size.h || ref.current?.clientHeight) ?? 520
    const bottomPad = 18
    const macdH = narrow ? 64 : Math.round(H * 0.17)
    const mainTop = narrow ? 46 : 28
    const macdTop = H - bottomPad - macdH
    const mainH = Math.max(120, macdTop - 22 - mainTop)

    const option: echarts.EChartsOption = {
      backgroundColor: 'transparent',
      animation: false,
      textStyle: { fontFamily: pal.font },
      legend: {
        top: 1,
        left: 'center',
        textStyle: { color: pal.axis, fontSize: fs + 0.5 },
        data: ['K线', '笔', '线段', '顶分型', '底分型', '买点', '卖点', '背驰'],
        icon: 'roundRect',
        itemWidth: 12,
        itemHeight: 6,
        itemGap: narrow ? 7 : 9,
        inactiveColor: pal.axis,
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        axisPointer: { type: 'cross', lineStyle: { color: pal.cross }, crossStyle: { color: pal.cross } },
        backgroundColor: pal.tooltipBg,
        borderColor: pal.tooltipBorder,
        textStyle: { color: pal.tooltipText, fontSize: 11 },
        extraCssText: 'border-radius:6px;box-shadow:none;padding:8px 10px;',
        formatter: (params: unknown) => {
          const list = (Array.isArray(params) ? params : [params]) as Array<{
            seriesName?: string
            marker?: string
            value?: number | Array<number>
            data?: unknown
            axisValueLabel?: string
          }>
          const k = list.find((x) => x.seriesName === 'K线')
          if (!k || !Array.isArray(k.data)) {
            return list.map((x) => `${x.marker ?? ''}${x.seriesName ?? ''} ${x.value ?? ''}`).join('<br/>')
          }
          const [open, close, low, high] = k.data as number[]
          const chg = open ? ((close - open) / open) * 100 : 0
          const tone = close >= open ? pal.up : pal.down
          return [
            `<div style="font-weight:600;margin-bottom:2px">${k.axisValueLabel ?? ''}</div>`,
            `<div style="opacity:.75">开 ${open.toFixed(2)}　高 ${high.toFixed(2)}</div>`,
            `<div style="opacity:.75">低 ${low.toFixed(2)}　收 <span style="color:${tone};font-weight:600">${close.toFixed(2)}</span></div>`,
            `<div style="color:${tone};font-weight:600">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</div>`,
          ].join('')
        },
      },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [
        { top: mainTop, left: narrow ? 40 : 50, right: narrow ? 16 : 28, height: mainH },
        { top: macdTop, left: narrow ? 40 : 50, right: narrow ? 16 : 28, height: macdH },
      ],
      xAxis: [
        {
          type: 'category',
          gridIndex: 0,
          data: dates,
          boundaryGap: true,
          axisLine: { lineStyle: { color: pal.grid } },
          axisLabel: { color: pal.axis, fontSize: fs, interval: 'auto', hideOverlap: true },
          axisTick: { show: false },
          splitLine: { show: false },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: dates,
          axisLabel: { show: false },
          axisLine: { show: false },
          axisTick: { show: false },
        },
      ],
      yAxis: [
        {
          type: 'value',
          gridIndex: 0,
          scale: true,
          axisLabel: { color: pal.axis, fontSize: fs },
          splitLine: { lineStyle: { color: pal.grid } },
        },
        {
          type: 'value',
          gridIndex: 1,
          scale: true,
          splitNumber: 3,
          axisLabel: { color: pal.axis, fontSize: fs },
          splitLine: { lineStyle: { color: pal.grid } },
        },
      ],
      dataZoom: [
        {
          type: 'inside',
          xAxisIndex: [0, 1],
          start: startPct,
          end: 100,
          zoomOnMouseWheel: true,
          moveOnMouseMove: true,
          moveOnMouseWheel: false,
        },
      ],
      series: [
        {
          name: 'K线',
          type: 'candlestick',
          data: candle,
          xAxisIndex: 0,
          yAxisIndex: 0,
          itemStyle: { color: pal.up, color0: pal.down, borderColor: pal.up, borderColor0: pal.down },
          markArea: { silent: true, data: pivotAreas },
        },
        {
          name: '笔',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: biPts,
          symbol: 'circle',
          symbolSize: 2.5,
          lineStyle: { color: pal.bi, width: 1.5 },
          itemStyle: { color: pal.bi },
          z: 10,
        },
        {
          name: '线段',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: segPts,
          symbol: 'none',
          lineStyle: { color: pal.seg, width: 2.5, opacity: 0.85 },
          z: 9,
        },
        {
          name: '顶分型',
          type: 'scatter',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: topF,
          symbol: 'circle',
          symbolSize: 3.5,
          itemStyle: { color: pal.up, opacity: 0.5 },
          z: 8,
        },
        {
          name: '底分型',
          type: 'scatter',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: botF,
          symbol: 'circle',
          symbolSize: 3.5,
          itemStyle: { color: pal.down, opacity: 0.5 },
          z: 8,
        },
        {
          name: '买点',
          type: 'scatter',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: buyPts,
          symbol: 'triangle',
          symbolSize: 12,
          itemStyle: { color: pal.up },
          label: {
            show: true,
            position: 'bottom',
            distance: 3,
            formatter: (p: { name?: string }) => p.name ?? '',
            color: pal.up,
            fontSize: 9.5,
            fontWeight: 'bold',
          },
          z: 20,
        },
        {
          name: '卖点',
          type: 'scatter',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: sellPts,
          symbol: 'triangle',
          symbolRotate: 180,
          symbolSize: 11,
          itemStyle: { color: pal.down },
          label: {
            show: true,
            position: 'top',
            distance: 3,
            formatter: (p: { name?: string }) => p.name ?? '',
            color: pal.down,
            fontSize: 9.5,
            fontWeight: 'bold',
          },
          z: 20,
        },
        {
          name: '背驰',
          type: 'scatter',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: divPts,
          symbol: 'diamond',
          symbolSize: 8,
          itemStyle: { color: pal.axis, opacity: 0.8 },
          z: 19,
        },
        {
          name: 'MACD柱',
          type: 'bar',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: macd.hist.map((v) => ({
            value: v,
            itemStyle: { color: v >= 0 ? pal.up : pal.down, opacity: 0.75 },
          })),
          barWidth: '58%',
        },
        {
          name: 'DIF',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: macd.dif,
          symbol: 'none',
          lineStyle: { color: pal.bi, width: 1.1 },
        },
        {
          name: 'DEA',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: macd.dea,
          symbol: 'none',
          lineStyle: { color: pal.seg, width: 1.1 },
        },
      ],
    }

    chart.setOption(option, true)
    chart.resize()
  }, [analysis, resolvedTheme, size.w, size.h])

  return (
    <div
      ref={ref}
      className={`h-full w-full ${className}`}
      role="img"
      aria-label="缠论 K 线与 MACD 标注图，包含分型、笔、线段、中枢与买卖点"
    />
  )
}
