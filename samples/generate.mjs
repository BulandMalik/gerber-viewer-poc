// Generates a small, synthetic 2-layer PCB as a Gerber X2 + Excellon set, for testing.
// Not a real design. Usage: node samples/generate.mjs  (writes samples/demo-board/ and samples/demo-board.zip)
import { mkdirSync, writeFileSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, "demo-board")
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const W = 50
const H = 30
const c = (mm) => Math.round(mm * 1e6).toString() // FSLAX46Y46, millimetres
const xy = (x, y) => `X${c(x)}Y${c(y)}`

function gerber(fn, polarity, body) {
  return [
    "%TF.GenerationSoftware,ChipHub,gerber-viewer-poc-sample,1.0*%",
    `%TF.FileFunction,${fn}*%`,
    `%TF.FilePolarity,${polarity}*%`,
    "%FSLAX46Y46*%",
    "%MOMM*%",
    "%LPD*%",
    ...body,
    "M02*",
    "",
  ].join("\n")
}

// Component pads: an 8-pin DIP-style footprint plus two 2-pin parts and mounting holes.
const dip = []
for (let i = 0; i < 4; i++) {
  dip.push([20 + i * 2.54, 10])
  dip.push([20 + i * 2.54, 17.62])
}
const smallParts = [
  [8, 8], [8, 13],
  [40, 22], [45, 22],
]
const mounts = [[3.5, 3.5], [W - 3.5, 3.5], [3.5, H - 3.5], [W - 3.5, H - 3.5]]
const thtPads = [...dip, ...smallParts]

function copper(side) {
  const body = [
    "%ADD10C,0.300000*%", // track
    "%ADD11C,1.700000*%", // round pad
    "%ADD12R,1.700000X1.700000*%", // square pad (pin 1)
    "%ADD13C,6.000000*%", // mounting pad
    "%ADD14C,1.000000*%", // wide track
  ]
  body.push("D12*", `${xy(...dip[0])}D03*`, "D11*")
  dip.slice(1).forEach((p) => body.push(`${xy(...p)}D03*`))
  smallParts.forEach((p) => body.push(`${xy(...p)}D03*`))
  body.push("D13*")
  mounts.forEach((p) => body.push(`${xy(...p)}D03*`))
  if (side === "top") {
    body.push("D10*",
      `${xy(8, 8)}D02*`, `${xy(14, 8)}D01*`, `${xy(16, 10)}D01*`, `${xy(20, 10)}D01*`,
      `${xy(8, 13)}D02*`, `${xy(14, 13)}D01*`, `${xy(17, 17.62)}D01*`, `${xy(20, 17.62)}D01*`,
      `${xy(27.62, 17.62)}D02*`, `${xy(36, 17.62)}D01*`, `${xy(40, 22)}D01*`,
      "D14*", `${xy(27.62, 10)}D02*`, `${xy(45, 10)}D01*`, `${xy(45, 22)}D01*`)
  } else {
    // Ground pour (region) with clearance handled simply by a smaller rectangle, plus a few tracks.
    body.push("G36*", `${xy(6, 21)}D02*`, "G01*", `${xy(36, 21)}D01*`, `${xy(36, 27)}D01*`,
      `${xy(6, 27)}D01*`, `${xy(6, 21)}D01*`, "G37*")
    body.push("D10*", `${xy(22.54, 10)}D02*`, `${xy(22.54, 5)}D01*`, `${xy(40, 5)}D01*`,
      `${xy(25.08, 17.62)}D02*`, `${xy(25.08, 20)}D01*`)
  }
  return gerber(`Copper,L${side === "top" ? 1 : 2},${side === "top" ? "Top" : "Bot"}`, "Positive", body)
}

function mask(side) {
  const body = ["%ADD20C,1.900000*%", "%ADD21R,1.900000X1.900000*%", "%ADD22C,6.200000*%"]
  body.push("D21*", `${xy(...dip[0])}D03*`, "D20*")
  ;[...dip.slice(1), ...smallParts].forEach((p) => body.push(`${xy(...p)}D03*`))
  body.push("D22*")
  mounts.forEach((p) => body.push(`${xy(...p)}D03*`))
  return gerber(`Soldermask,${side === "top" ? "Top" : "Bot"}`, "Negative", body)
}

function silk(side) {
  const body = ["%ADD30C,0.150000*%", "D30*"]
  const rect = (x1, y1, x2, y2) =>
    body.push(`${xy(x1, y1)}D02*`, `${xy(x2, y1)}D01*`, `${xy(x2, y2)}D01*`, `${xy(x1, y2)}D01*`, `${xy(x1, y1)}D01*`)
  if (side === "top") {
    rect(18.5, 8.5, 29.2, 19.1) // DIP outline
    rect(6.5, 6.5, 9.5, 14.5) // 2-pin part
    rect(38.5, 20.5, 46.5, 23.5)
    // A simple "U1" drawn with strokes
    body.push(`${xy(19, 23.5)}D02*`, `${xy(19, 21)}D01*`, `${xy(20.5, 21)}D01*`, `${xy(20.5, 23.5)}D01*`,
      `${xy(22, 21)}D02*`, `${xy(22, 23.5)}D01*`)
  } else {
    rect(2, 2, W - 2, H - 2)
  }
  return gerber(`Legend,${side === "top" ? "Top" : "Bot"}`, "Positive", body)
}

const outline = gerber("Profile,NP", "Positive", [
  "%ADD40C,0.100000*%", "D40*",
  `${xy(0, 0)}D02*`, `${xy(W, 0)}D01*`, `${xy(W, H)}D01*`, `${xy(0, H)}D01*`, `${xy(0, 0)}D01*`,
])

const drill = [
  "M48",
  "; DRILL file for synthetic demo board",
  "METRIC,TZ",
  "T1C0.800",
  "T2C3.200",
  "%",
  "G90",
  "G05",
  "T1",
  ...thtPads.map(([x, y]) => `X${x.toFixed(3)}Y${y.toFixed(3)}`),
  "T2",
  ...mounts.map(([x, y]) => `X${x.toFixed(3)}Y${y.toFixed(3)}`),
  "M30",
  "",
].join("\n")

const files = {
  "demo-F_Cu.gtl": copper("top"),
  "demo-B_Cu.gbl": copper("bottom"),
  "demo-F_Mask.gts": mask("top"),
  "demo-B_Mask.gbs": mask("bottom"),
  "demo-F_SilkS.gto": silk("top"),
  "demo-B_SilkS.gbo": silk("bottom"),
  "demo-Edge_Cuts.gm1": outline,
  "demo.drl": drill,
}
for (const [name, text] of Object.entries(files)) writeFileSync(join(outDir, name), text)

const zipPath = join(here, "demo-board.zip")
rmSync(zipPath, { force: true })
execFileSync("zip", ["-q", "-j", zipPath, ...Object.keys(files).map((f) => join(outDir, f))])
console.log(`Wrote ${Object.keys(files).length} files to ${outDir} and ${zipPath}`)
