# Islet

A small island at the top centre of your Windows screen. It translates what you type as you type, shows you what Claude Code and Codex need from you, and keeps quick notes.

## What it does

**Live translation**
- Type in one language (Hinglish, Hindi, Urdu, …) and see it in another (English by default) in a bubble under the text box or on the island.
- Press **Replace**, or turn on Ctrl+Enter, to swap your text for the translation.
- When you already write in the target language, Islet offers a better-worded version instead.
- Works in browsers, chat apps, VS Code and Windows Terminal. You choose the apps in Settings.
- Phrases you translate can be saved to a Markdown file for practice.

**Claude Code and Codex companion**
- Permission requests show on the island with what the assistant wants to do, why it needs asking, and a preview of file edits.
- Allow, deny, "always allow" with the assistant's own rules, allow reads for 15 minutes, or answer several requests at once.
- Claude's multiple-choice questions can be answered from the island while you are in another app.
- A sessions view shows each chat. When you're away, you can reply to a finished turn from the island.

**Notes**
- Ctrl+Alt+N opens notes from anywhere. Notes are stored only on your PC.

## Install

1. Download `Islet-Setup-<version>.exe` from [Releases](../../releases).
2. Run it. The installer isn't code-signed yet, so Windows SmartScreen may warn you. Choose **More info → Run anyway**.

Requires Windows 10 or 11 (x64).

### Translation needs your own Groq API key

Islet doesn't ship with an API key. To use translation:
1. Create a free key at [console.groq.com](https://console.groq.com/keys).
2. Paste it in **Settings → Groq API key → Change**.

The key is encrypted with Windows (DPAPI through Electron `safeStorage`) and stored only in your user profile. Notes and the assistant features work without a key.

### Connect Claude Code or Codex

In **Settings**, press **Connect** next to **Claude Code approvals** or **Codex approvals**.
- **Claude Code:** Islet adds its hooks to `~/.claude/settings.json` and keeps a backup of the original file.
- **Codex:** Islet adds its hooks to `~/.codex/hooks.json`. Run `/hooks` in Codex once to trust them.

**Disconnect** removes only Islet's hooks. To answer finished turns from the island, turn on **Reply from the island**.

## Privacy and security

- Everything runs locally. Only text you type in the apps you chose is sent to Groq, and only while translation is on.
- Hooks talk to Islet over a per-user named pipe. Every request and reply is HMAC-signed with a per-machine secret. Unsigned or forged messages are dropped.
- If Islet is closed or doesn't answer in time, the hook steps aside and the assistant asks you as usual.

## Build from source

You need Node.js 20+ and Windows with .NET Framework 4.x. The C# helper is compiled with the `csc.exe` that ships with Windows.

```powershell
npm ci
npm run build:helper
npm start
```

`npm run dist` builds the NSIS installer into `dist/`.

## Tests

End-to-end tests drive the real app with Playwright:

```powershell
npm run test:shell
npm run test:approvals
npm run test:questions
```

All test scripts are listed in `package.json`.
- They use their own data folder and hook channel, so they don't touch a running Islet.
- Some tests need Claude Code or Codex installed.
- The translation tests need a Groq key saved in Settings.
- Tests that type with real keys stop if a remote-desktop window is in front.

## License

[GNU AGPL v3.0](LICENSE)
