/**
 * proxy-energycharts (v11: new)
 *
 * (c) mattik-gh - https://github.com/mattik-gh
 * License: GNU Affero General Public License v3.0
 * Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
 *
 * Price proxy for the PriceShift script: gets the prices of a bidding zone from Energy-Charts (Fraunhofer ISE,
 * https://api.energy-charts.info) and gives them to the main script. No registration. The response is small (about 2 kB
 * for a day), so the proxy runs well on a Shelly too. Runs also on Node.js (proxy/node-run.js --src energycharts).
 *
 *   http://<address of this Shelly>/script/<number of this script>/prices
 *
 * - The proxy gets today's and tomorrow's prices itself (tomorrow's at about 13:30-13:40 Central European time)
 *   and keeps them in memory. Requests of the main script are always answered from memory, never by fetching.
 * - Licence of the prices: CC BY 4.0 (Bundesnetzagentur | SMARD.de) for AT, BE, CH, CZ, DE-LU, DK1, DK2, FR, HU,
 *   IT-NORD, NL, NO2, PL, SE4 and SI; the other areas for private and internal use only (told by the source).
 *   So: for own use only, sharing the prices publicly is not allowed.
 * - Limit of the source: 2 requests per minute for each address (429 = wait as told in the header Retry-After).
 *   One proxy serves all the devices of the home with one request.
 */

//------------------------------------------------------------------------
// SETTINGS
//------------------------------------------------------------------------
let CFG = {
  /**
   * Bidding zone (required, for example "SE3"): SE1-SE4, NO1-NO5, DK1, DK2, DE-LU, NL, BE, FR, AT, PL, FI, EE, LV, LT
   * Also: CZ, SK, HU, SI, HR, RS, ME, ES, IT-NORD, IT-CNOR, IT-CSUD, IT-SUD, IT-SICI, IT-SARD, IT-CALA, CH, RO, BG, GR
   * The time zone comes from the area (FI, EE, LV, LT, RO, BG, GR: Eastern European time, others: Central European time)
   * Without an area no prices are fetched (no default: prices of a wrong area would control wrongly without an error)
   */
  area: "",
  /** Last part of the address: http://<address>/script/<number>/<ep> */
  ep: "prices",
  /**
   * Check of tomorrow's prices before midnight (23:50 + device-specific delay, see loop): true = on (default), false = off.
   * Late corrections of the prices are rare. When off, tomorrow's prices are fetched only once in the afternoon
   */
  recheck: true,
  /**
   * Key (v11): true = on (default), false = off (anyone in the network can use the proxy).
   * At the first start the proxy creates a key (format xxxx-yyyy-zzzz) and saves it (KVS key priceshift-proxy-key).
   * At every start the address with the key is printed to the console: copy it to the settings of the main script.
   * All requests need the key, also the status: in the header Authorization: Bearer <key> (the main script) or in the
   * address ?k=<key> (for example a browser). New key: delete the KVS key and restart the script.
   * Own key: the same format, 0-9 and a-z (capital letters are the same). On Node.js the key is given (PROXY_KEY, see proxy/node-run.js)
   */
  key: true
};

//Node.js runtime (proxy/node-run.js) gives the settings here
if (typeof PROXY_CONFIG === "object") {
  CFG = PROXY_CONFIG;
}

//------------------------------------------------------------------------
// CODE
//------------------------------------------------------------------------
let VERSION = "11.0.0";

/**
 * Supported areas (day-ahead). Don't add areas here: the time zone of an area is derived from this list,
 * and only Central and Eastern European time are supported (for example in the UK the last hour of tomorrow is published
 * only on the next day). Other areas are rejected at startup, so no requests are made with a wrong area
 */
let AREAS = ",SE1,SE2,SE3,SE4,NO1,NO2,NO3,NO4,NO5,DK1,DK2,DE-LU,NL,BE,FR,AT,PL,";
/** Areas in Eastern European time (the others are in Central European time) */
let AREAS_EET = ",FI,EE,LV,LT,";
/** Area in small letters: the key of the prices in the JSON response, like Elering (for example "fi" or "se3") */
let areaKey = "";

/** Name in the log and the source of the prices (told to the main script) */
let NAME = "proxy-energycharts";
let SRC = "Energy-Charts";

/**
 * Energy-Charts day-ahead prices of one delivery day, JSON {license_info, unix_seconds[], price[] (EUR/MWh), unit, deprecated}
 * About 2 kB for a day of 15 min prices. Not published yet: 404
 */
let EC_URL = "https://api.energy-charts.info/price?bzn=";

