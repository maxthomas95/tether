# Getting Started

Tether is a desktop session multiplexer for Claude Code, Codex CLI, GitHub Copilot CLI, OpenCode, and any custom shell binary. It gives you one window to drive many agent sessions across local, SSH, and Coder workspace environments — preserving the exact native terminal experience by piping the raw PTY straight into xterm.js.

## Installing on Windows

Download the stable Windows installer or portable zip from [GitHub Releases](https://github.com/maxthomas95/tether/releases/latest). Extract a portable build before running `Tether.exe`. Builds are currently unsigned. Install and sign in to your chosen CLI separately; Tether includes its desktop runtime. Optional local hooks also need standalone Node.js on PATH.

Run Setup as your normal Windows user. Choose an empty folder on a local drive or accept `%LOCALAPPDATA%\Programs\Tether`. You can add a desktop shortcut. The Start menu shortcut supports Windows notifications.

**Upgrading an older installation**

Finish active work and quit Tether, including any portable copy. Quitting stops running terminals. Run the new installer directly. It lets you choose a folder and verifies the new app before it removes matching files from the previous installation. Your settings, saved workspace and connections stay under `%APPDATA%\Tether`. The ZIP uses that same profile.

If cleanup is interrupted, close Tether and run the new installer again. Leave the old uninstaller alone. Setup preserves unrecognized files and may leave logs in the old folder. Setup moves taskbar pins of the old installation to the new copy, and running it again repairs a pin left by an earlier update. If a pin still fails, unpin it and pin Tether again from Start.

Later updates reuse your chosen folder. To change drives again, uninstall Tether from Windows Settings and reinstall it in a new empty folder. Your profile is kept.

## Installing on Linux (experimental)

Linux x64 packages are experimental and unsigned, and are not yet published on the Releases page. To build them, run `npm ci` and then `npm run make` on a Linux machine with `fakeroot` and `rpm` installed. The `.deb`, `.rpm` and `.zip` files land under `out/make/`. Install the `.deb` or `.rpm` with your package manager. It adds Tether to your desktop's application menu as **Tether**.

Tether encrypts saved credentials and each session's launch settings with your desktop keyring, so a Secret Service keyring (GNOME Keyring or KWallet) must be running and unlocked. Without one, Tether cannot create sessions. Your settings, saved workspace and connections live under `~/.config/Tether`.

The `.deb` and `.rpm` packages set up Chromium's sandbox helper for you. If you run the `.zip` build on a distribution that restricts unprivileged user namespaces, make its `chrome-sandbox` file owned by root with mode `4755`. Do not run Tether with `--no-sandbox`.

SSH agent authentication needs `SSH_AUTH_SOCK`. An app started from the desktop menu sees it only when your desktop session exports it. See [Environments](environments.md#ssh).

## First Launch

The Setup Wizard runs on first launch and walks you through:

1. **Welcome** — introduction and launch option.
2. **Projects root** — a parent directory Tether uses when cloning new projects and creating folders. You can change this later from **New Session**.
3. **Theme** — visual theme selection (Catppuccin, Brass, Tether, etc.).
4. **Vault** — optional HashiCorp Vault configuration, login, and plaintext-secret migration.
5. **Environment and CLI** — Local is ready automatically; you can also add SSH or Coder and choose the default CLI tool for new sessions.
6. **CLI status hooks** — opt-in for higher-fidelity session status detection via Claude Code and Codex CLI integration.
7. **Notifications** — configure desktop notifications and session muting preferences.
8. **Git provider** — optional GitHub, Azure DevOps, or Gitea credentials for repo browse, clone, and remote-create.
9. **Ready** — setup complete; start using Tether.

The wizard checks installation status for the built-in CLI tools. Custom binaries can be configured when creating a session.

The wizard only marks setup complete when you click **Skip Setup**, **Start Using Tether**, or **Create First Session**. Closing it with **Esc** or **X** just dismisses it for this app run.

## Creating Your First Session

In Setup, Settings, and the session and environment dialogs, field labels are linked to their controls for screen readers. Click a field label to focus its input or select, and use **Tab** to move between controls.

1. Click **New session** in the sidebar, or press **Ctrl+N**
2. Choose how to start:
   - **Existing directory** — browse to or paste a working directory. If it's a git repo, you can optionally create a **git worktree** for the session (see [Sessions](sessions.md#git-worktrees-local-only)).
   - **Clone** — clone a repo from GitHub / Azure DevOps / Gitea (see [Git Providers](git-providers.md))
   - **New folder** — create an empty folder under your repos root, optionally `git init` and provision an empty remote (see [Git Providers](git-providers.md#new-folder))
3. Pick an [environment](environments.md) (Local, SSH, or Coder)
4. Pick a CLI tool (Claude Code, Codex CLI, GitHub Copilot CLI, OpenCode, or a custom binary)
5. Optionally set a label, [launch profile](settings.md#launch-profiles), env vars, or CLI flags
6. Click **Create session**

The session launches in a new pane and the CLI takes over from there.

## Returning to a Project

When no panes are open, the home screen shows up to six recent local or SSH project locations. Choosing one opens the launch form with its environment and directory filled in. You can change the suggestion, start a new session, or use **Resume conversation** for supported local tools. Coder workspaces continue to use **Open Coder workspace**.

Recent locations are stored locally as directory paths and environment IDs; they contain no flags, environment variables, or transcript content. Projects belonging to a removed environment are hidden.

Click the **×** beside a recent project to remove its shortcut. Removal is saved across app restarts and workspace restores; it does not delete files, conversations, or sessions. Starting a new session there through the launch form adds the project back to the list. The same directory on another environment keeps its own shortcut.

The returning-project screen includes a slowly spinning ASCII Tether logo. Use the pause button beneath it to stop the animation. If your system prefers reduced motion, the logo stays still automatically.

For repeatable multi-session setups, choose **File → Workspaces…** after arranging your sessions. Save the current workspace as a recipe, then open it later to start fresh sessions with the same directories, environments, CLI tools, and layout. You can edit paths and remap environments before opening, and opening a recipe does not stop any sessions already running.

## The Interface

### Sidebar

For an optional local GIF viewer, choose **View → GIF Panel**, then **Add GIF folder**. It supports GIF, APNG, and WebP collections with shuffle and rotation controls. See [GIF panel settings](settings.md#gif-panel).

The left sidebar groups sessions by environment and then by working directory. Use **New session** at the top, the **+** beside **Environments** to add a connection, and **Settings** at the bottom. The title bar's **Find session** button opens the same switcher as **Ctrl+P** and displays your remapped shortcut if you change it.

Each session row shows:

- A **status dot** — green (running), amber (waiting on you), gray (idle), dim gray (stopped cleanly), red (failed)
- The **CLI badge and readable state**, with the shared path available on the repo group and row tooltip
- The **label** (auto-named from the directory, or rename inline by double-clicking)
- A **pane badge** when the session is currently mounted in a split pane
- A **🔕 badge** when notifications are muted for that session
- A **↻ badge** for verified local history, **↻?** for an unverified remote request or **Fresh** for a local fallback (optional — see [Settings](settings.md#session-restore))

Press **F2** on a session or group header to rename it. Managed worktrees show the source project name and a worktree marker. Hover the group header for its checkout path. Drag sessions to reorder them inside a group, and drag repo-group or environment headers to reorder those. Right-click a group header for **bulk actions** or a session to stop, duplicate, remove or mute it. Collapse groups with the chevron. Resize the sidebar by dragging its edge, or focus that edge and press **Left** or **Right** (180 to 400 px). Tether remembers the width you choose. Hide the sidebar with **Ctrl+B**.

To keep a terminal open for later without reminders, right-click it and choose [**Park session**](sessions.md#parking-a-session). It stays in the same group with a **Parked** label. You can read it any time. Choose **Unpark session** to bring back reminders.

Along the bottom of the sidebar, from top to bottom:

- The [GIF panel](settings.md#gif-panel) and [Pip](settings.md#pip-sidebar-pet), when you have turned them on from the **View** menu
- Today's [cost and 7-day usage sparkline](usage-quota.md#global-usage-footer)
- [Subscription quota](usage-quota.md#quota-tracking) status (if you've enabled it)
- [Vault](vault.md) auth and expiry status
- A **waiting** pill with the number of sessions waiting on you (click it to jump to the next one; see [Attention queue](sessions.md#attention-queue)), beside the **Settings** button

### Terminal Panel

The main area displays the active session. It's a real terminal emulator (xterm.js — the same one VS Code uses). Output flows through byte-for-byte; Tether does not parse or rewrite what the CLI prints. State detection is a passive side-channel.

- Click a session in the sidebar to switch to it
- **Ctrl+1** through **Ctrl+9** — switch to the first through ninth session in sidebar order
- **Ctrl+ArrowDown** / **Ctrl+ArrowUp** — focus the next / previous pane in layout order
- **Ctrl+scroll** on the terminal — change terminal font size
- **Ctrl+=** / **Ctrl+-** — zoom the whole window (UI + terminal together)
- **Ctrl-click** a printed HTTP or HTTPS URL — opens in your system browser, including local development links. URLs containing a username or password are rejected.

### Split Panes

The title bar's **Layout** control switches between a single pane and a maximum of two or four panes. Lowering the limit keeps sessions running in the sidebar; raising it allows additional sessions to be opened in splits. Layouts use equal splits, so three visible sessions occupy a four-slot layout. Click **Choose a session** in an empty slot to open the switcher.

Drag a session from the sidebar onto the edge of the terminal area to view two or more side-by-side. Drop zones light up as you drag:

- **Left / Right** — horizontal split
- **Top / Bottom** — vertical split
- **Center** — replace the current pane

Once split, use **Alt+Arrow** to focus the neighboring pane (un-maximizing if needed) and **Alt+Shift+Arrow** to swap the focused pane's session with its neighbor. If a session inside a pane dies, an in-pane overlay offers **Restart in this pane** or **Close pane** so the layout survives.

You can also **broadcast input** to multiple panes at once — toggle targets from the pane header. See [Sessions](sessions.md#broadcast-input).

### Canvas

Choose **Canvas** in the title bar's **Layout** control, or toggle **View → Canvas Mode**. Your sessions appear as independently resizable panels on a larger workspace. Click inside a terminal to focus it and type; the focused panel has an accent border.

Drag panel headers to move them, drag edges or corners to resize, and drag empty space to pan. **Arrange panels** resizes and places the panels in a grid using the available space. You can display more than four panels; when they no longer fit at a usable size, pan to reach the others. **Go to focused** brings the selected panel back into view.

Maximize a panel from its header, then restore it to return to the same arrangement. Choose a single or split layout to leave Canvas; switching back keeps the canvas arrangement. See [Sessions](sessions.md#canvas-workspace) for adding panels and workspace restore.

### Notifications

Tether can post OS notifications or generic outbound webhooks when a session goes waiting, idle, rings the terminal bell, or dies unexpectedly. Configure triggers in [Settings](settings.md#notifications), and mute individual sessions from their right-click menu.

## If the window stops updating

Sometimes the window stays on one frame while Tether keeps running: clicks and shortcuts seem to do nothing, and resizing does not redraw it. This has happened after Windows' desktop compositor (`dwm.exe`) crashed and restarted, which left Tether's graphics process no longer drawing. Your sessions are not affected and keep running behind the frozen frame.

To redraw the window without ending any session, do one of these:

- Press **Ctrl+Shift+F5** in the Tether window. It works even though nothing on screen changes.
- Right-click Tether's taskbar icon and choose **Repair display** (installed Windows builds).
- Choose **View → Repair Display** while the window still responds.

Tether restarts only its graphics (GPU) process, which Chromium replaces at once. Repairs must be at least 30 seconds apart, with at most 3 per launch. Repeated GPU restarts can make Chromium switch to software rendering and, eventually, close the app, which would end every session. Quitting Tether also clears a frozen window, but it ends your sessions.

## Next Steps

- [Sessions](sessions.md) — lifecycle, states, multi-CLI, bulk actions
- [Environments](environments.md) — Local / SSH / Coder setup
- [Git Providers](git-providers.md) — GitHub / Azure DevOps / Gitea cloning and remote-create
- [Vault](vault.md) — HashiCorp Vault for secrets
- [Usage & Quota](usage-quota.md) — cost tracking, history, subscription quota
- [Keyboard Shortcuts](keyboard-shortcuts.md) — full shortcut reference (now user-remappable)
- [Settings](settings.md) — themes, env vars, CLI flags, keybindings, integrations
