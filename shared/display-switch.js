'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { execFile, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const OBSERVATION = 'display-switch.observation.v1';
const LAYOUT = 'display-switch.layout.v1';
const CONNECTED = 'display-switch.heartbeat.v1';
const MODES = new Set(['extend', 'mirror']);

function sceneFor(mac, redmiWindows) {
  if (mac.letv === 'present' && mac.redmi === 'mac') return 'mac';
  if (mac.redmi !== 'inactive' || !redmiWindows) return null;
  if (mac.letv === 'present') return 'split';
  if (mac.letv === 'absent') return 'windows';
  return null;
}

function run(file, args) {
  return new Promise((resolve, reject) => execFile(file, args,
    { windowsHide: true, timeout: 3000, maxBuffer: 32768 },
    (error, stdout, stderr) => error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout.trim())));
}

class WindowsDisplayWorker {
  constructor(file) {
    const child = spawn(file, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    this.pending = null;
    this.closed = false;
    createInterface({ input: child.stdout }).on('line', line => this.complete(line.trim()));
    const failed = () => { this.closed = true; this.complete(null); };
    child.on('error', failed);
    child.on('exit', failed);
    child.stdin.on('error', failed);
  }

  complete(value) {
    const pending = this.pending;
    this.pending = null;
    if (!pending) return;
    clearTimeout(pending.timeout);
    pending.resolve(value);
  }

  ask(command) {
    if (this.closed || this.pending) return Promise.resolve(null);
    return new Promise(resolve => {
      const timeout = setTimeout(() => {
        this.closed = true;
        this.child.stdin.end();
        this.complete(null);
      }, 4500);
      this.pending = { resolve, timeout };
      this.child.stdin.write(command + '\n');
    });
  }

  stop() {
    this.closed = true;
    this.child.stdin.end(); // EOF lets the worker restore the saved extended mode.
  }
}

function readConfig(dir, platform) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'display-switch.json'), 'utf8'));
    if (config.enabled !== true || typeof config.peerId !== 'string' || !config.peerId ||
        typeof config.worker !== 'string' || !path.isAbsolute(config.worker)) return null;
    if (platform === 'darwin' && (typeof config.ddc !== 'string' || !path.isAbsolute(config.ddc) ||
        typeof config.redmiUUID !== 'string' || !/^[\da-f-]{36}$/i.test(config.redmiUUID))) return null;
    return config;
  } catch { return null; }
}

function startDisplaySwitch({ platform, dir, peer, remoteOS }) {
  const config = readConfig(dir, platform);
  if (!config) return null;
  const mac = platform === 'darwin';
  const allowed = current => current?.deviceId === config.peerId &&
    current.os === remoteOS && current.transport !== 'ble' &&
    !!peer.outbound(current);
  const send = message => {
    if (!allowed(peer.current)) return;
    if (mac) peer.sendToClient(message);
    else peer.send(message);
  };
  let running = true, busy = false;
  let seen = performance.now();
  let observation = null, counted = null, desired = null, choice = null, count = 0;
  let worker = mac ? null : new WindowsDisplayWorker(config.worker);
  const off = [];
  function listen(type, fn) {
    const handler = (message, ctx) => {
      if (!running || !message || !allowed(peer.current)) return;
      if (mac && ctx !== peer.current) return;
      fn(message);
    };
    const event = mac ? 't:' + type : type;
    const unsubscribe = peer.on(event, handler);
    off.push(() => mac ? peer.off(event, handler) : unsubscribe());
  }

  if (mac) {
    listen(CONNECTED, () => { seen = performance.now(); });
    listen(LAYOUT, msg => {
      if (!MODES.has(msg.mode)) return;
      seen = performance.now();
      desired = msg.mode;
    });
  } else {
    listen(OBSERVATION, msg => {
      if (!['present', 'absent'].includes(msg.letv) ||
          !['mac', 'inactive', 'unknown'].includes(msg.redmi) || !MODES.has(msg.mode)) return;
      seen = performance.now();
      observation = msg;
    });
  }

  async function macSample() {
    const sample = await run(config.worker, ['sample']);
    const [letv, mode] = sample.split(' ');
    let redmi = 'unknown';
    try {
      if (await run(config.ddc, ['display', config.redmiUUID, 'get', 'input']) === '16') redmi = 'mac';
    } catch (error) {
      if (/no valid reply/i.test(error.stdout + error.stderr)) redmi = 'inactive';
    }
    if (!running) return;
    if (performance.now() - seen > 18000) desired = 'extend';
    else if (!allowed(peer.current)) desired = null;
    if (desired && mode !== desired) await run(config.worker, [desired]);
    send({ t: OBSERVATION, letv, redmi, mode });
  }

  async function windowsSample() {
    if (!worker || worker.closed) worker = new WindowsDisplayWorker(config.worker);
    const local = await worker.ask('sample') === 'windows';
    if (!running) return;
    send({ t: CONNECTED });
    if (!observation || !allowed(peer.current) || performance.now() - seen > 12000) {
      observation = null;
      counted = null;
      choice = null;
      count = 0;
      if (local && performance.now() - seen > 12000) await worker.ask('extend');
      return;
    }
    const next = sceneFor(observation, local);
    if (next !== choice) { choice = next; count = 0; }
    if (observation !== counted) {
      counted = observation;
      count = next ? Math.min(count + 1, 3) : 0;
    }
    if (!next || count < (next === 'mac' ? 2 : 3)) return;
    const macMode = next === 'mac' ? 'extend' : 'mirror';
    send({ t: LAYOUT, mode: macMode });
    await worker.ask(next === 'windows' ? 'extend' : 'mirror');
  }

  async function tick() {
    if (!running || busy) return;
    busy = true;
    try { await (mac ? macSample() : windowsSample()); }
    catch (error) { console.warn('[display-switch]', error.code || error.message); }
    finally { busy = false; }
  }
  const timer = setInterval(tick, 2500);
  timer.unref();
  void tick();
  return {
    stop() {
      running = false;
      clearInterval(timer);
      for (const remove of off) remove();
      if (worker) worker.stop();
      if (mac) void run(config.worker, ['extend']).catch(() => {});
    }
  };
}

module.exports = { startDisplaySwitch, sceneFor };

