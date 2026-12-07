# PriceShift proxy

Suomeksi alempana ↓

Gets the day-ahead electricity prices of one bidding zone from Nord Pool, ENTSO-E or Energy-Charts, keeps them in its cache and passes
them on to the [PriceShift](https://github.com/mattik-gh/priceshift-for-shelly) script on your own Shelly devices.
The proxy is the same as in that project (`proxy/node-run.js`), here in its own container: Home Assistant only hosts it.

**For own use only, in your own network.** The terms of the price sources do not allow sharing the prices. Don't open
the port of the add-on to the internet.

## Configuration

| Option | Meaning |
| --- | --- |
| Price source | `nordpool`, `entso` or `energycharts`. ENTSO-E needs your own token, which is free but needs a registration. Nord Pool and Energy-Charts need no registration. |
| Bidding zone | From the list, for example `FI`, `SE3`, `NO1`, `DK1` or `DE-LU`. The time zone comes from the area. In the drop-down list, the areas after `PL` (Poland), `CZ` ... `GR`, work with `entso` and `energycharts`, `MK` only with `entso` and `CH` only with `energycharts`. |
| ENTSO-E token | Only with `entso`. Registration and the token: [ENTSO-E Transparency Platform](https://transparency.entsoe.eu/) |
| Key required | On (recommended): all requests need the key. Off: anyone in the network can use the proxy. |
| Own key | Format `xxxx-yyyy-zzzz` (0-9, a-z). Empty: the add-on creates a key at the first start and keeps it. |
| Check before midnight | Tomorrow's prices are checked again before midnight. |
| HTTPS | HTTPS in addition to HTTP: the certificate files in `/ssl` (Certificate, Private key), otherwise a self-signed certificate created once. |

If a setting is wrong or missing (for example the ENTSO-E token), the add-on starts anyway but fetches no prices: the
error is shown on the status page (settings error) and in the log, so you can fix the setting and restart the add-on.

The ports are set under **Network**: HTTP 8780 and HTTPS 8743 (only with the option HTTPS). A port left empty is closed.
Both can be open at the same time, for example HTTPS for the main script and HTTP for another application. Over HTTP the
key and the prices are not encrypted.

If the add-on does not start and the log of the Supervisor tells that the port is already in use, change the port under
**Network** (for example 8781). The address in the log of the add-on uses the port you set.

## Status page

**Open web UI** on the page of the add-on shows the technical state of the proxy: the price source and the area, the
prices in the cache (days, counts, when fetched), the requests to the source (duration, size, headers), errors, the
check before midnight, and the address for the main script (the key hidden: **Show** and **Copy**). The page is only for
the users of Home Assistant (the port is not open to the network), and it is updated every minute. **← Back** returns to
the page of the add-on. The status page can be added to the sidebar on the page of the add-on (Show in sidebar).

## Settings of the main script

The address with the key is on the status page (**Open web UI**: **Show** and **Copy**). The log of the add-on shows
it between lines of stars with the key hidden except its first two characters (logs are often shared, for example when
asking for help; the two characters tell which key is in use):

```
**************************************************************************
Address for the settings of the main script (Price source: Own proxy):
https://192.168.1.50:8743/prices?k=ab**-****-****
Show and copy it with the key on the status page: Open web UI
**************************************************************************
```

With HTTPS on, the HTTPS address is shown (the HTTP port is open too, for other applications), otherwise the HTTP address.

In the settings of the main script, select Price source: **Own proxy** and copy this address to the field. The main script
sends the key in a header, not in the address, and shows it as stars after saving.

The main script does not check the certificate, so a self-signed certificate works too: the connection is encrypted,
so the key and the prices can't be read on the way, but the server is not verified. This is a choice: an expired or invalid certificate does not stop the price
requests unnoticed, and in a home network the encryption is enough. So a renewal of the certificate in
`/ssl` (for example Let's Encrypt) needs no action. The proxy reads the certificate at the start: if an application that
requires a valid certificate uses the proxy, restart the add-on after the renewal, or turn off the certificate check in
the application.

Other applications can give the key in the header `Authorization: Bearer <key>` or in the address (`?k=<key>`).
Status of the proxy: `https://<address>:8743/prices?r=s&k=<key>` (or `http://<address>:8780/...`)

## Backups

The backups of Home Assistant include the data of the add-on: the key and the self-signed certificate. After a restore
the key stays the same, so the settings of the Shelly devices need no changes. Keep the backups safe, as they contain
the key (and the ENTSO-E token).

## More information

The [README of the proxy](https://github.com/mattik-gh/priceshift-for-shelly/blob/main/proxy/README.md) in the main project:
supported areas, interface, status fields and limitations.

(c) mattik-gh, License: GNU Affero General Public License v3.0. Provided as is, without any warranty: by installing the
add-on you take the risks and the responsibility of the use (see the README of the repository).

---

## Suomeksi

Hakee yhden hinta-alueen vuorokausimarkkinan sähkön hinnat Nord Poolista, ENTSO-E:stä tai Energy-Chartsista, pitää ne välimuistissa ja
välittää ne omien Shelly-laitteidesi [PriceShift](https://github.com/mattik-gh/priceshift-for-shelly)-skriptille.
Proxy on sama kuin projektissa (`proxy/node-run.js`), tässä omassa kontissaan: Home Assistant vain ylläpitää sitä.

**Vain omaan käyttöön, omassa verkossa.** Hintalähteiden ehdot eivät salli hintojen jakamista. Älä avaa add-onin porttia
internetiin.

### Asetukset

| Asetus | Merkitys |
| --- | --- |
| Hintalähde | `nordpool`, `entso` tai `energycharts`. ENTSO-E tarvitsee oman tokenin, joka on maksuton mutta vaatii rekisteröitymisen. Nord Pool ja Energy-Charts eivät vaadi rekisteröitymistä. |
| Hinta-alue | Listasta, esimerkiksi `FI`, `SE3`, `NO1`, `DK1` tai `DE-LU`. Aikavyöhyke tulee alueesta. Pudotusvalikossa `PL`:n (Puola) jälkeiset alueet `CZ` ... `GR` toimivat lähteillä `entso` ja `energycharts`, `MK` vain lähteellä `entso` ja `CH` vain lähteellä `energycharts`. |
| ENTSO-E-token | Vain lähteellä `entso`. Rekisteröityminen ja token: [ENTSO-E Transparency Platform](https://transparency.entsoe.eu/) |
| Avain vaaditaan | Päällä (suositus): kaikki pyynnöt tarvitsevat avaimen. Pois: kuka tahansa verkossa voi käyttää proxya. |
| Oma avain | Muoto `xxxx-yyyy-zzzz` (0-9, a-z). Tyhjä: add-on luo avaimen ensimmäisellä käynnistyksellä ja säilyttää sen. |
| Tarkistus ennen keskiyötä | Huomisen hinnat tarkistetaan uudelleen ennen keskiyötä. |
| HTTPS | HTTPS HTTP:n lisäksi: varmennetiedostot kansiosta `/ssl` (Varmenne, Yksityinen avain), muuten kerran luotu itse allekirjoitettu varmenne. |

Jos asetus on väärin tai puuttuu (esimerkiksi ENTSO-E-token), add-on käynnistyy silti mutta ei hae hintoja: virhe
näkyy tilasivulla (asetusvirhe) ja lokissa, joten asetuksen voi korjata ja käynnistää add-onin uudelleen.

Portit asetetaan kohdassa **Verkko**: HTTP 8780 ja HTTPS 8743 (vain HTTPS-valinnalla). Tyhjäksi jätetty portti on
suljettu. Molemmat voivat olla auki yhtä aikaa, esimerkiksi HTTPS pääskriptille ja HTTP muulle sovellukselle. HTTP:llä
avain ja hinnat kulkevat salaamattomina.

Jos add-on ei käynnisty ja Supervisorin loki kertoo portin olevan käytössä, vaihda portti kohdassa **Verkko**
(esimerkiksi 8781). Add-onin lokin osoite käyttää asettamaasi porttia.

### Tilasivu

Add-onin sivun **Avaa verkkokäyttöliittymä** näyttää proxyn teknisen tilan: hintalähteen ja alueen, välimuistin hinnat
(päivät, määrät, hakuajat), haut lähteestä (kesto, koko, otsakkeet), virheet, tarkistuksen ennen keskiyötä sekä osoitteen
pääskriptin asetuksiin (avain piilossa: **Näytä** ja **Kopioi**). Sivu on vain Home Assistantin käyttäjille (porttia ei
avata verkkoon), ja se päivittyy minuutin välein. **← Takaisin** palaa add-onin sivulle. Tilasivun voi lisätä
sivupalkkiin add-onin sivulta (Näytä sivupalkissa).

### Pääskriptin asetukset

Osoite avaimineen on tilasivulla (**Avaa verkkokäyttöliittymä**: **Näytä** ja **Kopioi**). Add-onin loki näyttää sen
tähtirivien välissä avain piilotettuna kahta ensimmäistä merkkiä lukuun ottamatta (lokeja jaetaan usein, esimerkiksi
apua kysyttäessä; kaksi merkkiä kertovat, mikä avain on käytössä):

```
**************************************************************************
Address for the settings of the main script (Price source: Own proxy):
https://192.168.1.50:8743/prices?k=ab**-****-****
Show and copy it with the key on the status page: Open web UI
**************************************************************************
```

Kun HTTPS on päällä, näytetään HTTPS-osoite (HTTP-portti on myös auki muita sovelluksia varten), muuten HTTP-osoite.

Valitse pääskriptin asetuksissa Hintalähde: **Oma proxy** ja kopioi osoite kenttään. Pääskripti lähettää avaimen otsakkeessa,
ei osoitteessa, ja näyttää sen tallennuksen jälkeen tähtinä.

Pääskripti ei tarkista varmennetta, joten myös itse allekirjoitettu varmenne käy: yhteys on salattu, joten avainta ja
hintoja ei voi lukea matkalla, mutta palvelinta ei todenneta. Tämä on valinta: vanhentunut tai virheellinen varmenne ei katkaise hintahakua
huomaamatta, ja kotiverkossa salaus riittää. Siksi `/ssl`-kansion varmenteen uusiminen (esimerkiksi
Let's Encrypt) ei vaadi toimenpiteitä. Proxy lukee varmenteen käynnistyessään: jos proxya käyttää sovellus, joka vaatii
voimassa olevan varmenteen, käynnistä add-on uudelleen uusimisen jälkeen tai poista sovelluksesta varmenteen tarkistus.

Muut sovellukset voivat antaa avaimen otsakkeessa `Authorization: Bearer <avain>` tai osoitteessa (`?k=<avain>`).
Proxyn tila: `https://<osoite>:8743/prices?r=s&k=<avain>` (tai `http://<osoite>:8780/...`)

### Varmuuskopiot

Home Assistantin varmuuskopiot sisältävät add-onin tiedot: avaimen ja itse allekirjoitetun varmenteen. Palautuksen
jälkeen avain pysyy samana, joten Shelly-laitteiden asetuksia ei tarvitse muuttaa. Säilytä varmuuskopiot turvassa,
koska ne sisältävät avaimen (ja ENTSO-E-tokenin).

### Lisätietoja

Pääprojektin [proxyn ohje](https://github.com/mattik-gh/priceshift-for-shelly/blob/main/proxy/README.fi.md): tuetut alueet,
rajapinta, tilan kentät ja rajoitukset.

(c) mattik-gh, lisenssi: GNU Affero General Public License v3.0. Toimitetaan sellaisenaan ilman takuuta: asentamalla
add-onin otat käytön riskit ja vastuun itsellesi (ks. repon README).
