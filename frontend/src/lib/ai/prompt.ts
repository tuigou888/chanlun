import type { Advice, AnalysisResponse, Period } from "@/lib/chanlun/types";

const PERIOD_TEXT: Record<Period, string> = {
  daily: "日线",
  weekly: "周线",
  min30: "30 分钟",
};

const ACTIONABLE = new Set(["B1", "B2", "B3", "S1", "S2", "S3"]);

function n2(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function lastN<T>(arr: T[] | undefined, n: number): T[] {
  return (arr ?? []).slice(-n);
}

export function buildFacts(analysis: AnalysisResponse, advice: Advice | null) {
  const klines = analysis.klines ?? [];
  const last = klines[klines.length - 1];

  return {
    标的: `${analysis.stock?.name ?? ""}（${analysis.stock?.code ?? ""}）`,
    周期: PERIOD_TEXT[analysis.period] ?? analysis.period,
    数据日期: last?.date ?? "",
    最新收盘: n2(analysis.lastClose),
    涨跌幅: `${n2(analysis.changePct) ?? 0}%`,
    周线背景: analysis.weeklyContext
      ? { 方向: analysis.weeklyContext.direction, 说明: analysis.weeklyContext.note }
      : null,
    当前建议: advice
      ? {
          结论: advice.label,
          方向: advice.bias,
          置信度: advice.confidence,
          仓位与节奏: advice.position,
          适用周期: advice.horizon,
          依据: advice.reasons,
          风险: advice.risks,
          失效条件: advice.invalidations,
          关键价位: {
            中枢下沿: advice.levels.support,
            中枢上沿: advice.levels.resistance,
            参考失效位: advice.levels.stop,
          },
        }
      : null,
    最近中枢: lastN(analysis.pivots, 2).map((p) => ({
      下沿: n2(p.zd),
      上沿: n2(p.zg),
      开始: p.sDate,
      结束: p.eDate,
    })),
    最近买卖点: (analysis.points ?? [])
      .filter((p) => ACTIONABLE.has(p.type))
      .slice(-6)
      .map((p) => ({ 类型: p.type, 日期: p.date, 价格: n2(p.price), 说明: p.note })),
    最近三笔: lastN(analysis.bis, 3).map((b) => ({
      方向: b.dir,
      开始: `${b.sDate} ${n2(b.sPrice)}`,
      结束: `${b.eDate} ${n2(b.ePrice)}`,
      是否确认: Boolean(b.confirmed),
    })),
    MACD: {
      DIF: lastN(analysis.macd?.dif, 3).map(n2),
      DEA: lastN(analysis.macd?.dea, 3).map(n2),
      柱: lastN(analysis.macd?.hist, 3).map(n2),
    },
    结构摘要: analysis.summary,
  };
}

export const SYSTEM_PROMPT = `你是严谨的缠论分析师，服务于一个个人研究工具。
规则引擎已经给出操作结论。你的任务是解释这个结论，而不是替代或推翻它。

硬性要求：
1. 只能使用用户提供的结构化事实，不得编造价格、日期、指标或任何消息面信息。
2. 不得给出与“当前建议”相反的操作结论。若你认为规则存在偏差，只能把它写成“风险”或“失效条件”。
3. 所有价位必须来自事实数据，引用时保留两位小数。
4. 用简体中文，分四小节，每节 1–3 句，小节标题用加粗：
   **结构判断**：当前笔、中枢、价格位置的客观描述；
   **买卖依据**：规则为什么给出这个结论；
   **风险与失效条件**：至少给出一个可验证的失效价位或情形；
   **操作节奏**：结合仓位建议给出可执行的观察点，不承诺收益。
5. 全文 220–360 字。不要使用 # 标题、表格或寒暄。`;

export function buildUserPrompt(analysis: AnalysisResponse) {
  const facts = buildFacts(analysis, analysis.advice ?? null);
  return `以下是一只 A 股的缠论结构事实（JSON）。请据此解读它的操作建议，不要引入事实之外的信息。

${JSON.stringify(facts, null, 2)}

请输出对 ${analysis.stock?.name ?? ""}（${analysis.stock?.code ?? ""}）${PERIOD_TEXT[analysis.period] ?? ""}结构的解读。`;
}
