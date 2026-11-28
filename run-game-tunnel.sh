#!/bin/bash
# Restart the ngrok tunnel plumbing inside ONE mount namespace:
# - bind a hosts file that maps ngrok hosts to 127.0.0.1
# - run the CONNECT forwarder (TLS SNI on 443, HTTP on 80)
# - run ngrok with proxy env vars removed (it must not see the proxy)
set -u
cd ~/workspace/ig-dm-webhook

pkill -x ngrok 2>/dev/null
pkill -f 'connect-forwarder' 2>/dev/null
sleep 1

{ cat /etc/hosts; echo '127.0.0.1 connect.ngrok-agent.com tunnel.ngrok.com crl.ngrok-agent.com'; } > /tmp/hosts_combined
mount --bind /tmp/hosts_combined /etc/hosts

nohup node connect-forwarder.cjs > forwarder.log 2>&1 &
sleep 1
nohup env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY \
  ~/.local/bin/ngrok http 3000 --domain dexterity-appendix-angler.ngrok-free.dev --log=stdout > ngrok.log 2>&1 &
sleep 12

curl -s http://localhost:4040/api/tunnels | python3 -c \
  "import json,sys; d=json.load(sys.stdin); print([t['public_url'] for t in d['tunnels']])" 2>&1 | head -2
grep -E 'lvl=eror' ngrok.log | tail -2 || true
