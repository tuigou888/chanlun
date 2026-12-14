/**
 * 缠论核心算法库（纯函数，可单测）
 *
 * 流水线：原始K线 → 包含关系合并 → 顶底分型 → 笔 → 线段 → 笔中枢 → MACD背驰 → 三类买卖点
 */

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

export interface ChanlunResult {
  merged: MergedKline[]
  fractals: Fractal[]
  bis: Bi[]
  segs: Segment[]
  pivots: Pivot[]
  points: ChanPoint[]
  macd: MacdData
  summary: string
}

export const BI_MIN_GAP = 4 // 顶底分型中间K线最小间隔（笔成立规则）

/* ------------------------------------------------------------------ */
/* 1. K线包含关系合并                                                   */
/* ------------------------------------------------------------------ */

export function mergeKlines(raw: RawKline[]): MergedKline[] {
  const out: MergedKline[] = []
  for (let i = 0; i < raw.length; i++) {
    const k = raw[i]
    const last = out[out.length - 1]
    if (!last) {
      out.push({
        idx: 0,
        date: k.date,
        dateStart: k.date,
        high: k.high,
        low: k.low,
        open: k.open,
        close: k.close,
        volume: k.volume,
        srcIdxs: [i],
      })
      continue
    }
    const containsAB = k.high >= last.high && k.low <= last.low
    const containsBA = last.high >= k.high && last.low <= k.low
    if (containsAB || containsBA) {
      const prev = out[out.length - 2]
      let dir: 'up' | 'down'
      if (!prev) {
        dir = k.high >= last.high ? 'up' : 'down'
      } else if (last.high > prev.high || last.low > prev.low) {
        dir = 'up'
      } else {
        dir = 'down'
      }
      if (dir === 'up') {
        last.high = Math.max(last.high, k.high)
        last.low = Math.max(last.low, k.low)
      } else {
        last.high = Math.min(last.high, k.high)
        last.low = Math.min(last.low, k.low)
      }
      last.date = k.date
      last.close = k.close
      last.volume += k.volume
      last.srcIdxs.push(i)
    } else {
      out.push({
        idx: out.length,
        date: k.date,
        dateStart: k.date,
        high: k.high,
        low: k.low,
        open: k.open,
        close: k.close,
        volume: k.volume,
        srcIdxs: [i],
      })
    }
  }
  out.forEach((m, i) => (m.idx = i))
  return out
}

/* ------------------------------------------------------------------ */
/* 2. 分型识别                                                         */
/* ------------------------------------------------------------------ */

export function findFractals(merged: MergedKline[]): Fractal[] {
  const fs: Fractal[] = []
  for (let i = 1; i < merged.length - 1; i++) {
    const a = merged[i - 1]
    const b = merged[i]
    const c = merged[i + 1]
    if (b.high > a.high && b.high > c.high) {
      fs.push({ type: 'top', idx: i, date: b.date, price: b.high })
    } else if (b.low < a.low && b.low < c.low) {
      fs.push({ type: 'bottom', idx: i, date: b.date, price: b.low })
    }
  }
  return fs
}

/* ------------------------------------------------------------------ */
/* 3. 笔（状态机）                                                      */
/* ------------------------------------------------------------------ */

const moreExtreme = (f: Fractal, g: Fractal): Fractal =>
  f.type === 'top' ? (f.price >= g.price ? f : g) : f.price <= g.price ? f : g

