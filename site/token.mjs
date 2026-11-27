// $RAGNAROK on Robinhood Chain, run from /panel with the owner's own wallet.
// The server never holds a key and never sends a transaction. It does three things:
//   1. keeps the CA, which only an owner wallet may set (OWNER_WALLETS in the environment, or the deployer of the CA already set),
//      proven by a signed sign-in message;
//   2. builds buy-and-burn transactions for a dollar amount: the wallet pays ETH and the Pons curve (or the Uniswap v4 pool after
//      graduation) sends every token it buys straight to 0x…dEaD in the same transaction; each one is simulated first;
//   3. logs burns only after checking the transaction on-chain (a Transfer of the CA to 0x…dEaD or 0x0 in a successful tx).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ethers } from "ethers";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("./data/token/", import.meta.url));
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return d; } };
const write = (f, v) => { const p = path.join(DIR, f), tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v, null, 1), { mode: 0o600 }); fs.renameSync(tmp, p); };
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

const RPC = (process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com").split(",")[0].trim();
const provider = new ethers.JsonRpcProvider(RPC, 4663, { staticNetwork: true, cacheTimeout: -1 });
export const CHAIN = { id: 4663, name: "Robinhood Chain", rpc: "https://rpc.mainnet.chain.robinhood.com", explorer: "https://robinhoodchain.blockscout.com" };
const FACTORY = "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e", HOOK = "0xE5e702641Ea86F4ae6cC3cDaeD2B886f976Be044";
const ROUTER = "0x8876789976dEcBfCbBbe364623C63652db8C0904", POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
export const DEAD = "0x000000000000000000000000000000000000dEaD";
const ZERO = ethers.ZeroAddress, POOL_CREATED = 2, SLIPPAGE_BPS = 500n;
const MAX_USD = Number(process.env.BURN_MAX_USD || 5000);
const FACTORY_ABI = ["function getLaunchedToken(address token) view returns (tuple(address token, address curve, address deployer, address creatorFeeRecipient, address pairToken, uint256 graduationThreshold, uint24 poolFee, int24 tickSpacing, uint16 creatorTaxBps, bool buybackEnabled, uint8 phase, uint256 sweptQuote, uint256 sweptTokens, uint256 sweptAt, bool exists))"];
const CURVE = new ethers.Interface(["function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) payable returns (uint256)", "function getReserves() view returns (uint256 quoteReserve, uint256 tokenReserve)"]);
const ERC20 = ["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)", "function symbol() view returns (string)", "function decimals() view returns (uint8)"];
const ROUTER_IF = new ethers.Interface(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const TRANSFER = ethers.id("Transfer(address,address,uint256)");
const coder = ethers.AbiCoder.defaultAbiCoder();
const lc = (a) => String(a || "").toLowerCase();
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));

/** Retries a read: the public RPC answers bursts with 429. */
async function again(fn, tries = 5) {
  for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= tries - 1) throw e; await new Promise((r) => setTimeout(r, 400 * (i + 1))); } }
}

// ---------- token settings ----------
export const config = () => ({ ca: "", symbol: "RAGNAROK", ...read("token.json", {}) });
const launchCache = new Map();
export async function launchOf(token) {
  const k = lc(token), c = launchCache.get(k);
  if (c && Date.now() - c.at < 30_000) return c.v;
  const l = await again(() => new ethers.Contract(FACTORY, FACTORY_ABI, provider).getLaunchedToken(token));
  const v = l?.exists ? { curve: l.curve, deployer: lc(l.deployer), pairToken: l.pairToken, phase: Number(l.phase), creatorTaxBps: BigInt(l.creatorTaxBps),
    pool: { fee: Number(l.poolFee), tickSpacing: Number(l.tickSpacing), hooks: HOOK } } : null;
  launchCache.set(k, { at: Date.now(), v }); return v;
}

// ---------- owners and sign-in ----------
const envOwners = () => (process.env.OWNER_WALLETS || "").split(",").map((s) => lc(s.trim())).filter((a) => /^0x[0-9a-f]{40}$/.test(a));
export async function owners() {
  const list = new Set(envOwners()), ca = config().ca;
  if (ca) { const l = await launchOf(ca).catch(() => null); if (l?.deployer) list.add(l.deployer); }
  return [...list];
}
export const isOwner = async (w) => !!w && (await owners()).includes(lc(w));

