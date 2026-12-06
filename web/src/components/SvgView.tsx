"use client"

import { useEffect, useRef, useState } from "react"

// Shows a rendered SVG through <img> (a blob URL), so nothing inside the SVG can ever run as script.
// Scroll to zoom around the cursor, drag to pan, double-click to reset.
export function SvgView({ svg, label }: { svg: string; label: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const u = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }))
    setUrl(u)
    setView({ scale: 1, x: 0, y: 0 })
    return () => URL.revokeObjectURL(u)
  }, [svg])

  // Wheel listener must be non-passive to stop the page scrolling while zooming.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const cx = e.clientX - rect.left - rect.width / 2
      const cy = e.clientY - rect.top - rect.height / 2
      setView((v) => {
        const scale = Math.min(40, Math.max(0.2, v.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))
        const k = scale / v.scale
        return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
      })
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  const zoom = (f: number) => setView((v) => ({ ...v, scale: Math.min(40, Math.max(0.2, v.scale * f)) }))

  return (
    <div className="relative h-full w-full">
      <div
        ref={box}
        className="flex h-full w-full cursor-grab items-center justify-center overflow-hidden bg-neutral-900 active:cursor-grabbing"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d) setView((v) => ({ ...v, x: e.clientX - d.x, y: e.clientY - d.y }))
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => setView({ scale: 1, x: 0, y: 0 })}
      >
        {url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={label}
            draggable={false}
            className="max-h-[90%] max-w-[90%] select-none"
            style={{
              width: "90%",
              height: "90%",
              objectFit: "contain",
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
          />
        )}
      </div>
      <div className="absolute right-3 top-3 flex gap-1">
        {[
          ["+", () => zoom(1.25)],
          ["−", () => zoom(0.8)],
          ["Fit", () => setView({ scale: 1, x: 0, y: 0 })],
        ].map(([text, fn]) => (
          <button
            key={text as string}
            onClick={fn as () => void}
            className="rounded bg-neutral-800/90 px-2.5 py-1 text-sm text-neutral-100 hover:bg-neutral-700"
          >
            {text as string}
          </button>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 text-xs text-neutral-400">
        Scroll to zoom · drag to pan · double-click to reset
      </div>
    </div>
  )
}
