#!/usr/bin/env bash
# Install/update Ragnarök Cloud node (the compute API) on a box whose :443 is an nginx `stream` SNI router
# forwarding other names to http-block servers on 127.0.0.1:8443 with proxy_protocol.
# Needs Docker with gVisor (runsc) already registered; refuses to start sandboxes without it.
# Run on the VPS:  DOMAIN=api.example.com bash /tmp/node-remote-sni.sh   (expects /tmp/ragnarok-node.tgz)
#   GET_CERT=1  also gets a Let's Encrypt certificate (certbot certonly --webroot) once DNS points here.
# This box is shared with other sites, so the limits are tighter than deploy/install.sh: at most 3 sandboxes at once.
set -euo pipefail
: "${DOMAIN:?set DOMAIN}"; APP=${APP:-/opt/ragnarok-node}; PORT=${PORT:-5860}; DATA=/var/lib/ragnarok-node; WEB=/var/www/$DOMAIN; SVC=ragnarok-node; U=ragnaroknode
MAX_SESSIONS=${MAX_SESSIONS:-3}

timeout 120 docker run --rm --runtime=runsc --network none alpine:3.20 true \
  || { echo "!! gVisor (runsc) does not work here: refusing to run sandboxes without it"; exit 1; }

id $U >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin $U
usermod -aG docker $U
mkdir -p "$APP" "$DATA" "$WEB/.well-known/acme-challenge"
if [ -f "$APP/server/main.js" ]; then mkdir -p /opt/ragnarok-node-bak; tar -czf "/opt/ragnarok-node-bak/pre-$(date +%Y%m%d-%H%M%S).tgz" -C "$APP" .; fi
tar -xzf /tmp/ragnarok-node.tgz -C "$APP"
chown -R root:root "$APP"; chown -R $U:$U "$DATA"; chmod 700 "$DATA"
for img in alpine:3.20 python:3.12-slim node:22-slim ubuntu:24.04; do docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img"; done

ENVF=/etc/ragnarok-node.env
touch "$ENVF"; chmod 600 "$ENVF"
grep -q '^RAGNAROK_FUND_URL=' "$ENVF" || echo "RAGNAROK_FUND_URL=https://${DOMAIN#api.}/fund" >> "$ENVF"
NODE=$(command -v node)
cat > /etc/systemd/system/$SVC.service <<UNIT
[Unit]
Description=Ragnarök Cloud node ($DOMAIN)
After=network-online.target docker.service
Requires=docker.service
[Service]
User=$U
Group=$U
SupplementaryGroups=docker
WorkingDirectory=$APP
EnvironmentFile=-$ENVF
Environment=RAGNAROK_HOST=127.0.0.1
Environment=RAGNAROK_PORT=$PORT
Environment=RAGNAROK_DATA=$DATA
Environment=RAGNAROK_RUNNER=docker
Environment=RAGNAROK_NETWORK=none
Environment=RAGNAROK_RATE=0.0004
Environment=RAGNAROK_CURRENCY=USDG
Environment=RAGNAROK_TRIAL=0.004
Environment=RAGNAROK_TRIAL_PER_IP=3
Environment=RAGNAROK_TRIAL_PER_DAY=300
Environment=RAGNAROK_DOCKER_RUNTIME=runsc
Environment=RAGNAROK_MEMORY=256m
Environment=RAGNAROK_CPUS=0.5
Environment=RAGNAROK_PIDS=256
Environment=RAGNAROK_MAX_BUDGET=2
Environment=RAGNAROK_MAX_PER_ACCOUNT=1
Environment=RAGNAROK_MAX_SESSIONS=$MAX_SESSIONS
Environment=RAGNAROK_IDLE=120
Environment=NODE_NO_WARNINGS=1
ExecStart=$NODE $APP/server/main.js
Restart=on-failure
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=60
MemoryMax=300M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA
PrivateTmp=true
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable $SVC >/dev/null 2>&1 && systemctl restart $SVC

CONF=/etc/nginx/conf.d/$DOMAIN.conf
[ -f "$CONF" ] && cp "$CONF" "/root/$DOMAIN.nginx.bak"
CERT=/etc/letsencrypt/live/$DOMAIN/fullchain.pem
write_conf() {
{
  echo "# Ragnarök Cloud node: $DOMAIN. Port 80 serves the ACME challenge; HTTPS arrives via the SNI router on :443 -> 127.0.0.1:8443."
  echo "server {"
  echo "  listen 80; listen [::]:80; server_name $DOMAIN;"
  echo "  location ^~ /.well-known/acme-challenge/ { root $WEB; default_type text/plain; }"
  echo "  location / { return 301 https://$DOMAIN\$request_uri; }"
  echo "}"
  if [ -f "$CERT" ]; then
    echo "server {"
    echo "  listen 127.0.0.1:8443 ssl proxy_protocol; server_name $DOMAIN;"
    echo "  ssl_certificate $CERT; ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;"
    echo "  include /etc/letsencrypt/options-ssl-nginx.conf; ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;"
    echo "  server_tokens off; client_max_body_size 80k;"
    echo "  add_header Strict-Transport-Security \"max-age=31536000\" always;"
    echo "  location / { proxy_pass http://127.0.0.1:$PORT; proxy_http_version 1.1; proxy_set_header Host \$host;"
    echo "    proxy_set_header X-Real-IP \$proxy_protocol_addr; proxy_buffering off; proxy_request_buffering off; proxy_read_timeout 3600s; }"
    echo "}"
  fi
} > "$CONF"
if ! nginx -t 2>/tmp/ragnarok-node-nginx.txt; then
  cat /tmp/ragnarok-node-nginx.txt; echo "!! nginx -t failed: restoring, nothing reloaded"
  rm -f "$CONF"; [ -f "/root/$DOMAIN.nginx.bak" ] && cp "/root/$DOMAIN.nginx.bak" "$CONF"; exit 1
fi
systemctl reload nginx
}
write_conf
if [ "${GET_CERT:-0}" = "1" ] && [ ! -f "$CERT" ]; then
  certbot certonly --webroot -w "$WEB" -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email \
    && write_conf || echo "certbot failed: check that $DOMAIN points at this server"
fi
sleep 2; curl -fsS "http://127.0.0.1:$PORT/v1/node" && echo
[ -f "$CERT" ] && echo "HTTPS active: https://$DOMAIN" || echo "no certificate yet: rerun with GET_CERT=1 once DNS points here"
echo "Credit an account: sudo -u $U RAGNAROK_DATA=$DATA node $APP/server/main.js credit <account> <USDG>"
