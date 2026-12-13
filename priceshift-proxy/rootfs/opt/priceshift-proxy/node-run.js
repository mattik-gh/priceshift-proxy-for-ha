#!/usr/bin/env node
/**
 * Price proxy on Node.js (for example Raspberry Pi, Linux, Mac)
 *
 * (c) mattik-gh - https://github.com/mattik-gh
 * License: GNU Affero General Public License v3.0
 * Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
 *
 * Runs a proxy script (proxy-nordpool.js, proxy-entso.js or proxy-energycharts.js). The Nord Pool and Energy-Charts proxies
 * are the same scripts as on a Shelly.
 * This file gives the script the functions of Shelly it uses: HTTP requests, HTTP server, timers and the time of day.
 * No dependencies (Node.js 18+).
 *
 * Usage:
 *   PROXY_KEY=YOUR-KEY node node-run.js --area YOUR-AREA --port 8780
 *   PROXY_KEY=YOUR-KEY ENTSO_TOKEN=YOUR-TOKEN node node-run.js --src entso --area YOUR-AREA --port 8780
 *
 * Address for the settings of the main script: http://<address of the computer>:8780/prices?k=YOUR-KEY
 *
 * Options:
 *   --src <source>   nordpool (default), entso (ENTSO-E, needs an own token in the environment variable ENTSO_TOKEN)
 *                    or energycharts (Energy-Charts, v11)
 *   --area <area>    bidding zone (required), for example SE3, NO1, DK1, DE-LU, FI (see the settings of the script);
 *                    the time zone comes from the area
 *   --port <port>    HTTP, default 8780 (v11, before 8080: 8780 and 8743 are like 80 and 443, and seldom in use)
 *   --host <address> address to listen (default 0.0.0.0 = all network interfaces). Don't open the port to the internet.
 *   --script <path>  proxy script (default: proxy-<source>.js next to this file or in ../dist/proxy/)
 *   --recheck false  no check of tomorrow's prices before midnight (default: true, the same values as recheck in the settings
 *                    of the script)
 *   --key false      no key: anyone in the network can use the proxy (default: the key is needed)
 *   --tls-cert <file> --tls-key <file>
 *                    HTTPS (v11) in addition to HTTP: certificate and its private key (PEM), for example a self-signed one.
 *                    The main script does not check the certificate (the connection is encrypted, the server is not verified)
 *   --tls-port <port> HTTPS, default 8743 (only with --tls-cert and --tls-key)
 *   --show-address false  start line without the addresses (when the addresses are shown elsewhere, for example by the
 *                    Home Assistant add-on)
 *   --id <text>      id for the device-specific delay of the requests (v11, see deviceId; for example given by the Home
 *                    Assistant add-on, whose container has no id of its own)
 *
 * The ENTSO-E token is given in an environment variable, not on the command line, as the command line is visible to
 * others in the process list. The token is not shown in the log or in the status.
 *
 * v11: key of the proxy in the environment variable PROXY_KEY (the installer creates it, see install.sh): all requests
 * need it, in the header Authorization: Bearer <key> or in the address (?k=<key>). Format xxxx-yyyy-zzzz: 0-9 and a-z
 * (capital letters are the same)
 *   PROXY_KEY=abcd-efgh-ijkm node node-run.js --area YOUR-AREA --port 8780
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const vm = require('node:vm');
const os = require('node:os');
const crypto = require('node:crypto');

/** v11: local time as text: 2026-11-16 23:27:00 (the time zone of the computer, TZ) */
function localTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * v11: id of this computer for the device-specific delay of the requests (see initialize in the script, on a Shelly the
 * MAC address), as 12 hex characters. Not from the name of the computer: many have the same name (raspberrypi, the
 * container of the Home Assistant add-on), and the proxies would request at the same moment. In this order:
 * the given id (--id), /etc/machine-id (Linux, permanent), the MAC address of a network interface (the first by name,
 * not internal or virtual: it does not need to be in use), otherwise random (a new delay at every start)
 * @param {string} id the given id (--id), or undefined
 * @param {object} src sources (replaced in tests): machineId() and interfaces() as os.networkInterfaces()
 */
