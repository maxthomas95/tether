# Settings

Open Settings with **Ctrl+,**, the button at the bottom of the sidebar, or **File → Settings…** in the menu bar. Use the search box in the header to find a section by name or topic, such as “theme”, “hooks”, or “usage”. The dialog has ten sections:

- [General](#general) — session restore and update checks
- [Appearance](#appearance) — theme previews, UI font, and interface density
- [Terminal](#terminal) — terminal font, cursor shape, and scrollback
- [Sessions](#sessions) — launch profiles, default env vars and status hooks
- [CLI tools](#cli-tools) — Claude, Codex, Grok, Antigravity, OpenCode and Copilot launch defaults, updates and native controls
- [Notifications](#notifications) — desktop notifications, taskbar badge, sound chimes and webhooks
- [Shortcuts](#shortcuts) — keyboard shortcut customization
- [Integrations](#integrations) — Vault, Git providers, SSH known hosts
- [Usage](#usage) — cost tracking, history dialog, exports, subscription quota
- [Pip](#pip-sidebar-pet) — the optional sidebar pet: personality, nudges, AI quips and their limits

Use **Save** to apply settings changes. Theme selection previews immediately and reverts on **Cancel**. Actions with their own buttons apply immediately: shortcut edits, every control in **Pip**, profile and provider changes, known-host revocation, Vault login/logout and migration, exports, and resetting session font sizes. The dialog's **Cancel** button does not undo those actions.

## General

### Session restore

Controls what happens to your sessions when you quit and relaunch Tether:

- **Restore sessions on launch** — reopen your saved workspace when Tether starts. Split orientation, slots and focus are restored within your pane limit. Stopped sessions stay stopped until restarted.
- **Resume previous conversations** — reopen a saved Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode, or GitHub Copilot CLI conversation when its local history is available. SSH and Coder Claude, Codex, and Antigravity sessions also resume when Tether saved their native conversation ID and the remote history still exists; a remote Claude session without that history starts fresh under the same ID. For remote Grok Build sessions, see [Grok Build](sessions.md#grok-build).
- **Show a badge on resumed sessions** — shows ↻ for verified local history, ↻? when a remote resume was requested but history is unverified, and **Fresh** when the local history check fell back to a new conversation. Session details also shows the outcome.
- **Enable conversation resume** — lets you manually pick an older conversation for any of those tools in a local working directory. See [Sessions](sessions.md#resume-conversation).

Restore, automatic conversation resume, and the manual resume picker are on by default. The resumed-session badge is off by default.

**Confirm before quitting while sessions are working** is on by default. It asks before closing Tether when a session is starting, running, or blocked until you answer.

When a saved workspace is restored, Tether also restores the selected launch profile and any SESSION-level env-var overrides, CLI flags, and disabled inherited flags that were used to start each session. The saved record is encrypted with the OS keychain and the renderer only carries an opaque id. Global defaults, environment settings, and launch profile contents are read from current Settings at the next launch, and Vault references are resolved again. If the keychain is unavailable or a saved profile was deleted, Tether does not start that session and shows the restore error instead of launching it with different settings.

Workspace recipes follow the same rule when you open them: saved launch references are protected, Vault values are resolved fresh, and current defaults, environment settings, and launch profile contents are read at launch time. Changing default flags, profile contents, or environment variables in Settings changes future recipe launches; it does not rewrite existing recipes.

### Update checks

**Check for updates on launch** is on by default. Tether checks GitHub Releases once, about 15 seconds after launch. Updates are non-blocking — when one is available you'll get a toast pointing to the release page, where you can download and install it. You can also check manually from **Help → Check for Updates…**.

Finish active work and quit Tether before running Setup. Updates keep your Windows profile and reuse the folder you chose. See [Installing on Windows](getting-started.md#installing-on-windows) for migration and moving to a different drive.

### Update channel

Choose which release track you follow:

- **Stable** — only shows final, numbered releases (e.g. `v0.7.0`). This is the default.
- **Beta** — also shows pre-release builds (e.g. `v0.8.0-beta.1`) with finished features and fixes before they graduate to stable.
- **Next (experimental)** — only shows builds of work in progress (e.g. `next-1.0.101`).

The channel takes effect on the next update check.

#### Before you choose Next

**Next will have bugs. Use it at your own risk.** It is for trying features early, not for work you depend on. Features can change, break or be removed, and a feature in Next is not a promise that it will ship.

- A Next build replaces your copy of Tether and uses the same settings.
- To go back, change the channel, quit Tether and uninstall it in Windows Settings, then install the build you want from the [Releases page](https://github.com/maxthomas95/tether/releases). Setup does not install an older version over a newer one. Uninstalling keeps your settings, but an older version drops anything that only Next understands.
- You are welcome to report problems. Say that you are on Next and include the version from **Help → About**.

### Folders

Two quick-access buttons for support and troubleshooting:

- **Open user data folder** — reveals the directory holding `data.json` (environments, sessions, profiles, git providers, known hosts), `usage-cache.json` (historical usage summaries, stored separately so routine config and workspace saves stay fast), and the cached LiteLLM pricing table. This is `%APPDATA%/Tether` on Windows.
- **Open logs folder** — reveals Tether's runtime log files. Useful when filing a bug or tailing what the app is doing. Pair with **About → Export diagnostics for support** to bundle a scrubbed copy of these for a bug report.

Both buttons hand off to your OS file manager (Explorer on Windows, Finder on macOS, `xdg-open` on Linux).

## Appearance

### Theme

Tether ships with eleven built-in themes:

| Theme | Style |
|-------|-------|
| **Catppuccin Mocha** | Dark (default) — warm muted pastels |
| **Catppuccin Macchiato** | Dark — slightly lighter than Mocha |
| **Catppuccin Frappé** | Dark — cooler than Mocha |
| **Catppuccin Latte** | Light — cream background |
| **Brass** | Dark — warm rope / canvas / copper palette |
| **Tether (Default Dark)** | Dark — cool graphite surfaces and cyan focus accents |
| **Tether Light** | Light — VS Code Light+ inspired, white canvas |
| **Nord** | Dark — arctic blue-gray surfaces and icy cyan accents |
| **Gruvbox Dark** | Dark — earthy charcoal with retro orange and green |
| **Gruvbox Light** | Light — warm parchment with earthy accents |
| **Harbor** | Dark — Tether original, ocean navy with sea-glass teal and pale rope text |

The theme applies to the entire app: title bar, sidebar, terminal, dialogs, and this documentation window. The documentation window uses the same palette definitions as the main window.

Theme selection previews the main window immediately. **Save** keeps the preview and updates the documentation window; **Cancel**, **Escape**, or the close button restores the theme you started with. Theme changes from the View menu and setup wizard still save immediately.

### Your own themes

Local themes have the same palette controls as built-in themes: the title bar, sidebar, buttons, text, dialogs, menus, notifications, status indicators, startup screen, documentation window, and terminal background, selection, cursor, and sixteen ANSI colors.

1. In **Appearance**, choose **Open themes folder**. Tether creates an `example/theme.json` in this folder the first time it is created.
2. Copy the `example` folder and give your copy a name, such as `my-theme`.
3. Edit your copy of `theme.json`. Change `id` to a unique value such as `my-theme`, change `label` to the name you want to see, and edit the colors.
4. Choose **Reload themes**. Your theme appears with a **(Local)** label alongside the built-ins. Select it to preview, then **Save**.

The folder lives under Tether's application data directory, outside the installation and source repository. Local theme files stay on this computer and survive app updates. Tether loads them at startup; use **Reload themes** after editing, adding, or removing a file. Reloading updates the catalog immediately; **Cancel** restores your opening selection using the currently loaded files.

The example is a complete theme. Keep every field when editing it:

| Field | What it controls |
|---|---|
| `schemaVersion` | Format version; keep this as `1` |
| `id` | Stable identifier: 1–64 lowercase letters, numbers, or hyphens; start with a letter or number |
| `label` | Display name, up to 80 characters |
| `isDark` | `true` for dark themes or `false` for light themes; also sets native control appearance and surface highlights |
| `css` | All app background, hover, active, text, accent, border, button, status, and surface colors; `--shadow-opacity` is a quoted number from `"0"` to `"1"` |
| `titlebar` | Opaque background `color` and window-button `symbolColor` |
| `xterm` | Terminal background, foreground, cursor, selection, and normal/bright ANSI palette |

Use `#RRGGBB` colors, or `#RRGGBBAA` for transparency (for example, terminal selection). Titlebar colors require `#RRGGBB`. `--surface-1` is the base surface, `--surface-2` is used for cards, `--surface-3` for dialogs and menus, and `--surface-4` for toasts. Keep text and status indicators readable against their backgrounds. UI and terminal font choices remain separate settings, just as they are for built-in themes.

Each theme can live in its own folder as `theme.json`, or directly in the themes folder as a `.json` file. Local ids are separate from built-in names. If a file is invalid, Tether reports the file and problem in Appearance and continues loading the other themes. If the selected theme is missing or invalid, Tether uses its default palette. Files are limited to 64 KiB, with up to 128 theme files or folders loaded. Themes contain palette data; scripts, arbitrary stylesheets, images, and remote resources are not loaded.

### UI font family

Pick the font used in the sidebar, dialogs, and menus:

| Preset | Notes |
|--------|-------|
| **Default (IBM Plex Sans)** | Tether's identity face |
| **Inter** | Bundled — clean geometric sans |
| **Atkinson Hyperlegible** | Bundled — optimized for readability |
| **System default** | Uses the OS's UI font (Segoe UI on Windows) |

### Interface density

**Comfortable** provides a wider initial sidebar and roomier pane headers. **Compact** reduces sidebar spacing and header height. Density and UI font changes apply when you save; terminal text keeps its independent font size. You can still resize the sidebar manually.

### Compact single-pane bar

Off by default. Also toggleable from **View → Compact Single-Pane Bar**. When using **Single pane** layout, folds the pane header and bottom usage strip into one slim bar along the top of the terminal to reclaim extra vertical lines while keeping model/cost details, Git Changes, Companion Shell, and Find one click away. Multi-pane and Canvas layouts keep full per-pane headers.

### Show subagents in sidebar

On by default. Lists the subagents a Claude Code or Antigravity CLI session (local, SSH or Coder) has started under that session, and the `codex exec` runs a session has launched (on a local session, when Codex lifecycle hooks are tracked and trusted), with their status, model and token use; click one to read its transcript in a panel docked beside the terminals. Turn it off to hide the rows, close that panel and stop Tether reading subagent files and Codex rollout files on this machine and on remote hosts (runs already found on a remote session are kept, so they are back when you turn it on again). Applies when you save. See [Subagents](sessions.md#subagents) and [Codex exec runs](sessions.md#codex-exec-runs).

## Terminal

### Default font size

Sets the default terminal font size (8–32 pixels; default 14). Saving applies it to panes without a **Ctrl+scroll** override. Overrides last for the session's lifetime. **Reset all session font sizes** clears them immediately so every pane uses the saved default. **Ctrl+0** resets whole-window zoom, not terminal font overrides.

### Scrollback buffer

Number of lines of output kept per pane (100&ndash;100,000; default 10,000). Larger values keep more history at the cost of memory per pane. Changes apply to existing panes when you save. Scrollback survives pane rearrangement during the app run; it is not saved across app restarts.

### Terminal font family

Pick from seven presets:

| Preset | Notes |
|--------|-------|
| **Default (Cascadia Code)** | Cascadia Code, with bundled JetBrains Mono and system fallbacks |
| **JetBrains Mono** | Bundled with Tether |
| **Iosevka Fixed** | Bundled — narrow columns for split panes, without ligatures |
| **IBM Plex Mono** | Bundled — companion to Tether's IBM Plex Sans interface |
| **Fira Code** | Must be installed on the OS |
| **Cascadia Code** | Same face as the default, with a plain Consolas fallback stack |
| **Consolas** | Bundled with Windows |

This only affects terminal panes. **Appearance → UI font family** controls the interface font separately. JetBrains Mono, Iosevka Fixed, and IBM Plex Mono work offline without an OS font install. Other faces use system fonts; each preset includes fallback fonts. Theme and font selections are independent.

The **Font preview** updates as you change the font or size, using the selected theme. Compare paths, `0O 1lI`, bold and italic text, box-drawing alignment, and all sixteen ANSI colors before saving. **Save** applies the font and size to sessions; **Cancel** discards the font changes.

### Hide terminal cursor

Hides the xterm.js cursor. On by default to avoid a second cursor in CLIs that draw their own input indicator. Turn it off for plain shells or apps that use the terminal cursor. When on, the cursor shape and blink controls below are disabled.

### Cursor shape & blink

When the xterm.js cursor is visible, pick its shape (block / underline / bar) and whether it blinks.

### Hardware-accelerated terminal renderer (WebGL)

Off by default. Uses xterm.js's WebGL renderer for mounted panes for smoother high-throughput output. Background sessions stay off-DOM with zero GPU contexts. If Chromium resets the GPU process (for example on Windows graphics resets or **Ctrl+Shift+F5** Repair display), Tether automatically disposes the WebGL addon and falls back cleanly to the DOM renderer without losing scrollback.

## Sessions

Launch profiles and default environment variables appear first. CLI defaults and per-tool controls are under **CLI tools**. Expand **Advanced session options** for CLI status hooks.

Pane layout is not a setting in this dialog. Pick **Single pane**, **Up to 2 panes**, **Up to 4 panes**, or **Canvas** from the title bar's **Layout** control; see [split panes](getting-started.md#split-panes).

### CLI hooks

When on, Tether installs an additive entry in your `~/.claude/settings.json` and `~/.codex/config.toml` so Claude/Codex tell Tether directly when a turn finishes or input is needed. This produces more accurate waiting/idle status detection than passive output observation alone. Takes effect on the next Tether launch.

Local CLI hooks require a separate Node.js installation on PATH. Tether checks it at launch and writes its absolute executable path into the hooks. If Node.js is missing or cannot run, Tether removes its old entries, skips installation, and shows one warning; sessions use output-based status detection. Install Node.js and restart Tether to enable hooks. Existing user hooks are preserved. SSH hosts check their own Node.js installation separately.

Claude hooks also observe prompt submission, tool activity and subagent
start/stop events so quiet work stays running, turns that end on an API error,
and the conversation changes made by `/clear` and in-pane `/resume` (the helper
does not run on ordinary startup, compaction or exit). The status helper
forwards only event names, short type codes and identifiers, without prompts,
tool arguments, results or error text. See [session status](sessions.md#session-states)
for how Tether covers endings Claude does not report.
Existing user hooks are preserved. If Claude disables all hooks, an overlay
fails to install, or another integration owns Codex's `notify` command, the
affected CLI uses output-cadence estimates unless its other Tether hooks are
available. Terminal redraws cannot override a received completion or permission
signal.

Tether also adds its own hooks for [Grok Build](sessions.md#grok-build) and
[Antigravity CLI](sessions.md#antigravity-cli) when they are installed, and removes
them when it quits.

SSH environments can extend this to their remote hosts, but only with a second, per-environment opt-in — see [CLI status hooks on remote hosts](environments.md#cli-status-hooks-on-remote-hosts). With the global toggle on and the environment checkbox off, remote sessions stay on cadence-only detection and nothing is written to the host.

### Default environment variables

Key-value pairs applied as the **global defaults** for every new session. Common examples:

- `ANTHROPIC_API_KEY` — for Claude Code
- `OPENAI_API_KEY` — for Codex CLI
- Project-specific tokens, proxy settings, etc.

Every nonempty literal env-var value is encrypted at rest via OS keychain storage, including values with ordinary names such as `CONNECTION_STRING`. Vault references remain references. On upgrade, Tether automatically encrypts legacy plaintext env values, provider tokens, SSH passwords, and secret settings before opening the database. If encryption fails, the original file is preserved and loading fails; Tether does not create a plaintext backup. For best practice, store sensitive values in [Vault](vault.md) and reference them instead.

### Launch profiles

A **launch profile** is a named preset of env vars and CLI flags. Quick-switch between configurations when creating sessions — for example, subscription mode vs. API key mode, or different model settings.

Each profile has:

- **Name** — a descriptive label
- **Environment variables** — key-value pairs specific to this profile
- **CLI flags** — command-line arguments specific to this profile
- **Default** — one profile can be marked as default; it pre-selects in the New Session dialog

When you pick a profile, env vars merge in this order: global defaults → environment → profile → session overrides. CLI flags concatenate in this order: per-tool global defaults → per-tool profile flags → session flags. The launch form lets you disable inherited flags individually.

## CLI tools

Pick the **Default tool**, then choose a tab under **Launch defaults** (Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode or GitHub Copilot CLI) to edit that tool's defaults and flags. The tab of the default tool is marked **default**. The same native launch controls are available in the per-tool launch profile editor under **Sessions**. **Save** applies defaults to future sessions; running sessions keep their launch settings. Use **Manage CLI tools…** for version checks and updates.

### Default CLI tool

**Default tool** is the CLI preselected when you open the New Session dialog. Pick Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode, GitHub Copilot CLI, or Custom. Custom also stores the binary name/path to prefill in the session form.

### Default CLI flags (per tool)

**Launch defaults** are command-line flags appended whenever a session of that CLI tool is launched. Separate presets are available for Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode, and GitHub Copilot CLI. Tick **Common flags**, or type any other flag under **Other flags** and choose **Add flag**. A flag set through a guided field, such as Claude's model, is shown in that field only. Custom binaries accept flags in the New Session dialog; they do not have a preset tab here. Multi-token entries like `--permission-mode plan` are split on whitespace. Entries in `--flag=value` form are kept together. This is not a shell-style quoted-argument parser.

### Claude Code, Grok Build, Antigravity CLI and OpenCode

Claude and Grok have a guided model field; Antigravity has model, reasoning effort (`--effort`), and agent fields, and OpenCode has model (`provider/model`) and agent fields. Enter identifiers supported by the installed CLI, or clear a field to use the CLI's own configuration. Controls update the corresponding native flags and preserve unrelated flags. Incomplete or combined manual presets must be resolved under **Other flags** before guided edits can apply. Tether does not edit these tools' native configuration or request account information. Claude status hooks are controlled under **Sessions → Advanced session options**; usage for every supported CLI remains under **Usage**.

### Codex

#### Launch controls

Choose a default model, reasoning effort or native Codex profile for new Codex sessions. The same controls are available in a Tether launch profile's Codex flags editor. Tether launch profiles and native Codex profiles are separate: the former combines Tether environment/flag defaults, while the latter selects Codex's own profile through `--profile`.

Inspect configuration to load the installed CLI's model and native-profile choices, or enter an identifier manually. Native profiles are discovered from `*.config.toml` files in the Codex home. Ambiguous manual flags are preserved and must be resolved in the flags editor before guided changes can apply. Saving defaults does not change an already-running session.

#### Account and configuration

**Load account usage** requests account-wide Codex statistics and quota windows. This is separate from the local API-equivalent estimates in [Usage & Quota](usage-quota.md). Fields the CLI or account cannot report stay unavailable.

**Inspect configuration** reads selected effective settings from disk, with their source category. Choose global settings or a local Codex session's project context. This is not a running session's complete runtime configuration: launch overrides, native profiles and later CLI changes can differ. Remote project configuration cannot be inspected through the local CLI.

Only selected settings and integration names are displayed. Tether does not expose raw config, credentials, hook commands, server URLs or environment values. Neither action runs automatically when Settings opens.

#### Lifecycle visibility

**Track Codex lifecycle hooks** is an explicit opt-in. It also requires **CLI status hooks** in Sessions and takes effect on the next Tether launch. Tether adds asynchronous observer hooks to the native Codex hooks file while preserving existing valid hooks. Malformed configuration is left untouched.

Review and trust the installed commands using Codex's native `/hooks` flow when prompted. Tether does not bypass that review. Hook events provide session activity, permission waits, compaction and subagent metadata; they do not approve requests, alter tool results or modify terminal output. Missing or unsupported hooks leave their metadata unavailable. Local lifecycle installation does not install these additional hooks on remote hosts.

The same hooks are what let Tether list `codex exec` runs that a local Claude Code session starts through its Bash tool as child rows of that session (see [Codex exec runs](sessions.md#codex-exec-runs)). That needs both this opt-in and Codex trusting Tether's hooks: approve them once through `/hooks` in a Codex session, because `codex exec` silently skips hooks that have not been trusted. Without both, no Codex exec rows are shown for local sessions. SSH and Coder sessions do not use these hooks: their runs are found by the remote reader (see [Codex exec runs](sessions.md#codex-exec-runs)).

#### Quota warning

Set **Codex quota warning** to the percentage remaining at which you want an in-app notification. `0` disables it. **Subscription quota** under Usage must also be enabled. Only fresh successful observations can warn, and the provider reset time prevents repeated warnings across restarts.

### CLI updates

Open **File → CLI Tools…**, or **Settings → CLI tools → Manage CLI tools…**, to check
versions and update **Claude Code**, **Codex CLI**, **Grok Build**, **Antigravity CLI**, or **OpenCode**. Choose the local
machine, an SSH environment, or a Coder workspace. A session's **Check / update CLI…**
menu action preselects its launch environment, including PATH and CLI home variables.

Review the **Update command** beside the action buttons. The output pane comes into
view when you start a check or update. **Check version** shows the executable path and
installed version. **Update** runs `claude update`, `codex update`, `grok update`,
`agy update`, or `opencode upgrade`, then
runs the version check again. Native output and interactive prompts appear unchanged.
Output tabs retain the executable path, version before, updater output, and version
after separately, including on Windows where starting a command can clear its screen.

Choose the update method that matches your installation. Older npm-installed Codex
releases without `codex update` can use the npm option. Claude installations managed
by Homebrew or WinGet need their package-manager option; `claude update` can report
up to date without upgrading these installations. Tether does not infer the install
method from terminal output or change the CLI's configuration. Tool updaters use
existing settings; package-manager options use the indicated package or channel.

Updates affect the selected installation and may apply to multiple conversations.
Existing sessions keep running. Restart or resume them when ready to use the new
version. On Windows, an updater can fail if a running session locks the executable;
stop affected sessions and retry. **Cancel**, closing the dialog, or closing Tether
stops the maintenance terminal. Interrupted updates may need to be retried.

Maintenance terminals are temporary: they are not saved as conversations and do not
install Tether status hooks or contribute session usage statistics.

## Notifications

Tether can post OS desktop notifications when a session changes state, and it can also POST a generic outbound webhook to an HTTP endpoint you control. Desktop notifications and webhooks have separate trigger toggles.

| Trigger | When it fires |
|---------|---------------|
| **Needs you** | The CLI cannot go on without you: a permission prompt, a question, a sign-in or an error |
| **Finishes** | The CLI ends its turn. Turn this off to hear only about sessions that are stuck without you. Not sent when you interrupt a turn. When the CLI doesn't report its status, a few seconds of silence count as finished |
| **Idle** | The session has been silent past the idle timeout |
| **Unexpected exit / Dead** | The CLI exits with a non-zero code and the session state becomes `dead`. Clean exits (`stopped`) stay quiet |
| **Terminal bell** | The CLI emits an ASCII BEL (`\x07`). Coalesced so a noisy session won't spam your notification center |
| **Suppress while focused** | When on, notifications are hidden while Tether's window has focus (the sidebar already tells you) |

### Taskbar badge and sound chimes

These quieter cues stay independent of OS desktop notifications, so you can turn OS toasts off and still know when a session needs you.

| Control | What it does |
|---------|--------------|
| **Show attention badge on taskbar icon** | On Windows, draws an amber **!** overlay on the taskbar icon while any session needs you, or a blue **✓** overlay when unseen work has finished. Clears once you view the session |
| **Play a soft chime when a session needs you** | Plays a gentle two-note chime when a session enters a blocked state (permission, question, sign-in, or error). Includes a **Test** button |
| **Play a soft chime when a session finishes** | Plays a softer single tone when a session finishes its turn. Includes a **Test** button |

Sound chimes respect per-session mute, parked sessions, and **Suppress while focused** above.

The webhook has one **waiting** trigger for both of the first two rows. Its `waitingReason` tells them apart: `permission`, `question`, `auth`, `error`, `done`, or `idle` at an empty prompt.

The generic webhook is disabled while its URL is blank. When enabled, Tether sends fire-and-forget JSON with the event name, timestamp, and session metadata: id, label, working directory, state, CLI tool, environment id/name when available, and waiting reason when available. It does not include PTY output, environment variables, CLI args, tokens, or secrets. Only `http://` and `https://` URLs are used, and endpoint URLs are not written to logs because they may contain tokens.

Configure the optional **Webhook token** separately instead of embedding credentials in the endpoint URL. Tether sends it as a Bearer token and stores it encrypted with the OS keychain; it is sent only to HTTPS endpoints or loopback HTTP addresses, and saving it fails rather than falling back to plaintext when the keychain is unavailable.

Right-click a session in the sidebar and choose [**Mute notifications**](sessions.md#muting-notifications) to silence its desktop alerts and webhook posts. Choose [**Park session**](sessions.md#parking-a-session) to also skip it in the waiting queue and Pip reminders.

## Shortcuts

App actions in [Keyboard Shortcuts](keyboard-shortcuts.md) are remappable here. Click a shortcut row, press the new chord, and it's saved immediately. Reserved chords such as **Ctrl+C** require confirmation. A bound shortcut is not sent to the CLI; choose **Unbind** to let the CLI have that key. Terminal clipboard and mouse gestures are separate from this editor. Click **Reset all** to restore defaults.

## Integrations

### Vault

Configure HashiCorp Vault KV v2 with browser-based OIDC login. Tether caches the login token encrypted with the OS keychain. Env-var values can use `vault://mount/path/to/secret#key` references. See [Vault](vault.md) for setup, token expiry, and migration.

### Git providers

Register GitHub, Azure DevOps, and Gitea credentials so the **Clone** and **New folder** tabs in New Session can browse your repos and create new ones. See [Git Providers](git-providers.md).

### SSH known hosts

Manage host keys captured during SSH first-connect (TOFU). Remove an entry to force re-verification on the next connect.

### Diagnostics export

Open **About → Export diagnostics for support** to create a zip containing a scrubbed copy of `data.json`, rotated logs, and a version/OS manifest. Credentials, encrypted secrets, saved launch-setting snapshots, and all literal environment values are redacted; Vault references and variable names are preserved. Malformed environment JSON is redacted too. Log scrubbing removes recognized credential patterns. The export is in About, not a control in this settings section.

## Usage

### Tracking

Usage is read from local Claude Code, Codex CLI, and Antigravity transcripts, local and remote Grok Build usage files, Claude/Codex/Antigravity sessions launched through SSH or Coder, and the supported local Crush database reader attributed to OpenCode. See [Usage & Quota](usage-quota.md#how-it-works) for coverage and limitations. These display controls do not stop usage collection:

- **Show per-session cost strip below terminal** — on by default.
- **Show global usage in sidebar** — on by default.
- **Show per-CLI tool breakdown in usage footer** — off by default; available when global usage is shown.

There is no manual resync or usage-collection toggle in Settings.

Claude, Codex, Antigravity, and Grok Build sessions on SSH and Coder also feed these totals. Remote
collection is independent of CLI status hooks. See [SSH and Coder usage](usage-quota.md#ssh-and-coder-sessions)
for host requirements, sudo behavior, and the **Last collected** indicator.

### Budget guardrails

Set **Daily budget warning (USD)** or **Weekly budget warning (USD)** to a positive dollar amount to enable local warning guardrails. Blank or `0` disables a guardrail.

When the current UTC day or Monday-Sunday UTC ISO week crosses its threshold, Tether shows one in-app warning for that period and turns the global usage footer amber while crossed.

Set **Codex quota warning (% remaining)** to receive an in-app notification when a fresh Codex quota window reports that much quota remaining or less. The warning is keyed to the provider's reset time, so a restart does not repeat the same low-quota warning.

### History dialog

Click the global usage footer to open usage history with project, environment, CLI, model and date filters, a period comparison, daily trend and expandable session ledger. See [Usage & Quota](usage-quota.md#usage-history-dialog).

### Export

Two buttons here — **Export as CSV…** and **Export as JSON…**. CSV is one row per session with totals (RFC 4180 quoted); JSON includes the full per-model breakdown, daily rollups, and Tether version. See [Usage & Quota](usage-quota.md#export).

### Subscription quota

**Show usage quota in sidebar** is on by default. Tether can poll subscription quota and show the remaining budget in the sidebar footer. Claude quota reads Claude Code's saved access token without refreshing or modifying its sign-in, and shows as paused until Claude Code refreshes an expired token. Codex quota uses the supported Codex app-server interface instead of reading local auth tokens directly. Grok quota uses `grok usage --json`. Disable here if you're on metered API billing instead. See [Usage & Quota](usage-quota.md#quota-tracking).

## Sidebar panels

Turn the GIF panel and Pip on from the **View** menu. The GIF panel's options are in the panel itself. Pip's are in **Settings → Pip**, which the gear button in Pip's header opens. Both save immediately.

### GIF panel

Choose **View → GIF Panel** to show an optional animated-image viewer above the sidebar footers, then **Add GIF folder** to select local folders. This is Tether's native version of GIF Panel for VS Code; installing the VS Code extension is not required.

- Use **Previous**, **Next**, or **Shuffle** to change images. **Rotate** starts automatic shuffling; **Pause** stops changing images (the current GIF keeps animating).
- **Folders & options** lets you add or remove folders, include subfolders, choose **Fit panel** or **Original** size, and set a rotation interval from 1 to 60 seconds. Original-size images can be scrolled when they exceed the viewer.
- Settings save immediately. Tether remembers the selected image, folders, panel visibility, collapse state, size mode, and rotation preference across launches.
- Click the panel heading to collapse it, or **Hide GIF panel** to remove it from the sidebar. Reopen it from **View → GIF Panel**. Collapsing the panel, hiding the sidebar, or minimizing the window stops image loading and rotation until it is visible again.
- With the system's reduced-motion preference enabled, images stay unloaded until you choose **Play GIFs**. **Stop animations** in the options restores that behavior.

GIF, APNG, and WebP files are supported. Folders refresh every 30 seconds while the panel is visible; **Rescan** refreshes immediately. Images over 50 MB, empty files, and linked files or subfolders are skipped or rejected. Scans stop at 2,000 images, 20,000 directory entries, or 32 folder levels; choose smaller folders if a limit is reached. Missing folders and unreadable images show a message in the panel.

The panel is off by default and ships without media. Files stay on your computer; folders belong to the machine running Tether, including when your terminal sessions use SSH or Coder. The panel does not affect terminal output, session status, or CLI input.

### Pip sidebar pet

Choose **View → Pip Sidebar Pet** to invite Pip into the sidebar. Pip is a small cable gremlin with a terminal face, a linked-cable badge, and a looped tether tail. Its colors follow your Tether theme. It is off by default and can live alongside the GIF panel. **Show Pip in the sidebar** in **Settings → Pip** is the same switch.

- Pip follows your focused session in single, split, and Canvas layouts and ignores parked sessions. It reacts to starting or working agents, input and permission waits, idle sessions, stopped sessions, and sessions that ended unexpectedly. A ready-for-input reaction means the agent is waiting for you. Check the terminal for the outcome of a task or test.
- When a turn Pip watched from its start runs five minutes or longer, the ready reaction mentions how long it took. Pip also notices when the focused Claude or Codex session starts its first subagent or `codex exec` run; this follows **Show subagents in sidebar**, and OpenCode sessions have no child rows to notice.
- When another session is waiting, the **waiting** button switches to it, prioritizing permission prompts. The button stays in the header while the panel is collapsed. While any session is blocked on a permission prompt, Pip stays alert until it is answered. Switching sessions quickly can make Pip dizzy. Click Pip, or focus it and press **Enter** or **Space**, to pet it.
- Pip perks up and taps a tiny keyboard while you type in the focused terminal. Pressing **Enter** gets an occasional reaction; this signals a keypress, not proof that the CLI accepted a prompt. Keys, pasted text, and composed text count as typing; focus changes, mouse movement, and the terminal's own replies do not. Draft text is never collected for this animation.
- **Quiet**, in Pip's header and in **Settings → Pip**, keeps the expressions and silences local and AI comments. **Settings → Pip** also lets you choose **Dry little gremlin** or **Cozy companion**, and turn ambient motion off. Your system's reduced-motion preference also stops animations and cursor tracking.
- Routine comments appear at most once every 25 seconds. A session becoming ready or stopping can replace a routine comment, and a permission prompt or another session needing you always gets one. A comment stays for 12 seconds, or until what it describes is no longer true, then returns to a greeting. Petting gets an immediate response.
- After 90 seconds without mouse, keyboard, or scroll activity in Tether, Pip takes a nap. Using the app wakes it, and so does a session that needs you. Pip does not nap while a permission prompt is pending.
- Screen readers announce only comments about a session that needs you: a permission prompt, or another session waiting. Other comments, including AI quips, stay visible and silent.
- **Operational nudges** in **Settings → Pip** is off by default. When on, Pip comments once when Vault sign-in is within 30 minutes of expiring, a Claude or Codex quota window passes 90%, a daily or weekly usage budget is crossed, or a Tether update is available. Each occurrence is mentioned once per launch, a nudge waits for the current comment to end, and several quota windows over the mark share one comment. Every nudge repeats an indicator the sidebar already shows; Pip is never the only place a warning appears. Nudges are local lines and are never sent to an AI quip backend. With **Quiet** on, Pip changes expression without the comment.
- Preferences save immediately and persist across launches. Click **Pip** to collapse the panel, or **Hide Pip** to remove it. Reopen it from **View → Pip Sidebar Pet**. Collapsing it, hiding the sidebar, or minimizing the window suspends its timers and cursor tracking; reopening it does not replay missed reactions.

Local reactions use session labels, focus, status metadata, and a text-free typing signal. They make no model or network requests and work with local, SSH, and Coder sessions. How accurately Pip reacts depends on that session's status detection. Pip never parses or alters terminal output.

#### Optional AI quips

- Choose a **Backend** under **AI quips** in **Settings → Pip** to get occasional generated comments: **Codex (ChatGPT sign-in)** uses your local Codex CLI, and **Claude (Claude subscription)** uses your local Claude Code. Either way the quip uses that subscription's allowance; API-key, proxy, and cloud-provider sign-ins are not used for Pip. **Off** keeps local quips only and remembers your last backend. AI quips are off by default. OpenCode is not supported as a quip backend, because `opencode run` gives no error and never exits when a model call fails.
- The backend is always your explicit choice, not the focused session's CLI, because it decides which company receives the request. When you pick one, a status line shows its sign-in and model, or why it cannot be used. **Try a quip** asks for one immediately and shows the line, or the reason none came back, beside the button; it skips the gap between quips but counts toward the hourly limit. It needs Pip shown, expanded, and not on Quiet.
- With Codex, Pip selects **GPT-6 Luna**, or **GPT-5.6 Luna** if the current model is absent from the installed CLI's catalog, with the lowest supported reasoning effort and standard speed. With Claude, Pip uses **Claude Haiku** at low effort and accepts a reply only if it was a single Haiku turn. Neither backend silently falls back to a larger model. If sign-in, model access, or the connection is unavailable, local quips continue.
- Pip can ask for a quip when the focused session starts working, waits for input or a permission, finishes a turn (including a long one), or stops; when another session needs you; when you press **Enter**; and when it gets dizzy. Crashes, helpers joining, and operational nudges keep local lines.
- Requests are limited to one every two minutes and twelve attempts per hour by default, including failures. **Quips per hour** (up to 2 to 30) and **Shortest gap between quips** (30 seconds to 30 minutes) change both limits. Tether enforces them outside the window, so a reload does not reset them, and a moment over a limit gets a local line instead. A moment that ends within a fraction of a second, before its request is sent, does not count. Each request is a fresh, temporary conversation. Quiet, collapse, hide, and minimize cancel pending requests; missed events are not replayed.
- While a quip is on its way, the local line stays up rather than expiring under it. A quip that arrives gets its own 12 seconds; if none arrives, the local line keeps the rest of its time. A newer comment, or the end of what the line describes, discards a reply that is still pending.
- By default Pip supplies only the event (for example, an input wait or Enter press) and chosen personality. Session labels, project paths, draft text, and terminal output are excluded from that context. Both backends run in Tether's neutral app directory rather than your project. Codex uses a temporary conversation with tools, hooks, apps, plugins, and MCP servers off. Claude runs one prompt with no tools, no MCP servers or skills, and none of your user, project, or local settings, so no hooks run (Tether's included); it saves no session, so nothing is added to your Claude history. Claude Code adds its own environment context, including your account email and that neutral folder.
- Separately enable **Share submitted prompts** for specific jokes. Pip reads up to 400 characters of the latest available prompt submitted within the past five minutes from an already-attributed **local Claude or Codex transcript**, or from a **local OpenCode session's** own database, opened read-only, when native OpenCode usage has attributed that session. For OpenCode, only the text you typed counts: OpenCode's own reminders, attached files, and tool output are skipped. SSH and Coder sessions, Copilot, and Custom CLIs use activity only. Common credentials are scrubbed, but arbitrary private text may remain; enabling this sends that excerpt to the backend's company: OpenAI for Codex, Anthropic for Claude. Choosing another backend turns sharing off, so consent always names the current recipient. Pip does not collect draft keystrokes or inspect project files. Tether does not save excerpts or generated comments. Quips are not counted in Tether's usage totals: Codex quips are temporary conversations and Claude quips save no transcript.

## Data Storage

Tether stores its configuration and session data in a JSON file:

```
{userData}/data.json
```

Where `{userData}` is your OS user data directory (`%APPDATA%/Tether` on Windows). The file contains configuration, session metadata, saved workspace/layout, launch profiles, usage summaries, recent project locations, provider configs, and SSH known-hosts entries. Provider tokens, SSH passwords, secret-bearing settings, and all literal env-var values are encrypted at rest; Vault references remain references. Writes are atomic (tmp file → fsync → rename) and retry on transient file locks. CLI transcripts remain in the CLI's own storage.

Pricing data is cached at `{userData}/litellm-prices.json`, refreshed at most once a day from `raw.githubusercontent.com`. If you're on a locked-down network, see the project README for the full list of outbound destinations.
