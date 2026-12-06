// The backend URL is read at runtime from /runtime-config (src/app/runtime-config/route.ts), so changing
// ports only needs a restart, not a rebuild. Call loadConfig() once before using the functions below.
let apiUrl: string | null = null

export async function loadConfig(): Promise<string> {
  if (apiUrl) return apiUrl
  const res = await fetch("/runtime-config", { cache: "no-store" })
  if (!res.ok) throw new Error(`Could not load app settings (${res.status})`)
  const body = (await res.json()) as { apiUrl?: string }
  const url = body.apiUrl ? new URL(body.apiUrl) : null
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error("PUBLIC_API_URL is missing or not an http(s) URL")
  }
  apiUrl = url.origin + url.pathname.replace(/\/$/, "")
  return apiUrl
}

function API_URL(): string {
  if (!apiUrl) throw new Error("loadConfig() has not been called")
  return apiUrl
}

// Keep in step with DefaultLimits in backend/store.go; the backend enforces them, these give early feedback.
export const LIMITS = {
  maxRequestBytes: 50 * 1024 * 1024,
  maxFiles: 100,
  // Above this total, the browser preview is skipped (rendering would freeze the tab); download still works.
  maxPreviewBytes: 30 * 1024 * 1024,
}

export const ACCEPT = [
  ".zip",
  ".gbr", ".ger", ".pho", ".art", ".gbx",
  ".gtl", ".gbl", ".gts", ".gbs", ".gto", ".gbo", ".gtp", ".gbp", ".gko", ".gml", ".gm",
  ".gm1", ".gm2", ".g1", ".g2", ".g3", ".g4", ".gp1", ".gp2",
  ".cmp", ".sol", ".stc", ".sts", ".plc", ".pls", ".crc", ".crs", ".dim",
  ".drl", ".xln", ".exc", ".drd", ".nc", ".txt", ".tap",
].join(",")

export type FileMeta = { name: string; size: number; kind: "gerber" | "drill" }
export type UploadMeta = { id: string; createdAt: string; files: FileMeta[] }
export type Skipped = { name: string; reason: string }

export class ApiError extends Error {
  constructor(message: string, public skipped: Skipped[] = []) {
    super(message)
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { message?: string }; skipped?: Skipped[] }
    return new ApiError(body.error?.message ?? `Request failed (${res.status})`, body.skipped ?? [])
  } catch {
    return new ApiError(`Request failed (${res.status})`)
  }
}

export async function uploadFiles(files: File[]): Promise<{ upload: UploadMeta; skipped: Skipped[] }> {
  const form = new FormData()
  for (const f of files) form.append("files", f, f.name)
  let res: Response
  try {
    res = await fetch(`${API_URL()}/api/uploads`, { method: "POST", body: form })
  } catch {
    throw new ApiError(`Could not reach the backend at ${API_URL()}. Is it running?`)
  }
  if (!res.ok) throw await errorFrom(res)
  return res.json()
}

export async function getUpload(id: string): Promise<UploadMeta> {
  const res = await fetch(`${API_URL()}/api/uploads/${encodeURIComponent(id)}`)
  if (!res.ok) throw await errorFrom(res)
  return res.json()
}

export function fileUrl(id: string, name: string, download = false): string {
  const base = `${API_URL()}/api/uploads/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`
  return download ? `${base}?download=1` : base
}

export function zipUrl(id: string): string {
  return `${API_URL()}/api/uploads/${encodeURIComponent(id)}/download.zip`
}

export async function getFileText(id: string, name: string): Promise<string> {
  const res = await fetch(fileUrl(id, name))
  if (!res.ok) throw await errorFrom(res)
  return res.text()
}
