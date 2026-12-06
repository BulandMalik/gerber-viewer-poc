"use client"

import { useEffect, useState } from "react"
import { Skipped, UploadMeta, getUpload, loadConfig } from "@/lib/api"
import { Uploader } from "@/components/Uploader"
import { Viewer } from "@/components/Viewer"

export default function Home() {
  const [upload, setUpload] = useState<UploadMeta | null>(null)
  const [skipped, setSkipped] = useState<Skipped[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [configError, setConfigError] = useState<string | null>(null)

  // Load the backend URL first; then ?id=<upload id> reopens an earlier upload
  // (prototype only: anyone with the id can view it).
  useEffect(() => {
    loadConfig()
      .then(() => {
        setReady(true)
        const id = new URLSearchParams(window.location.search).get("id")
        if (!id) return
        return getUpload(id)
          .then(setUpload)
          .catch((err: Error) => setLoadError(err.message))
      })
      .catch((err: Error) => setConfigError(err.message))
  }, [])

  function show(u: UploadMeta, s: Skipped[]) {
    setUpload(u)
    setSkipped(s)
    setLoadError(null)
    window.history.replaceState(null, "", `?id=${u.id}`)
  }

  function reset() {
    setUpload(null)
    setSkipped([])
    window.history.replaceState(null, "", window.location.pathname)
  }

  return (
    <div className="min-h-screen bg-white px-6 py-5 text-neutral-900">
      <header className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Gerber viewer prototype</h1>
          <p className="text-sm text-neutral-500">Upload a Gerber .zip or individual layer files, then view the board or each layer.</p>
        </div>
        {upload && (
          <button onClick={reset} className="rounded px-3 py-1.5 text-sm ring-1 ring-neutral-300 hover:bg-neutral-100">
            New upload
          </button>
        )}
      </header>
      {loadError && <p className="mb-4 text-sm text-red-700">Could not open that upload: {loadError}</p>}
      {configError ? (
        <p className="text-sm text-red-700">App settings could not be loaded: {configError}</p>
      ) : !ready ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : upload ? (
        <Viewer key={upload.id} upload={upload} skipped={skipped} />
      ) : (
        <Uploader onUploaded={show} />
      )}
    </div>
  )
}
