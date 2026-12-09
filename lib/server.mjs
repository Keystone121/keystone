// The HTTP side shared by the local server and the Vercel function: read the request, call the app, write the answer.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" };
const MAX_BODY = 700 * 1024;

async function readBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body; // already parsed by the host
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error("too large"), { tooLarge: true }); chunks.push(c); }
  if (!chunks.length) return {};
  try { const j = JSON.parse(Buffer.concat(chunks).toString("utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; }
}
export function listener(app, { strip = "" } = {}) {
  return async (req, res) => {
    const u = new URL(req.url, "http://x");
    let path = u.searchParams.has("__path") ? "/" + u.searchParams.get("__path").replace(/^[/]+/, "") : u.pathname; // the host's rewrite passes the path in ?__path=
    if (strip && path.startsWith(strip)) path = path.slice(strip.length) || "/";
    const head = (status, type, extra = {}) => res.writeHead(status, { ...CORS, "Content-Type": type, "X-Content-Type-Options": "nosniff", ...extra });
    if (req.method === "OPTIONS") { head(204, "text/plain"); return res.end(); }
    let body = {};
    if (req.method === "POST") {
      try { body = await readBody(req); } catch (e) { head(e.tooLarge ? 413 : 400, "application/json"); return res.end(JSON.stringify({ error: { code: "bad-body", message: e.tooLarge ? "The request is too large." : "Unreadable request." } })); }
    }
    const query = Object.fromEntries([...u.searchParams].filter(([k]) => k !== "__path"));
    const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
    const r = await app.handle({ method: req.method, path, query, body, ip });
    head(r.status, r.type, { "Cache-Control": r.cache || "no-store", ...(r.download ? { "Content-Disposition": 'attachment; filename="' + r.download + '"' } : {}) });
    res.end(typeof r.body === "string" ? r.body : Buffer.from(r.body));
  };
}
