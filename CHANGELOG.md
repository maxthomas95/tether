# Changelog — Tether

## [0.8.3-beta.4] — 2027-01-01

This Windows beta is the candidate for 1.0. It fixes problems found since [0.8.2-beta.3](https://github.com/maxthomas95/tether/releases/tag/v0.8.2-beta.3) and updates dependencies. The one addition is a third update channel, **Next**.

### Installing and updating

- **Setup no longer breaks folder links in the Tether it launches.** If you left "Launch Tether" checked in 0.8.2, that Tether and its terminals could not follow junctions or symlinks (error 448), which broke pnpm, `npm link` and the Codex daemon until you restarted Tether (#396).
- **Taskbar pins move to the new location** when you upgrade from 0.8.1 or earlier. Running this Setup also repairs a pin that 0.8.2 left broken (#398).

### Sessions and terminals

- **Typing no longer stalls with several Coder sessions open.** Tether started a new `coder ssh` process for every usage check, which could freeze all terminals on some PCs. It now keeps one reader per workspace (#404).
- **Links open once in CLIs that handle the mouse themselves,** such as Codex. Ctrl+Shift+click still opens a link through Tether (#394).
- The child agent summary stays on one line in a narrow sidebar (#402).
- Session details, CLI tools, usage history and Settings have clearer grouping and more consistent controls (#395).

### Next update channel

**Settings → Update channel** has a third choice, **Next**, for experimental builds of work in progress. **Next will have bugs, and you use it at your own risk.** Stable and Beta never show Next builds. No Next build is published yet (#417).

The [security policy](https://github.com/maxthomas95/tether/blob/main/SECURITY.md) now says what each channel gets. Stable receives security fixes without new features.

### Dependencies

Electron is updated to 45.8.2. Diagnostics export uses a newer zip library, and the optional Inter font is updated. Other runtime and build dependencies are current, with no known vulnerabilities reported by `npm audit` (#400, #401, #410, #411, #412, #415, #416).

### Upgrading and testing

Quit Tether, then run `Tether-0.8.3-Setup.exe` as your normal Windows user. Quitting stops running terminals. Your settings and workspace stay in `%APPDATA%\Tether`. Update notifications link to the download; installation is manual.

Please check that a taskbar pin opens the updated app, that terminals can enter linked folders after you launch Tether from Setup, and that Ctrl+click in Codex opens one tab. Builds are unsigned, so compare your download with `SHA256SUMS`. The stable release remains [0.7.0](https://github.com/maxthomas95/tether/releases/tag/v0.7.0).

---

## [0.8.2-beta.3] — 2026-12-13

This Windows beta focuses on the new installer (#392). **You can now choose where Tether is installed**, including a folder on another local drive. Setup also lets you choose whether to create a desktop shortcut.

### Upgrading from an earlier version

1. **Finish your work and quit Tether**, including any portable copy. Quitting stops running terminals.
2. Run `Tether-0.8.2-Setup.exe` as your normal Windows user. Leave your existing installation in place.
3. Choose an empty folder or accept `%LOCALAPPDATA%\Programs\Tether`. Setup verifies the new app before removing matching files from the previous installation.

Your settings, saved workspace and connections stay in `%APPDATA%\Tether`. Setup leaves unrelated files alone. If cleanup is interrupted, close Tether and run the new installer again. Avoid running the old uninstaller. If a taskbar pin stops working, unpin it and pin Tether again from Start.

Future updates reuse your chosen folder. To move Tether again, uninstall it through Windows Settings and reinstall in a new empty folder. Uninstall keeps your profile.

### What to test

Please check that your saved workspace and connections are available, your shortcuts open the new copy, and notifications work. If you report an issue, include your previous Tether version and the step that failed. Leave private paths and credentials out of your report.

The portable ZIP shares the same Windows profile. Both downloads are unsigned. Compare your download's SHA-256 with `SHA256SUMS`. Updates are installed manually. The stable release remains [0.7.0](https://github.com/maxthomas95/tether/releases/tag/v0.7.0).

---

## [0.8.1-beta.2] — 2026-12-12

This Windows beta continues the final round of daily use before 1.0. It includes the changes since [0.8.0-beta.1](https://github.com/maxthomas95/tether/releases/tag/v0.8.0-beta.1).

### Sessions and sidebar

- **Park a session** to keep it in its project and pane without reminders. Right-click the session or use the **Session** menu. Parked sessions are labeled and left out of waiting and active counts, jump-to-waiting, desktop alerts, exit toasts, Pip reactions and outbound webhooks. Group Stop, Restart and Clear skip them, and parking removes a session from broadcast. Ctrl+P accepts `is:parked`. **Unpark session** brings the current status back (#387).
- **Local Codex sessions resume reliably.** Codex writes its session file only when the first prompt is sent, sometimes minutes after launch, and Tether stopped looking after 60 seconds. A pane prompted later opened a fresh session on Restart, Restart all or workspace restore. Tether now keeps looking until the file appears or the CLI exits, and polls more cheaply (#381).
- **Reorder environments** by dragging their headers in the sidebar, or with **Move up** and **Move down** in an environment's menu. New environments are added at the bottom. The New Session dialog lists environments in the same order (#385).

### Display and accessibility

- **Repair a frozen window without ending sessions.** If the Windows display compositor restarts and Tether's window stops updating, press **Ctrl+Shift+F5**, choose **View → Repair Display**, or right-click Tether's taskbar icon and choose **Repair display** (installed builds). Tether restarts only its graphics process, and terminals keep running (#382).
- CLI tool badges are readable on Catppuccin Latte, Tether Light and Gruvbox Light. The sidebar resize handle can be focused and resized with the Left and Right arrow keys (#386).

### Installing the beta

Choose the installer or portable ZIP. Windows builds are unsigned and Windows may show a warning. Compare the SHA-256 of your download with the matching entry in `SHA256SUMS`. Update notifications link to the download for manual installation. Stable users stay on 0.7.0.

For testing, pay particular attention to parking and unparking sessions (alerts, broadcast, group actions and workspace restore), restarting local Codex panes first prompted minutes after launch, and the taskbar **Repair display** task in the installed build.

---

## [0.8.0-beta.1] — 2026-12-12

This Windows beta starts the final round of daily use before 1.0. It includes the changes since [0.7.2-beta.2](https://github.com/maxthomas95/tether/releases/tag/v0.7.2-beta.2).

### Keyboard and sidebar

- **Stop Session moves to Ctrl+Shift+W.** Ctrl+W reaches the terminal again, where many CLIs use it to delete a word. Existing custom Stop bindings are preserved. Ctrl+1 through Ctrl+9 skip collapsed groups and environments (#370).
- **Rename a repo group** with F2 or its right-click menu. Names are saved per environment and checkout. Clear a name to reset it. You can also double-click a session label to rename that session (#379).
- Managed worktrees use the source project name by default and show a worktree marker. Hover the header for the checkout path. The sidebar has clearer separators and leaves more room for names at narrow widths (#379).

### Sessions and recovery

- **Broadcast follows the sessions you chose.** Replacing a pane drops the old target without adding its replacement. A count shows how many sessions receive input, and adding another environment requires confirmation (#373, #379).
- Stopped sessions stay stopped on relaunch. Tether remembers split positions, orientation and focus, and matches conversations more carefully after a reload. Failed workspace saves offer **Retry** (#379).
- Tether cancels stale waiting estimates when output resumes, including after interrupting Claude Code. **Session details** shows whether status comes from a hook or an estimate. Remote resume requests are marked as unverified (#379).
- Quitting waits briefly for local and Coder terminals to exit, addressing an intermittent shutdown crash. Settings save together, usage writes are batched, and startup removes unreferenced launch snapshots (#369, #371, #372).

### Usage and release checks

- Cost displays and exports identify approximate pricing when an exact model price is unavailable. CSV and JSON exports include `pricing_basis` (#375).
- This release uses the verified Windows CI build and includes checksums. Packaging tests, test type checks, coverage and dependency checks have been updated (#368, #374, #376, #377, #378, #379).

### Installing the beta

Choose the installer or portable ZIP. Windows builds are unsigned and Windows may show a warning. Compare the SHA-256 of your download with the matching entry in `SHA256SUMS`. Update notifications link to the download for manual installation. Stable users stay on 0.7.0.

For testing, pay particular attention to restoring split workspaces, waiting cues after interrupting a CLI, and replacing a broadcast target while switching between local, SSH and Coder sessions.

---

## [0.7.2-beta.2] — 2026-12-10

Beta release for testing the changes since `0.7.1-beta.1`, available on the Beta update channel. This build removes two unused integrations, Helm and J.O.B.S.

### Removed
- **Helm** - the opt-in `tether-helm` MCP dispatcher is gone, along with the **Allow Helm** setting, the per-session **Enable Helm** toggle, and the Helm badges. Saved workspaces and recipes that include Helm flags still load; the flags are ignored and dropped on the next save (#358).
- **J.O.B.S. Office** - the office integration, its sidebar pill, View menu entry and settings are gone. Saved J.O.B.S. settings, including the encrypted webhook token, are deleted from `data.json` on first launch. The main window no longer enables embedded web pages (`<webview>`). Generic outbound webhooks are unaffected (#360).
- **Experimental labels** - Usage Quota and **Track Codex lifecycle hooks** are no longer tagged experimental; neither was (#361).

### New Features
- **`codex exec` runs on SSH and Coder** - a Claude session on an SSH or Coder host now lists the `codex exec` runs it starts as child rows, as local sessions already did. No hooks or setup needed, and it works on sudo hosts (#353).
- **Pip settings section** - Pip's options move to **Settings → Pip**, with adjustable **Quips per hour** and **Shortest gap between quips** limits and a **Try a quip** button. The sidebar panel gets a gear button that opens the section (#340).
- **Tidier CLI tools tab** - per-tool launch defaults sit under real tabs, flags show as a labelled list and removable chips, and **Versions and updates** is a compact row (#341).

### Bug Fixes
- **One layout control** - the title bar's **Layout** control is the only place to choose single, split or Canvas layouts. The duplicate Settings controls are gone (#338).
- **Real project names in usage history** - Claude sessions found by the disk backfill now show their project folder instead of Claude's encoded folder name. Older summaries are relabelled on the next scan (#339).

### Security and Internal
- Build the Windows packages with Electron Forge 8 and move installer tooling off vulnerable `glob` and `cross-spawn` releases (#346, #351, #352).
- Upgrade to ESLint 10, jsdom 31 and current npm/action versions (#350, #354-#357, #362-#364, #366). Update CodeQL, Sonar and dependency-review actions (#344, #347).
- Reorder the in-app help to match the app, and refresh the README, architecture notes and the tethercli.app site (#342, #359).

---

## [0.7.1-beta.1] - 2026-11-12

Beta release for testing the changes since `0.7.0`, available on the Beta update channel. This is the first build on Electron 45.

### New Features
- **Native OpenCode usage** - local OpenCode sessions now count toward the same totals, daily/model/environment breakdowns, budgets, pane details and exports as Claude Code and Codex. Usage is read from OpenCode's own database (read-only), including cache/reasoning tokens and CLI-reported cost; legacy Crush databases are still supported (#282).
- **Local theme packs** - add full JSON themes under Tether's `themes` folder. Appearance lists them beside the built-in themes, with **Open themes folder** and **Reload themes** actions (#279).
- **Docked subagent transcripts** - clicking a subagent row opens its transcript in a resizable panel beside the terminals instead of a modal dialog. The panel follows a running agent and keeps final answers whole up to 200,000 characters (#326).
- **More quota detail** - show model-scoped weekly Claude limits such as Fable, and show free Codex rate-limit resets with a confirmed **Use reset** action (#322, #323).
- **Pip polish** - Pip wakes for permission prompts and waiting sessions, no longer blanks its lines, counts only real typing, and reacts to long turns, crashes and helpers. New off-by-default **Operational nudges** cover Vault expiry, quota, budgets and updates (#327, #329, #330, #332).
- **Pip AI quips through Claude** - the AI quips setting is now a chooser: Off, Codex or Claude (Claude subscription, Haiku, no tools, hooks or saved history). Late replies get their own display window, and cooldowns are enforced in main. **Share submitted prompts** names the recipient and now covers local OpenCode sessions (#333, #334, #335).

### Bug Fixes
- **Quit guard** - closing the window now asks first when a session is starting, running or waiting on a permission prompt. The window is shown on a fallback timer if the GPU compositor never reports ready, so Tether can no longer run invisibly (#307).
- **Claude credentials are read-only** - the quota service no longer refreshes or rewrites `~/.claude/.credentials.json` (#306).
- **Status detection** - handle Claude's failure, idle and session-switch hooks, and add bounded fallbacks so a hook-driven session doesn't get stuck on "running" (#310).
- **Recoverable remove, restart and undo** - **Restart all** starts each replacement before removing the original, and undo/remove can no longer lose a session (#311).
- **Focus and shortcuts** - focus can no longer land on a hidden pane, along with other status and shortcut fixes (#308).
- **Create dialogs stay open on failure** - New Session and New Environment keep what you typed when creation fails, and a worktree created for a failed launch is cleaned up (#314).
- **Windows npm-shim launches** - Codex and OpenCode launch directly through their npm shims, so initial prompts and Helm briefs containing quotes work (#313).
- **Session creation during shutdown** - quitting, removing or force-killing a starting session cancels its creation instead of leaving an unowned process (#289).
- **Less disk churn** - Tether no longer rewrites `data.json` every time a session changes state (#305).
- **Pricing for new models** - a model newer than the pricing table is priced from its nearest known version rather than Sonnet-class defaults (#309).
- **Remote usage probe** - resolve `node` even when the remote login profile aliases it (#328).
- **OpenCode** - restore Windows conversation discovery for npm installs, and keep known conversation IDs when restarting SSH/Coder sessions (#278, #281).

### Security and Internal
- Scope Helm's status/kill tools to the sessions that Helm session spawned, accept OSC 52 clipboard writes only from the focused pane, and harden webhook tokens (#312).
- Upgrade to Electron 45, Vitest 5.1 and current dependency/action versions. Move build tooling off ReDoS-prone `minimatch`/`ip-address` releases (#303, #304, #315-#321).
- Run SonarQube JS/TS rules locally through ESLint, clear new Sonar issues and add test coverage (#324, #325, #331). Strengthen dependency, Windows smoke and release checks in CI (#280).
- Refresh the bundled pricing snapshot used for offline API-cost estimates.

---

## [0.7.0] — 2026-10-15

Stable release graduating the 0.6.x beta train, the first stable milestone since `0.6.1-hotfix.1`. Runtime code and bundled pricing match `0.6.10-beta.9`; this promotion updates release metadata and documentation.

### Workspaces and Daily Use
- **Workspace recipes and encrypted restore** — save named session groups/layouts, reopen selected slots with edited paths or environments, and preserve launch overrides when restoring or duplicating. Failed restores remain saved for retry.
- **Canvas and terminal search** — arrange movable/resizable panels beyond the split-pane limit, search scrollback, and retain terminal buffers through layout changes. Splits retain keyboard focus/swap, recovery overlays and per-target broadcast input.
- **Navigation and appearance** — session quick switcher, attention queue, branch/dirty badges, terminal previews, dismissible recent projects, eleven themes, bundled fonts/previews and interface density.
- **Optional companions** — local GIF panel and Pip, with separate opt-ins for Codex-generated comments and submitted-prompt sharing. J.O.B.S. has explicit connection, remote-sharing, launch and removal controls.

### CLI and Remote Work
- **Shared CLI settings and maintenance** — independent launch defaults, guided Claude/OpenCode/Codex controls, and native version/update terminals across local, SSH and Coder targets.
- **Conversation recovery** — restart saved SSH/Coder Claude/Codex conversations by native ID when history exists. Missing Claude history starts fresh under the same ID. Recovery restores context rather than reattaching a process.
- **Child-agent visibility** — local/SSH/Coder Claude subagent rows with status, timing, models, tokens and read-only transcript viewers. Local Claude-launched `codex exec` rows require opted-in and natively trusted Codex lifecycle hooks.
- **Terminal input and links** — repair Windows npm-shim launches and Claude/Codex multiline input, encode mixed broadcast targets independently, open OSC 8 hyperlinks with Ctrl+click, and support bracketed paste and write-only OSC 52 remote copying.
- **Status and usage** — hook-aware turn/child activity, standalone Node preflight for local hooks, remote Claude/Codex usage, request/compaction accounting, UTC event-day totals, filtered history, exports, budgets and Codex quota/account inspection.

### Security and Reliability
- Encrypt legacy credentials, literal environment values and saved launch intent with the OS keychain; preserve the original database if migration fails.
- Harden Vault origins/redirects and token invalidation, IPC, SSH host-key trust, Git command boundaries, diagnostics redaction, embedded Office navigation and authenticated hook/Helm bridges.
- Use an echo-off stdin handshake for SSH/Coder launch configuration and bundled ConPTY DLL support for Windows PTY shutdown with hardened Electron fuses.
- Upgrade to Electron 44/Vite 8 and enforce tests/coverage, typecheck, lint, dependency audits, CodeQL, Sonar analysis, Helm build and Windows package verification.
- Reconcile README, architecture/transport guidance, roadmap, contributor/release docs, shipped help and public-site copy with the implementation.

### Upgrade Notes and Limits
- JSON state upgrades in place; saved launch snapshots use OS-keychain encryption. Back up user data before upgrading if you need rollback; older versions may not understand newer records.
- Install/authenticate CLIs separately. Local hooks, Helm and automatic J.O.B.S. launch need standalone Node.js; remote usage/child readers need remote Node. SSH/Coder secure launch needs POSIX `sh` and `stty`.
- Coder status hooks remain deferred. Cadence/transcript activity is an estimate. Copilot has no cost reader; OpenCode usage covers supported local Crush databases only.
- Usage is an API-equivalent estimate, not a subscription bill. Child lists return task metadata; opening a viewer fetches that child's transcript into memory. Disable **Show subagents in sidebar** to stop child reads.
- GIFs, Pip, AI quips, prompt sharing and Helm remain off by default. Saved preferences are retained. J.O.B.S. is off for new setups and preserves saved integration behavior.
- Runtime/Helm audits remain strict. The integrity-checked build-only `braces` backport expires on 2026-11-04; see [dependency security](https://github.com/maxthomas95/tether/blob/main/docs/DEPENDENCY_SECURITY.md).
- Windows installer/portable builds remain unsigned. macOS/Linux desktop builds and remaining Windows 1.0 goals are outside this release. Terminal output retains the unchanged raw PTY path.

---

All notable changes to this project will be documented in this file.

---

## [0.6.10-beta.9] - 2026-10-12

Beta release for testing the session and terminal changes since `0.6.9-beta.8`, available on the Beta update channel.

### New Features
- **Claude subagent visibility** - show collapsible child rows with status, model, timing and tokens for local, SSH and Coder sessions. Click a row for a read-only transcript viewer (#266, #269).
- **Local Codex exec visibility** - show `codex exec` runs launched by a local Claude session alongside its subagents, without changing the parent's status. Requires opted-in Codex lifecycle hooks and native Codex hook trust (#268).

### Bug Fixes
- **Remote Claude recovery** - when a saved SSH or Coder conversation ID has no history, open a fresh conversation under that ID instead of stopping on a resume error; existing conversations still resume (#264).
- **Claude transcript discovery** - find usage and transcripts for directories containing punctuation or very long paths, including on remote hosts (#265).
- **Windows Claude multiline input** - Shift+Enter inserts a draft line using Claude's Ctrl+J binding; mixed Claude/Codex broadcast targets keep their own input encoding (#272).
- **Terminal hyperlinks** - Ctrl+click opens OSC 8 links, including Claude login links, in the system browser using the same HTTP(S) checks as plain URLs (#271).
- **Local CLI hook setup** - verify standalone Node.js before installing hooks and record its absolute path. When unavailable, remove stale Tether entries, warn once and retain output-based status detection and user hooks (#273).

### Security and Internal
- Update app build dependencies and the Helm MCP SDK to resolve newly reported advisories; retain the verified build-only `braces` backport (#264, #265).
- Run the required CodeQL workflow directly on fork pull requests (#275).
- Refresh the bundled pricing snapshot used for offline API-cost estimates.

### Beta Test Focus
- In Windows Claude and Codex panes, use Shift+Enter to compose a multiline prompt and Enter to submit; repeat with mixed broadcast targets.
- Ctrl+click plain URLs and Claude's clickable login link; verify an ordinary click leaves the terminal focused.
- Restart SSH and Coder Claude panes with existing history and with no first message; verify resume and fresh-start behavior respectively. Check usage for a project path containing punctuation.
- Run Claude subagents locally and remotely; expand their rows, inspect a running transcript and final answer, then disable **Show subagents in sidebar**. For local Codex exec rows, enable and trust the lifecycle hooks first.
- Check local Claude/Codex status hooks with Node.js available, and in a separate test environment without it; verify the fallback warning and that sessions still work.

### Beta Notes
- **Show subagents in sidebar** is on by default and adds one preference to the existing JSON settings. Disabling it stops local and remote child-transcript reads. Remote readers require Node.js; Coder subagent status uses transcript activity because Coder hooks are unavailable.
- Codex exec rows are local-only. Existing lifecycle-hook opt-in and native trust requirements remain in effect.
- Runtime and Helm dependency audits remain strict; see [dependency security checks](docs/DEPENDENCY_SECURITY.md) for the build-only audit disposition.
- Terminal bytes continue through the raw PTY path; child rows and usage read separate metadata and transcript files. Windows installer and portable builds remain unsigned.

---

## [0.6.9-beta.8] - 2026-10-05

Beta fixes found during daily use, available on the Beta update channel.

### Bug Fixes
- **Windows Codex multiline input** - Shift+Enter adds a draft line instead of printing `[13;2u`; broadcast input respects each terminal's requested keyboard mode (#261).
- **CLI settings** - replace the Codex-only tab with shared CLI tools settings, including guided Claude model and OpenCode model/agent controls. Preserve independent tool presets and profile flags (#261).
- **Theme consistency** - improve native dropdown and maintenance menu contrast, preserve readable button hover colors, and use the theme accent for Usage filter and other checkboxes (#261, #262).
- **SSH sudo launch** - only answer sudo prompts after the shell has started the expected sudo command (#259).
- **Launch profiles** - saving a profile can clear its last CLI flag or environment variable (#260).

### Beta Notes
- Existing preferences are preserved. GIFs, Pip, AI quips and prompt sharing remain off by default.
- Refresh the bundled pricing snapshot used for offline API-cost estimates.
- Raw terminal output and transport behavior stay unchanged. Windows artifacts remain unsigned.

## [0.6.8-beta.7] - 2026-10-04

Final stabilization beta before the planned `0.7.0` stable release, available
on the Beta update channel.

### New Features
- **Workspace recipes** - save and reopen session groups with their layout and launch settings (#256).
- **Optional Pip comments** - opt into short Codex-generated comments with local fallback, bounded requests, and separate consent for prompt excerpts (#257). Comments and prompt sharing are off by default.

### Reliability and Security
- Cancel conversation-ID detection immediately on session stop; settle failed transcript reads without interrupting the CLI.
- Preserve the saved workspace after unexpected startup restore failures and report how to retry.
- Handle background quota, Git, Vault, theme, repository lookup and session-metadata failures; make intentional background promises explicit for Sonar analysis.
- Reject malformed Pip thread/turn IDs and completion events that precede the turn acknowledgement.
- Upgrade the build-only HTTP cache dependency to its patched release. Backport bounded nesting and AST-cycle protection to the build-only `braces` dependency, with regression tests and an integrity-checked audit disposition expiring 2026-11-04.

### Beta Notes
- Runtime and Helm dependency audits remain strict. The root npm audit still lists the mitigated `braces` advisory against its published version; see [dependency security checks](docs/DEPENDENCY_SECURITY.md).
- Terminal bytes remain unchanged; status, usage, recipes and Pip use separate metadata. Windows artifacts remain unsigned.

## [0.6.7-beta.6] - 2026-10-01

Beta release carrying the changes since `0.6.6-beta.5`, with terminal search, expanded Codex visibility, CLI maintenance, new appearance options, Pip, and session reliability fixes. Available on the Beta update channel.

### New Features
- **Terminal search** - search each pane's scrollback with next/previous matches, case sensitivity, whole-word and regular-expression options (#245).
- **Codex visibility and controls** - inspect selected effective configuration, load account usage and quota, choose model/reasoning/profile defaults, and opt into passive lifecycle metadata (#225).
- **CLI maintenance** - check and update installed Codex, Claude Code, and OpenCode tools from Tether (#246).
- **Appearance options** - additional themes, bundled terminal fonts, and a live font/ANSI-color preview (#247).
- **Pip sidebar companion** - an optional local pet that reacts to session status and helps find waiting sessions, with preferences that apply immediately (#251, #252).
- **Home screen** - spinning ASCII Tether logo and dismissible recent-project shortcuts (#242, #250).

### Bug Fixes
- **Packaged Windows session shutdown** - use the bundled ConPTY backend for local and Coder PTYs so stopping sessions works with Electron's RunAsNode fuse disabled.
- **Session restore** - preserve launch profiles, session environment overrides and CLI flags in encrypted snapshots; report unavailable keys or deleted profiles instead of silently changing launch settings (#249).
- **Remote conversation resume** - resume saved SSH and Coder conversations after a disconnect (#239).
- **Terminal resizing and duplicate sessions** - refit panes after canvas/window changes and open delayed duplicates in the current layout (#238, #248).
- **Session status and sidebar stability** - respect Claude and Codex turn lifecycle and keep attention badges from shifting controls (#240, #241, #243).
- **Codex cost accounting** - count per-request and compaction records without duplicate history or double-billing reasoning tokens (#244).
- **Remote usage collection** - keep one usage reader resident per connection instead of authenticating a fresh sudo shell for every poll (#233).
- **Clipboard and lifecycle failures** - route clipboard writes through main-process IPC and harden Vault, Coder and session error handling (#230, #235).

### Security and Internal
- **Credential and desktop security** - reject Vault redirects and insecure non-loopback HTTP, invalidate stale tokens, encrypt legacy literal environment values atomically, and redact them from diagnostics. Remote launch credentials use an echo-off stdin handshake; privileged IPC, embedded Office pages, hooks and Helm connections have tighter trust and authentication checks (#254).
- **Electron runtime** - upgrade to Electron 44.5.1 and verify the sandboxed packaged preload (#254).
- Update Electron and dependencies, require patched archive handling, and restore the shared CI security baseline (#231, #232, #234, #236, #237).
- Run Sonar analysis through GitHub Actions with coverage and a versioned baseline (#226).
- Add contributor, community conduct and private security-reporting guidance (#253).
- Refresh the bundled LiteLLM pricing snapshot used for offline API-cost estimates.

### Beta Notes
- Saved launch settings, usage checkpoints and appearance/Pip preferences extend the existing JSON persistence model; secret-bearing launch snapshots use the OS keychain.
- Terminal bytes continue through the raw PTY path. Status, usage and Pip use passive metadata; Pip makes no model or network requests.
- Codex account/configuration actions are explicit, and lifecycle hooks remain an experimental opt-in.
- SSH and Coder hosts need POSIX `sh` and `stty` for the credential-safe launch handshake. Existing plaintext credentials migrate in place to OS-keychain encryption; a failed migration preserves the original file.
- Windows installer and portable builds are unsigned.

---

## [0.6.6-beta.5] ? 2026-09-07

Beta follow-up to `0.6.5-beta.4`, restoring Windows session creation for npm-installed CLI tools. Available on the Beta update channel.

### Bug Fixes
- **Windows session creation** ? prefer Windows command shims such as `codex.cmd` over npm?s extensionless Unix scripts, fixing `Cannot create process, error code: 193` when starting Codex sessions (#228).

### Beta Notes
- No persistence or terminal-stream changes.
- Windows installer and portable builds are unsigned.

---

## [0.6.5-beta.4] — 2026-09-07

Beta release carrying the changes since `0.6.4-beta.3`, including a refreshed workspace, optional session canvas, remote usage collection, and security and packaging fixes. Available on the Beta update channel.

### New Features
- **Refreshed workspace and session launcher** — updated navigation, themes, settings, and recent-project access (#213).
- **Optional session canvas** — arrange sessions in movable, resizable panels through Layout → Canvas (#224).
- **Remote usage collection** — collect Claude and Codex usage over SSH and Coder connections (#223).
- **Remote status hooks** — install CLI status hooks on SSH hosts for more reliable passive session status (#202).
- **J.O.B.S. integration controls** — explicit connection setup, optional remote-session sharing, automatic-launch controls, and removal. New setups are off by default; saved integrations retain their configured behavior (#221).
- **Local GIF sidebar panel** — an optional viewer for your own GIF folders, with shuffle, rotation, and reduced-motion controls. Off by default and ships without media (#219).
- **Session navigation and visibility** — attention queue for waiting sessions, terminal hover previews, and branch/dirty badges on repository groups (#195–#197).
- **Usage budgets and state webhooks** — configurable cost guardrails and outbound session-state notifications.

### Bug Fixes
- **Vault browser login cancellation** — abandon an in-progress browser login without leaving the dialog stuck (#214).
- **Windows launch arguments** — harden the cmd.exe launch boundary for local and Coder sessions (#207).
- **Packaged runtime dependencies** — include required archive support, use Node's built-in SQLite for Crush usage, and verify packaged native modules and resources (#204).
- **Dialog accessibility and repository reads** — associate labels with controls, make path trimming linear, and prevent reads from mutating repository state (#220, #222).
- **Documentation and navigation** — correct pane-cycle labels, settings help, and GitHub navigation; reconcile shipped help with current behavior (#198, #205, #218).

### Security and Internal
- Encrypt secret-bearing settings and strengthen diagnostics redaction; harden IPC and Git boundaries (#206, #217).
- Update Electron to 41.10.3 and remediate dependency vulnerabilities, including archive extraction (#210–#212, #215).
- Expand parsing, layout, and launch regression coverage; enforce tests, type checking, lint, audits, Helm build, and Windows package verification in CI (#208, #216).

### Beta Notes
- This release includes changes to saved layout, usage, and integration settings. Existing JSON persistence remains in use.
- Terminal output continues to flow through the raw PTY path; usage, hooks, and notifications remain passive side channels.
- Windows installer and portable builds are unsigned.

---

## [0.6.4-beta.3] — 2026-07-03

Beta follow-up to `0.6.3-beta.2`, focused on repairing the renderer CSP regression that made xterm.js output lose its ANSI colors.

### Bug Fixes
- **Terminal colors restored** — renderer and docs CSP now allow runtime style elements and attributes while keeping the boot style hashes, so xterm.js can inject its ANSI color styles instead of rendering terminal output as plain black-and-white text.

### Security
- **Electron HTML shell Sonar exclusions** — the static HTML shell files are excluded from Sonar's JavaScript/TypeScript analysis after the CSP regression fix moved the practical CSP coverage into renderer tests.

### Internal
- **Dependency remediation** — `js-yaml` updated through Dependabot.

---

## [0.6.3-beta.2] — 2026-06-30

Beta cut from main's tip, continuing the 0.6.2-beta.1 soak. Headlined by the OSC 52 clipboard bridge — copying from Claude Code's fullscreen TUI over SSH/Coder now reaches your local clipboard — plus a security and dependency hardening pass and a major build-toolchain jump (Vite 8) getting its first soak on the Beta channel.

### New Features
- **OSC 52 clipboard bridge + smarter Ctrl+V** — copying inside Claude Code's fullscreen TUI (`/tui fullscreen`) now reaches your local clipboard, including over SSH/Coder, via a write-only OSC 52 handler (read requests are ignored so a remote program can't exfiltrate your clipboard). Ctrl+V now routes through xterm's paste path, honoring bracketed-paste mode so multi-line pastes arrive as one block instead of a burst of submits (#185)

### Bug Fixes
- **Claude launches as root over SSH** — when Tether knowingly launches Claude as root with `--dangerously-skip-permissions` (SSH sudo elevation or root login), it now sets `IS_SANDBOX=1` so Claude's root guard no longer bounces the session back to the shell. A user-provided `IS_SANDBOX`/`CLAUDE_CODE_BUBBLEWRAP` always wins; Coder is not auto-detected (#188)
- **New Session dialog closes on Enter** — pressing Enter in the folder text fields now submits and closes the dialog consistently instead of leaving the modal open over a background-created session (#184)
- **J.O.B.S. office server launch fixed** — launches with `node` from PATH instead of `ELECTRON_RUN_AS_NODE`, repairing the local-checkout launcher

### Security
- **Tightened renderer CSP** — renderer and docs windows now allow their boot style blocks via SHA-256 hashes instead of a broad `unsafe-inline` allowance; first-frame styling unchanged (#186)
- **Dependency remediation** — `tar` → 7.5.16 (CVE-2026-53655), `undici` → 7.28.0, `hono` bumped in the Helm MCP server, plus a broader Dependabot alert sweep (#187, #180, #179, #183)

### Internal
- **Build toolchain: Vite 8** — Vite 6 → 8 and `@vitejs/plugin-react` 4 → 6, `esbuild` dropped as a direct dependency; TypeScript switched to bundler module resolution so Vite 8's package exports resolve under `tsc`. First release carrying this — soaking on Beta before it reaches Stable (#178)
- **Dependabot security-updates config** added (#182)
- **Codex agent guidelines** doc added for contributors (#181)

---

## [0.6.2-beta.1] — 2026-06-09

First beta on the new release train: betas are cut from main's tip for the Beta update channel and graduate to stable once soaked. This one carries everything since the 0.6.1 hotfix — headlined by the Ctrl+P session quick switcher and the J.O.B.S. office integration, plus groundwork for remote (SSH/Coder) hooks.

### New Features
- **Ctrl+P session quick switcher** — VS Code-style overlay to jump to any open session: type to fuzzy-match across label, working directory, environment name, and CLI tool; arrow keys move the highlight, Enter opens, Escape closes (#174)
- **J.O.B.S. office integration** — optional, auto-detected bridge to J.O.B.S., a self-hosted pixel-art office that visualizes agent activity. Probes localhost for a running office, can launch a configured local checkout, and narrates SSH/Coder session activity over webhooks. Zero weight when unused (#168)

### Bug Fixes
- **Remote and un-hooked sessions no longer stuck on "running"** — Claude/Codex sessions whose hooks never actually wired (hooks toggle off, overlay install failure, or any SSH/Coder session) had byte-cadence status inference suppressed and could sit "running" for up to 10 minutes after a turn ended. Suppression is now per-session, based on whether hook env was actually injected at spawn (#175)
- **Force-killed sessions now clean up fully** — when a graceful Stop escalates to force-kill, exit cleanup no longer races the transport: the Helm MCP integration is released, the usage watcher untracked, and the "[Session ended]" marker reaches the visible terminal (#166)
- **Main process survives stray async errors** — global unhandledRejection/uncaughtException guards log the error and keep PTY sessions alive instead of letting one unhandled rejection take down every session (#165)
- **Accessibility pass** — focus traps and labeled close buttons on all dialogs, proper tablist semantics, and AA-compliant muted-text contrast on the light themes (#167)

### Internal
- Hooks subsystem refactored toward remote (SSH/Coder) hook support: per-session hook capability, stream-agnostic frame server, pure overlay cores (#175)
- Release-train strategy and hotfix bar codified in RELEASE.md (#173); tag-based stable hotfix flow documented (#170)
- Docs freshness sweep across in-app docs, repo docs, README, and the site (#169, #171, #172)
- Dependency hygiene: `tmp` override bumped to 0.2.6 for a path-traversal fix (#164); `hono` bumped in the Helm MCP server (#163)
- Marketing site: Tether family band section (#162)

---

## [0.6.1-hotfix.1] — 2026-05-29

First hotfix on the new stable/beta release channel — a focused security and correctness pass on top of 0.6.0. No new features and no data-schema changes; Stable-channel users receive this automatically.

### Security
- **Windows command injection closed** — user- and Helm-supplied arguments that flow through `cmd.exe` in the Local and Coder transports are now escaped for shell metacharacters (`&`, `|`, `^`, `<`, `>`) and command-position binaries are validated, so a crafted prompt or workspace name can no longer break out to arbitrary command execution (#159)
- **Git URL hardening** — clone, remote-add, and Coder remote-clone paths now reject dangerous transports (`ext::`, `file://`), leading-dash option injection, and non-allowlisted schemes, and pass a `--` separator with a constrained `GIT_ALLOW_PROTOCOL` (#159)
- **Secrets encrypted at rest** — Git provider tokens (ADO/Gitea/GitHub) and secret-like environment variables are now encrypted with Electron `safeStorage` before being written to `data.json`, matching how SSH and Vault secrets were already handled. Existing plaintext provider tokens are migrated on first launch (#159)
- **OpenSSH-compatible SSH fingerprints** — host-key prompts now show a real `SHA256:` base64 fingerprint that matches `ssh-keygen` output, so administrators can verify it out-of-band. Legacy hex known-host rows are migrated on reconnect and labeled honestly rather than mislabeled as `SHA256:` (#159, #160)
- **Git provider URL validation** — provider base URLs must be HTTPS and may not target private/loopback hosts, preventing credential exfiltration and SSRF (#159)
- **Stronger redaction** — diagnostics bundles and logs now scrub API-key-shaped values and credential-bearing URLs even under benign key names, and the Local/Coder spawn paths no longer log full launch args (which can contain prompts or secrets) (#159)
- **Narrowed config writes** — the `CONFIG_SET` IPC channel is restricted so the renderer can no longer write arbitrary config keys, including security toggles (#159)
- **SSH password storage** — passwords are no longer silently written in plaintext when `safeStorage` is unavailable (#159)

### Bug Fixes
- **Usage cost double-counting fixed** — when a transcript was atomically replaced, a whole session's tokens and cost could be counted twice; accumulators now reset correctly on transcript replacement and truncation (#159)
- **Cache-token pricing corrected** — flat cache-creation tokens are now priced at the standard 5-minute rate instead of the ~2× 1-hour rate, fixing a ~60% overcharge on cache-write tokens in the common case (#159)
- **"[Session ended]" terminal fix** — the end-of-session marker now writes to the visible terminal instead of an orphan terminal; previously, closing the dead pane later could dispose the live terminal and its scrollback (#159)
- **Docs window respects the selected theme** — the in-app documentation window now uses your chosen theme instead of always rendering in Mocha (#157)

### Behavior Changes
- **Stop and Kill merged** — the session Stop and Kill actions are now a single auto-escalating Stop control: a graceful stop that escalates to a force-kill if the process does not exit (#158)

---

## [0.6.0] — 2026-05-25

Tether's first stable release. Everything from the 0.5.x beta cycle graduates here, plus the changes below since beta.3. Going forward, stable releases (no suffix) are for users who want reliability; beta releases get new features first. Choose your track in **Settings → General → Update channel**.

### New Features
- **Stable / Beta update channel** — new dropdown in Settings → General lets you choose between Stable (only final releases) and Beta (includes pre-release builds). The update checker now handles `-beta.N` version ordering correctly (#151)
- **Mute badge on session items** — muted sessions show a 🔕 indicator next to the status dot in the sidebar (#143)
- **Landing page** — [tethercli.app](https://tethercli.app) static site with features overview and download links (#146, #147, #148)
- **Stable release channel in release script** — `node scripts/release.mjs stable` produces clean `vX.Y.0` tags marked as Latest Release on GitHub (#154)

### Bug Fixes
- **Accidental refresh no longer kills sessions** — Ctrl+R / F5 is now intercepted so a page reload can't orphan running PTY processes (#153)
- **Status detector stays green during long turns** — hook-enabled CLIs (Claude/Codex) no longer incorrectly drop to gray/idle during 60–90+ second model processing pauses (#145)
- **Trailing spaces stripped from copied text** — terminal copy no longer includes trailing whitespace padding from xterm.js (#144)
- **Release script CRLF fix** — `phaseChangelog` draft path no longer fails on CRLF line endings (#142)

### Internal
- Comprehensive documentation sweep — all in-app docs (`src/docs/*.md`), ARCHITECTURE.md, ROADMAP.md, and README.md updated to match current codebase (#150)
- CLAUDE.md rule: feature PRs must update in-app docs in the same change (#152)
- GitHub repository templates for issues and PRs (#149)
- Dependency bump: `qs` 6.15.1 → 6.15.2 (#140)

---

## [0.5.2-beta.3] — 2026-05-23

A small follow-up on beta.2 focused on first-launch UX: safer opt-in defaults for two of the more invasive behaviors, an expanded Setup Wizard that surfaces them, and a light-theme companion to the new Tether house look.

### New Features
- **Tether Light theme** — VS Code Light+ inspired light theme with full 16-color xterm palette and #0078d4 accent; light-mode parity for the Tether (Default Dark) house look (#138)
- **Setup Wizard expanded 6 → 9 steps** — adds a theme picker, CLI Hooks consent step, and notifications disclosure so invasive behaviors are surfaced up-front instead of silently default-on (#139)

### Behavior Changes
- **`cliHooksEnabled` now opt-in (default off)** — Tether no longer writes to `~/.claude/settings.json` or `~/.codex/config.toml` on first launch without explicit consent via Settings or the Setup Wizard. Existing installs keep their current setting (#139)
- **Notification defaults narrowed** — `onIdle`, `onError`, and `onBell` default to off on fresh installs; `onWaiting` (the core "ping me when a session needs attention" signal) stays on (#139)

### Improvements
- **Theme labels clarified** — old "Tether" brass/canvas palette relabeled to "Brass" (warm brown clashed with the logo); "Default Dark" relabeled to "Tether (Default Dark)" as the new house dark theme. Internal theme names preserved so persisted settings keep working (#138)

### Bug Fixes
- **Inner-highlight invisible on light themes** — `--inner-highlight` was rgba(255,255,255,0.04), invisible on near-white surfaces; Latte and Tether Light now use a transparent shadow slot so light-theme elevation comes from drop-shadows alone (#138)

---

## [0.5.1-beta.2] — 2026-05-18

A soak release on top of beta.1 with the long-standing top 1.0 gap finally closed: **desktop notifications on session state change**. Codex `notify` hook overlay completes the multi-CLI hook story for local sessions; a `cliHooksEnabled` UI toggle gives users a kill switch. Helm's `tether-helm` MCP gains a `cliTool` argument on `spawn_session`. New Tether house theme (rope/canvas/brass) ships alongside the Catppuccin set. Plus one notable bug fix for the bang-refire glitch reported on beta.1.

### New Features
- **Desktop notifications on session state change** — Electron Notification surface subscribed to detector transitions and exit codes; four transitions on by default (waiting, idle, unexpected-exit, bell) with focus suppression, per-session mute, and click-to-focus (#132)
- **Codex `notify` hook overlay** — Codex sessions now drive smarter waiting/idle detection via a hand-rolled TOML overlay for `~/.codex/config.toml`, parity with the Claude hook integration (#133)
- **`cliHooksEnabled` settings toggle** — opt-out checkbox under Settings → Sessions for users who don't want Tether modifying CLI config; default-on, takes effect on next launch (#133)
- **Tether house theme** — new warmer dark palette (rope/canvas/brass) alongside Catppuccin Mocha/Macchiato/Frappe/Latte and Default Dark; capstone of the Phase 3 visual identity work (#116)
- **`cliTool` arg on `tether-helm` MCP `spawn_session`** — Helm child sessions can now request a specific CLI tool (Claude/Codex/Copilot/OpenCode/Custom) rather than inheriting parent default (#134)
- **Welcome pane logo** — splash diagram now centers the Tether mark (#127)

### Bug Fixes
- **Bang re-fires on micro PTY output** — after acking a waiting session, navigating away no longer re-bangs when a brief PTY blip flips status to running and the silence-fallback re-asserts waiting. Ack-drop on waiting → running is now deferred 5s and cancelled if the session bounces back inside the window (#135)

### Improvements
- **Phase 1 tokenization sweep finished** — last font-size and on-scale padding literals now flow through the design-tokens layer (#131)

### Reverts
- **Wordmark + knot active-session indicator removed** — both shipped briefly in beta.1 (#120) and have been reverted; the menubar `tether` text returns and active-session indication goes back to the previous treatment (#126)

### Internal
- Auto-bump package-lock on release; release script keeps `package-lock.json` in sync with `package.json` so release PRs no longer leave lockfile drift (#129)
- 1.0 readiness docs sweep — refreshed in-app docs, README, ROADMAP for the 1.0 push (#130)
- Roadmap flip — scrollback persistence per pane marked `[done]` (#128)
- Historical specs archived under `docs/archive/` — `PRODUCT_SPEC.md`, `MVP_SCOPE.md`, `UI_DESIGN.md` moved out of the live docs set with frozen banners; README/CLAUDE refreshed; `docs/TRANSPORT_DESIGN.md` obsolete "post-MVP" SSH env-var note rewritten to reflect shipped behavior (#136)

---

## [0.5.0-beta.1] — 2026-05-16

A big push toward 1.0. UX refresh phases 2 and 3 land (surface depth, motion pass, welcome-pane redesign, wordmark + knot active-session indicator). Keyboard shortcuts are now fully user-remappable. New broadcast input fans keystrokes across N panes; Alt+Arrow / Alt+Shift+Arrow drive pane focus and swap from the keyboard. Claude Notification/Stop hooks replace cadence-only waiting heuristics. Usage breaks down per CLI tool. Plus a refreshed setup wizard, configurable cursor and scrollback, and a hardened build chain with a clean audit posture.

### New Features
- **User-remappable keyboard shortcuts** — full rebind UI with reserved-chord warnings (#104)
- **Broadcast input to N panes** — pane-header broadcast buttons fan keystrokes to every selected pane (#107)
- **Keyboard-driven pane focus + swap** — Alt+Arrow focuses neighboring panes, Alt+Shift+Arrow swaps the focused pane's session with its neighbor (#100)
- **Claude Notification/Stop hooks** — smarter waiting/idle detection via Claude Code hooks instead of cadence-only heuristics (#109)
- **Per-CLI tool breakdown** in the global usage footer and history dialog (#112)
- **Refreshed first-run setup wizard** (#111)
- **Welcome pane redesign** — UX refresh phase 3 (#122)
- **Tether wordmark and knot active-session indicator** (#120)
- **User-configurable cursor shape and blink** (#119)
- **User-configurable terminal scrollback buffer** (#118)
- **Open data folder / open logs folder** buttons in settings (#117)
- **UI/terminal font settings** backed by a new design-tokens layer (#98)
- **Pane-location badge per session** plus defensive dead-pane recovery overlay with restart-in-place (#97)

### Bug Fixes
- **Ctrl/Cmd+Click required** to open terminal links — prevents accidental navigation from selection clicks (#99)
- **Documentation window** now opens on the same monitor as the main window (#102)
- **Layout cleanup** when splitting is disabled — orphan panes are pruned (#105)
- **1.0 readiness hardening** — transport startup, TLS defaults, redaction, corrupt data recovery, navigation guards, status detector cleanup, ESLint restoration (#113)

### Improvements
- **UX refresh phase 2** — surface depth + motion pass across dialogs, sidebar, and pane chrome (#101)
- **Refreshed in-app docs** with (?) deep-link icons across dialogs (#106)
- **README refresh** for 1.0 framing (#108)

### Security
- **Forge build-chain low finding cleared** via `make-fetch-happen` 12.0.0 override (#124)
- **Hardened 1.0 release build chain** — `vite` 6.x patched line, `tar` 7.x override, `tmp` 0.2.x override; runtime and dev audits both clean (#114)

### Internal
- Release script prefers `gh` auth token, falls back to PAT file (#96)
- SSH transport startup handlers flattened (#123)
- Sonar critical void findings handled (#121)
- Hardcoded SSH host IP removed from tests (#115)
- Package-lock version drift fix and roadmap sync (#110)
- Copilot CLI cost tracking marked blocked on upstream (#103)
- 1.0 release checklist added under `docs/` (#114)

---

## [0.4.3-beta.4] — 2026-05-12

Usage tracking goes deep this release: clickable footer expands into daily/weekly/monthly rollups, every dollar is now attributed per-environment, history is exportable as CSV/JSON, and Codex CLI costs are tracked from JSONL alongside Claude. Plus a settings dialog overhaul, a diagnostics export to help triage support issues, and a handful of layout/sidebar fixes.

### New Features
- **Daily / weekly / monthly usage rollups** — clickable global footer expands into a rollup view across time windows (#85)
- **Per-environment cost attribution** in the global usage footer — see which environment is spending what (#87)
- **Export usage history** as CSV or JSON for offline analysis (#83)
- **Codex CLI cost tracking** — Codex sessions now contribute to usage totals via JSONL transcript parsing, on par with Claude (#75)
- **Diagnostics bundle export** — one-click export of a scrubbed support bundle (logs + redacted config) (#86)
- **Compact empty placeholder panes** — close out drag-target placeholders that didn't get used (#91)
- **Atomic JSON writes for `data.json`** — write-temp-then-rename eliminates a corruption window on crash or power loss (#77)
- **Settings dialog left-rail nav** — five sections (General / Environments / CLI / Vault / Advanced) replace the long single column (#74)

### Bug Fixes
- **Sidebar inline-rename** now accepts spaces — space key no longer gets swallowed by global shortcut handling (#92)
- **Drop-target preview** now bisects only the hovered pane, matching the drop that actually happens (#90)
- **NewSessionDialog provider reset** — switching tabs clears the stale repo list from the previous provider (#71)
- **Usage history dialog** stays at a stable size as you switch between empty and populated views (#94)

### Improvements
- **Themed webkit scrollbars** match the active Tether palette across the app (#78)
- **PAT scope hints** under the provider token field for Gitea + ADO (#72)

### Internal
- IPC `handlers.ts` split into 11 domain modules with new test coverage (#84, #89)
- Test coverage added for local/coder/ssh transports (#82) and vault-resolver (#81)
- Cross-platform hygiene rule codified in `CLAUDE.md` (#79)
- ROADMAP synced with shipped work; Helm reframed as personal-experimental (#80, #88, #73)
- `adm-zip` externalized from the main-process Vite bundle (#93)

---

## [0.4.2-beta.3] — 2026-05-09

A daily-driver UX release. Reorder and bulk-manage sessions, ctrl-click links in the terminal, zoom the whole window or just one pane, and bootstrap a fresh repo end-to-end (folder + git init + remote provisioning) without leaving the dialog. Pricing is now driven by a vendored LiteLLM snapshot with a daily background refresh, OpenCode/Crush sessions are cost-tracked, and notification toasts now cover the failure paths that previously hid in DevTools.

### New Features
- **"New folder" mode in NewSessionDialog** — create a folder under `reposRoot`, optionally `git init` it, and use it as the session cwd. Local environments only (#61)
- **Create on remote** — "New folder" mode can also provision an empty repo on GitHub, Gitea, or ADO and wire `git remote add origin` locally; ADO supports a per-provider `defaultProject` selectable from the loaded project list (#65)
- **GitHub provider for repo browse** in NewSessionDialog — parity with ADO and Gitea, including a PAT scope hint and a default `baseUrl` when blank (#55, #64)
- **Drag-reorder sessions** within a repo group (#51)
- **Bulk group actions** — Kill all / Restart all / Clear all per repo group (#63)
- **Window zoom shortcuts** — `Ctrl+=` / `Ctrl+-` / `Ctrl+0` zoom UI + terminal together via `webFrame.setZoomLevel`; `Ctrl+scroll` on a terminal pane resizes just that pane's font (#62)
- **Clickable URLs in the terminal** — ctrl-click pasted/printed links to open in the system browser via `@xterm/addon-web-links` and `shell.openExternal` (#56)
- **Duplicate carries source label** with a `(copy)` / `(copy 2)` suffix instead of falling back to the working-dir basename (#58)
- **OpenCode / Crush cost tracking** — `usage-service.ts` is now CLI-agnostic; OpenCode sessions read pre-computed cost from `crush.db` (#60)
- **LiteLLM-backed pricing** — model pricing is now sourced from a vendored copy of LiteLLM's `model_prices_and_context_window.json` covering Anthropic / OpenAI / Google / Bedrock / Vertex etc. with explicit cache-create/cache-read rates, plus a background refresh that pings `raw.githubusercontent.com` on app start (24h throttle, ETag conditional GET, 5 MB cap, sentinel-key validation). Bundled snapshot stays as the offline fallback (#67, #69)

### Bug Fixes
- **Stale tabs after install** — workspace persist effect now waits until restore reads saved sessions before writing, eliminating the race that wrote an empty workspace on startup (#68)
- **Stale xterm names in Vite optimizeDeps** fixed (#57)
- **Manual update checks** now distinguish "up to date" from "could not check" when GitHub Releases is unreachable

### Improvements
- **Error toasts** now cover session restore failures, session command failures, unexpected transport exits, Vault login/renew failures, and manual update-check failures (#54)
- **Notification stack capped** so repeated failures cannot flood the UI
- **Network endpoints documented** — README now enumerates every outbound destination Tether contacts (GitHub for updates, `raw.githubusercontent.com` for LiteLLM pricing, plus user-configured Vault, SSH, and Coder hosts) for corporate firewall configuration; settings docs note the daily pricing refresh (#69)

### Security
- **`ip-address` → 10.2.0** to patch XSS GHSA-v2v4-37r5-5v8g in the main app and `tether-helm` (#49, #66)

### Dependencies
- `fast-uri` → 3.1.2 (main + tether-helm) (#52, #53)
- `hono` → 4.12.18 (tether-helm) (#50)

---

## [0.4.1-beta.2] — 2026-05-01

Patch on top of `0.4.0-beta.1` rolling up new CLI tool support, broader resume-picker coverage, and a security fix for SSH session output.

### New Features
- **GitHub Copilot CLI** added to the CLI tools registry as a supported tool (#39)
- **Resume picker for OpenCode and GitHub Copilot CLI** — both tools now appear in the resume chat dialog with transcript browsing, mirroring the existing Claude/Codex experience (#46)

### Bug Fixes
- **Status indicator stuck on green/grey** — passive status detection no longer latches in stale states (#45)
- **Vault login dialog stuck on "Opening browser…"** — re-opening the dialog now resets state correctly (#44)
- **Helm MCP Coder workspace flow hardened** against edge cases when spawning workspace-backed children (#38)

### Security
- **SSH env values and launch command no longer leak into session output** — secrets passed via env vars are masked from the visible PTY stream on connect (#40)

### Improvements
- README refreshed and a new ROADMAP doc added (#42)

### Dependencies
- `postcss` → 8.5.12 (#43)
- `marked` → 18.0.2 (#41)

---

## [0.4.0-beta.1] — 2026-04-23

Minor bump marking Helm — an opt-in capability that lets a designated Claude session dispatch pre-briefed child sessions through an MCP server — alongside Tether-managed worktrees, deeper Vault UX, and a round of reliability/security fixes.

### New Features
- **Helm (v0 + v0.5)** — opt-in MCP server that lets a designated "helm" session dispatch child sessions. Two-level gate (global "Allow Helm" setting + per-session "Enable Helm" checkbox). Dispatched children surface in the sidebar with a 🪝 badge and skill-labeled names (e.g. "ADO PBI-1234"). MCP tools: `spawn_session`, `create_coder_workspace`, `list_coder_workspaces`, `get_session_status`, `kill_session`. Now supported in packaged builds via bundled MCP subpackage; requires `node` on PATH (#33, #34)
- **Tether-managed worktrees** — create a worktree at session start, with optional cleanup on session removal (#32)
- **Vault browse picker** — pick existing Vault secrets from a tree view instead of typing `vault://` refs by hand (#26)
- **Sidebar Vault pill + pre-session preflight** — auth state, expiry warnings, and preflight that surfaces failures before a session launches (#24)
- **Historical usage scan** — scan all of `~/.claude/projects/` to surface past session usage, not just sessions started inside Tether (#30)

### Bug Fixes
- Cost tracker no longer silently drops sessions whose first prompt is delayed (#29)
- Stale session tabs on restart — workspace is now saved synchronously (#28)
- Workspace persists on every change, so installs don't restore stale tabs (#22)
- Patched `cross-zip` for Node 22+ compatibility (#21)

### Security
- Fixed CodeQL regex-injection and shell-injection alerts (#20)
- PATH hardening on the forge `prePackage` hook — npm is now invoked via `process.execPath` instead of going through `$PATH`
- Cleared SonarCloud findings on VaultPickerDialog and across the Helm v0.5 changes (#23, #27)

### Improvements
- Docs and CLI flag presets refreshed to current state (#31)
- Clarified experimental settings copy in README and settings (#25)

### Dependencies
- `uuid` → 14.0.0 (#35)
- `@xmldom/xmldom` → 0.8.13 (#36)

---

## [0.3.1-hotfix.1] — 2026-04-14

Hotfix bundling three user-facing fixes on top of `0.3.0-beta.1`.

### Bug Fixes
- **SSH TUI corruption from split UTF-8 glyphs** — multi-byte characters straddling network-read boundaries no longer render as replacement glyphs in xterm.js (#15)
- **Codex session resume accuracy** — session id is now captured at spawn so resume picks up the correct conversation (#16)
- **Native `confirm()` replaced with Tether-styled `ConfirmDialog`** — modal dialogs now match the app theme and respect Escape-to-cancel (#17)

---

## [0.3.0-beta.1] — 2026-04-14

Minor bump to mark a process milestone — this is the first release cut through proper PR review with Sonar Quality Gate, CodeQL, and CI all gating the release commit.

### New Features
- **SSH host key verification (TOFU + Known Hosts management)** — first-connect host keys are pinned and verified on subsequent connects; known hosts are manageable from settings
- **Global usage footer** — today's cost and 7-day sparkline in the sidebar footer
- **Per-session cost strip** — cost/token usage shown below each terminal pane (Layer 2)
- **Edit and delete environments** from the sidebar context menu
- **Hide terminal cursor** setting for a distraction-free view
- **Esc-to-close on dialog overlays** — all dialogs now dismiss on Escape

### Security
- **Electron security hardening** — CSP headers, locked-down `window.open`, URL validation on navigation
- **Release flow runs through PR review + quality gates** — release commits can no longer bypass Sonar, CodeQL, or CI

### Bug Fixes
- Fixed duplicate terminal cursor caused by native caret bleeding through the xterm.js textarea
- Fixed Codex quota reset timestamp calculation
- Fixed blank docs window in packaged builds
- Fixed scrollback being dropped when switching between sessions
- Fixed SSH session scrollback lost when switching tabs

### Improvements
- Polished SSH known hosts settings row
- Local CLI binaries are spawned directly instead of via `sh -c`
- Form-bearing dialogs no longer close on outside click (only on Escape or explicit cancel)
- Simplified Vault UX for env vars — one-click store instead of raw `vault://` entry
- Widened About dialog so the tagline fits on one line

### Internal
- Added CI workflow running tests and `npm audit` on every push/PR
- Added SonarCloud badges and Automatic Analysis integration
- Added CodeQL scanning via GitHub's default setup
- Rewrote release script for PR-based flow; dropped all Gitea code paths
- Added `--minor` flag to the release script for milestone version bumps

---

## [0.2.3-beta.4] — 2026-04-13

### New Features
- **Coder workspace creation from templates** — create new Coder workspaces directly from Tether with template selection, parameter forms, live progress, and self-signed cert support
- **SSH sudo elevation** — environments can now be configured to elevate via sudo on connect

### Bug Fixes
- Fixed Coder template listing failing due to nested Template key in API response
- Fixed Coder workspace creation on Windows (path and shell handling)
- Made Coder clone idempotent so workspace restarts don't fail
- Improved Vault OIDC auth_url error messages with full response details

### Improvements
- Vault integration now available in launch profiles and new session dialog
- Vite dev server cold starts significantly faster via pre-declared optimizeDeps

---

## [0.2.2-beta.3] — 2026-04-13

### New Features
- **First-class Codex support** — Codex is now a full peer alongside Claude Code with proper quota tracking and CLI badges
- **Constrained pane layouts with snap previews** — pane tiling now uses defined layout zones with visual snap indicators
- **Usage/cost tracking data layer** — foundational layer for per-session cost and token usage tracking
- **Pinnable and draggable repo groups** — pin favorite groups to the top of the sidebar and reorder by drag-and-drop
- **Subscription quota display** — sidebar footer shows remaining quota percentage for Claude and Codex
- **Update check notifications** — Tether checks GitHub releases on launch and notifies when a new version is available
- **CLI badges in session panel** — active CLI tool shown as a badge on each session for quick identification

### Bug Fixes
- Fixed quota display showing wrong remaining percentage and hiding errors
- Fixed CLI flags leaking across tools when switching between Claude/Codex/OpenCode
- Fixed ghost cursor caused by native caret bleeding through the xterm.js textarea
- Fixed Codex labels in quota display

### Improvements
- Per-session CLI flag overrides — override default flags on individual sessions without affecting others
- Repo group header always visible in sidebar, even for groups with a single session
- Codex quota support in settings with toggle for usage display visibility

---

## [0.2.1-beta.2] — 2026-04-12

### New Features
- **Multi-CLI tool support** — run Codex, OpenCode, or custom CLI tools alongside Claude Code, selectable per session
- **First-launch setup wizard** — guided onboarding for repos root, git provider, and Vault configuration
- **Per-session CLI tool selection** — CLI tool choice moved from environment to session level for finer control

### Bug Fixes
- Fixed duplicate session not preserving the selected CLI tool
- Fixed cursor desync by matching initial PTY size to xterm.js defaults
- Fixed `curlUpload` shell quoting on Windows for release asset uploads

### Improvements
- Dev server can now run alongside the packaged exe without port conflicts
- About dialog version derived from package.json at build time
- Portable zip now uploaded to GitHub releases alongside the installer

---

## [0.2.0-beta.1] — 2026-04-12

Tether's first beta release. All core features — local, SSH, and Coder sessions, split-pane tiling, Vault integration, and session auto-naming — are implemented and working together.

### New Features
- **Coder environment type** — connect to Coder workspaces with a workspace picker and PTY transport, including cloning repos directly into workspaces
- **Split-pane tiling** — tile multiple terminals side-by-side with drag-and-drop rearranging and closest-edge drop zones
- **Pane splitting toggle** — enable or disable pane splitting from the Settings dialog
- **In-app documentation viewer** — browse project docs in a themed BrowserWindow
- **Launch profiles** — quick auth mode switching for different environments
- **Plan detector** — auto-rename sessions based on Claude's plan names

### Improvements
- **Vault coverage expanded** — "Store in Vault" now available for SSH passwords, git provider tokens, and environment variables
- **Vault TLS reliability** — Vault requests use Electron `net.fetch` to avoid TLS failures on corporate networks
- **Pane stability** — fixed self-drop zones and preserved terminal scrollback when moving panes between splits

### Internal
- **GitHub release publishing** — automated asset uploads via `scripts/release.mjs`

---

## [0.1.4-alpha.5] — 2026-04-09

### New Features
- **HashiCorp Vault integration** — store SSH passwords, git provider tokens, and sensitive env vars in Vault. OIDC login, secret migration wizard, and `vault://` references throughout the app.
- **Test suite** — 42 unit tests covering StatusDetector, environment-repo, and session-repo using Vitest. Includes database mock for isolated testing without Electron.
- **Structured logging** — new logger module writes to `{userData}/logs/tether.log` with log levels (error/warn/info/debug), file rotation at 5 MB, and scoped category tags.
- **Resume-chat picker** — pick a previous Claude transcript to resume when creating a session, with session continuity via `--resume`.
- **Themed boot loader** — inline loading screen matches the active theme, eliminating the blank white flash on launch.
- **Welcome page logo** — app logo displayed on the welcome screen when no sessions are open.
- **Release automation** — `scripts/release.mjs` handles version bump, changelog, tagging, building, and Gitea publishing in 8 idempotent phases.

### Improvements
- Vault settings shown inline in the Settings dialog instead of behind a disclosure.
- Logging wired into app lifecycle, session manager, local/SSH transports, IPC handlers, Vault login, and git operations for production diagnostics.
- Error toasts surface IPC errors in the UI instead of only in the DevTools console.

### Bug Fixes
- Fixed Squirrel installer launching multiple app windows on install/update/uninstall events.
- Fixed duplicate `useEffect` in App.tsx that loaded resume badge/picker settings twice on every Settings dialog close.
- Fixed SSH session crash caused by temporal dead zone when SSH transports emit data events before `transport.start()` resolves.

---

## [0.1.3-alpha.4] — 2026-04-07

### New Features
- **Git provider integrations** — Gitea and Azure DevOps support in the New Session dialog. Browse and search remote repos, then clone or init directly into your repos root.
- **SSH password authentication** — SSH environments can now authenticate with a password in addition to private key auth.
- **Functional menu bar** — File, Session, View, and Help menus are now wired up with real actions (previously placeholders).

### Bug Fixes
- Fixed kill-session bug where killed sessions could leave dangling state; added single-instance lock so only one Tether window runs at a time.
- Gitea repo listing now correctly handles the `SearchResults` API wrapper and surfaces API errors instead of failing silently.
- DevTools no longer auto-open when the app launches.

### Internal
- Documentation pass to bring all spec/architecture docs in line with the current implementation.

---

## [0.1.2-alpha.3] — 2026-04-05

### New Features
- **Catppuccin themes** — full theming system with all four Catppuccin flavors (Mocha, Macchiato, Frappé, Latte) plus the original Default Dark. Themes persist across sessions and include terminal ANSI palette colors.
- **Custom titlebar** — hidden native frame replaced with themed overlay for min/max/close buttons
- **VS Code-style menubar** — branded top bar with File/Help placeholders and Tether logo

### Improvements
- App icon set on window and Squirrel installer
- Logo displayed in menubar alongside title
- Asset type declarations for PNG/JPG/SVG imports

---

## [0.1.0-alpha.2] — 2026-04-04

### New Features
- **Workspace save/restore** — sessions auto-save on quit and restore on next launch. Toggle in Settings.
- **CLI flags** — configure flags like `--dangerously-skip-permissions` in Settings (app-wide) or per-session in the New Session dialog. Custom flags supported.
- **Clipboard support** — Ctrl+C (with selection) copies, Ctrl+V pastes, Ctrl+Shift+C always copies
- **Shift+Enter multi-line input** — works like VS Code's terminal for multi-line prompts

### Improvements
- Settings dialog now has "Restore sessions on launch" toggle
- New Session dialog shows inherited CLI flags from defaults
- Dialog body scrollable when content overflows

---

## [0.1.0-alpha.1] — 2026-04-04

The first working build. Tether runs as a standalone Windows exe.

### Core
- Electron + React + TypeScript app with xterm.js terminal
- Multiple concurrent Claude Code sessions with instant switching
- Session sidebar with environment groups and auto-grouping by repo
- Passive status detection — green (running), amber (waiting), gray (idle), red (dead)
- JSON file persistence — environments and sessions survive app restarts

### Session Management
- Create sessions via directory picker or repos root quick-pick
- Right-click context menu: Rename, Duplicate, Stop, Kill, Remove
- Keyboard shortcuts: Ctrl+N (new), Ctrl+1-9 (switch), Ctrl+Up/Down (navigate), Ctrl+B (toggle sidebar), Ctrl+W (stop)
- Resizable sidebar with drag handle

### Environment Variables
- 3-level cascade: App defaults -> Environment -> Session override
- Reusable EnvVarEditor with Quick Add presets for common Claude Code vars
- Sensitive value masking (API keys, tokens)
- Settings dialog for app-level defaults

### Multi-Environment
- Local sessions via node-pty (ConPTY on Windows)
- SSH transport adapter (ssh2) with preconfigured host/port/user/key presets
- New Environment dialog for SSH configuration

### Known Issues
- VS 2025 not recognized by node-gyp — using prebuilt N-API binaries and JSON persistence instead of SQLite
- Status detection heuristics may need tuning across different Claude Code versions
- Error toasts were not yet available in this first alpha; current releases now surface IPC and transport errors in the app.
