# PriceShift proxy for Home Assistant

Suomeksi: [README.fi.md](README.fi.md)

Home Assistant add-on repository of the price proxy of [PriceShift](https://github.com/mattik-gh/priceshift-for-shelly)
(@mattik-gh). Not part of the original project shelly-porssisahko by Jussi Isotalo.

The add-on runs the proxy in its own container: it gets the day-ahead prices of one bidding zone from Nord Pool,
ENTSO-E or Energy-Charts and passes them on to the PriceShift script on your own Shelly devices. Home Assistant only hosts the
container, in which the price proxy of PriceShift runs as such.

For own use only, in your own network. The terms of the price sources do not allow sharing the prices.

## Requirements

- Home Assistant OS or Home Assistant Supervised: only they have apps, also known as add-ons.
- A 64-bit device: aarch64 (for example Raspberry Pi 4 or 5 with the 64-bit Home Assistant OS) or amd64.

**Without add-ons** (Home Assistant Container or Core, or no Home Assistant at all): use the proxy of the main project.
The same proxy comes with the main script as a program of its own, and it can be run with Node.js on any computer in your
own network, on Linux also with the install script. See the [README of the proxy](https://github.com/mattik-gh/priceshift-for-shelly/blob/main/proxy/README.md).

## Installation

[![Open the add-on in your Home Assistant](https://my.home-assistant.io/badges/supervisor_addon.svg)](https://my.home-assistant.io/redirect/supervisor_addon/?addon=63fd4fe4_priceshift_proxy&repository_url=https%3A%2F%2Fgithub.com%2Fmattik-gh%2Fpriceshift-proxy-for-ha)

1. The button above adds the repository to Home Assistant and opens the page of the add-on.
   Alternatively, the repository can be added manually: in Home Assistant **Settings > Apps** (add-ons) **> Install app**,
   menu (three dots) **> Repositories > Add**, enter `https://github.com/mattik-gh/priceshift-proxy-for-ha`, go back and
   reload the page. Search for **PriceShift**.
2. Install **PriceShift proxy**. In the configuration, choose the price source and the bidding zone, and with the source
   ENTSO-E also enter your own ENTSO-E token. Start the add-on.
3. Copy the address with the key from the status page (**Open web UI**: **Show** and **Copy**) to the settings of the main script (see [DOCS.md](priceshift-proxy/DOCS.md)).

## Development

The proxy is developed and tested in the main project. This repository only packages it:
`scripts/sync-proxy.sh` copies the files from a build of the main project (`dist/proxy/priceshift-proxy.tar.gz`).

Tests of the start of the add-on (`run.sh`) without Home Assistant: `bash tests/run-tests.sh` (needs Docker). A mock of the
Supervisor API (`tests/mock-supervisor.js`) answers the calls of bashio.

## License

GNU Affero General Public License v3.0 - [LICENSE.txt](LICENSE.txt)

(c) mattik-gh. The add-on packages the price proxy of PriceShift (by @mattik-gh). It is
not part of the original project [jisotalo/shelly-porssisahko](https://github.com/jisotalo/shelly-porssisahko) by Jussi
Isotalo. If you modify the add-on and share it further:

* keep the copyright and license notices
* mark the changes you have made
* publish the modified version with the same license together with its source code

If you use the add-on or its parts as part of a network service, also in the background, publish the changes you have
made with the same license, so that the improvements are available to everyone.

**Disclaimer.** The add-on is a hobby project, and it is provided as is without any warranty (see sections 15 and 16 of
the license). The author is not liable for any direct or indirect damage caused by the use of the add-on or by not being
able to use it. **By installing the add-on you accept that the author is not liable, and you take the risks and the
responsibility of the use.**