/** More areas than with Nord Pool (checked with the real API in 11/2026). Not: MK, PT and IE (see AREAS) */
AREAS += "CZ,SK,HU,SI,HR,RS,ME,ES,IT-NORD,IT-CNOR,IT-CSUD,IT-SUD,IT-SICI,IT-SARD,IT-CALA,CH,";
AREAS_EET += "RO,BG,GR,";
/** Own codes of Energy-Charts for the areas of Italy (the same codes as with ENTSO-E are used in the settings) */
let ECZ = ",IT-NORD:IT-North,IT-CNOR:IT-Centre-North,IT-CSUD:IT-Centre-South,IT-SUD:IT-South,IT-SICI:IT-Sicily"
  + ",IT-SARD:IT-Sardinia,IT-CALA:IT-Calabria,";

/** Area code of Energy-Charts (see initialize) */
let ecArea = "";

/**
 * v11: limit of the source: 2 requests per minute from one address. Min time between two requests [s] (EC_GAP), and
 * between a request and the one before the previous (EC_WIN): never more than 2 requests in a minute. With EET three
 * delivery days are needed at the start: yesterday's last hour and today at once (3 s apart), tomorrow after 70 s (the
 * loop runs every 30 s, so in practice after 70-100 s; tomorrow is always the last one, see loop)
 */
let EC_GAP = 3;
let EC_WIN = 70;
/** v11: epoch of the previous request to Energy-Charts, and before which no request is made (see EC_GAP) */
let ecPrev = 0;
let ecNext = 0;

/** Prices of the next delivery day are requested at 13:33 CET + device-specific delay 0...300 s (see initialize)
 * v11: before 13:30. Off the round times (:00, :15, :30, :45): at a round time the source sometimes does not answer,
 * probably because many other clients request the prices at the same time */
let PUB = 13 * 3600 + 1980;

/**
 * Cached delivery days (CET), oldest first. Max 3 (yesterday's last hour is needed with EET)
 * d = day number (days since 1.1.1970, CET date), st = epoch of the first price, sl = slot length [s],
 * p = prices packed to a string: 3 bytes for each slot (price [0.01 EUR/MWh] + 8388608, big-endian - like the main script)
 */
let days = [];

/**
 * Status (r=s). Values that don't change (version, build id, source, area, time zone) and the cache are added only
 * to the response (see onRequest) - each field kept here costs memory all the time
 */
let st = {
  /** Failed requests in a row (sets the wait, see loop) and in total */
  err: 0,
  errTot: 0,
  /** The latest error (text) and its time (epoch) */
  errMsg: "",
  errTs: 0,
  /** Settings error (for example unknown area): no requests are made until the script is restarted with new settings */
  stop: "",
  /** Epoch of the latest successful request */
  ts: 0,
  /** Epoch before which no new request is made (wait after a failure) */
  next: 0,
  /** Count of requests to the source and of answered price requests */
  np: 0,
  req: 0,
  /** Delay after 13:33 CET [s] */
  delay: 0,
  /** Epoch of the start of the script (set when the clock of the device is known, see loop) */
  up: 0,
  /** The latest request to the source: duration of the request and of the parsing [ms], length of the response [chars] */
  reqMs: 0,
  parseMs: 0,
  bytes: 0,
  /** Length of the headers of the latest response [chars]: names, values and separators, as fH of the main script.
   *  The response is in the memory with its headers, so long headers raise the memory peak */
  fH: 0,
  /** Epoch of the latest check of tomorrow's prices before midnight (see loop), negative = skipped (memory peak too high) */
  rfTs: 0
};

/** v11: key in use (see CFG.key), "" = not read yet (requests are answered 503) */
let key = "";
/** v11: true while the key is being read from KVS (stays true with an invalid key: not read again) */
//v11: only in the proxies that run on a Shelly - the ENTSO-E proxy runs only on Node.js, where the key is given (see initialize)
let keyBusy = false;

/**
 * Check of tomorrow's prices before midnight (see loop): local day of the latest check,
 * and the next delivery day (CET) to request again (0 = none)
 */
let rfDay = 0;
let rfNext = 0;

/** Start of the latest request or parsing (Date.now) - see reqMs and parseMs */
let t0 = 0;

/** true = a request to the source is in progress (only one at a time) */
let busy = false;

/** Response body waiting to be parsed and its delivery day (see onResponse) */
let body = null;
let bodyDay = 0;

/** Days since 1.1.1970 (Gregorian calendar) - Date.UTC is not used */
function dayNr(y, m, d) {
  if (m <= 2) {
    y = y - 1;
  }
  let era = Math.floor(y / 400);
  let yoe = y - era * 400;
  let doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  let doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Date from the day number: [year, month 1-12, day] */
function civil(z) {
  z = z + 719468;
  let era = Math.floor(z / 146097);
  let doe = z - era * 146097;
  let yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  let doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  let mp = Math.floor((5 * doy + 2) / 153);
  let m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, doy - Math.floor((153 * mp + 2) / 5) + 1];
}

