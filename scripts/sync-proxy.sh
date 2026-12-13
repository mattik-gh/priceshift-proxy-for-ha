#!/bin/bash
#
# (c) mattik-gh - https://github.com/mattik-gh
# License: GNU Affero General Public License v3.0
# Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
#
# Copies the proxy files from a build of PriceShift (dist/proxy/priceshift-proxy.tar.gz) to the add-on.
# The proxy is developed and tested in that repository: nothing is changed here by hand.
#
# Usage: bash scripts/sync-proxy.sh <path to the PriceShift repository>
#   (run npm run build there first)
#
set -e

SRC="${1:?give the path to the PriceShift repository}"
PKG="$SRC/dist/proxy/priceshift-proxy.tar.gz"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$DIR/priceshift-proxy/rootfs/opt/priceshift-proxy"
FILES="node-run.js proxy-nordpool.js proxy-entso.js proxy-energycharts.js"

[ -f "$PKG" ] || { echo "Error: $PKG not found (npm run build)" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar xzf "$PKG" -C "$TMP"

mkdir -p "$DEST"
for f in $FILES; do
  install -m 644 "$TMP/priceshift-proxy/$f" "$DEST/$f"
done

# Version and build id of the proxy: write them to CHANGELOG.md with the new version of the add-on (the add-on has its own version)
#The published proxy is compacted (let VERSION="...", b:"..."), the source has spaces
V="$(grep -o 'let VERSION *= *"[^"]*"' "$DEST/proxy-nordpool.js" | cut -d'"' -f2)"
B="$(grep -o 'b: *"[0-9a-f]\{7\}"' "$DEST/proxy-nordpool.js" | cut -d'"' -f2)"
echo "Copied: $FILES (proxy $V, build ${B:-?})"
