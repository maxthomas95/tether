#!/usr/bin/env node
// Tether release script — see RELEASE.md for usage and conventions.
//
// Phases (each is a no-op if its work is already done, so the script is
// safe to re-run after a partial failure):
//   1. preflight        — branch is main, tree clean, up to date with github
//   2. release-branch   — create/checkout release/v{version}-{prerelease}
//   3. version          — bump package.json on the release branch
//   4. pricing-refresh  — fetch latest LiteLLM pricing JSON (best-effort)
//   5. changelog        — ensure a CHANGELOG.md section exists for the new version
//   6. commit-push      — commit bump+pricing+changelog, push release branch to github
//   7. pr               — open PR (or reuse existing), enable auto-merge (squash)
//   8. wait-merge       — poll until the PR is merged into main
//   9. tag              — fast-forward local main, tag the merged commit, push tag
//   10. release-build   — wait for the verified CI build of the pushed tag
//   11. assets          — download and verify CI assets (or prepare a local build)
//   12. publish         — create GitHub release + upload verified assets
//
// Usage:
//   node scripts/release.mjs stable             # cut a stable release (always minor bump)
//   node scripts/release.mjs beta.N             # cut a new beta  (patch bump)
//   node scripts/release.mjs alpha.N            # cut a new alpha (patch bump)
//   node scripts/release.mjs hotfix.N           # cut a hotfix on top of a stable
//   node scripts/release.mjs beta.1 --minor     # minor bump (e.g. 0.2.3 → 0.3.0)
//   node scripts/release.mjs stable --resume    # skip phases that are already done
//   node scripts/release.mjs beta.N --dry-run   # print what would happen
//   node scripts/release.mjs beta.N --local-build # emergency local-build escape hatch
//   node scripts/release.mjs --next             # auto-pick next prerelease number
//
// Auth:
//   The script prefers `gh auth token` (same creds gh CLI uses for PR
//   create/merge), falling back to a PAT file at ~/.tether/github-token
//   (override path with GITHUB_TOKEN_FILE). Needs `repo` scope.

import { execSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import https from 'node:https';
import { resolve, join, basename, relative, sep } from 'node:path';
import { argv, exit, platform } from 'node:process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { formatPriceTable, slimPriceTable } from '../src/main/usage/price-table.ts';

// ─── Config ──────────────────────────────────────────────────────────────────

const GITHUB_OWNER = 'maxthomas95';
const GITHUB_REPO  = 'tether';
const GITHUB_REMOTE = 'github';
const GITHUB_BASE  = 'https://api.github.com';
const DEFAULT_GITHUB_TOKEN_FILE = join(process.env.HOME || process.env.USERPROFILE, '.tether', 'github-token');

// Auto-merge waits for required status checks. Ceiling keeps us from hanging
// forever if checks stall or the PR needs manual intervention.
const MERGE_WAIT_TIMEOUT_MS = 30 * 60 * 1000;
const MERGE_WAIT_POLL_MS    = 15 * 1000;
const RELEASE_BUILD_WAIT_TIMEOUT_MS = 40 * 60 * 1000;
const RELEASE_BUILD_WAIT_POLL_MS = 15 * 1000;

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

// ─── Utilities ───────────────────────────────────────────────────────────────

const args = argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const RESUME  = args.includes('--resume');
const NEXT    = args.includes('--next');
const MINOR   = args.includes('--minor');
const LOCAL_BUILD = args.includes('--local-build');
const CHANGELOG_PLACEHOLDER = '- _(fill in)_';

// Strip control chars (including ANSI escapes and newlines) to prevent log
// forging when messages contain data from external sources like HTTP responses.
function sanitize(msg) { return String(msg).replace(/[\x00-\x1f\x7f]/g, '?'); }
function log(msg)  { console.log(`\x1b[36m▸\x1b[0m ${sanitize(msg)}`); }
function ok(msg)   { console.log(`\x1b[32m✓\x1b[0m ${sanitize(msg)}`); }
function warn(msg) { console.log(`\x1b[33m!\x1b[0m ${sanitize(msg)}`); }
function die(msg)  { console.error(`\x1b[31m✗\x1b[0m ${sanitize(msg)}`); exit(1); }

function sh(cmd, opts = {}) {
  if (DRY_RUN && opts.mutating) {
    log(`[dry-run] would run: ${cmd}`);
    return '';
  }
  return execSync(cmd, { cwd: REPO_ROOT, encoding: 'utf8', stdio: opts.inherit ? 'inherit' : 'pipe', ...opts }).toString().trim();
}

function shStream(cmd, args = []) {
  if (DRY_RUN) { log(`[dry-run] would run: ${cmd} ${args.join(' ')}`); return 0; }
  const r = spawnSync(cmd, args, { cwd: REPO_ROOT, stdio: 'inherit', shell: platform === 'win32' });
  return r.status;
}

function curlUpload(filePath, url, authHeader) {
  // Use curl for large file uploads — Node.js fetch chokes on 150MB+ bodies.
  if (DRY_RUN) { log(`[dry-run] would curl-upload ${basename(filePath)}`); return; }
  const r = spawnSync('curl', [
    '--fail', '--silent', '--show-error',
    '--connect-timeout', '30',
    '--max-time', '600',
    '-X', 'POST',
    '-H', authHeader,
    '-H', 'Content-Type: application/octet-stream',
    '--data-binary', `@${filePath}`,
    url,
  ], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) {
    const stderr = r.stderr?.toString().trim() || '';
    throw new Error(`curl upload failed (exit ${r.status}): ${stderr}`);
  }
}

function readJSON(path)  { return JSON.parse(readFileSync(path, 'utf8')); }
function writeJSON(path, obj) { writeFileSync(path, JSON.stringify(obj, null, 2) + '\n'); }

// Prefer `gh auth token` so the script reuses the same creds gh CLI is
// already using for PR create/merge. Falls back to a PAT file so users
// without gh CLI (or with a separate token) can still run releases.
function readGithubToken() {
  try {
    const r = spawnSync('gh', ['auth', 'token'], { cwd: REPO_ROOT, encoding: 'utf8' }); // NOSONAR(javascript:S4036)
    if (r.status === 0) {
      const token = (r.stdout || '').trim();
      if (token) return token;
    }
  } catch { /* gh not installed; fall through to PAT file */ }
  const tokenFile = process.env.GITHUB_TOKEN_FILE || DEFAULT_GITHUB_TOKEN_FILE;
  if (!existsSync(tokenFile)) {
    die(`No GitHub token: run \`gh auth login\` or place a PAT at ${tokenFile} (override with GITHUB_TOKEN_FILE).`);
  }
  return readFileSync(tokenFile, 'utf8').trim();
}

async function github(method, path, { body, headers, query } = {}) {
  const token = readGithubToken();
  const url = new URL(path, GITHUB_BASE);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body && !(body instanceof Buffer) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body instanceof Buffer ? body : (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub ${method} ${path} → ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

function gh(args, opts = {}) {
  if (DRY_RUN && opts.mutating) {
    log(`[dry-run] would run: gh ${args.join(' ')}`);
    return '';
  }
  // Do NOT use shell: true — on Windows it collapses args into a cmd.exe string
  // and splits values with spaces (e.g. --title "Release v0.3.0-beta.1").
  const r = spawnSync('gh', args, { cwd: REPO_ROOT, encoding: 'utf8' });
  if (r.status !== 0) {
    const stderr = r.stderr?.toString().trim() || '';
    throw new Error(`gh ${args.join(' ')} failed (exit ${r.status}): ${stderr}`);
  }
  return (r.stdout || '').trim();
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

const escapeRegex = (s) => String(s).replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

export function parseSha256Sums(contents) {
  const checksums = new Map();
  for (const [index, line] of contents.split(/\r?\n/).entries()) {
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64}) {2}([^/\\]+)$/);
    if (!match) throw new Error(`SHA256SUMS line ${index + 1} is invalid`);
    const [, hash, name] = match;
    if (checksums.has(name)) throw new Error(`SHA256SUMS lists ${name} more than once`);
    checksums.set(name, hash.toLowerCase());
  }
  if (checksums.size === 0) throw new Error('SHA256SUMS is empty');
  return checksums;
}

export function verifySha256Sums(directory, contents) {
  const checksums = parseSha256Sums(contents);
  for (const [name, expected] of checksums) {
    const filePath = resolve(directory, name);
    if (relative(directory, filePath).startsWith(`..${sep}`) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new Error(`SHA256SUMS file is missing: ${name}`);
    }
    const actual = createHash('sha256').update(readFileSync(filePath)).digest('hex');
    if (actual !== expected) throw new Error(`SHA256 mismatch for ${name}`);
  }
  return checksums;
}

function changelogSection(contents, label) {
  const heading = `## [${label}]`;
  const start = contents.indexOf(heading);
  if (start === -1) return '';
  const next = contents.indexOf('\n## [', start + heading.length);
  return contents.slice(start, next === -1 ? undefined : next);
}

export function hasChangelogPlaceholders(contents, label) {
  return changelogSection(contents, label).split(/\r?\n/).includes(CHANGELOG_PLACEHOLDER);
}

// ─── Version + prerelease resolution ─────────────────────────────────────────

function currentPackageVersion() {
  return readJSON(join(REPO_ROOT, 'package.json')).version;
}

function bumpPatch(version) {
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) die(`Cannot parse version: ${version}`);
  return `${m[1]}.${m[2]}.${parseInt(m[3], 10) + 1}`;
}

