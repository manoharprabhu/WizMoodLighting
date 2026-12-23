import {
  colorDistance,
  extractScreenColor,
  lerpColor,
  rgbToHex,
} from '/lib/colorAnalysis.js';

const STORAGE_KEY = 'wizMoodLighting.settings.v1';
const MAX_HISTORY_ITEMS = 12;
const MAX_LOG_ITEMS = 50;

const elements = {
  bulbIpsInput: document.getElementById('bulbIpsInput'),
  scanButton: document.getElementById('scanButton'),
  testButton: document.getElementById('testButton'),
  discoveredContainer: document.getElementById('discoveredContainer'),
  connectionResults: document.getElementById('connectionResults'),
  restoreStateCheckbox: document.getElementById('restoreStateCheckbox'),
  manualColorInput: document.getElementById('manualColorInput'),
  applyManualButton: document.getElementById('applyManualButton'),
  turnOffButton: document.getElementById('turnOffButton'),
  startButton: document.getElementById('startButton'),
  stopButton: document.getElementById('stopButton'),
  screenVideo: document.getElementById('screenVideo'),
  previewPlaceholder: document.getElementById('previewPlaceholder'),
  colorSwatch: document.getElementById('colorSwatch'),
  colorHex: document.getElementById('colorHex'),
  colorRgb: document.getElementById('colorRgb'),
  colorStats: document.getElementById('colorStats'),
  colorHistory: document.getElementById('colorHistory'),
  modeSelect: document.getElementById('modeSelect'),
  dimmingRange: document.getElementById('dimmingRange'),
  dimmingValue: document.getElementById('dimmingValue'),
  intervalRange: document.getElementById('intervalRange'),
  intervalValue: document.getElementById('intervalValue'),
  sampleStepRange: document.getElementById('sampleStepRange'),
  sampleStepValue: document.getElementById('sampleStepValue'),
  minBrightnessRange: document.getElementById('minBrightnessRange'),
  minBrightnessValue: document.getElementById('minBrightnessValue'),
  smoothCheckbox: document.getElementById('smoothCheckbox'),
  statusPill: document.getElementById('statusPill'),
  statusPillText: document.getElementById('statusPillText'),
  secureContextBanner: document.getElementById('secureContextBanner'),
  activityLog: document.getElementById('activityLog'),
  clearLogButton: document.getElementById('clearLogButton'),
  analysisCanvas: document.getElementById('analysisCanvas'),
};

const analysisCtx = elements.analysisCanvas.getContext('2d', { willReadFrequently: true });

const state = {
  isRunning: false,
  mediaStream: null,
  loopTimer: null,
  runGeneration: 0,
  updatesSent: 0,
  lastSentColor: null,
  lastSentDimming: null,
  colorHistory: [],
  savedSnapshots: [],
  discoveredBulbs: [],
};

function setStatus(pillState, text) {
  elements.statusPill.dataset.state = pillState;
  elements.statusPillText.textContent = text;
}

function appendLog(message, level = 'info') {
  const item = document.createElement('li');
  const timestamp = new Date().toLocaleTimeString();
  item.textContent = `[${timestamp}] ${message}`;
  if (level === 'error') {
    item.className = 'log-error';
  } else if (level === 'success') {
    item.className = 'log-success';
  }
  elements.activityLog.prepend(item);
  while (elements.activityLog.children.length > MAX_LOG_ITEMS) {
    elements.activityLog.lastElementChild.remove();
  }
}

