// One-time rebrand of the Chronark fork (MIT) to Ragnarok Forge. LICENSE keeps the original notice (MIT requires it).
// Domain / GitHub / X are placeholders until the user picks them: grep for ragnarokforge.xyz and ragnarokforge/ to swap.
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SKIP = new Set(["node_modules", ".git", "tools"]);
const MAP = [
  ["chronarklabs/chronark", "ragnarokforge/ragnarok-forge"],
  ["chronarkcloud.com", "ragnarokforge.xyz"],
  ["Chronarkcloud", "ragnarokforge"],
  ["Chronark Labs", "Ragnarok Forge"],
  ["npx chronark", "npx ragnarok-forge"],
  ["install -g chronark", "install -g ragnarok-forge"],
  ['"name": "chronark"', '"name": "ragnarok-forge"'],
  ['from "chronark"', 'from "ragnarok-forge"'],
  ["bin/chronark.js", "bin/ragnarok.js"],
  ["chronark.service", "ragnarok.service"],
  ["ChronarkVault", "RagnarokVault"],
  ["$CHRONARK", "$RAGNAROK"],
  ["CHRONARK", "RAGNAROK"],
  ["Chronark Cloud", "the Forge"],
  ["Chronark", "Ragnarok"],
  ["chronark", "ragnarok"],
];
let files = 0, hits = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (e.name === "LICENSE" || !/\.(js|mjs|cjs|json|md|html|sol|sh|service|txt|yml|yaml)$|^Caddyfile$|^\.gitignore$/.test(e.name)) continue;
    let s = fs.readFileSync(p, "utf8"), o = s;
    for (const [a, b] of MAP) { const n = s.split(a).length - 1; if (n) { hits += n; s = s.split(a).join(b); } }
    if (s !== o) { fs.writeFileSync(p, s); files++; }
  }
})(ROOT);
const mv = (a, b) => { const A = path.join(ROOT, a), B = path.join(ROOT, b); if (fs.existsSync(A)) fs.renameSync(A, B); };
mv("bin/chronark.js", "bin/ragnarok.js");
mv("contracts/contracts/ChronarkVault.sol", "contracts/contracts/RagnarokVault.sol");
mv("deploy/chronark.service", "deploy/ragnarok.service");
const lic = path.join(ROOT, "LICENSE"); let L = fs.readFileSync(lic, "utf8");
if (!L.includes("Ragnarok Forge")) L = L.replace(/(Copyright \(c\) 2026 Chronark Labs)/, "$1\nCopyright (c) 2026 Ragnarok Forge"), fs.writeFileSync(lic, L);
console.log({ files, hits });
