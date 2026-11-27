// `ragnarok mcp`: Ragnarök Cloud as an MCP server (stdio), so Claude, Cursor or any MCP client can rent a sandbox by the second.
// Runs in a Ragnarök cloud sandbox (RAGNAROK_CLOUD). Running on this machine instead needs RAGNAROK_MCP_LOCAL=1, because then the
// agent's commands run here, unsandboxed. Every run ends in a receipt signed by the node and saved under ~/.ragnarok/receipts.
import readline from "node:readline";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { open, quote, receipts, verifyReceipt, whoami, DEFAULT_RATE } from "./index.js";
import { client } from "./cloud.js";
import { home } from "./receipt.js";

const TOOLS = [
  { name: "ragnarok_run", description: "Run a shell command in a fresh Ragnarök sandbox, billed per second from your Ragnarök balance. Returns exit code, stdout, stderr and the signed receipt. Sandboxes have no network and a writable /work.",
    inputSchema: { type: "object", properties: {
      cmd: { type: "string", description: "Shell command, e.g. python -c \"print(6*7)\"" },
      worker: { type: "string", enum: ["shell", "python", "node", "ubuntu"], description: "Image: shell (Alpine 3.20), python (3.12), node (22) or ubuntu (24.04). Default shell." },
      budget: { type: "string", description: "Most USDG this run may spend (default 0.05). Unused budget is refunded." } }, required: ["cmd"] } },
  { name: "ragnarok_quote", description: "What a number of seconds costs on Ragnarök Cloud.", inputSchema: { type: "object", properties: { seconds: { type: "number" } }, required: ["seconds"] } },
  { name: "ragnarok_account", description: "Your Ragnarök account id and, with a cloud node, balance, held funds and recent sessions.", inputSchema: { type: "object", properties: {} } },
  { name: "ragnarok_receipts", description: "Receipts saved on this machine, newest first.", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  { name: "ragnarok_verify", description: "Check a receipt's signature by session id (from ragnarok_receipts).", inputSchema: { type: "object", properties: { session: { type: "string" } }, required: ["session"] } },
];
const cut = (s, n = 20000) => (s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more characters)` : s);

async function call(name, a = {}) {
  const cloudUrl = process.env.RAGNAROK_CLOUD;
  if (name === "ragnarok_quote") { const sec = Math.max(1, Math.ceil(Number(a.seconds) || 1)), rate = process.env.RAGNAROK_RATE || DEFAULT_RATE; return `${sec}s at ${rate} USDG/s = ${quote(sec, rate)} USDG`; }
  if (name === "ragnarok_receipts") {
    const list = receipts().slice(0, Math.min(50, Number(a.limit) || 10));
    return list.length ? list.map((r) => `${r.session}  ${r.seconds}s  ${r.paid}  ${r.worker}  ${r.status}  (${r.settlement})`).join("\n") : "No receipts on this machine yet.";
  }
  if (name === "ragnarok_verify") {
    const f = join(home(), "receipts", String(a.session || "") + ".json");
    if (!/^0x[0-9a-f]{64}$/.test(String(a.session || "")) || !existsSync(f)) return "No saved receipt with that session id.";
    const v = verifyReceipt(JSON.parse(readFileSync(f, "utf8")));
    return v.ok ? "✓ signature valid" : "✗ " + v.reason;
  }
  if (name === "ragnarok_account") {
    const me = whoami();
    if (!cloudUrl) return `account ${me.id} (no RAGNAROK_CLOUD set, so no balance to show)`;
    const c = client(cloudUrl), b = await c.balance();
    return `account ${c.account}\nnode ${c.url}\nbalance ${b.balance} USDG · held ${b.held ?? "0"} USDG` + (b.sessions?.length ? "\nrecent: " + b.sessions.slice(0, 5).map((s) => `${s.id?.slice(0, 10)}… ${s.status} ${s.paid ?? ""}`).join(", ") : "");
  }
  if (name === "ragnarok_run") {
    const cmd = String(a.cmd || "").trim();
    if (!cmd) throw new Error("cmd is required");
    const worker = ["shell", "python", "node", "ubuntu"].includes(a.worker) ? a.worker : "shell", budget = String(a.budget || "0.05");
    if (cloudUrl) {
      const s = await client(cloudUrl).open({ worker, budget });
      let out, rc;
      try { out = await s.exec(cmd); } finally { rc = await s.stop(); }
      return `exit ${out.code ?? out.signal}${out.closed ? " (stopped: budget ran out)" : ""}\n--- stdout\n${cut(out.stdout)}\n--- stderr\n${cut(out.stderr, 4000)}\n--- receipt\n${rc.seconds}s · paid ${rc.paid} · refund ${rc.refund} · ${rc.settlement} · session ${rc.session}`;
    }
    if (process.env.RAGNAROK_MCP_LOCAL !== "1") return "No Ragnarök node set. Add RAGNAROK_CLOUD (e.g. https://api.ragnarokcloud.com) to this MCP server's env, or RAGNAROK_MCP_LOCAL=1 to run on this machine without a sandbox.";
    const s = await open({ cloud: false, budget, worker: "local" });
    const res = await s.exec(cmd, { stdin: "ignore" }).catch((e) => ({ code: 1, stdout: "", stderr: e.message }));
    const r = await s.stop();
    return `exit ${res.code}\n--- stdout\n${cut(res.stdout || "")}\n--- stderr\n${cut(res.stderr || "", 4000)}\n--- receipt\n${r.seconds}s · ${r.paid} · settlement ${r.settlement} · session ${r.session}`;
  }
  throw new Error("Unknown tool: " + name);
}

export function serve(version) {
  const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let m; try { m = JSON.parse(line); } catch { return out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
    const { id, method, params } = m;
    if (id === undefined || id === null) return;
    if (method === "initialize") return out({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ragnarok-cloud", version } } });
    if (method === "ping") return out({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return out({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "tools/call") {
      try { return out({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: await call(params?.name, params?.arguments || {}) }] } }); }
      catch (e) { return out({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: e.message }], isError: true } }); }
    }
    out({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } });
  });
  rl.on("close", () => process.exit(0));
  return new Promise(() => {}); // stays up until stdin closes
}
