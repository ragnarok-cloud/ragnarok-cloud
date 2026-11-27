#!/usr/bin/env bash
# Install/update the Ragnarök website (landing page, vault server, docs, /fund, /deploy, /legacy, /studio) on a box whose :443
# is an nginx `stream` SNI router forwarding other names to http-block servers on 127.0.0.1:8443 with proxy_protocol.
# This is only the website + vault server. The Forge compute node needs its own server (deploy/install.sh).
# Run on the VPS:  DOMAIN=example.com bash /tmp/site-remote-sni.sh   (expects /tmp/ragnarok-site.tgz)
#   GET_CERT=1  also gets a Let's Encrypt certificate with `certbot certonly --webroot` once DNS points here.
# Never uses `certbot --nginx` (it would add a listen 443 that collides with the stream router).
set -euo pipefail
: "${DOMAIN:?set DOMAIN}"; APP=${APP:-/opt/ragnarok-site}; PORT=${PORT:-5850}; WEB=/var/www/$DOMAIN; SVC=ragnarok-site
id ragnaroksite >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin ragnaroksite
mkdir -p "$APP/site/data" "$WEB/.well-known/acme-challenge"
if [ -f "$APP/site/server.mjs" ]; then mkdir -p /opt/ragnarok-site-bak; tar --exclude=node_modules --exclude=data -czf "/opt/ragnarok-site-bak/pre-$(date +%Y%m%d-%H%M%S).tgz" -C "$APP" .; fi
tar -xzf /tmp/ragnarok-site.tgz -C "$APP"
ENVF="$APP/site.env"
touch "$ENVF"
set_env() { grep -q "^$1=" "$ENVF" && sed -i "s|^$1=.*|$1=$2|" "$ENVF" || echo "$1=$2" >> "$ENVF"; }
set_env PORT "$PORT"; set_env HOST 127.0.0.1
grep -q '^RAGNAROK_FUND_URL=' "$ENVF" || echo "RAGNAROK_FUND_URL=https://$DOMAIN/fund" >> "$ENVF"
grep -q '^RAGNAROK_NODE_URL=' "$ENVF" || echo "RAGNAROK_NODE_URL=https://api.$DOMAIN" >> "$ENVF"
chmod 600 "$ENVF"
(cd "$APP/site" && npm ci --omit=dev --no-audit --no-fund)
chown -R ragnaroksite:ragnaroksite "$APP"; chmod 700 "$APP/site/data"
NODE=$(command -v node)
"$NODE" -e 'process.exit(require("node:sqlite") ? 0 : 1)' 2>/dev/null || { echo "!! node:sqlite missing: needs Node 22.13+"; exit 1; }
cat > /etc/systemd/system/$SVC.service <<UNIT
[Unit]
Description=Ragnarök website + vault server
After=network-online.target
[Service]
User=ragnaroksite
WorkingDirectory=$APP/site
EnvironmentFile=$ENVF
ExecStart=$NODE server.mjs
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=NODE_NO_WARNINGS=1
MemoryMax=400M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$APP/site/data
PrivateTmp=true
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable $SVC >/dev/null 2>&1 && systemctl restart $SVC

cat > /etc/nginx/ragnarok-site.conf <<NGX
server_tokens off;
client_max_body_size 9m;
absolute_redirect off;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header X-Frame-Options DENY always;
add_header Strict-Transport-Security "max-age=31536000" always;
location /img/ { root $APP/web; expires 30d; add_header Cache-Control "public, max-age=2592000, immutable"; try_files \$uri =404; }
location / { proxy_pass http://127.0.0.1:$PORT; proxy_set_header Host \$host; proxy_set_header X-Real-IP \$client_ip; proxy_set_header X-Forwarded-For \$client_ip; proxy_set_header X-Forwarded-Proto https; proxy_read_timeout 60s; }
NGX
CONF=/etc/nginx/conf.d/$DOMAIN.conf
[ -f "$CONF" ] && cp "$CONF" "/root/$DOMAIN.nginx.bak"
CERT=/etc/letsencrypt/live/$DOMAIN/fullchain.pem
write_conf() {
{
  echo "# Ragnarök: $DOMAIN. Port 80 serves the ACME challenge; HTTPS arrives via the SNI router on :443 -> 127.0.0.1:8443."
  echo "server {"
  echo "  listen 80; listen [::]:80; server_name $DOMAIN www.$DOMAIN;"
  echo "  location ^~ /.well-known/acme-challenge/ { root $WEB; default_type text/plain; }"
  if [ -f "$CERT" ]; then echo "  location / { return 301 https://$DOMAIN\$request_uri; }"; else echo "  set \$client_ip \$remote_addr;"; echo "  include /etc/nginx/ragnarok-site.conf;"; fi
  echo "}"
  if [ -f "$CERT" ]; then
    echo "server {"
    echo "  listen 127.0.0.1:8443 ssl proxy_protocol; server_name $DOMAIN www.$DOMAIN;"
    echo "  ssl_certificate $CERT; ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;"
    echo "  include /etc/letsencrypt/options-ssl-nginx.conf; ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;"
    echo "  if (\$host = www.$DOMAIN) { return 301 https://$DOMAIN\$request_uri; }"
    echo "  set \$client_ip \$proxy_protocol_addr;"
    echo "  include /etc/nginx/ragnarok-site.conf;"
    echo "}"
  fi
} > "$CONF"
if ! nginx -t 2>/tmp/ragnarok-nginx-test.txt; then
  cat /tmp/ragnarok-nginx-test.txt; echo "!! nginx -t failed: restoring, nothing reloaded"
  rm -f "$CONF"; [ -f "/root/$DOMAIN.nginx.bak" ] && cp "/root/$DOMAIN.nginx.bak" "$CONF"; exit 1
fi
systemctl reload nginx
}
write_conf
if [ "${GET_CERT:-0}" = "1" ] && [ ! -f "$CERT" ]; then
  certbot certonly --webroot -w "$WEB" -d "$DOMAIN" -d "www.$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email \
    && write_conf || echo "certbot failed: check that $DOMAIN and www.$DOMAIN point at this server"
fi
sleep 3; curl -fsS "http://127.0.0.1:$PORT/api/cloud" && echo
[ -f "$CERT" ] && echo "HTTPS active: https://$DOMAIN" || echo "no certificate yet: rerun with GET_CERT=1 once DNS points here"
