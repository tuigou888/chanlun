"use client";

import { Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Advice } from "@/lib/chanlun/types";

const TONE = {
  bullish: "border-market-up/35 bg-market-up/[0.08] text-market-up",
  bearish: "border-market-down/35 bg-market-down/[0.08] text-market-down",
  neutral: "border-border bg-surface-sunk text-foreground",
} as const;

/**
 * 操作建议条：规则引擎的结论，始终标注置信度与仓位节奏。
 * AI 只负责展开解释，不改变这里的判断。
 */
export function AdviceStrip({
  advice,
  onOpenAi,
}: {
  advice: Advice;
  onOpenAi: () => void;
}) {
  const tone = TONE[advice.bias] ?? TONE.neutral;
  const detail = [...advice.reasons, ...advice.risks].join("；");

  return (
    <div
      className="shrink-0 bg-surface-sunk/45 px-4 py-2.5 sm:px-5"
      aria-label="操作建议"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-[3px] text-[13px] font-semibold ${tone}`}
        >
          <span className="size-1.5 rounded-full bg-current" aria-hidden />
          {advice.label}
        </span>
        <span className="nums text-[11.5px] text-muted-foreground">
          置信 <b className="font-semibold text-foreground">{advice.confidence}</b>
        </span>
        <span className="hidden h-3 w-px bg-hairline sm:block" aria-hidden />
        <span className="text-[12px] font-medium">{advice.position}</span>
        <span className="text-[11px] text-muted-foreground">{advice.horizon}</span>
        <Button
          type="button"
          onClick={onOpenAi}
          variant="outline"
          size="sm"
          className="ml-auto h-7 gap-1 border-border bg-transparent px-2 text-[11.5px] text-foreground hover:bg-accent"
        >
          <Sparkles className="size-3.5 text-primary-text" />
          AI 解读
        </Button>
      </div>
      <p
        className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground sm:line-clamp-1"
        title={detail}
      >
        <span className="text-foreground/70">依据</span> {advice.reasons[0]}
        {advice.risks[0] && (
          <>
            <span className="mx-1.5 text-muted-foreground/40">·</span>
            <span className="text-foreground/70">风险</span> {advice.risks[0]}
          </>
        )}
      </p>
    </div>
  );
}
