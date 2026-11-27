#!/usr/bin/env node
// ragnarok-vault-mcp: an MCP server (stdio) that gives one app read access to the halls its key was granted in a Ragnarök Vault.
// No dependencies. The server only holds ciphertext; this connector decrypts the app's box locally with a key derived from
// RAGNAROK_APP_KEY. Every fetch is logged by the server in the owner's Saga log, and a revoked key fails on its next request.
//
//   RAGNAROK_APP_KEY   the app key from the vault's Apps tab (rgk_…)            required
//   RAGNAROK_URL       the vault server                                           default https://ragnarokcloud.com
import crypto from "node:crypto";
import readline from "node:readline";

const VERSION = "1.0.0";
const KEY = (process.env.RAGNAROK_APP_KEY || "").trim();
const BASE = (process.env.RAGNAROK_URL || "https://ragnarokcloud.com").replace(/\/+$/, "");
const kid = crypto.createHash("sha256").update("rgk-app-id:" + KEY).digest("hex");
const aes = crypto.createHash("sha256").update("rgk-app-enc:" + KEY).digest();

// WebCrypto AES-GCM: ct = ciphertext || 16-byte tag, both base64; iv 12 bytes
function open(box) {
  const iv = Buffer.from(box.iv, "base64"), all = Buffer.from(box.ct, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", aes, iv); d.setAuthTag(all.subarray(all.length - 16));
  return JSON.parse(Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]).toString("utf8"));
}
function seal(obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", aes, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final(), c.getAuthTag()]);
  return { iv: iv.toString("base64"), ct: ct.toString("base64") };
}
async function call(method, p, body) {
  if (!/^rgk_[0-9a-f]{12,}$/.test(KEY)) throw new Error("Set RAGNAROK_APP_KEY to the app key from your vault's Apps tab.");
  const r = await fetch(BASE + p, { method, headers: { authorization: "Bearer " + kid, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 403) throw new Error("This app key is revoked or unknown. Issue a new key in the vault's Apps tab.");
  if (!r.ok) throw new Error(j.error || "Vault server error " + r.status);
  return j;
}
/** fetch + decrypt this app's view. The server writes a read-log entry before it answers. */
async function vault() { const { box } = await call("GET", "/api/app/vault"); return open(box); }

const words = (t) => new Set(String(t).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
const fmt = (m, halls) => `[${m.id}] (${halls.get(m.hall) || m.hall}, ${new Date(m.ts).toISOString().slice(0, 10)}) ${m.text}`;

const TOOLS = [
  { name: "search", description: "Search the memories this app may read in the user's Ragnarök Vault. Use before answering anything that depends on the user's preferences, projects or history.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What to look for" }, limit: { type: "number", description: "Max results (default 10)" } }, required: ["query"] } },
  { name: "list_halls", description: "List the halls (folders) this app is allowed to read, with how many memories each holds.", inputSchema: { type: "object", properties: {} } },
  { name: "read_memory", description: "Read one memory in full by its id (ids come from search or recent).", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "recent", description: "The newest memories this app may read.", inputSchema: { type: "object", properties: { limit: { type: "number", description: "How many (default 10)" }, hall: { type: "string", description: "Optional hall id" } } } },
  { name: "suggest", description: "Suggest a new memory to the user (sent to their Ravens inbox; nothing is saved until the user keeps it). Use for durable facts or preferences the user stated.",
    inputSchema: { type: "object", properties: { text: { type: "string" }, hall: { type: "string", description: "Hall id from list_halls" } }, required: ["text"] } },
  { name: "ask_self", description: "The user's self card: their own one-line summary plus the newest memory in each readable hall. Good context at the start of a task.", inputSchema: { type: "object", properties: {} } },
];

async function run(name, a = {}) {
  if (name === "suggest") {
    const text = String(a.text || "").trim().slice(0, 4000);
    if (!text) throw new Error("text is required");
    await call("POST", "/api/app/raven", { box: seal({ hall: a.hall ? String(a.hall) : null, text }) });
    return "Sent to the user's Ravens. It is not saved until they keep it.";
  }
  const v = await vault(), halls = new Map(v.halls.map((h) => [h.id, h.name])), mem = v.memories.slice().sort((x, y) => y.ts - x.ts);
  if (name === "list_halls") return v.halls.length ? v.halls.map((h) => `${h.id}: ${h.name} (${mem.filter((m) => m.hall === h.id).length})`).join("\n") : "This app has no halls switched on. The user can allow halls in the vault's Apps tab.";
  if (name === "read_memory") { const m = mem.find((x) => x.id === String(a.id)); return m ? fmt(m, halls) : "No memory with that id is readable by this app."; }
  if (name === "recent") { const n = Math.min(50, Math.max(1, Number(a.limit) || 10)); const list = mem.filter((m) => !a.hall || m.hall === a.hall).slice(0, n); return list.length ? list.map((m) => fmt(m, halls)).join("\n") : "No memories."; }
  if (name === "ask_self") {
    const newest = v.halls.map((h) => mem.find((m) => m.hall === h.id)).filter(Boolean);
    return [v.self ? "Self: " + v.self : "Self: (no summary written)", ...newest.map((m) => fmt(m, halls))].join("\n");
  }
  if (name === "search") {
    const q = [...words(a.query || "")], n = Math.min(50, Math.max(1, Number(a.limit) || 10));
    const scored = mem.map((m) => { const t = m.text.toLowerCase(), w = words(m.text); let s = 0; for (const x of q) { if (w.has(x)) s += 2; else if (t.includes(x)) s += 1; } return [s, m]; }).filter(([s]) => s > 0).sort((x, y) => y[0] - x[0] || y[1].ts - x[1].ts).slice(0, n);
    return scored.length ? scored.map(([, m]) => fmt(m, halls)).join("\n") : "Nothing matched in the halls this app may read.";
  }
  throw new Error("Unknown tool: " + name);
}

// ---------- MCP over stdio (JSON-RPC 2.0, one message per line) ----------
const out = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // notifications (initialized, cancelled)
  try {
    if (method === "initialize") return out({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ragnarok-vault", version: VERSION } } });
    if (method === "ping") return out({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return out({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "tools/call") {
      try { const text = await run(params?.name, params?.arguments || {}); return out({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } }); }
      catch (e) { return out({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: e.message }], isError: true } }); }
    }
    out({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } });
  } catch (e) { out({ jsonrpc: "2.0", id, error: { code: -32603, message: e.message } }); }
}

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`ragnarok-vault-mcp ${VERSION}\nMCP server for a Ragnarök Vault. Add to your app's MCP config:\n  {"mcpServers":{"ragnarok":{"command":"npx","args":["-y","ragnarok-vault-mcp"],"env":{"RAGNAROK_APP_KEY":"rgk_…"}}}}\nEnv: RAGNAROK_APP_KEY (required), RAGNAROK_URL (default ${BASE}).\n  --check   fetch once and print what this key can read`);
} else if (process.argv.includes("--check")) {
  run("list_halls").then((t) => { console.log(t); }, (e) => { console.error(e.message); process.exit(1); });
} else {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => { if (!line.trim()) return; let m; try { m = JSON.parse(line); } catch { return out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); } handle(m); });
}
