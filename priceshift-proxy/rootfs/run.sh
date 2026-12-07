#!/usr/bin/with-contenv bashio
# shellcheck shell=bash
#
# (c) mattik-gh - https://github.com/mattik-gh
# License: GNU Affero General Public License v3.0
# Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
#
# Start of the price proxy: settings of the add-on -> options of node-run.js (see its comments)
# The ENTSO-E token and the key of the proxy go in the environment, not on the command line (visible in the process list)
#
set -e

SRC="$(bashio::config 'source')"
AREA="$(bashio::config 'area')"
# The addresses are shown below (with the address of Home Assistant), so node-run.js prints only a short start line
ARGS=(--src "$SRC" --area "$AREA" --port 8780 --show-address false)

# Settings errors stop only the requests, not the add-on: the proxy and the status page start anyway (the error is shown
# there as the settings error, and here in the log), so the settings can be fixed while the add-on is running
if [ -z "$AREA" ]; then
  bashio::log.error "Set the bidding zone (area) in the configuration, for example SE3 or FI"
fi

# The list of areas in the configuration has the areas of all sources: the areas missing from each source (the proxy
# would not fetch anything either, but here the reason and the right sources are clear at once)
NOT_NORDPOOL=",CZ,SK,HU,SI,HR,RS,ME,ES,IT-NORD,IT-CNOR,IT-CSUD,IT-SUD,IT-SICI,IT-SARD,IT-CALA,RO,BG,GR,MK,CH,"
NOT_ENTSO=",CH,"
NOT_ENERGYCHARTS=",MK,"
has_area() {
  local l="$NOT_NORDPOOL"
  [ "$1" = entso ] && l="$NOT_ENTSO"
  [ "$1" = energycharts ] && l="$NOT_ENERGYCHARTS"
  [[ "$l" != *",$2,"* ]]
}
if [ -n "$AREA" ] && ! has_area "$SRC" "$AREA"; then
  OK=""
  for s in nordpool entso energycharts; do
    if has_area "$s" "$AREA"; then
      OK="${OK:+$OK or }$s"
    fi
  done
  bashio::log.error "The area $AREA is available only with the price source $OK, not with $SRC"
fi

if ! bashio::config.true 'recheck'; then
  ARGS+=(--recheck false)
fi