function pad(n) {
  return (n < 10 ? "0" : "") + n;
}

/** Start and end of summer time (epoch) in the year of the time: the last Sunday of March and of October at 01:00 UTC */
function edges(ts) {
  let y = civil(Math.floor(ts / 86400))[0];
  let a = dayNr(y, 4, 1) - 1;
  let b = dayNr(y, 11, 1) - 1;
  //1.1.1970 was a Thursday (4), Sunday = 0
  return [(a - (a + 4) % 7) * 86400 + 3600, (b - (b + 4) % 7) * 86400 + 3600];
}

/**
 * Difference to UTC [s] at the given time: std = standard time [h] (1 = CET, 2 = EET)
 * Summer time by the EU rule: from the last Sunday of March to the last Sunday of October, at 01:00 UTC
 */
function offset(ts, std) {
  let e = edges(ts);
  return (std + (ts >= e[0] && ts < e[1] ? 1 : 0)) * 3600;
}

/** Start of the local day (epoch) - DST changes at 01:00 UTC, so the offset of midnight is the offset two hours before */
function dayStart(z, std) {
  return z * 86400 - offset(z * 86400 - std * 3600 - 7200, std);
}

/** Local day number of the time */
function dayOf(ts, std) {
  return Math.floor((ts + offset(ts, std)) / 86400);
}

/** Epoch from text 2026-11-01T00:00:00%2b01:00 (also +01:00, -01:00 and Z) */
function epochOf(s) {
  if (s.length < 19) {
    return NaN;
  }
  let res = dayNr(Number(s.substring(0, 4)), Number(s.substring(5, 7)), Number(s.substring(8, 10))) * 86400
    + Number(s.substring(11, 13)) * 3600 + Number(s.substring(14, 16)) * 60 + Number(s.substring(17, 19));

  if (s.length < 24) {
    //Z or no offset = UTC
    return res;
  }
  let off = s.substring(s.length - 5);
  return res - (s.indexOf("-", 19) >= 0 ? -1 : 1) * (Number(off.substring(0, 2)) * 3600 + Number(off.substring(3, 5)) * 60);
}

/** Value of a parameter in the query (for example "start") */
function param(query, name) {
  let parts = query.split("&");
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].indexOf(name + "=") === 0) {
      return parts[i].substring(name.length + 1);
    }
  }
  return "";
}

/** Index of the cached delivery day, -1 if not cached */
function cached(z) {
  for (let i = 0; i < days.length; i++) {
    if (days[i].d === z) {
      return i;
    }
  }
  return -1;
}

/**
 * Removes the prices before the start of today (local time of the area) from the cache - they are not needed anymore
 * With EET only the last hour of the oldest delivery day is kept (each cached day takes about 0.7 kB at rest,
 * which adds to the memory peak of the next request)
 */
function trim(from) {
  let keep = [];

  for (let i = 0; i < days.length; i++) {
    let x = days[i];
    let k = Math.floor((from - x.st) / x.sl);

    if (k > 0) {
      if (k * 3 >= x.p.length) {
        continue;
      }
      x.p = x.p.substring(k * 3);
      x.st = x.st + k * x.sl;
    }
    keep.push(x);
  }
  days = keep;
}

/**
 * Background loop (every 30 s): requests missing delivery days for today and tomorrow (local time of the area)
 */
