# Releasing Tether

This document is the source of truth for cutting Tether releases. `scripts/release.mjs` automates versioning, PRs, tags and publication of the attested Windows artifacts built by CI from the pushed tag. It does not replace the complete stable acceptance checks; use the staged flow below when preparing a stable milestone.

For the additional 1.0 hardening gate, see `docs/1.0_RELEASE_CHECKLIST.md`.

## Stable release acceptance

1. Fetch `github/main`, tags, releases and open PRs. Confirm the cutoff is the beta used successfully, and identify any changes since it. Daily use is meaningful soak evidence; no arbitrary extra waiting period is required.
2. Create an isolated main-based worktree and `release/v{version}` branch. Preserve active/dirty checkouts. Stable bumps minor: the 0.6.x beta train graduates to `0.7.0`.
3. Update package/lock versions and write release notes covering changes since the **previous stable**, including upgrade, persistence, transport and security impacts. Review README, architecture, roadmap, contributor/security guidance, shipped help, and site copy. Historical entries remain historical.
4. Keep runtime changes at the beta cutoff unless a release blocker requires a fix. The bundled pricing refresh is best-effort; retaining the beta's snapshot is acceptable when intentionally preserving its runtime inputs.
5. Run `npm run typecheck`, `npm run lint`, `npm run test:coverage`, `npm run test:packaging`, `npm run audit:security`, and `npm audit --omit=dev --audit-level=high`. Inspect the raw root audit too (`npm audit`); see [dependency security](docs/DEPENDENCY_SECURITY.md).
6. Build with `npm run make`, then `npm run verify:package`. Use Node 24/npm 10.9.4 in a standard installation layout so Forge can locate npm. Verify ASAR, sandboxed preloads, native bindings, bundled ConPTY DLLs and hook resources.
7. Run the packaged app with isolated user data: fresh setup, migration from the previous stable, saved preferences/launch settings, real native PTY input/output, resize, Stop, clean shutdown, and shipped documentation. Exercise changed UI behavior. A package verifier alone does not establish runtime correctness.
8. Push the release branch and open a PR. Wait for exact-head CI, Windows package verification, CodeQL and Sonar results. Review the actual Sonar quality gate; a successful scan job alone is insufficient. Do not merge/tag/publish while a required gate or runtime check is incomplete.
9. Squash-merge with an explicit subject/body. Fetch the resulting main commit and compare its tree with the verified candidate. Rebuild/retest if contents differ. Tag that exact merged commit and push the lightweight tag.
10. Publish with `prerelease: false`, mark latest, and upload the verified installer/portable assets. Check tag target, non-draft/latest status, names, byte sizes and SHA-256 against the local files. Update checks link users to the release; installation remains manual.

Current Windows releases are unsigned. State that in notes and preserve the existing JSON migration, CLI permission, host-key and raw terminal boundaries. This promotion does not claim macOS/Linux support or completion of the future 1.0 checklist.

## Windows installer acceptance

`npm run make` produces a Forge ZIP and builds a per-user Inno Setup installer from the verified Forge package. The compiler download is pinned by SHA-256. See [dependency security](docs/DEPENDENCY_SECURITY.md). Never test Setup or an uninstaller against a working profile. PR and tag jobs exercise Setup in disposable standard Windows accounts, including direct upgrades of the published 0.7.0 and 0.8.1 installers.

Exercise the interactive folder picker, cancel and retry, redirected desktop, taskbar and notification behavior, and a second drive before promotion. Use the next installer beta to verify an update from the first beta at a nondefault location. Bump the numeric package version between betas for update discovery. Keep the direct previous-stable upgrade in the final rehearsal.

## Verified CI release assets

Pushing a new release tag starts
`Verified Windows release build`. It builds that exact tagged commit, runs the
dependency gates, package verifier and Windows runtime smoke, and uploads the
installer, portable ZIP, SHA-256 checksums and GitHub provenance bundle. It does
not publish a release. Re-run manually against the tag if needed:

```bash
gh workflow run release-build.yml --ref v0.X.0
```

Use these CI-produced assets for the manual publication flow, after acceptance
checks. Download the `windows-release-v0.X.0` workflow artifact and verify each
binary's provenance, for example:

```bash
gh attestation verify Tether-0.X.0-Setup.exe --repo maxthomas95/tether
gh attestation verify Tether-0.X.0-portable.zip --repo maxthomas95/tether
```

