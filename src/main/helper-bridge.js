const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const readline = require('node:readline');

const RESTART_DELAY_MS = 1500;

class HelperBridge extends EventEmitter {
  constructor(executable) {
    super();
    this.executable = executable;
    this.apps = [];
    this.armed = false;
    this.stopped = false;
  }

  start() {
    if (!fs.existsSync(this.executable)) {
      this.emit('unavailable', this.executable);
      return;
    }
    this.child = spawn(this.executable, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.child.stdin.on('error', () => {});
    readline.createInterface({ input: this.child.stdout }).on('line', (line) => this.receive(line));
    this.child.on('exit', () => {
      this.child = null;
      if (!this.stopped) setTimeout(() => this.start(), RESTART_DELAY_MS);
    });
    this.send({ cmd: 'apps', apps: this.apps });
    this.send({ cmd: 'arm', on: this.armed });
  }

  receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message.type !== 'string' || message.type === 'error') return;
    this.emit(message.type, message);
  }

  send(command) {
    if (this.child?.stdin.writable) this.child.stdin.write(`${JSON.stringify(command)}\n`);
  }

  setApps(apps) {
    this.apps = apps;
    this.send({ cmd: 'apps', apps });
  }

  arm(on) {
    this.armed = on;
    this.send({ cmd: 'arm', on });
  }

  replace(text, { send, key, erase = 0 }) {
    this.send({ cmd: 'replace', text, send, key, erase });
  }

  stop() {
    this.stopped = true;
    this.child?.kill();
  }
}

module.exports = { HelperBridge };