const nonces = new Map();
const SESSIONS = () => read("sessions.json", {});
const hashT = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
export function nonce(wallet) {
  if (!isAddr(wallet)) throw bad("Connect a wallet first.");
  const n = crypto.randomBytes(16).toString("hex"), w = lc(wallet);
  const message = `Sign in to the Ragnarök owner panel.\n\nWallet: ${w}\nNonce: ${n}\nIssued: ${new Date().toISOString()}\n\nThis signature is free and sends nothing.`;
  for (const [k, v] of nonces) if (v.exp < Date.now()) nonces.delete(k);
  if (nonces.size > 5000) nonces.clear();
  nonces.set(n, { wallet: w, message, exp: Date.now() + 5 * 60_000 });
  return { nonce: n, message };
}
/** Checks the signature; returns a session token (stored hashed) for an owner wallet. */
export async function verify(wallet, n, signature) {
  const rec = nonces.get(String(n || "")); nonces.delete(String(n || ""));
  if (!rec || rec.exp < Date.now() || rec.wallet !== lc(wallet)) throw bad("The sign-in expired. Try again.", 401);
  let who; try { who = lc(ethers.verifyMessage(rec.message, String(signature || ""))); } catch { throw bad("That signature does not check out.", 401); }
  if (who !== rec.wallet) throw bad("That signature is from a different wallet.", 401);
  if (!(await isOwner(who))) throw bad(envOwners().length || config().ca ? "This wallet is not an owner of the panel." : "No owner wallet is set yet. Ask the operator to add yours.", 403);
  const t = crypto.randomBytes(32).toString("hex"), s = SESSIONS(), now = Date.now();
  for (const k of Object.keys(s)) if (s[k].exp < now) delete s[k];
  s[hashT(t)] = { wallet: who, exp: now + 30 * 864e5 }; write("sessions.json", s);
  return { token: t, wallet: who };
}
export async function session(token) {
  if (!token) return null;
  const s = SESSIONS()[hashT(token)];
  if (!s || s.exp < Date.now()) return null;
  return (await isOwner(s.wallet)) ? s.wallet : null;   // an owner removed later loses the session
}
export function logout(token) { const s = SESSIONS(); delete s[hashT(token)]; write("sessions.json", s); }

/** Owner only: sets the CA shown everywhere on the site. Must be a native-ETH Pons launch. */
export async function setCa(ca, wallet) {
  if (!(await isOwner(wallet))) throw bad("Only an owner wallet can set the CA.", 403);
  if (!isAddr(String(ca || "").trim())) throw bad("Paste the 0x… contract address (42 characters).");
  ca = ethers.getAddress(String(ca).trim());
  const l = await launchOf(ca);
  if (!l) throw bad("The Pons factory has no launch at that address. Check the CA.");
  if (l.pairToken !== ZERO) throw bad("Only native-ETH Pons launches are supported.");
  let symbol = "RAGNAROK"; try { symbol = String(await again(() => new ethers.Contract(ca, ERC20, provider).symbol())).replace(/^\$/, "").slice(0, 16); } catch {}
  write("token.json", { ...config(), ca, symbol, setBy: lc(wallet), setAt: new Date().toISOString() });
  cache = null;
  return { ca, symbol, deployer: l.deployer };
}

// ---------- prices ----------
let ethUsdCache = { at: 0, v: 0 };
export async function ethUsd() {
  if (Date.now() - ethUsdCache.at < 60_000 && ethUsdCache.v) return ethUsdCache.v;
  for (const [url, pick] of [["https://api.coinbase.com/v2/prices/ETH-USD/spot", (j) => +j.data.amount], ["https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd", (j) => +j.ethereum.usd]]) {
    try { const v = pick(await (await fetch(url, { signal: AbortSignal.timeout(6000) })).json()); if (v > 0) { ethUsdCache = { at: Date.now(), v }; return v; } } catch {}
  }
  if (ethUsdCache.v) return ethUsdCache.v;
  throw bad("Could not read the ETH price. Try again in a minute.", 503);
}
const poolId = (token, k) => ethers.keccak256(coder.encode(["address", "address", "uint24", "int24", "address"], [ZERO, token, k.fee, k.tickSpacing, k.hooks]));
async function priceEth(token, l) {
  if (l.phase === POOL_CREATED) {
    const m = new ethers.Contract(POOL_MANAGER, ["function extsload(bytes32 slot) view returns (bytes32)"], provider);
    const slot = BigInt(ethers.keccak256(coder.encode(["bytes32", "uint256"], [poolId(token, l.pool), 6n])));
    const P = BigInt(await again(() => m.extsload(ethers.toBeHex(slot, 32)))) & ((1n << 160n) - 1n);
    if (!P) return null;
    return 1 / (Number(P) / 2 ** 96) ** 2;
  }
  const [qr, tr] = await again(() => new ethers.Contract(l.curve, CURVE, provider).getReserves());
  return Number(ethers.formatEther(qr)) / Number(ethers.formatUnits(tr, 18));
}

