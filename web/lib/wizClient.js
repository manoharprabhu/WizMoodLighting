import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';

export const WIZ_DEFAULT_PORT = 38899;
const DEFAULT_TIMEOUT_MS = 2000;

export function isValidBulbIp(address) {
  return typeof address === 'string' && net.isIP(address.trim()) !== 0;
}

export function parseBulbIps(input) {
  const rawItems = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\s,;]+/)
      : [];

  const seen = new Set();
  const ips = [];
  const invalid = [];

  for (const item of rawItems) {
    const trimmed = String(item || '').trim();
    if (!trimmed) {
      continue;
    }
    if (!isValidBulbIp(trimmed)) {
      invalid.push(trimmed);
      continue;
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      ips.push(trimmed);
    }
  }

  return { ips, invalid };
}

export function clampDimming(dimming) {
  const numeric = Number(dimming);
  if (!Number.isFinite(numeric)) {
    return 100;
  }
  return Math.max(10, Math.min(100, Math.round(numeric)));
}

export function clampChannel(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round(numeric)));
}

export function buildRestorePilotParams(pilot) {
  if (!pilot || typeof pilot !== 'object') {
    return null;
  }

  if (pilot.state === false) {
    return { state: false };
  }

  const dimming = pilot.dimming !== undefined ? clampDimming(pilot.dimming) : 100;

  if (Number.isInteger(pilot.sceneId) && pilot.sceneId > 0) {
    const params = { state: true, sceneId: pilot.sceneId, dimming };
    if (Number.isInteger(pilot.speed) && pilot.speed >= 10 && pilot.speed <= 200) {
      params.speed = pilot.speed;
    }
    return params;
  }

  if (Number.isInteger(pilot.temp) && pilot.temp >= 2200 && pilot.temp <= 6500) {
    return { state: true, temp: pilot.temp, dimming };
  }

  if (pilot.r !== undefined || pilot.g !== undefined || pilot.b !== undefined) {
    const red = clampChannel(pilot.r);
    const green = clampChannel(pilot.g);
    const blue = clampChannel(pilot.b);
    if (red === 0 && green === 0 && blue === 0) {
      return { state: true, temp: 2700, dimming };
    }
    return { state: true, r: red, g: green, b: blue, dimming };
  }

  return { state: true, dimming };
}

export function computeSubnetBroadcasts() {
  const broadcasts = new Set(['255.255.255.255']);
  const interfaces = os.networkInterfaces();

  for (const entries of Object.values(interfaces)) {
    if (!Array.isArray(entries)) {
      continue;
    }
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal || !entry.address || !entry.netmask) {
        continue;
      }
      const addressParts = entry.address.split('.').map(Number);
      const maskParts = entry.netmask.split('.').map(Number);
      if (addressParts.length !== 4 || maskParts.length !== 4) {
        continue;
      }
      const broadcastParts = addressParts.map((octet, index) => (octet | (~maskParts[index] & 255)) & 255);
      broadcasts.add(broadcastParts.join('.'));
    }
  }

  return [...broadcasts];
}

export class WizClient {
  constructor(options = {}) {
    this.defaultPort = Number(options.port) || WIZ_DEFAULT_PORT;
    this.defaultTimeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
    this.streamSockets = new Map();
  }

  getStreamSocket(socketType) {
    let socket = this.streamSockets.get(socketType);
    if (!socket) {
      socket = dgram.createSocket(socketType);
      socket.on('error', () => {
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
        this.streamSockets.delete(socketType);
      });
      socket.on('message', () => {
        // Drain fire-and-forget Wiz responses to avoid OS receive buffer buildup.
      });
      socket.unref();
      this.streamSockets.set(socketType, socket);
    }
    return socket;
  }