function loop() {
  //v11: the key is read from KVS (created at the first start, see keyRead) - tried again on the next round after an error
  if (CFG.key !== false && typeof CFG.key !== "string" && !key && !keyBusy) {
    keyBusy = true;
    Shelly.call("KVS.Get", { key: "priceshift-proxy-key" }, keyRead);
  }

  if (busy || st.stop || Shelly.getComponentStatus("sys").unixtime == null) {
    return;
  }
  let now = Math.floor(Date.now() / 1000);
  let z = dayOf(now, CFG.tz);

  //Start time of the script only now: at startup the clock may not be set yet
  if (!st.up) {
    st.up = now;
  }
  //Delivery days (CET) needed for today and tomorrow (local days z and z + 1 of the area): first of today,
  //first of tomorrow and last of tomorrow. CET: the same days. EET: also the last hour of the previous CET day
  let a0 = dayOf(dayStart(z, CFG.tz), 1);
  let b0 = dayOf(dayStart(z + 1, CFG.tz), 1);
  let b1 = dayOf(dayStart(z + 2, CFG.tz) - 1, 1);

  trim(dayStart(z, CFG.tz));

  if (now < st.next) {
    return;
  }
  //v11: not too fast after the previous requests (limit of the source, see EC_GAP)
  if (now < ecNext) {
    return;
  }

  for (let d = a0; d <= b1; d++) {
    //Prices of a delivery day are published on the previous day at about 13:00 CET
    if (cached(d) < 0 && now >= dayStart(d - 1, 1) + PUB + st.delay) {
      request(d);
      return;
    }
  }

  //Tomorrow's prices are requested again at 23:50 + device-specific delay (0...300 s, so before midnight) (local time of the area), once a day: a late
  //change is taken into use before the day starts (the main script checks today's prices after midnight, like with
  //Elering). Only if they are all cached. The cached prices are kept until the new ones are parsed, and a failed
  //request is not tried again (the cached prices are valid)
  let w = dayStart(z + 1, CFG.tz) - 600 + st.delay;
  if (rfDay !== z && now >= w) {
    rfDay = z;

    //v11: safety net on a Shelly - the check is skipped if the memory peak of the script is already high: during the check
    //there are 3 days in the cache instead of 2, and the peak grows about 0.8 kB (measured on The Pill). It's better not to
    //check than to run out of memory (the prices fetched in the afternoon are valid). Skipped check: rfTs < 0.
    //Node.js: no peak (null), so the check is always done
    //Off in the settings (recheck: false): nothing is done, rfTs stays 0
    let m = CFG.recheck === false ? -1 : (Shelly.getComponentStatus("script:" + Shelly.getCurrentScriptId()) || {}).mem_peak;

    if (m > 23000) {
      st.rfTs = -now;
      console.log(NAME + ": check of tomorrow's prices skipped, memory peak " + m + " B");
    } else if (m !== -1) {
      rfNext = b0;
      st.rfTs = now;

      //v11: tomorrow's prices fetched already after the start of the check (for example the proxy was started at 23:55):
      //nothing new can come, so they are not requested again
      for (let d = b0; d <= b1; d++) {
        let i = cached(d);
        if (i < 0 || days[i].ts < w) {
          w = 0;
        }
      }
      if (w) {
        rfNext = 0;
      }
    }
  }
  if (rfNext && rfNext <= b1) {
    let r = rfNext;
    rfNext++;
    if (cached(r) >= 0) {
      request(r);
      return;
    }
  }
  rfNext = 0;
}

/**
 * v11: key read from KVS (see CFG.key). Not found (-105, the first start) -> a new key is created and saved
 * Other errors: no key yet, read again by the loop. The address with the key is printed for the settings of the main script
 * Freed when the key is read or found invalid (each function kept costs memory - see initialize)
 */
function keyRead(res, err) {
  keyBusy = false;
  let k = res && typeof res.value === "string" ? res.value : "";

  if (!k && err === -105) {
    //12 characters in groups of 4 (easy to copy and type) - no 0, o, 1 or l (easy to mix up)
    let c = "abcdefghijkmnpqrstuvwxyz23456789";
    for (let i = 0; i < 14; i++) {
      k += i === 4 || i === 9 ? "-" : c.charAt(Math.floor(Math.random() * 32));
    }
    Shelly.call("KVS.Set", { key: "priceshift-proxy-key", value: k });
  }

  if (!k) {
    console.log(NAME + ": reading the key failed (" + err + ")");
    return;
  }

  //Format xxxx-yyyy-zzzz: 0-9 and a-z (capital letters are the same). An invalid key (for example written by hand in
  //the KVS of the device) is not used: no request is answered, and it is not read again before the script is restarted
  k = k.toLowerCase();
  let ok = k.length === 14;
  for (let i = 0; i < 14; i++) {
    let c = k.charCodeAt(i);
    if (i === 4 || i === 9 ? c !== 45 : !((c >= 48 && c <= 57) || (c >= 97 && c <= 122))) {
      ok = false;
    }
  }

  if (ok) {
    key = k;
    let ip = (Shelly.getComponentStatus("wifi") || {}).sta_ip || (Shelly.getComponentStatus("eth") || {}).ip || "<address>";
    console.log(NAME + ": address for the main script: http://" + ip + "/script/" + Shelly.getCurrentScriptId() + "/" + CFG.ep + "?k=" + k);
  } else {
    keyBusy = true;
    console.log(NAME + ": invalid key in KVS (priceshift-proxy-key), format xxxx-yyyy-zzzz (0-9, a-z)");
  }
  keyRead = null;
}

/** Requests the prices of the delivery day (CET): from its start to the last second before the next day (Unix time) */
function request(d) {
  busy = true;
  st.np++;
  t0 = Date.now();
  ecNext = Math.max(Math.floor(t0 / 1000) + EC_GAP, ecPrev + EC_WIN);
  ecPrev = Math.floor(t0 / 1000);
  Shelly.call("HTTP.Request", {
    method: "GET",
    url: EC_URL + ecArea + "&start=" + dayStart(d, 1) + "&end=" + (dayStart(d + 1, 1) - 1),
    headers: { Accept: "*/*" },
    timeout: 15,
    ssl_ca: "*"
  }, onResponse, d);
}

