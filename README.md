# Wiz Mood Light Controller

Transform your room into an immersive experience with ambient lighting that dynamically responds to your screen content. This project analyzes colors from your screen in real time and updates your Wiz smart bulb(s) over local UDP (`38899`).

## Cross-Platform Web Version (Node.js — macOS, Windows, Linux)

Zero external npm dependencies (requires **Node.js 18+**). Uses your browser's built-in screen capture (`getDisplayMedia`) so you can sync an entire screen, a specific window, or a single browser tab on any OS.

### Quick Start

```bash
# Start the local web server (no npm install required)
npm start

# Or start and automatically open your default browser
npm run start:open
```

Then open `http://localhost:3889` in Chrome, Edge, Safari, or Firefox:
1. Click **Scan Network** to auto-discover Wiz bulbs on your LAN (or enter one or more bulb IPs separated by commas).
2. Click **Start Mood Lighting** and select the screen, window, or tab to sync.
3. Tune **Color Extraction Mode** (`Vibrant`, `Dominant`, `Average`), **Brightness**, **Update Interval**, and **Smooth Transitions** live.

### CLI Options

```bash
node web/server.js --port 3889 --host 127.0.0.1 --open
```

- `-p, --port <number>` — HTTP port (default `3889`, or `PORT` env var)
- `-H, --host <address>` — Bind address (default `127.0.0.1`, or `HOST` env var). Use `localhost` in the browser so screen capture stays in a secure context.
- `-o, --open` — Automatically open the web UI in your default browser

### Running Tests

```bash
npm test
```

## Windows Desktop Version (.NET 8 WinForms)

Requires the **.NET 8 SDK** on Windows:

```bash
dotnet run
```

Enter your Wiz bulb's IP address, adjust interval, dimming, sample step, and smooth transitions, then click **Start Mood Lighting**.
