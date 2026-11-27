// Ledger: accounts, held funds and sessions in SQLite (node:sqlite). All money is integer micro-USDG.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openLedger(file) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, pub TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS credits (
      n INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, worker TEXT NOT NULL, rate INTEGER NOT NULL, budget INTEGER NOT NULL,
      opened INTEGER NOT NULL, closed INTEGER, seconds INTEGER, paid INTEGER, status TEXT NOT NULL, receipt TEXT);
    CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account, status);
    CREATE TABLE IF NOT EXISTS deposits (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, sender TEXT NOT NULL, amount INTEGER NOT NULL, tx TEXT NOT NULL, block INTEGER NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trials (account TEXT PRIMARY KEY, ip TEXT NOT NULL, amount INTEGER NOT NULL, at INTEGER NOT NULL, session TEXT);
  `);
  const q = {
    get: db.prepare("SELECT * FROM accounts WHERE id = ?"),
    ins: db.prepare("INSERT OR IGNORE INTO accounts (id, pub, created) VALUES (?, ?, ?)"),
    setPub: db.prepare("UPDATE accounts SET pub = ? WHERE id = ? AND pub = ''"),
    credit: db.prepare("UPDATE accounts SET balance = balance + ? WHERE id = ?"),
    creditLog: db.prepare("INSERT INTO credits (account, amount, note, at) VALUES (?, ?, ?, ?)"),
    hold: db.prepare("UPDATE accounts SET balance = balance - ?, held = held + ? WHERE id = ? AND balance >= ?"),
    release: db.prepare("UPDATE accounts SET balance = balance + ?, held = held - ? WHERE id = ?"),
    sIns: db.prepare("INSERT INTO sessions (id, account, worker, rate, budget, opened, status) VALUES (?, ?, ?, ?, ?, ?, 'open')"),
    sGet: db.prepare("SELECT * FROM sessions WHERE id = ?"),
    sOpen: db.prepare("SELECT * FROM sessions WHERE status = 'open'"),
    sCount: db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE account = ? AND status = 'open'"),
    sClose: db.prepare("UPDATE sessions SET closed = ?, seconds = ?, paid = ?, status = ?, receipt = ? WHERE id = ? AND status = 'open'"),
    dGet: db.prepare("SELECT 1 FROM deposits WHERE id = ?"),
    dIns: db.prepare("INSERT INTO deposits (id, account, sender, amount, tx, block, at) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    dList: db.prepare("SELECT amount, tx, block, at FROM deposits WHERE account = ? ORDER BY block DESC LIMIT ?"),
    mGet: db.prepare("SELECT v FROM meta WHERE k = ?"),
    mSet: db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v"),
    tGet: db.prepare("SELECT 1 FROM trials WHERE account = ?"),
    tIp: db.prepare("SELECT COUNT(*) AS n FROM trials WHERE ip = ? AND at > ?"),
    tAll: db.prepare("SELECT COUNT(*) AS n FROM trials WHERE at > ?"),
    tIns: db.prepare("INSERT INTO trials (account, ip, amount, at) VALUES (?, ?, ?, ?)"),
    tSes: db.prepare("UPDATE trials SET session = ? WHERE account = ? AND session IS NULL"),
    tPub: db.prepare("SELECT s.receipt FROM trials t JOIN sessions s ON s.id = t.session WHERE s.receipt IS NOT NULL ORDER BY s.closed DESC LIMIT ?"),
    tStats: db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(s.seconds), 0) AS sec FROM trials t JOIN sessions s ON s.id = t.session WHERE s.receipt IS NOT NULL"),
    sList: db.prepare("SELECT id, worker, opened, closed, seconds, paid, status FROM sessions WHERE account = ? ORDER BY opened DESC LIMIT ?"),
  };
  const tx_ = (fn) => { db.exec("BEGIN IMMEDIATE"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  const big = (r) => r && { ...r, balance: BigInt(r.balance), held: BigInt(r.held) };

  return {
    account: (id) => big(q.get.get(id)),
    ensure: (id, pub) => { q.ins.run(id, pub, Date.now()); if (pub) q.setPub.run(pub, id); return big(q.get.get(id)); },
    credit(id, amount, note = "") {
      return tx_(() => {
        if (!/^0x[0-9a-f]{40}$/.test(id)) throw new Error("account must be 0x followed by 40 lowercase hex characters");
        q.ins.run(id, "", Date.now());
        q.credit.run(amount, id); q.creditLog.run(id, amount, note, Date.now());
        return big(q.get.get(id));
      });
    },
    // Moves `budget` from balance to held and records the session, or throws if the balance is short.
    openSession({ id, account, worker, rate, budget, opened }) {
      return tx_(() => {
        if (q.hold.run(budget, budget, account, budget).changes !== 1) throw Object.assign(new Error("balance too low for that budget"), { status: 402 });
        q.sIns.run(id, account, worker, rate, budget, opened);
        return q.sGet.get(id);
      });
    },
    // Releases the hold, keeps `paid`, refunds the rest. Idempotent: a closed session is returned unchanged.
    closeSession(id, { closed, seconds, paid, status, receipt }) {
      return tx_(() => {
        const s = q.sGet.get(id);
        if (!s || s.status !== "open") return s;
        const budget = BigInt(s.budget);
        q.release.run(budget - paid, budget, s.account);
        q.sClose.run(closed, seconds, paid, status, receipt, id);
        return q.sGet.get(id);
      });
    },
    // An on-chain deposit, credited once per (tx, log index) even if the watcher sees it again.
    deposit({ id, account, sender, amount, tx, block }) {
      return tx_(() => {
        if (q.dGet.get(id)) return false;
        q.ins.run(account, "", Date.now());
        q.credit.run(amount, account);
        q.dIns.run(id, account, sender, amount, tx, block, Date.now());
        q.creditLog.run(account, amount, "deposit " + tx, Date.now());
        return true;
      });
    },
    // A one-time free credit so anyone can try the public node. Its session receipt is published as public proof.
    grantTrial(id, ip, amount, { perIpDay = 3, perDay = 300 } = {}) {
      return tx_(() => {
        if (q.tGet.get(id)) return false;
        const since = Date.now() - 864e5;
        if (q.tIp.get(ip, since).n >= perIpDay || q.tAll.get(since).n >= perDay) return false;
        q.ins.run(id, "", Date.now());
        q.tIns.run(id, ip, amount, Date.now());
        q.credit.run(amount, id); q.creditLog.run(id, amount, "free trial", Date.now());
        return true;
      });
    },
    trialSession: (id, session) => q.tSes.run(session, id),
    trialReceipts: (limit = 20) => q.tPub.all(limit).map((r) => JSON.parse(r.receipt)),
    trialStats: () => q.tStats.get(),
    deposits: (account, limit = 10) => q.dList.all(account, limit),
    meta: (k) => q.mGet.get(k)?.v ?? null,
    setMeta: (k, v) => q.mSet.run(k, String(v)),
    session: (id) => q.sGet.get(id),
    openSessions: () => q.sOpen.all(),
    countOpen: (account) => q.sCount.get(account).n,
    sessions: (account, limit = 20) => q.sList.all(account, limit),
    close: () => db.close(),
  };
}
