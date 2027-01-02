# Network destinations and privacy controls

Use this list to configure outbound access for Tether. Each CLI also makes its own network requests. Check the CLI provider’s requirements separately.

| Destination | Purpose | Source |
|---|---|---|
| `api.github.com`, `github.com` | Auto-update check (latest GitHub Release polling) and downloading installers from the Releases page. | `src/main/update/update-checker.ts` |
| `raw.githubusercontent.com` | Daily refresh of LiteLLM model pricing JSON. Falls back to the bundled snapshot if blocked. | `src/main/usage/pricing-fetcher.ts` |
| Your Vault server | Resolving `vault://` env-var references at session start. Only contacted when Vault integration is configured. | `src/main/vault/` |
| Your SSH host(s) | SSH sessions and optional remote status hooks. | `src/main/transport/ssh-transport.ts`, `src/main/cli-config/` |
| Your Coder server | Coder workspace listing, creation, and PTY exec. Only contacted when Coder integration is configured. | `src/main/transport/coder-transport.ts` |
| `api.anthropic.com`, `platform.claude.com`, and provider endpoints used by Codex or Grok | Enabled subscription quota polling, Claude OAuth refresh, and explicit Codex or Grok account actions through the installed CLI. | `src/main/quota/quota-service.ts`, `src/main/codex/`, `src/main/grok/quota.ts` |
| Configured Git provider and clone hosts | Repository browsing, creation, and cloning through GitHub, Azure DevOps, or Gitea. | `src/main/git/` |
| Configured webhook endpoint | Optional session-state notifications. A blank URL disables them. | `src/main/notifications/` |
| Provider endpoints used by the local Codex CLI or Claude Code, whichever you choose | Optional Pip AI quips. Sharing excerpts from submitted prompts requires separate consent for the chosen backend. | `src/main/pip/`, `src/main/codex/pip-comment-client.ts`, `src/main/claude/pip-comment-client.ts` |

Launch update checks, pricing refresh, and subscription quota are on by default. Disable launch checks in **Settings → General** and quota in **Usage**. Pricing refresh has no toggle and falls back to the bundled snapshot when unavailable. Webhooks, GIFs, Pip, AI quips and prompt sharing require configuration or opt-in. Manual update checks and configured GitHub providers can still contact GitHub when launch checks are off.

Remote usage tracking returns only usage fields. Child rows also read task metadata. Opening the viewer fetches that child's transcript into memory. Disabling **Show subagents in sidebar** stops child reads. See [usage privacy](../src/docs/usage-quota.md#privacy) and [Pip consent](../src/docs/settings.md#optional-ai-quips). Review diagnostics before sharing them.

[Back to documentation](README.md) · [Tether overview](../README.md)
