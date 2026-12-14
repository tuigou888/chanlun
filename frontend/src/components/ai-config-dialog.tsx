"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, Loader2, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AiConfigPublic, AiProvider } from "@/lib/ai/config";

const PROVIDERS: Array<{ value: AiProvider; label: string; hint: string; base: string }> = [
  {
    value: "anthropic",
    label: "Anthropic",
    hint: "Claude 官方接口或兼容代理",
    base: "https://api.anthropic.com",
  },
  {
    value: "openai",
    label: "OpenAI 兼容",
    hint: "DeepSeek / Kimi / 通义 / OpenAI",
    base: "https://api.openai.com/v1",
  },
];

export function AiConfigDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (cfg: AiConfigPublic) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [provider, setProvider] = useState<AiProvider>("anthropic");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [source, setSource] = useState<AiConfigPublic["source"]>(null);
  const [path, setPath] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/ai-config")
      .then((r) => r.json() as Promise<AiConfigPublic>)
      .then((cfg) => {
        if (cancelled) return;
        setProvider(cfg.provider);
        setBaseUrl(cfg.baseUrl);
        setModel(cfg.model);
        setHasKey(cfg.hasKey);
        setSource(cfg.source);
        setPath(cfg.path);
      })
      .catch(() => {
        if (!cancelled) setError("读取 AI 配置失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const envLocked = source === "env";
  const current = PROVIDERS.find((p) => p.value === provider) ?? PROVIDERS[0];

  async function save() {
    if (envLocked) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/ai-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, baseUrl: baseUrl || current.base, model, apiKey }),
      });
      const data = (await res.json()) as AiConfigPublic & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "保存失败");
      setHasKey(data.hasKey);
      setSource(data.source);
      setBaseUrl(data.baseUrl);
      setApiKey("");
      setMessage("已保存，正在按新配置生成");
      onSaved?.(data);
      setTimeout(() => onOpenChange(false), 700);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/ai-config", { method: "DELETE" });
      const data = (await res.json()) as AiConfigPublic & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "清除失败");
      setHasKey(false);
      setSource(data.source);
      setModel("");
      setBaseUrl("");
      setMessage("已清除本地 AI 配置");
      onSaved?.(data);
      setTimeout(() => onOpenChange(false), 500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-card sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px]">
            <KeyRound className="size-4 text-primary-text" />
            AI 模型配置
          </DialogTitle>
          <DialogDescription className="text-[11.5px] leading-relaxed">
            用于生成「AI 辅助解读」。密钥只保存在本机服务端，不会返回浏览器。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-[12px] text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            正在读取配置
          </div>
        ) : (
          <div className="space-y-4">
            {envLocked && (
              <p className="rounded-md border border-primary/25 bg-accent px-3 py-2 text-[11.5px] leading-relaxed text-foreground">
                当前由环境变量 <code className="font-mono text-[11px]">AI_*</code> 提供配置，页面保存不会覆盖它。
                如需在页面管理，请先移除环境变量。
              </p>
            )}

            <div className="space-y-1.5">
              <Label className="text-[12px] font-normal text-muted-foreground">服务商</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {PROVIDERS.map((p) => {
                  const active = provider === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      disabled={envLocked}
                      onClick={() => {
                        setProvider(p.value);
                        setBaseUrl((prev) => (prev === "" || PROVIDERS.some((x) => x.base === prev) ? p.base : prev));
                      }}
                      aria-pressed={active}
                      className={`rounded-md border px-2.5 py-2 text-left transition-colors disabled:opacity-60 ${
                        active
                          ? "border-primary/45 bg-accent"
                          : "border-border bg-surface-sunk/60 hover:border-input"
                      }`}
                    >
                      <span className="block text-[12.5px] font-medium">{p.label}</span>
                      <span className="mt-0.5 block text-[10.5px] text-muted-foreground">{p.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-base" className="text-[12px] font-normal text-muted-foreground">
                Base URL
              </Label>
              <Input
                id="ai-base"
                value={baseUrl}
                disabled={envLocked}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={current.base}
                className="h-9 border-input bg-surface-sunk font-mono text-[12px]"
                spellCheck={false}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-model" className="text-[12px] font-normal text-muted-foreground">
                模型
              </Label>
              <Input
                id="ai-model"
                value={model}
                disabled={envLocked}
                onChange={(e) => setModel(e.target.value)}
                placeholder={provider === "anthropic" ? "claude-sonnet-5" : "deepseek-chat"}
                className="h-9 border-input bg-surface-sunk font-mono text-[12px]"
                spellCheck={false}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-key" className="text-[12px] font-normal text-muted-foreground">
                API Key
              </Label>
              <div className="relative">
                <Input
                  id="ai-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  disabled={envLocked}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={hasKey ? "已保存，留空则保持不变" : "sk-..."}
                  className="h-9 border-input bg-surface-sunk pr-9 font-mono text-[12px]"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "隐藏密钥" : "显示密钥"}
                  className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
                >
                  {showKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              </div>
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                兼容任意 OpenAI Chat Completions 或 Anthropic Messages 接口；
                Key 存放在本机 <code className="font-mono">{path || "~/.config/chanlun-app/ai.json"}</code>（权限 600）。
              </p>
            </div>

            {error && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-[11.5px] text-destructive">
                {error}
              </p>
            )}
            {message && !error && (
              <p role="status" className="rounded-md border border-primary/25 bg-accent px-3 py-2 text-[11.5px]">
                {message}
              </p>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {source === "file" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clear}
              disabled={saving}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
              清除配置
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            onClick={save}
            disabled={saving || loading || envLocked}
            className="h-9 bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground hover:bg-primary/90"
          >
            {saving && <Loader2 className="size-3.5 animate-spin" />}
            保存配置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