Publish those same binaries and `SHA256SUMS`; a local rebuild has different
bytes and is not covered by the CI attestation. The release script waits for
the successful tag workflow, confirms its head SHA is the tag target, downloads
`windows-release-TAG`, verifies every `SHA256SUMS` entry, then uploads those
same files. Use the manual publication path only if the script is unavailable.

The workflow accepts tags whose commits are ancestors of main and whose
version matches package.json. Tag-based hotfix branches that have not reached
main need their existing manual release process and a separate provenance
design. Existing tags do not gain attestations retroactively. Provenance
records the build's source and workflow; Windows Authenticode signing still
requires a configured signing identity/service. Builds remain unsigned until
that integration is configured and its output verified.

## Quick start

Cut a stable release (always bumps minor, e.g. `0.5.2` → `0.6.0`):

```bash
npm run release -- stable
```

Cut a beta (bumps patch by default):

```bash
npm run release -- beta.1
```

Cut the next alpha (auto-picks the next number from GitHub releases):

```bash
npm run release -- --next
```

Resume a partially-cut release (e.g. after a build failure or after the PR wait timed out):

```bash
npm run release -- stable --resume
npm run release -- beta.1 --resume
```

Dry-run to see what would happen without making changes:

```bash
npm run release -- stable --dry-run
```

## How it works

`main` is ruleset-protected and requires pull requests. The release script cuts a `release/v{version}-{prerelease}` branch, opens a PR, enables squash auto-merge, waits for the PR to land, and then tags the merged commit on `main`. The configured CI/CodeQL checks gate the release commit just like any other PR. Sonar's quality gate is reported separately and must also be reviewed for release acceptance; it is not a required ruleset check.

## Release strategy — the train model

Decided 2026-06-09, after the stable/beta channel split. Tether runs a **release train with on-demand maintenance hotfixes**:

