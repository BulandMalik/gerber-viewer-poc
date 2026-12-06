// Gives the browser settings that must be read when the server starts, not baked in at build time.
// PUBLIC_API_URL is the backend URL as the *browser* reaches it (set in docker-compose.yml or web/.env.local).
export const dynamic = "force-dynamic"

export function GET() {
  const apiUrl = process.env.PUBLIC_API_URL || "http://localhost:8080"
  return Response.json({ apiUrl }, { headers: { "Cache-Control": "no-store" } })
}
