/**
 * proxy-entso
 *
 * (c) mattik-gh - https://github.com/mattik-gh
 * License: GNU Affero General Public License v3.0
 * Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
 *
 * Price proxy for the PriceShift script: gets the prices of a bidding zone from the ENTSO-E Transparency
 * Platform and gives them to the main script. NODE.JS ONLY (proxy/node-run.js): the response of ENTSO-E does not fit
 * into the script memory of a Shelly.
 *
 *   ENTSO_TOKEN=YOUR-TOKEN node node-run.js --src entso --area YOUR-AREA --port 8780
 *
 * In the settings of the main script, select Price source: Own proxy and enter the address http://<address of the computer>:8780/prices
 *
 * - The proxy gets today's and tomorrow's prices itself (tomorrow's at about 13:30-13:40 Central European time)
 *   and keeps them in memory. Requests of the main script are always answered from memory, never by fetching.
 * - If the prices of the requested day are not there yet, the answer is 503, and the main script tries again later.
 * - Status: http://<address>/prices?r=s. The token is not shown in the status or in the log.
 * - For own use only: sharing the prices publicly is not allowed.
 *
 * Written in the same way as the Nord Pool version (the common parts are the same code, see src/proxy/proxy.js).
 */

//------------------------------------------------------------------------
// SETTINGS
//------------------------------------------------------------------------
let CFG = {
  /**
   * Bidding zone (required, for example "SE3"): SE1-SE4, NO1-NO5, DK1, DK2, DE-LU, NL, BE, FR, AT, PL, FI, EE, LV, LT
   * Also: CZ, SK, HU, SI, HR, RS, ME, MK, ES, IT-NORD, IT-CNOR, IT-CSUD, IT-SUD, IT-SICI, IT-SARD, IT-CALA, RO, BG, GR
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
let NAME = "proxy-entso";
let SRC = "ENTSO-E";

/**
 * ENTSO-E Transparency Platform: energy prices [12.1.D] of one delivery day (CET), XML (Publication_MarketDocument)
 * The response always has whole delivery days, about 15 kB each (measured on Shelly: 22.4 kB of memory for
 * the request alone - too much with the rest of the script, so Node.js only)
 */
let EN_URL = "https://web-api.tp.entsoe.eu/api?documentType=A44";

/** EIC codes of the areas (see AREAS) */
let EIC = ",SE1:10Y1001A1001A44P,SE2:10Y1001A1001A45N,SE3:10Y1001A1001A46L,SE4:10Y1001A1001A47J"
  + ",NO1:10YNO-1--------2,NO2:10YNO-2--------T,NO3:10YNO-3--------J,NO4:10YNO-4--------9,NO5:10Y1001A1001A48H"
  + ",DK1:10YDK-1--------W,DK2:10YDK-2--------M,DE-LU:10Y1001A1001A82H,NL:10YNL----------L,BE:10YBE----------2"
  + ",FR:10YFR-RTE------C,AT:10YAT-APG------L,PL:10YPL-AREA-----S"
  + ",FI:10YFI-1--------U,EE:10Y1001A1001A39I,LV:10YLV-1001A00074,LT:10YLT-1001A0008Q,";

/**
 * More areas than with Nord Pool (checked with the real API in 11/2026: one series, or the right one chosen - see parse)
 * ME and MK have prices of 60 min. Not: CH (no prices in ENTSO-E), PT and IE (Western European time, see AREAS)
 */
AREAS += "CZ,SK,HU,SI,HR,RS,ME,MK,ES,IT-NORD,IT-CNOR,IT-CSUD,IT-SUD,IT-SICI,IT-SARD,IT-CALA,";
AREAS_EET += "RO,BG,GR,";
EIC += "CZ:10YCZ-CEPS-----N,SK:10YSK-SEPS-----K,HU:10YHU-MAVIR----U,SI:10YSI-ELES-----O,HR:10YHR-HEP------M"
  + ",RS:10YCS-SERBIATSOV,ME:10YCS-CG-TSO---S,MK:10YMK-MEPSO----8,ES:10YES-REE------0"
  + ",IT-NORD:10Y1001A1001A73I,IT-CNOR:10Y1001A1001A70O,IT-CSUD:10Y1001A1001A71M,IT-SUD:10Y1001A1001A788"
  + ",IT-SICI:10Y1001A1001A75E,IT-SARD:10Y1001A1001A74G,IT-CALA:10Y1001C--00096J"
  + ",RO:10YRO-TEL------P,BG:10YCA-BULGARIA-R,GR:10YGR-HTSO-----Y,";

/** EIC code of the area (see initialize) */
let eic = "";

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


/** Time for the request: yyyyMMddHHmm (UTC) */
function utc(ts) {
  let c = civil(Math.floor(ts / 86400));
  let s = ts % 86400;
  return c[0] + pad(c[1]) + pad(c[2]) + pad(Math.floor(s / 3600)) + pad(Math.floor(s % 3600 / 60));
}

/** Requests the prices of the delivery day (CET): the response always has whole delivery days */
function request(d) {
  busy = true;
  st.np++;
  t0 = Date.now();
  Shelly.call("HTTP.Request", {
    method: "GET",
    url: EN_URL + "&in_Domain=" + eic + "&out_Domain=" + eic + "&periodStart=" + utc(dayStart(d, 1))
      + "&periodEnd=" + utc(dayStart(d + 1, 1)) + "&securityToken=" + CFG.token,
    headers: { Accept: "*/*" },
    timeout: 60,
    ssl_ca: "*"
  }, onResponse, d);
}

/**
 * Response from ENTSO-E. "No data" is an Acknowledgement document with code 200 (see parse)
 * 401 = the token is wrong or revoked: a settings error, no more requests (ENTSO-E may revoke a misused token)
 * 429 = too many requests with the token (limit 400 / min, the token is banned for about 10 min): wait 15 min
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

  if (err === 0 && res && res.code === 401) {
    st.stop = "token rejected (401)";
    failed(st.stop);
    return;
  }
  if (err === 0 && res && (res.code === 200 || res.code === 400) && typeof res.body === "string") {
    body = res.body;
    bodyDay = d;
    res = null;
    Timer.set(10, false, parse);
    return;
  }
  if (err === 0 && res && res.code === 429) {
    st.err = 2;
  }
  failed("request: " + err + " " + (res ? "code " + res.code : msg));
  //v11: max 1 h (a wrong value can't stop the requests for long), and the time of the next request to the log
  if (w > 0) {
    w = Math.min(3600, w);
    if (st.next < Math.floor(Date.now() / 1000) + w) {
      st.next = Math.floor(Date.now() / 1000) + w;
    }
    console.log(NAME + ": the source asked to wait " + w + " s, next request in " + (st.next - Math.floor(Date.now() / 1000)) + " s");
  }
}

/**
 * Failed request: wait 1 min, then 5 min, then 15 min before the next one
 * The token is never shown (status, log): it is removed from the message (for example an error with the address)
 */
function failed(msg) {
  //Not split(): in the Shelly script engine a text shorter than the separator gives an empty list
  let k = CFG.token ? msg.indexOf(CFG.token) : -1;
  while (k >= 0) {
    msg = msg.substring(0, k) + "***" + msg.substring(k + CFG.token.length);
    k = msg.indexOf(CFG.token);
  }
  st.err++;
  st.errTot++;
  st.errMsg = msg;
  st.errTs = Math.floor(Date.now() / 1000);
  st.next = Math.floor(Date.now() / 1000) + (st.err <= 1 ? 60 : (st.err == 2 ? 300 : 900));
  console.log(NAME + ": " + msg);
  busy = false;
}

/** Text of the first element <name> after the position (only elements without attributes), "" if not found */
function tag(s, name, from) {
  let i = s.indexOf("<" + name + ">", from);
  if (i < 0) {
    return "";
  }
  i += name.length + 2;
  let e = s.indexOf("</" + name + ">", i);
  return e < 0 ? "" : s.substring(i, e);
}

/** Epoch from text 2026-10-31T23:00Z (ENTSO-E) */
function timeOf(s) {
  if (s.length !== 17 || s.charAt(16) !== "Z") {
    return NaN;
  }
  return dayNr(Number(s.substring(0, 4)), Number(s.substring(5, 7)), Number(s.substring(8, 10))) * 86400
    + Number(s.substring(11, 13)) * 3600 + Number(s.substring(14, 16)) * 60;
}

/**
 * Parses the prices of the response (Publication_MarketDocument, energy prices [12.1.D])
 *
 * - Series (TimeSeries): the day-ahead one (contract A01) of the delivery day in EUR with sequence number 1 or without one.
 *   Some areas have several series (ES: also an intraday auction A07 with sequence 1):
 *   DE-LU and AT also another auction (sequence 2, other prices), DK2 the same prices twice (no number and 2)
 * - Period: one, from the start of the delivery day to its end, resolution PT15M, PT30M or PT60M
 * - Points: curveType A03 - a point is left out if the price is the same as in the previous one,
 *   so a missing position gets the price of the previous position. Position 1 must be there
 */
function parse() {
  let b = body;
  let d = bodyDay;
  body = null;
  t0 = Date.now();

  try {
    if (b.indexOf("<Acknowledgement_MarketDocument") >= 0) {
      let why = tag(b, "text", 0);
      throw new Error(why.indexOf("No matching data") >= 0 ? "not published yet" : "rejected: " + why.substring(0, 100));
    }
    if (b.indexOf("<Publication_MarketDocument") < 0) {
      throw new Error("invalid data");
    }
    let first = dayStart(d, 1);
    let end = dayStart(d + 1, 1);
    let ts = "";
    let pos = 0;

    while (true) {
      let i = b.indexOf("<TimeSeries>", pos);
      let e = b.indexOf("</TimeSeries>", i);
      if (i < 0 || e < 0) {
        break;
      }
      let s = b.substring(i, e);
      let seq = tag(s, "classificationSequence_AttributeInstanceComponent.position", 0);
      pos = e;
      //Day-ahead (contract A01 - ES has also an intraday auction A07, with sequence 1) and the start of the period:
      //the response has every delivery day touched by the request (only one is requested)
      if (tag(s, "contract_MarketAgreement.type", 0) === "A01" && tag(s, "currency_Unit.name", 0) === "EUR"
        && tag(s, "price_Measure_Unit.name", 0) === "MWH" && (seq === "" || seq === "1")
        && timeOf(tag(s, "start", s.indexOf("<Period>"))) === first) {
        ts = s;
        break;
      }
    }
    b = null;

    let k = ts.indexOf("<Period>");
    if (k < 0 || ts.indexOf("<Period>", k + 1) >= 0) {
      throw new Error("invalid data (series)");
    }
    let r = tag(ts, "resolution", k);
    let sl = r === "PT15M" ? 900 : (r === "PT30M" ? 1800 : (r === "PT60M" ? 3600 : 0));

    //The whole delivery day (23, 24 or 25 hours)
    if (!sl || timeOf(tag(ts, "start", k)) !== first || timeOf(tag(ts, "end", k)) !== end) {
      throw new Error("invalid data (period)");
    }
    let n = (end - first) / sl;
    let p = "";
    let v = 0;
    let c = 0;
    pos = k;

    while (true) {
      let i = ts.indexOf("<Point>", pos);
      if (i < 0) {
        break;
      }
      let x = Number(tag(ts, "position", i));
      let y = Math.round(Number(tag(ts, "price.amount", i)) * 100) + 8388608;
      pos = i + 7;

      //Positions in order, the first one at the start. Note: comparison x >= 0 is false if x is NaN
      if (!(x > c && x <= n && (c > 0 || x === 1) && y >= 0 && y < 16777216)) {
        throw new Error("invalid data (point " + x + ")");
      }
      //Left out positions have the price of the previous one (A03)
      for (c++; c < x; c++) {
        p += String.fromCharCode(v >> 16 & 255, v >> 8 & 255, v & 255);
      }
      v = y;
      p += String.fromCharCode(v >> 16 & 255, v >> 8 & 255, v & 255);
    }
    if (c === 0) {
      throw new Error("invalid data (no prices)");
    }
    //Also the last positions can be left out
    for (; c < n; c++) {
      p += String.fromCharCode(v >> 16 & 255, v >> 8 & 255, v & 255);
    }
    ts = null;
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
  Timer.set(500, false, loop);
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
      b: "2eb00db",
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

  //Only supported areas, and the time zone from the area (see AREAS)
  CFG.tz = AREAS_EET.indexOf("," + a + ",") >= 0 ? 2 : 1;
  if (!a) {
    st.stop = "area not set";
  } else if (CFG.tz === 1 && AREAS.indexOf("," + a + ",") < 0) {
    st.stop = "unknown area " + a;
  }
  let k = EIC.indexOf("," + a + ":");
  eic = k < 0 ? "" : EIC.substring(k + a.length + 2, EIC.indexOf(",", k + 1));

  //Node.js only (the response does not fit into the memory of a Shelly), and the own token of the user is needed
  if (typeof PROXY_CONFIG !== "object") {
    st.stop = "Node.js only (proxy/node-run.js)";
  } else if (!st.stop && !CFG.token) {
    st.stop = "no token (ENTSO_TOKEN)";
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
  }
  Timer.set(30000, true, loop);
  Timer.set(1000, false, loop);
}

initialize();
//Only needed at startup: freed (each function and text kept costs memory all the time)
initialize = null;
AREAS = null;
AREAS_EET = null;
EIC = null;