export function buildBis(merged: MergedKline[], fractals: Fractal[]): Bi[] {
  const bis: Bi[] = []
  if (fractals.length < 2) return bis

  let a: Fractal | null = null // 最后一笔终点（或首起点）
  let b: Fractal | null = null // 候选下一终点（与a类型相反）

  const pushBi = (from: Fractal, to: Fractal, confirmed = true) => {
    const dir: 'up' | 'down' = to.type === 'top' ? 'up' : 'down'
    const lo = Math.min(from.idx, to.idx)
    const hi = Math.max(from.idx, to.idx)
    let high = -Infinity
    let low = Infinity
    for (let i = lo; i <= hi; i++) {
      high = Math.max(high, merged[i].high)
      low = Math.min(low, merged[i].low)
    }
    bis.push({
      i: bis.length,
      dir,
      confirmed,
      sIdx: from.idx,
      eIdx: to.idx,
      sDate: from.date,
      eDate: to.date,
      sPrice: from.price,
      ePrice: to.price,
      high,
      low,
      srcStart: merged[from.idx].srcIdxs[0],
      srcEnd: merged[to.idx].srcIdxs[merged[to.idx].srcIdxs.length - 1],
    })
  }

  const extendLastBi = (f: Fractal) => {
    const last = bis[bis.length - 1]
    last.eIdx = f.idx
    last.eDate = f.date
    last.ePrice = f.price
    let high = -Infinity
    let low = Infinity
    for (let i = last.sIdx; i <= last.eIdx; i++) {
      high = Math.max(high, merged[i].high)
      low = Math.min(low, merged[i].low)
    }
    last.high = high
    last.low = low
    last.srcEnd = merged[f.idx].srcIdxs[merged[f.idx].srcIdxs.length - 1]
    a = f
  }

  const lastEndTypeMatches = (f: Fractal): boolean => {
    if (!bis.length) return false
    const last = bis[bis.length - 1]
    return f.type === 'top' ? last.dir === 'up' : last.dir === 'down'
  }

  for (const f of fractals) {
    if (!a) {
      a = f
      continue
    }
    if (f.type === a.type) {
      if (!b) {
        // 无候选终点：同向极值 → 延伸最后一笔或更新起点
        if (lastEndTypeMatches(f)) {
          const last = bis[bis.length - 1]
          const endF: Fractal = { type: f.type, idx: last.eIdx, date: last.eDate, price: last.ePrice }
          if (moreExtreme(f, endF) === f) extendLastBi(f)
        } else {
          a = moreExtreme(f, a)
        }
      } else {
        // 有候选终点 b：f 与 b 间隔足够即可确认 a→b（经典笔规则：顶底交替+独立K线，无需突破前值）
        if (f.idx - b.idx >= BI_MIN_GAP) {
          pushBi(a, b)
          a = b
          b = f
        } else if (moreExtreme(f, a) === f) {
          // 间隔不足但越过前极值：延伸最后一笔，丢弃 b
          if (lastEndTypeMatches(f)) {
            const last = bis[bis.length - 1]
            const endF: Fractal = { type: f.type, idx: last.eIdx, date: last.eDate, price: last.ePrice }
            if (moreExtreme(f, endF) === f) {
              extendLastBi(f)
              b = null
            }
          }
        }
        // 其余：次级同向分型，忽略
      }
    } else {
      // f 与 b 同类型（候选更新）
      if (!b) {
        // 设置新候选需满足：与 a 间隔足够，且价格方向有效（底必须低于顶）
        const gapOk = f.idx - a.idx >= BI_MIN_GAP
        const priceOk = f.type === 'bottom' ? f.price < a.price : f.price > a.price
        if (gapOk && priceOk) {
          b = f
        } else if (lastEndTypeMatches(f)) {
          // 无法成笔：若 f 越过当前笔起点极值则延伸（回撤未达笔标准）
          const last = bis[bis.length - 1]
          const startF: Fractal = { type: f.type, idx: last.sIdx, date: last.sDate, price: last.sPrice }
          if (moreExtreme(f, startF) === f && f.idx - last.eIdx >= BI_MIN_GAP) extendLastBi(f)
        }
      } else {
        b = moreExtreme(f, b)
      }
    }
  }
  // 尾部未确认笔（展示与实时信号用）
  if (a && b) pushBi(a, b, false)
  return bis
}

/* ------------------------------------------------------------------ */
/* 4. 线段（特征序列分型法，简化缺口处理）                                */
/* ------------------------------------------------------------------ */

interface FsElem {
  h: number
  l: number
  bi: number
}

function mergeFs(fs: FsElem[], dir: 'up' | 'down'): FsElem[] {
  const out: FsElem[] = []
  for (const e of fs) {
    const last = out[out.length - 1]
    if (!last) {
      out.push({ ...e })
      continue
    }
    const incAB = e.h >= last.h && e.l <= last.l
    const incBA = last.h >= e.h && last.l <= e.l
    if (incAB || incBA) {
      if (dir === 'up') {
        last.h = Math.max(last.h, e.h)
        last.l = Math.max(last.l, e.l)
      } else {
        last.h = Math.min(last.h, e.h)
        last.l = Math.min(last.l, e.l)
      }
    } else {
      out.push({ ...e })
    }
  }
  return out
}

