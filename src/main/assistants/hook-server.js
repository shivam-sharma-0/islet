const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const MAX_MESSAGE_BYTES = 1024 * 1024;
const FIRST_LINE_TIMEOUT_MS = 5000;
const MAX_CONNECTIONS = 64;
const NONCE = /^[0-9a-f]{32}$/;
const WAITING_EVENTS = { PermissionRequest: 'approval', Stop: 'stop', PreToolUse: 'question' };

function same(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

const sign = (token, text) => crypto.createHmac('sha256', token).update(text, 'utf8').digest('hex');

class HookServer extends EventEmitter {
  constructor({ directory, channel }) {
    super();
    const suffix = channel && /^[a-z0-9-]{1,32}$/.test(channel) ? `-${channel}` : '';
    this.tokenFile = path.join(directory, `hook-token${suffix}`);
    this.pipePath = `\\\\.\\pipe\\islet-hooks-${os.userInfo().username}${suffix}`;
  }

  start() {
    this.token = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true });
    fs.writeFileSync(this.tokenFile, this.token, { mode: 0o600 });
    this.server = net.createServer((socket) => this.accept(socket));
    this.server.maxConnections = MAX_CONNECTIONS;
    this.server.on('error', (error) => this.emit('failed', error));
    this.server.listen(this.pipePath);
  }

  accept(socket) {
    let buffer = '';
    let handled = false;
    socket.setEncoding('utf8');
    socket.setTimeout(FIRST_LINE_TIMEOUT_MS, () => !handled && socket.destroy());
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      if (handled) return;
      buffer += chunk;
      if (buffer.length > MAX_MESSAGE_BYTES) return socket.destroy();
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      handled = true;
      socket.setTimeout(0);
      this.handle(buffer.slice(0, end), socket);
    });
  }

  verify(message) {
    if (!message || typeof message !== 'object') return null;
    const { nonce, source, body, mac } = message;
    if (typeof nonce !== 'string' || !NONCE.test(nonce) || typeof source !== 'string' || typeof body !== 'string' || typeof mac !== 'string') return null;
    if (!same(mac, sign(this.token, `request\n${nonce}\n${source}\n${body}`))) return null;
    try {
      const payload = JSON.parse(body);
      return payload && typeof payload === 'object' && !Array.isArray(payload) ? { nonce, source, payload } : null;
    } catch {
      return null;
    }
  }

  handle(line, socket) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return socket.destroy();
    }
    const verified = this.verify(message);
    if (!verified) return socket.destroy();

    const source = verified.source === 'codex' ? 'codex' : 'claude';
    const { payload, nonce } = verified;
    const token = this.token;
    const kind = WAITING_EVENTS[payload.hook_event_name];
    if (!kind) {
      socket.end();
      this.emit('event', { source, payload });
      return;
    }

    let answered = false;
    this.emit(kind, {
      source,
      payload,
      respond(reply) {
        if (answered || socket.destroyed) return;
        answered = true;
        const body = JSON.stringify(reply);
        socket.end(`${JSON.stringify({ body, mac: sign(token, `reply\n${nonce}\n${body}`) })}\n`);
      },
      onClose(listener) {
        socket.on('close', () => !answered && listener());
      },
    });
  }

  stop() {
    this.server?.close();
    try {
      fs.rmSync(this.tokenFile, { force: true });
    } catch {}
  }
}

module.exports = { HookServer };
