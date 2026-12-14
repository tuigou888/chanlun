import { NextRequest } from "next/server";

import {
  clearStoredConfig,
  getPublicConfig,
  saveStoredConfig,
} from "@/lib/ai/config";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await getPublicConfig());
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return Response.json({ error: "请求格式不正确" }, { status: 400 });
  }
  try {
    return Response.json(await saveStoredConfig(body));
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE() {
  try {
    await clearStoredConfig();
    return Response.json(await getPublicConfig());
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 500 });
  }
}