function bumpMinor(version) {
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) die(`Cannot parse version: ${version}`);
  return `${m[1]}.${parseInt(m[2], 10) + 1}.0`;
}

async function nextPrereleaseNumber(channel) {
  const releases = await github('GET', `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases`, { query: { per_page: 100 } });
  let max = 0;
  for (const r of releases) {
    const m = r.tag_name.match(new RegExp(String.raw`-${escapeRegex(channel)}\.(\d+)$`));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

function fullTag(version, prereleaseTag) {
  return prereleaseTag ? `v${version}-${prereleaseTag}` : `v${version}`;
}

function fullLabel(version, prereleaseTag) {
  return prereleaseTag ? `${version}-${prereleaseTag}` : version;
}

function releaseBranchName(version, prereleaseTag) {
  return `release/${fullTag(version, prereleaseTag)}`;
}

// ─── Phases ──────────────────────────────────────────────────────────────────

function phasePreflight() {
  log('Phase 1/12: preflight');
  const branch = sh('git rev-parse --abbrev-ref HEAD');
  if (!RESUME && !DRY_RUN && branch !== 'main') die(`Not on main (currently on ${branch})`);
  if (DRY_RUN && branch !== 'main') warn(`Not on main (currently on ${branch}); dry-run continues without switching branches`);

  const status = sh('git status --porcelain');
  if (status) {
    if (RESUME || DRY_RUN) warn(`Working tree not clean (${DRY_RUN ? '--dry-run' : '--resume'} mode, continuing):\n${status}`);
    else die(`Working tree not clean:\n${status}`);
  }

  sh(`git fetch ${GITHUB_REMOTE} main`, { mutating: true });
  const local  = sh('git rev-parse main');
  const remote = sh(`git rev-parse ${GITHUB_REMOTE}/main`);
  if (local !== remote) {
    if (RESUME || DRY_RUN) warn(`Local main differs from ${GITHUB_REMOTE}/main (${DRY_RUN ? '--dry-run' : '--resume'} mode, continuing)`);
    else die(`Local main (${local.slice(0,7)}) differs from ${GITHUB_REMOTE}/main (${remote.slice(0,7)}). Pull or push first.`);
  }
  ok('preflight passed');
}

export function localBranchExists(branch, cwd = REPO_ROOT) {
  // List local refs with a fixed command. An empty list is valid, while Git errors still propagate.
  const refs = sh('git for-each-ref --format="%(refname)" refs/heads/', { cwd });
  return refs.split(/\r?\n/).includes(`refs/heads/${branch}`);
}

function phaseReleaseBranch(version, prereleaseTag) {
  log(`Phase 2/12: release branch`);
  const branch = releaseBranchName(version, prereleaseTag);
  const currentBranch = sh('git rev-parse --abbrev-ref HEAD');

  if (currentBranch === branch) {
    ok(`already on ${branch}`);
    return branch;
  }
  if (localBranchExists(branch)) {
    sh(`git checkout ${branch}`, { mutating: true });
    ok(`checked out existing ${branch}`);
    return branch;
  }
  sh(`git checkout -b ${branch} main`, { mutating: true });
  ok(`created ${branch} from main`);
  return branch;
}

function phaseVersion(targetVersion) {
  log(`Phase 3/12: version → ${targetVersion}`);
  const pkgPath = join(REPO_ROOT, 'package.json');
  const pkg = readJSON(pkgPath);
  if (pkg.version !== targetVersion) {
    pkg.version = targetVersion;
    if (!DRY_RUN) writeJSON(pkgPath, pkg);
    ok(`bumped package.json to ${targetVersion}`);
  } else {
    ok(`package.json already at ${targetVersion}`);
  }

  // Patch only the top two "version" fields in package-lock.json (root +
  // packages[""]). A JSON round-trip would normalize CRLF→LF on Windows
  // and reformat thousands of unrelated lines, so do a targeted text
  // replacement instead.
  const lockPath = join(REPO_ROOT, 'package-lock.json');
  const lockOriginal = readFileSync(lockPath, 'utf8');
  let versionMatches = 0;
  const lockPatched = lockOriginal.replace(/"version": "[^"]*"/g, (match) => {
    versionMatches += 1;
    return versionMatches <= 2 ? `"version": "${targetVersion}"` : match;
  });
  if (versionMatches < 2) {
    die('package-lock.json: expected at least 2 "version" fields (root + packages[""])');
  }
  if (lockPatched !== lockOriginal) {
    if (!DRY_RUN) writeFileSync(lockPath, lockPatched);
    ok(`bumped package-lock.json to ${targetVersion}`);
  } else {
    ok(`package-lock.json already at ${targetVersion}`);
  }
}

