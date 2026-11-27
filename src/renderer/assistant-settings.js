const TEXT = {
  claude: { idle: 'Approve Claude Code requests from the island', connected: 'Connected. Requests show up here.' },
  codex: { idle: 'Approve Codex requests from the island', connected: 'Connected. In Codex, type /hooks once and trust Islet.' },
};

export function createAssistantSettings({ api, onResize, onStatus }) {
  const rows = Object.keys(TEXT).map((name) => ({
    name,
    status: document.getElementById(`${name}-status`),
    toggle: document.getElementById(`${name}-toggle`),
    installed: false,
  }));

  function render(view) {
    for (const row of rows) {
      const info = view?.[row.name] ?? {};
      row.installed = Boolean(info.installed);
      row.toggle.disabled = !info.available;
      row.toggle.textContent = row.installed ? 'Disconnect' : 'Connect';
      row.status.classList.toggle('error', Boolean(info.error));
      if (info.error) row.status.textContent = info.error;
      else if (!info.available) row.status.textContent = 'Helper missing — reinstall Islet';
      else row.status.textContent = row.installed ? TEXT[row.name].connected : TEXT[row.name].idle;
    }
    onStatus(view);
    onResize();
  }

  for (const row of rows) {
    row.toggle.addEventListener('click', async () => {
      row.toggle.disabled = true;
      try {
        render(row.installed ? await api.uninstallAssistant(row.name) : await api.installAssistant(row.name));
      } catch (error) {
        row.status.classList.add('error');
        row.status.textContent = String(error.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        row.toggle.disabled = false;
      }
    });
  }

  return {
    refresh: async () => render(await api.getAssistantStatus()),
  };
}
