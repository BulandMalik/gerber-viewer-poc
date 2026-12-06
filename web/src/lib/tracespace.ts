// Thin wrapper over tracespace v4 (MIT): gerber-to-svg draws one layer, pcb-stackup stacks a board,
// whats-that-gerber names layers from file names. The bundles are loaded from /vendor (see scripts/copy-vendor.mjs).

export type LayerType =
  | "copper" | "soldermask" | "silkscreen" | "solderpaste" | "drill" | "outline" | "drawing"
export type LayerSide = "top" | "bottom" | "inner" | "all"
export type LayerId = { type: LayerType | null; side: LayerSide | null }

type GerberToSvg = (
  input: string,
  options: { id: string; attributes?: Record<string, string> },
  done: (err: Error | null, svg: string) => void,
) => unknown
type PcbStackup = (
  layers: { filename: string; gerber: string; type: LayerType; side: LayerSide }[],
  options?: Record<string, unknown>,
) => Promise<{ top: { svg: string }; bottom: { svg: string } }>
type WhatsThatGerber = (names: string[]) => Record<string, LayerId>

declare global {
  interface Window {
    gerberToSvg?: GerberToSvg
    pcbStackup?: PcbStackup
    whatsThatGerber?: WhatsThatGerber
  }
}

const scripts = ["/vendor/whats-that-gerber.min.js", "/vendor/gerber-to-svg.min.js", "/vendor/pcb-stackup.min.js"]
let loading: Promise<void> | null = null

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script")
    el.src = src
    el.async = true
    el.onload = () => resolve()
    el.onerror = () => reject(new Error(`Failed to load ${src}`))
    document.head.appendChild(el)
  })
}

export function loadTracespace(): Promise<void> {
  if (!loading) {
    loading = Promise.all(scripts.map(loadScript)).then(() => {
      if (!window.gerberToSvg || !window.pcbStackup || !window.whatsThatGerber) {
        throw new Error("Gerber libraries did not initialise")
      }
    })
    loading.catch(() => {
      loading = null // allow a retry
    })
  }
  return loading
}

export function identifyLayers(names: string[]): Record<string, LayerId> {
  return window.whatsThatGerber!(names)
}

export function renderLayer(text: string, id: string, color: string): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      window.gerberToSvg!(text, { id, attributes: { color } }, (err, svg) => (err ? reject(err) : resolve(svg)))
    } catch (err) {
      reject(err)
    }
  })
}

export async function renderBoard(
  layers: { filename: string; gerber: string; type: LayerType; side: LayerSide }[],
): Promise<{ top: string; bottom: string }> {
  const stackup = await window.pcbStackup!(layers)
  return { top: stackup.top.svg, bottom: stackup.bottom.svg }
}

export const LAYER_LABEL: Record<LayerType, string> = {
  copper: "Copper",
  soldermask: "Solder mask",
  silkscreen: "Silkscreen",
  solderpaste: "Solder paste",
  drill: "Drill",
  outline: "Board outline",
  drawing: "Drawing",
}

export const LAYER_COLOR: Record<LayerType, string> = {
  copper: "#d4a017",
  soldermask: "#2e8b57",
  silkscreen: "#f5f5f5",
  solderpaste: "#a0a0a0",
  drill: "#60a5fa",
  outline: "#f87171",
  drawing: "#c084fc",
}

const ORDER: LayerType[] = ["outline", "copper", "soldermask", "silkscreen", "solderpaste", "drill", "drawing"]
const SIDE_ORDER: LayerSide[] = ["top", "inner", "bottom", "all"]

export function layerSortKey(id: LayerId): number {
  const t = id.type ? ORDER.indexOf(id.type) : ORDER.length
  const s = id.side ? SIDE_ORDER.indexOf(id.side) : SIDE_ORDER.length
  return t * 10 + s
}
