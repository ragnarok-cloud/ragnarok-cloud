// The Ragnarök Vault server. It only ever holds ciphertext: the browser encrypts everything before it is sent.
//
//   vault     one encrypted block per vault (the owner's whole state), addressed by an id derived from the owner's secret
//   app       per connected app: the memories of the halls that app may read, encrypted with a key derived from the app key.
//             The server addresses it by kid = sha256("rgk-app-id:" + appKey) and cannot decrypt it.
//   reads     every time an app fetches its box, the server records it (app kid, time, memory ids) and the owner's browser pulls it
//             into the Saga log. The app cannot skip this: the record is written by the server when it hands out the box.
//   seals     once an hour the server folds the unsealed reads of each vault into a Merkle root chained to the previous root (Runestone).
//   ravens    an app can send an encrypted suggestion; it waits until the owner keeps, merges or rejects it.
//   legacy    an encrypted package for an heir, released only after the vault has not been synced for the chosen number of days.
//
// Owner requests carry x-vault-auth: a 32-byte token derived from the secret in the browser; the server keeps only its sha256.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const DIR = process.env.VAULT_DATA || fileURLToPath(new URL("./data/", import.meta.url));
fs.mkdirSync(DIR, { recursive: true });
const db = new DatabaseSync(path.join(DIR, "vault.db"));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, auth TEXT NOT NULL, salt TEXT, box TEXT, created INTEGER, updated INTEGER, seen INTEGER);
CREATE TABLE IF NOT EXISTS apps (kid TEXT PRIMARY KEY, vault TEXT NOT NULL, box TEXT NOT NULL, ids TEXT NOT NULL, updated INTEGER);
CREATE INDEX IF NOT EXISTS apps_vault ON apps(vault);
CREATE TABLE IF NOT EXISTS reads (id TEXT PRIMARY KEY, vault TEXT NOT NULL, kid TEXT NOT NULL, ts INTEGER NOT NULL, ids TEXT NOT NULL, hash TEXT NOT NULL, seal TEXT);
CREATE INDEX IF NOT EXISTS reads_vault ON reads(vault, ts);
CREATE TABLE IF NOT EXISTS seals (id TEXT PRIMARY KEY, vault TEXT NOT NULL, hour INTEGER, ts INTEGER, root TEXT, prev TEXT, chain TEXT, entries TEXT);
CREATE INDEX IF NOT EXISTS seals_vault ON seals(vault, ts);
CREATE TABLE IF NOT EXISTS ravens (id TEXT PRIMARY KEY, vault TEXT NOT NULL, kid TEXT NOT NULL, box TEXT NOT NULL, ts INTEGER);
CREATE TABLE IF NOT EXISTS legacy (id TEXT PRIMARY KEY, vault TEXT NOT NULL UNIQUE, box TEXT NOT NULL, days INTEGER NOT NULL, created INTEGER);`);

const H = (s) => crypto.createHash("sha256").update(s).digest("hex");
const uid = () => crypto.randomBytes(12).toString("hex");
const bad = (status, error) => Object.assign(new Error(error), { status });
const isHex = (s, n) => typeof s === "string" && new RegExp(`^[0-9a-f]{${n}}$`).test(s);
const isBox = (b) => b && typeof b.iv === "string" && typeof b.ct === "string" && b.iv.length < 64 && b.ct.length < 3_000_000;
const MAX_APPS = 32, MAX_RAVENS = 200, MAX_LEGACY_DAYS = 3650;
// a full disk takes every vault down with it: past these limits the server refuses new vaults (existing ones keep working)
const MAX_VAULTS = Number(process.env.VAULT_MAX || 50_000), MAX_MB = Number(process.env.VAULT_MAX_MB || 4096);
const dbBytes = () => ["vault.db", "vault.db-wal"].reduce((n, f) => { try { return n + fs.statSync(path.join(DIR, f)).size; } catch { return n; } }, 0);
export const exists = (id) => isHex(id, 64) && !!db.prepare("SELECT 1 FROM vaults WHERE id = ?").get(id);
export function roomForNew() {
  if (db.prepare("SELECT COUNT(*) n FROM vaults").get().n >= MAX_VAULTS || dbBytes() > MAX_MB * 1048576) throw bad(507, "This vault server is full. Existing vaults still sync; try again later.");
}

/** owner auth: the first PUT claims the id; after that the token must match (timing-safe) */
function owner(id, token, create = false) {
  if (!isHex(id, 64)) throw bad(400, "Bad vault id.");
  if (!isHex(token || "", 64)) throw bad(401, "Missing vault auth.");
  const v = db.prepare("SELECT * FROM vaults WHERE id = ?").get(id);
  if (!v) { if (create) { roomForNew(); return null; } throw bad(404, "No vault with that key on this server."); }
  const a = Buffer.from(v.auth, "hex"), b = Buffer.from(H(Buffer.from(token, "hex")), "hex");
  if (!crypto.timingSafeEqual(a, b)) throw bad(403, "Wrong key for this vault.");
  return v;
}

/** PUT: store the owner's encrypted state and the per-app boxes (apps missing from the list are revoked: their box is deleted) */
export function put(id, token, body) {
  const v = owner(id, token, true), now = Date.now();
  if (!isBox(body.box) || typeof body.salt !== "string" || body.salt.length > 64) throw bad(400, "Bad vault body.");
  const apps = Array.isArray(body.apps) ? body.apps : [];
  if (apps.length > MAX_APPS) throw bad(400, "Too many apps.");
  for (const a of apps) if (!isHex(a.kid, 64) || !isBox(a.box) || !Array.isArray(a.ids) || a.ids.length > 20000) throw bad(400, "Bad app entry.");
  db.exec("BEGIN");
  try {
    if (!v) db.prepare("INSERT INTO vaults (id, auth, salt, box, created, updated, seen) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, H(Buffer.from(token, "hex")), body.salt, JSON.stringify(body.box), now, now, now);
    else db.prepare("UPDATE vaults SET salt = ?, box = ?, updated = ?, seen = ? WHERE id = ?").run(body.salt, JSON.stringify(body.box), now, now, id);
    const keep = new Set(apps.map((a) => a.kid));
    for (const r of db.prepare("SELECT kid FROM apps WHERE vault = ?").all(id)) if (!keep.has(r.kid)) db.prepare("DELETE FROM apps WHERE kid = ?").run(r.kid);
    for (const a of apps) {
      const other = db.prepare("SELECT vault FROM apps WHERE kid = ?").get(a.kid);
      if (other && other.vault !== id) throw bad(409, "App key collision.");
      db.prepare("INSERT INTO apps (kid, vault, box, ids, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kid) DO UPDATE SET box = excluded.box, ids = excluded.ids, updated = excluded.updated")
        .run(a.kid, id, JSON.stringify(a.box), JSON.stringify(a.ids.map(String).slice(0, 20000)), now);
    }
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return { ok: true, updated: now, apps: apps.length };
}

/** GET: everything the owner's browser needs (still ciphertext), plus server-side reads, seals and waiting ravens */
export function get(id, token, since = 0) {
  const v = owner(id, token);
  db.prepare("UPDATE vaults SET seen = ? WHERE id = ?").run(Date.now(), id);
  return {
    salt: v.salt, box: JSON.parse(v.box || "null"), updated: v.updated,
    reads: db.prepare("SELECT id, kid, ts, ids, hash, seal FROM reads WHERE vault = ? AND ts > ? ORDER BY ts DESC LIMIT 2000").all(id, Number(since) || 0).map((r) => ({ ...r, ids: JSON.parse(r.ids) })),
    seals: db.prepare("SELECT id, hour, ts, root, prev, chain, entries FROM seals WHERE vault = ? ORDER BY ts DESC LIMIT 500").all(id).map((s) => ({ ...s, entries: JSON.parse(s.entries) })),
    ravens: db.prepare("SELECT id, kid, box, ts FROM ravens WHERE vault = ? ORDER BY ts").all(id).map((r) => ({ ...r, box: JSON.parse(r.box) })),
    legacy: db.prepare("SELECT id, days, created FROM legacy WHERE vault = ?").get(id) || null,
  };
}
/** the vault's salt, so a new device can derive the decryption key (the salt is not secret) */
export function salt(id) {
  if (!isHex(id, 64)) throw bad(400, "Bad vault id.");
  const v = db.prepare("SELECT salt FROM vaults WHERE id = ?").get(id);
  if (!v) throw bad(404, "No vault with that key on this server.");
  return { salt: v.salt };
}
export function ackRavens(id, token, ids) {
  owner(id, token);
  for (const r of (Array.isArray(ids) ? ids : []).slice(0, 500)) db.prepare("DELETE FROM ravens WHERE id = ? AND vault = ?").run(String(r), id);
  return { ok: true };
}
/** erase: the vault, its app boxes, reads, seals, ravens and legacy package */
export function erase(id, token) {
  owner(id, token);
  for (const t of ["apps", "reads", "seals", "ravens", "legacy"]) db.prepare(`DELETE FROM ${t} WHERE vault = ?`).run(id);
  db.prepare("DELETE FROM vaults WHERE id = ?").run(id);
  return { ok: true };
}

// ---------- apps (MCP connector): Authorization: Bearer <kid> ----------
function app(req) {
  const m = /^Bearer\s+([0-9a-f]{64})$/i.exec(req.headers.authorization || "");
  if (!m) throw bad(401, "Missing app key id.");
  const a = db.prepare("SELECT * FROM apps WHERE kid = ?").get(m[1].toLowerCase());
  if (!a) throw bad(403, "This app key is revoked or unknown.");
  return a;
}
/** the app's box; every fetch is written to the read log first (the app gets nothing without a log entry) */
export function appBox(req) {
  const a = app(req), ts = Date.now(), id = uid(), ids = JSON.parse(a.ids);
  const hash = H(JSON.stringify([id, ts, a.kid, ids]));
  const recent = db.prepare("SELECT COUNT(*) n FROM reads WHERE kid = ? AND ts > ?").get(a.kid, ts - 36e5).n;
  if (recent >= 600) throw bad(429, "This app key has read 600 times in the last hour. Wait a while.");
  db.prepare("INSERT INTO reads (id, vault, kid, ts, ids, hash) VALUES (?, ?, ?, ?, ?, ?)").run(id, a.vault, a.kid, ts, JSON.stringify(ids), hash);
  return { box: JSON.parse(a.box), read: { id, ts, hash } };
}
export function appRaven(req, body) {
  const a = app(req);
  if (!isBox(body.box) || body.box.ct.length > 20000) throw bad(400, "Bad raven.");
  const n = db.prepare("SELECT COUNT(*) n FROM ravens WHERE vault = ?").get(a.vault).n;
  if (n >= MAX_RAVENS) throw bad(429, "Too many ravens are waiting. The owner has to clear some first.");
  const id = uid();
  db.prepare("INSERT INTO ravens (id, vault, kid, box, ts) VALUES (?, ?, ?, ?, ?)").run(id, a.vault, a.kid, JSON.stringify(body.box), Date.now());
  return { ok: true, id };
}

// ---------- legacy ----------
export function putLegacy(id, token, body) {
  owner(id, token);
  if (body.remove) { db.prepare("DELETE FROM legacy WHERE vault = ?").run(id); return { ok: true, removed: true }; }
  const days = Math.round(Number(body.days));
  if (!isBox(body.box) || !(days >= 30 && days <= MAX_LEGACY_DAYS) || !isHex(body.lid || "", 32)) throw bad(400, "Bad legacy package.");
  db.prepare("INSERT INTO legacy (id, vault, box, days, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(vault) DO UPDATE SET id = excluded.id, box = excluded.box, days = excluded.days, created = excluded.created")
    .run(body.lid, id, JSON.stringify(body.box), days, Date.now());
  return { ok: true, id: body.lid, days };
}
/** the heir's view: sealed until the owner has been silent for `days`; then the encrypted package (the key is in the heir's link) */
export function getLegacy(lid) {
  if (!isHex(lid || "", 32)) throw bad(400, "Bad legacy link.");
  const L = db.prepare("SELECT l.*, v.seen FROM legacy l JOIN vaults v ON v.id = l.vault WHERE l.id = ?").get(lid);
  if (!L) throw bad(404, "No legacy package for this link (it may have been withdrawn).");
  const opens = L.seen + L.days * 864e5;
  if (Date.now() < opens) return { sealed: true, days: L.days, opensAfter: opens };
  return { sealed: false, box: JSON.parse(L.box) };
}

// ---------- hourly Runestones ----------
async function merkle(leaves) {
  let layer = leaves.slice();
  if (!layer.length) return H("");
  while (layer.length > 1) { const next = []; for (let i = 0; i < layer.length; i += 2) next.push(H(layer[i] + (layer[i + 1] ?? layer[i]))); layer = next; }
  return layer[0];
}
export async function sealAll() {
  const hour = Math.floor(Date.now() / 36e5) * 36e5;
  const vaults = db.prepare("SELECT DISTINCT vault FROM reads WHERE seal IS NULL AND ts < ?").all(hour).map((r) => r.vault);
  for (const v of vaults) {
    const entries = db.prepare("SELECT id, hash FROM reads WHERE vault = ? AND seal IS NULL AND ts < ? ORDER BY ts, id").all(v, hour);
    if (!entries.length) continue;
    const root = await merkle(entries.map((e) => e.hash));
    const prev = db.prepare("SELECT root FROM seals WHERE vault = ? ORDER BY ts DESC LIMIT 1").get(v)?.root || "0".repeat(64);
    const id = uid();
    db.exec("BEGIN");
    try {
    db.prepare("INSERT INTO seals (id, vault, hour, ts, root, prev, chain, entries) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, v, hour, Date.now(), root, prev, H(prev + root), JSON.stringify(entries.map((e) => e.id)));
    for (const e of entries) db.prepare("UPDATE reads SET seal = ? WHERE id = ?").run(id, e.id);
    db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  return vaults.length;
}
export const stats = () => ({ vaults: db.prepare("SELECT COUNT(*) n FROM vaults").get().n, reads: db.prepare("SELECT COUNT(*) n FROM reads").get().n, seals: db.prepare("SELECT COUNT(*) n FROM seals").get().n });