// LiteLLM publishes pricing for hundreds of models in a single JSON file
// on the main branch of their repo. We vendor a snapshot at
// src/main/usage/litellm-prices.json so installs work offline; this phase
// keeps the snapshot fresh on every release. Best-effort: a network or
// parse failure logs a warning and the release proceeds with whatever is
// committed.
const LITELLM_PRICING_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const LITELLM_PRICING_PATH = join(REPO_ROOT, 'src', 'main', 'usage', 'litellm-prices.json');
const LITELLM_SENTINEL_KEYS = ['claude-sonnet-4-5', 'claude-3-5-sonnet-20241022', 'claude-opus-4-5', 'gpt-4o'];
const LITELLM_FETCH_TIMEOUT_MS = 30_000;
const LITELLM_MAX_BYTES = 64 * 1024 * 1024;

function fetchLitellmPricing() {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = https.get(LITELLM_PRICING_URL, {
      headers: { 'User-Agent': 'tether-release-script', Accept: 'application/json' },
      timeout: LITELLM_FETCH_TIMEOUT_MS,
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        rejectPromise(new Error(`unexpected status ${res.statusCode}`));
        return;
      }
      const chunks = [];
      let received = 0;
      let aborted = false;
      res.on('data', (chunk) => {
        if (aborted) return;
        received += chunk.length;
        if (received > LITELLM_MAX_BYTES) {
          aborted = true;
          req.destroy(new Error(`response exceeded ${LITELLM_MAX_BYTES} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => { if (!aborted) resolvePromise(Buffer.concat(chunks)); });
      res.on('error', rejectPromise);
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', rejectPromise);
  });
}

async function phasePricingRefresh() {
  log('Phase 4/12: refresh LiteLLM pricing snapshot');
  if (DRY_RUN) {
    log('[dry-run] would fetch latest LiteLLM pricing JSON');
    return;
  }

  let body;
  try {
    body = await fetchLitellmPricing();
  } catch (e) {
    warn(`pricing refresh skipped: ${e.message}. Releasing with committed snapshot.`);
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(body.toString('utf8'));
  } catch (e) {
    warn(`pricing refresh skipped: response is not valid JSON (${e.message}). Releasing with committed snapshot.`);
    return;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    warn('pricing refresh skipped: response is not a JSON object. Releasing with committed snapshot.');
    return;
  }
  const hasSentinel = LITELLM_SENTINEL_KEYS.some((k) => Object.prototype.hasOwnProperty.call(parsed, k));
  if (!hasSentinel) {
    warn('pricing refresh skipped: response missing sentinel keys. Releasing with committed snapshot.');
    return;
  }

  // Ship only what Tether reads; the full list is several times larger.
  const snapshot = Buffer.from(formatPriceTable(slimPriceTable(parsed)), 'utf8');

  // Compare byte-for-byte with the committed file. The phaseCommitPush
  // step already runs `git diff` and only commits when something changed,
  // but bailing here keeps the log clean and avoids touching mtime.
  if (existsSync(LITELLM_PRICING_PATH)) {
    const current = readFileSync(LITELLM_PRICING_PATH);
    if (current.equals(snapshot)) {
      ok('pricing JSON unchanged, skipping');
      return;
    }
  }

  writeFileSync(LITELLM_PRICING_PATH, snapshot);
  ok(`refreshed pricing snapshot (${snapshot.length} bytes)`);
}

function phaseChangelog(version, prereleaseTag) {
  log(`Phase 5/12: changelog`);
  const label = fullLabel(version, prereleaseTag);
  const path = join(REPO_ROOT, 'CHANGELOG.md');
  const content = readFileSync(path, 'utf8');
  const heading = `## [${label}]`;
  if (content.includes(heading)) {
    ok(`CHANGELOG.md already has section for ${label}`);
    return;
  }
  let prevTag = '';
  try { prevTag = sh('git describe --tags --abbrev=0 HEAD'); } catch { /* no prior tag */ }
  const range = prevTag ? `${prevTag}..HEAD` : '';
  const commits = prevTag ? sh(`git log ${range} --oneline --no-merges`) : '';
  const today = new Date().toISOString().slice(0, 10);
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const draft = [
    `## [${label}] — ${today}`,
    '',
    '### New Features',
    '- _(fill in)_',
    '',
    '### Bug Fixes',
    '- _(fill in)_',
    '',
    commits ? '<!-- commits since previous tag (delete this block before release):' : '',
    commits || '',
    commits ? '-->' : '',
    '',
    '---',
    '',
  ].filter(Boolean).join(eol);
  const insertAfter = `---${eol}${eol}`;
  const idx = content.indexOf(insertAfter);
  if (idx === -1) die('Could not find insertion point in CHANGELOG.md (expected `---` separator after header)');
  const newContent = content.slice(0, idx + insertAfter.length) + draft + content.slice(idx + insertAfter.length);
  if (!DRY_RUN) writeFileSync(path, newContent);
  warn(`Drafted CHANGELOG.md section for ${label}. Edit it before the PR merges if needed.`);
}

function phaseCommitPush(version, prereleaseTag, branch) {
  log(`Phase 6/12: commit + push release branch`);

  const label = fullLabel(version, prereleaseTag);
  const changelog = readFileSync(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
  if (hasChangelogPlaceholders(changelog, label)) {
    die(`CHANGELOG.md section for ${label} still contains ${CHANGELOG_PLACEHOLDER}. Fill in the release notes, then rerun with --resume.`);
  }
  if (DRY_RUN) {
    log(`[dry-run] would commit and push release changes to ${branch}`);
    return;
  }

  const releaseFileDiff = sh('git diff --name-only HEAD -- package.json package-lock.json CHANGELOG.md src/main/usage/litellm-prices.json');
  if (releaseFileDiff) {
    sh('git add package.json package-lock.json CHANGELOG.md src/main/usage/litellm-prices.json', { mutating: true });
    const msg = `Release ${fullTag(version, prereleaseTag)}`;
    sh(`git commit -m "${msg}"`, { mutating: true });
    ok(`committed bump to ${branch}`);
  } else {
    ok(`no release-file changes to commit (already committed or no diff)`);
  }

  let ahead = '0';
  try {
    ahead = sh(`git rev-list ${GITHUB_REMOTE}/${branch}..${branch} --count`);
  } catch {
    // Remote branch doesn't exist yet — everything is "ahead".
    ahead = sh(`git rev-list ${branch} --count`);
  }
  if (parseInt(ahead, 10) > 0) {
    sh(`git push -u ${GITHUB_REMOTE} ${branch}`, { mutating: true });
    ok(`pushed ${branch} to ${GITHUB_REMOTE}`);
  } else {
    ok(`${branch} already up to date on ${GITHUB_REMOTE}`);
  }
}

async function phasePR(version, prereleaseTag, branch) {
  log(`Phase 7/12: pull request`);
  const tag = fullTag(version, prereleaseTag);
  const title = `Release ${tag}`;
  if (DRY_RUN) {
    log(`[dry-run] would create or reuse PR: ${title}`);
    return { number: 0, state: 'OPEN' };
  }

  const existing = JSON.parse(gh(['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,url,mergedAt']) || '[]');
  let pr = existing[0];

  if (pr && pr.state === 'MERGED') {
    ok(`PR #${pr.number} already merged`);
    return pr;
  }

  if (!pr) {
    const body = `Automated release PR for \`${tag}\`.\n\nSee CHANGELOG.md for details.`;
    gh(['pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', body], { mutating: true });
    const created = JSON.parse(gh(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,state,url']));
    pr = created[0];
    ok(`opened PR #${pr.number}: ${pr.url}`);
  } else {
    ok(`PR #${pr.number} already open`);
  }

  if (!DRY_RUN) {
    try {
      gh(['pr', 'merge', String(pr.number), '--squash', '--auto', '--delete-branch'], { mutating: true });
      ok(`auto-merge enabled on PR #${pr.number}`);
    } catch (e) {
      // Auto-merge may not be enabled on the repo, or the PR may already be mergeable — try a direct squash-merge.
      try {
        gh(['pr', 'merge', String(pr.number), '--squash', '--delete-branch'], { mutating: true });
        ok(`squash-merged PR #${pr.number} directly`);
      } catch (e2) {
        warn(`merge commands failed (PR may need manual attention): ${String(e2).split('\n')[0]}`);
      }
    }
  }
  return pr;
}

async function phaseWaitMerge(pr) {
  log(`Phase 8/12: wait for merge`);
  if (DRY_RUN) { ok('skip wait (dry-run)'); return; }
  if (pr.state === 'MERGED' || pr.mergedAt) { ok(`PR #${pr.number} already merged`); return; }

  const deadline = Date.now() + MERGE_WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const view = JSON.parse(gh(['pr', 'view', String(pr.number), '--json', 'state,mergedAt,mergeCommit']));
    if (view.state === 'MERGED') { ok(`PR #${pr.number} merged`); return; }
    if (view.state === 'CLOSED') die(`PR #${pr.number} was closed without merging`);
    await sleep(MERGE_WAIT_POLL_MS);
    log(`  ...still waiting (state: ${view.state})`);
  }
  die(`Timed out after ${MERGE_WAIT_TIMEOUT_MS / 60000} min waiting for PR #${pr.number}. Re-run with --resume once it merges.`);
}

function phaseTag(version, prereleaseTag) {
  log(`Phase 9/12: tag main`);
  const tag = fullTag(version, prereleaseTag);

  sh(`git fetch ${GITHUB_REMOTE} main`, { mutating: true });
  const currentBranch = sh('git rev-parse --abbrev-ref HEAD');
  if (currentBranch !== 'main') {
    sh('git checkout main', { mutating: true });
  }
  sh(`git merge --ff-only ${GITHUB_REMOTE}/main`, { mutating: true });

  const tagExists = sh(`git tag -l ${tag}`);
  if (!tagExists) {
    sh(`git tag ${tag}`, { mutating: true });
    ok(`tagged ${tag}`);
  } else {
    ok(`tag ${tag} already exists locally`);
  }

  const remoteTag = sh(`git ls-remote ${GITHUB_REMOTE} refs/tags/${tag}`);
  if (!remoteTag) {
    sh(`git push ${GITHUB_REMOTE} ${tag}`, { mutating: true });
    ok(`pushed tag ${tag} to ${GITHUB_REMOTE}`);
  } else {
    if (!DRY_RUN) {
      const localTagCommit = sh(`git rev-parse ${tag}`);
      const remoteTagCommit = remoteTag.split(/\s+/)[0];
      if (remoteTagCommit !== localTagCommit) {
        die(`remote tag ${tag} points to ${remoteTagCommit}, not local tagged commit ${localTagCommit}`);
      }
    }
    ok(`tag ${tag} already on ${GITHUB_REMOTE}`);
  }
  if (DRY_RUN) return { tag, commitSha: '<dry-run>' };
  return { tag, commitSha: sh(`git rev-parse ${tag}`) };
}

function findFirst(dir, predicate) {
  if (!existsSync(dir)) return null;
  const hits = readdirSync(dir).filter(predicate);
  return hits.length ? join(dir, hits[0]) : null;
}

function locateArtifacts(version) {
  const setupDir = join(REPO_ROOT, 'out', 'make', 'inno');
  const zipDir      = join(REPO_ROOT, 'out', 'make', 'zip', 'win32', 'x64');
  const setupPath = findFirst(setupDir, f => f === `Tether-${version}-Setup.exe`);
  const zipPath   = findFirst(zipDir, f => f.toLowerCase().endsWith('.zip') && f.includes(version));
  return { setupPath, zipPath };
}

async function phaseReleaseBuild(tag, commitSha, version) {
  if (LOCAL_BUILD) return { localPaths: phaseLocalBuild(version) };
  log(`Phase 10/12: verified CI release build for ${tag}`);
  if (DRY_RUN) {
    log(`[dry-run] would wait up to ${RELEASE_BUILD_WAIT_TIMEOUT_MS / 60000} min for Verified Windows release build at ${commitSha}`);
    return { runId: '<dry-run>', tag, commitSha };
  }

  const deadline = Date.now() + RELEASE_BUILD_WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await github('GET', `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/release-build.yml/runs`, {
      query: { event: 'push', branch: tag, per_page: 100 },
    });
    const run = response.workflow_runs.find(candidate => candidate.event === 'push'
      && candidate.head_branch === tag && candidate.head_sha === commitSha);
    if (!run) {
      log('  ...waiting for the tag workflow run to appear');
      await sleep(RELEASE_BUILD_WAIT_POLL_MS);
      continue;
    }
    if (run.head_sha !== commitSha) die(`Verified Windows release build run ${run.id} targets ${run.head_sha}, not tagged commit ${commitSha}`);
    if (run.status !== 'completed') {
      log(`  ...run ${run.id} is ${run.status}`);
      await sleep(RELEASE_BUILD_WAIT_POLL_MS);
      continue;
    }
    if (run.conclusion !== 'success') {
      die(`Verified Windows release build run ${run.id} completed with ${run.conclusion || 'no conclusion'}: ${run.html_url}`);
    }
    ok(`verified CI run ${run.id} succeeded for ${commitSha.slice(0, 7)}`);
    return { runId: run.id, tag, commitSha };
  }
  die(`Timed out after ${RELEASE_BUILD_WAIT_TIMEOUT_MS / 60000} min waiting for Verified Windows release build for ${tag}. Re-run with --resume.`);
}

function phaseLocalBuild(version) {
  log('Phase 10/12: local build (--local-build)');
  const makeDir = join(REPO_ROOT, 'out', 'make');
  if (DRY_RUN) {
    log(`[dry-run] would delete ${makeDir} before npm run make`);
    log('[dry-run] would run: npm run make');
    return { setupPath: '<dry-run>', zipPath: '<dry-run>' };
  }
  rmSync(makeDir, { recursive: true, force: true });
  ok('removed out/make before local build');
  const code = shStream('npm', ['run', 'make']);
  if (code !== 0) die(`npm run make failed (exit ${code})`);
  const { setupPath, zipPath } = locateArtifacts(version);
  if (!setupPath) die(`Setup.exe matching version ${version} not found under out/make/inno/`);
  if (!zipPath)   die(`Portable zip matching version ${version} not found under out/make/zip/win32/x64/`);
  ok(`found Setup.exe: ${basename(setupPath)}`);
  ok(`found portable zip: ${basename(zipPath)}`);
  return { setupPath, zipPath };
}

function findUniqueFile(root, name) {
  const matches = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name === name) matches.push(path);
    }
  };
  visit(root);
  if (matches.length !== 1) throw new Error(`Expected exactly one ${name} in downloaded artifact; found ${matches.length}`);
  return matches[0];
}

function createLocalChecksums(setupPath, zipPath, setupName, zipName) {
  const directory = mkdtempSync(join(tmpdir(), 'tether-release-local-'));
  const lines = [[setupName, setupPath], [zipName, zipPath]].map(([name, path]) =>
    `${createHash('sha256').update(readFileSync(path)).digest('hex')}  ${name}`);
  const sumsPath = join(directory, 'SHA256SUMS');
  writeFileSync(sumsPath, `${lines.join('\n')}\n`, 'ascii');
  return { sumsPath, cleanupDirectory: directory };
}

function phaseAssets(version, build) {
  log('Phase 11/12: release assets');
  const setupName = `Tether-${version}-Setup.exe`;
  const zipName   = `Tether-${version}-portable.zip`;
  if (DRY_RUN) {
    if (LOCAL_BUILD) {
      log('[dry-run] would prepare local installer, portable ZIP, and SHA256SUMS');
    } else {
      log(`[dry-run] would download and verify windows-release-${build.tag}`);
    }
    return { assets: [{ path: '<dry-run>', name: setupName }, { path: '<dry-run>', name: zipName }, { path: '<dry-run>', name: 'SHA256SUMS' }] };
  }
  let setupPath;
  let zipPath;
  let sumsPath;
  let cleanupDirectory;
  if (build.localPaths) {
    ({ setupPath, zipPath } = build.localPaths);
    ({ sumsPath, cleanupDirectory } = createLocalChecksums(setupPath, zipPath, setupName, zipName));
    ok('generated SHA256SUMS for local build');
  } else {
    const directory = mkdtempSync(join(tmpdir(), `tether-release-${build.tag}-`));
    cleanupDirectory = directory;
    try {
      gh(['run', 'download', String(build.runId), '-n', `windows-release-${build.tag}`, '-D', directory], { mutating: true });
      sumsPath = findUniqueFile(directory, 'SHA256SUMS');
      const checksums = verifySha256Sums(dirname(sumsPath), readFileSync(sumsPath, 'utf8'));
      if (!checksums.has(setupName) || !checksums.has(zipName)) {
        throw new Error(`SHA256SUMS must list ${setupName} and ${zipName}`);
      }
      setupPath = resolve(dirname(sumsPath), setupName);
      zipPath = resolve(dirname(sumsPath), zipName);
      ok(`downloaded and verified CI artifact from run ${build.runId}`);
    } catch (error) {
      rmSync(directory, { recursive: true, force: true });
      throw error;
    }
  }
  ok(`will upload as ${setupName} (${(statSync(setupPath).size / 1024 / 1024).toFixed(1)} MB)`);
  ok(`will upload as ${zipName} (${(statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB)`);
  return { assets: [
    { path: setupPath, name: setupName },
    { path: zipPath,   name: zipName },
    { path: sumsPath,  name: 'SHA256SUMS' },
  ], cleanupDirectory };
}

async function phasePublishGithub(version, prereleaseTag, assets) {
  log(`Phase 12/12: publish to GitHub`);
  const tag = fullTag(version, prereleaseTag);
  const label = fullLabel(version, prereleaseTag);
  // Convention: stable (no suffix) and hotfix.* = full release; beta.* = GitHub prerelease; alpha.* = GitHub prerelease.
  const isPrerelease = !!prereleaseTag && (prereleaseTag.startsWith('alpha.') || prereleaseTag.startsWith('beta.'));

  if (DRY_RUN) {
    log(`[dry-run] would create or reuse GitHub release ${tag} and upload ${assets.map(asset => asset.name).join(', ')}`);
    return;
  }

  const changelog = readFileSync(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
  const sectionRe = new RegExp(String.raw`(## \[${escapeRegex(label)}\][\s\S]*?)(?=\n## \[|$)`);
  const sectionMatch = changelog.match(sectionRe);
  let body = sectionMatch ? sectionMatch[1].trim() : `Release ${tag}`;
  body = body.replace(/^## \[.*?\][^\n]*\n+/, '');
  body = body.replace(/\n+---\s*$/, '').trim();

  const tagUrl = `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/ref/tags/${tag}`;
  try {
    await github('GET', tagUrl);
  } catch {
    die(`tag ${tag} not found on GitHub — phaseTag should have pushed it`);
  }
  ok(`tag ${tag} exists on GitHub`);

  let release = null;
  try {
    release = await github('GET', `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/${tag}`);
    ok(`GitHub release ${tag} already exists (id ${release.id})`);
  } catch (e) {
    if (!String(e).includes('404')) throw e;
  }

  if (!release) {
    if (DRY_RUN) { log(`[dry-run] would create GitHub release ${tag}`); return; }
    release = await github('POST', `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases`, {
      body: {
        tag_name: tag,
        target_commitish: 'main',
        name: tag,
        body,
        draft: false,
        prerelease: isPrerelease,
      },
    });
    ok(`created GitHub release ${tag} (id ${release.id})`);
  }

  const existing = new Set((release.assets || []).map(a => a.name));
  for (const asset of assets) {
    if (existing.has(asset.name)) {
      ok(`GitHub asset ${asset.name} already uploaded`);
      continue;
    }
    if (DRY_RUN) { log(`[dry-run] would upload ${asset.name} to GitHub`); continue; }
    log(`uploading ${asset.name} to GitHub...`);
    const ghUploadUrl = `https://uploads.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/${release.id}/assets?name=${encodeURIComponent(asset.name)}`;
    curlUpload(asset.path, ghUploadUrl, `Authorization: Bearer ${readGithubToken()}`);
    ok(`uploaded ${asset.name} to GitHub`);
  }

  console.log(`\n\x1b[32m✓\x1b[0m GitHub release published: https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/${tag}\n`);
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const isStable = args.includes('stable');
  let prereleaseTag = args.find(a => /^(alpha|beta|hotfix)\.\d+$/.test(a)) || null;
  if (!prereleaseTag && !isStable && NEXT) {
    const channel = args.find(a => /^(alpha|beta|hotfix)$/.test(a)) || 'alpha';
    const n = await nextPrereleaseNumber(channel);
    prereleaseTag = `${channel}.${n}`;
    log(`auto-picked prerelease tag: ${prereleaseTag}`);
  }
  if (!prereleaseTag && !isStable) die('Usage: node scripts/release.mjs <stable | alpha|beta|hotfix>.N [--minor] [--resume] [--dry-run]   (or: --next)');

  // --resume reuses current pkg version; --minor bumps minor; default bumps patch.
  // Stable releases always bump minor (0.5.2 → 0.6.0).
  const cur = currentPackageVersion();
  const tagForCur = fullTag(cur, prereleaseTag);
  const tagExists = sh(`git tag -l ${tagForCur}`);
  let targetVersion;
  if (tagExists) {
    targetVersion = cur;
    log(`resuming: tag ${tagForCur} already exists, using current package version ${cur}`);
  } else if (RESUME) {
    targetVersion = cur;
    log(`resuming: using current package version ${cur} (${prereleaseTag || 'stable'})`);
  } else if (isStable || MINOR) {
    targetVersion = bumpMinor(cur);
    log(`current package version: ${cur} → target: ${targetVersion} (${prereleaseTag || 'stable'}, minor bump)`);
  } else {
    targetVersion = bumpPatch(cur);
    log(`current package version: ${cur} → target: ${targetVersion} (${prereleaseTag})`);
  }

  phasePreflight();
  const branch = phaseReleaseBranch(targetVersion, prereleaseTag);
  phaseVersion(targetVersion);
  await phasePricingRefresh();
  phaseChangelog(targetVersion, prereleaseTag);
  phaseCommitPush(targetVersion, prereleaseTag, branch);
  const pr = await phasePR(targetVersion, prereleaseTag, branch);
  await phaseWaitMerge(pr);
  const tag = phaseTag(targetVersion, prereleaseTag);
  const build = await phaseReleaseBuild(tag.tag, tag.commitSha, targetVersion);
  const prepared = phaseAssets(targetVersion, build);
  try {
    await phasePublishGithub(targetVersion, prereleaseTag, prepared.assets);
  } finally {
    if (prepared.cleanupDirectory) rmSync(prepared.cleanupDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => die(e.stack || String(e)));
}
