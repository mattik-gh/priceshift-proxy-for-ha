#!/bin/bash
#
# (c) mattik-gh - https://github.com/mattik-gh
# License: GNU Affero General Public License v3.0
# Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
#
# Tests of run.sh (start of the add-on) with a mock of the Supervisor API (tests/mock-supervisor.js), without Home Assistant.
# Builds the image, runs each case in its own container and checks the log and the answers of the proxy.
# The proxy fetches real prices from Nord Pool and Energy-Charts (a few requests).
#
# Usage: bash tests/run-tests.sh [aarch64|amd64]   (default: the architecture of this computer)
# Needs Docker. Leaves nothing behind (image, containers, network and temporary folders are removed).
#
set -u

DIR="$(cd "$(dirname "$0")/.." && pwd)"
ARCH="${1:-$(uname -m | sed 's/arm64/aarch64/;s/x86_64/amd64/')}"
IMG=priceshift-proxy-test
NET=priceshift-proxy-test
TMP="$(mktemp -d)"
PASS=0
FAIL=0

cleanup() {
  docker rm -f px-sup px-addon >/dev/null 2>&1
  docker network rm "$NET" >/dev/null 2>&1
  docker rmi "$IMG" >/dev/null 2>&1
  rm -rf "$TMP"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); echo "  ok: $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  VIRHE: $1"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

echo "Kuva ($ARCH)..."
PLATFORM="linux/$(sed 's/aarch64/arm64/' <<<"$ARCH")"
docker build -q --platform "$PLATFORM" -t "$IMG" "$DIR/priceshift-proxy" >/dev/null || exit 1
docker network create "$NET" >/dev/null

# Mock of the Supervisor (name "supervisor" in the network)
mkdir -p "$TMP/mock"
docker run -d --name px-sup --network "$NET" --network-alias supervisor -v "$TMP/mock:/mock:ro" \
  -v "$DIR/tests/mock-supervisor.js:/mock-supervisor.js:ro" --entrypoint node "$IMG" /mock-supervisor.js >/dev/null

# Starts the add-on: $1 = options (JSON), $2 = ports (JSON), $3 = folder of /data, $4 = folder of /ssl (optional)
# Waits until the proxy answers or the container stops (at most 30 s), the log is in $LOG
start() {
  docker rm -f px-addon >/dev/null 2>&1
  echo "$1" > "$TMP/mock/options.json"
  echo "$2" > "$TMP/mock/network.json"
  mkdir -p "$3"
  local ssl=()
  [ -n "${4:-}" ] && ssl=(-v "$4:/ssl:ro")
  # Capabilities as in Home Assistant with the AppArmor profile (apparmor.txt): only these, nothing else of Docker
  docker run -d --name px-addon --network "$NET" --cap-drop ALL --cap-add CHOWN --cap-add SETUID --cap-add SETGID \
    --cap-add KILL -e SUPERVISOR_TOKEN=test-token -v "$3:/data" ${ssl[@]+"${ssl[@]}"} \
    -p 127.0.0.1:18080:8780 -p 127.0.0.1:18443:8743 "$IMG" >/dev/null
  for _ in $(seq 1 60); do
    LOG="$(docker logs px-addon 2>&1)"
    [ "$(docker inspect -f '{{.State.Running}}' px-addon)" = true ] || break
    curl -s -m 1 -o /dev/null "http://127.0.0.1:18080/prices?r=s" && break
    sleep 0.5
  done
  sleep 1
  LOG="$(docker logs px-addon 2>&1)"
}
code() { curl -sk -m 3 -o /dev/null -w '%{http_code}' "$@"; }
PORTS='{"8780/tcp": 8780, "8743/tcp": 8743}'

