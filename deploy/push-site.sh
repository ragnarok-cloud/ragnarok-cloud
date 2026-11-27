#!/usr/bin/env bash
# From the dev machine: package web/ + site/ and install them on the SNI-router VPS.
#   DOMAIN=example.com HOSTIP=203.194.113.116 SSH_KEY=~/.ssh/peppy_vps bash deploy/push-site.sh [GET_CERT=1]
set -euo pipefail
: "${DOMAIN:?set DOMAIN}"; : "${HOSTIP:?set HOSTIP}"; SSH_KEY=${SSH_KEY:-$HOME/.ssh/id_ed25519}
cd "$(dirname "$0")/.."
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
tar --exclude=node_modules --exclude=data -czf "$TMP/ragnarok-site.tgz" web site LICENSE
O=(-i "$SSH_KEY" -o BatchMode=yes -o LogLevel=ERROR)
scp -q "${O[@]}" "$TMP/ragnarok-site.tgz" deploy/site-remote-sni.sh "root@$HOSTIP:/tmp/"
ssh "${O[@]}" "root@$HOSTIP" "DOMAIN=$DOMAIN GET_CERT=${GET_CERT:-0} bash /tmp/site-remote-sni.sh; rm -f /tmp/ragnarok-site.tgz /tmp/site-remote-sni.sh"
