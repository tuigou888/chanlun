import { NextRequest } from "next/server";

import { loadAiConfig } from "@/lib/ai/config";
import { buildUserPrompt, SYSTEM_PROMPT } from "@/lib/ai/prompt";
import { buildUpstream, extractUpstreamError, textStream } from "@/lib/ai/provider";
import type { AnalysisResponse } from "@/lib/chanlun/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PERIODS = new Set(["daily", "weekly", "min30"]);

function backendBase() {
  const raw =
    process.env.API_INTERNAL_BASE ||
    process.env.NEXT_PUBLIC_API_BASE ||
    "http://127.0.0.1:3001";
  return raw.replace(/\/+$/, "");
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as
    | { code?: unknown; period?: unknown }
    | null;
  const code = String(body?.code ?? "").trim();
  const period = String(body?.period ?? "daily");
  if (!/^\d{6}$/.test(code)) {
    return Response.json({ error: "股票代码不合法" }, { status: 400 });
  }
  if (!PERIODS.has(period)) {
    return Response.json({ error: "不支持的周期" }, { status: 400 });
  }

  const cfg = await loadAiConfig();
  if (!cfg) {
    return Response.json(
      {
        error: "AI 尚未配置：请先在“AI 解读”面板中填写服务商、模型与 API Key",
        code: "AI_NOT_CONFIGURED",
      },
      { status: 400 },
    );
  }

  const analysisUrl = `${backendBase()}/api/analysis?code=${code}&period=${period}`;
  let analysis: AnalysisResponse & { error?: string };
  try {
    const res = await fetch(analysisUrl, { cache: "no-store" });
    analysis = (await res.json()) as AnalysisResponse & { error?: string };
    if (!res.ok || analysis.error) {
      return Response.json(
        { error: analysis.error || `行情分析接口返回 ${res.status}` },
        { status: 502 },
      );
    }
  } catch (err) {
    return Response.json(
      { error: `无法连接行情分析服务：${(err as Error).message}` },
      { status: 502 },
    );
  }

  const system = SYSTEM_PROMPT;
  const user = buildUserPrompt(analysis);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  const onClientAbort = () => controller.abort();
  req.signal.addEventListener("abort", onClientAbort);

  let upstream: Response;
  try {
    upstream = await buildUpstream(cfg, system, user, controller.signal);
  } catch (err) {
    clearTimeout(timer);
    req.signal.removeEventListener("abort", onClientAbort);
    return Response.json(
      {
        error:
          (err as Error)?.name === "AbortError"
            ? "模型服务响应超时"
            : `无法连接模型服务：${(err as Error).message}`,
      },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "");
    clearTimeout(timer);
    req.signal.removeEventListener("abort", onClientAbort);
    const message = extractUpstreamError(upstream.status, text);
    console.error(`[ai-analysis] upstream ${upstream.status}: ${message}`);
    return Response.json(
      { error: message },
      { status: upstream.status === 401 || upstream.status === 403 ? 401 : 502 },
    );
  }

  const stream = textStream(upstream, cfg.provider, () => {
    clearTimeout(timer);
    req.signal.removeEventListener("abort", onClientAbort);
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
      "x-ai-provider": cfg.provider,
      "x-ai-model": encodeURIComponent(cfg.model),
    },
  });
}