function deviceId(id, src = {}) {
  const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').substring(0, 12).toUpperCase();
  if (id) {
    return hash(id);
  }
  try {
    const m = (src.machineId || (() => fs.readFileSync('/etc/machine-id', 'utf8')))().trim();
    if (m) {
      return hash(m);
    }
  } catch (err) {
    //Not Linux (Mac, Windows) or no file (container)
  }
  const ifs = (src.interfaces || os.networkInterfaces)();
  for (const name of Object.keys(ifs).sort()) {
    if (/^(lo|docker|br-|veth|virbr)/.test(name)) {
      continue;
    }
    const a = (ifs[name] || []).find((x) => !x.internal && x.mac && x.mac !== '00:00:00:00:00:00');
    if (a) {
      return hash(a.mac);
    }
  }
  return crypto.randomBytes(6).toString('hex').toUpperCase();
}

/** v11: format of the key of the proxy (the same rule as in the main script, capital letters are the same) */
const KEY_RE = /^[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/i;

/**
 * Starts the proxy
 *
 * @param {object} opts
 * @param {object} opts.config proxyn asetukset { area, ep, token }
 * @param {number} opts.port HTTP-portti (0 = vapaa portti)
 * @param {string} opts.host address to listen
 * @param {object} opts.tls HTTPS in addition to HTTP: { cert, key, port } (PEM texts, port 0 = free port), none = only HTTP
 * @param {string} opts.script proxyskriptin polku
 * @param {string} opts.code code of the proxy script (instead of the path, in tests)
 * @param {function} opts.fetch HTTP request (replaced in tests)
 * @param {function} opts.log lokitus
 * @param {string} opts.id id for the device-specific delay (v11, see deviceId)
 * @returns {Promise<{ server: http.Server, port: number, tlsPort: number, context: object, stop: function }>}
 */
function start(opts) {
  const doFetch = opts.fetch || fetch;
  const token = opts.config && opts.config.token;
  //Local time of the computer (v11, before: UTC) - the same as in the other lines of the log, for example in Home Assistant
  const out = opts.log || ((s) => console.log(localTime(new Date()), s));
  //The token never to the log (for example an error message with the address of the request)
  const log = (s) => out(token ? String(s).split(token).join('***') : s);
  const code = opts.code || fs.readFileSync(opts.script, 'utf8');
  //User-Agent of the requests as usual: product/version (comment). On a Shelly, the device sets its own
  //v11.1: the published script is compacted (let VERSION="..."), the source has spaces
  const userAgent = `priceshift/${(code.match(/\blet VERSION ?= ?"([^"]+)"/) || [])[1] || '?'} (Node.js)`;
  const endpoints = {};
  const timers = new Set();
  //v11: device-specific delay from an id of this computer (before: from its name)
  const mac = deviceId(opts.id);

  //v11: the key is given (see PROXY_KEY) or it is off - not created or saved here like on a Shelly
  const key = opts.config && opts.config.key;
  if (key !== false && !(typeof key === 'string' && KEY_RE.test(key))) {
    throw new Error('key of the proxy: format xxxx-yyyy-zzzz (0-9, a-z), or false');
  }

  const Shelly = {
    call(method, params, callback, userdata) {
      if (method !== 'HTTP.Request' && method !== 'HTTP.GET') {
        setImmediate(() => callback(null, -1, 'not supported: ' + method, userdata));
        return;
      }
      doFetch(params.url, {
        method: params.method || 'GET',
        headers: Object.assign({ 'User-Agent': userAgent }, params.headers),
        signal: AbortSignal.timeout((params.timeout || 10) * 1000)
      }).then(async (r) => {
        const type = r.headers.get('content-type') || '';
        const buf = Buffer.from(await r.arrayBuffer());
        const res = { code: r.status, message: r.statusText, headers: Object.fromEntries(r.headers) };

        //Like Shelly: text in the field body, other content as base64 in the field body_b64
        if (/^(text\/|application\/(json|xml))/.test(type)) {
          res.body = buf.toString('utf8');
        } else {
          res.body_b64 = buf.toString('base64');
        }
        callback(res, 0, '', userdata);
      }).catch((err) => {
        callback(null, -1, String(err && err.message || err), userdata);
      });
    },

    getComponentStatus(name) {
      if (name === 'sys') {
        return { unixtime: Math.floor(Date.now() / 1000) };
      }
      //Muisti kuten skriptin tilassa (Node.js:n prosessin muisti)
      return name === 'script:1' ? { mem_used: process.memoryUsage().heapUsed, mem_peak: null } : null;
    },

    getCurrentScriptId() {
      return 1;
    },

    getDeviceInfo() {
      //Device-specific delay (see initialize in the script), see deviceId
      return { mac };
    }
  };

  const Timer = {
    set(ms, repeat, callback, userdata) {
      const fn = () => {
        try {
          callback(userdata);
        } catch (err) {
          log('error: ' + (err && err.stack || err));
        }
      };
      const h = repeat ? setInterval(fn, ms) : setTimeout(() => { timers.delete(h); fn(); }, ms);
      timers.add(h);
      return h;
    },
    clear(h) {
      clearTimeout(h);
      clearInterval(h);
      timers.delete(h);
    }
  };

  const HTTPServer = {
    registerEndpoint(name, callback) {
      endpoints[name] = callback;
      return '/' + name;
    }
  };

  const context = vm.createContext({
    Shelly, Timer, HTTPServer, Date, Math, JSON, Number, String, parseInt,
    //Like Shelly: one character = one byte
    atob: (x) => Buffer.from(x, 'base64').toString('latin1'),
    btoa: (x) => Buffer.from(x, 'latin1').toString('base64'),
    PROXY_CONFIG: Object.assign({ area: '', ep: 'prices' }, opts.config),
    console: { log }
  });
  vm.runInContext(code, context, { filename: opts.script ? path.basename(opts.script) : 'proxy.js' });

  //HTTP, and v11: HTTPS with a certificate on its own port (see --tls-cert) - the same proxy and cache
  const handler = (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ep = endpoints[url.pathname.substring(1)];

    if (req.method !== 'GET' || !ep) {
      res.writeHead(404);
      res.end();
      return;
    }
    const response = {
      code: 200,
      headers: [],
      body: '',
      send() {
        res.writeHead(this.code, Object.fromEntries(this.headers || []));
        res.end(this.body || '');
      }
    };
    try {
      //Headers like on a Shelly: [[name, value], ...] with the names as they were sent
      const headers = [];
      for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
        headers.push([req.rawHeaders[i], req.rawHeaders[i + 1]]);
      }
      ep({ query: req.url.indexOf('?') >= 0 ? req.url.substring(req.url.indexOf('?') + 1) : '', headers }, response);
    } catch (err) {
      log('error: ' + (err && err.stack || err));
      res.writeHead(500);
      res.end();
    }
  };
  const server = http.createServer(handler);
  const tlsServer = opts.tls ? https.createServer({ cert: opts.tls.cert, key: opts.tls.key }, handler) : null;
  const listen = (srv, port) => new Promise((resolve) => srv ? srv.listen(port, opts.host, () => resolve(srv.address().port)) : resolve(0));

  return Promise.all([listen(server, opts.port), listen(tlsServer, opts.tls && opts.tls.port)]).then(([port, tlsPort]) => ({
    server, port, tlsPort, context,
    stop() {
      timers.forEach(h => Timer.clear(h));
      server.close();
      if (tlsServer) {
        tlsServer.close();
      }
    }
  }));
}

