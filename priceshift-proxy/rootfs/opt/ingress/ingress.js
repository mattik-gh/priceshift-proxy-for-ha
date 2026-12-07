/**
 * (c) mattik-gh - https://github.com/mattik-gh
 * License: GNU Affero General Public License v3.0
 * Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
 *
 * Status page of the add-on in Home Assistant (Ingress): the technical state of the proxy and of its price source.
 * Home Assistant shows the page only to its logged-in users, and the requests come only through the Supervisor
 * (172.30.32.2). The port is not open to the network (ingress_port, not in ports).
 *
 *   GET /             the page (index.html, relative addresses: Home Assistant serves it under its own path)
 *   GET /status.json  settings of the add-on (from run.sh) + status of the proxy (r=s, asked from the proxy itself)
 *   GET /health       200 if the proxy answers, otherwise 503 (watchdog of Home Assistant, see config.yaml).
 *                     At the start 200 also before the proxy answers (STARTUP_GRACE)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8099;
/** Settings written by run.sh at the start (version, key, address for the main script...) */
const CONF = '/run/priceshift/ingress.json';
/** The Supervisor (Ingress) and the container itself */
const ALLOWED = ['172.30.32.2', '127.0.0.1', '::1', '::ffff:172.30.32.2', '::ffff:127.0.0.1'];
const PAGE = fs.readFileSync(path.join(__dirname, 'index.html'));
/** Seconds after the start when /health is ok without an answer of the proxy: Home Assistant marks the add-on started
 *  at once, and its watchdog may check before the proxy answers (a warning in its log). A later check still finds a
 *  proxy that did not start */
const STARTUP_GRACE = 30;
const STARTED = Date.now();

/** Status of the proxy from its own HTTP port in the container (with the key) */
function proxyStatus(conf) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: 8780, path: '/prices?r=s', timeout: 5000,
      headers: conf.key ? { Authorization: 'Bearer ' + conf.key } : {} }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => body += c);
      res.on('end', () => {
        try {
          resolve(res.statusCode === 200 ? { ok: true, status: JSON.parse(body) } : { ok: false, error: `HTTP ${res.statusCode}` });
        } catch (err) {
          resolve({ ok: false, error: 'invalid answer' });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, error: String(err.message || err) }));
  });
}

http.createServer(async (req, res) => {
  if (!ALLOWED.includes(req.socket.remoteAddress)) {
    res.writeHead(403);
    res.end();
    return;
  }
  const url = req.url.split('?')[0];

  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(PAGE);
  } else if (req.method === 'GET' && url === '/health') {
    let conf = {};
    try {
      conf = JSON.parse(fs.readFileSync(CONF, 'utf8'));
    } catch (err) {
      //Not written yet: the proxy is starting
    }
    const ok = (await proxyStatus(conf)).ok;
    const starting = !ok && Date.now() - STARTED < STARTUP_GRACE * 1000;
    res.writeHead(ok || starting ? 200 : 503, { 'Content-Type': 'text/plain' });
    res.end(ok ? 'ok' : starting ? 'starting' : 'proxy does not answer');
  } else if (req.method === 'GET' && url === '/status.json') {
    let conf = {};
    try {
      conf = JSON.parse(fs.readFileSync(CONF, 'utf8'));
    } catch (err) {
      //Not written yet (the add-on is starting)
    }
    const proxy = await proxyStatus(conf);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ conf, proxy, t: Math.floor(Date.now() / 1000) }));
  } else {
    res.writeHead(404);
    res.end();
  }
}).listen(PORT, () => console.log(`status page (Ingress) on port ${PORT}`));
