<p align="center">
  <img src="src/renderer/assets/logo.png" alt="" width="140" />
</p>

<h1 align="center">Tether</h1>

<p align="center">
  <strong>All your coding agents. One window. Still the real terminal.</strong>
</p>

<p align="center">
  Tether is a Windows desktop app for running Claude Code, Codex CLI, Grok Build, Antigravity CLI, and OpenCode side by side,<br/>
  on your PC, over SSH, and in Coder workspaces.
</p>

<p align="center">
  <a href="https://github.com/maxthomas95/tether/releases/latest"><img src="https://img.shields.io/github/v/release/maxthomas95/tether" alt="Latest stable release" /></a>
  <a href="https://github.com/maxthomas95/tether/actions/workflows/ci.yml"><img src="https://github.com/maxthomas95/tether/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <br/>
  <a href="https://sonarcloud.io/summary/overall?id=maxthomas95_tether"><img src="https://sonarcloud.io/api/project_badges/measure?project=maxthomas95_tether&metric=alert_status" alt="Sonar quality gate" /></a>
  <a href="https://sonarcloud.io/summary/overall?id=maxthomas95_tether"><img src="https://sonarcloud.io/api/project_badges/measure?project=maxthomas95_tether&metric=security_rating" alt="Sonar security rating" /></a>
  <a href="https://sonarcloud.io/summary/overall?id=maxthomas95_tether"><img src="https://sonarcloud.io/api/project_badges/measure?project=maxthomas95_tether&metric=sqale_rating" alt="Sonar maintainability rating" /></a>
  <a href="https://sonarcloud.io/summary/overall?id=maxthomas95_tether"><img src="https://sonarcloud.io/api/project_badges/measure?project=maxthomas95_tether&metric=coverage" alt="Sonar test coverage" /></a>
</p>

<p align="center">
  <a href="https://github.com/maxthomas95/tether/releases/latest"><strong>Download</strong></a> ·
  <a href="https://tethercli.app">Website</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <a href="screenshot.png?raw=true"><img src="screenshot.png" alt="Tether sample workspace split by a diagonal line. The dark side shows Claude Code, Codex and OpenCode sessions in a four-pane grid beside a sidebar with usage and limits. The light side shows the sessions as floating panels on a canvas, with one asking for permission." width="900" /></a>
</p>

## Why?

You have Claude in one tab, Codex in another, and something in tmux on a VM. One of them has been waiting on a permission prompt for 20 minutes, and you're not sure which.

Tether puts them all in one sidebar, grouped by project, and shows you who needs you.

<p align="center">
  <a href="docs/demo.gif?raw=true"><img src="docs/demo.gif" alt="A Coder session asks for permission while you work in another project. Ctrl+Shift+A jumps to it, Enter approves, and the build finishes. Pip, the sidebar pet, points out who is waiting." width="900" /></a>
</p>

> **Dumb pipe, smart shell.** Tether never rewrites or redraws what your CLI prints. Every session is a real terminal, so prompts, colors, and menus work the way they always have.

## What you get

- **See who needs you.** Status dots show who is running, waiting, idle, or crashed. `Ctrl+Shift+A` jumps to the next waiting agent, [permission prompts first](src/docs/sessions.md#attention-queue).
- **Work anywhere.** Mix [local, SSH, and Coder](src/docs/environments.md) sessions in the same window.
- **Arrange it your way.** Use split panes or a free-form [canvas](src/docs/sessions.md#canvas-workspace), and save a setup as a [workspace recipe](src/docs/sessions.md#workspace-recipes).
- **Pick up where you left off.** [Restore your workspace](src/docs/sessions.md#workspace-persistence) on launch, or [resume an old conversation](src/docs/sessions.md#resume-conversation).
- **Watch the subagents.** Claude's [child agents](src/docs/sessions.md#subagents) appear under their session, with a transcript you can open.
- **Know what it costs.** Track [usage](src/docs/usage-quota.md) for Claude, Codex, Antigravity, Grok Build, and local OpenCode sessions, plus Claude, Codex, Antigravity, and Grok subscription limits.
- **Keep secrets out of config.** Point environment variables at [HashiCorp Vault](src/docs/vault.md).
- **Make it yours.** Choose from 11 themes or add your own, and remap any [shortcut](src/docs/keyboard-shortcuts.md).
- **Meet Pip.** An optional [cable gremlin](src/docs/settings.md#pip-sidebar-pet) who lives in your sidebar and reacts to your agents.

GitHub Copilot CLI and [custom commands](src/docs/sessions.md#multi-cli-support) work too.

## Get started

1. **[Download Tether](https://github.com/maxthomas95/tether/releases/latest)** and run the Setup installer, or unzip the portable build.
2. Press `Ctrl+N`, then pick a project folder and a CLI.
3. Do it again for the next project. Set **Layout** to two or four panes and drag a session from the sidebar to see both.

You'll need your CLI installed and signed in on the machine where it runs. The [getting started guide](src/docs/getting-started.md) covers the rest.

> [!NOTE]
> Windows builds are currently unsigned. This README follows `main`, so the newest features may only be in the [beta builds](https://github.com/maxthomas95/tether/releases). macOS and Linux are planned for after 1.0.

## Privacy

Tether checks for updates, refreshes model pricing, and polls subscription limits by default. See [every network destination and how to control it](docs/NETWORK.md).

## Contributing

With Node.js 24:

```bash
npx npm@10.9.4 ci
npm run start
```

Start with the [contributing guide](CONTRIBUTING.md), then see the [architecture](docs/ARCHITECTURE.md) for how it all fits together. Please follow the [code of conduct](CODE_OF_CONDUCT.md) and [report vulnerabilities privately](SECURITY.md).

## License

[MIT](LICENSE)