export function buildSegments(bis: Bi[]): Segment[] {
  const segs: Segment[] = []
  const n = bis.length
  if (n < 3) return segs

  const mkSeg = (biStart: number, biEnd: number, confirmed: boolean): Segment => {
    const s = bis[biStart]
    const e = bis[biEnd]
    return {
      i: segs.length,
      dir: s.dir,
      sIdx: s.sIdx,
      eIdx: e.eIdx,
      sDate: s.sDate,
      eDate: e.eDate,
      sPrice: s.sPrice,
      ePrice: e.ePrice,
      biStart,
      biEnd,
      confirmed,
    }
  }

  let i = 0
  while (i < n - 2) {
    const dir = bis[i].dir
    const fs: FsElem[] = []
    let endBi = -1
    for (let j = i + 1; j < n; j++) {
      if (bis[j].dir !== dir) {
        fs.push({ h: bis[j].high, l: bis[j].low, bi: j })
        const mfs = mergeFs(fs, dir)
        if (mfs.length >= 3) {
          const prev = mfs[mfs.length - 3]
          const p = mfs[mfs.length - 2]
          const next = mfs[mfs.length - 1]
          const isTop = dir === 'up' && p.h > prev.h && p.h > next.h
          const isBottom = dir === 'down' && p.l < prev.l && p.l < next.l
          if (isTop || isBottom) {
            const cand = p.bi - 1
            if (cand - i + 1 >= 3) {
              endBi = cand
              break
            }
          }
        }
      }
    }
    if (endBi >= 0) {
      segs.push(mkSeg(i, endBi, true))
      i = endBi + 1
    } else {
      segs.push(mkSeg(i, n - 1, false))
      break
    }
  }
  return segs
}

/* ------------------------------------------------------------------ */
/* 5. 笔中枢                                                           */
/* ------------------------------------------------------------------ */

export function buildPivots(bis: Bi[]): Pivot[] {
  const pivots: Pivot[] = []
  let i = 0
  while (i <= bis.length - 3) {
    const a = bis[i]
    const b = bis[i + 1]
    const c = bis[i + 2]
    const zg = Math.min(a.high, b.high, c.high)
    const zd = Math.max(a.low, b.low, c.low)
    if (zg > zd) {
      let last = i + 2
      let gg = Math.max(a.high, b.high, c.high)
      let dd = Math.min(a.low, b.low, c.low)
      let j = i + 3
      while (j < bis.length && bis[j].low <= zg && bis[j].high >= zd) {
        gg = Math.max(gg, bis[j].high)
        dd = Math.min(dd, bis[j].low)
        last = j
        j++
      }
      pivots.push({
        i: pivots.length,
        sIdx: a.sIdx,
        eIdx: bis[last].eIdx,
        sDate: a.sDate,
        eDate: bis[last].eDate,
        zg,
        zd,
        gg,
        dd,
        biStart: i,
        biEnd: last,
      })
      i = last + 1
    } else {
      i++
    }
  }
  return pivots
}

/* ------------------------------------------------------------------ */
/* 6. MACD（EMA12/26，DEA9，柱=2*(DIF-DEA)）                            */
/* ------------------------------------------------------------------ */

export function calcMacd(closes: number[]): MacdData {
  const n = closes.length
  const dif: number[] = []
  const dea: number[] = []
  const hist: number[] = []
  let ema12 = closes[0] ?? 0
  let ema26 = closes[0] ?? 0
  let deaPrev = 0
  for (let i = 0; i < n; i++) {
    ema12 = i === 0 ? closes[0] : (2 * closes[i] + 11 * ema12) / 13
    ema26 = i === 0 ? closes[0] : (2 * closes[i] + 25 * ema26) / 27
    const d = ema12 - ema26
    deaPrev = i === 0 ? d : (2 * d + 8 * deaPrev) / 10
    dif.push(d)
    dea.push(deaPrev)
    hist.push(2 * (d - deaPrev))
  }
  return { dif, dea, hist }
}