/**
 * Response from Energy-Charts: the body is parsed by a timer (little call stack inside callbacks on Gen 2)
 * 404 = not published yet. 429 = too many requests from this address: the next request at the earliest after the time
 * in the header Retry-After (the limit of the source changes with its load)
 */
function onResponse(res, err, msg, d) {
  st.reqMs = Date.now() - t0;
  st.bytes = res && typeof res.body === "string" ? res.body.length : 0;
  st.fH = 0;
  //v11: 429 (too many requests) - the wait asked by the source in the header Retry-After [s] is kept, if it is longer than
  //the own wait after a failure (the own waits of each source stay as they are)
  let w = 0;
  for (let k in (res && res.headers || {})) {
    st.fH += k.length + res.headers[k].length + 4;
    if (k.toLowerCase() === "retry-after") {
      w = Number(res.headers[k]);
    }
  }

  if (err === 0 && res && res.code === 200 && typeof res.body === "string") {
    body = res.body;
    bodyDay = d;
    res = null;
    Timer.set(10, false, parse);
    return;
  }
  failed(err === 0 && res && res.code === 404 ? "not published yet" : "request: " + err + " " + (res ? "code " + res.code : msg));
  //v11: max 1 h (a wrong value can't stop the requests for long), and the time of the next request to the log
  if (w > 0) {
    w = Math.min(3600, w);
    if (st.next < Math.floor(Date.now() / 1000) + w) {
      st.next = Math.floor(Date.now() / 1000) + w;
    }
    console.log(NAME + ": the source asked to wait " + w + " s, next request in " + (st.next - Math.floor(Date.now() / 1000)) + " s");
  }
}

/** Failed request: wait 1 min, then 5 min, then 15 min before the next one */
function failed(msg) {
  st.err++;
  st.errTot++;
  st.errMsg = msg;
  st.errTs = Math.floor(Date.now() / 1000);
  st.next = Math.floor(Date.now() / 1000) + (st.err <= 1 ? 60 : (st.err == 2 ? 300 : 900));
  console.log(NAME + ": " + msg);
  busy = false;
}

/**
 * Parses the prices of the response: the whole delivery day (23, 24 or 25 hours) in order, at even intervals
 * (15, 30 or 60 min), the first price at the start of the day and the last one ending at its end. Every price is a number
 * (a missing price, null, rejects the day: the main script would control with a wrong price)
 */
function parse() {
  let b = body;
  let d = bodyDay;
  body = null;
  t0 = Date.now();

  try {
    let j = JSON.parse(b);
    b = null;
    //v11: the source tells at least six months before that the interface will be discontinued (status dep, see README)
    if (j.deprecated === true) {
      st.dep = 1;
      console.log(NAME + ": the interface of Energy-Charts will be discontinued, see README");
    } else if (st.dep) {
      st.dep = 0;
    }
    let t = j.unix_seconds;
    let v = j.price;
    j = null;
    let first = dayStart(d, 1);
    let n = typeof t === "object" && t !== null && typeof v === "object" && v !== null ? t.length : 0;
    let sl = n > 1 ? t[1] - t[0] : 0;

    if (n < 2 || v.length !== n || t[0] !== first || !(sl === 900 || sl === 1800 || sl === 3600) || t[n - 1] + sl !== dayStart(d + 1, 1)) {
      throw new Error("invalid data (" + n + " prices)");
    }
    let p = "";
    for (let i = 0; i < n; i++) {
      let y = typeof v[i] === "number" ? Math.round(v[i] * 100) + 8388608 : -1;
      //Note: comparison y >= 0 is false if y is NaN
      if (t[i] !== first + i * sl || !(y >= 0 && y < 16777216)) {
        throw new Error("invalid data (price " + i + ")");
      }
      p += String.fromCharCode(y >> 16 & 255, y >> 8 & 255, y & 255);
    }
    t = null;
    v = null;
    store(d, first, sl, p);

  } catch (err) {
    b = null;
    st.parseMs = Date.now() - t0;
    failed("" + err);
  }
}

