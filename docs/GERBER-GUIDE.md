# Gerber guide: libraries used and what each file is for

What this guide covers:
- the libraries the prototype uses, and why;
- what each file in a Gerber set is for;
- what the viewer does with each file.

For how to run the prototype, see [../README.md](../README.md).

## Video: the layers one by one

[▶ PCB Gerber Layers (30 s, MP4)](media/pcb-gerber-layers.mp4)

The video builds up a board one layer at a time. It starts with the outline (`.GKO` / `.GM1`) and shows the solder mask
drawn as openings, so the pads stay bare. Watch it before reading the tables below.

> The video is stored in the repo at `docs/media/pcb-gerber-layers.mp4` (about 18 MB). It was copied from
> `~/Downloads/PCB Gerber Layers.mp4`. If this folder goes into git, consider Git LFS or a shared drive link
> instead, so the repo stays small.

---

## 1. Libraries

### Frontend runtime (`web/package.json` → `dependencies`)

| Library | Version | Licence | What we use it for |
|---|---|---|---|
| [next](https://nextjs.org) | 15.5.29 | MIT | App framework (app router). It also serves `/runtime-config`, which tells the browser the backend URL when the page loads, and builds a standalone server for Docker. |
| [react](https://react.dev) / react-dom | 19.1.0 | MIT | UI components (`Uploader`, `Viewer`, `SvgView`). |
| [gerber-to-svg](https://github.com/tracespace/tracespace/tree/v4/packages/gerber-to-svg) | 4.2.8 | MIT | Turns **one** Gerber or Excellon file into an SVG. Used for the single-layer view. |
| [pcb-stackup](https://github.com/tracespace/tracespace/tree/v4/packages/pcb-stackup) | 4.2.8 | MIT | Stacks the identified layers into a realistic **top and bottom board picture**. |
| [whats-that-gerber](https://github.com/tracespace/tracespace/tree/v4/packages/whats-that-gerber) | 4.2.7 | MIT | Guesses each file's **layer type and side** from its file name. It knows KiCad, Altium/Protel, Eagle, OrCAD, Allegro and DipTrace naming. |

All three Gerber libraries come from the **tracespace v4** project.
- They need Node stream polyfills, which Next.js doesn't provide. So `web/scripts/copy-vendor.mjs` copies their
  prebuilt browser bundles (`dist/*.min.js` and the licence files) into `web/public/vendor/`.
- The app loads those bundles with `<script>` tags (`web/src/lib/tracespace.ts`). Each bundle already includes
  its own dependencies.
- **Risk:** v4 was last published in June 2022. Its successor, `@tracespace/core`, has been in alpha
  (5.0.0-alpha.0) since January 2023. Test with real customer CAD exports before relying on it.

### Frontend dev and build tools (`devDependencies`)

| Library | Licence | Purpose |
|---|---|---|
| typescript 5.x | Apache-2.0 | Type checking |
| tailwindcss 4.x + @tailwindcss/postcss | MIT | Styling |
| eslint 9.x + eslint-config-next, @eslint/eslintrc | MIT | Linting (`public/vendor/` is excluded) |
| @types/node, @types/react, @types/react-dom | MIT | Type definitions |

### Backend (`backend/go.mod`)

**No third-party Go modules.** The backend uses only the Go standard library (Go 1.24):

| Package | Used for |
|---|---|
| `net/http` | HTTP server and routes (Go 1.22+ patterns such as `GET /api/uploads/{id}`), plus the `healthcheck` subcommand |
| `mime` (with `net/http` multipart reading) | Reading the multipart upload |
| `archive/zip` | Opening uploaded zips and building "Download all" zips |
| `encoding/json` | API responses and `meta.json` |
| `crypto/rand`, `encoding/hex` | Random 32-character upload IDs |
| `log/slog` | Structured logs |
| `path/filepath`, `regexp`, `strings`, `unicode`, `bytes` | File-name checks and content sniffing (`files.go`) |
| `os`, `os/signal`, `syscall`, `context`, `time`, `io`, `errors`, `fmt`, `net` | Files, graceful shutdown, timeouts |

### Docker base images

| Image | Used by |
|---|---|
| `golang:1.24-alpine` | Backend build stage |
| `gcr.io/distroless/static-debian12:nonroot` | Backend runtime (no shell, non-root user) |
| `node:22-alpine` | Web deps, build and runtime stages |

---

## 2. What is in a Gerber set

A board is made in layers. **Each Gerber file is a drawing of one layer**, made of lines, pads and filled areas,
in RS-274X or Gerber X2 format. Drill holes come in a separate **Excellon** file, which is a CNC drill program
rather than Gerber. A full set for one board is usually 8–20 files, sent together as a zip.

Read the table below from the outside of the board inward: the top side, then the inside, then the bottom side.

| Layer | What it is for | Typical extensions: Altium/Protel (also used by KiCad, EasyEDA) | Eagle | KiCad file name contains | In the stacked board? |
|---|---|---|---|---|---|
| **Board outline / profile** | The shape of the board: where the manufacturer cuts it out, plus slots and cut-outs. | `.gko`, `.gm1`, `.gml` | `.dim` | `Edge_Cuts` | Yes (cuts the board shape) |
| **Top silkscreen (legend)** | White printed text and symbols: part names (`U1`, `R5`), outlines, pin-1 marks, logos. Helps people assemble and debug the board. | `.gto` | `.plc` | `F_Silkscreen` / `F_SilkS` | Yes |
| **Top solder paste** | Where solder paste goes for surface-mount parts. Used to make the **stencil**, not the board itself. | `.gtp` | `.crc` | `F_Paste` | Yes |
| **Top solder mask** | The coloured coating (usually green) that protects the copper. **Drawn as openings:** what you see in the file is where the mask is *removed*, so pads stay bare for soldering. | `.gts` | `.stc` | `F_Mask` | Yes |
| **Top copper** | The electrical wiring on the top side: tracks, pads, copper pours. | `.gtl` | `.cmp` | `F_Cu` | Yes |
| **Inner copper** (only on 4+ layer boards) | Wiring or full power/ground planes buried inside the board. | `.g1`, `.g2`, … / `.gp1`, `.gp2` (planes) | — | `In1_Cu`, `In2_Cu`, … | Not drawn in the top/bottom pictures; viewable on its own |
| **Bottom copper** | Wiring on the bottom side. | `.gbl` | `.sol` | `B_Cu` | Yes |
| **Bottom solder mask** | Mask openings on the bottom. | `.gbs` | `.sts` | `B_Mask` | Yes |
| **Bottom solder paste** | Stencil for bottom-side surface-mount parts. | `.gbp` | `.crs` | `B_Paste` | Yes |
| **Bottom silkscreen** | Printing on the bottom. | `.gbo` | `.pls` | `B_Silkscreen` / `B_SilkS` | Yes |
| **Drill (Excellon)** | Hole positions and sizes: through-holes for parts, vias, mounting holes. Often split into plated (PTH) and non-plated (NPTH) files. | `.drl`, `.txt` (Altium), `.xln`, `.exc`, `.drd`, `.nc`, `.tap` | `.drd`, `.txt` | `.drl`, `-PTH.drl`, `-NPTH.drl` | Yes (holes are cut through) |
| **Mechanical / fabrication drawing** | Notes for the factory: dimensions, layer stack-up, drill table, assembly drawing. Not built, only read. | `.gm2`, `.gm3`, …, `.gbr` | — | `Dwgs_User`, `Cmts_User`, `F_Fab` | No; viewable on its own |

> **Extensions are a convention, not a rule.** Different CAD tools and versions name files differently, and
> some use `.gbr` for every layer. Gerber X2 files carry a `%TF.FileFunction` attribute inside the file, which
> states the layer exactly. For example, our sample's top copper says `%TF.FileFunction,Copper,L1,Top*%`.
> The prototype identifies layers from file names only. Reading `FileFunction` would make it more reliable.

### Other files you'll often find in a manufacturer zip

The prototype **skips** these. They are rejected with a reason (wrong extension, or the content doesn't look like
Gerber or Excellon):

| File | What it is |
|---|---|
| `.gbrjob` | Gerber X2 **job file** (JSON): board thickness, layer order, material, finish. Useful later. |
| `-pos.csv`, `.pos`, `.xy` | **Pick-and-place** file: where the assembly machine puts each part |
| `BOM.csv` / `.xlsx` | **Bill of materials** |
| `.ipc` (IPC-D-356) | **Netlist**, used for electrical testing of bare boards |
| `readme.txt`, PDFs | Notes and drawings. `.txt` passes the extension check, but plain notes fail the content check |

---

## 3. What the prototype does with each file

1. **Backend** (`backend/files.go`, `store.go`):
   - keeps only allowed extensions (see the tables above, and `allowedExt` / `numberedExt`);
   - checks the content starts like Gerber (`%FS`, `%MO`, `%ADD`, `%TF.`) or Excellon (`M48`);
   - stores each file as `gerber` or `drill`.
2. **Browser**:
   - `whats-that-gerber` labels each file (type and side) from its name;
   - `gerber-to-svg` draws any single file when you click it;
   - `pcb-stackup` combines every file that has **both a type and a side** into the top and bottom board
     pictures;
   - files it can't identify are still listed and can be viewed or downloaded on their own.

Colours used for single layers (`web/src/lib/tracespace.ts` → `LAYER_COLOR`): copper gold, solder mask green,
silkscreen white, paste grey, drill blue, outline red, drawing purple.

## Sources

- Ucamco, *The Gerber Layer Format Specification* (the official Gerber spec, including X2 `FileFunction`):
  https://www.ucamco.com/en/gerber
- tracespace v4 source and layer-name tables: https://github.com/tracespace/tracespace/tree/v4
- KiCad docs, plotting and fabrication outputs: https://docs.kicad.org
- Versions and licences above were read from `web/node_modules/*/package.json` and `backend/go.mod` on 2026-12-06.