function parseIpField() {
  return elements.bulbIpsInput.value
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function saveSettings() {
  try {
    const payload = {
      bulbIps: elements.bulbIpsInput.value.trim(),
      mode: elements.modeSelect.value,
      dimming: Number(elements.dimmingRange.value),
      intervalMs: Number(elements.intervalRange.value),
      sampleStep: Number(elements.sampleStepRange.value),
      minBrightnessPct: Number(elements.minBrightnessRange.value),
      smooth: elements.smoothCheckbox.checked,
      restoreState: elements.restoreStateCheckbox.checked,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // localStorage may be unavailable in private browsing modes.
  }
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return;
    }
    const saved = JSON.parse(raw);
    if (typeof saved.bulbIps === 'string') {
      elements.bulbIpsInput.value = saved.bulbIps;
    }
    if (['vibrant', 'dominant', 'average'].includes(saved.mode)) {
      elements.modeSelect.value = saved.mode;
    }
    if (Number.isFinite(saved.dimming)) {
      elements.dimmingRange.value = String(Math.max(10, Math.min(100, saved.dimming)));
    }
    if (Number.isFinite(saved.intervalMs)) {
      elements.intervalRange.value = String(Math.max(100, Math.min(5000, saved.intervalMs)));
    }
    if (Number.isFinite(saved.sampleStep)) {
      elements.sampleStepRange.value = String(Math.max(1, Math.min(12, saved.sampleStep)));
    }
    if (Number.isFinite(saved.minBrightnessPct)) {
      elements.minBrightnessRange.value = String(Math.max(0, Math.min(30, saved.minBrightnessPct)));
    }
    if (typeof saved.smooth === 'boolean') {
      elements.smoothCheckbox.checked = saved.smooth;
    }
    if (typeof saved.restoreState === 'boolean') {
      elements.restoreStateCheckbox.checked = saved.restoreState;
    }
  } catch {
    // Ignore malformed saved settings.
  }
}

function syncSliderOutputs() {
  elements.dimmingValue.textContent = `${elements.dimmingRange.value}%`;
  elements.intervalValue.textContent = `${elements.intervalRange.value} ms`;
  elements.sampleStepValue.textContent = `${elements.sampleStepRange.value} px`;
  elements.minBrightnessValue.textContent = `${elements.minBrightnessRange.value}%`;
}

function updateAmbientUi(color, recordHistory = false) {
  const hex = color.hex || rgbToHex(color.r, color.g, color.b);
  elements.colorSwatch.style.backgroundColor = hex;
  elements.colorHex.textContent = hex.toUpperCase();
  elements.colorRgb.textContent = `RGB(${color.r}, ${color.g}, ${color.b})`;
  elements.colorStats.textContent = `${state.updatesSent} update${state.updatesSent === 1 ? '' : 's'} sent`;

  if (recordHistory) {
    if (state.colorHistory[0] !== hex) {
      state.colorHistory.unshift(hex);
      if (state.colorHistory.length > MAX_HISTORY_ITEMS) {
        state.colorHistory.pop();
      }
      renderHistory();
    }
  }
}

function renderHistory() {
  elements.colorHistory.innerHTML = '';
  for (const hex of state.colorHistory) {
    const dot = document.createElement('div');
    dot.className = 'history-dot';
    dot.style.backgroundColor = hex;
    dot.title = hex.toUpperCase();
    elements.colorHistory.appendChild(dot);
  }
}

function renderDiscoveredBulbs() {
  const container = elements.discoveredContainer;
  if (state.discoveredBulbs.length === 0) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  const selectedIps = new Set(parseIpField());
  container.classList.remove('hidden');
  container.innerHTML = '';

  for (const bulb of state.discoveredBulbs) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `bulb-chip${selectedIps.has(bulb.ip) ? ' selected' : ''}`;

    const title = document.createElement('span');
    title.textContent = bulb.ip;

    const metaParts = [];
    if (bulb.moduleName) {
      metaParts.push(bulb.moduleName);
    }
    if (bulb.pilot && typeof bulb.pilot.rssi === 'number') {
      metaParts.push(`${bulb.pilot.rssi} dBm`);
    }
    if (bulb.mac) {
      metaParts.push(bulb.mac.slice(-6));
    }

    const subtitle = document.createElement('small');
    subtitle.textContent = metaParts.join(' · ') || 'Wiz bulb';

    chip.append(title, subtitle);
    chip.addEventListener('click', () => {
      const currentIps = parseIpField();
      const exists = currentIps.includes(bulb.ip);
      const updated = exists
        ? currentIps.filter((ip) => ip !== bulb.ip)
        : [...currentIps, bulb.ip];
      elements.bulbIpsInput.value = updated.join(', ');
      saveSettings();
      renderDiscoveredBulbs();
    });

    container.appendChild(chip);
  }
}