/** Prices of the delivery day into the cache in order (oldest first), with the time of the request */
function store(d, first, sl, p) {
  //The prices were built piece by piece (+=), which leaves the text scattered in the memory of the script engine:
  //created again in one go it is compact (measured on Shelly: 588 chars 826 -> 602 B). The response is freed already
  p = atob(btoa(p));
  let y = { d: d, st: first, sl: sl, p: p, ts: Math.floor(Date.now() / 1000) };
  let i = cached(d);

  //Requested again (see loop): the new prices replace the cached ones
  if (i >= 0) {
    days[i] = y;
  } else {
    days.push(y);
  }
  for (let n = days.length - 1; n > 0 && days[n - 1].d > days[n].d; n--) {
    let x = days[n];
    days[n] = days[n - 1];
    days[n - 1] = x;
  }
  trim(dayStart(dayOf(Math.floor(Date.now() / 1000), CFG.tz), CFG.tz));

  st.parseMs = Date.now() - t0;
  st.err = 0;
  st.ts = Math.floor(Date.now() / 1000);
  let cd = civil(d);
  console.log(NAME + ": " + cd[0] + "-" + pad(cd[1]) + "-" + pad(cd[2]) + ": " + (p.length / 3) + " prices, request "
    + st.reqMs + " ms, parsing " + st.parseMs + " ms");
  busy = false;
  //The next missing day (if any) at once, not after 30 s
  //v11: after the min time between the requests (see EC_GAP)
  Timer.set(EC_GAP * 1000 + 500, false, loop);
}

/**
 * HTTP request: ?start=...&end=... -> prices from start to end (both included) in the JSON format of Elering
 * With f=csv in the CSV format of Elering, with f=p the prices of the local day packed for the main script (see below).
 * Other values of f: 400 (a typing error is noticed at once)
 *
 * JSON and CSV on Node.js only (at most 2 days at a time). A Shelly answers only the packed format for the main scripts:
 * the firmware does not send a response of a script over about 4 kB (500, and the script may run out of memory),
 * and building a day takes about 2 s, when the device answers nothing else (see proxy/README.md)
 * The whole local day of the start must be cached, otherwise 503 (the main script tries again later)
 *
 * Note: written for the speed of the script engine (Gen 2: a simple loop round takes about 0.5 ms, a function call more):
 * no function calls for each row, the date is formatted only when the day changes, and only the slots of the request
 * are gone through. A whole day takes under 1 s on Gen 2 (with a function call for each value about 14 s)
 *
 * v11: parameter req, not request (the same name would hide the function request here)
 */
