> [!WARNING]
> **Next will have bugs. Use it at your own risk.** This is an experimental build of work in progress, not a beta and not a supported release. Features can change, break or be removed. For everyday work, use [the latest stable release](https://github.com/maxthomas95/tether/releases/latest).

## What is being tried

- **Always-on sessions:** keep a session running whenever Tether is open. It starts in the background, restarts after a crash and has an **Always on** badge under its environment in the sidebar. Claude Code sessions can also take messages from your other Claude Code sessions. Check **Always on** in New session to try it.
- **Sessions that outlive Tether:** check **Keep running after Tether closes** in New session, and Claude Code goes on working on this PC, over SSH or in a Coder workspace when you close Tether or lose the connection. The session is back when you open Tether again. It doesn't survive a restart of its machine, and it can't have environment variables.
- **Session groups:** put sessions in groups you name, whatever folder they run in, for example several SSH sessions that all start in `~`. Right-click a session and choose **Move to group…** to try it.
- **Screenshots and files:** press **Ctrl+V** to paste a screenshot into a session, or drop files on it. For SSH and Coder sessions Tether copies the file to that machine first and pastes the path it has there.
- **Exact status:** Claude Code, Codex and Antigravity now tell Tether themselves when they work, need a permission, ask a question or finish, on this PC and over SSH, without hooks. Notifications for "needs you" and "finished" have their own switches in **Settings → Notifications**.
- **Finished or needs you:** the sidebar tells them apart, shows how long each session has been in its state, and keeps quiet sessions quiet. Click the pill beside **Settings** for a **While you were away** list. Sessions in your home folder no longer sit under a `~` heading.
- **Go anywhere with Ctrl+P:** type a session, a command, or a folder you used before. Pressing Enter on a folder starts a session with the settings you used there last time.
- **Previous session with Ctrl+Tab:** toggle back and forth between your two most recently focused sessions (remappable in **Settings → Shortcuts** and available in the **Session** menu).
- **Taskbar badge and soft chimes:** on Windows, Tether's taskbar icon shows an amber **!** when a session needs you or a blue **✓** when unseen work finishes. Optional gentle chimes in **Settings → Notifications** (with **Test** buttons) work even with Windows desktop notifications turned off.
- **API price-list health and manual refresh:** if fetching updated API pricing fails or the cached table goes stale, **Usage history** and session details show why and offer a **Refresh prices** button to retry right away.
- **Folders on SSH machines:** New session lists the folders on the machine and the ones you used there before, so you don't have to type the path.
- **A color per machine:** a small mark in the sidebar and a line on top of each terminal. Change it by editing the environment.
- **Smaller usage block:** one line per provider at the bottom of the sidebar. Click it for the details.
- **Grok Build:** run xAI's `grok` CLI as a built-in tool, with resume, history, status and updates. Sessions show token usage and an API-equivalent cost, including on SSH and Coder, and the sidebar can show the Grok plan limit. It needs Grok Build 2.x and your own Grok sign-in. Pick **Grok Build** as the CLI tool in New session to try it.
- **Antigravity CLI (Gemini):** run Google's `agy`, which replaced Gemini CLI for personal accounts, with resume, history, status, updates, guided `--effort` launch settings, local and remote (SSH/Coder) token/subagent usage tracking (marking unlisted models **unpriced** instead of guessing fallback rates), local and remote child-agent rows and transcript viewer (remote child agents need Node.js 22.5+), last-reply previews, and official `agy usage` quota limits in the sidebar footer. It needs your own Google sign-in. Pick **Antigravity CLI** as the CLI tool in New session to try it.
- **Unified remote helper & remote Claude subagent usage:** SSH hosts and Coder workspaces now share one resident Node.js reader across usage, subagents, `codex exec`, and health checks (halving connections and `sudo` logins), and remote Claude subagent tokens now count toward their parent session's usage just like local sessions.
- **On-demand Test environment:** choose **Test environment…** from any environment's **⋯** menu to check reachability, latency, Node.js/`node:sqlite`, Git, and installed CLI versions on demand without background polling or auto-starting stopped Coder workspaces.
- **Docked Git Changes drawer:** click **±** in any pane header (or **Session → Git Changes**) to inspect **Since launch** or **Working tree** diffs locally and over SSH/Coder in a tabbed right drawer shared with the subagent viewer.
- **Companion utility shell ("Pop a shell here"):** click **`>_`** in any live pane header to open a docked bottom shell in the session's folder, machine, and resolved env without cluttering the sidebar.
- **Cross-CLI handoff:** choose **Hand off to another CLI…** to launch another CLI in the same folder or a sibling local worktree with an opt-in context prompt (git status, diff stat, last reply, note) pasted ready for Enter.
- **One-shot Send Once:** choose **Session → Send Once to Selected Sessions…** to fan out a single prompt with automatic guardrails disabling permission-blocked, waiting-for-question, parked, and stopped sessions.
- **Cross-CLI history search (`?` in Ctrl+P):** prefix a **Ctrl+P** query with `?` to search local Claude Code, Codex CLI, and Antigravity CLI transcripts with CLI filter chips, `Enter` to resume, and `Shift+Enter` for a read-only preview.
- **Streamlined New Session dialog:** Environment and CLI sit side-by-side at the top, while Behavior (Worktree, Always on, Keep running) and Overrides & Profile fold into collapsible disclosure rows with live summary badges.
- **Compact single-pane bar:** turn on **View → Compact Single-Pane Bar** (or **Settings → Appearance**) to fold the top header and bottom usage strip into one slim bar in 1-pane mode, reclaiming extra terminal rows.
- **OSC 133 prompt-jump & scrollbar ticks:** press **Ctrl+Shift+↑ / ↓** (remappable) to jump between prompts in shells and CLIs that emit `OSC 133`, with subtle overview ticks along the scrollbar (red ticks for non-zero exit codes).
- **Optional WebGL terminal renderer:** opt in under **Settings → Terminal** for WebGL rendering on visible panes (zero GPU contexts for background sessions) with automatic DOM fallback on GPU context loss or Display Repair.
- **Separate `usage-cache.json` storage:** historical usage summaries now migrate automatically out of `data.json` into atomic `usage-cache.json`, keeping `data.json` small and routine workspace/config saves fast.

Next is built on the 1.0 release candidate. It has the fixes that were on `main` when it was built, plus the features above, which are planned for 1.1 at the earliest.

## Installing

1. Quit Tether. That stops running terminals.
2. Run the `Setup.exe` below. It replaces your copy of Tether and keeps your settings. Tether saves a copy of them as `data.before-next-<version>.json` the first time each Next build runs.
3. Choose **Settings → General → Update channel → Next** to hear about newer Next builds.

**To go back,** change the update channel, uninstall Tether in Windows Settings, then install the version you want. Uninstalling keeps your settings, but older versions drop anything only Next understands, such as always-on sessions, which group a session is in and how you last started each folder. Sessions that keep running go on until you stop them: do that before going back, or run `claude agents` to find them.

Builds are unsigned, so Windows may show a warning. Compare your download with `SHA256SUMS`.
