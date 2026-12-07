# Home Assistant add-on: price proxy of PriceShift
# (c) mattik-gh - https://github.com/mattik-gh
# License: GNU Affero General Public License v3.0
# Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly

# Base image of Home Assistant (Alpine Linux, s6-overlay and bashio; amd64 and aarch64 in the same image), maintained by
# the Home Assistant project. Pinned to the Alpine series 3.24: its fixes come automatically when the container is
# built, a new series with a new version of the add-on
FROM ghcr.io/home-assistant/base:3.24

# Node.js from the packages of Alpine (the proxy needs Node.js 18 or newer, no npm packages)
# OpenSSL only for a self-signed certificate (HTTPS without own certificates)
RUN apk add --no-cache nodejs openssl

# Start script and the proxy files (node-run.js, proxy-nordpool.js, proxy-entso.js, proxy-energycharts.js - see scripts/sync-proxy.sh)
COPY rootfs /
RUN chmod a+x /run.sh /etc/s6-overlay/s6-rc.d/ingress/run

CMD [ "/run.sh" ]