echo "1. Oletukset: avain luodaan /data-kansioon, osoite lokiin, avain tarvitaan"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d1"
KEY="$(cat "$TMP/d1/proxy-key" 2>/dev/null)"
check "avain muotoa xxxx-yyyy-zzzz ilman 0, o, 1, l" '[[ "$KEY" =~ ^[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}$ ]]'
check "lokissa: avain luotu" 'grep -q "Key of the proxy created" <<<"$LOG"'
check "lokissa: HTTP-osoite tähtirivien välissä, avain piilotettu" 'grep -A1 "Address for the settings of the main script" <<<"$LOG" | grep -q "http://192.168.1.50:8780/prices?k=${KEY:0:2}\*\*-\*\*\*\*-\*\*\*\*" && [ "$(grep -c "\*\*\*\*\*\*\*\*\*\*" <<<"$LOG")" = 2 ] && grep -q "status page: Open web UI" <<<"$LOG"'
check "avain ei näy lokissa" '! grep -q "$KEY" <<<"$LOG"'
check "ei HTTPS-osoitetta ilman valintaa" '! grep -q "https://192.168" <<<"$LOG"'
check "ilman avainta 401" '[ "$(code "http://127.0.0.1:18080/prices?r=s")" = 401 ]'
check "avaimella 200" '[ "$(code "http://127.0.0.1:18080/prices?r=s&k=$KEY")" = 200 ]'
PXID="$(cat "$TMP/d1/proxy-id" 2>/dev/null)"
DELAY1="$(curl -s "http://127.0.0.1:18080/prices?r=s&p=0&k=$KEY" | jq -r .delay)"
check "viiveen tunniste luotu /data-kansioon (32 heksamerkkiä) ja annettu proxylle" '[[ "$PXID" =~ ^[0-9a-f]{32}$ ]] && docker exec px-addon ps -o args | grep node-run | grep -q -- "--id $PXID"'
check "proxy ei pyöri rootina" '[ "$(docker exec px-addon ps -o user,args | grep node-run | grep -v grep | awk "{print \$1}")" = nobody ]'
check "ei vanhentuneiden bashio-funktioiden varoituksia" '! grep -qi "deprecated" <<<"$LOG"'
check "proxyn lyhyt käynnistysrivi, ei paikkamerkkejä" 'grep -q "proxy-nordpool 11\.[0-9]*\.[0-9]* (build [0-9a-f]*) started, area FI" <<<"$LOG" && ! grep -q "<address of this computer>" <<<"$LOG"'
check "tekijä, lisenssi ja takuun puuttuminen lyhyesti" 'grep -q "(c) mattik-gh, AGPL-3.0, no warranty: https://github.com/mattik-gh/priceshift-for-shelly" <<<"$LOG"'
check "proxyn rivit paikallisella ajalla, ei UTC-muodossa" '! grep -qE "[0-9]T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z" <<<"$LOG"'

echo "1b. Tilasivu (Ingress): vain Supervisorista ja kontin sisältä, tila ja asetukset"
ST="$(docker exec px-addon curl -s http://127.0.0.1:8099/status.json)"
check "status.json: proxy vastaa ja tila mukana" '[ "$(jq -r ".proxy.ok" <<<"$ST")" = true ] && [ "$(jq -r ".proxy.status.area" <<<"$ST")" = FI ]'
check "status.json: add-onin versio, osoite ja avain" '[ "$(jq -r ".conf.version" <<<"$ST")" = 0.0.0-test ] && [ "$(jq -r ".conf.key" <<<"$ST")" = "$KEY" ] && jq -r ".conf.addr" <<<"$ST" | grep -q "http://192.168.1.50:8780/prices?k=$KEY"'
check "takaisin-linkin tunniste tilasivun asetuksissa, linkki sivulla" '[ "$(docker exec -u nobody px-addon cat /run/priceshift/ingress.json | jq -r .slug)" = local_priceshift_proxy ] && docker exec px-addon curl -s http://127.0.0.1:8099/ | grep -q "/_my_redirect/supervisor_addon?addon="'
check "tilasivun kieli Home Assistantin käyttäjän kielestä, selaimen kieli varalla" 'P="$(docker exec px-addon curl -s http://127.0.0.1:8099/)" && grep -q "window.top.document.documentElement.lang" <<<"$P" && grep -q "return navigator.language" <<<"$P"'
for L in fi sv; do
  check "asetusten käännös $L.yaml: samat kohdat kuin en.yaml" \
    'diff <(grep -o "^ *[^ :]*:" "$DIR/priceshift-proxy/translations/en.yaml") <(grep -o "^ *[^ :]*:" "$DIR/priceshift-proxy/translations/$L.yaml") >/dev/null'
