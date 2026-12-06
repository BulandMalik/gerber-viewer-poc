"use client"

import { useRef, useState } from "react"
import { ACCEPT, ApiError, LIMITS, Skipped, UploadMeta, uploadFiles } from "@/lib/api"

function formatMB(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function Uploader({ onUploaded }: { onUploaded: (upload: UploadMeta, skipped: Skipped[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [error, setError] = useState<{ message: string; skipped: Skipped[] } | null>(null)

  async function send(list: FileList | File[]) {
    const files = Array.from(list)
    if (files.length === 0) return
    setError(null)
    const total = files.reduce((n, f) => n + f.size, 0)
    if (files.length > LIMITS.maxFiles) {
      setError({ message: `Too many files: ${files.length} (max ${LIMITS.maxFiles}).`, skipped: [] })
      return
    }
    if (total > LIMITS.maxRequestBytes) {
      setError({ message: `Upload is ${formatMB(total)}; the limit is ${formatMB(LIMITS.maxRequestBytes)}.`, skipped: [] })
      return
    }
    setBusy(true)
    try {
      const res = await uploadFiles(files)
      onUploaded(res.upload, res.skipped)
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError("Upload failed")
      setError({ message: e.message, skipped: e.skipped })
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ""
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          send(e.dataTransfer.files)
        }}
        onClick={() => !busy && input.current?.click()}
        className={`flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed p-12 text-center transition ${
          over ? "border-emerald-500 bg-emerald-50" : "border-neutral-300 hover:border-neutral-400"
        } ${busy ? "opacity-60" : ""}`}
      >
        <p className="text-lg font-medium">{busy ? "Uploading…" : "Drop Gerber files or a .zip here"}</p>
        <p className="text-sm text-neutral-500">
          or click to choose. You can select several layer files at once (Ctrl/⌘-click).
        </p>
        <p className="text-xs text-neutral-400">
          Up to {LIMITS.maxFiles} files, {formatMB(LIMITS.maxRequestBytes)} per upload. For a PCB quote, include every layer
          and the drill file.
        </p>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => e.target.files && send(e.target.files)}
        />
      </div>
      {error && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-medium">{error.message}</p>
          {error.skipped.length > 0 && <SkippedList skipped={error.skipped} />}
        </div>
      )}
    </div>
  )
}

export function SkippedList({ skipped }: { skipped: Skipped[] }) {
  return (
    <ul className="mt-2 list-disc space-y-0.5 pl-5">
      {skipped.map((s, i) => (
        <li key={i}>
          <span className="font-mono">{s.name}</span>: {s.reason}
        </li>
      ))}
    </ul>
  )
}
