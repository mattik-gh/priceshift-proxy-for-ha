# Changelog

The add-on has its own version. Each version tells the version of the proxy in it (PriceShift, before shelly-porssisahko).

## 1.1.0

- Swedish: the settings and the status page in Swedish when Home Assistant is in Swedish. Other languages than Finnish
  and Swedish: English as before. The documentation stays in English and Finnish
- Proxy 11.1.0 (build b7061fc), the version published with PriceShift 11.1.0: no functional changes in Home Assistant,
  the version is the same as PriceShift's. The code part of the proxy files is compacted

## 1.0.0

- First published version: no longer shown as experimental in Home Assistant
- Proxy 11.0.0, the version published with PriceShift 11.0.0: no functional changes (internal name of a parameter)

## 0.5.4

- Proxy 11.0.0 (build 0993489): tomorrow's prices are fetched at about 13:30-13:40 CET (before 13:30-13:35),
  away from the round times when many other clients fetch the prices (fewer failed requests to a busy source). The
  address for the main script is shown as Price source: Own proxy (before Country) in the log and in the instructions
- Instructions: the address with the key is copied from the status page (the log hides the key)

## 0.5.3

- A wrong or missing setting (ENTSO-E token, bidding zone not available with the price source) no longer stops the
  add-on: it starts anyway, fetches no prices and shows the error on the status page (settings error) and in the log.
  Before, the add-on stopped at once, and its status page could not be opened
- Proxy 11.0.0: node-run.js starts the proxy also without the ENTSO-E token or an area (settings error in the status)

## 0.5.2