// ---------- buy & burn ----------
function buildTx(token, l, value, min) {
  if (l.phase === POOL_CREATED) {
    const key = [ZERO, token, l.pool.fee, l.pool.tickSpacing, l.pool.hooks];
    const swap = coder.encode(["tuple(tuple(address,address,uint24,int24,address),bool,uint128,uint128,bytes)"], [[key, true, value, min, "0x"]]);
    // SWAP_EXACT_IN_SINGLE, SETTLE_ALL (pay ETH), TAKE (all bought tokens to 0x…dEaD)
    const input = coder.encode(["bytes", "bytes[]"], ["0x060c0e", [swap, coder.encode(["address", "uint256"], [ZERO, value]), coder.encode(["address", "address", "uint256"], [token, DEAD, 0n])]]);
    return { to: ROUTER, value, data: ROUTER_IF.encodeFunctionData("execute", ["0x10", [input], Math.floor(Date.now() / 1000) + 600]) };
  }
  return { to: l.curve, value, data: CURVE.encodeFunctionData("buy", [value, min, DEAD]) };
}
/** Runs the transaction on the latest block without sending it; returns how many tokens reached 0x…dEaD. */
async function simulate(from, tx, token) {
  const call = { from, to: tx.to, data: tx.data, value: "0x" + tx.value.toString(16) };
  const r = await again(() => provider.send("eth_simulateV1", [{ blockStateCalls: [{ stateOverrides: { [from]: { balance: "0x" + (tx.value + 10n ** 18n).toString(16) } }, calls: [call] }] }, "latest"]), 3);
  const c = r?.[0]?.calls?.[0];
  if (!c || c.status !== "0x1") throw bad("The swap would fail right now" + (c?.error?.message ? ": " + String(c.error.message).slice(0, 160) : "."));
  let out = 0n;
  for (const g of c.logs || []) if (lc(g.address) === lc(token) && g.topics[0] === TRANSFER && lc(g.topics[2]).endsWith(DEAD.slice(2).toLowerCase())) out += BigInt(g.data);
  if (!out) throw bad("The simulation sent no tokens to 0x…dEaD, so nothing would burn.");
  return { out, gas: BigInt(c.gasUsed) };
}
export async function quote(usdRaw, wallet) {
  const { ca, symbol } = config();
  if (!ca) throw bad("Post the CA first.");
  const usd = Number(String(usdRaw ?? "").replace(/^\$/, ""));
  if (!(usd > 0)) throw bad("Enter an amount in dollars.");
  if (usd > MAX_USD) throw bad(`At most $${MAX_USD} per buy & burn.`);
  const from = isAddr(wallet) ? ethers.getAddress(wallet) : "0x00000000000000000000000000000000000AbC01";
  const l = await launchOf(ca);
  if (!l) throw bad("The Pons factory has no launch for this CA.");
  if (l.phase !== 0 && l.phase !== POOL_CREATED) throw bad(`$${symbol} is moving from the curve to its pool right now. Try again in a minute.`, 409);
  const price = await ethUsd(), value = ethers.parseEther((usd / price).toFixed(18));
  const { out } = await simulate(from, buildTx(ca, l, value, 0n), ca);
  const min = (out * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  const tx = buildTx(ca, l, value, min);
  const { gas } = await simulate(from, tx, ca);
  return { usd, ethUsd: price, eth: Number(ethers.formatEther(value)), tokens: Number(ethers.formatUnits(out, 18)), minTokens: Number(ethers.formatUnits(min, 18)), symbol,
    path: l.phase === POOL_CREATED ? "Uniswap v4" : "Pons curve",
    tx: { to: tx.to, value: "0x" + tx.value.toString(16), data: tx.data, gas: "0x" + ((gas * 13n) / 10n + 20_000n).toString(16) } };
}

// ---------- burn log ----------
const burns = () => read("burns.json", []);
/** Logs a burn after checking it on-chain. Anyone may submit a hash; only real burns of the CA are kept. */
export async function recordBurn(hash) {
  const { ca } = config();
  if (!ca) throw bad("The CA is not set yet.");
  hash = lc(String(hash || "").trim());
  if (!/^0x[0-9a-f]{64}$/.test(hash)) throw bad("That is not a transaction hash.");
  const have = burns().find((b) => b.tx === hash); if (have) return have;
  let r = null;
  for (let i = 0; i < 8 && !r; i++) { r = await provider.getTransactionReceipt(hash).catch(() => null); if (!r) await new Promise((s) => setTimeout(s, 2500)); }
  if (!r) throw bad("Transaction not found yet. Try again in a few seconds.", 404);
  if (r.status !== 1) throw bad("That transaction failed on-chain.");
  let amount = 0n;
  for (const g of r.logs) {
    if (lc(g.address) !== lc(ca) || g.topics[0] !== TRANSFER || g.topics.length !== 3) continue;
    const to = "0x" + g.topics[2].slice(26).toLowerCase();
    if (to === lc(DEAD) || to === ZERO) amount += BigInt(g.data);
  }
  if (!amount) throw bad("No $" + config().symbol + " went to 0x…dEaD in that transaction.");
  const [tx, block, l] = await Promise.all([again(() => provider.getTransaction(hash)), again(() => provider.getBlock(r.blockNumber)), launchOf(ca).catch(() => null)]);
  const from = lc(tx.from), paid = tx.value || 0n;
  const kind = paid > 0n && (lc(tx.to) === lc(ROUTER) || lc(tx.to) === lc(l?.curve)) ? "buyback" : l && from === l.deployer ? "dev" : "burn";
  const price = kind === "buyback" ? await ethUsd().catch(() => null) : null;
  const rec = { tx: hash, kind, wallet: from, amount: ethers.formatUnits(amount, 18), eth: kind === "buyback" ? ethers.formatEther(paid) : null,
    usd: price ? +(Number(ethers.formatEther(paid)) * price).toFixed(2) : null, block: r.blockNumber, t: new Date(Number(block?.timestamp || 0) * 1000 || Date.now()).toISOString() };
  const all = burns().filter((b) => b.tx !== hash); all.push(rec); all.sort((a, b) => b.block - a.block); write("burns.json", all.slice(0, 1000));
  cache = null;
  return rec;
}

// ---------- what the site shows ----------
let cache = null;
export async function publicView() {
  if (cache && Date.now() - cache.at < 20_000) return cache.v;
  const { ca, symbol } = config();
  let v = { live: false, symbol };
  if (ca) {
    const erc = new ethers.Contract(ca, ERC20, provider), l = await launchOf(ca).catch(() => null);
    const [supply, dead, zero, devBal, pe, eu] = await Promise.all([
      again(() => erc.totalSupply()).catch(() => null), again(() => erc.balanceOf(DEAD)).catch(() => null), again(() => erc.balanceOf(ZERO)).catch(() => 0n),
      l?.deployer ? again(() => erc.balanceOf(l.deployer)).catch(() => null) : null, l ? priceEth(ca, l).catch(() => null) : null, ethUsd().catch(() => null)]);
    const f = (x) => (x == null ? null : Number(ethers.formatUnits(x, 18)));
    const burned = dead == null ? null : f(dead) + f(zero || 0n), total = supply == null ? null : f(supply) + f(zero || 0n);
    const all = burns(), buys = all.filter((b) => b.kind === "buyback"), devs = all.filter((b) => b.kind === "dev");
    const sum = (xs, k) => xs.reduce((a, b) => a + Number(b[k] || 0), 0);
    v = { live: true, ca, symbol, buy: `https://ponsfamily.com/launchpad/${ca}`, explorer: CHAIN.explorer, phase: l ? (l.phase === POOL_CREATED ? "pool" : l.phase === 0 ? "curve" : "migrating") : null,
      priceUsd: pe && eu ? pe * eu : null, ethUsd: eu, totalSupply: total, burned, burnedPct: burned != null && total ? (burned / total) * 100 : null,
      deployer: l?.deployer || null, devBalance: f(devBal), devBurnedAll: devBal === 0n && devs.length > 0,
      totals: { buybacks: buys.length, buybackUsd: +sum(buys, "usd").toFixed(2), buybackEth: +sum(buys, "eth").toFixed(6), buybackTokens: sum(buys, "amount"), devTokens: sum(devs, "amount"), burns: all.length },
      burns: all.slice(0, 30) };
  }
  cache = { at: Date.now(), v }; return v;
}
