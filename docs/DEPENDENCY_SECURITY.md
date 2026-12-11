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

## Native build headers

The build dependencies use tar 8. The pinned node-gyp downloader requires the
older tar streaming API. On platforms without a node-pty prebuild, use Node 24
headers from the same Node installation. Set `npm_config_nodedir` to the Node
installation prefix containing `include/node` when running `npm ci`. Linux CI
passes that prefix directly to node-gyp.

## Windows installer dependencies

Forge 8 removes the old Electron node-gyp fork. Squirrel still requests ASAR 3
and uses temp 0.9 for temporary directories. The ASAR and rimraf overrides move
those installer paths to patched glob versions. Squirrel reads ASAR metadata and
uses temp's synchronous cleanup on exit. The Windows CI job builds the installer,
installs it silently, and smoke-tests the installed app.
