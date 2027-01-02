# Sessions

A **session** in Tether is a running CLI process in a specific directory and environment. You can have many sessions open at once, each with its own terminal. Tether is a "dumb pipe" — the PTY stream flows byte-for-byte into the terminal; nothing is parsed, rewritten, or intercepted.

The optional **[Pip sidebar pet](settings.md#pip-sidebar-pet)** follows the focused session, reacts to its status, and taps a tiny keyboard while you type. Enable it from **View → Pip Sidebar Pet**. Its **waiting** button opens another session that needs input, with permission prompts first. Optional AI quips and submitted-prompt sharing have separate controls in **Settings → Pip**, using your Codex or Claude sign-in.

## Creating Sessions

On Windows, npm-installed CLI tools use their Windows command shim (for example,
`codex.cmd`), even when npm also installs an extensionless Unix script beside it.

Click **+ New session** or press **Ctrl+N**. The dialog has three tabs for picking a working directory:

- **Existing directory** — browse to or paste a path you already use
- **Clone** — clone a remote repo via a configured Git provider (see [Git Providers](git-providers.md))
- **New folder** — create an empty folder under your repos root, optionally `git init` and provision an empty remote (see [Git Providers](git-providers.md#new-folder)). New folder mode is local-only.

On Existing directory and New folder, pressing **Enter** in a standard text field runs the same primary action as clicking **Create session**.

Removing or force-killing a session while it starts cancels that launch. Closing
Tether also cancels pending launches and cleans up resources that finish starting
during shutdown.

On an SSH machine, the folders you used there before are one click away, with a list of the machine's folders below them. Click through the list, or type: while you type a name, the list narrows to what fits. Folders that are Git repositories say so, and hidden folders appear once you type a dot. The first time you use a machine, click **Browse folders** to connect. For a Coder workspace you can also choose a folder, and Tether only connects when you click **Browse folders**, because connecting can start a stopped workspace.

The list shows what the user Tether signs in as can open, on machines with a POSIX shell. If the environment uses **sudo**, sessions run as root, so picking a folder fills in its full path instead of `~`.

When you pick a folder you have started before, **same settings as last time** appears with a **Start** button. It uses the CLI, launch profile, flags and variables from that time instead of what the dialog shows.

Other fields:

- **Environment** and **CLI tool** — placed side-by-side at the top of the dialog for quick switching ([Environments](environments.md), [Multi-CLI support](#multi-cli-support))
- **Label** — optional display name (defaults to the directory name)
- **Behavior** (collapsible section with a live summary badge) — **Create as new git worktree**, **Always on** (see [Always-on sessions](#always-on-sessions)), and **Keep running after Tether closes** (see [Sessions that keep running](#sessions-that-keep-running))
- **Overrides & Profile** (collapsible section with a live summary badge) — **Launch profile** (see [Settings](settings.md#launch-profiles)), **Environment variables** (`vault://` refs supported; see [Vault](vault.md)), and **CLI flags** (tokenized at the transport boundary)

### Resume from the launcher

On **Existing directory**, choose a local directory and a CLI with conversation history, then click **Resume conversation**. Pick a conversation to launch a session that resumes it with the selected profile and flags. Escape closes the picker and returns to the launch form. The conversation picker is unavailable for SSH, Coder, Custom tools, or while creating a new worktree, and respects the conversation-resume setting.

### Git worktrees (local only)

When the Existing directory tab points to a git repository, a **Create as new git worktree** checkbox appears. Check it, type a branch name, and Tether will `git worktree add` a new working tree alongside the repo before spawning the session. The worktree path auto-fills from the branch name but can be edited. Useful for running parallel agent sessions on different branches of the same repo without juggling stashes or clones.

Local Git operations require a full, absolute directory path. Spaces and Unicode names are supported. Worktree branch names must be valid Git branch names; values that look like command options are rejected.

If a session cannot start, the dialog stays open with your settings so you can correct them and try again. A worktree created for that attempt is removed.

For a new managed worktree, Tether uses the source repository name as the default session label and records that project in Recent projects. An explicit label wins. Opening an existing checkout directly still uses the selected folder.

Install Git in an absolute directory listed on your system PATH. Tether's Git operations skip relative PATH entries and do not search the project folder for Git. On Windows, they use `git.exe` directly; batch-file wrappers are not supported for these operations.

## Resume Conversation

If workspace initialization fails, Tether reports the error and keeps the saved
workspace intact. Restart Tether to retry before relying on workspace saving.
Stopping a session cancels its conversation-ID watcher immediately. A transcript
read failure ends that watcher without interrupting the running CLI.

With [CLI hooks](settings.md#cli-hooks) on, Tether follows a Claude Code pane when you run `/clear` or switch conversations with `/resume` inside it: status, usage, subagent rows and the conversation that restart or workspace restore reopens all move to the new conversation. Without hooks (including Coder sessions), the pane stays tied to the conversation it was launched with.

For local Claude Code, Codex CLI, Grok Build, Antigravity CLI, OpenCode, and GitHub Copilot CLI sessions, use **Resume conversation** in the launcher to choose history for the working directory. Tether uses `claude --resume <id>`, `codex resume <id>`, `grok --resume <id>`, `agy --conversation <id>`, `opencode --session <id>`, or `copilot --resume <id>`. The conversation picker is local-only.

A local session's right-click menu also has **Resume previous conversation...**. It opens the chosen conversation as a new session in the same directory and environment, keeping the original session's launch profile and its session-specific environment and CLI flag overrides, as **Duplicate** does.

OpenCode history requires a working OpenCode installation in an absolute directory on your system PATH. Windows native executables and npm `.cmd` installations are supported. Tether asks OpenCode for its session list; if that command is unavailable or cannot finish, the picker stays empty without interrupting running sessions.

A fresh local Codex CLI session's conversation ID becomes known when Codex writes the conversation's history file, which it does when you send the first prompt, however long after launch that is. With [Codex lifecycle hooks](settings.md#lifecycle-visibility) tracked, the session's own hooks supply it as soon as Codex reports the session starting or your first prompt. Once known, **Restart in this pane**, **Restart all** and workspace restore resume that conversation. A session that exits before its first prompt has nothing to resume, so restarting it opens a fresh one. Switching conversations with Codex's own `/resume` inside a pane is not followed: a restart returns to the conversation Tether captured, or opens a fresh session if it captured none.

For Claude Code, Codex CLI, and Antigravity CLI over **SSH or Coder**, **Restart in this pane** and **Restart all** resume the exact conversation when Tether knows its native session ID. Workspace restore also uses that ID when **Resume previous conversations** is enabled. Claude's ID is assigned at launch; Codex's and Antigravity's IDs are captured by the passive remote usage connection, independently of status hooks. Tether never chooses the most recent conversation in the directory, so another session in the same repo cannot change which conversation is resumed.

For **OpenCode over SSH or Coder**, restart and workspace restore also pass a known saved native conversation ID to `opencode --session <id>`. Tether does not check that ID against history on your local machine or substitute the latest conversation. Automatic discovery of IDs for fresh remote OpenCode sessions is not available yet, so those sessions cannot automatically resume through Tether unless a native conversation ID is already known and saved.

Recovery requires the same remote host or Coder workspace, CLI user/home, and saved conversation history. If Claude Code has no history for the saved ID (the pane closed before its first message, the conversation was switched with `/resume` or `/clear` while hooks were off, or the history was deleted), the pane opens a fresh Claude conversation under that same ID instead of stopping on a resume error; use `/resume` inside Claude to reopen another conversation. Codex CLI and OpenCode handle missing saved history themselves; Tether does not retry with another conversation. If Tether never captured an ID (for example, remote Codex usage collection was unavailable before disconnection, or a fresh remote OpenCode session has no known ID), restarting opens a fresh session and you can use the CLI's own resume picker to recover older history. Resuming restores saved conversation context; it does not reattach a surviving process or keep a task running through disconnection.

Claude Code and GitHub Copilot transcript lookups require a full session UUID. Invalid identifiers are treated as unavailable conversations and are not used as filesystem paths.

## Always-on Sessions

An always-on session is an ordinary CLI session that Tether keeps running in the background whenever it is open. It waits at its prompt and does nothing until you type in it or, for Claude Code, another session messages it. Use one for a helper you want ready all the time, such as a session on your PC that runs builds for sessions on other machines.

To set one up:

1. In New session, under **Existing directory**, choose the environment and CLI tool, then check **Always on**. It works with every CLI and with Local, SSH and Coder environments.
2. Check the folder and name Tether filled in. A local session starts in your repos directory, so it can work in every repo there. Pick a single repo instead if that is all it should look after; a folder you already picked is kept.
3. For Claude Code, check **Let other Claude Code sessions message this one** if they should be able to hand it work.
4. Choose **Create session**. It opens once, so you can answer any first-run prompt, such as trusting the folder. Then close its pane; the session keeps running.

To give it work, click it in the sidebar and type, or [have another session message it](#let-other-sessions-message-it).

It sits at the top of its environment in the sidebar with an **Always on** badge, and shows what it is doing: **Ready** (waiting for work), **Working**, or **Needs you** (stopped at a permission prompt, a question or an error). Hover over it to see its folder.

**Quitting Tether stops it.** It runs on your PC or through its connection, so it also pauses while the PC sleeps.

- Each time Tether starts, an always-on session begins a new conversation. It starts even when **Restore sessions on launch** is off.
- If it ends unexpectedly, Tether restarts it after a short wait and resumes the same conversation where the CLI supports that. After five quick failures in a row it stops trying and tells you. A remote machine that cannot be reached is retried every few minutes; a refused sign-in or a missing Vault login is not.
- **Stop** in its menu, or the CLI's own exit command, leaves it stopped until you choose **Start** or reopen Tether. **Start** resumes the conversation.
- **Remove** asks first, then stops it and takes it off the list.
- Resting at its prompt does not count as waiting for you. A permission prompt, a question or an error does.
- It is not part of the saved workspace, workspace recipes, or the switch-by-position shortcuts.

Tether only keeps the session running. It does not send it work or read its replies.

### Let other sessions message it

For Claude Code, check **Let other Claude Code sessions message this one**. Tether starts it with `--name` and `--remote-control`, so a Claude Code session on the same PC, or on another machine with Remote Control on, can hand it work and get a reply. Messages between machines go through your Claude account. The dialog shows the name other sessions use; spaces become dashes. A new name takes effect the next time the session starts.

Choose **Copy handoff instructions** from its menu in the sidebar and paste the text into the session that should hand work over. Then ask that session for what you need, for example "have pc-worker run the Android build and tell me if it passes".

- The folder must already be trusted by Claude Code. The session opens once when you create it so you can answer that prompt.
- Claude Code decides what a message may do. With permission prompts on, the session stops and asks as it would for you. A session that skips permission prompts may hold a message until you approve it.
- Codex CLI, Grok Build, Antigravity CLI, OpenCode and GitHub Copilot CLI can be always on, but have no equivalent messaging.

## Sessions That Keep Running

Claude Code sessions can go on working after you close Tether. Check **Keep running after Tether closes** in New session. It works on this PC, over SSH and in Coder workspaces, and it is off unless you choose it.

Claude runs the session in its own background service on that machine, and Tether shows it. When you open Tether again, the session is back with everything it did meanwhile. A dropped SSH connection doesn't end it either: choose **Show it again** in its pane.

- **Stop** and **Remove** end the session. Its conversation is kept, and restarting continues it. If Tether can't reach the machine to stop it, it says so.
- **Ctrl+Z** or `/exit` only closes the view. On this PC the row then says **In background** until you show it again. On a remote machine you get a shell prompt.
- The session ends when its machine shuts down or restarts. Opening it again continues the conversation.
- Claude may pause a session that has been idle with nobody watching for an hour or more. It goes on when you open it.

What is different from a normal session:

- Claude always draws these sessions in full screen, so the terminal has no scrollback of its own. Scroll with the mouse wheel or **PgUp** and **PgDn**.
- **←** on an empty prompt opens Claude's own list of background sessions. Press **Enter** to go back.
- It can't have environment variables, because Claude shares them between all background sessions on a machine. If any are set for the session, its environment, its profile or all sessions, Tether starts it normally and tells you.
- Claude Code must already be trusted in the folder. In a new folder the first session starts normally so that you can answer its question.
- [Tether's status hooks](settings.md#sessions) are not used. Claude reports its status in the terminal instead.

You can see and stop these sessions without Tether too: run `claude agents`, `claude attach <id>` or `claude stop <id>` on that machine.

## Multi-CLI Support

Tether is CLI-agnostic. The CLI registry lives in `src/shared/cli-tools.ts`; per-CLI quirks (resume args, default flags, transcript reader) are kept there rather than scattered through transports.

| Tool | Notes |
|------|-------|
| **Claude Code** | Full integration: resume (`--resume`, `--session-id`), transcript browsing, hooks-based status detection. |
| **Codex CLI** | Full integration: `codex resume <id>`, transcript browsing, session-id watcher captures the conversation ID once the first prompt is sent, hooks-based status detection. |
| **Grok Build** | Resume (`--resume`, `--session-id`), transcript browsing, hooks-based status detection for local sessions, local and remote usage, and plan quota. See [Grok Build](#grok-build). |
| **Antigravity CLI** | Google's replacement for Gemini CLI. Resume (`--conversation <id>`), transcript browsing, exact status, local and remote usage/subagent tracking and `agy usage` quota limits. See [Antigravity CLI](#antigravity-cli). |
| **OpenCode** | Resume (`--session <id>`) and transcript browsing. Cost coverage depends on the supported local database; see [Usage & Quota](usage-quota.md#how-it-works). |
| **GitHub Copilot CLI** | Resume support, transcript browsing. |
| **Custom** | Any binary you specify. No resume, no transcript reader. |

You can install a CLI while Tether is open. On Windows, Tether checks for folders newly added to your PATH each time it starts a local or Coder session, so the next session finds it without a restart.

### Grok Build

Tether supports xAI's Grok Build CLI (`grok`), checked with version 2.0.31. Install it from [docs.x.ai](https://docs.x.ai/build/overview). The first session opens your browser to sign in.

- **Folder trust:** Grok asks once per folder whether you trust it. Your hooks, including Tether's status hooks, run only in folders you trust. With **CLI hooks** on, Grok may ask in folders where it otherwise would not.
- **Status:** with **CLI hooks** on, local sessions report when a turn starts, finishes, is interrupted, or needs permission. Tether adds `hooks/tether.json` to Grok's home folder while it runs. Install Grok before starting Tether, or restart Tether afterwards. Grok can also report status in the terminal stream (OSC 7501) when its `program_status` setting is on, or when default `auto` mode gets an answer to its support query. Tether answers that query. On a Windows ConPTY probe of Grok 2.0.31, default `auto` did not send reports, so hooks remain the reliable local source. SSH and Coder sessions use a report when Grok sends one, otherwise they estimate status from output.
- **New line:** `Shift+Enter` and `Alt+Enter` both insert a new line.
- **Clearing:** when hooks are on, Tether follows `/clear` to the new conversation, so a restart resumes that one.
- **Usage:** sessions read the conversation's `usage.json` for tokens and an API-equivalent cost. The pane strip says **Usage unavailable** until that file exists. SSH and Coder sessions read the same file on the remote host as the login user.
- **Remote sessions:** SSH and Coder sessions resume their saved conversation ID. If it no longer exists there, Grok opens its own session picker.

### Antigravity CLI

Tether supports Google's Antigravity CLI (`agy`), checked with version 1.6.7. It replaced Gemini CLI, which stopped working with personal Google accounts in June 2026. Install it from [antigravity.google](https://antigravity.google/docs/getting-started?tab=cli), then restart Tether so it finds the command. The first session asks you to sign in.

If you still use the old Gemini CLI, run it as a [Custom](#multi-cli-support) tool with the binary `gemini`.

- **Status:** Antigravity tells Tether itself when it works, needs your approval or finishes, on this PC and over SSH and Coder. No hooks are needed for that.
- **CLI hooks:** these tell Tether which conversation a local session is in. Tether adds a `tether` entry to `~/.gemini/config/hooks.json` while it runs, and leaves your own hooks alone. Run Antigravity once before starting Tether, or restart Tether afterwards.
- **Resuming:** Antigravity picks a conversation's ID when you send the first prompt, so a session you never typed in starts fresh. When hooks are on, Tether follows `/clear` and `/resume` to the new conversation. With hooks off, Tether takes the next new conversation in the folder, which can be the wrong one if you run several Antigravity sessions there.
- **Usage, quota & subagents:** Tether reads Antigravity transcripts (`~/.gemini/antigravity-cli/brain/…/transcript_full.jsonl`) locally and over SSH/Coder for token usage and last-reply previews, lists child agents in the sidebar with the read-only transcript panel (remote child-agent discovery requires Node.js 22.5+ with `node:sqlite` on the host), and polls `agy usage --json` locally for the sidebar quota footer. Models without a published API price show token counts as **unpriced** (`$0.00`) instead of a guessed fallback cost.
- **Remote sessions:** Tether discovers the conversation ID on SSH and Coder hosts via the passive remote reader so restart and workspace restore resume the exact conversation (`agy --conversation <id>`). If discovery is unavailable (for example without Node.js on the host), a restart begins a new conversation and you can use `/resume` inside Antigravity.
- **New line:** `Shift+Enter` and `Alt+Enter` both insert a new line.

## Session States

Each session has a state, shown by the dot and the text in its sidebar row and pane header, with how long it has lasted:

| State | Dot | Meaning |
|-------|-----|---------|
| **Working** | Green | The CLI is working, including model calls, tools and tracked subagents |
| **Needs permission** | Amber **!** | The CLI cannot go on without you. Also **Needs you to sign in** and **Stopped on an error** |
| **Asks a question** | Amber **?** | The CLI waits for your answer |
| **Finished** | Accent color | The turn is done and you have not looked at it yet. It turns into **Idle** once you have |
| **Possibly waiting** | Amber | Tether guesses from a quiet terminal that the CLI waits for you |
| **Idle** | Hollow gray ring | Alive at its prompt, with nothing new to see |
| **Stopped** | Gray (dim) | Session was stopped gracefully |
| **Failed** | Red | The process exited with an error, or the connection failed |

Names of sessions that are working or want you are bold, so the quiet ones recede.

**Session details → Status source** shows where a session's state comes from. Tether uses the best source it has:

1. **Reported by the CLI.** Recent versions of Claude Code (2.1.295 or later), Codex CLI and Antigravity CLI say in the terminal stream when they are working, blocked, done or back at the prompt. That needs no setup and no hooks, works the same on this PC, over SSH and in Coder, and also covers interruptions and background agents. Hover over the status dot of a blocked session to see what it asks for, when the CLI says so. tmux drops these reports, and Claude Code does not send them when `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` is set. Grok Build can send the same reports; with Grok's default `auto` setting they appear only after Grok asks whether the terminal supports them. Local Grok sessions still use hooks when no report has arrived.
2. **CLI hook.** Used when the CLI does not report its own status.
3. **Estimated from terminal activity.** Used when there are no hooks either. A row marked **Possibly waiting** is such an estimate.

State detection is passive: Tether reads a copy of the terminal stream and never filters or changes what you see. The one thing it sends by itself is the answer when a CLI asks whether the terminal understands status reports.

The rest of this section is about hooks and estimates. With [CLI hooks](settings.md#cli-hooks) enabled, Claude, Codex, and Grok sessions get hook-grade detection on top: local sessions automatically, SSH sessions when their environment opts in via [CLI status hooks on remote hosts](environments.md#cli-status-hooks-on-remote-hosts). Coder sessions stay on reported status when the CLI sends it, otherwise on terminal activity.

Hook-confirmed completion and permission waits survive terminal redraws, typing
echo and window resizing. Claude stays running while tracked subagents are
active, including when the parent pauses for their results. Answering an
elicitation resumes work; it does not mean the turn has finished.

Claude Code's hooks do not cover every way a turn can end, so hook-driven Claude
sessions keep three safeguards:

- A turn that ends on an API error (rate limit, overloaded, sign-in problem)
  counts as finished, the same as a normal stop.
- No hook tells Tether that you interrupted Claude. Pressing **Esc** or **Ctrl+C** in
  a running Claude pane hands that session back to output-based estimates until
  its next hook arrives: if Claude keeps working, it stays running; if output
  stops for a few seconds, it shows waiting. Tether only notices the keypress;
  it does not change or delay what you type.
- A running session that produces no terminal output and no hook for two
  minutes is marked waiting. Claude redraws its spinner and timer for as long as
  it works, so that much silence means the turn ended without saying so. This
  does not apply while a tracked subagent is still running.

About a minute after Claude stops, its idle notice confirms the pause. Because
Claude only sends that notice once nothing is running in the background, it also
clears any subagent whose stop was never reported.

When hooks are unavailable, detection estimates activity from output and silence.
It cannot reliably distinguish a quiet model or remote subagent from an idle
prompt. A user-owned Codex `notify` command is preserved; without Tether's notify
or opted-in lifecycle hooks, that session uses these estimates too.

Claude, Codex, and Grok Build panes can show [usage totals from SSH and Coder hosts](usage-quota.md#ssh-and-coder-sessions)
even when status hooks are off. Collection uses a separate connection and leaves
the terminal stream untouched. **Waiting for remote usage** means the usage file
has not been found yet; **Last collected** means collection is temporarily
unavailable and the displayed totals may be stale.

## Managing Sessions

Each session has a visible **Actions** (…) button; the same actions remain available by right-click. With a session row focused, **Shift+F10** opens its menu. Use arrow keys to move through actions and **Escape** to close it.

Pane headers show the environment alongside the session label, including when the sidebar is hidden. Use the header to maximize, restore or close a pane, or to select a live, unparked session for broadcast. A placeholder pane's **Choose a session** action opens the session switcher.

### Renaming

Double-click the session label, press **F2** on the focused sidebar row, or right-click and choose **Rename**. Press **Enter** to confirm or **Escape** to cancel. To name the whole group, use **F2** on its header or choose **Rename group** from its menu.

### Stopping

**Ctrl+Shift+W** or **Session → Stop Session** requests shutdown of the active session. If that session is still working (starting, running, or blocked until you answer), Tether asks first; a session resting at its prompt stops at once. **Stop** in a session's right-click menu names its target and stops it without asking. Local and Coder sessions terminate their local PTY process; SSH sends **Ctrl+C**, then `exit`, and closes the connection. If the session remains alive, Tether escalates after the 3-second grace period. A second **Stop** during that period forces an immediate kill.

Windows local and Coder sessions use the bundled terminal backend so **Stop** works with the packaged app's security hardening enabled.

### Removing

Right-click and choose **Remove** to drop the session from the sidebar. If it's still running, it's stopped first.

A toast offers **Undo** for a few seconds. Undo opens a new session in the same directory and environment with the same launch settings, resuming the conversation when its ID is known; work that was in progress when the session was removed is not recovered. If the session cannot be brought back, the toast says why and offers **Retry**. A session in a managed worktree asks for confirmation instead and has no Undo.

### Duplicating

Right-click and choose **Duplicate** to clone a session with the same environment, working directory, profile, env vars, and flags. The label is preserved with a `(copy)` suffix (`(copy 2)` on subsequent dupes).

The duplicate starts independently of the original. You can remove the original
while an SSH connection is starting; the duplicate opens in the current layout
when it is ready, even if the original pane has been removed or you switched to
Canvas while waiting.

Duplicate keeps the selected launch profile and the session-specific environment and CLI flag overrides from the original session. Global defaults, environment variables from the selected environment, and the profile's current contents are read again at launch, so later Settings changes still apply. Vault references are resolved fresh. If the saved profile was deleted, or the OS keychain cannot read the saved launch settings, Tether stops before starting a process instead of launching with different defaults.

### Reordering

Drag sessions within a group to reorder them. Order is persisted per group. Dropping a session on another [named group](#named-groups) moves it there. Repo groups and environments can be reordered too; see [Session Grouping](#session-grouping).

### Parking a session

Right-click a session and choose **Park session**, or use **Session → Park Session** for the focused pane. The session stays in its project with a **Parked** label. You can switch away, come back to search its scrollback or type in the terminal. It stays parked until you choose **Unpark session**.

- The process keeps running. Hooks still track its state, and permission prompts still need your answer.
- Tether skips parked sessions in the waiting queue, active counts, Pip reminders, desktop notifications and outgoing webhooks. Unparking shows the current state and keeps any mute you set earlier.
- Group actions skip parked sessions. Parking also removes a session from broadcast input. Select it again after unparking to include it in a broadcast.

Use **Ctrl+P** and type `is:parked` to find them across projects. Add a search term, such as `is:parked api`, to narrow the list.

Parking keeps output in the live terminal's normal scrollback. Workspace restore remembers the **Parked** label across launches. It doesn't save a copy of the terminal output. After a restart, conversation history depends on the CLI's [resume support](#resume-conversation).

### Muting notifications

Right-click a session and choose **Mute notifications** to silence desktop notifications and generic outbound webhooks for that session. Muted sessions show a 🔕 badge next to the status dot. Unmute from the same menu. Global triggers are configured in [Settings](settings.md#notifications).

### Pane recovery

If a session inside a split pane dies, the pane shows an in-pane overlay with **Restart in this pane** (re-spawn with the same working directory, environment, launch profile, session overrides, and known conversation, keeping the layout slot) or **Close pane**.

### Session details

Click **⋯** at the bottom right of a pane to open **Session details**. Narrow panes hide some labels in the status strip, but you can still see the full breakdown here.

- **Overview** shows the CLI, project, environment, model, launch profile, status source and session IDs.
- **Usage** includes tracking status, message and token counts, cache totals, cost and how it was calculated.
- For Codex, **Model and context** shows launch settings, observed reasoning effort, context window and last request size. **Activity** includes hook health, active subagents and compactions.

Missing measurements appear as **Unknown**. Press **Esc** or click outside to close the dialog.

### Checking and updating a session's CLI

Choose **Check / update CLI…** from a Claude Code, Codex, Grok Build, Antigravity CLI, or OpenCode session's menu.
The maintenance terminal uses that session's machine or Coder workspace and its
launch environment. Check the executable path and version before updating, and
choose the update method matching your installation. Existing conversations keep
running; restart or resume them when ready after an update. See [CLI updates](settings.md#cli-updates) for installation methods and cancellation behavior.

## Broadcast Input

Broadcast input is available in split layouts. Entering Canvas clears broadcast targets; typing in Canvas goes to the focused terminal.

Toggle broadcast targets from each pane header. With at least two live targets selected, input from a selected pane is sent to every selected session. Each selected pane shows a compact **Broadcast to _n_** badge with the current recipient count. Input from an unselected pane stays in that pane. Selection follows the chosen sessions when panes swap. Replacing a pane never adds its new occupant to broadcast. Sessions that leave the layout, stop or fail are removed from the targets. Use **Session → Clear Broadcast Input Targets** to reset.

When adding a target on a different environment, Tether asks for confirmation and names the environments involved before input can be broadcast across machines. Adding targets on the same environment does not prompt.

### Send once to selected sessions

When you want to send a single instruction to several sessions without leaving broadcast mode armed, choose **Session → Send Once to Selected Sessions…** (or search for it in **Ctrl+P**).

- Sessions waiting on a permission prompt, question, sign-in, or error — as well as parked or stopped sessions — are automatically disabled and marked **Guarded**, so a batch prompt cannot accidentally answer an interactive approval.
- Pick quick snippets or write a custom prompt, uncheck any sessions you want to skip, and choose whether Tether presses **Enter** after pasting.
- Multi-environment selections are called out clearly before sending.

## Reviewing Changes, Companion Shells & Handoff

### Git Changes drawer

Click the **±** button in any pane header, right-click a session and choose **Git changes**, or use **Session → Git Changes** to inspect a session's Git diff without leaving Tether.

- **Since launch** compares the working tree against the commit recorded when the session launched (showing how many commits the agent made along the way). **Working tree** shows only uncommitted edits against `HEAD`.
- Works read-only on **Local**, **SSH**, and **Coder** sessions (remote diffs run through the shared resident remote helper without opening a new SSH login).
- Shares the resizable docked right drawer with the [Subagent viewer](#subagents); when both are open, switch between **Changes** and **Subagent** tabs without squeezing your terminal.

### Companion utility shell (Pop a shell here)

Click the **`>_`** button in a live pane header, right-click a session and choose **Pop a shell here**, or choose **Session → Pop a Shell Here** to open a docked shell drawer along the bottom edge of that pane.

- Starts in the same working directory and environment (**Local**, **SSH**, or **Coder**) as the parent session, inheriting its resolved launch environment variables without adding a sidebar row or exposing secrets.
- **Hide** collapses the drawer while keeping the shell and its scrollback alive; **Kill** terminates the shell process. Removing the parent session automatically terminates its companion shell.

### Hand off to another CLI

Right-click a session and choose **Hand off to another CLI…** (or **Session → Hand Off to Another CLI…**) to bring a second CLI (for example handing a Claude Code task to Codex CLI or Antigravity CLI for review) straight into the conversation.

- Choose the target CLI and opt in to the exact context to include: Git branch/status and commits since launch, compact diff summary, last assistant reply, and an optional note.
- On local Git repositories, you can launch the new CLI either in the same folder or in a fresh sibling Git worktree.
- **Launch & paste prompt** opens the new CLI (optionally side-by-side) and pastes the assembled prompt into its input ready for you to inspect and press **Enter** — Tether never auto-submits handoff prompts. **Copy prompt** copies the same text to the clipboard without launching a session.

## Screenshots and Files

Give a session a picture or a file the way you would in any app:

- **Paste:** take a screenshot (**Win+Shift+S**), click in the terminal and press **Ctrl+V**. Files copied in File Explorer work too.
- **Drop:** drag files from File Explorer onto a terminal. The pane shows where they will go.

The CLI receives the path of each file, as if you had typed it, and nothing is submitted until you press **Enter**. Claude Code and Codex turn the path of a picture into an attached image. Several files are pasted one after the other, half a second apart, because Codex takes one picture per paste. Files go only to the session you paste into or drop on, even while [Broadcast Input](#broadcast-input) is on. If the clipboard holds text as well as a picture, for example cells copied from Excel, the text is pasted as before.

**In SSH and Coder sessions,** Tether first copies the file to that machine and then pastes the path it has there. A card in the corner shows progress and has a **Cancel** button. Above 50 MB Tether asks first. If a copy fails, the card says why and nothing is typed.

- Copies go to `~/.cache/tether/uploads` in the home folder of the user Tether signs in as, readable only by that user. Copies older than 7 days are deleted the next time you copy something to that machine.
- SSH copies use one extra connection to the host, which closes after 5 minutes without use. The host needs a POSIX shell, so a Windows SSH server doesn't work.
- A CLI may ask for permission to read a file outside its working directory. Pictures are normally attached without asking.

**In local sessions,** a file stays where it is and only its path is pasted. A pasted screenshot is saved in `tether-uploads` in your temp folder, also for 7 days.

Folders can't be copied. Zip them first.

## Finding Text in a Terminal

Press **Ctrl+Shift+F**, choose **Session → Find in Terminal**, or click the find button in a pane header to search the focused terminal's scrollback. The search bar stays inside that pane, works in single, split, and Canvas layouts, and searches the existing xterm buffer without sending anything to the CLI.

- Type to search incrementally
- **Enter** jumps to the next match
- **Shift+Enter** jumps to the previous match
- **Aa** toggles match case
- **W** toggles whole-word matching
- **Esc** closes the bar, clears search highlights, and returns focus to the terminal

### Jumping between prompts (OSC 133)

When a shell or CLI emits standard `OSC 133` shell-integration markers (`133;A` prompt start and `133;D` command completion), Tether passively records markers along the terminal's scrollbar overview ruler (accent ticks for prompt starts, subtle red ticks for non-zero exit codes) without modifying terminal bytes. Press **Ctrl+Shift+↑** (**Session → Previous Prompt**) or **Ctrl+Shift+↓** (**Session → Next Prompt**) to jump cleanly between turns. Both shortcuts are remappable in [Settings → Shortcuts](settings.md#shortcuts).

## Named Groups

Use a named group when sessions belong together but their folders don't show it, such as several SSH sessions that all start in `~`. Named groups work in every environment and with every CLI.

- **Create one:** right-click a session, choose **Move to group…**, type a name and choose **Create**.
- **Add sessions:** use **Move to group…** again, or drag a session onto the group's header or one of its rows. A group belongs to one environment, so sessions can't be dragged in from another.
- **Start a session in it:** right-click the group header and choose **New session in group…**. Changing the environment in the dialog starts the session outside the group.
- **Take a session out:** choose **Move to group… → No group**, or drag it back onto the group for its folder.
- **Remove the group:** right-click its header and choose **Ungroup sessions**. The sessions stay open and go back under their folders. An empty group stays in the sidebar until you choose **Delete group**.

Grouping only changes the sidebar. It never changes a session's working directory or restarts it. Groups are remembered across restarts, and a duplicated or restarted session stays in its group. Sessions launched from a workspace recipe start under their folders. [Always-on sessions](#always-on-sessions) stay at the top of their environment instead.

## Bulk Actions on a Group

Right-click a repo-group header for the actions below. When the group includes [parked sessions](#parking-a-session), the menu says **Stop unparked**, **Restart unparked** and **Clear unparked**. All three leave the parked sessions alone.

- **Stop all** — gracefully stop every running session under this working directory (auto-escalates to forced kill after 3 seconds per session)
- **Restart all** — replace each session with a new one that uses its original params and resumes its known conversation. Sessions restart one at a time. Each replacement is started first, takes over the original's pane, and only then is the original removed, so a session whose replacement cannot start (for example an unreachable host or a declined Vault login) is left as it was. A toast reports the result, such as "Restarted 3 of 4 sessions", and names the ones that failed.
- **Clear all** — stop and remove every session. **Undo** in the toast brings them back one at a time, as for a single [Remove](#removing); anything that cannot be restored is named, with **Retry**.

## Session Grouping

Sessions are grouped by environment in the sidebar. Within each environment they are further grouped by working directory, or by a [named group](#named-groups) you put them in. Groups are collapsible and reorderable.

Sessions in your home folder have no group heading. They sit directly under their environment, above the folders, and **Stop all**, **Restart all** and **Clear all** for them are in the environment's **⋯** menu. To give them a heading, put them in a [named group](#named-groups).

To reorder environments (Local, SSH hosts and Coder deployments), drag an environment's header above or below another, or choose **Move up** or **Move down** from its **⋯** menu. Drag a repo-group header to reorder groups inside its environment. The order is remembered and new environments are added at the bottom. The New Session dialog lists environments in the same order and preselects the top one when you start from **New session**. **Ctrl+1–9** follow the order shown in the sidebar.

Group names are display preferences saved separately for each environment and folder. Use **Reset group name** or clear the name to restore its default. A managed worktree shows its source project and a worktree marker. Hover the header for the actual checkout path. Renaming never changes directories, merges groups, or changes which sessions a group action affects.

For **local** repo groups, the header also shows the current git branch and, if there are uncommitted changes, a dot with the count (e.g. `main ●2`). This refreshes when the window regains focus and periodically in the background. Not shown for SSH or Coder groups.

## Subagents

When a **Claude Code** or **Antigravity CLI** session (local, SSH or Coder) starts subagents, a **subagents** line appears under it in the sidebar. The total and running counts stay on one line. Hover over it to see the full label in a narrow sidebar. Click the line (or press **Enter** or **Space** on it) to open or close the list. Each row is one subagent, indented under the subagent that started it:

`↳ code-reviewer · Check the diff` on the first line, then `sonnet-5-5/medium · running 2m · 12.3k tok` below it.

- **Status dot** — green while the subagent is running, gray once it has finished.
- **Model and effort** — the model that actually answered, with the reasoning effort when Claude records one. If the subagent has not answered yet, the model the parent requested is shown instead. Nothing is shown when neither is known.
- **Timing** — `running 2m` counts up from the start; `done 41s` is how long it worked.
- **Tokens** — input, output and newly cached tokens the subagent used. Cache reads are left out of the total because they repeat every turn; hover a row for the full breakdown.
- At most 20 rows show. Finished subagents drop off first, so a running one is never hidden. **+N more** shows the rest, and Tether keeps the 50 most recent subagents of a session.

Hover a row to read its whole first line when the sidebar has cut it short.

Click a row (or press **Enter** or **Space** on it) to read what the subagent did. Its transcript opens in a panel docked to the right of the terminal area. The panel is not a dialog: your terminals stay usable while it is open, so you can watch a subagent work and keep typing in its session. The row it is showing is highlighted in the sidebar.

- **Switch** to another subagent by clicking its row. **Close** the panel with its **×**, by clicking the highlighted row again, or with **Escape** while focus is inside the panel. Escape in a terminal still goes to the CLI.
- **Resize** it by dragging its left edge, or focus that edge and press **Left** or **Right**. The width is remembered. The panel never takes more than 60% of the window.
- The panel is read-only, because subagents have no terminal of their own. It shows the task the subagent was given, a compact list of its messages and tool calls (tool output is not shown), and its final answer. A long task starts folded; **Show full task** opens it. A long tool line wraps to three lines, with the rest on hover.
- **While the subagent runs** the panel refreshes every few seconds, reading only what was added, and stays at the newest activity unless you scroll up. **Result** says **Still running** until it finishes; a message it writes along the way is listed under **Activity**, not shown as the answer.
- **Once it has finished** the panel opens at the answer, with the task and activity above it. The answer is shown whole (up to 200,000 characters; the panel says so if an answer is longer than that).
- For a very long run it shows the task from the start and only the most recent activity, and says so.
- The panel closes by itself when its session is removed or **Show subagents in sidebar** is turned off. If Tether can no longer read the transcript, the panel keeps what it had and says it may be out of date.

Tether reads the files Claude Code writes for each subagent; it does not look at the terminal. A subagent counts as running when [CLI hooks](settings.md#cli-hooks) report that it has started and not stopped. With hooks off, or before the first hook event arrives, it counts as running while its transcript has changed in the last 30 seconds, so a subagent that thinks quietly for longer can show as done. Tether checks for new subagents every few seconds while one is running or the list is open. With hooks off it also looks about every ten seconds, but only if Claude's folder for the session sits where Tether expects it; if Tether has to search for that folder (very long working-directory paths), it searches less and less often, up to about every three minutes, until a subagent hook event or a restart.

**SSH and Coder sessions** work the same way, with the files read on the remote host. Remote hooks are available for SSH environments that opt in ([CLI status hooks on remote hosts](environments.md#cli-status-hooks-on-remote-hosts)); Coder sessions have no hooks yet, so their subagents use the 30-second rule. Remote reads use the same kind of background reader program as [remote usage collection](usage-quota.md#ssh-and-coder-sessions), but run it as a separate process: one per SSH host or Coder workspace, started once and shared by every session there. An elevated (**sudo**) SSH host therefore authenticates once more per Tether run, not once per check. On Coder the reader is one long-lived command, as it is for usage collection. Each check is a short request to that process, never a new login, and the process stays open for as long as any live session uses that host. Checks fetch only metadata (token counts, models, timing), not message text; the full transcript is fetched only when you open a subagent. The reader needs `node` on the remote login-shell PATH, and at most the 50 newest subagents of a session are read. If the reader cannot start, the rows stay empty and Tether waits progressively longer (up to 10 minutes) before trying again; the terminal is never affected. If the host refuses the login or the sudo password, or the reader gives no ready response within 30 seconds of the password being sent, Tether tries once, sends nothing further, and does not try again until you edit that environment or open a session on it that connects, so a wrong password cannot lock the account. Only one elevated reader starts at a time per environment, so the usage and subagent readers never both send the password before the first answer is known. Opening a subagent downloads its transcript the way a local one is read: a long one is fetched as its first lines (the task) plus its last 8 MB, then only what is appended. Searching the remote host for the session's folder backs off the same way as locally.

**Antigravity CLI** sessions read child-agent hierarchy and status directly from Antigravity's read-only `conversation_summaries.db` and each child conversation's `transcript_full.jsonl` (locally and over SSH/Coder when remote Node.js 22.5+ provides `node:sqlite`), showing running/done state, model, token counts, and the same read-only docked transcript panel. Subagent rows are not shown for other CLIs. Turn them off in [Settings → Appearance](settings.md#show-subagents-in-sidebar).

### Codex exec runs

When a Claude Code session (local, SSH or Coder) delegates work by running `codex exec ...` through its Bash tool, each run appears in the same list as a child of that session:

`↳ codex exec · Review the module and list risks` on the first line, then `gpt-5.5/high · running 2m · 8.1k tok` below it.

The row works like a subagent row: green dot while the run is going, gray when it has finished, model and reasoning effort from the run, and the token total. The first line of the prompt is shown after `codex exec`. Click the row to read the run in the same docked panel: its prompt, a compact list of the agent's messages and shell, patch or tool calls (tool output is not shown), and its final message. When a run has no rollout file (for example `codex exec --ephemeral`) there is no prompt or token count, and the panel says so; the row still shows the model Codex's hooks reported.

These runs never change the Claude session's own status. A run finishing does not mark the Claude session as waiting, and its activity does not mark it as working.

**What it needs on a local session.** The rows come only from Codex's [lifecycle hooks](settings.md#lifecycle-visibility). A command started from a Claude pane inherits the pane's Tether environment, so Codex reports the run's start, activity and end as belonging to that session. Two things must both be true:

- **Settings → CLI tools → Codex CLI → Track Codex lifecycle hooks** is on (and **CLI status hooks** in Sessions), and Tether has been restarted since.
- Tether's hooks are **trusted in Codex**. Open `/hooks` in a Codex session once and approve them. `codex exec` skips hooks it has not been told to trust, without saying so.

If either is missing, nothing is shown: Tether does not guess which Codex runs a Claude session started. Codex runs started by hand in another terminal are never shown. Codex's own subagents inside a run are not listed as separate rows.

A local run counts as running while its hooks report activity and, on a hook-only run with no rollout, for up to 15 minutes after the last hook. The run's rollout file is found by its exact thread id under `$CODEX_HOME/sessions`.

**SSH and Coder sessions** need no hooks and no setup, and work on `useSudo` hosts too. The same resident reader that reads the session's subagents (one login per host, Linux only) looks every 5 seconds for a `codex exec` process that carries the session's Tether marker and is writing a Codex rollout, so only runs that session started are listed; a command that merely reads another rollout does not count. `codex exec resume` counts as a run of the session that resumed it. Rollouts are looked for under the session's own `CODEX_HOME` (or `~/.codex`): a `CODEX_HOME` set on one command inside the pane is not followed. The row is running while that process is alive and done once it exits; it then stays, and is read to the end, by its exact path and thread id. A run that starts and finishes between two looks (under about 5 seconds), a `codex exec --ephemeral` run (it writes no rollout to find), and runs from before Tether started are not shown; the hooks-only row described above is local only. A run's row covers its whole Codex thread: a `codex exec resume` shows the thread's earlier history too, since the rollout does not mark where one invocation's bytes begin. For the same reason, if another pane or terminal resumes the thread within about 5 seconds of the run ending, before Tether's next look, that work can land in the run's row. A run's Codex subagents are part of its row, not rows of their own (one that comes and goes between two looks is found by its parent ids once the run stops): the row counts their tokens and, where the run itself has none, takes its prompt, model and effort from them. A `codex exec review` hands the whole review to one such subagent, and the panel shows that reviewer's work. Only the fields the row needs leave the host while listing; the full rollout is read only while the panel is open.

All Codex exec rows count toward the 50-row limit and follow the same **Show subagents in sidebar** setting.

## Finding a Session

Press **Ctrl+P**, or click the box in the title bar, to get anywhere by typing. It lists three things:

- **Open sessions**, with their machine, folder and status. They are found by name, folder, environment or CLI. Start with `is:parked` to see only parked ones.
- **Conversation history (`?`)**: start with `?` (for example `? keepalive`) or choose **Search conversation history** to search past local Claude Code, Codex CLI, and Antigravity CLI transcripts with CLI filter chips and cost/model metadata. Press **Enter** to resume a matching conversation, or **Shift+Enter** to inspect a read-only preview first.
- **Start a session in**: folders you started a session in before. **Enter** starts one right away with the CLI, launch profile, flags and variables you used there last time. **Shift+Enter** opens **New session** with that folder filled in, so you can change something first. A folder marked **Choose settings** always opens that dialog, because Tether has not started it since it began keeping these settings.
- **Commands**: everything in the menus that you can use right now, plus resuming a conversation, usage history, the number of panes, and every theme. Exit and Remove Session are left out on purpose.

The characters you type only have to appear in order, so `apsv` finds *api-server*. **↑ / ↓** move, **Esc** closes, and clicking a row works too.

Tether remembers the last 12 folders on each machine. Their launch settings are stored encrypted, like those of a saved workspace. Removing a folder from the recent projects on the welcome screen removes it here as well.

Opening a session this way behaves exactly like clicking it in the sidebar: if it's already mounted in a pane, that pane is focused (and un-maximized if it was hidden behind a maximized pane); otherwise it replaces the focused/empty pane in a standard layout or adds a panel in Canvas. **Ctrl+1** through **Ctrl+9** open the first through ninth visible session in sidebar order the same way; sessions inside collapsed repo groups or environments are skipped.

Focus never rests on a hidden pane. Any action that moves focus to a pane behind a maximized one, including a notification click and **Ctrl+ArrowDown** / **Ctrl+ArrowUp**, restores the split first.

Switching sessions preserves the background session's terminal buffer. Pending layout work from the previous session is discarded so only the current session receives focus and terminal-size updates.

Terminals refit when you resize a pane or the Tether window, including after maximizing or restoring. The new row and column counts are sent to Local, SSH, and Coder sessions. Hidden panes retain their last usable terminal size until visible again. Coder's Windows CLI may take about a second to forward a size change to the workspace.

## Attention queue

With several sessions running at once, "which one needs me?" is the recurring question. The attention queue answers it: press **Ctrl+Shift+A** (or **Session → Jump to Next Waiting**) to jump to the next session that wants you. Sessions that are stuck without you come first (a permission prompt, a question, a sign-in or an error), then estimated waits, then finished ones you haven't looked at. Within each, the oldest comes first. Repeated presses cycle through the whole queue.

The pill beside **Settings** at the bottom of the sidebar shows the same queue as two numbers: **N need you** in amber and **N finished** in the accent color. Click it to open **While you were away**, which lists each session with how long ago it happened and either what it asks for or the start of its last reply. Click one to open it, or choose **Mark finished as seen** to clear the finished ones. Last replies are shown for Claude Code, Codex, Antigravity, and Grok Build sessions, including Grok sessions on SSH and Coder.

Finished work counts as seen once its terminal has been on screen while Tether was the window in use. The pill disappears when the queue is empty. [Park a session](#parking-a-session) to take it out of the queue. **Mute notifications** silences desktop alerts and generic webhooks while keeping the session in the queue.

The shortcut is remappable like any other; see [Keyboard Shortcuts](keyboard-shortcuts.md).

Hover any session row for about a third of a second and a small popover shows its last few terminal lines — a quick way to triage which session actually needs you before you switch to it. It works for any session with terminal output, not just waiting ones, and pairs naturally with the attention queue for draining a busy sidebar.

## Workspace Persistence

Tether saves open sessions and their order to `{userData}/data.json` as the workspace changes. Writes are atomic (tmp file → fsync → rename) and survive AV / OneDrive transient locks via a short retry loop. On next launch, saved sessions reopen when **Restore sessions on launch** is enabled.

Tether remembers split orientation, slot assignments and focus within the selected pane limit. Older workspaces without split information use session order. Stopped sessions stay in the sidebar without starting a process. Choose **Restart in this pane** to run one again. An unexpected failure can still be retried on the next launch.

If a workspace write fails, a notification offers **Retry**. Check disk space and permissions before retrying. The retry uses your latest changes.

Closing Tether while sessions are working asks for confirmation first. [Sessions that keep running](#sessions-that-keep-running) don't count, and they are shown again on the next launch even when **Restore sessions on launch** is off. Idle sessions close without a prompt and can be restored on the next launch.

Workspace restore keeps an opaque reference to the encrypted launch settings for each saved session. It restores the selected launch profile and any session-specific environment variables, CLI flags, and disabled inherited flags. Global defaults, environment settings, and the profile's current values are still read from current configuration, and Vault references are resolved again during launch. Older workspace entries without saved launch settings reopen with their existing metadata-only behavior.

Entries that fail to restore remain saved for the next launch, even while other sessions open or close. The error notification offers **Forget failed sessions**; confirming removes those entries from the saved workspace. Dismissing the notification keeps them saved.

### Workspace recipes

Choose **File → Workspaces…** to save the current set of sessions as a workspace recipe. A recipe stores the session labels, working directories or Coder workspace names, environment targets, CLI tools, and layout shape. It does not store terminal output, native conversation ids, or running process state.

Opening a recipe starts fresh normal CLI sessions and keeps your current sessions running. Before opening, you can select which recipe slots to start, edit each working directory, and remap each slot to Local PC, a known SSH environment, or a known Coder environment. If a saved environment was deleted, Tether shows it as missing until you choose another target.

Recipe launches validate every selected slot before any process starts. If some sessions start and another fails or you cancel the remaining work, the dialog marks started slots and lets you start only the remaining selected slots without duplicating the successful ones. **Show started sessions** switches to the sessions that did start and applies the saved layout. Closing instead leaves any already-created sessions in the sidebar without changing focus or layout.

Recipes use the same launch path as creating sessions manually. Manual CLI flags, disabled inherited flags, launch profiles, current environment defaults, and Vault references still apply at the next launch. Vault references are resolved fresh. Recipes do not stop sessions, create git worktrees, import or export files, or auto-start on app launch.

### Canvas workspace

Select **Layout → Canvas** or **View → Canvas Mode** to use movable, resizable session panels. Canvas is independent of the split layouts and their four-pane limit.

- On first use, existing sessions are placed on the canvas. Click a session in the sidebar or use **Add session** to open another panel. Selecting a session already on the canvas brings its panel into view and focuses it.
- Drag a sidebar session onto the canvas to place it at the drop position. Drag panel headers to move them and panel edges or corners to resize them.
- Click inside a terminal to type. Selecting text and scrolling terminal history keep their normal behavior; drag empty canvas space to pan.
- **Arrange panels** resizes and places all canvas panels in a grid. Panels keep a minimum usable size, so large workspaces can extend below the visible area.
- Maximize a panel with its header button or a double-click on the header. Restore returns to its previous size and location.
- **Close pane** removes the panel from the canvas and leaves its session running in the sidebar. Session stop/remove actions still control the process.
- Returning to a single or split layout keeps the canvas arrangement for later. Panel positions, sizes, stacking order, focus, and canvas position are saved with the workspace and remapped to restored sessions on launch. The selected layout mode is remembered. Restoring sessions on launch must be enabled to reopen them after quitting.

Offscreen panels detach their terminal views while their sessions keep running. Bringing a panel back into view reuses its terminal buffer. Canvas does not change the terminal stream or the behavior of Local, SSH, or Coder transports.
