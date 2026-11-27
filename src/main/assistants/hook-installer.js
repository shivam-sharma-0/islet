const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OUR_COMMAND = /(^|[\\/])IsletHook\.exe(\s+\w+)?$/i;

const ASSISTANTS = {
  claude: {
    label: 'Claude Code',
    file: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'),
    events: {
      PermissionRequest: { timeout: 130 },
      PreToolUse: { timeout: 3700, matcher: 'AskUserQuestion' },
      PostToolUse: { timeout: 10, async: true },
      Notification: { timeout: 10 },
      Stop: { timeout: 3700 },
      UserPromptSubmit: { timeout: 10 },
      SessionStart: { timeout: 10 },
      SessionEnd: { timeout: 5 },
    },
    unsafePath: /["$`%!]/,
    command: (exe) => `"${exe}"`,
  },
  codex: {
    label: 'Codex',
    file: () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json'),
    events: {
      PermissionRequest: { timeout: 130, statusMessage: 'Waiting for your answer in Islet' },
      PostToolUse: { timeout: 10, async: true },
      Stop: { timeout: 3700 },
      UserPromptSubmit: { timeout: 10 },
      SessionStart: { timeout: 10 },
      SessionEnd: { timeout: 3 },
    },
    unsafePath: /[\r\n]/,
    command: (exe) => `& '${exe.replace(/'/g, "''")}' codex`,
  },
};

class HookInstaller {
  constructor({ assistant, executable, file }) {
    const spec = ASSISTANTS[assistant];
    if (!spec) throw new Error(`Unknown assistant ${assistant}`);
    this.spec = spec;
    this.executable = executable;
    this.command = spec.command(executable.replace(/\\/g, '/'));
    this.file = file || spec.file();
  }

  isOurs(handler) {
    return Boolean(handler) && typeof handler.command === 'string' && OUR_COMMAND.test(handler.command.replace(/^&\s*/, '').replace(/["']/g, '').trim());
  }

  isCurrent(handler, event) {
    const { matcher, ...options } = this.spec.events[event];
    const wanted = { command: this.command, ...options };
    const keys = new Set([...Object.keys(wanted), 'statusMessage', 'async']);
    return this.isOurs(handler) && [...keys].every((key) => handler[key] === wanted[key]);
  }

  target() {
    return fs.existsSync(this.file) ? fs.realpathSync(this.file) : this.file;
  }

  read() {
    if (!fs.existsSync(this.file)) return {};
    const text = fs.readFileSync(this.file, 'utf8');
    if (!text.trim()) return {};
    try {
      const settings = JSON.parse(text);
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error();
      return settings;
    } catch {
      throw new Error(`${this.file} isn't valid JSON, so Islet won't change it.`);
    }
  }

  write(settings) {
    const target = this.target();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.islet-tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`);
    fs.renameSync(temporary, target);
  }

  backup() {
    const copy = `${this.file}.islet-backup`;
    if (fs.existsSync(this.file) && !fs.existsSync(copy)) fs.copyFileSync(this.target(), copy);
  }

  status() {
    const available = fs.existsSync(this.executable);
    try {
      const hooks = this.read().hooks ?? {};
      const handlers = (event) => (Array.isArray(hooks[event]) ? hooks[event] : []).flatMap((group) => group?.hooks ?? []);
      const installed = Object.keys(hooks).some((event) => handlers(event).some((handler) => this.isOurs(handler)));
      const current = Object.keys(this.spec.events).every((event) => handlers(event).filter((handler) => this.isOurs(handler)).length === 1 && handlers(event).some((handler) => this.isCurrent(handler, event)));
      return { available, installed, current, file: this.file };
    } catch (error) {
      return { available, installed: false, current: false, file: this.file, error: error.message };
    }
  }

  withoutOurs(groups) {
    return (Array.isArray(groups) ? groups : [])
      .map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((handler) => !this.isOurs(handler)) }))
      .filter((group) => group.hooks.length > 0);
  }

  install() {
    if (!fs.existsSync(this.executable)) throw new Error('IsletHook.exe is missing.');
    if (this.spec.unsafePath.test(this.executable)) throw new Error(`Islet is installed in a folder ${this.spec.label} can't call safely. Reinstall it into a plain folder.`);
    const settings = this.read();
    this.backup();
    const hooks = { ...(settings.hooks ?? {}) };
    for (const [event, { matcher, ...options }] of Object.entries(this.spec.events)) {
      hooks[event] = [...this.withoutOurs(hooks[event]), { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: this.command, ...options }] }];
    }
    this.write({ ...settings, hooks });
    return this.status();
  }

  uninstall() {
    const settings = this.read();
    if (!settings.hooks) return this.status();
    this.backup();
    const hooks = {};
    for (const [event, groups] of Object.entries(settings.hooks)) {
      const kept = this.withoutOurs(groups);
      if (kept.length > 0) hooks[event] = kept;
    }
    const next = { ...settings, hooks };
    if (Object.keys(hooks).length === 0) delete next.hooks;
    this.write(next);
    return this.status();
  }

  refresh() {
    const { installed, current } = this.status();
    return installed && !current ? this.install() : this.status();
  }
}

module.exports = { HookInstaller, ASSISTANTS };