function onRequest(req, response) {
  let q = req.query || "";
  let i = 0;
  let hd = req.headers || [];
  req = null;
  response.code = 200;

  //v11: key (see CFG.key) in the header Authorization: Bearer <key> or in the address (k) - needed in all requests,
  //also the status. Names of the headers come as they were sent (in HTTP the case doesn't matter)
  if (CFG.key !== false) {
    //Capital letters are the same (also in the word Bearer)
    let ok = key !== "" && param(q, "k").toLowerCase() === key;
    for (i = 0; i < hd.length; i++) {
      if (key && hd[i][0].toLowerCase() === "authorization" && hd[i][1].toLowerCase() === "bearer " + key) {
        ok = true;
      }
    }

    if (!ok) {
      response.code = key ? 401 : 503;
      //v11: the key is read in a moment (see loop) - the main script waits without an error (header Retry-After)
      response.headers = key ? [["Content-Type", "application/json"]] : [["Content-Type", "application/json"], ["Retry-After", "10"]];
      response.body = key ? '{"success":false,"error":"unauthorized","message":"key missing or wrong"}'
        : '{"success":false,"error":"not_available","message":"key not read yet"}';
      response.send();
      return;
    }
  }
  hd = null;

  if (q.indexOf("r=s") === 0) {
    //Cached prices of each delivery day (CET): count, slot length, first price, end of the last one and time of the request
    let list = [];
    for (i = 0; i < days.length; i++) {
      let c = civil(days[i].d);
      list.push({ d: c[0] + "-" + pad(c[1]) + "-" + pad(c[2]), n: days[i].p.length / 3, sl: days[i].sl, st: days[i].st, end: days[i].st + days[i].p.length / 3 * days[i].sl, ts: days[i].ts });
    }
    let m = Shelly.getComponentStatus("script:" + Shelly.getCurrentScriptId()) || {};
    let x = {
      v: VERSION,
      /** Build id: start of the SHA-256 of the built script, set by the build (identifies the exact build) */
      b: "0b84eb6",
      /** Source of the prices */
      src: SRC,
      area: CFG.area,
      /** Standard time of the area [h]: 1 = CET, 2 = EET (from the area, see initialize) */
      tz: CFG.tz,
      days: list,
      busy: busy,
      //Memory of the script [B]: in use and peak
      mem: [m.mem_used, m.mem_peak],
      t: Math.floor(Date.now() / 1000)
    };
    m = JSON.stringify(x);
    x = null;
    list = null;
    response.body = m.substring(0, m.length - 1) + "," + JSON.stringify(st).substring(1);
    m = null;
    response.headers = [["Content-Type", "application/json"]];
    response.send();
    return;
  }

  let s = param(q, "start");
  let a = epochOf(s);
  let b = epochOf(param(q, "end"));
  //Format: "" or json = JSON (default), csv = CSV, p = packed for the main script
  let fm = param(q, "f");

  //Errors as JSON in all formats: {"success":false,"error":<code for programs>,"message":<reason for people>}
  //(ready texts, no function for them - a function would cost memory on a Shelly)
  let bad = !(a > 0) || !(b >= a) ? '"invalid_range","message":"invalid start or end"'
    : (b - a > 2 * 86400 ? '"range_too_long","message":"range must be at most 2 days"'
      : (fm !== "" && fm !== "json" && fm !== "csv" && fm !== "p" ? '"unknown_format","message":"unknown format f, use json, csv or p"'
        : (fm !== "p" && typeof PROXY_CONFIG !== "object" ? '"not_on_shelly","message":"JSON and CSV only on Node.js, a Shelly proxy gives only the packed format (f=p)"' : "")));

  if (bad) {
    response.code = 400;
    response.headers = [["Content-Type", "application/json"]];
    response.body = '{"success":false,"error":' + bad + "}";
    response.send();
    return;
  }

  //Local day of the request (date of the start) - all its prices are needed
  let z = dayNr(Number(s.substring(0, 4)), Number(s.substring(5, 7)), Number(s.substring(8, 10)));
  let ds = dayStart(z, CFG.tz);
  let de = dayStart(z + 1, CFG.tz);
  let have = 0;

  for (i = 0; i < days.length; i++) {
    let e = days[i].st + days[i].p.length / 3 * days[i].sl;
    have += Math.max(0, Math.min(e, de) - Math.max(days[i].st, ds));
  }

  if (have !== de - ds) {
    response.code = 503;
    response.headers = [["Content-Type", "application/json"]];

    //v11: header Retry-After - when this proxy requests the missing prices itself (see loop) + 30 s, or after the wait of
    //a failure (st.next). If the request is due now (for example at startup), 10 s. The main script waits for it without
    //an error. Max 1 h. Not with a settings error (st.stop): the prices would never come, so the main script sees an error
    if (!st.stop) {
      have = st.next;
      //v11: also the min time between the requests to Energy-Charts (see EC_GAP and EC_WIN)
      have = Math.max(have, ecNext);
      for (i = dayOf(ds, 1); i <= dayOf(de - 1, 1); i++) {
        if (cached(i) < 0) {
          have = Math.max(have, dayStart(i - 1, 1) + PUB + st.delay);
        }
      }
      i = Math.floor(Date.now() / 1000);
      response.headers.push(["Retry-After", "" + (have > i ? Math.min(3600, have - i + 30) : 10)]);
    }
    response.body = '{"success":false,"error":"not_available","message":"prices of the day not available yet"}';
    response.send();
    return;
  }

  //Packed prices for the main script (f=p):
  //"1;<time of the proxy>;<source>;<time when fetched from the source>;<epoch of the first price>;<slot length>;<prices base64>"
  //The prices of the local day as they are in the cache (3 bytes for each, like _.p of the main script) - nothing to convert
  if (fm === "p") {
    let pk = "";
    let sl = days[0].sl;
    //When the prices were fetched from the source (the latest of the delivery days used)
    let fetched = 0;

    for (i = 0; i < days.length; i++) {
      let n = days[i].p.length / 3;
      let j = Math.max(0, (ds - days[i].st) / days[i].sl);
      let k = Math.min(n, (de - days[i].st) / days[i].sl);

      if (j < k) {
        if (days[i].sl !== sl) {
          //Different slot lengths can't be in one list. v11: rare, but possible when the market changes the slot length
          //(as from 60 to 15 min on 1.10.2025: the first hour of an EET day comes from the previous CET day)
          response.code = 503;
          response.headers = [["Content-Type", "application/json"]];
          response.body = '{"success":false,"error":"mixed_periods","message":"different period lengths in the day"}';
          response.send();
          return;
        }
        pk += days[i].p.substring(j * 3, k * 3);
        fetched = Math.max(fetched, days[i].ts);
      }
    }
    st.req++;
    response.headers = [["Content-Type", "text/plain"]];
    //The clock of the proxy first: the main script shows a difference of the clocks on its settings page,
    //and the source of the prices (and the area) on its status page
    response.body = "1;" + Math.floor(Date.now() / 1000) + ";" + SRC + " " + CFG.area + ";" + fetched + ";" + ds + ";" + sl + ";" + btoa(pk);
    pk = null;
    response.send();
    return;
  }

  //Summer time of the year of the request (see offset)
  let sum = edges(a);
  //JSON like Elering: {"success":true,"data":{"fi":[{"timestamp":...,"price":21.2300},...]}} (no spaces or line breaks)
  let json = fm !== "csv";
  let out = json ? '{"success":true,"data":{"' + areaKey + '":[' : '"Timestamp (UTC)";"Date (local)";"NPS ' + CFG.area + '"';
  //Separator before a JSON row (none before the first)
  let sep = "";
  let date = "";
  let dz = -1;

  for (i = 0; i < days.length; i++) {
    let p = days[i].p;
    let sl = days[i].sl;
    let n = p.length / 3;
    let j = a <= days[i].st ? 0 : Math.ceil((a - days[i].st) / sl);
    let t = days[i].st + j * sl;

    //Integer division as (x - x % y) / y: Math.floor is a function call
    for (; j < n && t <= b; j++) {
      let v = (p.charCodeAt(j * 3) << 16 | p.charCodeAt(j * 3 + 1) << 8 | p.charCodeAt(j * 3 + 2)) - 8388608;
      let x = v < 0 ? -v : v;
      let f = x % 100;

      //Like Elering: JSON with 4 decimals (21.2300 - the prices are in 0.01 EUR/MWh, so the last two are always 00),
      //CSV without the zeros at the end (21,23 21,2 21)
      if (json) {
        out += sep + '{"timestamp":' + t + ',"price":' + (v < 0 ? "-" : "") + (x - f) / 100 + (f < 10 ? ".0" : ".") + f + "00}";
        sep = ",";
      } else {
        let loc = t + (CFG.tz + (t >= sum[0] && t < sum[1] ? 1 : 0)) * 3600;
        let sec = loc % 86400;
        let m = sec % 3600;
        let h = (sec - m) / 3600;

        m = (m - m % 60) / 60;
        if (loc - sec !== dz) {
          dz = loc - sec;
          let c = civil(dz / 86400);
          date = pad(c[2]) + "." + pad(c[1]) + "." + c[0] + " ";
        }
        let dec = f === 0 ? "" : (f % 10 === 0 ? "" + f / 10 : (f < 10 ? "0" : "") + f);
        out += '\n"' + t + '";"' + date + (h < 10 ? "0" : "") + h + (m < 10 ? ":0" : ":") + m + '";"'
          + (v < 0 ? "-" : "") + (x - f) / 100 + (dec ? "," + dec : "") + '"';
      }
      t += sl;
    }
  }

  st.req++;
  response.headers = [["Content-Type", json ? "application/json" : "application/octet-stream"]];
  response.body = json ? out + "]}}" : out + "\n";
  out = null;
  response.send();
}

