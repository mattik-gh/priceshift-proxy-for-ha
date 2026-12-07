/**
 * (c) mattik-gh - https://github.com/mattik-gh
 * License: GNU Affero General Public License v3.0
 * Part of PriceShift: https://github.com/mattik-gh/priceshift-for-shelly
 *
 * Mock of the Supervisor API for testing run.sh (bashio) without Home Assistant: only the calls run.sh makes.
 * Runs in the add-on image (it has Node.js), in the same Docker network with the name "supervisor".
 * The answers come from files in /mock (read on each request, so a test can change them):
 *   options.json  options of the add-on (Configuration)
 *   network.json  ports given to the add-on (Network), for example {"8780/tcp": 8780, "8743/tcp": null}
 * Every request is logged (method, path) so the test can check what was asked.
 */
const http = require('node:http');
const fs = require('node:fs');

const read = (f) => JSON.parse(fs.readFileSync('/mock/' + f, 'utf8'));
const ok = (res, data) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ result: 'ok', data }));
};

http.createServer((req, res) => {
  console.log(req.method, req.url, req.headers.authorization === 'Bearer test-token' ? '' : '(no token)');

  if (req.url === '/addons/self/options/config') {
    ok(res, read('options.json'));
  } else if (req.url === '/addons/self/info') {
    ok(res, { slug: 'local_priceshift_proxy', version: '0.0.0-test', network: read('network.json') });
  } else if (req.url === '/network/interface/default/info') {
    ok(res, { interface: 'eth0', ipv4: { address: ['192.168.1.50/24'] } });
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ result: 'error', message: 'not in the mock: ' + req.url }));
  }
}).listen(80);