/* ------------------------------------------------------------------ */
/* 7. 背驰与三类买卖点                                                  */
/* ------------------------------------------------------------------ */

interface BiMacdStat {
  area: number
  extDif: number
}

function biMacdStat(bi: Bi, macd: MacdData): BiMacdStat {
  let area = 0
  let extDif = bi.dir === 'down' ? Infinity : -Infinity
  for (let i = bi.srcStart; i <= bi.srcEnd && i < macd.hist.length; i++) {
    const h = macd.hist[i]
    if (bi.dir === 'down') {
      if (h < 0) area += -h
      extDif = Math.min(extDif, macd.dif[i])
    } else {
      if (h > 0) area += h
      extDif = Math.max(extDif, macd.dif[i])
    }
  }
  return { area, extDif }
}

/** 背驰：价格创新极值而同向动能衰竭（面积显著缩小，或略缩且DIF极值未创新低/高） */
function isDivergence(prev: BiMacdStat, cur: BiMacdStat, dir: 'down' | 'up'): boolean {
  if (prev.area <= 0 || cur.area <= 0) return false
  const areaMuchWeaker = cur.area < prev.area * 0.92
  const difWeaker = dir === 'down' ? cur.extDif > prev.extDif : cur.extDif < prev.extDif
  return areaMuchWeaker || (cur.area < prev.area && difWeaker)
}

const BUY_TYPES: PointType[] = ['B1', 'B2', 'B3']
const isBuy = (t: PointType) => BUY_TYPES.includes(t)