done
check "tilasivun tekstit kaikilla kielillä (en, fi, sv)" \
  'node -e "const s=require(\"fs\").readFileSync(process.argv[1],\"utf8\");const b=s.slice(s.indexOf(\"const T = {\"),s.indexOf(\"};\",s.indexOf(\"const T = {\")));const r=b.match(/^  \\w+: \\[.*\\],?$/gm);process.exit(r.length>50&&r.every(x=>x.split(\"\x27, \x27\").length===3)?0:1)" "$DIR/priceshift-proxy/rootfs/opt/ingress/index.html"'
check "sivu tarjoillaan" 'docker exec px-addon curl -s http://127.0.0.1:8099/ | grep -q "PriceShift proxy"'
check "muualta (ei Supervisor) 403" '[ "$(docker exec px-sup node -e "fetch(\"http://px-addon:8099/status.json\").then(r=>console.log(r.status))")" = 403 ]'
check "asetustiedosto vain proxyn käyttäjälle" '[ "$(docker exec px-addon stat -c "%U %a" /run/priceshift/ingress.json)" = "nobody 600" ]'
check "vahtikoiran /health: 200, kun proxy vastaa" '[ "$(docker exec px-addon curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8099/health)" = 200 ]'
# Proxy paused (does not answer), status page restarted: at its start 200 "starting", after STARTUP_GRACE (30 s) 503
PXPID="$(docker exec px-addon pgrep -f node-run.js)"
docker exec px-addon kill -STOP "$PXPID"
docker exec px-addon s6-svc -r /run/service/ingress
for _ in $(seq 1 20); do docker exec px-addon curl -s -o /dev/null http://127.0.0.1:8099/ && break; sleep 0.5; done
check "vahtikoiran /health käynnistyksessä: 200 starting, vaikka proxy ei vielä vastaa" '[ "$(docker exec px-addon curl -s -m 10 http://127.0.0.1:8099/health)" = starting ]'
sleep 26
check "vahtikoiran /health käynnistyksen jälkeen: 503, kun proxy ei vastaa" '[ "$(docker exec px-addon curl -s -m 10 -o /dev/null -w "%{http_code}" http://127.0.0.1:8099/health)" = 503 ]'
docker exec px-addon kill -CONT "$PXPID"
check "tilasivu ei pyöri rootina" '[ "$(docker exec px-addon ps -o user,args | grep ingress.js | grep -v grep | awk "{print \$1}")" = nobody ]'

echo "2. Uudelleenkäynnistys: sama avain"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d1"
check "avain ennallaan" '[ "$(cat "$TMP/d1/proxy-key")" = "$KEY" ] && ! grep -q "Key of the proxy created" <<<"$LOG"'
check "sama avain kelpaa" '[ "$(code "http://127.0.0.1:18080/prices?r=s&k=$KEY")" = 200 ]'
check "sama viiveen tunniste ja viive" '[ "$(cat "$TMP/d1/proxy-id")" = "$PXID" ] && [ "$(curl -s "http://127.0.0.1:18080/prices?r=s&p=0&k=$KEY" | jq -r .delay)" = "$DELAY1" ]'

echo "3. Oma avain isoilla kirjaimilla"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"key":"ABCD-EFGH-2345","tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d3"
check "eri asennuksella (oma /data) eri viiveen tunniste" '[[ "$(cat "$TMP/d3/proxy-id")" =~ ^[0-9a-f]{32}$ ]] && [ "$(cat "$TMP/d3/proxy-id")" != "$PXID" ]'
check "oma avain pienillä kirjaimilla tilasivun asetuksissa, ei lokissa" '[ "$(docker exec -u nobody px-addon cat /run/priceshift/ingress.json | jq -r .key)" = abcd-efgh-2345 ] && ! grep -qi "abcd-efgh-2345" <<<"$LOG"'
check "oma avain kelpaa" '[ "$(code "http://127.0.0.1:18080/prices?r=s&k=abcd-efgh-2345")" = 200 ]'
check "avainta ei luotu" '[ ! -e "$TMP/d3/proxy-key" ]'

