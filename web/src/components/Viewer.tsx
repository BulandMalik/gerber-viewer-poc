"use client"

import { useEffect, useMemo, useState } from "react"
import { FileMeta, LIMITS, Skipped, UploadMeta, fileUrl, getFileText, zipUrl } from "@/lib/api"
import {
  LAYER_COLOR,
  LAYER_LABEL,
  LayerId,
  identifyLayers,
  layerSortKey,
  loadTracespace,
  renderBoard,
  renderLayer,
} from "@/lib/tracespace"
import { SvgView } from "./SvgView"
import { SkippedList } from "./Uploader"

type Selection = { mode: "board"; side: "top" | "bottom" } | { mode: "layer"; name: string }

function sizeLabel(bytes: number) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function layerLabel(id: LayerId | undefined): string {
  if (!id?.type) return "Unknown layer"
  const side = id.side && id.side !== "all" ? `${id.side[0].toUpperCase()}${id.side.slice(1)} ` : ""
  return `${side}${LAYER_LABEL[id.type].toLowerCase()}`.replace(/^./, (c) => c.toUpperCase())
}

export function Viewer({ upload, skipped }: { upload: UploadMeta; skipped: Skipped[] }) {
  const totalBytes = useMemo(() => upload.files.reduce((n, f) => n + f.size, 0), [upload])
  const previewAllowed = totalBytes <= LIMITS.maxPreviewBytes

  const [ids, setIds] = useState<Record<string, LayerId>>({})
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [board, setBoard] = useState<{ top: string; bottom: string } | null>(null)
  const [boardError, setBoardError] = useState<string | null>(null)
  const [layerSvgs, setLayerSvgs] = useState<Record<string, string>>({})
  const [layerErrors, setLayerErrors] = useState<Record<string, string>>({})
  const [selection, setSelection] = useState<Selection | null>(null)
  const [status, setStatus] = useState<string>("Loading viewer…")
  const [fatal, setFatal] = useState<string | null>(null)

  const files = useMemo(
    () => [...upload.files].sort((a, b) => layerSortKey(ids[a.name] ?? { type: null, side: null }) - layerSortKey(ids[b.name] ?? { type: null, side: null })),
    [upload, ids],
  )

  // Load the libraries and file contents, then try the stacked board render.
  useEffect(() => {
    if (!previewAllowed) return
    let cancelled = false
    ;(async () => {
      try {
        await loadTracespace()
        const found = identifyLayers(upload.files.map((f) => f.name))
        if (cancelled) return
        setIds(found)
        setStatus("Fetching files…")
        const entries = await Promise.all(upload.files.map(async (f) => [f.name, await getFileText(upload.id, f.name)] as const))
        if (cancelled) return
        const t = Object.fromEntries(entries)
        setTexts(t)

        const stackLayers = upload.files
          .filter((f) => found[f.name]?.type && found[f.name]?.side)
          .map((f) => ({ filename: f.name, gerber: t[f.name], type: found[f.name].type!, side: found[f.name].side! }))
        if (stackLayers.length === 0) {
          setBoardError("No layers could be identified from the file names, so the stacked board view is not available.")
          setSelection({ mode: "layer", name: upload.files[0].name })
          return
        }
        setStatus("Rendering board…")
        try {
          const b = await renderBoard(stackLayers)
          if (cancelled) return
          setBoard(b)
          setSelection({ mode: "board", side: "top" })
        } catch (err) {
          setBoardError(`Could not render the stacked board: ${(err as Error).message}`)
          setSelection({ mode: "layer", name: stackLayers[0].filename })
        }
      } catch (err) {
        if (!cancelled) setFatal((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [upload, previewAllowed])

  // Render a single layer the first time it is selected.
  useEffect(() => {
    if (selection?.mode !== "layer") return
    const name = selection.name
    if (layerSvgs[name] || layerErrors[name] || texts[name] === undefined) return
    const type = ids[name]?.type
    const index = upload.files.findIndex((f) => f.name === name)
    renderLayer(texts[name], `layer-${index}`, type ? LAYER_COLOR[type] : "#e5e5e5")
      .then((svg) => setLayerSvgs((s) => ({ ...s, [name]: svg })))
      .catch((err: Error) => setLayerErrors((e) => ({ ...e, [name]: err.message || "render failed" })))
  }, [selection, texts, ids, layerSvgs, layerErrors, upload])

  let main: React.ReactNode
  if (!previewAllowed) {
    main = <Notice>Preview is turned off for uploads over {sizeLabel(LIMITS.maxPreviewBytes)} ({sizeLabel(totalBytes)} here). Use Download.</Notice>
  } else if (fatal) {
    main = <Notice>Viewer failed to load: {fatal}</Notice>
  } else if (!selection) {
    main = <Notice>{status}</Notice>
  } else if (selection.mode === "board") {
    main = board ? <SvgView svg={board[selection.side]} label={`Board ${selection.side}`} /> : <Notice>{status}</Notice>
  } else {
    const svg = layerSvgs[selection.name]
    const err = layerErrors[selection.name]
    main = err ? (
      <Notice>
        Could not render <span className="font-mono">{selection.name}</span>: {err}.{" "}
        <a className="underline" href={fileUrl(upload.id, selection.name, true)}>Download it</a> instead.
      </Notice>
    ) : svg ? (
      <SvgView svg={svg} label={selection.name} />
    ) : (
      <Notice>Rendering {selection.name}…</Notice>
    )
  }

  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[520px] overflow-hidden rounded-xl border border-neutral-200">
      <aside className="flex w-80 shrink-0 flex-col border-r border-neutral-200 bg-neutral-50">
        <div className="border-b border-neutral-200 p-4">
          <p className="text-sm font-medium">{upload.files.length} files · {sizeLabel(totalBytes)}</p>
          <a href={zipUrl(upload.id)} className="mt-2 inline-block rounded bg-neutral-900 px-3 py-1.5 text-sm text-white hover:bg-neutral-700">
            Download all (.zip)
          </a>
        </div>

        <div className="border-b border-neutral-200 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Board</p>
          {board ? (
            <div className="flex gap-2">
              {(["top", "bottom"] as const).map((side) => (
                <button
                  key={side}
                  onClick={() => setSelection({ mode: "board", side })}
                  className={`flex-1 rounded px-3 py-1.5 text-sm capitalize ${
                    selection?.mode === "board" && selection.side === side ? "bg-emerald-600 text-white" : "bg-white ring-1 ring-neutral-300 hover:bg-neutral-100"
                  }`}
                >
                  {side}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-neutral-500">{boardError ?? (previewAllowed ? "Rendering…" : "Not available")}</p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          <p className="px-2 pb-2 pt-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Layers</p>
          {files.map((f) => (
            <LayerRow
              key={f.name}
              file={f}
              id={ids[f.name]}
              active={selection?.mode === "layer" && selection.name === f.name}
              disabled={!previewAllowed || texts[f.name] === undefined}
              onSelect={() => setSelection({ mode: "layer", name: f.name })}
              downloadHref={fileUrl(upload.id, f.name, true)}
            />
          ))}
          {skipped.length > 0 && (
            <div className="mx-2 mt-4 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-medium">Skipped {skipped.length} file(s)</p>
              <SkippedList skipped={skipped} />
            </div>
          )}
        </div>
      </aside>
      <main className="min-w-0 flex-1">{main}</main>
    </div>
  )
}

function LayerRow(props: {
  file: FileMeta
  id: LayerId | undefined
  active: boolean
  disabled: boolean
  onSelect: () => void
  downloadHref: string
}) {
  const color = props.id?.type ? LAYER_COLOR[props.id.type] : "#d4d4d4"
  return (
    <div className={`group flex items-center gap-2 rounded px-2 py-1.5 ${props.active ? "bg-emerald-100" : "hover:bg-neutral-100"}`}>
      <button onClick={props.onSelect} disabled={props.disabled} className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default">
        <span className="h-3 w-3 shrink-0 rounded-sm ring-1 ring-black/10" style={{ background: color }} />
        <span className="min-w-0">
          <span className="block truncate text-sm" title={props.file.name}>{props.file.name}</span>
          <span className="block text-xs text-neutral-500">
            {layerLabel(props.id)} · {props.file.kind} · {sizeLabel(props.file.size)}
          </span>
        </span>
      </button>
      <a href={props.downloadHref} className="shrink-0 text-xs text-neutral-500 underline opacity-0 group-hover:opacity-100" title="Download">
        Download
      </a>
    </div>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center bg-neutral-900 p-8 text-center text-sm text-neutral-300">{children}</div>
}