- **`main` is the train.** Fixes and finished features merge there. Features that need time in daily use first live on `next`, the one other long-lived branch.
- **Betas are save points, not promises.** Cut them freely from main's tip whenever there's something to test (`npm run release -- beta.N`). They're marked pre-release, so only the beta update channel sees them. There is no cost to cutting many.
- **Stable graduates a soaked beta.** When the current beta feels solid, cut `stable` — stable users get everything at once, already tested on the beta channel. Prefer shipping stable a bit *earlier* over letting main drift far ahead of the last stable tag.
- **The hotfix bar.** A fix earns a stable hotfix **only** if it is one of:
  1. a user-visible breakage on the current stable,
  2. a security issue in the *shipped app*, including Electron and the other bundled runtime dependencies (dev-tooling CVEs don't count),
  3. data loss.

  Everything else rides the train and waits for the next stable — including "valuable but preventive" fixes. Don't cut opportunistic hotfixes; they ship un-soaked code to the most risk-averse channel.
- **When a hotfix is earned:** if main has no unreleased features, the script's `hotfix.N` works directly. Otherwise use the tag-based cherry-pick flow below — squash merges make each fix a single clean `git cherry-pick`.

## Conventions

### Versioning

- `package.json` `version` is plain semver: `0.6.0`. No prerelease suffix.
- **Stable** releases always bump **minor** (`0.5.2` → `0.6.0`). Every stable release is a minor bump.
- **Beta/alpha** releases bump **patch** by default (`0.5.2` → `0.5.3`). Pass `--minor` to force a minor bump.
- **Hotfix** releases bump **patch** on top of the current stable.
- Major bumps are reserved for 1.0 and beyond.

### Release channels

| Channel | Tag format | GitHub flag | When to use |
|---------|-----------|-------------|-------------|
| `stable` | `v0.6.0` | Latest Release | Graduating betas to a stable milestone |
| `beta.N` | `v0.7.0-beta.1` | Pre-release | New features for early adopters |
| `alpha.N` | `v0.7.0-alpha.1` | Pre-release | Rough builds for internal testing |
| `next` | `next-1.0.101` | Pre-release | Experimental builds of the `next` branch. Not cut by the script; see [Next](#next) |
| `hotfix.N` | `v0.6.1-hotfix.1` | Latest Release | Urgent patches to the current stable. **Only via the script if `main` has nothing unreleased to stable** — otherwise see [Hotfixing stable when `main` has unreleased features](#hotfixing-stable-when-main-has-unreleased-features) |

What each channel promises users:

| Channel | New features | Security fixes | Expect |
|---|---|---|---|
| **Stable** | At the next stable release | As hotfixes, from 1.0 on | Software to rely on |
| **Beta** | When finished | With the next beta | The occasional bug |
| **Next** | While in progress | When `main` is next merged in | Bugs. Use at your own risk |

### Next

Next lets a feature be used every day without adding it to `main` during a soak.

- **Flow:** features go to `next`. Fixes go to `main`, and `main` is merged into `next` often. A feature that has proved itself moves to `main` by a normal PR.
- **Tags start with `next-`, never `v`.** Versions up to 0.8.2 offer every `v*` prerelease to Beta users, but cannot read a `next-` tag and skip it.
- **Version:** the stable version it builds on, with a patch from 101 up. `1.0.101` is 1.0 plus features meant for 1.1: newer than 1.0 and its fixes, older than 1.1. Setup accepts only numeric versions and refuses to go back to an older one.
- **Publish as a prerelease, never Latest,** with a note that it will have bugs.
- **Keep only the newest three releases.** Versions up to 0.8.2 read only the first 30 releases, so too many would hide Stable from them.

### Git tag

- **Stable:** `v{version}` (e.g. `v0.6.0`). No suffix.
- **Pre-release:** `v{version}-{channel}.{N}` (e.g. `v0.7.0-beta.1`).
- Lightweight tag (not annotated). Points at the squash commit merged from the release PR.

### Release branch + PR

- Branch: `release/v{version}` or `release/v{version}-{prerelease}`.
- PR title: `Release v{version}` or `Release v{version}-{prerelease}`.
- Merged via squash; branch is deleted on merge.

### CHANGELOG.md

Each release adds one section to the top, under the `# Changelog — Tether` heading:

```markdown
## [0.6.0] — 2026-05-24

### New Features
- ...

### Bug Fixes
- ...
```

For pre-release channels the heading includes the suffix: `## [0.7.0-beta.1] — 2026-05-25`.

The script auto-drafts the section with placeholders and embeds commits since the previous tag as an HTML comment. Edit the draft before the PR lands — either ahead of time, or by pushing a fixup commit to the release branch while the PR is open.

### GitHub release

- `prerelease: false` for `stable` and `hotfix.*` tags (marked as "Latest Release").
- `prerelease: true` for `alpha.*` and `beta.*` tags.
- `target_commitish: "main"`.
- `name` and `tag_name` both equal the git tag.
- `body` is the matching CHANGELOG.md section, with the heading line stripped.

### Release assets

| Asset | Source | Approx size |
|---|---|---|
| `Tether-{version}-Setup.exe` | `windows-release-TAG` CI artifact | ~188 MB |
| `Tether-{version}-portable.zip` | `windows-release-TAG` CI artifact | ~194 MB |
| `SHA256SUMS` | CI-generated checksums for the two published binaries | <1 KB |

Asset names use the **package.json version** (e.g. `0.3.0`), not the tag suffix.

## What the script does

Twelve idempotent phases. Each phase is a no-op if its work is already done, so the script is safe to re-run after a partial failure.

| # | Phase | Action | Skip condition |
|---|---|---|---|
| 1 | preflight | on `main`, tree clean, in sync with `github/main` | `--resume` relaxes branch/cleanliness checks |
| 2 | release-branch | create/checkout `release/v{version}-{prerelease}` | branch already checked out |
| 3 | version | bump `package.json` and the root/package version fields in `package-lock.json` | both already at target |
| 4 | pricing-refresh | fetch latest LiteLLM pricing JSON; overwrite `src/main/usage/litellm-prices.json` if changed | unchanged, network/parse failure (warning only) |
| 5 | changelog | draft CHANGELOG section if missing | section exists |
| 6 | commit-push | commit bump+pricing+changelog, push release branch to GitHub | remote branch up to date |
| 7 | pr | open PR via `gh`, enable squash auto-merge (fall back to direct squash) | PR already merged |
| 8 | wait-merge | poll until PR is merged (30 min timeout) | PR already merged |
| 9 | tag | fast-forward `main`, tag merged commit, push tag | tag exists locally + remotely |
| 10 | release-build | wait up to 40 minutes for the successful `Verified Windows release build` run for the exact pushed tag commit | `--local-build` |
| 11 | assets | download `windows-release-TAG`, verify its `SHA256SUMS`, and resolve the installer, portable ZIP and checksum asset | always runs |
| 12 | publish | create GitHub release + upload assets | release exists / individual asset exists |

The pricing-refresh phase is best-effort: a network or parse failure logs a warning and the release proceeds with whatever snapshot is committed. The bundled snapshot is also the offline fallback at runtime — see `src/main/usage/pricing-fetcher.ts` for the in-app refresh that runs on every launch.

If `wait-merge` times out (e.g. a required check is failing and needs attention), fix the PR, wait for it to merge, then re-run with `--resume`.

`--local-build` is an explicit emergency escape hatch for environments where
the CI artifact cannot be used. It deletes `out/make` before running `npm run
make`, then generates and uploads `SHA256SUMS` beside the locally built
installer and portable ZIP. Those locally built binaries are not covered by the
CI attestation and should not be used for the normal publication flow.

## Auth

The script prefers `gh auth token` for API auth (same creds it already uses for PR create/merge), so a green `gh auth status` is all you need. If `gh` isn't installed or hasn't logged in, it falls back to a PAT at `~/.tether/github-token` (override path with `GITHUB_TOKEN_FILE`). Either way the token needs `repo` scope.

**Never commit tokens or paste them into chat.**

## Hotfixing stable when `main` has unreleased features

The script's `hotfix.N` channel cuts its release branch **from the tip of `main`** (phase 2), same as every other channel. That is only correct when everything on `main` is shippable to stable. Once `main` carries features that have only gone out in a beta, a hotfix cut from `main` would drag those features into the stable channel.

In that situation, cut the hotfix from the **last stable tag** and cherry-pick only the commits you want:

1. **Land the fix on `main` first**, via a normal PR (squash). `main` must never miss a fix — the stable line gets a *copy*, never the original.
2. Cut the release branch from the last stable tag, not `main`:
   ```bash
   git checkout -b release/v0.6.2-hotfix.1 v0.6.1-hotfix.1
   ```
3. Cherry-pick the fix's squash commit from `main`:
   ```bash
   git cherry-pick <squash-sha>
   ```
   Every PR squash-merges to a single commit, so each fix is one clean cherry-pick. Features you don't pick simply never reach the stable line — there is nothing to exclude or revert.
4. Bump `package.json`, add the CHANGELOG section, commit as `Release v{tag}` (manual steps 2–4 below).
5. Push the branch and tag **the branch tip**, not `main`:
   ```bash
   git push -u github release/v0.6.2-hotfix.1
   git tag v0.6.2-hotfix.1 && git push github v0.6.2-hotfix.1
   ```
6. Build and publish as in the manual flow. The GitHub release targets the existing tag (`target_commitish` is ignored once the tag exists), so the release does **not** point at `main`.
7. **Never merge this branch back into `main`.** A squash PR from an old tag would diff against `main` as a mass revert of everything since that tag. The branch is a dead end by design — the fix is already on `main` from step 1. Delete the branch once the next stable supersedes it; the tag preserves the release point.

Two caveats:

- The release branch bypasses the PR checks gate (the ruleset protects `main` only). The fix itself was checked when its PR landed on `main`, but run `npx tsc --noEmit` and `npm test` on the release branch before tagging.
- `scripts/release.mjs` cannot do this yet — phase 2 hard-codes `main` as the branch base. Until the script grows a `--from <tag>` option, tag-based hotfixes are manual.

## Manual release (fallback)

Complete the acceptance gates above before merge/tag/publish. The steps below describe Git and asset operations, not a shortcut around validation. Use an isolated worktree instead of switching an active checkout, and compare the merged tree with the packaged candidate before tagging.

If the script breaks and you need to ship anyway:

1. `git checkout -b release/v0.X.0 main`
2. `npm version 0.X.0 --no-git-tag-version`
3. Edit `CHANGELOG.md` — add a section at the top
4. `git add package.json package-lock.json CHANGELOG.md && git commit -m "Release v0.X.0"`
5. `git push -u github release/v0.X.0`
6. Open a PR on GitHub, wait for checks, squash-merge
7. `git checkout main && git pull github main`
8. `git tag v0.X.0 && git push github v0.X.0`
9. `npm run make`
10. Find `out/make/inno/Tether-0.X.0-Setup.exe` and `out/make/zip/win32/x64/tether-win32-x64-0.X.0.zip`
11. On GitHub UI: create a release from the tag, paste the CHANGELOG section, upload the two files renamed to `Tether-0.X.0-Setup.exe` and `Tether-0.X.0-portable.zip`.

For beta releases, replace `v0.X.0` with `v0.X.0-beta.N` throughout and mark as pre-release on GitHub.