# Id for the device-specific delay of the price requests: created once and kept in /data. The container has no id of
# its own, and its name is the same for all users of the add-on (their proxies would request at the same moment)
IDF=/data/proxy-id
if [ ! -s "$IDF" ]; then
  (umask 077 && head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$IDF")
fi
ARGS+=(--id "$(cat "$IDF")")

if [ "$SRC" = entso ]; then
  if bashio::config.has_value 'entso_token'; then
    ENTSO_TOKEN="$(bashio::config 'entso_token')"
    export ENTSO_TOKEN
  else
    bashio::log.error "ENTSO-E needs your own token (entso_token in the configuration)"
  fi
fi

# Key of the proxy: from the configuration, otherwise created once and kept in /data (survives updates and restarts)
# Format xxxx-yyyy-zzzz, created without 0, o, 1 and l (easy to mix up)
KEYF=/data/proxy-key
if bashio::config.true 'key_required'; then
  if bashio::config.has_value 'key'; then
    PROXY_KEY="$(bashio::config 'key' | tr 'A-Z' 'a-z')"
  else
    if [ ! -s "$KEYF" ]; then
      # A fixed amount of random bytes, filtered (not tr < /dev/urandom | head: bashio sets pipefail, and the pipe
      # ending early would stop the script). 256 bytes give about 32 allowed characters, 12 are needed
      a=""
      while [ "${#a}" -lt 12 ]; do
        a="$a$(head -c 256 /dev/urandom | LC_ALL=C tr -dc 'abcdefghijkmnpqrstuvwxyz23456789')"
      done
      (umask 077 && echo "${a:0:4}-${a:4:4}-${a:8:4}" > "$KEYF")
      bashio::log.info "Key of the proxy created"
    fi
    PROXY_KEY="$(cat "$KEYF")"
  fi
  export PROXY_KEY
else
  ARGS+=(--key false)
  bashio::log.warning "No key: anyone in the network can use the proxy"
fi

# Files for the users of the proxy and of the status page (nobody). Old ones are removed first: root has no right to change
# files of another user (AppArmor: only chown, setuid, setgid), and the container keeps them over a restart
mkdir -p /run/priceshift
rm -f /run/priceshift/ingress.json /run/priceshift/tls-cert.pem /run/priceshift/tls-key.pem

# HTTPS in addition to HTTP (own port): certificate of Home Assistant (/ssl), otherwise a self-signed one created once
# in /data (valid 10 years)
# The main script does not check the certificate: the connection is encrypted, the server is not verified
TLS=""
if bashio::config.true 'tls'; then
  CERT="/ssl/$(bashio::config 'certfile')"
  KEY="/ssl/$(bashio::config 'keyfile')"
  if [ ! -f "$CERT" ] || [ ! -f "$KEY" ]; then
    CERT=/data/tls-cert.pem
    KEY=/data/tls-key.pem
    if [ ! -s "$CERT" ] || [ ! -s "$KEY" ]; then
      openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 -subj "/CN=priceshift-proxy" \
        -keyout "$KEY" -out "$CERT" 2>/dev/null
      chmod 600 "$KEY"
      bashio::log.info "Self-signed certificate created"
    fi
  fi
  # Copied as root (only the owner can read them), then given to nobody - no change of permissions after that
  (umask 077 && cp "$CERT" /run/priceshift/tls-cert.pem && cp "$KEY" /run/priceshift/tls-key.pem)
  chown nobody /run/priceshift/tls-cert.pem /run/priceshift/tls-key.pem
  ARGS+=(--tls-cert /run/priceshift/tls-cert.pem --tls-key /run/priceshift/tls-key.pem --tls-port 8743)
  TLS=1
fi

# Address for the settings of the main script: address of Home Assistant and the port given to the add-on (a port left
# empty in the configuration is closed). With HTTPS only its address (HTTP is open too, see DOCS.md), otherwise HTTP
IP="$(bashio::network.ipv4_address 2>/dev/null | head -n 1 | cut -d/ -f1 || true)"
ADDR=""
for p in ${TLS:+8743} 8780; do
  PORT="$(bashio::app.port "$p")"
  if [ -z "$ADDR" ] && [ -n "$PORT" ] && [ "$PORT" != null ]; then
    S="http"
    [ "$p" = 8743 ] && S="https"
    ADDR="${S}://${IP:-<address of Home Assistant>}:${PORT}/prices${PROXY_KEY:+?k=$PROXY_KEY}"
  fi
done
if [ -n "$ADDR" ]; then
  # The key is hidden in the log (logs are often shared, for example when asking for help): it is on the status page
  # The first two characters are shown: in troubleshooting they tell which key is in use (a new, own or old one)
  # (bashio sets nounset: an unset key is written ${PROXY_KEY:-})
  bashio::log.info "**************************************************************************"
  bashio::log.info "Address for the settings of the main script (Price source: Own proxy):"
  K="${PROXY_KEY:-}"
  bashio::log.info "${ADDR/k=$K/k=${K:0:2}**-****-****}"
  [ -z "${PROXY_KEY:-}" ] || bashio::log.info "Show and copy it with the key on the status page: Open web UI"
  bashio::log.info "**************************************************************************"
else
  bashio::log.warning "No port of the proxy is open (Network in the configuration): the main script can't reach it"
fi

# Slug of the add-on for the link back to its page (local_..., or with the prefix of the repository): no link without it
SLUG="$(bashio::app.slug 2>/dev/null || true)"
[[ "$SLUG" =~ ^[a-z0-9_]+$ ]] || SLUG=""

# Settings for the status page (Ingress, service ingress): readable by its user only (the key is in them)
(umask 077 && jq -n --arg version "$(bashio::app.version)" --arg source "$SRC" --arg area "$AREA" --arg key "${PROXY_KEY:-}" \
  --arg addr "$ADDR" --argjson tls "$([ -n "$TLS" ] && echo true || echo false)" \
  --argjson recheck "$(bashio::config.true 'recheck' && echo true || echo false)" --arg slug "$SLUG" \
  '{version: $version, source: $source, area: $area, key: $key, addr: $addr, tls: $tls, recheck: $recheck, slug: $slug}' \
  > /run/priceshift/ingress.json)
chown nobody /run/priceshift/ingress.json

# Not as root: the proxy needs no rights (no files are written)
exec s6-setuidgid nobody node /opt/priceshift-proxy/node-run.js "${ARGS[@]}"
