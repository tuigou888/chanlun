/**
 * 缠论算法真实数据验证脚本（curl数据层）
 * 用 bun scripts/test-chanlun.ts 运行
 */
import { runChanlun, synthesizeWeekly, weeklyContext, type RawKline } from '../src/lib/chanlun/core'
import { fetchKlines, fetchStockList, createLimiter } from '../src/lib/market/eastmoney'

function validate(name: string, raw: RawKline[]) {
  const r = runChanlun(raw)
  if (!r) {
    console.log(`[FAIL] ${name}: 数据不足，流水线未运行`)
    return { errors: 1 }
  }
  const errors: string[] = []

  // 校验1：笔方向交替
  for (let i = 1; i < r.bis.length; i++) {
    if (r.bis[i].dir === r.bis[i - 1].dir) errors.push(`笔${i}方向未交替`)
  }
  // 校验2：笔终点价格与方向一致
  for (const b of r.bis) {
    if (b.dir === 'up' && b.ePrice <= b.sPrice) errors.push(`上涨笔${b.i}终点未高于起点`)
    if (b.dir === 'down' && b.ePrice >= b.sPrice) errors.push(`下跌笔${b.i}终点未低于起点`)
  }
  // 校验3：中枢区间合法
  for (const p of r.pivots) {
    if (p.zg <= p.zd) errors.push(`中枢${p.i}区间非法 zg=${p.zg} zd=${p.zd}`)
    if (p.gg < p.zg || p.dd > p.zd) errors.push(`中枢${p.i}震荡极值非法`)
  }
  // 校验4：MACD长度对齐
  if (r.macd.hist.length !== raw.length) errors.push('MACD长度与原始K线不对齐')
  // 校验5：笔序号连续且区间单调递增
  r.bis.forEach((b, i) => {
    if (b.i !== i) errors.push(`笔序号不连续 at ${i}`)
    if (i > 0 && b.sIdx !== r.bis[i - 1].eIdx) errors.push(`笔${i}起点未衔接上一笔终点`)
  })

  const status = errors.length === 0 ? 'PASS' : 'FAIL'
  console.log(`\n===== ${name} (${raw.length}根日线) [${status}] =====`)
  console.log(
    `合并K线 ${r.merged.length} | 分型 ${r.fractals.length} | 笔 ${r.bis.length} | 线段 ${r.segs.length} | 中枢 ${r.pivots.length} | 买卖点 ${r.points.length}`
  )
  const lastPivot = r.pivots[r.pivots.length - 1]
  if (lastPivot) console.log(`最近中枢: ${lastPivot.sDate}~${lastPivot.eDate} ZD=${lastPivot.zd.toFixed(2)} ZG=${lastPivot.zg.toFixed(2)} GG=${lastPivot.gg.toFixed(2)} DD=${lastPivot.dd.toFixed(2)}`)
  const lastBi = r.bis[r.bis.length - 1]
  if (lastBi) console.log(`最新一笔: ${lastBi.dir} ${lastBi.sDate}(${lastBi.sPrice}) -> ${lastBi.eDate}(${lastBi.ePrice}) ${lastBi.confirmed ? '已确认' : '未确认'}`)
  for (const p of r.points) console.log(`  信号 ${p.type} @ ${p.date} price=${p.price.toFixed(2)} score=${p.score} | ${p.note}`)
  console.log(`解读: ${r.summary}`)
  const wk = weeklyContext(synthesizeWeekly(raw))
  console.log(`周线方向: ${wk.direction} | ${wk.note}`)
  if (errors.length) {
    console.log('校验错误:')
    errors.slice(0, 8).forEach((e) => console.log('  - ' + e))
    if (errors.length > 8) console.log(`  ... 共${errors.length}个`)
  }
  return { errors: errors.length }
}

async function main() {
  const cases: Array<[string, string, number]> = [
    ['贵州茅台 600519', '600519', 1],
    ['平安银行 000001', '000001', 0],
    ['宁德时代 300750', '300750', 0],
    ['中芯国际 688981', '688981', 1],
    ['东方财富 300059', '300059', 0],
  ]
  let totalErrors = 0
  for (const [name, code, market] of cases) {
    try {
      const raw = await fetchKlines(code, market, 'daily', { lmt: 320 })
      const res = validate(name, raw)
      totalErrors += res.errors
    } catch (e) {
      console.log(`[FAIL] ${name}: 拉取失败 ${e}`)
      totalErrors++
    }
    await new Promise((r) => setTimeout(r, 200))
  }

  // 股票列表接口验证（只拉前3页）
  console.log('\n===== 股票列表验证 =====')
  let pageCount = 0
  const list = await fetchStockList((got, total) => {
    pageCount++
    if (pageCount <= 3) console.log(`  已拉取 ${got}/${total}`)
  })
  console.log(`全A列表: ${list.length} 只`)
  const st = list.filter((s) => s.name.includes('ST')).length
  console.log(`其中ST: ${st} 只，样例: ${list.slice(0, 3).map((s) => `${s.code}${s.name}`).join(', ')}`)

  // 并发拉取性能验证（保守并发+抖动）
  const limiter = createLimiter(8)
  const t0 = Date.now()
  let okCount = 0
  await Promise.all(
    list.slice(0, 50).map(async (s, i) => {
      await new Promise((r) => setTimeout(r, (i % 8) * 120)) // 抖动
      try {
        const k = await limiter(() => fetchKlines(s.code, s.market, 'daily', { lmt: 120 }))
        if (k.length > 50) okCount++
      } catch (e) {
        console.log(`  ${s.code} 拉取失败: ${(e as Error).message}`)
      }
    })
  )
  console.log(`并发8拉取50只耗时: ${((Date.now() - t0) / 1000).toFixed(1)}s 成功${okCount}/50`)

  console.log(totalErrors === 0 ? '\n全部校验通过' : `\n共 ${totalErrors} 个校验错误`)
}

main()