function renderConnectionResults(results) {
  elements.connectionResults.innerHTML = '';
  for (const entry of results) {
    const row = document.createElement('div');
    row.className = `conn-item ${entry.online ? 'online' : 'offline'}`;

    const left = document.createElement('strong');
    left.textContent = entry.ip;

    const right = document.createElement('span');
    if (entry.online) {
      const rssi = entry.pilot && typeof entry.pilot.rssi === 'number' ? `, ${entry.pilot.rssi} dBm` : '';
      right.textContent = `Online (${entry.latencyMs} ms${rssi})`;
    } else {
      right.textContent = entry.error || 'Offline';
    }

    row.append(left, right);
    elements.connectionResults.appendChild(row);
  }
}

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await response.json().catch(() => ({ ok: false, error: 'Invalid server response' }));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

async function scanNetwork() {
  elements.scanButton.disabled = true;
  setStatus('busy', 'Scanning LAN...');
  appendLog('Scanning local network for Wiz bulbs on UDP 38899...');
  try {
    const data = await apiRequest('/api/discover?timeout=1500');
    state.discoveredBulbs = data.bulbs || [];
    renderDiscoveredBulbs();
    if (state.discoveredBulbs.length === 0) {
      appendLog('No Wiz bulbs responded to broadcast. Enter the bulb IP manually if on a different VLAN.', 'error');
    } else {
      appendLog(`Found ${state.discoveredBulbs.length} Wiz bulb(s). Click any chip to select.`, 'success');
      if (parseIpField().length === 0) {
        elements.bulbIpsInput.value = state.discoveredBulbs[0].ip;
        saveSettings();
        renderDiscoveredBulbs();
      }
    }
  } catch (error) {
    appendLog(`Network scan failed: ${error.message}`, 'error');
  } finally {
    elements.scanButton.disabled = false;
    if (!state.isRunning) {
      setStatus('idle', 'Idle');
    }
  }
}

async function testConnections() {
  const ips = parseIpField();
  if (ips.length === 0) {
    appendLog('Enter at least one Wiz bulb IP address first.', 'error');
    return null;
  }

  elements.testButton.disabled = true;
  setStatus('busy', 'Testing bulb...');
  try {
    const data = await apiRequest('/api/bulb/test', {
      method: 'POST',
      body: JSON.stringify({ ips }),
    });
    renderConnectionResults(data.results || []);
    if (data.invalid && data.invalid.length > 0) {
      appendLog(`Ignored invalid IP(s): ${data.invalid.join(', ')}`, 'error');
    }
    const onlineCount = (data.results || []).filter((entry) => entry.online).length;
    if (onlineCount > 0) {
      appendLog(`Connected to ${onlineCount}/${data.results.length} bulb(s).`, 'success');
    } else {
      appendLog('Could not reach any configured Wiz bulb.', 'error');
    }
    return data;
  } catch (error) {
    appendLog(`Connection test failed: ${error.message}`, 'error');
    return null;
  } finally {
    elements.testButton.disabled = false;
    if (!state.isRunning) {
      setStatus('idle', 'Idle');
    }
  }
}

function hexToRgb(hex) {
  const cleaned = hex.replace('#', '');
  return {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
    hex,
  };
}

async function sendColorToBulbs(ips, color, dimming, waitForReply = false) {
  await apiRequest('/api/bulb/color', {
    method: 'POST',
    body: JSON.stringify({
      ips,
      r: color.r,
      g: color.g,
      b: color.b,
      dimming,
      state: true,
      waitForReply,
    }),
  });
}

async function applyManualColor() {
  const ips = parseIpField();
  if (ips.length === 0) {
    appendLog('Enter a Wiz bulb IP before sending a manual color.', 'error');
    return;
  }

  const color = hexToRgb(elements.manualColorInput.value);
  const dimming = Number(elements.dimmingRange.value);
  try {
    await sendColorToBulbs(ips, color, dimming, true);
    state.updatesSent += 1;
    updateAmbientUi(color, true);
    appendLog(`Sent manual color ${color.hex.toUpperCase()} at ${dimming}% brightness.`, 'success');
  } catch (error) {
    appendLog(`Failed to send manual color: ${error.message}`, 'error');
  }
}

