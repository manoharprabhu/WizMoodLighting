import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import {
  WizClient,
  buildRestorePilotParams,
  clampDimming,
  parseBulbIps,
} from '../lib/wizClient.js';

test('parseBulbIps extracts unique valid IPs and flags invalid ones', () => {
  const parsed = parseBulbIps('192.168.1.10, invalid-host, 192.168.1.10; 10.0.0.5  ::1');
  assert.deepEqual(parsed.ips, ['192.168.1.10', '10.0.0.5', '::1']);
  assert.deepEqual(parsed.invalid, ['invalid-host']);
});

test('clampDimming enforces Wiz 10..100 integer range', () => {
  assert.equal(clampDimming(0), 10);
  assert.equal(clampDimming(42.6), 43);
  assert.equal(clampDimming(250), 100);
  assert.equal(clampDimming('bad'), 100);
});

test('buildRestorePilotParams handles off, scene, temp, and RGB snapshots', () => {
  assert.deepEqual(buildRestorePilotParams({ state: false, r: 255 }), { state: false });
  assert.deepEqual(
    buildRestorePilotParams({ state: true, sceneId: 4, speed: 80, dimming: 60 }),
    { state: true, sceneId: 4, speed: 80, dimming: 60 }
  );
  assert.deepEqual(
    buildRestorePilotParams({ state: true, temp: 3000, dimming: 75 }),
    { state: true, temp: 3000, dimming: 75 }
  );
  assert.deepEqual(
    buildRestorePilotParams({ state: true, r: 10, g: 20, b: 30, dimming: 5 }),
    { state: true, r: 10, g: 20, b: 30, dimming: 10 }
  );
});

test('WizClient communicates with a local mock Wiz UDP bulb', async () => {
  const receivedCommands = [];
  const mockBulb = dgram.createSocket('udp4');

  await new Promise((resolve, reject) => {
    mockBulb.once('error', reject);
    mockBulb.on('message', (buffer, remoteInfo) => {
      const command = JSON.parse(buffer.toString('utf8'));
      receivedCommands.push(command);

      let reply;
      if (command.method === 'getPilot') {
        reply = {
          method: 'getPilot',
          env: 'pro',
          result: { mac: 'a8bb50112233', rssi: -55, state: true, temp: 2700, dimming: 80 },
        };
      } else if (command.method === 'getSystemConfig') {
        reply = {
          method: 'getSystemConfig',
          env: 'pro',
          result: { mac: 'a8bb50112233', moduleName: 'ESP01_SHRGB_03', fwVersion: '1.29.0' },
        };
      } else if (command.method === 'setPilot') {
        reply = { method: 'setPilot', env: 'pro', result: { success: true } };
      }

      if (reply) {
        const payload = Buffer.from(JSON.stringify(reply), 'utf8');
        mockBulb.send(payload, 0, payload.length, remoteInfo.port, remoteInfo.address);
      }
    });
    mockBulb.bind(0, '127.0.0.1', resolve);
  });

  const mockPort = mockBulb.address().port;
  const client = new WizClient({ port: mockPort, timeoutMs: 500 });

  try {
    const pilotCheck = await client.getPilot('127.0.0.1');
    assert.equal(pilotCheck.online, true);
    assert.equal(pilotCheck.pilot.mac, 'a8bb50112233');

    const colorResult = await client.setColor(
      ['127.0.0.1'],
      { r: 120, g: 240, b: 60, dimming: 75 },
      { waitForReply: true }
    );
    assert.equal(colorResult.results[0].ok, true);
    assert.deepEqual(colorResult.sentColor, { r: 120, g: 240, b: 60, dimming: 75 });

    const discovered = await client.discoverBulbs({
      timeoutMs: 450,
      broadcastAddresses: ['127.0.0.1'],
    });
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].ip, '127.0.0.1');
    assert.equal(discovered[0].moduleName, 'ESP01_SHRGB_03');

    const lastSet = receivedCommands.find((cmd) => cmd.method === 'setPilot');
    assert.deepEqual(lastSet.params, { state: true, r: 120, g: 240, b: 60, dimming: 75 });
  } finally {
    client.close();
    mockBulb.close();
  }
});

test('WizClient getPilot times out cleanly instead of hanging', async () => {
  const silentSocket = dgram.createSocket('udp4');
  await new Promise((resolve, reject) => {
    silentSocket.once('error', reject);
    silentSocket.bind(0, '127.0.0.1', resolve);
  });
  const silentPort = silentSocket.address().port;
  const client = new WizClient({ port: silentPort, timeoutMs: 250 });

  try {
    const result = await client.getPilot('127.0.0.1', { timeoutMs: 250 });
    assert.equal(result.online, false);
    assert.match(result.error, /Timed out/);
  } finally {
    client.close();
    silentSocket.close();
  }
});
