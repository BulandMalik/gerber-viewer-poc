// Copies tracespace's prebuilt browser bundles into public/vendor. Their stream-based source needs
// Node polyfills that Next.js does not ship, so the app loads these bundles with <script> tags instead.
import { copyFileSync, mkdirSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const out = join(root, "public", "vendor")
mkdirSync(out, { recursive: true })
for (const [pkg, file] of [
  ["pcb-stackup", "pcb-stackup.min.js"],
  ["gerber-to-svg", "gerber-to-svg.min.js"],
  ["whats-that-gerber", "whats-that-gerber.min.js"],
]) {
  const dist = join(root, "node_modules", pkg, "dist")
  copyFileSync(join(dist, file), join(out, file))
  const license = join(dist, `${file}.LICENSE.txt`)
  if (existsSync(license)) copyFileSync(license, join(out, `${file}.LICENSE.txt`))
}
console.log("copied tracespace bundles to public/vendor")
