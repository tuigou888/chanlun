import type { AiConfig, AiProvider } from "@/lib/ai/config";

function endpoint(cfg: AiConfig): string {
  const base = cfg.baseUrl.replace(/\/+$/, "");
  if (cfg.provider === "anthropic") {
    if (/\/v1\/messages$/.test(base)) return base;
    if (/\/v1$/.test(base)) return `${base}/messages`;
    return `${base}/v1/messages`;
  }
  if (/\/chat\/completions$/.test(base)) return base;
  return `${base}/chat/completions`;
}

export function buildUpstream(
  cfg: AiConfig,
  system: string,
  user: string,
  signal: AbortSignal,
): Promise<Response> {
  const url = endpoint(cfg);
  if (cfg.provider === "anthropic") {
    return fetch(url, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": cfg.apiKey,
        authorization: `Bearer ${cfg.apiKey}`,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 900,
        temperature: 0.3,
        system,
        messages: [{ role: "user", content: user }],
        stream: true,
      }),
    });
  }
  return fetch(url, {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      stream: true,
      temperature: 0.3,
      max_tokens: 900,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
}

export function extractUpstreamError(status: number, text: string): string {
  try {
    const json = JSON.parse(text) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof json.error === "string") return json.error;
    if (json.error?.message) return json.error.message;
    if (json.message) return json.message;
  } catch {
    /* 非 JSON 错误体 */
  }
  if (status === 401 || status === 403) return "API Key 无效或无权限，请检查 AI 配置";
  if (status === 404) return "接口地址不存在，请检查 Base URL 与模型名称";
  if (status === 429) return "调用频率或额度受限，请稍后再试";
  const snippet = text.trim().slice(0, 160);
  return snippet ? `模型服务返回 ${status}：${snippet}` : `模型服务返回 ${status}`;
}

type ParsedEvent = { text?: string; done?: boolean; error?: string };

function parseEvent(raw: string, provider: AiProvider): ParsedEvent {
  const data = raw
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return {};
  if (data === "[DONE]") return { done: true };

  let json: Record<string, unknown>;
  try {
    json = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return {};
  }

  if (typeof json.error === "object" && json.error) {
    const err = json.error as { message?: string };
    return { error: err.message ?? "模型服务返回错误" };
  }

  if (provider === "anthropic") {
    const type = json.type as string | undefined;
    if (type === "message_stop") return { done: true };
    if (type === "content_block_delta") {
      const delta = json.delta as { type?: string; text?: string } | undefined;
      if (delta?.type === "text_delta" && delta.text) return { text: delta.text };
    }
    return {};
  }

  const choices = json.choices as
    | Array<{ delta?: { content?: string | null } }>
    | undefined;
  const text = choices?.[0]?.delta?.content;
  return typeof text === "string" && text ? { text } : {};
}

function parseWholeJson(body: string, provider: AiProvider): string {
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    if (provider === "anthropic") {
      const content = json.content as Array<{ type?: string; text?: string }> | undefined;
      return (content ?? [])
        .filter((block) => block.type === "text" && block.text)
        .map((block) => block.text)
        .join("");
    }
    const choices = json.choices as
      | Array<{ message?: { content?: string } }>
      | undefined;
    return choices?.[0]?.message?.content ?? "";
  } catch {
    return "";
  }
}

/**
 * 把上游 SSE/JSON 转换成纯文本流。错误在流开始后以尾注形式追加，
 * 避免前端拿到半截内容却毫无提示。
 */
export function textStream(
  upstream: Response,
  provider: AiProvider,
  onDone: () => void,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        onDone();
        try {
          controller.close();
        } catch {
          /* 已关闭 */
        }
      };
      const push = (text: string) => {
        if (text) controller.enqueue(encoder.encode(text));
      };

      try {
        const contentType = upstream.headers.get("content-type") ?? "";
        if (!upstream.body) {
          push("\n\n[生成中断：模型服务没有返回内容]");
          finish();
          return;
        }

        // 有些兼容服务在 stream=true 时仍返回整段 JSON
        if (contentType.includes("application/json")) {
          const body = await upstream.text();
          const text = parseWholeJson(body, provider);
          push(text || "\n\n[生成中断：模型服务没有返回文本]");
          finish();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let total = 0;

        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

          let sep = buffer.indexOf("\n\n");
          while (sep >= 0) {
            const raw = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            const event = parseEvent(raw, provider);
            if (event.error) {
              push(`\n\n[生成中断：${event.error}]`);
              finish();
              return;
            }
            if (event.text) {
              total += event.text.length;
              push(event.text);
            }
            if (event.done || total > 20000) {
              finish();
              return;
            }
            sep = buffer.indexOf("\n\n");
          }
        }
        if (buffer.trim()) {
          const event = parseEvent(buffer, provider);
          if (event.text) push(event.text);
        }
        finish();
      } catch (err) {
        const aborted = (err as Error)?.name === "AbortError";
        push(aborted ? "\n\n[生成已停止]" : `\n\n[生成中断：${(err as Error)?.message ?? "网络异常"}]`);
        finish();
      }
    },
    cancel(reason) {
      onDone();
      upstream.body?.cancel(reason).catch(() => {});
    },
  });
}