  sendFireAndForget(ip, payload, options = {}) {
    if (!isValidBulbIp(ip)) {
      return Promise.reject(new Error(`Invalid Wiz bulb IP address: ${ip}`));
    }

    const port = Number(options.port) || this.defaultPort;
    const socketType = net.isIP(ip) === 6 ? 'udp6' : 'udp4';
    const socket = this.getStreamSocket(socketType);
    const message = Buffer.from(JSON.stringify(payload), 'utf8');

    return new Promise((resolve, reject) => {
      socket.send(message, 0, message.length, port, ip, (error) => {
        if (error) {
          reject(error);
        } else {
          resolve({ ip, sent: true });
        }
      });
    });
  }

  sendCommand(ip, payload, options = {}) {
    if (!isValidBulbIp(ip)) {
      return Promise.reject(new Error(`Invalid Wiz bulb IP address: ${ip}`));
    }

    const port = Number(options.port) || this.defaultPort;
    const timeoutMs = Math.max(200, Math.min(10000, Number(options.timeoutMs) || this.defaultTimeoutMs));
    const socketType = net.isIP(ip) === 6 ? 'udp6' : 'udp4';
    const message = Buffer.from(JSON.stringify(payload), 'utf8');

    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket(socketType);
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error(`Timed out waiting for Wiz bulb at ${ip} after ${timeoutMs}ms`));
        }
      }, timeoutMs);

      socket.on('error', (error) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(error);
        }
      });

      socket.on('message', (buffer) => {
        if (settled) {
          return;
        }
        try {
          const parsed = JSON.parse(buffer.toString('utf8'));
          settled = true;
          cleanup();
          resolve(parsed);
        } catch (parseError) {
          settled = true;
          cleanup();
          reject(new Error(`Invalid JSON reply from Wiz bulb at ${ip}: ${parseError.message}`));
        }
      });

      socket.send(message, 0, message.length, port, ip, (sendError) => {
        if (sendError && !settled) {
          settled = true;
          cleanup();
          reject(sendError);
        }
      });
    });
  }

  async getPilot(ip, options = {}) {
    const startedAt = Date.now();
    try {
      const response = await this.sendCommand(
        ip,
        { id: 1, method: 'getPilot', params: {} },
        options
      );
      if (!response || typeof response.result !== 'object') {
        return {
          ip,
          online: false,
          error: 'Unexpected response from bulb',
          latencyMs: Date.now() - startedAt,
        };
      }
      return {
        ip,
        online: true,
        pilot: response.result,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        ip,
        online: false,
        error: error.message,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  async setColor(ips, colorParams, options = {}) {
    const { ips: validIps, invalid } = parseBulbIps(ips);
    if (validIps.length === 0) {
      throw new Error(
        invalid.length > 0
          ? `Invalid bulb IP address(es): ${invalid.join(', ')}`
          : 'At least one valid Wiz bulb IP address is required'
      );
    }

    const state = colorParams.state !== false;
    const dimming = clampDimming(colorParams.dimming);
    let red = clampChannel(colorParams.r);
    let green = clampChannel(colorParams.g);
    let blue = clampChannel(colorParams.b);

    if (state && red === 0 && green === 0 && blue === 0) {
      red = 1;
      green = 1;
      blue = 1;
    }

    const payload = {
      id: 1,
      method: 'setPilot',
      params: state
        ? { state: true, r: red, g: green, b: blue, dimming }
        : { state: false },
    };

    const waitForReply = options.waitForReply === true;
    const results = await Promise.all(
      validIps.map(async (ip) => {
        try {
          if (waitForReply) {
            const reply = await this.sendCommand(ip, payload, options);
            return { ip, ok: Boolean(reply && reply.result && reply.result.success !== false), reply };
          }
          await this.sendFireAndForget(ip, payload, options);
          return { ip, ok: true };
        } catch (error) {
          return { ip, ok: false, error: error.message };
        }
      })
    );

    return {
      sentColor: state ? { r: red, g: green, b: blue, dimming } : { state: false },
      results,
      invalid,
    };
  }

  async setPilot(ip, params, options = {}) {
    if (!isValidBulbIp(ip)) {
      throw new Error(`Invalid Wiz bulb IP address: ${ip}`);
    }
    if (!params || typeof params !== 'object') {
      throw new Error('Pilot params object is required');
    }

    const sanitized = {};
    if (typeof params.state === 'boolean') {
      sanitized.state = params.state;
    }
    if (params.dimming !== undefined) {
      sanitized.dimming = clampDimming(params.dimming);
    }
    if (params.sceneId !== undefined && Number.isInteger(Number(params.sceneId))) {
      sanitized.sceneId = Number(params.sceneId);
      if (params.speed !== undefined) {
        sanitized.speed = Math.max(10, Math.min(200, Math.round(Number(params.speed))));
      }
    } else if (params.temp !== undefined && Number.isFinite(Number(params.temp))) {
      sanitized.temp = Math.max(2200, Math.min(6500, Math.round(Number(params.temp))));
    } else if (params.r !== undefined || params.g !== undefined || params.b !== undefined) {
      sanitized.r = clampChannel(params.r);
      sanitized.g = clampChannel(params.g);
      sanitized.b = clampChannel(params.b);
      if (sanitized.state !== false && sanitized.r === 0 && sanitized.g === 0 && sanitized.b === 0) {
        sanitized.r = 1;
        sanitized.g = 1;
        sanitized.b = 1;
      }
    }

    const payload = { id: 1, method: 'setPilot', params: sanitized };
    if (options.waitForReply === false) {
      await this.sendFireAndForget(ip, payload, options);
      return { ip, ok: true };
    }
    const reply = await this.sendCommand(ip, payload, options);
    return { ip, ok: Boolean(reply && reply.result && reply.result.success !== false), reply };
  }

  async discoverBulbs(options = {}) {
    const port = Number(options.port) || this.defaultPort;
    const timeoutMs = Math.max(400, Math.min(6000, Number(options.timeoutMs) || 1500));
    const targets = Array.isArray(options.broadcastAddresses) && options.broadcastAddresses.length > 0
      ? options.broadcastAddresses
      : computeSubnetBroadcasts();

    const discovered = new Map();
    const configPacket = Buffer.from(JSON.stringify({ id: 1, method: 'getSystemConfig', params: {} }), 'utf8');
    const pilotPacket = Buffer.from(JSON.stringify({ id: 2, method: 'getPilot', params: {} }), 'utf8');

    await new Promise((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let finished = false;

      const finish = () => {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
        resolve();
      };

      const timer = setTimeout(finish, timeoutMs);

      socket.on('error', () => {
        finish();
      });

      socket.on('message', (buffer, remoteInfo) => {
        try {
          const parsed = JSON.parse(buffer.toString('utf8'));
          if (!parsed || typeof parsed.result !== 'object') {
            return;
          }
          const bulbIp = remoteInfo.address;
          const existing = discovered.get(bulbIp) || { ip: bulbIp };
          if (parsed.method === 'getSystemConfig') {
            existing.mac = parsed.result.mac || existing.mac;
            existing.moduleName = parsed.result.moduleName || existing.moduleName;
            existing.fwVersion = parsed.result.fwVersion || existing.fwVersion;
            existing.roomId = parsed.result.roomId ?? existing.roomId;
          } else if (parsed.method === 'getPilot') {
            existing.mac = parsed.result.mac || existing.mac;
            existing.pilot = parsed.result;
          }
          discovered.set(bulbIp, existing);
        } catch {
          // Ignore non-JSON UDP packets
        }
      });

      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // Some restricted environments reject broadcast; still send to targets.
        }
        for (const target of targets) {
          socket.send(configPacket, 0, configPacket.length, port, target, () => {});
          socket.send(pilotPacket, 0, pilotPacket.length, port, target, () => {});
        }
      });
    });

    return [...discovered.values()].sort((bulbA, bulbB) => bulbA.ip.localeCompare(bulbB.ip));
  }

  close() {
    for (const socket of this.streamSockets.values()) {
      try {
        socket.close();
      } catch {
        // ignore close errors
      }
    }
    this.streamSockets.clear();
  }
}
