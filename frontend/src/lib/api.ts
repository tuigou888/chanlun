/**
 * 后端 API 客户端（前后端分离架构）
 *
 * 本前端是纯 UI 层，所有数据均来自独立后端服务 chanlun-server
 * （Python Django + SQLite + 缠论引擎，独立进程，默认端口 3001）。
 *
 * 两种接入形态：
 *  1. 沙箱/网关模式（默认）：相对路径 + XTransformPort 查询参数，
 *     由 Caddy 网关把请求转发到 localhost:3001，同源免 CORS。
 *  2. 直连模式：设置环境变量 NEXT_PUBLIC_API_BASE（如 http://127.0.0.1:3001），
 *     前端直接跨域访问后端 REST 接口（后端已启用 CORS）。
 *     可用 NEXT_PUBLIC_API_PORT 覆盖默认后端端口标记（3001）。
 */
const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? ''
const API_PORT = process.env.NEXT_PUBLIC_API_PORT ?? '3001'

type Query = Record<string, string | number | undefined | null>

/** 构造后端接口 URL */
export function apiUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams()
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
    }
  }
  if (!API_BASE) qs.set('XTransformPort', API_PORT) // 网关模式：以查询参数指定后端端口
  return `${API_BASE}${path}${qs.size ? (path.includes('?') ? '&' : '?') + qs.toString() : ''}`
}

/** GET 请求，返回 JSON */
export async function apiGet<T>(path: string, query?: Query): Promise<T> {
  const res = await fetch(apiUrl(path, query), { cache: 'no-store' })
  return (await res.json()) as T
}

/** 自定义方法（POST/DELETE 等）请求，返回 JSON */
export async function apiSend<T = unknown>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), { cache: 'no-store', ...init })
  return (await res.json()) as T
}
