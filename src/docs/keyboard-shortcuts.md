# Keyboard Shortcuts

The box in the title bar opens the same search as **Ctrl+P** and shows its current shortcut, including custom bindings. Press **F2** on a focused session or repo group header to rename it. Press **Enter** to save or **Escape** to cancel. Both support **Shift+F10** for their action menu. On session rows, use arrow keys to move and **Escape** to dismiss it.

The app-action shortcuts below are defaults and are **remappable** in [Settings → Shortcuts](settings.md#shortcuts). Click a row, press a new chord, and it saves immediately. Reserved chords (e.g. **Ctrl+C** for copy / SIGINT) prompt for confirmation before rebinding. Clipboard shortcuts, **Shift+F10**, and mouse gestures such as **Ctrl+scroll** and **Ctrl+click** are not entries in that editor.

A shortcut that Tether uses is not also sent to the CLI. For example, **Ctrl+B** toggles the sidebar and does not reach Claude Code, which uses the same key to move a running command to the background. To give a key back to the CLI, unbind or remap that shortcut in Settings. Pane shortcuts such as **Alt+Arrow** go to the CLI when there is no pane to move to.

## Session Management

| Shortcut | Action |
|----------|--------|
| **Ctrl+N** | Create a new session |
| **Ctrl+P** | Go to a [session, project or command](sessions.md#finding-a-session). **Shift+Enter** on a project lets you change its settings first. |
| **Ctrl+Shift+F** | Find text in the focused terminal |
| **Ctrl+Shift+↑** / **Ctrl+Shift+↓** | Jump to the previous / next `OSC 133` prompt marker in the focused terminal |
| **Ctrl+Shift+W** | Stop the active session (asks first if it is still working) |

## Navigation

| Shortcut | Action |
|----------|--------|
| **Ctrl+1** through **Ctrl+9** | Switch to the first through ninth visible session in sidebar order; sessions in collapsed groups are skipped |
| **Ctrl+Tab** | Switch back to the previously focused session (press again to toggle between your two most recent sessions) |
| **Ctrl+Shift+A** | Jump to the next session that needs you or has finished, in the [attention queue](sessions.md#attention-queue), skipping parked sessions. |

## Split Panes

| Shortcut | Action |
|----------|--------|
| **Alt+Arrow** | Focus the pane in that direction (un-maximizes if needed) |
| **Ctrl+ArrowDown** / **Ctrl+ArrowUp** | Focus the next / previous pane in layout order |
| **Alt+Shift+Arrow** | Swap the focused pane with its neighbor |

These pane shortcuts also work in **Canvas** mode. Directional navigation follows the panels' positions, and selecting an offscreen panel brings it into view. **Ctrl+P** opens or focuses a canvas panel.

Click empty canvas space, then use **Arrow keys** to pan. When a resize handle has keyboard focus, **Arrow keys** resize that edge or corner. Arrow keys inside a terminal still go to the CLI.

## Zoom & Font

| Shortcut | Action |
|----------|--------|
| **Ctrl+scroll** on a terminal pane | Change terminal font size for that pane |
| **Ctrl+=** | Zoom whole window in (UI + terminal together) |
| **Ctrl+-** | Zoom whole window out |
| **Ctrl+0** | Reset window zoom |

Window zoom affects the whole app. **Ctrl+scroll** sets a font-size override for that session's lifetime. Clear overrides with **Settings → Terminal → Reset all session font sizes**; **Ctrl+0** only resets window zoom.

## Interface

| Shortcut | Action |
|----------|--------|
| **Ctrl+B** | Toggle sidebar visibility |
| **Ctrl+,** | Open Settings |
| **Ctrl+/** | Show this Keyboard Shortcuts dialog |

**Ctrl+Shift+F5** repairs the display: it restarts Tether's graphics process so a window that stopped redrawing comes back, without ending any session. It is handled before every other shortcut, so it works while the screen is frozen. It cannot be remapped, and the shortcut editor warns before assigning it to another action. See [If the window stops updating](getting-started.md#if-the-window-stops-updating).

## Terminal

Most keyboard input goes to the active CLI. Tether handles app shortcuts, clipboard actions and terminal-protocol key encoding; supported multiline input follows the target CLI as described below. The CLI retains its own editing and permission controls.

| Shortcut | Action |
|----------|--------|
| **Ctrl+C** | Copy the selection if there is one; otherwise passes through as **SIGINT** |
| **Ctrl+Shift+C** | Copy the selection; with no selection, leave the clipboard unchanged |
| **Ctrl+V** | Paste. Uses bracketed paste when the app requests it, so a multi-line paste into Claude Code's input arrives as one block instead of a burst of submits. A screenshot or copied files are handed over as file paths, and copied to the remote machine first for SSH and Coder sessions. See [Screenshots and Files](sessions.md#screenshots-and-files) |
| **Ctrl+click** a printed URL | Open it in your browser (via `shell.openExternal`). Works both for plain URLs in the output and for OSC 8 hyperlinks, where a CLI prints clickable label text instead of the raw address — Claude Code's login flow uses one. Tether never opens a link on a bare click. While a CLI has mouse reporting on, the click belongs to the CLI instead — see [Links in full-screen apps](#links-in-full-screen-apps) |

Terminal search uses the terminal's scrollback buffer and does not send input to the CLI. Press **Enter** / **Shift+Enter** in the search bar for next / previous match, and **Esc** to close it and return focus to the same terminal.

### Selecting text in full-screen apps

Claude Code's full-screen rendering (`/tui fullscreen`, or `CLAUDE_CODE_NO_FLICKER=1`) — like other full-screen TUIs such as vim or htop — turns on **mouse reporting**. That hands your click-and-drag to the app instead of selecting text, so ordinary drag-to-select stops working. To select text natively, **hold Shift while you drag**: that bypasses the app's mouse capture and lets Tether's terminal make the selection, and **Ctrl+C** / **Ctrl+Shift+C** then copy it.

This matters most over **SSH and Coder**, where the remote CLI can't reach your local clipboard on its own. When a CLI copies to the clipboard itself — Claude Code does this over SSH using the OSC 52 escape sequence — Tether forwards it to your local clipboard automatically, so a copy inside the remote session lands on your local machine. (For safety, this is one-way: remote apps can write your clipboard, never read it. Only the pane you are working in can write it; a copy request from a background session or an unfocused pane is ignored.)

### Links in full-screen apps

Mouse reporting also hands link clicks to the app. Codex's TUI keeps it on and opens links itself, on a plain click as well as Ctrl+click. So while a CLI has mouse reporting on, Tether leaves **Ctrl+click** to the CLI rather than opening the link a second time, the same way a native terminal does. If the app doesn't open links, **Ctrl+Shift+click** keeps the click in Tether and opens the link in your browser.

### Multiline CLI prompts

In a terminal pane, **Shift+Enter** inserts a newline in supported agent CLIs. For Claude Code using Windows console input, Tether sends its **Ctrl+J** newline binding because native Claude treats modified Windows Enter as submission. Native Codex keeps its requested Windows key events, avoiding visible `[13;2u` text. Other terminal input modes keep modified Enter. **Enter** still submits normally; additional Ctrl/Alt/Meta modifiers follow the CLI's own bindings. Customized CLI keymaps can change how these keys behave. **Ctrl+J** is also a direct newline alternative in Claude Code.
