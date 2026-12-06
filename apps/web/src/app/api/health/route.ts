// Liveness check for the host (Render health checks, uptime pings). No database access.
export function GET() {
  return Response.json({ ok: true });
}
