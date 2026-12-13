<p align="center">
  <img src="src/renderer/assets/logo.png" alt="" width="88" />
</p>

<h1 align="center">Tether</h1>

<p align="center">
  Run Claude Code, Codex CLI, and OpenCode side by side on Windows.<br/>
  Keep local projects, SSH hosts, and Coder workspaces in one window.
</p>

<p align="center">
  <a href="https://github.com/maxthomas95/tether/releases/latest"><strong>Download for Windows</strong></a> ·
  <a href="https://github.com/maxthomas95/tether/releases">Beta builds</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="https://tethercli.app">Website</a>
</p>

<p align="center">
  <a href="screenshot.png?raw=true"><img src="screenshot.png" alt="Tether sample workspace with Claude Code reviewing local changes beside Codex running tests over SSH. The sidebar shows a parked OpenCode session and a Coder session waiting for permission." width="900" /></a>
</p>

Review a change in Claude Code on your laptop while Codex CLI runs tests on a remote machine. Press **Ctrl+Shift+A** to jump to the next session waiting for you. Tether sends each CLI’s output straight to xterm.js, so its prompts, colors, and interactive menus work as usual.

## Download

Download the [Windows release](https://github.com/maxthomas95/tether/releases/latest). Run the [**Setup** installer](src/docs/getting-started.md#installing-on-windows) to choose a folder for your Windows account, or extract the **portable ZIP** and open `Tether.exe`. Windows builds are currently unsigned.

Install and sign in to your CLI on the machine where it will run. Tether also supports **GitHub Copilot CLI** and [custom commands](src/docs/sessions.md#multi-cli-support). Tether includes its desktop runtime. [Optional local hooks](src/docs/settings.md#cli-hooks) require Node.js on your PATH.

## Quick start

1. Press **Ctrl+N** and choose **Existing directory**.
2. Pick **Local**, select a project folder and your CLI, then click **Create session**.
3. Open another project the same way. Choose a split under **Layout** and drag the first session from the sidebar into the empty pane.

For remote work, [connect an SSH host or Coder workspace](src/docs/environments.md) and select it when creating the session.

## Working across projects

| When you want to… | Try this |
|---|---|
| Find a terminal | Press **Ctrl+P** and type part of the project, host, or CLI name. |
| See who needs input | Click **N waiting** or press **Ctrl+Shift+A**. [Permission prompts come first.](src/docs/sessions.md#attention-queue) |
| Keep output handy without reminders | Right-click a session and choose [**Park session**](src/docs/sessions.md#parking-a-session). It stays live in its project. Find it with **Ctrl+P** and `is:parked`. |
| Return to yesterday’s work | [Restore your workspace](src/docs/sessions.md#workspace-persistence) or [resume a saved conversation](src/docs/sessions.md#resume-conversation). Restarting launches a new process. History depends on the CLI. |
| Check costs and limits | Open [Usage & Quota](src/docs/usage-quota.md) for estimates, CLI-reported costs, and supported subscription limits. |

See [keyboard shortcuts](src/docs/keyboard-shortcuts.md) for navigation and [workspace recipes](src/docs/sessions.md#workspace-recipes) to save a layout for reuse.

This README follows `main`. Parking was added after 0.8.0-beta.1. See the [changelog](CHANGELOG.md) for release details or open **Help → Documentation** for the guide that matches your installed version.

## Network endpoints

Update checks, pricing refreshes, and subscription quota polling are on by default. Each CLI also makes its own network requests. See [network destinations and privacy controls](docs/NETWORK.md) for firewall rules and opt-ins, or [Vault](src/docs/vault.md) for secret management.

## Contributing

To run from a checkout with Node.js 24, use the same npm version as CI.

```bash
npx npm@10.9.4 ci
npm run start
```

See the [contributing guide](CONTRIBUTING.md) for setup and checks, the [architecture](docs/ARCHITECTURE.md) for how Tether works, and the [roadmap](ROADMAP.md) for planned work. Please follow the [code of conduct](CODE_OF_CONDUCT.md) and [report vulnerabilities privately](SECURITY.md).

## License

[MIT](LICENSE)
