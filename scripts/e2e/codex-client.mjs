import { spawn } from 'node:child_process';

export function startCodex({ codexHome, onRequest = () => ({}) }) {
  const child = spawn('codex app-server', { env: { ...process.env, CODEX_HOME: codexHome }, shell: true, windowsHide: true });
  const pending = new Map();
  const listeners = new Set();
  let buffer = '';
  let next = 1;
  let errors = '';
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);

  child.stderr.on('data', (chunk) => (errors += chunk));
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      if (message.id !== undefined && !message.method) {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      } else if (message.id !== undefined) {
        Promise.resolve(onRequest(message)).then((result) => send({ id: message.id, result }));
      } else {
        for (const listener of listeners) listener(message);
      }
    }
  });

  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, (message) => (message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result)));
      send({ id, method, params });
    });

  return {
    async ready() {
      const result = await request('initialize', { clientInfo: { name: 'islet-e2e', title: null, version: '0.1.0' }, capabilities: null });
      send({ method: 'initialized' });
      return result;
    },
    request,
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    waitFor(accept, timeout = 180000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          listeners.delete(check);
          reject(new Error('timed out waiting for codex'));
        }, timeout);
        const check = (message) => {
          if (!accept(message)) return;
          clearTimeout(timer);
          listeners.delete(check);
          resolve(message);
        };
        listeners.add(check);
      });
    },
    get errors() {
      return errors;
    },
    stop() {
      child.stdin.end();
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
    },
  };
}
