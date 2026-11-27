// Adds the vault API + /legacy page to site/server.mjs (idempotent).
const fs = require("fs"), path = require("path");
const f = path.resolve(__dirname, "../site/server.mjs");
let s = fs.readFileSync(f, "utf8");
if (s.includes("vaultApi")) { console.log("already patched"); process.exit(0); }
const R = (a, b) => { if (!s.includes(a)) throw new Error("missing: " + a.slice(0, 70)); s = s.replace(a, b); };
R(`const body = (req) => new Promise((ok, bad) => {
  let n = 0; const parts = [];
  req.on("data", (b) => { n += b.length; if (n > 16_384)`, `const body = (req, limit = 16_384) => new Promise((ok, bad) => {
  let n = 0; const parts = [];
  req.on("data", (b) => { n += b.length; if (n > limit)`);
R(`import * as T from "./burn.mjs";`, `import * as T from "./burn.mjs";
import * as V from "./vault.mjs";`);
R(`    if (p.startsWith("/api/studio/")) return await studio(req, res, p);`, `    if (p.startsWith("/api/studio/")) return await studio(req, res, p);
    if (p.startsWith("/api/vault") || p.startsWith("/api/app/") || p.startsWith("/api/legacy/")) return await vaultApi(req, res, p);`);
R(`const notFound = (res) =>`, `// ---------- vault API (ciphertext only, see vault.mjs) ----------
const hits = new Map();
function limited(req, n = 120) { // requests per IP per minute
  const k = ipOf(req), now = Date.now(), a = (hits.get(k) || []).filter((t) => now - t < 60_000);
  a.push(now); hits.set(k, a); if (hits.size > 20000) hits.clear(); return a.length > n;
}
async function vaultApi(req, res, p) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type, authorization, x-vault-auth");
  res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  if (limited(req)) return send(res, 429, { error: "Too many requests. Wait a minute." });
  const auth = String(req.headers["x-vault-auth"] || "").toLowerCase();
  let m;
  if (p === "/api/vault/stats" && req.method === "GET") return send(res, 200, V.stats());
  if ((m = /^\\/api\\/vault\\/([0-9a-f]{64})\\/salt$/.exec(p)) && req.method === "GET") return send(res, 200, V.salt(m[1]));
  if ((m = /^\\/api\\/vault\\/([0-9a-f]{64})\\/ravens\\/ack$/.exec(p)) && req.method === "POST") return send(res, 200, V.ackRavens(m[1], auth, (await body(req)).ids));
  if ((m = /^\\/api\\/vault\\/([0-9a-f]{64})\\/legacy$/.exec(p)) && req.method === "PUT") return send(res, 200, V.putLegacy(m[1], auth, await body(req, 4_000_000)));
  if ((m = /^\\/api\\/vault\\/([0-9a-f]{64})$/.exec(p))) {
    if (req.method === "PUT") return send(res, 200, V.put(m[1], auth, await body(req, 8_000_000)));
    if (req.method === "GET") return send(res, 200, V.get(m[1], auth, new URL(req.url, "http://x").searchParams.get("since")));
    if (req.method === "DELETE") return send(res, 200, V.erase(m[1], auth));
  }
  if (p === "/api/app/vault" && req.method === "GET") return send(res, 200, V.appBox(req));
  if (p === "/api/app/raven" && req.method === "POST") return send(res, 200, V.appRaven(req, await body(req, 64_000)));
  if ((m = /^\\/api\\/legacy\\/([0-9a-f]{32})$/.exec(p)) && req.method === "GET") return send(res, 200, V.getLegacy(m[1]));
  return send(res, 404, { error: "Not found." });
}
setInterval(() => V.sealAll().catch((e) => console.error("seal", e.message)), 5 * 60_000).unref();
V.sealAll().catch(() => {});

const notFound = (res) =>`);
R(`p === "/studio" ? STUDIO : p === "/fund" ? FUND :`, `p === "/studio" ? STUDIO : p === "/fund" ? FUND : p === "/legacy" ? LEGACY :`);
R(`if (f !== STUDIO && f !== FUND &&`, `if (f !== STUDIO && f !== FUND && f !== LEGACY &&`);
R(`FUND = fileURLToPath(new URL("./fund.html", import.meta.url));`, `FUND = fileURLToPath(new URL("./fund.html", import.meta.url)), LEGACY = fileURLToPath(new URL("./legacy.html", import.meta.url));`);
fs.writeFileSync(f, s); console.log("patched");