export function detectPoints(
  bis: Bi[],
  pivots: Pivot[],
  macd: MacdData
): ChanPoint[] {
  const pts: ChanPoint[] = []
  const n = bis.length
  if (n < 3) return pts

  const add = (p: ChanPoint) => pts.push(p)
  /** 同类型信号最小间隔（合并K线），避免密集重复 */
  const spacingOk = (t: PointType, idx: number, min = 5): boolean =>
    !pts.some((p) => p.type === t && Math.abs(p.idx - idx) < min)

  // ---------- 一买/一卖（背驰） ----------
  for (let k = 2; k < n; k++) {
    const cur = bis[k]
    const prev = bis[k - 2]
    if (cur.dir !== prev.dir) continue
    const lastPivot = [...pivots].reverse().find((p) => p.biEnd <= k - 2)
    if (!lastPivot) continue

    if (cur.dir === 'down' && cur.ePrice < prev.ePrice && cur.ePrice < lastPivot.zd) {
      const mc = biMacdStat(cur, macd)
      const mp = biMacdStat(prev, macd)
      if (isDivergence(mp, mc, 'down') && spacingOk('B1', cur.eIdx)) {
        const trendCount = pivots.filter((p) => p.i < lastPivot.i && p.gg < lastPivot.zd).length
        const isTrend = trendCount >= 1
        add({
          type: 'B1',
          idx: cur.eIdx,
          date: cur.eDate,
          price: cur.ePrice,
          note: `${isTrend ? '趋势' : '盘整'}底背驰一买：价格新低而MACD面积较前笔衰减 ${Math.max(0, Math.round((1 - mc.area / mp.area) * 100))}%`,
          score: isTrend ? 30 : 22,
        })
        add({ type: 'DIV_B', idx: cur.eIdx, date: cur.eDate, price: cur.ePrice, note: '底背驰：MACD动能衰竭', score: 0 })
      }
    }
    if (cur.dir === 'up' && cur.ePrice > prev.ePrice && cur.ePrice > lastPivot.zg) {
      const mc = biMacdStat(cur, macd)
      const mp = biMacdStat(prev, macd)
      if (isDivergence(mp, mc, 'up') && spacingOk('S1', cur.eIdx)) {
        const trendCount = pivots.filter((p) => p.i < lastPivot.i && p.dd > lastPivot.zg).length
        const isTrend = trendCount >= 1
        add({ type: 'S1', idx: cur.eIdx, date: cur.eDate, price: cur.ePrice, note: `${isTrend ? '趋势' : '盘整'}顶背驰一卖`, score: 0 })
        add({ type: 'DIV_S', idx: cur.eIdx, date: cur.eDate, price: cur.ePrice, note: '顶背驰：MACD动能衰竭', score: 0 })
      }
    }
  }

  // ---------- 二买/二卖（回调不破前低 / 反弹不破前高） ----------
  for (let k = 2; k < n; k++) {
    const pullback = bis[k]
    const rebound = bis[k - 1]
    const prior = bis[k - 2]
    if (pullback.dir === 'down' && rebound.dir === 'up') {
      const higherLow = pullback.ePrice > prior.ePrice
      const strongRebound = rebound.ePrice > prior.sPrice
      if (higherLow && strongRebound && spacingOk('B2', pullback.eIdx)) {
        const b1Here = pts.some((p) => p.type === 'B1' && p.idx >= prior.eIdx - 2 && p.idx <= prior.eIdx + 2)
        add({
          type: 'B2',
          idx: pullback.eIdx,
          date: pullback.eDate,
          price: pullback.ePrice,
          note: `二买：回调低点 ${pullback.ePrice.toFixed(2)} 高于前低 ${prior.ePrice.toFixed(2)}${b1Here ? '，且前低为一买' : ''}`,
          score: b1Here ? 30 : 25,
        })
      }
    }
    if (pullback.dir === 'up' && rebound.dir === 'down') {
      const lowerHigh = pullback.ePrice < prior.ePrice
      const weakRebound = rebound.ePrice < prior.sPrice
      if (lowerHigh && weakRebound && spacingOk('S2', pullback.eIdx)) {
        add({ type: 'S2', idx: pullback.eIdx, date: pullback.eDate, price: pullback.ePrice, note: '二卖：反弹不创新高', score: 0 })
      }
    }
  }

  // ---------- 三买/三卖（中枢突破回抽确认） ----------
  for (const p of pivots) {
    for (let k = p.biEnd + 1; k < n - 1; k++) {
      const leave = bis[k]
      const back = bis[k + 1]
      if (leave.dir === 'up' && back.dir === 'down') {
        if (leave.low > p.zg && leave.high > p.gg && back.low > p.zg && spacingOk('B3', back.eIdx)) {
          const invalidated = bis.slice(k + 2).some((x) => x.dir === 'down' && x.low <= back.low)
          add({
            type: 'B3',
            idx: back.eIdx,
            date: back.eDate,
            price: back.ePrice,
            note: `三买：突破中枢 ${p.zd.toFixed(2)}~${p.zg.toFixed(2)} 后回抽至 ${back.low.toFixed(2)} 不回中枢${invalidated ? '（结构已破坏）' : ''}`,
            score: invalidated ? 18 : 35,
          })
          break
        }
      }
      if (leave.dir === 'down' && back.dir === 'up') {
        if (leave.high < p.zd && leave.low < p.dd && back.high < p.zd && spacingOk('S3', back.eIdx)) {
          const invalidated = bis.slice(k + 2).some((x) => x.dir === 'up' && x.high >= back.high)
          add({
            type: 'S3',
            idx: back.eIdx,
            date: back.eDate,
            price: back.ePrice,
            note: `三卖：跌破中枢后反抽至 ${back.high.toFixed(2)} 不回中枢${invalidated ? '（结构已破坏）' : ''}`,
            score: 0,
          })
          break
        }
      }
    }
  }

  // 买点按时间排序
  pts.sort((x, y) => x.idx - y.idx)
  return pts
}

/* ------------------------------------------------------------------ */
/* 8. 汇总流水线                                                       */
/* ------------------------------------------------------------------ */

export function runChanlun(raw: RawKline[]): ChanlunResult | null {
  if (raw.length < 30) return null
  const merged = mergeKlines(raw)
  if (merged.length < 20) return null
  const fractals = findFractals(merged)
  const bis = buildBis(merged, fractals)
  const segs = buildSegments(bis)
  const pivots = buildPivots(bis)
  const macd = calcMacd(raw.map((k) => k.close))
  const points = detectPoints(bis, pivots, macd)
  const summary = buildSummary(merged, bis, pivots, points, macd)
  return { merged, fractals, bis, segs, pivots, points, macd, summary }
}

