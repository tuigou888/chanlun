"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  Check,
  CircleAlert,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
} from "lucide-react";

import { AiConfigDialog } from "@/components/ai-config-dialog";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { AiConfigPublic } from "@/lib/ai/config";
import type { Advice, Period } from "@/lib/chanlun/types";

const PERIOD_TEXT: Record<Period, string> = {
  daily: "日线",
  weekly: "周线",
  min30: "30 分钟",
};

const TONE = {
  bullish: "border-market-up/35 bg-market-up/10 text-market-up",
  bearish: "border-market-down/35 bg-market-down/10 text-market-down",
  neutral: "border-border bg-surface-sunk text-foreground",
} as const;

type Status = "idle" | "loading" | "done" | "error";

export function AiSheet({
  open,
  onOpenChange,
  code,
  name,
  period,
  advice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  code: string | null;
  name: string;
  period: Period;
  advice: Advice | null;
}) {
  const [config, setConfig] = useState<AiConfigPublic | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ model: string; at: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const startedRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/ai-config", { cache: "no-store" });
      const cfg = (await res.json()) as AiConfigPublic;
      setConfig(cfg);
    } catch {
      setConfig(null);
    } finally {
      setConfigLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!open || configLoaded) return;
    const t = setTimeout(() => {
      void loadConfig();
    }, 0);
    return () => clearTimeout(t);
  }, [open, configLoaded, loadConfig]);

  const generate = useCallback(async () => {
    if (!code) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("loading");
    setError(null);
    setText("");
    setMeta(null);
    setCopied(false);

    try {
      const res = await fetch("/api/ai-analysis", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, period }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `生成失败（${res.status}）`);
      }
      const model = decodeURIComponent(res.headers.get("x-ai-model") ?? "");
      setMeta({ model, at: Date.now() });
      const reader = res.body?.getReader();
      if (!reader) throw new Error("当前浏览器不支持流式读取");

      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setText(acc);
        const el = bodyRef.current;
        if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
          el.scrollTop = el.scrollHeight;
        }
      }
      acc += decoder.decode();
      setText(acc);
      setStatus(acc.includes("[生成中断") ? "error" : "done");
      if (acc.includes("[生成中断")) setError("生成过程中断，可重试");
      bodyRef.current?.scrollTo({ top: 0 });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setStatus("error");
      setError((err as Error).message);
    }
  }, [code, period]);

  // 打开面板且配置就绪时自动生成一次
  useEffect(() => {
    if (!open || !configLoaded || !config?.hasKey || startedRef.current) return;
    startedRef.current = true;
    const t = setTimeout(() => {
      void generate();
    }, 0);
    return () => clearTimeout(t);
  }, [open, configLoaded, config, generate]);

  useEffect(() => () => abortRef.current?.abort(), []);

  function handleOpenChange(next: boolean) {
    if (!next) {
      abortRef.current?.abort();
      setStatus((prev) => (prev === "loading" ? (text ? "done" : "idle") : prev));
    }
    onOpenChange(next);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* 剪贴板不可用 */
    }
  }

  const configured = Boolean(config?.hasKey);
  const busy = status === "loading";
  const tone = advice ? TONE[advice.bias] : TONE.neutral;

  return (
    <>
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent className="w-full gap-0 border-l border-border bg-card p-0 sm:max-w-[480px]">
          <SheetHeader className="shrink-0 border-b border-hairline px-5 pb-3 pr-12 pt-4">
            <SheetTitle className="flex items-center gap-2 text-[15px]">
              <Sparkles className="size-4 text-primary-text" />
              AI 辅助解读
            </SheetTitle>
            <SheetDescription className="text-[11.5px]">
              {name || "—"}
              {code ? ` ${code}` : ""} · {PERIOD_TEXT[period]} · 基于当前缠论结构
            </SheetDescription>
          </SheetHeader>

          <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {advice && (
              <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-hairline bg-surface-sunk/60 px-3 py-2">
                <span className={`inline-flex h-6 items-center rounded border px-1.5 text-[11.5px] font-semibold ${tone}`}>
                  {advice.label}
                </span>
                <span className="nums text-[11px] text-muted-foreground">置信 {advice.confidence}</span>
                <span className="text-[11.5px] text-foreground/80">{advice.position}</span>
              </div>
            )}

            {!configured && configLoaded && (
              <div className="rounded-md border border-border bg-surface-sunk/50 px-4 py-5 text-center">
                <KeyRound className="mx-auto size-6 text-muted-foreground" strokeWidth={1.6} />
                <p className="mt-2 text-[13px] font-medium">先配置一个模型</p>
                <p className="mx-auto mt-1 max-w-[34ch] text-[11.5px] leading-relaxed text-muted-foreground">
                  支持 Anthropic 与 OpenAI 兼容接口。密钥只保存在本机服务端，页面不会读取或展示它。
                </p>
                <Button
                  onClick={() => setConfigOpen(true)}
                  className="mt-3 h-8 bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
                >
                  配置 AI 模型
                </Button>
              </div>
            )}

            {configured && status === "idle" && !text && (
              <div className="rounded-md border border-border bg-surface-sunk/50 px-4 py-8 text-center">
                <p className="text-[12.5px] text-muted-foreground">准备就绪，生成一份结构解读。</p>
                <Button
                  onClick={() => void generate()}
                  className="mt-3 h-8 bg-primary px-3 text-[12px] text-primary-foreground hover:bg-primary/90"
                >
                  <Sparkles className="size-3.5" />
                  生成解读
                </Button>
              </div>
            )}

            {busy && !text && (
              <div className="space-y-2" role="status" aria-label="正在生成解读">
                <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin text-primary-text" />
                  正在读取结构并生成，约需 10–30 秒
                </div>
                <div className="h-3 w-[92%] animate-pulse rounded bg-muted" />
                <div className="h-3 w-[80%] animate-pulse rounded bg-muted" />
                <div className="h-3 w-[86%] animate-pulse rounded bg-muted" />
              </div>
            )}

            {(text || (busy && text)) && (
              <div className="ai-markdown">
                <ReactMarkdown
                  components={{
                    h1: ({ children }) => (
                      <h3 className="mb-1.5 mt-3 text-[13px] font-semibold first:mt-0">{children}</h3>
                    ),
                    h2: ({ children }) => (
                      <h3 className="mb-1.5 mt-3 text-[13px] font-semibold first:mt-0">{children}</h3>
                    ),
                    h3: ({ children }) => (
                      <h4 className="mb-1.5 mt-3 text-[12.5px] font-semibold first:mt-0">{children}</h4>
                    ),
                    p: ({ children }) => (
                      <p className="mb-2 text-[12.5px] leading-[1.85] text-foreground/85 last:mb-0">{children}</p>
                    ),
                    strong: ({ children }) => (
                      <strong className="font-semibold text-foreground">{children}</strong>
                    ),
                    ul: ({ children }) => (
                      <ul className="mb-2 list-disc space-y-1 pl-4 text-[12.5px] leading-[1.8] text-foreground/85">
                        {children}
                      </ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="mb-2 list-decimal space-y-1 pl-4 text-[12.5px] leading-[1.8] text-foreground/85">
                        {children}
                      </ol>
                    ),
                    li: ({ children }) => <li className="pl-0.5">{children}</li>,
                    code: ({ children }) => (
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">{children}</code>
                    ),
                  }}
                >
                  {text}
                </ReactMarkdown>
                {busy && (
                  <span className="ml-0.5 inline-block h-3.5 w-1 animate-pulse rounded-sm bg-primary-text align-middle" />
                )}
              </div>
            )}

            {error && (
              <div role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/[0.06] px-3 py-2">
                <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-destructive">
                  <CircleAlert className="mt-px size-3.5 shrink-0" />
                  {error}
                </p>
                {error.includes("配置") && (
                  <button
                    type="button"
                    onClick={() => setConfigOpen(true)}
                    className="mt-1.5 text-[11.5px] font-medium text-primary-text underline-offset-2 hover:underline"
                  >
                    打开 AI 配置
                  </button>
                )}
              </div>
            )}

            {meta && (
              <p className="mt-3 border-t border-hairline pt-2 text-[10.5px] text-muted-foreground">
                {meta.model ? `${meta.model} · ` : ""}
                {new Date(meta.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                {" 生成 · "}内容由模型输出，可能存在偏差
              </p>
            )}
          </div>

          <div className="shrink-0 border-t border-hairline px-5 py-3">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                onClick={() => void generate()}
                disabled={busy || !configured || !code}
                variant="outline"
                size="sm"
                className="h-8 border-border bg-transparent text-[12px] text-foreground hover:bg-accent"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                重新生成
              </Button>
              <Button
                type="button"
                onClick={() => setConfigOpen(true)}
                variant="ghost"
                size="sm"
                className="h-8 text-[12px] text-muted-foreground hover:text-foreground"
              >
                <Settings2 className="size-3.5" />
                配置
              </Button>
              {text && !busy && (
                <Button
                  type="button"
                  onClick={() => void copy()}
                  variant="ghost"
                  size="sm"
                  className="h-8 text-[12px] text-muted-foreground hover:text-foreground"
                >
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copied ? "已复制" : "复制"}
                </Button>
              )}
              {config?.model && (
                <span className="ml-auto truncate font-mono text-[10.5px] text-muted-foreground">
                  {config.model}
                </span>
              )}
            </div>
            <p className="mt-2 text-[10.5px] leading-relaxed text-muted-foreground">
              AI 仅解释规则结论，不参与买卖判定，也不构成投资建议。
            </p>
          </div>
        </SheetContent>
      </Sheet>

      <AiConfigDialog
        key={configOpen ? "open" : "closed"}
        open={configOpen}
        onOpenChange={setConfigOpen}
        onSaved={(cfg) => {
          setConfig(cfg);
          setConfigLoaded(true);
          if (cfg.hasKey) {
            startedRef.current = true;
            void generate();
          } else {
            abortRef.current?.abort();
            startedRef.current = false;
            setText("");
            setStatus("idle");
            setMeta(null);
            setError(null);
          }
        }}
      />
    </>
  );
}