echo "4. Avain pois käytöstä"
start '{"source":"nordpool","area":"FI","recheck":false,"key_required":false,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d4"
check "varoitus lokissa" 'grep -q "No key: anyone in the network can use the proxy" <<<"$LOG"'
check "ilman avainta 200" '[ "$(code "http://127.0.0.1:18080/prices?r=s")" = 200 ]'
check "osoite ilman ?k= ja ilman tilasivun avainohjetta" 'grep -q "http://192.168.1.50:8780/prices" <<<"$LOG" && ! grep -q "prices?k=" <<<"$LOG" && ! grep -q "status page: Open web UI" <<<"$LOG"'

echo "5. HTTPS ilman omaa varmennetta: itse allekirjoitettu /data-kansioon, molemmat portit"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":true,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d5"
K5="$(cat "$TMP/d5/proxy-key")"
check "varmenne luotu" 'grep -q "Self-signed certificate created" <<<"$LOG" && [ -s "$TMP/d5/tls-cert.pem" ] && [ -s "$TMP/d5/tls-key.pem" ]'
check "yksityinen avain vain omistajalle (600)" '[ "$(stat -f %Lp "$TMP/d5/tls-key.pem" 2>/dev/null || stat -c %a "$TMP/d5/tls-key.pem" 2>/dev/null)" = 600 ]'
check "lokissa vain HTTPS-osoite" 'grep -q "https://192.168.1.50:8743/prices?k=${K5:0:2}\*\*-\*\*\*\*-\*\*\*\*" <<<"$LOG" && ! grep -q "http://192.168.1.50:8780" <<<"$LOG"'
check "HTTPS avaimella 200" '[ "$(code "https://127.0.0.1:18443/prices?r=s&k=$K5")" = 200 ]'
check "HTTP samaan aikaan 200" '[ "$(code "http://127.0.0.1:18080/prices?r=s&k=$K5")" = 200 ]'
FP1="$(echo | openssl s_client -connect 127.0.0.1:18443 2>/dev/null | openssl x509 -noout -fingerprint 2>/dev/null)"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":true,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d5"
FP2="$(echo | openssl s_client -connect 127.0.0.1:18443 2>/dev/null | openssl x509 -noout -fingerprint 2>/dev/null)"
docker restart px-addon >/dev/null
for _ in $(seq 1 60); do curl -sk -m 1 -o /dev/null "https://127.0.0.1:18443/prices?r=s" && break; sleep 0.5; done
check "saman kontin uudelleenkäynnistys (kuten Home Assistant): HTTPS toimii, vanhat tiedostot eivät estä" '[ "$(code "https://127.0.0.1:18443/prices?r=s&k=$K5")" = 200 ] && [ "$(docker inspect -f "{{.State.Running}}" px-addon)" = true ]'
check "uudelleenkäynnistys: sama varmenne" '[ -n "$FP1" ] && [ "$FP1" = "$FP2" ] && ! grep -q "Self-signed certificate created" <<<"$LOG"'

# Stop as in Home Assistant (Docker timeout 10 s): s6 stops the services of nobody quickly (needs kill), not killed by Docker
T0="$(python3 -c 'import time; print(time.time())')"
docker stop -t 15 px-addon >/dev/null
STOP="$(python3 -c "import time; print(round(time.time() - $T0, 1))")"
check "pysäytys alle 6 s (s6 sammuttaa proxyn ja tilasivun, ei Dockerin aikarajaa): $STOP s" 'python3 -c "import sys; sys.exit(0 if $STOP < 6 else 1)" && grep -q "service ingress successfully stopped" <<<"$(docker logs px-addon 2>&1)"'

echo "6. HTTPS omalla varmenteella (/ssl)"
mkdir -p "$TMP/ssl"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj "/CN=oma-testivarmenne" \
  -keyout "$TMP/ssl/privkey.pem" -out "$TMP/ssl/fullchain.pem" 2>/dev/null
chmod 600 "$TMP/ssl/privkey.pem"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":true,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d6" "$TMP/ssl"
SUBJ="$(echo | openssl s_client -connect 127.0.0.1:18443 2>/dev/null | openssl x509 -noout -subject 2>/dev/null)"
check "palvelin käyttää /ssl-varmennetta" 'grep -q "oma-testivarmenne" <<<"$SUBJ"'
check "ei itse allekirjoitettua" '[ ! -e "$TMP/d6/tls-cert.pem" ]'