function buildSummary(
  merged: MergedKline[],
  bis: Bi[],
  pivots: Pivot[],
  points: ChanPoint[],
  macd: MacdData
): string {
  const parts: string[] = []
  const lastClose = merged[merged.length - 1]?.close
  const lastPivot = pivots[pivots.length - 1]
  const lastBi = bis[bis.length - 1]

  if (lastPivot) {
    const pos =
      lastClose !== undefined && lastClose > lastPivot.zg
        ? '中枢上方'
        : lastClose !== undefined && lastClose < lastPivot.zd
          ? '中枢下方'
          : '中枢内部震荡'
    parts.push(`最近笔中枢（${lastPivot.sDate}~${lastPivot.eDate}）区间 ${lastPivot.zd.toFixed(2)}~${lastPivot.zg.toFixed(2)}，现价位于${pos}`)
  }
  if (lastBi) {
    parts.push(
      `最新一笔为${lastBi.dir === 'up' ? '上涨' : '下跌'}笔${lastBi.confirmed ? '' : '（未确认）'}（${lastBi.sDate} → ${lastBi.eDate}）`
    )
  }
  const lastDif = macd.dif[macd.dif.length - 1]
  const lastHist = macd.hist[macd.hist.length - 1]
  if (lastDif !== undefined && lastHist !== undefined) {
    parts.push(`MACD：DIF ${lastDif.toFixed(3)}，柱体${lastHist >= 0 ? '红柱' : '绿柱'}${lastDif >= 0 ? '（零轴上方）' : '（零轴下方）'}`)
  }
  const buyPts = points.filter((p) => isBuy(p.type))
  if (buyPts.length > 0) {
    parts.push(`检测到买点：${buyPts.slice(-3).map((p) => `${p.type}(${p.date})`).join('、')}`)
  } else {
    parts.push('近期未检测到明确买点')
  }
  return parts.join('；') + '。'
}

/* ------------------------------------------------------------------ */
/* 9. 周线合成与多级联立                                                */
/* ------------------------------------------------------------------ */

/** 由日线合成周线（自然周，周一为起点） */
export function synthesizeWeekly(daily: RawKline[]): RawKline[] {
  const weeks = new Map<string, RawKline>()
  for (const k of daily) {
    const d = new Date(k.date.replace(/-/g, '/'))
    const day = (d.getDay() + 6) % 7 // 周一=0
    d.setDate(d.getDate() - day)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const w = weeks.get(key)
    if (!w) {
      weeks.set(key, { ...k })
    } else {
      w.high = Math.max(w.high, k.high)
      w.low = Math.min(w.low, k.low)
      w.close = k.close
      w.volume += k.volume
    }
  }
  return [...weeks.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

export interface WeeklyContext {
  direction: 'up' | 'down' | 'osc'
  note: string
}

/** 周线方向判断（多级联立的上级约束） */
export function weeklyContext(raw: RawKline[]): WeeklyContext {
  const r = runChanlun(raw)
  if (!r || r.bis.length < 2) return { direction: 'osc', note: '周线数据不足' }
  const lastClose = raw[raw.length - 1].close
  const lastPivot = r.pivots[r.pivots.length - 1]
  const lastBi = r.bis[r.bis.length - 1]
  if (!lastPivot) {
    return {
      direction: lastBi.dir === 'up' ? 'up' : 'down',
      note: `周线最新一笔为${lastBi.dir === 'up' ? '上涨' : '下跌'}笔`,
    }
  }
  if (lastClose > lastPivot.zg && lastBi.dir === 'up')
    return { direction: 'up', note: `周线于中枢 ${lastPivot.zd.toFixed(2)}~${lastPivot.zg.toFixed(2)} 上方运行上涨笔，多头` }
  if (lastClose < lastPivot.zd && lastBi.dir === 'down')
    return { direction: 'down', note: `周线于中枢 ${lastPivot.zd.toFixed(2)}~${lastPivot.zg.toFixed(2)} 下方运行下跌笔，空头` }
  return { direction: 'osc', note: `周线于中枢 ${lastPivot.zd.toFixed(2)}~${lastPivot.zg.toFixed(2)} 内震荡` }
}
