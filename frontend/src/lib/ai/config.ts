import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";

export type AiProvider = "anthropic" | "openai";

export interface AiConfig {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  source: "env" | "file";
}

export interface AiConfigPublic {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  source: "env" | "file" | null;
  path: string;
}

export const PROVIDER_DEFAULT_BASE: Record<AiProvider, string> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
};

function configPath() {
  return (
    process.env.AI_CONFIG_PATH ??
    path.join(os.homedir(), ".config", "chanlun-app", "ai.json")
  );
}

function fromEnv(): AiConfig | null {
  const key = process.env.AI_API_KEY;
  const model = process.env.AI_MODEL;
  if (!key || !model) return null;
  const baseUrl = process.env.AI_BASE_URL ?? "";
  const provider: AiProvider =
    process.env.AI_PROVIDER === "anthropic"
      ? "anthropic"
      : process.env.AI_PROVIDER === "openai"
        ? "openai"
        : baseUrl.includes("anthropic")
          ? "anthropic"
          : "openai";
  return {
    provider,
    baseUrl: baseUrl || PROVIDER_DEFAULT_BASE[provider],
    model,
    apiKey: key,
    source: "env",
  };
}

function normalizeUrl(raw: string): string | null {
  const value = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname) return null;
    return value;
  } catch {
    return null;
  }
}

function normalizeProvider(value: unknown): AiProvider | null {
  return value === "anthropic" || value === "openai" ? value : null;
}

export async function readStoredConfig(): Promise<AiConfig | null> {
  try {
    const raw = await fs.readFile(configPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<AiConfig>;
    const provider = normalizeProvider(parsed.provider);
    const baseUrl = normalizeUrl(String(parsed.baseUrl ?? ""));
    const model = String(parsed.model ?? "").trim();
    const apiKey = String(parsed.apiKey ?? "").trim();
    if (!provider || !baseUrl || !model || !apiKey) return null;
    return { provider, baseUrl, model, apiKey, source: "file" };
  } catch {
    return null;
  }
}

/** 运行时配置：环境变量优先，其次页面保存的本地配置。 */
export async function loadAiConfig(): Promise<AiConfig | null> {
  return fromEnv() ?? (await readStoredConfig());
}

export async function getPublicConfig(): Promise<AiConfigPublic> {
  const env = fromEnv();
  if (env) {
    return {
      provider: env.provider,
      baseUrl: env.baseUrl,
      model: env.model,
      hasKey: true,
      source: "env",
      path: configPath(),
    };
  }
  const stored = await readStoredConfig();
  if (!stored) {
    return {
      provider: "anthropic",
      baseUrl: "",
      model: "",
      hasKey: false,
      source: null,
      path: configPath(),
    };
  }
  return {
    provider: stored.provider,
    baseUrl: stored.baseUrl,
    model: stored.model,
    hasKey: true,
    source: "file",
    path: configPath(),
  };
}

export async function saveStoredConfig(
  input: Record<string, unknown>,
): Promise<AiConfigPublic> {
  const provider = normalizeProvider(input.provider);
  if (!provider) throw new Error("请选择服务商（Anthropic 或 OpenAI 兼容）");

  const baseUrl = normalizeUrl(String(input.baseUrl ?? "")) ?? PROVIDER_DEFAULT_BASE[provider];
  const model = String(input.model ?? "").trim();
  if (!model) throw new Error("请填写模型名称");
  if (model.length > 120) throw new Error("模型名称过长");

  const existing = await readStoredConfig();
  const typedKey = String(input.apiKey ?? "").trim();
  const apiKey = typedKey || existing?.apiKey || "";
  if (!apiKey) throw new Error("请填写 API Key");
  if (apiKey.length > 600) throw new Error("API Key 过长");

  const file = configPath();
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(
    tmp,
    JSON.stringify({ provider, baseUrl, model, apiKey }, null, 2),
    { encoding: "utf8", mode: 0o600 },
  );
  await fs.rename(tmp, file);
  await fs.chmod(file, 0o600);

  return getPublicConfig();
}

export async function clearStoredConfig(): Promise<void> {
  try {
    await fs.unlink(configPath());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}
