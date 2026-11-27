// Makes the Forge section say what the Forge really does (and adds the real ubuntu worker). Idempotent.
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (f, reps) => {
  const file = path.join(ROOT, f); let s = fs.readFileSync(file, "utf8");
  for (const [a, b] of reps) { if (s.includes(b) && !s.includes(a)) continue; if (!s.includes(a)) throw new Error(f + ": " + a.slice(0, 70)); s = s.split(a).join(b); }
  fs.writeFileSync(file, s);
};
P("server/runner.js", [
  ['export const DEFAULT_IMAGES = { python: "python:3.12-slim", node: "node:22-slim", shell: "alpine:3.20" };', 'export const DEFAULT_IMAGES = { python: "python:3.12-slim", node: "node:22-slim", shell: "alpine:3.20", ubuntu: "ubuntu:24.04" };'],
  ['export function processRunner({ workers = ["shell", "node", "python"] } = {}) {', 'export function processRunner({ workers = ["shell", "node", "python", "ubuntu"] } = {}) {'],
]);
P("src/mcp.js", [
  ['enum: ["shell", "python", "node"], description: "Image: shell (Alpine), python (3.12) or node (22). Default shell.', 'enum: ["shell", "python", "node", "ubuntu"], description: "Image: shell (Alpine 3.20), python (3.12), node (22) or ubuntu (24.04). Default shell.'],
  ['["shell", "python", "node"].includes(a.worker)', '["shell", "python", "node", "ubuntu"].includes(a.worker)'],
]);
P("bin/ragnarok.js", [["[--worker shell|python|node]", "[--worker shell|python|node|ubuntu]"]]);
P("web/index.html", [
  ["your agents rent sandboxes, browsers and other agents. They pay only for the seconds they burn, with small signed vouchers, and every session ends in a sealed receipt.",
   "your agents rent sandboxes by the second: shell, Python, Node or Ubuntu, locked down and wiped when the budget runs out. Every request is signed by the agent's own key, and every session ends in a sealed receipt."],
  ["<h3>Pay by the second</h3><p>A voucher is signed every few seconds, off-chain. No gas per tick, no minimum, nothing for idle time.</p>",
   "<h3>Pay by the second</h3><p>A session holds its budget from your balance and pays per started second. No gas per tick; what you did not use comes straight back.</p>"],
  ["<h3>No account, no API key</h3><p>The wallet that signs the vouchers is the credential. Agents connect over HTTP or MCP.</p>",
   "<h3>No account, no API key</h3><p>The ed25519 key on your machine is the account and signs every request. Agents connect over the CLI, Python, HTTP or MCP.</p>"],
  ["<h4>Choose a worker</h4><p>Pick a sandbox, browser or agent from the hall, or list your own.</p>", "<h4>Choose a worker</h4><p>Pick a shell, Python, Node or Ubuntu sandbox from the hall.</p>"],
  ["<h4>Run and sign</h4><p>The agent works and signs a voucher as each second passes.</p>", "<h4>Run and meter</h4><p>The agent runs its commands; the node meters every second the sandbox is up.</p>"],
  ["<h3>The Kernel</h3><p>Each session boots its own microVM and is wiped the moment the vouchers stop.</p>", "<h3>The Kernel</h3><p>Each session gets its own container: no network, read-only root, capped memory, CPU and processes. It is wiped when the session ends.</p>"],
  ["<h3>Voucher channels</h3><p>One deposit, any number of off-chain vouchers, one settlement on Robinhood Chain.</p>", "<h3>One deposit, many sessions</h3><p>Deposit USDG once on Robinhood Chain. Every session draws from that balance, with no gas per second.</p>"],
  ["<h3>One-file SDK</h3><p>CLI, MCP server and signer in a single file, ready for Claude, Cursor and other agents.</p>", "<h3>One package, no dependencies</h3><p>CLI, MCP server and signer in one npm package, plus a Python SDK. Ready for Claude, Cursor and other agents.</p>"],
  ["<h3>Built for agents</h3><p>No sign-up and no API key. The signing wallet is the credential, over plain HTTP or MCP.</p>", "<h3>Built for agents</h3><p>No sign-up and no API key. The signing key is the credential, over plain HTTP or MCP.</p>"],
  [`const W=[['ᚦ','Python Sandbox','Python 3.12 with pip, a clean disk and network on request.','0.00040'],
 ['ᚾ','Node Sandbox','Node 22 and Bun, for builds, scripts and quick servers.','0.00040'],
 ['ᚱ','Headless Browser','A real Chromium the agent can drive, read and screenshot.','0.00060'],
 ['ᚢ','Ubuntu Box','A full Linux machine for anything that needs root.','0.00080'],
 ['ᚨ','Research Agent','Another agent for hire: it searches, reads and reports back.','0.00120']];`,
   `const W=[['ᚦ','Python Sandbox','Python 3.12 on a clean /work. Worker: python.','0.00040'],
 ['ᚾ','Node Sandbox','Node 22 for builds, scripts and tests. Worker: node.','0.00040'],
 ['ᛋ','Shell','Alpine 3.20 with sh, for quick commands and pipelines. Worker: shell.','0.00040'],
 ['ᚢ','Ubuntu Box','Ubuntu 24.04 with bash and the usual tools. Worker: ubuntu.','0.00040']];`],
  [`<b>List your worker</b><small>Run your own sandbox, browser or agent on the Forge and earn for every second it is rented.</small>`,
   `<b>Run your own node</b><small>One install script turns your own server into a Forge node, with your own rate and your own vault.</small>`],
  [`return [['session','"fs_'+hex(4)+'"'],['worker','"python-sandbox"'],['seconds',sec],['paid','"'+paid+' USDG"'],['refund','"'+ref+' USDG"'],['output_hash','"0x'+hex(16)+'…"'],['node','"eitri-03"'],['signature','"0x'+hex(20)+'…"']]`,
   `return [['session','"0x'+hex(4)+'…'+hex(2)+'"'],['worker','"python"'],['seconds',sec],['paid','"'+paid+' USDG"'],['refund','"'+ref+' USDG"'],['status','"completed"'],['settlement','"ledger"'],['output','"sha256:'+hex(8)+'…"'],['node','{ "id": "0x'+hex(4)+'…" }'],['sig','"'+btoa(hex(9)).slice(0,16)+'…"']]`],
  ["(k==='signature'?", "(k==='sig'?"],
  [`const script=[['p','$ forge open python-sandbox'],['d','  deposit   2.000000 USDG  (vault)'],['d','  session   fs_'+hex(4)+'  ·  node eitri-03'],['p','$ forge run "python train.py"'],['d','  ▸ voucher #1   0.0004'],['d','  ▸ voucher #2   0.0008'],['d','  ▸ voucher #3   0.0012   …'],['p','$ forge stop'],['ok','  ✓ settled 412 s · paid 0.164800 · refund 1.835200'],['ok','  ✓ receipt sealed · signature valid']];`,
   `const script=[['p','$ ragnarok run --cloud --worker python --budget 2.00 -- python train.py'],['ok','✓ session opened   0x'+hex(2)+'…'+hex(2)],['d','  rate 0.0004 USDG/s · budget 2.00 USDG · worker python'],['d','  epoch 1/3  loss 0.412'],['d','  epoch 3/3  loss 0.118'],['d','⧗ metered   412s  ████████████  0.1648 USDG'],['ok','✓ receipt signed   ~/.ragnarok/receipts/0x'+hex(2)+'….json'],['ok','✓ settled 0.1648 USDG · refund 1.8352 USDG (ledger)'],['p','$ ragnarok verify 0x'+hex(2)+'…'],['ok','✓ signature valid']];`],
]);
// code tabs: the real Python SDK, CLI and MCP config
const f = path.join(ROOT, "web/index.html"); let s = fs.readFileSync(f, "utf8");
const a = s.indexOf("const C={py:"), b = s.indexOf("const code=$('fgCode')");
if (a < 0 || b < 0) throw new Error("code tabs not found");
const C = `const C={py:'<span class="c"># pip install ragnarok-forge</span>\\nfrom ragnarok_forge import Forge\\n\\nforge = Forge()  <span class="c"># key: ~/.ragnarok/node.key</span>\\nwith forge.open(<span class="s">"python"</span>, budget=<span class="s">"2.00"</span>) as s:\\n    print(s.run(<span class="s">"python train.py"</span>).stdout)\\n\\nr = s.receipt  <span class="c"># signed by the node, verified</span>\\nprint(r[<span class="s">"seconds"</span>], r[<span class="s">"paid"</span>], r[<span class="s">"refund"</span>])',
cli:'<span class="c"># your account id + a link to fund it</span>\\n$ npx ragnarok-forge fund\\n$ export RAGNAROK_CLOUD=https://api.ragnarokforge.xyz\\n$ ragnarok run --worker python --budget 2.00 -- python train.py\\n<span class="c">✓ settled 0.1648 USDG · refund 1.8352 USDG</span>\\n$ ragnarok verify 0x7f3a…\\n<span class="c">✓ signature valid</span>',
mcp:'{\\n  "mcpServers": {\\n    "forge": {\\n      "command": "npx",\\n      "args": [<span class="s">"-y"</span>, <span class="s">"ragnarok-forge"</span>, <span class="s">"mcp"</span>],\\n      "env": { "RAGNAROK_CLOUD": <span class="s">"https://api.ragnarokforge.xyz"</span> }\\n    }\\n  }\\n}'};
`;
s = s.slice(0, a) + C + s.slice(b);
fs.writeFileSync(f, s);
console.log("forge copy patched");
