import { SIGNAL_META, type SignalRow } from "@/lib/chanlun/types";

const SIGNAL_TONE: Record<string, string> = {
  B3: "border-signal-b3/40 bg-signal-b3/10 text-signal-b3",
  B2: "border-signal-b2/40 bg-signal-b2/10 text-signal-b2",
  B1: "border-signal-b1/40 bg-signal-b1/10 text-signal-b1",
};

export function SignalBadge({
  type,
  score,
  className = "",
}: {
  type: SignalRow["mainType"] | string;
  score?: number;
  className?: string;
}) {
  const meta = SIGNAL_META[type];
  if (!meta) return null;

  return (
    <span
      className={`inline-flex h-6 items-center rounded border px-1.5 text-[11.5px] font-semibold ${SIGNAL_TONE[type] ?? "border-border bg-muted text-foreground"} ${className}`}
    >
      {meta.label}
      {typeof score === "number" && <span className="ml-1 nums font-medium opacity-80">{score.toFixed(0)}分</span>}
    </span>
  );
}

const WEEKLY_TONE = {
  up: "border-market-up/30 bg-market-up/10 text-market-up",
  down: "border-market-down/30 bg-market-down/10 text-market-down",
  osc: "border-border bg-muted text-muted-foreground",
} as const;

const WEEKLY_LABEL = { up: "周线多头", down: "周线空头", osc: "周线震荡" } as const;

export function WeeklyBadge({
  direction,
  className = "",
}: {
  direction: "up" | "down" | "osc" | null | undefined;
  className?: string;
}) {
  const dir = direction ?? "osc";
  return (
    <span
      className={`inline-flex h-6 items-center rounded border px-1.5 text-[11.5px] ${WEEKLY_TONE[dir]} ${className}`}
    >
      {WEEKLY_LABEL[dir]}
    </span>
  );
}
