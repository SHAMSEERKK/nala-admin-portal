#!/usr/bin/env bash
# Connects ONE branch to ITS OWN Stripe account. The keys are typed hidden and never printed.
# Afterwards switch "Pay online by card" on for that branch in the admin portal.
set -euo pipefail
cd /srv/nala/admin
DC="docker compose -f docker-compose.prod.yml"
echo "Which branch are these Stripe keys for?"
echo "  1) Gloucestershire"
echo "  2) Redhill"
read -rp "Type 1 or 2: " N
case "$N" in 1) CODE=GLO; NAME=Gloucestershire;; 2) CODE=RED; NAME=Redhill;; *) echo "Nothing changed."; exit 1;; esac
echo "Use the keys from ${NAME}'s own Stripe account. Guests of $NAME pay into that account."
read -rsp "$NAME: Stripe secret key, sk_... or rk_... (hidden): " KEY; echo
read -rsp "$NAME: webhook signing secret, whsec_... (hidden): " HOOK; echo
# Pasting can add hidden characters (bracketed-paste markers, spaces, line ends): drop them.
clean() { printf '%s' "$1" | sed -e 's/\x1b\[20[01]~//g' | tr -cd 'A-Za-z0-9_'; }
KEY=$(clean "$KEY"); HOOK=$(clean "$HOOK")
# Says only how the value starts and its length, never the value itself.
seen() { if [ -z "$1" ]; then echo "nothing (the paste didn't arrive; try right-click to paste)"; else echo "something starting '${1:0:3}', ${#1} characters"; fi; }
case "$KEY" in sk_test_*|sk_live_*|rk_test_*|rk_live_*) ;; *) echo "The first answer should be the secret key, but it got $(seen "$KEY"). Nothing changed."; exit 1;; esac
case "$HOOK" in whsec_*) ;; *) echo "The second answer should be the webhook signing secret (whsec_...), but it got $(seen "$HOOK"). Nothing changed."; exit 1;; esac
for OTHER in GLO RED; do
  [ "$OTHER" = "$CODE" ] && continue
  if grep -qxF "STRIPE_SECRET_KEY_$OTHER=$KEY" .env; then
    echo "That key already belongs to the other branch, so the money would go to its account. Nothing changed."; exit 1
  fi
done
echo "Checking the key with Stripe..."
if ! K="$KEY" $DC exec -T -e K backend python -c "
import os, stripe; stripe.StripeClient(os.environ['K']).v1.balance.retrieve()" </dev/null >/dev/null 2>&1; then
  echo "Stripe did not accept that key. Nothing changed."; exit 1
fi
umask 077
cp .env "/srv/nala/backups/env-$(date +%Y%m%d-%H%M%S)"
CODE="$CODE" KEY="$KEY" HOOK="$HOOK" python3 - <<'PY'
import os
code = os.environ["CODE"]
new = {f"STRIPE_SECRET_KEY_{code}": os.environ["KEY"], f"STRIPE_WEBHOOK_SECRET_{code}": os.environ["HOOK"]}
lines = [l for l in open(".env").read().splitlines() if l.split("=", 1)[0] not in new]
open(".env", "w").write("\n".join(lines + [f"{k}={v}" for k, v in new.items()]) + "\n")
PY
chmod 600 .env
echo "Restarting the backend..."
$DC up -d --force-recreate --wait backend celery-worker celery-beat </dev/null >/dev/null 2>&1 || true
mode=test; case "$KEY" in *_live_*) mode=LIVE;; esac
echo "OK: $NAME now has its own Stripe $mode keys. Now choose $NAME in the admin portal and switch on 'Pay online by card (Stripe)'."
