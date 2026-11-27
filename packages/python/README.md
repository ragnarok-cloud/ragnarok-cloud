# ragnarok-forge (Python)

Per-second compute for agents. Open a Forge sandbox, run commands, pay only for the seconds it was up, get a receipt signed by the node.

```sh
pip install ragnarok-forge
export RAGNAROK_CLOUD=https://api.ragnarokforge.xyz
```

```python
from ragnarok_forge import Forge

forge = Forge()
print(forge.account)          # your account id: fund it at forge.fund_url()

with forge.open("python", budget="0.25") as s:
    r = s.run("python -c 'print(6*7)'")
    print(r.code, r.stdout)    # 0 42

print(s.receipt["seconds"], s.receipt["paid"], s.receipt["refund"])
```

- The account is the ed25519 key in `~/.ragnarok/node.key`, shared with the `ragnarok` CLI. No sign-up, no API key.
- Workers: `shell` (Alpine), `python` (3.12), `node` (22). No network, writable `/work`.
- `stop()` verifies the node's signature and saves the receipt to `~/.ragnarok/receipts/`.
- `verify_receipt(r)` checks any receipt; `quote(seconds)` prices a run.

MIT licensed.
