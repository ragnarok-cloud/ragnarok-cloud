# Ragnarök Cloud

Per-second compute and a private memory vault for AI agents, on Robinhood Chain.

- **The Cloud**: wrap any command, run it in a locked-down sandbox, pay only for the seconds it ran (USDG), get back a receipt signed by the node that ran it.
- **The Vault**: what your AI apps should know about you, encrypted in your browser. Each app gets its own key and only the halls you allow; every read is logged and folded into hourly Runestones.
- **$RAGNAROK**: the token, on Pons.

```
$ ragnarok run --cloud --worker python --budget 2.00 -- python scraper.py
✓ session opened   0x7f3a…c21e  https://api.ragnarokcloud.com
  rate 0.0004 USDG/s · budget 2.00 USDG · worker python · node 0x3a93…306e
⧗ metered   412s  ████████████  0.1648 USDG
✓ receipt signed   ~/.ragnarok/receipts/0x7f3a….json
✓ settled 0.1648 USDG · refund 1.8352 USDG (ledger)
```

| Piece | Where | Install |
| --- | --- | --- |
| CLI + JS SDK + compute MCP server | `bin/`, `src/` | `npx ragnarok-cloud --help` |
| Python SDK | `packages/python/` | `pip install "git+https://github.com/ragnarok-cloud/ragnarok-cloud#subdirectory=packages/python"` |
| Vault MCP connector | `packages/vault-mcp/` | `npx ragnarok-vault-mcp` |
| Ragnarök node (sandboxes, ledger, deposits) | `server/`, `deploy/` | `sudo DOMAIN=… bash deploy/install.sh` |
| Deposit vault contract | `contracts/` | deploy from the browser at `/deploy` |
| Website, vault, docs, fund, legacy, owner panel | `web/`, `site/` | `cd site && npm ci && node server.mjs` |

Full docs: https://ragnarokcloud.com/docs

## The Cloud

Your account is an ed25519 key the CLI creates at `~/.ragnarok/node.key`. No sign-up, no API key: every request is signed with that key.

```sh
npx ragnarok-cloud fund                 # your account id + a link to fund it with USDG
export RAGNAROK_CLOUD=https://api.ragnarokcloud.com
ragnarok run --worker python --budget 0.05 -- python -c "print(6*7)"
ragnarok verify <session id>            # any edit to any field breaks the signature
```

- **Two modes.** Without a node the command runs on your own machine: seconds are metered and the receipt is signed for real, but no money moves (`settlement: simulated`). With `--cloud` / `RAGNAROK_CLOUD` it runs in a sandbox on a Ragnarök node and pays from your balance there (`settlement: ledger`).
- **Workers:** `shell` (Alpine 3.20), `python` (3.12), `node` (22), `ubuntu` (24.04). Each session is one container under gVisor, no network, read-only root, writable `/work`, capped memory, CPU and processes.
- **Billing:** per started second, 0.0004 USDG/s by default, in integers so it never rounds wrong. Opening a session holds the budget; stopping pays the seconds used and returns the rest. When the budget runs out the sandbox is destroyed.

### Commands

| command | what it does |
| --- | --- |
| `ragnarok run [--budget 2.00] [--worker name] [--cloud [url]] -- <cmd>` | Runs, meters, stops at the budget, signs a receipt. Exits with the command's code (124 if the budget ran out). |
| `ragnarok account [--cloud [url]]` | Account id; with a node, balance, deposits and recent sessions. |
| `ragnarok fund` | Account id and the link to fund it. |
| `ragnarok quote <seconds>` | What that many seconds cost. |
| `ragnarok receipts [--json]` | Receipts on this machine, newest first. |
| `ragnarok verify <file \| session id>` | Checks a receipt's signature. |
| `ragnarok whoami` | Your key's id and public key. |
| `ragnarok mcp` | The Cloud as an MCP server (stdio): `ragnarok_run`, `ragnarok_account`, `ragnarok_quote`, `ragnarok_receipts`, `ragnarok_verify`. |

### SDKs

```js
import ragnarok from "ragnarok-cloud";
const s = await ragnarok.open({ worker: "python", budget: "0.25", cloud: "https://api.ragnarokcloud.com" });
const out = await s.exec("python main.py");   // { code, stdout, stderr }
const receipt = await s.stop();                // verified, saved under ~/.ragnarok/receipts
```

```python
from ragnarok_cloud import Cloud
with Cloud().open("python", budget="0.25") as s:
    print(s.run("python main.py").stdout)
print(s.receipt["paid"])
```

### MCP

