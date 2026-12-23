import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WizClient,
  buildRestorePilotParams,
  parseBulbIps,
} from './wizClient.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(CURRENT_DIR, '..', 'public');
const DEFAULT_COLOR_MODULE = path.resolve(CURRENT_DIR, 'colorAnalysis.js');
const MAX_BODY_BYTES = 32 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    request.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const error = new Error('Request payload too large');
        error.statusCode = 413;
        reject(error);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const error = new Error('Request body must be valid JSON');
        error.statusCode = 400;
        reject(error);
      }
    });

    request.on('error', (error) => {
      reject(error);
    });
  });
}

async function serveStaticFile(response, filePath) {
  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
    });
    response.end(content);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      sendJson(response, 404, { ok: false, error: 'Not found' });
      return;
    }
    sendJson(response, 500, { ok: false, error: 'Failed to read static asset' });
  }
}

export function createAppServer(options = {}) {
  const wizClient = options.wizClient || new WizClient(options.wizOptions);
  const ownsClient = !options.wizClient;
  const publicDir = path.resolve(options.publicDir || DEFAULT_PUBLIC_DIR);
  const colorModulePath = path.resolve(options.colorModulePath || DEFAULT_COLOR_MODULE);
  const startedAt = Date.now();

  const server = http.createServer(async (request, response) => {
    const method = request.method || 'GET';
    let parsedUrl;
    try {
      parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    } catch {
      sendJson(response, 400, { ok: false, error: 'Invalid request URL' });
      return;
    }

    const pathname = parsedUrl.pathname;

    try {
      if (pathname === '/api/health') {
        if (method !== 'GET') {
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        sendJson(response, 200, {
          ok: true,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        });
        return;
      }

      if (pathname === '/api/discover') {
        if (method !== 'GET') {
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        const timeoutParam = Number(parsedUrl.searchParams.get('timeout'));
        const timeoutMs = Number.isFinite(timeoutParam) ? timeoutParam : 1500;
        const bulbs = await wizClient.discoverBulbs({ timeoutMs });
        sendJson(response, 200, { ok: true, bulbs });
        return;
      }

      if (pathname === '/api/bulb/test') {
        if (method !== 'POST') {
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        const body = await readJsonBody(request);
        const { ips, invalid } = parseBulbIps(body.ips ?? body.ip);
        if (ips.length === 0) {
          sendJson(response, 400, {
            ok: false,
            error:
              invalid.length > 0
                ? `Invalid IP address(es): ${invalid.join(', ')}`
                : 'Please provide at least one Wiz bulb IP address',
            invalid,
          });
          return;
        }

        const timeoutMs = Number.isFinite(Number(body.timeoutMs)) ? Number(body.timeoutMs) : undefined;
        const results = await Promise.all(
          ips.map((bulbIp) => wizClient.getPilot(bulbIp, { timeoutMs }))
        );
        const anyOnline = results.some((entry) => entry.online);
        const allOnline = results.every((entry) => entry.online);
        sendJson(response, 200, {
          ok: allOnline,
          anyOnline,
          results,
          invalid,
        });
        return;
      }

      if (pathname === '/api/bulb/color') {
        if (method !== 'POST') {
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        const body = await readJsonBody(request);
        const targetIps = body.ips ?? body.ip;
        const { ips, invalid } = parseBulbIps(targetIps);
        if (ips.length === 0) {
          sendJson(response, 400, {
            ok: false,
            error:
              invalid.length > 0
                ? `Invalid IP address(es): ${invalid.join(', ')}`
                : 'Please provide at least one Wiz bulb IP address',
            invalid,
          });
          return;
        }

        const outcome = await wizClient.setColor(
          ips,
          {
            r: body.r,
            g: body.g,
            b: body.b,
            dimming: body.dimming,
            state: body.state,
          },
          { waitForReply: body.waitForReply === true }
        );
        const allOk = outcome.results.every((entry) => entry.ok);
        sendJson(response, 200, { ok: allOk, ...outcome });
        return;
      }

      if (pathname === '/api/bulb/pilot') {
        if (method !== 'POST') {
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        const body = await readJsonBody(request);
        const entries = Array.isArray(body.entries)
          ? body.entries
          : body.ip
            ? [{ ip: body.ip, params: body.params }]
            : [];

        if (entries.length === 0) {
          sendJson(response, 400, { ok: false, error: 'Provide ip + params or entries array' });
          return;
        }

        const results = await Promise.all(
          entries.map(async (entry) => {
            try {
              return await wizClient.setPilot(entry.ip, entry.params, {
                waitForReply: body.waitForReply !== false,
              });
            } catch (error) {
              return { ip: entry.ip, ok: false, error: error.message };
            }
          })
        );
        sendJson(response, 200, {
          ok: results.every((entry) => entry.ok),
          results,
        });
        return;
      }

      if (pathname === '/api/bulb/restore') {
        if (method !== 'POST') {
          sendJson(response, 405, { ok: false, error: 'Method not allowed' });
          return;
        }
        const body = await readJsonBody(request);
        const snapshots = Array.isArray(body.snapshots) ? body.snapshots : [];
        if (snapshots.length === 0) {
          sendJson(response, 400, { ok: false, error: 'No bulb snapshots provided' });
          return;
        }

        const results = await Promise.all(
          snapshots.map(async (snapshot) => {
            const restoreParams = buildRestorePilotParams(snapshot.pilot);
            if (!restoreParams) {
              return { ip: snapshot.ip, ok: false, error: 'Invalid pilot snapshot' };
            }
            try {
              return await wizClient.setPilot(snapshot.ip, restoreParams, { waitForReply: true });
            } catch (error) {
              return { ip: snapshot.ip, ok: false, error: error.message };
            }
          })
        );
        sendJson(response, 200, {
          ok: results.every((entry) => entry.ok),
          results,
        });
        return;
      }

      if (pathname === '/lib/colorAnalysis.js' && method === 'GET') {
        await serveStaticFile(response, colorModulePath);
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(response, 405, { ok: false, error: 'Method not allowed' });
        return;
      }

      let decodedPath;
      try {
        decodedPath = decodeURIComponent(pathname);
      } catch {
        sendJson(response, 400, { ok: false, error: 'Malformed URL path' });
        return;
      }

      const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      const resolvedPath = path.resolve(publicDir, relativePath);
      const publicPrefix = publicDir.endsWith(path.sep) ? publicDir : `${publicDir}${path.sep}`;
      if (!resolvedPath.startsWith(publicPrefix)) {
        sendJson(response, 403, { ok: false, error: 'Forbidden' });
        return;
      }

      await serveStaticFile(response, resolvedPath);
    } catch (error) {
      const statusCode = error && Number.isInteger(error.statusCode) ? error.statusCode : 500;
      sendJson(response, statusCode, {
        ok: false,
        error: error ? error.message : 'Internal server error',
      });
    }
  });

  const close = () =>
    new Promise((resolve) => {
      if (ownsClient) {
        wizClient.close();
      }
      server.close(() => resolve());
    });

  return { server, wizClient, close };
}
