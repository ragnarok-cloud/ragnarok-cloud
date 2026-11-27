#!/usr/bin/env bash
# From the dev machine: package Ragnarök Cloud node and install it on the shared SNI-router VPS.
#   DOMAIN=api.example.com HOSTIP=203.194.113.116 SSH_KEY=~/.ssh/peppy_vps [GET_CERT=1] bash deploy/push-node.sh
# A server of its own is safer for a public node: see deploy/install.sh.
set -euo pipefail
: "${DOMAIN:?set DOMAIN}"; : "${HOSTIP:?set HOSTIP}"; SSH_KEY=${SSH_KEY:-$HOME/.ssh/id_ed25519}
cd "$(dirname "$0")/.."
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
tar -czf "$TMP/ragnarok-node.tgz" bin src server package.json LICENSE
O=(-i "$SSH_KEY" -o BatchMode=yes -o LogLevel=ERROR)
scp -q "${O[@]}" "$TMP/ragnarok-node.tgz" deploy/node-remote-sni.sh "root@$HOSTIP:/tmp/"
ssh "${O[@]}" "root@$HOSTIP" "DOMAIN=$DOMAIN GET_CERT=${GET_CERT:-0} MAX_SESSIONS=${MAX_SESSIONS:-3} bash /tmp/node-remote-sni.sh; rm -f /tmp/ragnarok-node.tgz /tmp/node-remote-sni.sh"