```json
{ "mcpServers": { "ragnarok-cloud": { "command": "npx", "args": ["-y", "ragnarok-cloud", "mcp"], "env": { "RAGNAROK_CLOUD": "https://api.ragnarokcloud.com" } } } }
```

### Receipts

```json
{
  "v": 1, "mode": "cloud", "session": "0x7f3a…c21e", "worker": "python",
  "seconds": 412, "rate": "0.000400 USDG/s", "paid": "0.164800 USDG", "refund": "1.835200 USDG",
  "status": "completed", "settlement": "ledger", "output": "sha256:91c7…",
  "node": { "id": "0x3a93…306e", "pub": "MCowBQYDK2VwAyEA…" }, "sig": "5d0a…"
}
```

`output` is the sha256 of everything the command wrote, in order. `sig` is an ed25519 signature over the canonical JSON of every other field. `node.id` is derived from the node's public key.

### HTTP API

| | |
| --- | --- |
| `GET /v1/node` | node id, rate, workers, deposit details (public) |
| `GET /v1/account` | balance, held funds, recent sessions |
| `POST /v1/sessions` `{worker, budget}` | open a sandbox, hold the budget |
| `POST /v1/sessions/:id/exec` `{cmd}` | run a command, output streamed as NDJSON |
| `POST /v1/sessions/:id/stop` | close, settle, return the signed receipt |
| `GET /v1/receipts/:id` | a closed session's receipt (public) |

Signed requests carry `x-ragnarok-key` (spki, base64), `x-ragnarok-ts`, `x-ragnarok-nonce` and `x-ragnarok-sig`: an ed25519 signature over `METHOD\nPATH\nTS\nNONCE\nsha256(body)`. Older than 60 s or a reused nonce is refused.

### Funding

`RagnarokVault` (`contracts/`): `deposit(bytes20 account, uint256 amount)` pulls USDG and emits `Deposit(account, from, amount)`. The node credits the account once, after `RAGNAROK_CONFIRMATIONS` blocks, keyed by transaction and log index. Deposits pay for compute and go to the node operator (the vault owner can withdraw); unused session budget always returns to the balance. Deploy the vault from a browser wallet at `/deploy`, then set `RAGNAROK_VAULT` and `RAGNAROK_VAULT_FROM` on the node and the site.

## The Vault

Open it from the website. Everything is encrypted in the browser (AES-256-GCM, key from PBKDF2 of your rune key or 24-word phrase).

- **Sync**: the encrypted block is stored on the site so the same key opens it anywhere. The server keeps ciphertext and a hash of an auth token derived from your key.
- **Apps**: each app key gets its own encrypted copy of only the halls you switch on. Revoking deletes the copy, so the key fails on its next request.
- **Saga log and Runestones**: the server logs every app fetch before answering, and every hour folds new reads into a Merkle root chained to the previous one. Any read can be verified against its stone in the browser.
- **Ravens**: apps suggest memories (encrypted); nothing is saved until you keep it.
- **Legacy**: an encrypted copy for your heir, opened by a link that holds the key, released only after the silence you choose.
- **Import, sharing, backup**: in the browser only.

```json
{ "mcpServers": { "ragnarok": { "command": "npx", "args": ["-y", "ragnarok-vault-mcp"], "env": { "RAGNAROK_APP_KEY": "rgk_…" } } } }
```

Tools: `search`, `list_halls`, `read_memory`, `recent`, `suggest`, `ask_self`.

## Run a node

A node runs strangers' code. Give it a server of its own.

```sh
git clone https://github.com/ragnarok-cloud/ragnarok-cloud.git && cd ragnarok-cloud
sudo DOMAIN=api.example.com bash deploy/install.sh
sudo -u ragnarok RAGNAROK_DATA=/var/lib/ragnarok node /opt/ragnarok/server/main.js credit 0x… 5.00   # optional manual credit
```

The script installs Docker, gVisor, Node 22 and Caddy, pulls the worker images, and starts `ragnarok.service`. Limits are environment variables in `deploy/ragnarok.service`. If the node restarts with sessions open, it removes their sandboxes and refunds them in full.

## Develop

```sh
npm test                                    # CLI, signing, ledger, node API (process runner)
RAGNAROK_TEST_DOCKER=1 npm test             # + real docker sandboxes
cd contracts && npm ci && npx hardhat test  # vault contract
(cd contracts && npx hardhat node) & RAGNAROK_TEST_CHAIN=http://127.0.0.1:8545 node --test test/deposits.test.js
```

## License

MIT. Forked from [Chronark](https://github.com/chronarklabs/chronark) (MIT); see `LICENSE`.
