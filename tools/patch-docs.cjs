// Docs: everything that ships (Python SDK, MCP for the Forge, the Vault + its MCP connector, running a node, ubuntu worker, fund).
const fs = require("fs"), path = require("path");
const f = path.resolve(__dirname, "../web/docs/index.html");
let s = fs.readFileSync(f, "utf8");
if (s.includes('id="python"')) { console.log("already patched"); process.exit(0); }
const R = (a, b) => { if (!s.includes(a)) throw new Error("missing: " + a.slice(0, 70)); s = s.split(a).join(b); };
R("https://www.npmjs.com/package/ragnarok\"", "https://www.npmjs.com/package/ragnarok-forge\"");
R(`aria-label="ragnarok on npm" title="ragnarok on npm"`, `aria-label="ragnarok-forge on npm" title="ragnarok-forge on npm"`);
R(`<li>Workers: <code>shell</code> (Alpine 3.20), <code>python</code> (3.12), <code>node</code> (22).</li>`,
  `<li>Workers: <code>shell</code> (Alpine 3.20), <code>python</code> (3.12), <code>node</code> (22), <code>ubuntu</code> (24.04).</li>`);
R(`<p>Run <code>ragnarok account</code> to get your account id, then open`, `<p>Run <code>ragnarok fund</code> for your account id and a ready link, or <code>ragnarok account</code> for the id alone, then open`);
R(`        <tr><td><code>ragnarok whoami</code></td><td>Your key's id and public key.</td></tr>`,
  `        <tr><td><code>ragnarok whoami</code></td><td>Your key's id and public key.</td></tr>
        <tr><td><code>ragnarok fund</code></td><td>Your account id and the link to fund it.</td></tr>
        <tr><td><code>ragnarok mcp</code></td><td>Runs the Forge as an MCP server over stdio. See <a class="l" href="#mcp">MCP</a>.</td></tr>`);
R(`    <a href="#sdk">SDK</a>
    <a href="#api">HTTP API</a>`, `    <a href="#sdk">JavaScript SDK</a>
    <a href="#python">Python SDK</a>
    <a href="#mcp">MCP</a>
    <a href="#api">HTTP API</a>
    <a href="#vault">Vault</a>
    <a href="#vault-mcp">Vault MCP</a>
    <a href="#node">Run a node</a>`);
R(`      <h2>SDK</h2>`, `      <h2>JavaScript SDK</h2>`);
R(`    <section id="api">`, `    <section id="python">
      <h2>Python SDK</h2>
      <p>Same account as the CLI (<code>~/.ragnarok/node.key</code>), same receipts folder. Needs Python 3.9+.</p>
<pre><code>pip install ragnarok-forge

from ragnarok_forge import Forge

forge = Forge()                       <span class="c"># RAGNAROK_CLOUD, or the public node</span>
print(forge.fund_url())               <span class="c"># fund this account</span>

with forge.open("python", budget="0.25") as s:
    r = s.run("python -c 'print(6*7)'")
    print(r.code, r.stdout)           <span class="c"># 0 42</span>

print(s.receipt["seconds"], s.receipt["paid"], s.receipt["refund"])</code></pre>
      <p><code>forge.run(cmd, worker, budget)</code> does open, run and stop in one call and returns <code>(result, receipt)</code>. <code>verify_receipt(r)</code> checks any receipt; <code>quote(seconds)</code> prices a run.</p>
    </section>

    <section id="mcp">
      <h2>MCP</h2>
      <p>Give Claude, Cursor or any MCP client a sandbox it pays for by the second. Add this to the client's MCP config:</p>
<pre><code>{
  "mcpServers": {
    "forge": {
      "command": "npx",
      "args": ["-y", "ragnarok-forge", "mcp"],
      "env": { "RAGNAROK_CLOUD": "https://api.ragnarokforge.xyz" }
    }
  }
}</code></pre>
      <table>
        <tr><th>Tool</th><th>What it does</th></tr>
        <tr><td><code>forge_run</code></td><td>Runs <code>{cmd, worker, budget}</code> in a fresh sandbox and returns exit code, output and the receipt.</td></tr>
        <tr><td><code>forge_account</code></td><td>Account id, balance, held funds, recent sessions.</td></tr>
        <tr><td><code>forge_quote</code></td><td>What a number of seconds costs.</td></tr>
        <tr><td><code>forge_receipts</code></td><td>Receipts saved on this machine.</td></tr>
        <tr><td><code>forge_verify</code></td><td>Checks a saved receipt's signature.</td></tr>
      </table>
      <p class="note">Without <code>RAGNAROK_CLOUD</code> the server refuses to run anything, unless you set <code>RAGNAROK_MCP_LOCAL=1</code>: then commands run on your own machine with no sandbox.</p>
    </section>

    <section id="api">`);
