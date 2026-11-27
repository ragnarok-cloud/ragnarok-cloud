# ragnarok-vault-mcp

MCP connector for a Ragnarök Vault. Gives one AI app read access to the halls its key was granted, and lets it suggest memories to the owner's Ravens.

```json
{ "mcpServers": { "ragnarok": { "command": "npx", "args": ["-y", "ragnarok-vault-mcp"], "env": { "RAGNAROK_APP_KEY": "rgk_…" } } } }
```

Tools: `search`, `list_halls`, `read_memory`, `recent`, `suggest`, `ask_self`. Every fetch is logged in the owner's Saga log; a revoked key fails on its next request. `npx ragnarok-vault-mcp --check` prints what a key can read.

Env: `RAGNAROK_APP_KEY` (required), `RAGNAROK_URL` (default https://ragnarokforge.xyz). No dependencies. MIT.
