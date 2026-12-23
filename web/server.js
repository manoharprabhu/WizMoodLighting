import { spawn } from 'node:child_process';
import process from 'node:process';
import { createAppServer } from './lib/app.js';

function parseCliArgs(argv) {
  const config = {
    port: Number(process.env.PORT) || 3889,
    host: process.env.HOST || '127.0.0.1',
    openBrowser: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--open' || arg === '-o') {
      config.openBrowser = true;
    } else if ((arg === '--port' || arg === '-p') && argv[index + 1]) {
      config.port = Number(argv[index + 1]);
      index += 1;
    } else if (arg.startsWith('--port=')) {
      config.port = Number(arg.slice('--port='.length));
    } else if ((arg === '--host' || arg === '-H') && argv[index + 1]) {
      config.host = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--host=')) {
      config.host = arg.slice('--host='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log(`Wiz Mood Lighting Web Server

Usage:
  node web/server.js [options]

Options:
  -p, --port <number>   HTTP port (default: 3889, or PORT env var)
  -H, --host <address>  Bind host (default: 127.0.0.1, or HOST env var)
  -o, --open            Automatically open the web UI in your default browser
  -h, --help            Show this help message
`);
      process.exit(0);
    }
  }

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    console.error(`Invalid port: ${config.port}. Expected an integer between 1 and 65535.`);
    process.exit(1);
  }

  return config;
}

function openInBrowser(url) {
  const platform = process.platform;
  let command;
  let args;

  if (platform === 'darwin') {
    command = 'open';
    args = [url];
  } else if (platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', url];
  } else {
    command = 'xdg-open';
    args = [url];
  }

  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {
    // Opening a browser is best-effort; URL is always printed to stdout.
  }
}

const config = parseCliArgs(process.argv.slice(2));
const { server, close } = createAppServer();

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `Port ${config.port} is already in use. Try launching with a different port: node web/server.js --port ${config.port + 1}`
    );
    process.exit(1);
  }
  console.error(`Server error: ${error.message}`);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const displayHost = config.host === '0.0.0.0' || config.host === '127.0.0.1' ? 'localhost' : config.host;
  const url = `http://${displayHost}:${config.port}`;
  console.log('');
  console.log('  Wiz Mood Lighting Web Controller');
  console.log(`  Open in browser: ${url}`);
  console.log('  Press Ctrl+C to stop');
  console.log('');

  if (config.openBrowser) {
    openInBrowser(url);
  }
});

let shuttingDown = false;
const handleShutdown = async () => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log('\nShutting down Wiz Mood Lighting server...');
  await close();
  process.exit(0);
};

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);