- Energy-Charts proxy (build c80265b): never more than two requests to Energy-Charts in a minute (the limit of the
  source for one address): yesterday's last hour and today are fetched at once (3 s apart) and tomorrow after 70 s at
  the earliest (before: 35 s between all requests, so today's prices came only after about one minute)

## 0.5.1

- Energy-Charts proxy (build dd912cd): at least 35 s between the requests to Energy-Charts (the source allows 2 requests
  per minute from one address). In the areas of Eastern European time (for example FI) three delivery days are needed at
  the start, and the third one was rejected (429): now they are fetched about one minute apart

## 0.5.0

- New price source **Energy-Charts** (`energycharts`): no registration, 40 areas (also Switzerland `CH`, not North
  Macedonia `MK`). The proxy fetches the prices once for all your devices, so the request limit of Energy-Charts does
  not matter. In some areas the prices may only be used privately (the terms are told in every response of the source)
- Bidding zone: `CH` added; `MK` moved to the end of the list. At the start the add-on tells which sources have the area,
  if the selected source does not have it
- Proxy 11.0.0 (build 190a287): the Energy-Charts proxy included

## 0.4.3

- Proxy 11.0.0 (build 09ccd9c): when the prices of the requested day are not there yet, the answer 503 has the header
  Retry-After (when the proxy gets them itself + 30 s), so the PriceShift script waits without an error. The
  Retry-After wait of the source is at most one hour, and the time of the next try is written to the log

## 0.4.2

- Shorter name **PriceShift proxy** (before: PriceShift price proxy, "price" twice), also on the status page. The logo stays

## 0.4.1

- Status page: the title in Finnish "PriceShift hintaproxy" (without the hyphen, like before)
- Proxy 11.0.0 (build bc5e6e2): the ENTSO-E proxy reads the key only from the settings (the KVS memory of a Shelly is not
  used on Node.js), tests of the main project for the rare error cases

## 0.4.0

- New name **PriceShift price proxy** (before: Pörssisähkö price proxy), slug `priceshift_proxy`, repository
  priceshift-proxy-for-ha, sidebar name PriceShift, logo. Home Assistant sees it as a new add-on: install it, enter the
  settings and the key again and remove the old add-on
- Proxy 11.0.0 (build ca669aa): PriceShift (before shelly-porssisahko 10.1.0)

## 0.3.18

- DOCS and the option descriptions: the ENTSO-E token is free but needs a registration (link to the
  Transparency Platform), the areas after PL (Poland) in the drop-down list only with entso

## 0.3.17

- Sidebar: icon mdi:flash (before: the default puzzle piece) and the short name Pörssisähkö

## 0.3.16

- DOCS: "Suomeksi alempana ↓" as text, not a link (the Documentation tab of Home Assistant has no anchors in the page)

## 0.3.15

- Device-specific delay of the price requests from an id created once in /data (before: from the name of the
  container, the same for all users of the add-on, so all proxies requested at the same moment). Proxy: --id
  (node-run.js of the main project)

## 0.3.14

- The base image in the Dockerfile (ghcr.io/home-assistant/base:3.24, the same Alpine series), build.yaml removed: it is
  deprecated since Supervisor 2026.04 (a warning in its log). Builds also with older Supervisors

## 0.3.13

- Watchdog: no warning "missing application response" at the start - the status page answers ok for 30 s after its
  start, before the proxy answers. A proxy that does not start is still found by a later check

## 0.3.12

- Fixed: a stop or restart took 10 s (since 0.3.6): AppArmor did not allow s6 to stop the proxy and the status page,
  so Docker killed the container after its timeout. Now they stop at once (capability kill)

## 0.3.11

- Status page in the language of the user in Home Assistant (before: the language of the browser, which is still used
  when the page is opened directly)
- DOCS: the button Avaa verkkokäyttöliittymä with the same name everywhere in Finnish

## 0.3.10

- Description of the add-on without parentheses: "from Nord Pool or ENTSO-E", "For use in your own network."

## 0.3.9

- No changes to 0.3.8: a new version so that its final status page (position of the link) comes with an update

## 0.3.8

- Status page: link back to the page of the add-on (← Back), with the address Home Assistant has in the browser

## 0.3.7

- Fixed: with HTTPS the add-on did not start again after a restart (0.3.6: files of the previous start could not be replaced
  with the narrower AppArmor rights). The files are now in /run/porssisahko and replaced at every start
- Status page: settings shown as unknown (-) when the add-on did not start

## 0.3.6

- Log: the key is hidden in the address except its first two characters (logs are often shared): show and copy it on the status page
- Watchdog: checks through the status page that the proxy answers (works also with changed or closed ports)
- Bidding zone from a list (areas of Nord Pool and ENTSO-E); an ENTSO-E-only area with nordpool stops with a clear message
- AppArmor: fewer capabilities (chown, setuid, setgid)
- Documentation: renewal of a certificate in /ssl (no action needed for Shelly devices)

## 0.3.5

- Status page: title in Finnish "Pörssisähkö hintaproxy"

## 0.3.4

- Status page: versions without the build id (the build id is in the log)

## 0.3.3

- Status page: clearer names for the sizes of the answer (prices) and of the HTTP headers

## 0.3.2

- Status page: shorter help below the address, memory before the start time, durations of the request and of the parsing on their own rows (under a millisecond: < 1 ms)

## 0.3.1

- Status page: Overview with the start time and memory (one card less), the address titled "Address for fetching the
  prices" with a short help, the time when tomorrow's prices are requested in the time of the area (e.g. 14:34 EET),
  requests to the source and answered price requests on their own rows

## 0.3.0

- Status page in Home Assistant (Ingress, Open web UI): the state of the proxy and its price source - prices in the cache,
  requests, errors, check before midnight - and the address for the main script (key hidden, Show and Copy). Only for
  the users of Home Assistant, the port is not open to the network. Updated every minute, Finnish or English by the browser
- Security rating 8 (Ingress)

## 0.2.8

- Log: after the start line of the proxy a short line with the copyright, the license and no warranty

## 0.2.7

- Copyright and license notices in the files, license and disclaimer in the READMEs and the documentation

## 0.2.6

- AppArmor profile (security rating 6)

## 0.2.5

- Documentation in English and Finnish, backups (the key is in them)
- Marked as experimental until the first published version

## 0.2.4

- Icon and logo in amber colors (lighter, readable in the light and the dark theme)

## 0.2.3

- Log: the address for the main script is shown between lines of stars, and only one: HTTPS when it is on, otherwise HTTP

## 0.2.2

- Proxy 10.1.0 (build 6c82738)
- Default ports 8780 (HTTP) and 8743 (HTTPS) instead of 8080 and 8443, which are often in use by other services.
  After the update, check the ports under Network and the address in the log, and update the address in the main script
- Documentation: what to do if a port is already in use

## 0.2.1

- Proxy 10.1.0 (build 6c82738)
- Started just before midnight: tomorrow's prices are not fetched twice (the check before midnight skips prices fetched after its start)

## 0.2.0

- Proxy 10.1.0 (build 037dabc)
- Log: the start line of the proxy is short (the addresses are shown above it), and the lines of the proxy are in local time
- Watchdog: checks that the HTTP port answers
- Icon and logo
- Fixed: the add-on stopped without a message at the first start (creating the key)

## 0.1.0

- First version: the price proxy of shelly-porssisahko 10.1.0 (Nord Pool and ENTSO-E) as a Home Assistant add-on
