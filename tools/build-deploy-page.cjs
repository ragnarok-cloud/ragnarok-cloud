// Puts the compiled RagnarokVault bytecode into site/deploy.html (run after `cd contracts && npx hardhat compile`)
// and adds the /deploy route to site/server.mjs.
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const art = JSON.parse(fs.readFileSync(path.join(ROOT, "contracts/artifacts/contracts/RagnarokVault.sol/RagnarokVault.json"), "utf8"));
if (!/^0x[0-9a-f]+$/.test(art.bytecode) || art.bytecode.length < 200) throw new Error("no bytecode: compile first");
const page = path.join(ROOT, "site/deploy.html");
let s = fs.readFileSync(page, "utf8");
const json = JSON.stringify({ contract: "RagnarokVault", solc: "0.8.24", bytecode: art.bytecode });
s = s.replace(/<script id="artifact" type="application\/json">[\s\S]*?<\/script>/, `<script id="artifact" type="application/json">${json}</script>`);
fs.writeFileSync(page, s);
const srv = path.join(ROOT, "site/server.mjs");
let v = fs.readFileSync(srv, "utf8");
if (!v.includes("DEPLOY =")) {
  const R = (a, b) => { if (!v.includes(a)) throw new Error("server: " + a.slice(0, 60)); v = v.replace(a, b); };
  R(`LEGACY = fileURLToPath(new URL("./legacy.html", import.meta.url));`, `LEGACY = fileURLToPath(new URL("./legacy.html", import.meta.url)), DEPLOY = fileURLToPath(new URL("./deploy.html", import.meta.url));`);
  R(`p === "/legacy" ? LEGACY :`, `p === "/legacy" ? LEGACY : p === "/deploy" ? DEPLOY :`);
  R(`f !== LEGACY &&`, `f !== LEGACY && f !== DEPLOY &&`);
  fs.writeFileSync(srv, v);
}
console.log("deploy page built, bytecode", art.bytecode.length / 2 - 1, "bytes");
