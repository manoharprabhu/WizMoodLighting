import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAppServer } from '../lib/app.js';

function createStubWizClient() {
  const calls = [];
  return {
    calls,
    async discoverBulbs() {
      calls.push({ op: 'discover' });
      return [{ ip: '192.168.1.42', mac: 'a8bb50000001', moduleName: 'ESP01_SHRGB_03' }];
    },
    async getPilot(ip) {
      calls.push({ op: 'getPilot', ip });
      return { ip, online: true, latencyMs: 12, pilot: { state: true, temp: 2700, dimming: 80 } };
    },
    async setColor(ips, colorParams) {
      calls.push({ op: 'setColor', ips, colorParams });
      return {
        sentColor: colorParams,
        results: ips.map((ip) => ({ ip, ok: true })),
        invalid: [],
      };
    },
    async setPilot(ip, params) {
      calls.push({ op: 'setPilot', ip, params });
      return { ip, ok: true };
    },
    close() {},
  };
}

test('HTTP server serves UI, shared color module, and Wiz API endpoints', async () => {
  const stubClient = createStubWizClient();
  const app = createAppServer({ wizClient: stubClient });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    const health = await healthResp.json();
    assert.equal(health.ok, true);

    const htmlResp = await fetch(`${baseUrl}/`);
    assert.equal(htmlResp.status, 200);
    assert.match(htmlResp.headers.get('content-type') || '', /text\/html/);
    const html = await htmlResp.text();
    assert.match(html, /Wiz Mood Lighting/);

    const colorModuleResp = await fetch(`${baseUrl}/lib/colorAnalysis.js`);
    assert.equal(colorModuleResp.status, 200);
    assert.match(colorModuleResp.headers.get('content-type') || '', /javascript/);

    const discoverResp = await fetch(`${baseUrl}/api/discover`);
    assert.equal(discoverResp.status, 200);
    const discovered = await discoverResp.json();
    assert.equal(discovered.bulbs.length, 1);
    assert.equal(discovered.bulbs[0].ip, '192.168.1.42');

    const badTestResp = await fetch(`${baseUrl}/api/bulb/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: 'not-an-ip' }),
    });
    assert.equal(badTestResp.status, 400);

    const colorResp = await fetch(`${baseUrl}/api/bulb/color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ips: ['192.168.1.42'], r: 255, g: 100, b: 20, dimming: 85 }),
    });
    assert.equal(colorResp.status, 200);
    const colorBody = await colorResp.json();
    assert.equal(colorBody.ok, true);

    const restoreResp = await fetch(`${baseUrl}/api/bulb/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        snapshots: [{ ip: '192.168.1.42', pilot: { state: true, temp: 2700, dimming: 80 } }],
      }),
    });
    assert.equal(restoreResp.status, 200);
    const restoreCall = stubClient.calls.find((entry) => entry.op === 'setPilot');
    assert.deepEqual(restoreCall.params, { state: true, temp: 2700, dimming: 80 });

    const traversalStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port, path: '/..%2fpackage.json', method: 'GET' },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(traversalStatus, 403);
  } finally {
    await app.close();
  }
});
