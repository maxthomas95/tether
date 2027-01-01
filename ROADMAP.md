# Roadmap — Tether

The next milestone is a polished **1.0 for Windows**. Stable releases graduate a beta that has worked well in ordinary use; they do not need to wait for every 1.0 goal. Feature work, fixes, and dependency updates share `main`, with beta save points and protected release PRs. See [Releasing](RELEASE.md).

## 0.7.0 stable milestone

This milestone brings the 0.6.x beta train to stable. The [changelog](CHANGELOG.md) records its release scope; the [user guide](src/docs/getting-started.md) describes current behavior.

- **Workspaces:** single/split/Canvas layouts, keyboard navigation, broadcast input in splits, terminal search, session search, attention queue, recent projects, encrypted launch restore, and named workspace recipes.
- **Remote work:** SSH/Coder conversation recovery, Claude/Codex usage collection, SSH status-hook opt-in, secure echo-off launch configuration, and remote Claude child-agent viewers.
- **CLI integration:** shared per-tool settings, guided launch controls, native version/update terminals, Codex account/quota inspection, optional trusted local lifecycle hooks, and local `codex exec` child rows.
- **Interface:** eleven themes, bundled fonts and previews, independent UI density, stable attention controls, and optional GIF panel and Pip.
- **Reliability and security:** encrypted credential migration and launch snapshots, sandboxed preloads, authenticated hook bridges, hardened clipboard/link handling, packaged Windows ConPTY shutdown, and enforced CI/package/security checks.
- **Documentation:** reconcile README, architecture, transport guidance, release/contributor docs, shipped help, and the public site's copy with the implemented release.

## Before Windows 1.0

`0.8.0-beta.1` opens a pre-1.0 soak of about a month. During the soak, `main` takes fixes and dependency updates only; new features wait for 1.x. 1.0 graduates the soaked beta. The one exception is the **Next** update channel, which lets features in progress be tried without adding them to `main`. See [Releasing](RELEASE.md#next).

### Validate daily workflows

- Continue exercising fresh setup, upgrades from the previous stable, workspace restore, recipes, session duplication, Stop/restart, and clean shutdown in packaged builds.
- Validate ordinary typing, multiline input, clipboard, search, resize, focus, and mixed-CLI broadcast across the supported terminal modes. Do not treat a focused shortcut test as complete input coverage.
- Exercise live SSH/Coder recovery with present/missing history, concurrent conversations, sudo, unavailable remote Node, and connection loss. Automated fixtures do not establish every live-host behavior.

### Keep status and usage trustworthy

- Investigate new status/attention regressions using live traces across CLI, transport, and hook settings. Cadence-only status remains an estimate, especially for quiet model calls or child agents.
- Keep event-day accounting, request/compaction deduplication, per-model/environment attribution, and unknown daily timing explicit in usage UI and exports.
- **Copilot cost tracking remains blocked:** there is no supported cost reader. Inspect an installed CLI's persisted usage format before proposing ingestion; resume and transcript browsing already work.
- OpenCode usage covers the supported native local SQLite schema and legacy Crush snapshots, not every OpenCode storage format. Remote OpenCode usage, quota, and broader format coverage remain unimplemented.

### Release and desktop quality

- Keep [runtime audits strict](docs/DEPENDENCY_SECURITY.md) and the full audit clean.
- Preserve packaged ASAR/resource verification, native PTY startup/stop smoke, credential migration failure recovery, and the required exact-head CI/CodeQL checks. Review Sonar's actual gate, not just scan-job completion.
- Windows 1.0 ships unsigned, like current releases. Each release publishes SHA-256 checksums and a GitHub build-provenance attestation instead. See the [1.0 release checklist](docs/1.0_RELEASE_CHECKLIST.md).
- Continue keyboard, focus, screen-reader, responsive-layout, light/dark-theme, and reduced-motion review. Keep shipped help and GitHub documentation aligned with visible controls.

## Deferred until after 1.0

- **macOS and Linux desktop builds:** package, sign/notarize where appropriate, and validate install/update and native terminal behavior. Existing path/platform hygiene does not imply these builds are supported today.
- **Coder remote status-hook installation:** currently deferred; Coder terminal status and child activity fall back to cadence/transcript estimates.
- **Persistence changes:** consider a usage/transcript index through built-in `node:sqlite` only if history scale or query performance warrants it. App configuration remains atomic JSON.
- **Pinned sessions:** a possible follow-up for keeping selected sessions at the top of their group.
- **Sessions that outlive the window:** host PTYs in a separate long-lived process, so a renderer crash or reload no longer ends every session. Today the main process owns the PTYs, and **Repair display** (restarting only the GPU process) is the only way to recover a frozen window without losing them.

Historical plans live under [docs/archive](docs/archive/). They are frozen specifications, not a current feature contract. Completed release history belongs in [CHANGELOG.md](CHANGELOG.md).