async function turnOffBulbs() {
  const ips = parseIpField();
  if (ips.length === 0) {
    appendLog('Enter a Wiz bulb IP first.', 'error');
    return;
  }

  try {
    await apiRequest('/api/bulb/color', {
      method: 'POST',
      body: JSON.stringify({ ips, state: false, waitForReply: true }),
    });
    appendLog(`Turned off ${ips.join(', ')}.`, 'success');
  } catch (error) {
    appendLog(`Failed to turn off bulb: ${error.message}`, 'error');
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function transitionToColor(ips, startColor, targetColor, dimming, intervalMs, generation) {
  const steps = 6;
  const totalDuration = Math.max(100, Math.min(intervalMs - 40, 360));
  const stepDelay = Math.max(20, Math.floor(totalDuration / steps));

  for (let step = 1; step <= steps; step += 1) {
    if (!state.isRunning || state.runGeneration !== generation) {
      return;
    }
    const blended = lerpColor(startColor, targetColor, step / steps);
    updateAmbientUi(blended, step === steps);
    await sendColorToBulbs(ips, blended, dimming, false);
    if (step < steps) {
      await delay(stepDelay);
    }
  }
}

async function runCaptureTick(ips, generation) {
  if (!state.isRunning || state.runGeneration !== generation) {
    return;
  }

  const video = elements.screenVideo;
  const intervalMs = Number(elements.intervalRange.value);

  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    const canvas = elements.analysisCanvas;
    analysisCtx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const imageData = analysisCtx.getImageData(0, 0, canvas.width, canvas.height);

    const extracted = extractScreenColor(imageData.data, canvas.width, canvas.height, {
      mode: elements.modeSelect.value,
      sampleStep: Number(elements.sampleStepRange.value),
      minBrightness: Number(elements.minBrightnessRange.value) / 100,
      fallbackColor: state.lastSentColor || { r: 255, g: 255, b: 255 },
    });

    const dimming = Number(elements.dimmingRange.value);
    const colorChanged =
      !state.lastSentColor || colorDistance(state.lastSentColor, extracted) >= 4;
    const dimmingChanged = state.lastSentDimming !== dimming;

    if (colorChanged || dimmingChanged) {
      try {
        if (elements.smoothCheckbox.checked && state.lastSentColor && colorChanged) {
          await transitionToColor(
            ips,
            state.lastSentColor,
            extracted,
            dimming,
            intervalMs,
            generation
          );
        } else {
          await sendColorToBulbs(ips, extracted, dimming, false);
          updateAmbientUi(extracted, true);
        }

        if (!state.isRunning || state.runGeneration !== generation) {
          return;
        }

        state.updatesSent += 1;
        state.lastSentColor = extracted;
        state.lastSentDimming = dimming;
        updateAmbientUi(extracted, false);
      } catch (error) {
        appendLog(`Update failed: ${error.message}`, 'error');
      }
    }
  }

  if (state.isRunning && state.runGeneration === generation) {
    state.loopTimer = setTimeout(() => {
      runCaptureTick(ips, generation);
    }, Number(elements.intervalRange.value));
  }
}

async function startMoodLighting() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    appendLog(
      'Screen capture is unavailable in this browser context. Open this app via http://localhost.',
      'error'
    );
    return;
  }

  const ips = parseIpField();
  if (ips.length === 0) {
    appendLog('Enter at least one Wiz bulb IP address before starting.', 'error');
    return;
  }

  elements.startButton.disabled = true;
  const testData = await testConnections();
  if (!testData || !testData.anyOnline) {
    elements.startButton.disabled = false;
    setStatus('error', 'Bulb unreachable');
    return;
  }

  const activeIps = testData.results.filter((entry) => entry.online).map((entry) => entry.ip);
  state.savedSnapshots = testData.results
    .filter((entry) => entry.online && entry.pilot)
    .map((entry) => ({ ip: entry.ip, pilot: entry.pilot }));

  setStatus('busy', 'Select screen...');
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 10, max: 30 },
      },
      audio: false,
    });
  } catch (error) {
    elements.startButton.disabled = false;
    setStatus('idle', 'Idle');
    appendLog(`Screen capture cancelled: ${error.message}`, 'error');
    return;
  }

  state.mediaStream = stream;
  state.isRunning = true;
  state.runGeneration += 1;
  state.updatesSent = 0;
  state.lastSentColor = null;
  state.lastSentDimming = null;
  const generation = state.runGeneration;

  const [videoTrack] = stream.getVideoTracks();
  if (videoTrack) {
    videoTrack.addEventListener('ended', () => {
      if (state.isRunning) {
        appendLog('Screen sharing ended by browser.');
        stopMoodLighting();
      }
    });
  }

  elements.screenVideo.srcObject = stream;
  elements.screenVideo.classList.remove('hidden');
  elements.previewPlaceholder.classList.add('hidden');
  elements.stopButton.disabled = false;
  elements.bulbIpsInput.disabled = true;
  setStatus('active', `Syncing ${activeIps.length} bulb${activeIps.length === 1 ? '' : 's'}`);
  appendLog(`Mood lighting active for ${activeIps.join(', ')}.`, 'success');

  try {
    await elements.screenVideo.play();
  } catch {
    // Video autoplay may already be running.
  }

  runCaptureTick(activeIps, generation);
}

