# Environments

An **environment** defines where a session runs. Each one has its own connection settings, default directory, and configuration. Tether ships with a **Local** environment pre-configured and you can add SSH and Coder environments as needed.

## Environment Types

### Local

Runs the selected CLI directly on your machine via `node-pty`. No additional setup. The default Local environment cannot be deleted.

### SSH

Connects to a remote host over SSH and runs the selected CLI there. Useful for Linux VMs, dev servers, or any host you can SSH into. Tether uses `ssh2` (Node), not OpenSSH; SSH agent fallback works on Windows (OpenSSH named pipe) and POSIX (UNIX socket).

SSH environments need:

- **Host** — hostname or IP
- **Port** — SSH port (default 22)
- **Username** — your SSH user
- **Authentication** — private key path **or** password. Tether stores the *path* to the key, never the key itself. Passwords are encrypted at rest in `data.json` via the OS keychain; a private key is still preferred.
- **Working directory** — default starting directory on the remote
- **Optional sudo** — if set, every session in this environment runs `sudo -i` after connect

If the OS keychain is unavailable, Tether refuses to save or read a stored password rather than falling back to plaintext.

SSH and Coder launches use a noninteractive POSIX shell reader. Tether sends the launch configuration through stdin only after the reader confirms terminal echo is disabled; environment values and resolved Vault secrets do not enter the interactive shell's command history or bootstrap echo. The host needs `sh` and `stty`. Echo is restored before the CLI starts, and terminal output remains unchanged. If the secure reader cannot start, the session fails without sending the configuration. After the CLI exits, a login shell opens; maintenance runs instead close with the command's status.

> **Running Claude as root?** Claude Code refuses to start with `--dangerously-skip-permissions` when it detects it's running as root (via sudo, or a `root` login) unless it thinks it's in a sandbox — otherwise it exits straight back to the shell. When Tether launches Claude as root with that flag, it automatically sets `IS_SANDBOX=1` so the flag you asked for takes effect. Set `IS_SANDBOX` (or `CLAUDE_CODE_BUBBLEWRAP`) yourself in the environment's env vars to override this. This guard is POSIX-only, so local Windows sessions are unaffected. (Coder workspaces are not auto-detected — if a workspace runs as root, add `IS_SANDBOX=1` to its env vars manually.)

#### Host key verification

On first connect to a new host, Tether shows a **Host key verification** dialog (TOFU — trust on first use). Approving stores the fingerprint in `data.json` and silently re-verifies on subsequent connects. A changed key is refused without another trust prompt. If you have verified that the change is expected, revoke the old entry under **Settings → Integrations → SSH Known Hosts**, then reconnect to review the new fingerprint.

#### CLI status hooks on remote hosts

Claude Code, Codex, and Antigravity can report status in the terminal stream, including over SSH. Grok Build can send the same reports when its program-status setting allows it. When that report is missing, SSH sessions estimate status from output cadence. Enabling **Install CLI status hooks on this host** gives Claude and Codex the same hook-grade detection local sessions get.

While sessions run on the host, Tether keeps a small stdlib-only Node helper under `~/.tether` and adds additive, Tether-tagged hook entries to `~/.claude/settings.json` and `~/.codex/config.toml` there. Events travel back over a dedicated SSH channel on the same credentials and host-key trust as the session itself — no extra ports are opened. Entries and runtime files are removed when the last session in the environment ends; if Tether crashes, the leftovers are inert (the hook exits instantly when Tether is gone) and are cleaned up on the next connect.

Requirements and limits:

- The global **CLI status hooks** toggle in [Settings → Sessions](settings.md#cli-hooks) must also be on; the per-environment checkbox is a separate consent for writing to that host.
- The host needs `node` (or `nodejs`) on the PATH — without it, sessions silently fall back to cadence-only detection.
- Not available for sudo-elevated environments: the CLI runs as root, and Tether does not touch root's config files.
- If the connection to the host drops, affected sessions immediately fall back to cadence detection; Tether reconnects once and restores hook detection when it succeeds.

### Coder

Connects to [Coder](https://coder.com/) workspaces. Tether wraps the `coder ssh` command in a local PTY, so auth and routing are handled by the Coder CLI you already have installed.

Prerequisites:

- The `coder` CLI is installed and on your PATH
- You are logged in: run `coder login <deployment-url>` once in a terminal
- At least one running workspace exists, **or** a template you can create one from

Coder environments have these settings:

- **Coder CLI Path** — defaults to `coder`. Override only if the binary isn't on your PATH.
- **Allow insecure TLS for Coder API lookup** — off by default. Enable only for self-signed internal deployments whose template-parameter API cannot be verified by Node's trust store.

When you create a session in a Coder environment, the New Session dialog calls `coder list --output json` and shows your workspaces in a dropdown. You can also click **Create new workspace** to pick a template, fill in its parameters, and provision a workspace — progress streams into the dialog as the build runs. Once the workspace is running, Tether spawns `coder ssh <workspace>` and launches the selected CLI inside it.

If the template-parameter API connection stops responding for ten seconds, Tether closes the request and reports a timeout. Check the Coder deployment's connectivity and retry loading the template.

Caveats:

- Sessions launch in the workspace's default directory; there is no per-session subdirectory field
- The local conversation picker is unavailable. Restart/restore can resume a saved Claude/Codex conversation ID when its workspace, user/home and history still exist; missing Claude history starts fresh under the saved ID. See [conversation recovery](sessions.md#resume-conversation).
- Starting/stopping existing workspaces from Tether is not yet supported — only creation; manage lifecycle from the Coder web UI

## Creating an Environment

1. Click **+** beside **Environments** in the sidebar
2. Choose the type (Local, SSH, or Coder)
3. Fill in the connection details
4. Click **Create**

The new environment appears as a top-level group in the sidebar.

If an environment cannot be created or saved, the dialog stays open with your settings so you can correct them and try again.

## Environment Settings

Each environment can have:

- **Environment variables** — key-value pairs applied to all sessions in this environment. Merged with global defaults and per-session overrides (session-level wins). Values can be `vault://` references.
- **Color** — a small square beside the name in the sidebar and a thin line on top of its terminals, so you can tell machines apart at a glance. Each environment gets its own; change it under **Edit**.
- **Default working directory** — starting directory for new sessions when none is specified

## Managing Environments

Right-click an environment group in the sidebar, or use its **⋯** button, to:

- **Edit** — modify connection settings
- **CLI tools…** — check or update the CLI tools on that machine (see [CLI updates](settings.md#cli-updates))
- **Test environment…** — run an on-demand, read-only health check showing reachability, round-trip latency, OS/user, Node.js and `node:sqlite` availability, Git version, and which CLIs are installed with their versions and status-reporting capability. Never runs automatically in the background, respects prior SSH authentication failures without sending another login, and never auto-starts stopped Coder workspaces.
- **Move up** / **Move down** — change where the environment appears in the sidebar. You can also drag its header above or below another environment.
- **Delete** — remove the environment. Existing running sessions in that environment are not stopped, but you can't create new ones.

The default Local environment cannot be deleted.

## Per-Environment vs Global Settings

Settings are applied in layers:

1. **Global defaults** — set in [Settings](settings.md) (Ctrl+,)
2. **Environment defaults** — set on the environment itself
3. **Launch profile** — selected when creating a session (see [Settings](settings.md#launch-profiles))
4. **Session overrides** — set when creating a session

Env vars merge key-by-key, with later layers winning. CLI flags follow a separate additive sequence: per-tool global defaults → selected profile's per-tool flags → session flags. The launch form lets you disable inherited flags individually.
