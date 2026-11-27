// One command to fill in the launch details everywhere (site, docs, CLI, SDKs, packages, deploy files).
//   node tools/configure.cjs --domain ragnarok.example --github myorg/ragnarok-cloud --x myhandle \
//        --ca 0x… --burnpot 0x… --npm --pypi
// Every flag is optional; run it again whenever something new is known. Shows what changed.
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SKIP = new Set(["node_modules", ".git", "template", "tools", "artifacts", "cache", "data"]);
const STATE = path.join(ROOT, "tools", "launch.json");
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { domain: "ragnarokcloud.com", github: "ragnarok-cloud/ragnarok-cloud", x: "ragnarok_cloud" };
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : a), []));
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");
const bad = (m) => { console.error("✗ " + m); process.exit(2); };
if (args.domain && !/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(args.domain)) bad("--domain must look like example.com (no https://, no path)");
if (args.github && !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(args.github)) bad("--github must be owner/repo");
// owners that must never appear publicly, stored as sha256 of an 11-char name so the name itself is not in the repo
const BLOCKED = new Set(["b0eeced5d660bbc842a7852d8bf99084ff8d736c0c50c138908d9f2568b443fe"]);
const blocked = (s) => { s = s.toLowerCase(); for (let i = 0; i + 11 <= s.length; i++) if (BLOCKED.has(require("crypto").createHash("sha256").update(s.slice(i, i + 11)).digest("hex"))) return true; return false; };
if (args.github && blocked(args.github)) bad("that GitHub owner is not meant to be public for this project");
if (args.x && !/^@?[A-Za-z0-9_]{1,15}$/.test(args.x)) bad("--x must be an X handle");
for (const k of ["ca", "burnpot"]) if (args[k] && !isAddr(args[k])) bad(`--${k} must be a 0x address`);

const reps = [];
if (args.domain && args.domain.toLowerCase() !== st.domain) reps.push([st.domain, args.domain.toLowerCase()]);
if (args.github && args.github !== st.github) reps.push([st.github, args.github]);
if (args.x && args.x.replace(/^@/, "") !== st.x) reps.push(["x.com/" + st.x, "x.com/" + args.x.replace(/^@/, "")]);
let files = 0;
if (reps.length) (function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(js|mjs|cjs|json|md|html|py|toml|sh|service|txt)$|^Caddyfile$/.test(e.name)) continue;
    let s = fs.readFileSync(p, "utf8"), o = s;
    for (const [a, b] of reps) s = s.split(a).join(b);
    if (s !== o) { fs.writeFileSync(p, s); files++; console.log("  updated", path.relative(ROOT, p)); }
  }
})(ROOT);
if (args.domain) st.domain = args.domain.toLowerCase();
if (args.github) st.github = args.github;
if (args.x) st.x = args.x.replace(/^@/, "");

// the landing page: token, burn pot and Ragnarök Cloud links
const idx = path.join(ROOT, "web/index.html");
let h = fs.readFileSync(idx, "utf8"); const h0 = h;
if (args.ca) { h = h.replace(/address: '[^']*',(\s*\/\/ token contract)/, `address: '${args.ca}',$1`); st.ca = args.ca; }
if (args.burnpot) { h = h.replace(/burnPot: '[^']*',(\s*\/\/ burn pot)/, `burnPot: '${args.burnpot}',$1`); st.burnpot = args.burnpot; }
if (args.npm) st.npm = true;
if (args.pypi) st.pypi = true;
if (args.github) st.githubLive = true;
if (args.x) st.xLive = true;
const F = { docs: "/docs", fund: "/fund",
  github: st.githubLive ? `https://github.com/${st.github}` : "",
  npm: st.npm ? "https://www.npmjs.com/package/ragnarok-cloud" : "",
  x: st.xLive ? `https://x.com/${st.x}` : "" };
h = h.replace(/const FORGE=\{[^}]*\};/, `const FORGE={docs:'${F.docs}',github:'${F.github}',npm:'${F.npm}',x:'${F.x}',fund:'${F.fund}'};`);
const missing = ["github", "npm", "x"].filter((k) => !F[k]);
h = h.replace(/(<p class="note" id="fgNote">)[^<]*(<\/p>)/, `$1${missing.length ? "The " + missing.map((k) => ({ github: "GitHub", npm: "npm", x: "X" }[k])).join(", ").replace(/, ([^,]*)$/, " and $1") + " link" + (missing.length > 1 ? "s open" : " opens") + " at launch. Docs and funding work now." : ""}$2`);
if (h !== h0) { fs.writeFileSync(idx, h); console.log("  updated web/index.html (token / links)"); }
// the docs header: X icon live once the handle is real
const dp = path.join(ROOT, "web/docs/index.html");
let d = fs.readFileSync(dp, "utf8"); const d0 = d;
if (st.xLive) d = d.replace(/<span class="ico soon" role="img" aria-label="X account coming soon" title="X account coming soon">([\s\S]*?)<\/span>/, `<a class="ico" href="https://x.com/${st.x}" target="_blank" rel="noopener" aria-label="X" title="X">$1</a>`);
if (d !== d0) { fs.writeFileSync(dp, d); console.log("  updated web/docs/index.html (X link)"); }
fs.writeFileSync(STATE, JSON.stringify(st, null, 2) + "\n");
console.log(`done · ${files} files · domain ${st.domain} · api api.${st.domain} · github ${st.github}${st.githubLive ? "" : " (not live)"} · x @${st.x}${st.xLive ? "" : " (not live)"} · CA ${st.ca || "-"} · npm ${st.npm ? "live" : "-"} · pypi ${st.pypi ? "live" : "-"}`);
