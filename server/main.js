#!/usr/bin/env node
// Ragnarök Cloud node.
//   node server/main.js                          serve the API
//   node server/main.js credit <account> <USDG>  add funds to an account (operator only, runs against the local ledger)
//   node server/main.js account <account>        show an account
// Config (env): RAGNAROK_HOST 127.0.0.1, RAGNAROK_PORT 8787, RAGNAROK_DATA ./data, RAGNAROK_RATE 0.0004,
//   RAGNAROK_RUNNER docker|process, RAGNAROK_NETWORK none, RAGNAROK_MEMORY 512m, RAGNAROK_CPUS 1,
//   RAGNAROK_PIDS 256, RAGNAROK_DOCKER_RUNTIME (e.g. runsc for gVisor), RAGNAROK_MAX_SESSIONS 20, RAGNAROK_MAX_PER_ACCOUNT 3, RAGNAROK_IDLE 300, RAGNAROK_MAX_BUDGET 10, RAGNAROK_CURRENCY USDG
// On-chain deposits (all four to enable): RAGNAROK_CHAIN_RPC, RAGNAROK_CHAIN_ID, RAGNAROK_VAULT, RAGNAROK_VAULT_FROM (deploy block),
//   plus RAGNAROK_TOKEN (shown to depositors) and RAGNAROK_CONFIRMATIONS (default 3)
import { join, resolve } from "node:path";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { nodeKey } from "../src/receipt.js";
import { toMicro, fromMicro } from "../src/index.js";
import { openLedger } from "./ledger.js";
import { dockerRunner, processRunner } from "./runner.js";
import { createApp } from "./app.js";
import { watchDeposits } from "./deposits.js";

const env = process.env;
const data = resolve(env.RAGNAROK_DATA || "data");
const ledger = openLedger(join(data, "ledger.db"));
const [cmd, ...args] = process.argv.slice(2);
// Private mode (RAGNAROK_PRIVATE=1): only accounts listed in data/allow.txt may open sessions; edit it with allow/deny.
const ALLOW = join(data, "allow.txt");
const readAllow = () => new Set((existsSync(ALLOW) ? readFileSync(ALLOW, "utf8") : "").split(/\s+/).filter((x) => /^0x[0-9a-f]{40}$/.test(x)));
if (cmd === "allow" || cmd === "deny") {
  const acct = (args[0] ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(acct)) { console.error(`usage: ${cmd} <account 0x…40 hex>`); process.exit(2); }
  const set = readAllow(); cmd === "allow" ? set.add(acct) : set.delete(acct);
  writeFileSync(ALLOW, [...set].join("\n") + "\n", { mode: 0o600 });
  console.log(`${cmd === "allow" ? "allowed" : "removed"} ${acct} · ${set.size} account(s) on the list`);
  process.exit(0);
}

if (cmd === "credit") {
  const [rawAccount, amount, ...note] = args; const account = (rawAccount ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(account ?? "") || !amount) { console.error("usage: credit <account 0x…40 hex> <USDG> [note]"); process.exit(2); }
  const a = ledger.credit(account, toMicro(amount), note.join(" "));
  const cur = env.RAGNAROK_CURRENCY || "USDG";
  console.log(`credited ${amount} ${cur} · ${a.id} balance ${fromMicro(a.balance, 6)} ${cur}`);
  process.exit(0);
}
if (cmd === "account") {
  const a = ledger.account(args[0] ?? "");
  if (!a) { console.error("no such account"); process.exit(1); }
  const cur = env.RAGNAROK_CURRENCY || "USDG";
  console.log(`${a.id}\nbalance ${fromMicro(a.balance, 6)} ${cur}\nheld    ${fromMicro(a.held, 6)} ${cur}`);
  process.exit(0);
}
if (cmd) { console.error(`unknown command "${cmd}"`); process.exit(2); }

const host = env.RAGNAROK_HOST || "127.0.0.1", port = Number(env.RAGNAROK_PORT || 8787);
const kind = env.RAGNAROK_RUNNER || "docker";
if (kind === "process" && !["127.0.0.1", "::1", "localhost"].includes(host)) {
  console.error("refusing to start: the process runner has no isolation and may only listen on localhost");
  process.exit(1);
}
const runner = kind === "process" ? processRunner()
  : dockerRunner({ network: env.RAGNAROK_NETWORK || "none", memory: env.RAGNAROK_MEMORY || "512m", cpus: env.RAGNAROK_CPUS || "1",
    pids: Number(env.RAGNAROK_PIDS || 256), runtime: env.RAGNAROK_DOCKER_RUNTIME || "" });
const key = nodeKey(data);
const currency = env.RAGNAROK_CURRENCY || "USDG";
const deposit = env.RAGNAROK_VAULT && env.RAGNAROK_CHAIN_RPC ? {
  chainId: Number(env.RAGNAROK_CHAIN_ID || 4663), vault: env.RAGNAROK_VAULT, token: env.RAGNAROK_TOKEN || null, currency,
  decimals: 6, confirmations: Number(env.RAGNAROK_CONFIRMATIONS || 3), method: "deposit(bytes20 account, uint256 amount)",
  fundUrl: env.RAGNAROK_FUND_URL || null } : null;
const app = createApp({
  ledger, runner, key, rate: env.RAGNAROK_RATE || "0.0004",
  maxSessions: Number(env.RAGNAROK_MAX_SESSIONS || 20), maxPerAccount: Number(env.RAGNAROK_MAX_PER_ACCOUNT || 3),
  idleSeconds: Number(env.RAGNAROK_IDLE || 300), maxBudget: env.RAGNAROK_MAX_BUDGET || "10", currency, deposit,
  trial: env.RAGNAROK_TRIAL || "0", trialPerIp: Number(env.RAGNAROK_TRIAL_PER_IP || 3), trialPerDay: Number(env.RAGNAROK_TRIAL_PER_DAY || 300),
  allowed: env.RAGNAROK_PRIVATE === "1" ? (a) => readAllow().has(a) : null,
  log: (s) => console.log(new Date().toISOString(), s),
});
const rec = await app.recover();
if (rec.swept || rec.refunded) console.log(`recovered: removed ${rec.swept} stray sandboxes, refunded ${rec.refunded} interrupted sessions`);
let watcher = null;
if (deposit) {
  watcher = watchDeposits({ ledger, rpc: env.RAGNAROK_CHAIN_RPC, vault: deposit.vault, from: Number(env.RAGNAROK_VAULT_FROM || 0),
    confirmations: deposit.confirmations, log: (s) => console.log(new Date().toISOString(), s) }).start();
  console.log(`watching deposits on chain ${deposit.chainId} vault ${deposit.vault}`);
}
app.server.listen(port, host, () => console.log(`ragnarok node ${key.id} · ${kind} runner · ${env.RAGNAROK_PRIVATE === "1" ? "private" : "public"} · http://${host}:${port}`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => {
  console.log("shutting down, closing open sessions");
  app.server.close();
  watcher?.stop();
  await app.shutdown();
  ledger.close();
  process.exit(0);
});