function initialize() {
  //Area: small letters are allowed and _ is the same as - (DE_LU = DE-LU)
  let a = "";
  CFG.area = CFG.area || "";
  for (let i = 0; i < CFG.area.length; i++) {
    let c = CFG.area.charCodeAt(i);
    a += c === 95 ? "-" : String.fromCharCode(c >= 97 && c <= 122 ? c - 32 : c);
    areaKey += c === 95 ? "-" : String.fromCharCode(c >= 65 && c <= 90 ? c + 32 : c);
  }
  CFG.area = a;
  let k = ECZ.indexOf("," + a + ":");
  ecArea = k < 0 ? a : ECZ.substring(k + a.length + 2, ECZ.indexOf(",", k + 1));

  //Only supported areas, and the time zone from the area (see AREAS)
  CFG.tz = AREAS_EET.indexOf("," + a + ",") >= 0 ? 2 : 1;
  if (!a) {
    st.stop = "area not set";
  } else if (CFG.tz === 1 && AREAS.indexOf("," + a + ",") < 0) {
    st.stop = "unknown area " + a;
  }
  if (st.stop) {
    console.log(NAME + ": " + st.stop);
  }

  //Device-specific delay 0...300 s after 13:33 CET from the MAC address, so the proxies don't request at the same moment
  let mac = (Shelly.getDeviceInfo() || {}).mac;

  if (typeof mac === "string" && mac.length >= 2) {
    st.delay = Math.floor((parseInt(mac.substring(mac.length - 2), 16) * 173 % 256) * 300 / 255);
  }
  mac = null;

  HTTPServer.registerEndpoint(CFG.ep, onRequest);

  //v11: the key at once (requests are refused until it is read, see CFG.key) - after an error the loop tries again
  //Node.js: the key is given (text)
  if (typeof CFG.key === "string") {
    key = CFG.key.toLowerCase();
  } else if (CFG.key !== false) {
    keyBusy = true;
    Shelly.call("KVS.Get", { key: "priceshift-proxy-key" }, keyRead);
  }
  if (CFG.key === false || typeof CFG.key === "string") {
    keyRead = null;
  }
  Timer.set(30000, true, loop);
  Timer.set(1000, false, loop);
}

initialize();
//Only needed at startup: freed (each function and text kept costs memory all the time)
initialize = null;
AREAS = null;
AREAS_EET = null;
ECZ = null;