/** Komentorivin valinnat */
function args(argv) {
  const res = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) {
      throw new Error('unknown option: ' + argv[i]);
    }
    res[argv[i].substring(2)] = argv[i + 1];
  }
  return res;
}

if (require.main === module) {
  const a = args(process.argv.slice(2));
  const src = a.src || 'nordpool';

  if (src !== 'nordpool' && src !== 'entso' && src !== 'energycharts') {
    console.error('--src: nordpool, entso or energycharts');
    process.exit(1);
  }
  const near = path.join(__dirname, `proxy-${src}.js`);
  const script = a.script || (fs.existsSync(near) ? near : path.join(__dirname, '..', 'dist', 'proxy', `proxy-${src}.js`));
  const port = Number(a.port || 8780);
  const config = { area: a.area || '', ep: 'prices' };

  //v11: HTTPS - both files or neither
  let tls = null;
  if (a['tls-cert'] !== undefined || a['tls-key'] !== undefined) {
    try {
      tls = { cert: fs.readFileSync(a['tls-cert'] || ''), key: fs.readFileSync(a['tls-key'] || ''), port: Number(a['tls-port'] || 8743) };
    } catch (err) {
      console.error('--tls-cert and --tls-key: certificate and private key (PEM files): ' + err.message);
      process.exit(1);
    }
  }

  if (a.recheck !== undefined) {
    if (a.recheck !== 'true' && a.recheck !== 'false') {
      console.error('--recheck: true or false');
      process.exit(1);
    }
    config.recheck = a.recheck === 'true';
  }

  //No default area: prices of a wrong area would control wrongly without an error
  //v11: the proxy is started anyway and fetches nothing (stop: area not set in the status): a service (for example the
  //Home Assistant add-on) stays running, and the error is seen in its status and log
  if (!config.area) {
    console.error('Give the bidding zone: --area <area>, for example --area SE3 (see proxy/README.md)');
  }

  //v11: the key from the environment (not on the command line: visible to others in the process list), or --key false
  if (a.key !== undefined && a.key !== 'false') {
    console.error('--key: only false (the key itself is given in the environment variable PROXY_KEY)');
    process.exit(1);
  }
  config.key = a.key === 'false' ? false : (process.env.PROXY_KEY || '').trim();

  if (config.key !== false && !KEY_RE.test(config.key)) {
    console.error(config.key ? 'PROXY_KEY: format xxxx-yyyy-zzzz (0-9, a-z)'
      : 'Give the key of the proxy in the environment variable PROXY_KEY (see /etc/priceshift-proxy.env), or --key false');
    process.exit(1);
  }

  if (src === 'entso') {
    config.token = (process.env.ENTSO_TOKEN || '').trim();
    //v11: started anyway like without an area (stop: no token in the status)
    if (!config.token) {
      console.error('ENTSO-E: give your own token in the environment variable ENTSO_TOKEN (see proxy/README.md)');
    }
  }

  if (a['show-address'] !== undefined && a['show-address'] !== 'true' && a['show-address'] !== 'false') {
    console.error('--show-address: true or false');
    process.exit(1);
  }

  if (a.id !== undefined && !a.id.trim()) {
    console.error('--id: some text, for example a random id saved once');
    process.exit(1);
  }

  if (a['tls-port'] !== undefined && !tls) {
    console.error('--tls-port: only with --tls-cert and --tls-key');
    process.exit(1);
  }

  start({ config, port, host: a.host || '0.0.0.0', script, tls, id: a.id }).then(({ port, tlsPort }) => {
    //Version and build id of the script (see v and b in the status)
    const code = fs.readFileSync(script, 'utf8');
    const v = (code.match(/\blet VERSION ?= ?"([^"]+)"/) || [])[1] || '?';
    const b = (code.match(/\bb: ?"([0-9a-f]{7}|__BUILD__)"/) || [])[1] || '?';
    //The key is not printed (the log may be read by others): it is in PROXY_KEY
    const k = config.key ? '?k=<PROXY_KEY>' : ' (no key)';
    const short = a['show-address'] === 'false';
    const t = short ? localTime(new Date()) + ' ' : '';
    console.log(short ? `${t}proxy-${src} ${v} (build ${b}) started, area ${config.area}`
      : `proxy-${src} ${v} (build ${b}): area ${config.area}, http://<address of this computer>:${port}/${config.ep}${k}`
      + (tlsPort ? `, https://<address of this computer>:${tlsPort}/${config.ep}${k}` : '') + ' (status: ?r=s)');
    //v11: copyright, license and no warranty in short (the whole texts: LICENSE.txt and README)
    console.log(`${t}(c) mattik-gh, AGPL-3.0, no warranty: https://github.com/mattik-gh/priceshift-for-shelly`);
  });
}

module.exports = { start, args, deviceId };
