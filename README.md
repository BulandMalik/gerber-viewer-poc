# Gerber viewer prototype

Upload a Gerber **.zip** or **individual layer files** (any mix), then view:
- the **stacked board** (top and bottom), and
- **each layer on its own** (copper, mask, silkscreen, outline, drill).

Every file can also be downloaded on its own, or all together as a zip.

New to Gerber? [docs/GERBER-GUIDE.md](docs/GERBER-GUIDE.md) lists the libraries we use and what each Gerber file is
for, with a 30-second video of the layers.

> **Prototype only. There is no authentication.** Anyone who can reach the backend and knows an
> upload ID can read that upload. Run it on your own machine only, and don't use customer Gerbers.

## Run it with Docker (easiest)

```bash
cd gerber-viewer-poc && docker compose up -d --build
```

Open http://localhost:3000. Stop it with `docker compose down`; add `-v` to also delete stored uploads.

- **backend**: Go binary on a minimal distroless image (about 15 MB), runs as a non-root user, port 8080.
  Uploads are kept in the `gerber-data` volume, so they survive restarts.
- **web**: Next.js standalone server on Node 22 Alpine, port 3000. It starts once the backend is healthy.
- Both ports are bound to `127.0.0.1` only, because there is no authentication.
- **Ports are set in `.env`** (`BACKEND_PORT`, default 8080; `WEB_PORT`, default 3000; see `.env.example`).
  The compose file derives the CORS origin and the backend URL from them. The web server reads the backend URL
  (`PUBLIC_API_URL`) when it starts and gives it to the browser at `/runtime-config`, so after changing ports
  `docker compose up -d` is enough; no rebuild.
- **Where uploads go:** a zip is saved to a temporary file, unzipped, then deleted. Only the extracted layer files are
  kept, under `/data/<upload id>/files/` in the `gerber-data` volume (`backend/data/` when run without Docker).
  "Download all" builds a new zip from those files.

## Run it without Docker

You need Go 1.22+ and Node 20+.

```bash
cd gerber-viewer-poc/backend && go run .
```

```bash
cd gerber-viewer-poc/web && npm install && npm run dev
```

Open http://localhost:3000. A synthetic test board (not a real design) is in `samples/`:

```bash
node gerber-viewer-poc/samples/generate.mjs
```

That writes `samples/demo-board/` (8 layer files) and `samples/demo-board.zip`.

Backend settings (environment variables): `ADDR` (default `127.0.0.1:8080`), `DATA_DIR` (default `./data`),
`ALLOWED_ORIGIN` (default `http://localhost:3000`). Frontend: `PUBLIC_API_URL` (default `http://localhost:8080`; put it in `web/.env.local` when running without Docker).

## How it works

```
browser (Next.js)                         Go backend
  upload .zip / files ── POST /api/uploads ──▶ checks names, size, contents; unzips; stores files
  list files          ── GET  /api/uploads/{id}
  file text           ── GET  /api/uploads/{id}/files/{name}[?download=1]
  download all        ── GET  /api/uploads/{id}/download.zip
  render SVG in the browser with tracespace (pcb-stackup / gerber-to-svg / whats-that-gerber)
```

- **Rendering happens in the browser**, with tracespace v4 (MIT). The packages' source needs Node stream
  polyfills that Next.js doesn't ship, so `scripts/copy-vendor.mjs` copies their prebuilt browser bundles into
  `public/vendor/` (runs on `npm install`, `dev` and `build`) and the app loads them with `<script>` tags.
- **Layer names come from file names** (`whats-that-gerber` knows KiCad, Altium, Eagle, OrCAD, Allegro, DipTrace
  naming). Files it can't identify can still be viewed one at a time, but aren't in the stacked board.
- Rendered SVGs are shown through `<img>` (blob URL), so nothing inside them can run as script.

## Limits and checks (backend/store.go `DefaultLimits`)

| Check | Value |
|---|---|
| Request size (zip or files as sent) | 50 MB |
| Files per upload, after unzipping | 100 |
| One file | 50 MB |
| All files, after unzipping | 300 MB, counted by bytes actually extracted, so zip bombs are stopped |
| Zip entries | at most 500 |
| File names | path parts removed (blocks zip slip), hidden/control-character names rejected, duplicates renamed |
| Extensions | Gerber and Excellon extensions only (see `files.go`) |
| Contents | must look like Gerber (`%FS`, `%MO`, `%ADD`, `%TF.`) or Excellon (`M48`); binary is rejected |
| Browser preview | turned off above 30 MB total; download still works |

Rejected files are listed back to the user with a reason. Breaking a size limit rejects the whole upload.

## Tests

```bash
cd gerber-viewer-poc/backend && go test ./...
```

Covers individual and zip uploads, zip slip, zip bombs, file-count limits, non-Gerber contents, duplicate names,
path tricks on the file endpoint, the zip download and CORS.

## Not done (needed before production use)

- **Auth and tenant isolation.** Uploads must be tied to a signed-in user and organisation, stored per
  organisation, and every read or signed URL must check that the caller's organisation owns the file.
- **S3/MinIO storage** in place of local disk, with a size limit enforced on signed uploads.
- **Rate limiting** on uploads.
- **Large boards:** rendering runs on the browser's main thread; move it to a Web Worker if real boards are slow.
- **Library risk:** tracespace v4 was last published in June 2022, and v5 has been at alpha since January 2023.
  Test with real exports from the CAD tools our customers use before relying on it.
- Retention and cleanup of old uploads.
