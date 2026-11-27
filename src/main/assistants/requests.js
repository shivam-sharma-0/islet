const path = require('node:path');

const MAX_SHOWN = 20000;

const ACTIONS = {
  Bash: 'Run a command',
  PowerShell: 'Run a command',
  Read: 'Read a file',
  Write: 'Write a file',
  Edit: 'Edit a file',
  MultiEdit: 'Edit a file',
  NotebookEdit: 'Edit a notebook',
  NotebookRead: 'Read a notebook',
  Glob: 'Look for files',
  Grep: 'Search inside files',
  LS: 'List a folder',
  WebFetch: 'Open a web page',
  WebSearch: 'Search the web',
  Task: 'Start a helper agent',
  apply_patch: 'Change files',
};

const READ_ONLY = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELLS = new Set(['Bash', 'PowerShell']);

const text = (value) => (typeof value === 'string' ? value : '');
const forward = (value) => value.replace(/\\/g, '/');

function actionFor(tool) {
  if (ACTIONS[tool]) return ACTIONS[tool];
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (mcp) return `Use ${mcp[2]} from ${mcp[1]}`;
  return `Use ${tool || 'a tool'}`;
}

function summaryOf(input) {
  if (typeof input !== 'object' || input === null) return '';
  for (const field of ['command', 'file_path', 'notebook_path', 'url', 'path', 'pattern', 'query']) {
    if (typeof input[field] === 'string') return input[field];
  }
  return JSON.stringify(input, null, 2);
}

function inside(folder, file) {
  if (!folder || !file) return true;
  const base = forward(folder).toLowerCase().replace(/\/+$/, '');
  const target = forward(file).toLowerCase();
  return !path.isAbsolute(file) || target === base || target.startsWith(`${base}/`);
}

function reasonFor(tool, input, cwd) {
  if (text(input.description)) return input.description;
  const file = text(input.file_path) || text(input.notebook_path) || text(input.path);
  if (file && !inside(cwd, file)) return `It's outside the ${path.basename(cwd) || 'project'} folder`;
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'apply_patch'].includes(tool)) return 'It changes files in your project';
  if (tool === 'WebFetch' && text(input.url)) {
    try {
      return `It goes to ${new URL(input.url).host}`;
    } catch {
      return '';
    }
  }
  return '';
}

const marked = (prefix, value) => value.split('\n').map((line) => `${prefix} ${line}`).join('\n');

function previewFor(tool, input) {
  if (tool === 'Write') return text(input.content);
  if (tool === 'Edit') return `${marked('-', text(input.old_string))}\n${marked('+', text(input.new_string))}`;
  if (tool === 'MultiEdit' && Array.isArray(input.edits)) {
    return input.edits.map((edit) => `${marked('-', text(edit?.old_string))}\n${marked('+', text(edit?.new_string))}`).join('\n\n');
  }
  return '';
}

function placeFrom(rule) {
  const drive = /^\/\/([a-z])\/(.*)$/i.exec(rule);
  const place = drive ? `${drive[1].toUpperCase()}:/${drive[2]}` : rule;
  return place.replace(/\/\*\*$/, '').replace(/\/\*$/, '') || place;
}

function ruleLabel({ toolName, ruleContent }) {
  const content = text(ruleContent);
  if (!content) return `Always allow ${actionFor(toolName).toLowerCase()} this session`;
  if (['Bash', 'PowerShell'].includes(toolName)) {
    return content.endsWith(':*') ? `Always allow "${content.slice(0, -2)}" commands this session` : 'Always allow this command this session';
  }
  if (toolName === 'Read') return `Always allow reading ${placeFrom(content)} this session`;
  if (['Edit', 'Write', 'MultiEdit'].includes(toolName)) return `Always allow editing ${placeFrom(content)} this session`;
  if (toolName === 'WebFetch') return `Always allow ${content.replace(/^domain:/, '')} this session`;
  return `Always allow ${toolName} (${content}) this session`;
}

function claudeOptions(suggestions) {
  if (!Array.isArray(suggestions)) return [];
  const options = [];
  for (const suggestion of suggestions) {
    if (!suggestion || typeof suggestion !== 'object') continue;
    if (suggestion.type === 'addRules' && suggestion.behavior === 'allow' && Array.isArray(suggestion.rules) && suggestion.rules.length) {
      options.push({ label: suggestion.rules.map(ruleLabel).join(', '), update: suggestion });
    } else if (suggestion.type === 'setMode' && suggestion.mode === 'acceptEdits') {
      options.push({ label: 'Allow all file edits this session', update: suggestion });
    } else if (suggestion.type === 'addDirectories' && Array.isArray(suggestion.directories) && suggestion.directories.length) {
      options.push({ label: `Allow working in ${suggestion.directories.map((item) => path.basename(String(item))).join(', ')} this session`, update: suggestion });
    }
  }
  return options.slice(0, 3);
}

function fileOf(input) {
  return forward(text(input.file_path) || text(input.notebook_path) || text(input.path)).toLowerCase();
}

function ruleCovers({ toolName, ruleContent }, request) {
  if (toolName !== request.tool) return false;
  const content = text(ruleContent);
  if (!content) return true;
  if (SHELLS.has(toolName)) {
    const command = text(request.input.command);
    if (!content.endsWith(':*')) return command === content;
    const prefix = content.slice(0, -2);
    return command === prefix || command.startsWith(`${prefix} `);
  }
  if (toolName === 'WebFetch') {
    try {
      return content === `domain:${new URL(request.input.url).host}`;
    } catch {
      return false;
    }
  }
  const file = fileOf(request.input);
  const place = placeFrom(content).toLowerCase();
  return Boolean(file) && /^[a-z]:\//.test(place) && (file === place || file.startsWith(`${place}/`));
}

function covers(choice, request) {
  const update = choice?.update;
  if (!update) return false;
  if (update.type === 'setMode') return update.mode === 'acceptEdits' && EDIT_TOOLS.has(request.tool);
  if (update.type === 'addDirectories') {
    const file = fileOf(request.input);
    return Boolean(file) && update.directories.some((folder) => file.startsWith(`${forward(String(folder)).toLowerCase().replace(/\/+$/, '')}/`));
  }
  if (update.type === 'addRules') return update.rules.some((rule) => ruleCovers(rule, request));
  return false;
}

function describeRequest({ source, payload, project }) {
  const tool = String(payload.tool_name ?? 'Tool');
  const input = typeof payload.tool_input === 'object' && payload.tool_input !== null ? payload.tool_input : {};
  const summary = summaryOf(payload.tool_input);
  const preview = previewFor(tool, input);
  const reason = reasonFor(tool, input, text(payload.cwd));
  const options = source === 'claude' ? claudeOptions(payload.permission_suggestions) : tool === 'Bash' ? [{ label: 'Always allow this exact command this session', exact: true }] : [];
  return {
    tool,
    input,
    action: actionFor(tool),
    summary,
    reason,
    preview,
    readOnly: READ_ONLY.has(tool),
    options,
    project,
    tooLong: summary.length + preview.length > MAX_SHOWN || reason.length > 4000,
  };
}

module.exports = { describeRequest, covers, READ_ONLY };
