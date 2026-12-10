'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { startDisplaySwitch } = require('../shared/display-switch');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'display-switch-test-'));
  const macDir = path.join(root, 'mac');
  const winDir = path.join(root, 'win');
  fs.mkdirSync(macDir);
  fs.mkdirSync(winDir);
  function executable(name, body) {
    const file = path.join(root, name);
    fs.writeFileSync(file, '#!/bin/sh\ncd "$(dirname "$0")"\n' + body, { mode: 0o700 });
    return file;
  }
  const mac = new EventEmitter();
  const win = new EventEmitter();
  mac.current = { deviceId: 'win-id', os: 'win', transport: 'ip' };
  win.current = { deviceId: 'mac-id', os: 'mac', transport: 'ip' };
  mac.outbound = win.outbound = () => true;
  mac.sendToClient = msg => win.emit(msg.t, msg);
  win.send = msg => mac.emit('t:' + msg.t, msg, mac.current);
  const windowsPeer = {
    get current() { return win.current; },
    send: win.send,
    outbound: win.outbound,
    on(type, fn) { win.on(type, fn); return () => win.off(type, fn); }
  };
  const macWorker = executable('mac-worker', 'if [ "$1" = sample ]; then printf "%s %s\\n" "$(cat hub)" "$(cat mac-mode)"; else echo "$1" > mac-mode; fi\n');
  const ddc = executable('ddc', 'if [ "$(cat redmi)" = mac ]; then echo 16; else echo "no valid reply" >&2; exit 1; fi\n');
  const winWorker = executable('win-worker', 'while read -r command; do if [ "$command" = sample ]; then echo windows; else echo "$command" > win-mode; echo ok; fi; done\n');
  const set = (file, value) => fs.writeFileSync(path.join(root, file), value);
  const get = file => fs.readFileSync(path.join(root, file), 'utf8').trim();
  set('hub', 'present');
  set('mac-mode', 'extend');
  set('win-mode', 'extend');
  set('redmi', 'windows');
  fs.writeFileSync(path.join(macDir, 'display-switch.json'), JSON.stringify({
    enabled: true, peerId: 'win-id', worker: macWorker, ddc, redmiUUID: '00000000-0000-0000-0000-000000000000'
  }));
  fs.writeFileSync(path.join(winDir, 'display-switch.json'), JSON.stringify({
    enabled: true, peerId: 'mac-id', worker: winWorker
  }));
  const m = startDisplaySwitch({ platform: 'darwin', dir: macDir, peer: mac, remoteOS: 'win' });
  const w = startDisplaySwitch({ platform: 'win32', dir: winDir, peer: windowsPeer, remoteOS: 'mac' });
  async function expect(macMode, winMode) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (get('mac-mode') === macMode && get('win-mode') === winMode) return;
      await wait(250);
    }
    assert.deepEqual([get('mac-mode'), get('win-mode')], [macMode, winMode]);
  }
  try {
    await expect('mirror', 'mirror');
    set('redmi', 'mac');
    await expect('extend', 'mirror');
    set('hub', 'absent');
    set('redmi', 'windows');
    await expect('mirror', 'extend');
    console.log('Paired dual-system display simulation passed.');
  } finally {
    w.stop();
    m.stop();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
