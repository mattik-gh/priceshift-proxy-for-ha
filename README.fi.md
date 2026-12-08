# PriceShift-hintaproxy Home Assistantiin

In English: [README.md](README.md)

[PriceShiftin](https://github.com/mattik-gh/priceshift-for-shelly) (@mattik-gh) hintaproxy
Home Assistant -add-onina. Ei osa Jussi Isotalon alkuperäistä projektia shelly-porssisahko.

Add-on ajaa hintaproxya omassa kontissaan: se hakee yhden hinta-alueen vuorokausimarkkinan hinnat Nord Poolista,
ENTSO-E:stä tai Energy-Chartsista ja välittää ne omien Shelly-laitteidesi PriceShift-skripteille. Home Assistant vain ylläpitää konttia,
jossa PriceShiftin hintaproxy toimii sellaisenaan.

Vain omaan käyttöön, omassa verkossa. Hintalähteiden ehdot eivät salli hintojen jakamista.

## Vaatimukset

- Home Assistant OS tai Home Assistant Supervised: vain niissä on sovellukset eli add-onit.
- 64-bittinen laite: aarch64 (esimerkiksi Raspberry Pi 4 tai 5, 64-bittinen Home Assistant OS) tai amd64.

**Ilman add-oneja** (Home Assistant Container tai Core, tai ei Home Assistantia lainkaan): käytä pääprojektin omaa
proxya. Sama proxy on pääskriptin mukana omana ohjelmanaan, ja sen voi ajaa Node.js:llä missä tahansa koneessa omassa
verkossa, Linuxiin myös asennusskriptillä. Ks. [proxyn ohje](https://github.com/mattik-gh/priceshift-for-shelly/blob/main/proxy/README.fi.md).

## Asennus

[![Avaa lisäosa Home Assistantissasi](https://my.home-assistant.io/badges/supervisor_addon.svg)](https://my.home-assistant.io/redirect/supervisor_addon/?addon=63fd4fe4_priceshift_proxy&repository_url=https%3A%2F%2Fgithub.com%2Fmattik-gh%2Fpriceshift-proxy-for-ha)

1. Yllä oleva painike lisää repositorion Home Assistantiin ja avaa lisäosan sivun.
   Vaihtoehtoisesti repositorion voi lisätä käsin: Home Assistantissa **Asetukset > Sovellukset** (lisäosat) **> Asenna sovellus**,
   valikko (kolme pistettä) **> Tietovarastot > Lisää**, anna osoite `https://github.com/mattik-gh/priceshift-proxy-for-ha`,
   palaa takaisin ja lataa sivu uudelleen. Hae nimellä **PriceShift**.
2. Asenna **PriceShift proxy**. Valitse asetuksissa hintalähde sekä hinta-alue, ja mikäli hintalähde on ENTSO-E, anna myös
   oma ENTSO-E-token. Käynnistä lisäosa.
3. Kopioi osoite avaimineen tilasivulta (**Avaa verkkokäyttöliittymä**: **Näytä** ja **Kopioi**) pääskriptin asetuksiin (ks. [DOCS.md](priceshift-proxy/DOCS.md#suomeksi)).

## Kehitys

Proxyä kehitetään ja testataan pääprojektissa. Tämä repo vain paketoi sen: `scripts/sync-proxy.sh` kopioi tiedostot
pääprojektin koontiversiosta (`dist/proxy/priceshift-proxy.tar.gz`).

Add-onin käynnistyksen (`run.sh`) testit ilman Home Assistantia: `bash tests/run-tests.sh` (vaatii Dockerin).
Supervisor-rajapinnan jäljitelmä (`tests/mock-supervisor.js`) vastaa bashion kutsuihin.

## Lisenssi

GNU Affero General Public License v3.0 - [LICENSE.txt](LICENSE.txt)

(c) mattik-gh. Add-on paketoi PriceShiftin (@mattik-gh) hintaproxyn. Se ei ole osa Jussi
Isotalon alkuperäistä projektia [jisotalo/shelly-porssisahko](https://github.com/jisotalo/shelly-porssisahko). Jos
muokkaat add-onia ja jaat sitä edelleen:

* säilytä tekijänoikeus- ja lisenssimerkinnät
* merkitse tekemäsi muutokset
* julkaise muokattu versio samalla lisenssillä lähdekoodeineen

Jos käytät add-onia tai sen osia osana verkkopalvelua, myös taustalla, julkaise tekemäsi muutokset samalla lisenssillä,
jotta parannukset tulevat kaikkien käyttöön.

**Vastuuvapaus.** Add-on on harrastusprojekti, ja se toimitetaan sellaisenaan ilman minkäänlaista takuuta (ks. lisenssin
kohdat 15 ja 16). Tekijä ei vastaa suorista eikä välillisistä vahingoista, jotka aiheutuvat add-onin käytöstä tai siitä,
ettei sitä voi käyttää. **Asentamalla add-onin hyväksyt, että tekijä ei ole vastuussa, ja otat käytön riskit ja
vastuun itsellesi.**