echo "7. Portit suljettu"
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":true,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' '{"8780/tcp": 8780, "8743/tcp": null}' "$TMP/d7"
check "HTTPS-portti suljettu: HTTP-osoite" 'grep -q "http://192.168.1.50:8780/prices" <<<"$LOG" && ! grep -q "https://192.168" <<<"$LOG"'
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' '{"8780/tcp": null, "8743/tcp": null}' "$TMP/d7"
check "varoitus: yksikään portti ei auki" 'grep -q "No port of the proxy is open" <<<"$LOG"'
start '{"source":"nordpool","area":"FI","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' '{"8780/tcp": 18081, "8743/tcp": 8743}' "$TMP/d7"
check "osoitteessa isännän portti (18081)" 'grep -q "http://192.168.1.50:18081/prices" <<<"$LOG"'

echo "8. Virheelliset asetukset: add-on käynnistyy silti (asetuksiin pääsee), virhe lokissa ja proxyn tilassa"
# Proxyn asetusvirhe (stop) tilasta avaimella
stopis() { curl -s -m 3 "http://127.0.0.1:18080/prices?r=s&k=$(cat "$TMP/d8/proxy-key")" | grep -q "\"stop\":\"$1\""; }
running() { [ "$(docker inspect -f '{{.State.Running}}' px-addon)" = true ]; }
start '{"source":"nordpool","area":"","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d8"
check "alue puuttuu: selvä virhe" 'grep -q "Set the bidding zone (area)" <<<"$LOG"'
check "alue puuttuu: käynnissä, tilassa asetusvirhe" 'running && stopis "area not set"'
start '{"source":"entso","area":"FI","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d8"
check "ENTSO-E ilman tokenia: selvä virhe" 'grep -q "ENTSO-E needs your own token" <<<"$LOG"'
check "ENTSO-E ilman tokenia: käynnissä, tilassa asetusvirhe" 'running && stopis "no token (ENTSO_TOKEN)"'
start '{"source":"nordpool","area":"BG","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d8"
check "Nord Pool ja vain ENTSO-E:n ja Energy-Chartsin alue: selvä virhe" 'grep -q "The area BG is available only with the price source entso or energycharts, not with nordpool" <<<"$LOG"'
check "Nord Pool ja väärä alue: käynnissä, tilassa asetusvirhe" 'running && stopis "unknown area BG"'
start '{"source":"energycharts","area":"MK","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d8"
check "Energy-Charts ja vain ENTSO-E:n alue: selvä virhe" 'grep -q "The area MK is available only with the price source entso, not with energycharts" <<<"$LOG"'
start '{"source":"entso","area":"CH","recheck":true,"key_required":true,"entso_token":"testi-token-123","tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d8"
check "ENTSO-E ja vain Energy-Chartsin alue: selvä virhe" 'grep -q "The area CH is available only with the price source energycharts, not with entso" <<<"$LOG"'
start '{"source":"entso","area":"FI","recheck":true,"key_required":true,"entso_token":"testi-token-123","tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d8"
check "ENTSO-E: token ei näy lokissa eikä komentorivillä" '! grep -q "testi-token-123" <<<"$LOG" && ! docker exec px-addon ps -o args | grep -q "testi-token-123"'
check "ENTSO-E: avain ei näy komentorivillä" '! docker exec px-addon ps -o args | grep -q "$(cat "$TMP/d8/proxy-key")"'

echo "9. Energy-Charts"
start '{"source":"energycharts","area":"SE3","recheck":true,"key_required":true,"tls":false,"certfile":"fullchain.pem","keyfile":"privkey.pem"}' "$PORTS" "$TMP/d9"
check "Energy-Charts-proxy käynnistyy" 'grep -q "proxy-energycharts 11\.[0-9]*\.[0-9]* (build [0-9a-f]*) started, area SE3" <<<"$LOG"'
sleep 5
check "Energy-Charts: tilassa lähde ja tämän päivän hinnat" 'curl -s -m 3 "http://127.0.0.1:18080/prices?r=s&k=$(cat "$TMP/d9/proxy-key")" | grep -q "\"src\":\"Energy-Charts\".*\"n\":9[26]\|\"n\":9[26].*\"src\":\"Energy-Charts\""'

echo
echo "Tulos: $PASS ok, $FAIL virhettä"
[ "$FAIL" = 0 ]