R(`  </main>
</div>`, `    <section id="vault">
      <h2>Vault</h2>
      <p>The Ragnarök Vault keeps what your AI apps should know about you. It is encrypted in your browser (AES-256-GCM, key from PBKDF2 of your rune key or 24-word phrase) before anything is stored.</p>
      <ul>
        <li><b>Sync.</b> The encrypted block is kept on this site so the same key opens it on any device (<i>Already have a vault on another device?</i> on the vault's first screen). The server stores ciphertext and a hash of an auth token derived from your key; it never sees the key.</li>
        <li><b>Apps.</b> Each app gets its own key and only the halls you switch on. Your browser encrypts a copy of just those halls for that key. Revoking deletes that copy, so the key fails on its next request.</li>
        <li><b>Saga log.</b> The server writes a log entry every time an app fetches its copy, before it answers. Your browser pulls those reads in.</li>
        <li><b>Runestones.</b> Every hour the server folds the new reads into a Merkle root chained to the previous one. Verify any read against its stone in the Runestones tab.</li>
        <li><b>Ravens.</b> Apps can suggest a memory. It arrives encrypted and waits until you keep, merge or reject it.</li>
        <li><b>Legacy.</b> Saving a legacy seals a copy for your heir with a key that exists only in the heir link. The server releases it after the number of days you chose without the vault being opened.</li>
        <li><b>Sharing, import, backup</b> run entirely in your browser.</li>
      </ul>
    </section>

    <section id="vault-mcp">
      <h2>Vault MCP</h2>
      <p>Connect an app to your vault with the key from the vault's Apps tab:</p>
<pre><code>{
  "mcpServers": {
    "ragnarok": {
      "command": "npx",
      "args": ["-y", "ragnarok-vault-mcp"],
      "env": { "RAGNAROK_APP_KEY": "rgk_…" }
    }
  }
}</code></pre>
      <table>
        <tr><th>Tool</th><th>What it does</th></tr>
        <tr><td><code>search</code></td><td>Searches the memories this app may read.</td></tr>
        <tr><td><code>list_halls</code></td><td>The halls this app may read, with counts.</td></tr>
        <tr><td><code>read_memory</code></td><td>One memory in full, by id.</td></tr>
        <tr><td><code>recent</code></td><td>The newest memories, optionally in one hall.</td></tr>
        <tr><td><code>suggest</code></td><td>Sends a memory to your Ravens. Nothing is saved until you keep it.</td></tr>
        <tr><td><code>ask_self</code></td><td>Your self card: your summary plus the newest memory per hall.</td></tr>
      </table>
      <p><code>npx ragnarok-vault-mcp --check</code> with the key set prints what that key can read.</p>
    </section>

    <section id="node">
      <h2>Run a node</h2>
      <p>A node runs strangers' code, so give it a server of its own. On a fresh Ubuntu 22.04/24.04 server with DNS pointing at it:</p>
<pre><code>git clone https://github.com/ragnarokforge/ragnarok-forge.git && cd ragnarok-forge
sudo DOMAIN=api.example.com bash deploy/install.sh</code></pre>
      <p>The script installs Docker, gVisor, Node 22 and Caddy, pulls the four worker images and starts the service. Limits live in <code>deploy/ragnarok.service</code>. To take deposits, deploy <code>contracts/RagnarokVault.sol</code> and set <code>RAGNAROK_VAULT</code> and <code>RAGNAROK_VAULT_FROM</code>.</p>
    </section>
  </main>
</div>`);
R(`<span>Ragnarok · per-second compute for agents</span>`, `<span>Ragnarök Forge · per-second compute and a memory vault for agents</span>`);
fs.writeFileSync(f, s); console.log("docs patched");
