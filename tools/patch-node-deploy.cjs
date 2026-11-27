// Node deploy matches the docs: gVisor (runsc) installed and used, ubuntu image pulled, and the sandbox limits the docs state.
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (f, reps) => { const file = path.join(ROOT, f); let s = fs.readFileSync(file, "utf8"); for (const [a, b] of reps) { if (s.includes(b)) continue; if (!s.includes(a)) throw new Error(f + ": " + a.slice(0, 60)); s = s.replace(a, b); } fs.writeFileSync(file, s); };
P("deploy/install.sh", [
  ["# Node.js 22 (NodeSource)", `# gVisor: a user-space kernel between each sandbox and the host (docker --runtime=runsc)
if ! command -v runsc >/dev/null; then
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" > /etc/apt/sources.list.d/gvisor.list
  apt-get update -y && apt-get install -y runsc
  runsc install && systemctl restart docker
fi
docker run --rm --runtime=runsc alpine:3.20 true || { echo "gVisor (runsc) does not work on this server; refusing to run sandboxes without it" >&2; exit 1; }

# Node.js 22 (NodeSource)`],
  ["for img in alpine:3.20 python:3.12-slim node:22-slim; do", "for img in alpine:3.20 python:3.12-slim node:22-slim ubuntu:24.04; do"],
  ["credit <account> <USDC>", "credit <account> <USDG>"],
  ["# Sets up a the Forge node", "# Sets up a Forge node"],
]);
P("deploy/ragnarok.service", [
  ["Environment=RAGNAROK_CURRENCY=USDG", `Environment=RAGNAROK_CURRENCY=USDG
# Sandbox limits (the docs state these)
Environment=RAGNAROK_DOCKER_RUNTIME=runsc
Environment=RAGNAROK_MEMORY=256m
Environment=RAGNAROK_CPUS=0.5
Environment=RAGNAROK_PIDS=256
Environment=RAGNAROK_MAX_BUDGET=2
Environment=RAGNAROK_MAX_PER_ACCOUNT=1
Environment=RAGNAROK_MAX_SESSIONS=20
Environment=RAGNAROK_IDLE=120`],
  ["Description=the Forge node", "Description=Ragnarok Forge node"],
]);
console.log("deploy patched");
