# Dependency security checks

Run `npm run audit:security` (the full tree, failing on high or critical) and
`npm audit --omit=dev --audit-level=high` (runtime only) before release. Both
run in CI and in the tagged release build. The 1.0 target is a clean raw
`npm audit` with no findings at any severity.

The `npm audit` CI job is informational on pull requests: a newly published
advisory in an unrelated dependency should not block every PR. Releases still
require it, because the verified release build runs both audits.

PR dependency review separately rejects newly introduced high/critical
vulnerabilities from GitHub's dependency graph, including fork PRs. It does not
replace the audits above. If an update introduces an advisory, review and fix
the dependency change rather than adding a broad advisory exclusion.

`overrides` in `package.json` pins patched build tools that their parents do not
ask for yet. `@electron/asar` 4.3.4 asks for glob 14, but the fixes are only in
glob 15, so glob is pinned there. Exact pins do not move on their own: check them
when `npm audit` reports a finding, and drop each once its parent catches up.

## Native build headers

The build dependencies use tar 8. The pinned node-gyp downloader requires the
older tar streaming API. On platforms without a node-pty prebuild, use Node 24
headers from the same Node installation. Set `npm_config_nodedir` to the Node
installation prefix containing `include/node` when running `npm ci`. Linux CI
passes that prefix directly to node-gyp.

## Windows installer dependencies

Forge 8 builds the app and portable ZIP. The Windows make step downloads the
[Inno Setup compiler](https://github.com/jrsoftware/issrc/releases/tag/is-7_1_1)
in portable mode, checks its SHA-256 before execution and removes its temporary
directory on exit. Review both version and digest in `scripts/make-installer.mjs`
when upgrading it. Setup sets `RedirectionGuard=no`. Inno Setup 7.1.1 passes that
guard to the apps a per-user Setup launches, which would stop every terminal from
following user-made junctions. Revisit the setting once an Inno release fixes that. The new installer never executes legacy uninstall commands.

The fixed [Squirrel inventory](../installer/legacy.json.gz) holds relative file
names, release membership and SHA-256 digests from the 30 [pinned releases](../installer/releases.json).
The build verifies its digest and rejects unsafe paths and duplicates.
To compare the catalog with original release files without running them, use
`node scripts/verify-legacy.mjs <release-folder> <absolute-7z-path> [tags...]`.
Only matching files under the validated per-user legacy root may be retired.
Windows CI installs digest-checked public releases in disposable accounts and
tests migration, startup, credential recovery, repair and uninstall.