async function stopMoodLighting() {
  const wasRunning = state.isRunning;
  state.isRunning = false;
  state.runGeneration += 1;

  if (state.loopTimer) {
    clearTimeout(state.loopTimer);
    state.loopTimer = null;
  }

  if (state.mediaStream) {
    for (const track of state.mediaStream.getTracks()) {
      track.stop();
    }
    state.mediaStream = null;
  }

  elements.screenVideo.srcObject = null;
  elements.screenVideo.classList.add('hidden');
  elements.previewPlaceholder.classList.remove('hidden');
  elements.startButton.disabled = false;
  elements.stopButton.disabled = true;
  elements.bulbIpsInput.disabled = false;
  setStatus('idle', 'Idle');

  if (wasRunning && elements.restoreStateCheckbox.checked && state.savedSnapshots.length > 0) {
    try {
      await apiRequest('/api/bulb/restore', {
        method: 'POST',
        body: JSON.stringify({ snapshots: state.savedSnapshots }),
      });
      appendLog('Restored previous bulb state.', 'success');
    } catch (error) {
      appendLog(`Could not restore previous bulb state: ${error.message}`, 'error');
    }
  } else if (wasRunning) {
    appendLog('Mood lighting stopped.');
  }

  state.savedSnapshots = [];
}

function checkSecureContext() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    elements.secureContextBanner.textContent =
      'Browser screen sharing requires a secure context (http://localhost or HTTPS). Open this page via http://localhost to enable live screen sync; manual color testing still works.';
    elements.secureContextBanner.classList.remove('hidden');
    elements.startButton.disabled = true;
  }
}

function bindEvents() {
  elements.scanButton.addEventListener('click', scanNetwork);
  elements.testButton.addEventListener('click', testConnections);
  elements.applyManualButton.addEventListener('click', applyManualColor);
  elements.turnOffButton.addEventListener('click', turnOffBulbs);
  elements.startButton.addEventListener('click', startMoodLighting);
  elements.stopButton.addEventListener('click', stopMoodLighting);
  elements.clearLogButton.addEventListener('click', () => {
    elements.activityLog.innerHTML = '';
  });

  const persistInputs = [
    elements.bulbIpsInput,
    elements.modeSelect,
    elements.dimmingRange,
    elements.intervalRange,
    elements.sampleStepRange,
    elements.minBrightnessRange,
    elements.smoothCheckbox,
    elements.restoreStateCheckbox,
  ];
  for (const control of persistInputs) {
    control.addEventListener('input', () => {
      syncSliderOutputs();
      saveSettings();
      if (control === elements.bulbIpsInput) {
        renderDiscoveredBulbs();
      }
    });
    control.addEventListener('change', () => {
      syncSliderOutputs();
      saveSettings();
    });
  }
}

loadSettings();
syncSliderOutputs();
checkSecureContext();
bindEvents();
appendLog('Ready. Scan your network or enter a Wiz bulb IP to begin.');
