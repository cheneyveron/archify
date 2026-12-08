// Fork (atlas diff): reading the baseline atlas out of Git.
//
// The baseline is the manifest directory as it was at <rev> in the repository
// that contains the manifest. Only the files an atlas consists of are exported
// (*.json, *.md, *.markdown under the manifest directory), through one
// `git ls-tree` and one `git cat-file --batch`, into a temporary directory that
// then loads like any atlas. The head side is the working tree as it is.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(cwd, args, { input, encoding = 'utf8' } = {}) {
  const result = spawnSync('git', ['--no-replace-objects', '-C', cwd, ...args], {
    encoding: encoding === 'buffer' ? null : encoding,
    input,
    stdio: 'pipe',
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
  });
  return result;
}

function ok(result) {
  return result.status === 0 && !result.error;
}

const toPosix = (value) => value.split(path.sep).join('/');

/** The repository holding `dir`: `{ root, prefix }` (prefix = dir relative to root, POSIX, '' at the root) or null. */
export function repositoryOf(dir) {
  const result = git(dir, ['rev-parse', '--show-toplevel']);
  if (!ok(result)) return null;
  const root = fs.realpathSync(result.stdout.trim());
  const real = fs.realpathSync(dir);
  const relative = path.relative(root, real);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return { root, prefix: toPosix(relative) };
}

/** Resolves a revision to a commit: `{ sha, short, subject, date }` or null. */
export function commitInfo(root, rev) {
  const resolved = git(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
  if (!ok(resolved)) return null;
  const sha = resolved.stdout.trim();
  const log = git(root, ['log', '-1', '--format=%H%x00%h%x00%s%x00%cI', sha]);
  if (!ok(log)) return { sha, short: sha.slice(0, 7), subject: '', date: '' };
  const [full, short, subject, date] = log.stdout.replace(/\n$/, '').split('\u0000');
  return { sha: full || sha, short: short || sha.slice(0, 7), subject: subject || '', date: date || '' };
}

/** Uncommitted changes (tracked or untracked) under `prefix`, ignoring `exclude` paths (POSIX, repo-relative). */
export function workingTreeDirty(root, prefix, exclude = []) {
  const result = git(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', prefix || '.']);
  if (!ok(result)) return false;
  return result.stdout.split('\u0000').filter(Boolean).some((entry) => {
    const file = entry.slice(3);
    return file && !exclude.some((skip) => file === skip || file.startsWith(`${skip}/`));
  });
}

const EXPORTED = /\.(?:json|md|markdown)$/i;

/**
 * Writes the atlas files of `prefix` at commit `sha` below `targetDir`
 * (keeping repository-relative paths). Returns the number of files written.
 */
export function exportTree(root, sha, prefix, targetDir) {
  const listing = git(root, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', ...(prefix ? [prefix] : [])]);
  if (!ok(listing)) throw new Error(`git ls-tree failed: ${(listing.stderr || '').trim()}`);
  const blobs = [];
  for (const entry of listing.stdout.split('\u0000')) {
    if (!entry) continue;
    const tab = entry.indexOf('\t');
    const [mode, type, oid] = entry.slice(0, tab).split(' ');
    const file = entry.slice(tab + 1);
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755') || !EXPORTED.test(file)) continue;
    if (file.split('/').some((segment) => segment === '..' || segment === '.git')) continue;
    blobs.push({ oid, file });
  }
  if (!blobs.length) return 0;
  const batch = git(root, ['cat-file', '--batch'], { input: blobs.map((blob) => blob.oid).join('\n') + '\n', encoding: 'buffer' });
  if (!ok(batch)) throw new Error(`git cat-file failed: ${String(batch.stderr || '').trim()}`);
  const out = batch.stdout;
  let offset = 0;
  for (const blob of blobs) {
    const newline = out.indexOf(0x0a, offset);
    const header = out.subarray(offset, newline).toString('utf8').split(' ');
    const size = Number(header[2]);
    if (header[1] !== 'blob' || !Number.isFinite(size)) throw new Error(`git cat-file returned an unexpected header for ${blob.file}`);
    const content = out.subarray(newline + 1, newline + 1 + size);
    offset = newline + 1 + size + 1;
    const destination = path.join(targetDir, ...blob.file.split('/'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, content);
  }
  return blobs.length;
}

/**
 * Files under `prefix` that differ between commit `sha` and the working tree
 * (tracked changes, staged or not, plus untracked files): `[{ status: 'A'|'M'|'D', file }]`
 * with repository-relative POSIX paths. Renames are reported as D + A.
 */
export function changedFiles(root, sha, prefix) {
  const files = new Map();
  const diff = git(root, ['diff', '--no-renames', '--name-status', '-z', sha, '--', ...(prefix ? [prefix] : ['.'])]);
  if (ok(diff)) {
    const parts = diff.stdout.split('\u0000').filter(Boolean);
    for (let index = 0; index + 1 < parts.length; index += 2) {
      const status = parts[index][0];
      files.set(parts[index + 1], status === 'A' || status === 'D' ? status : 'M');
    }
  }
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...(prefix ? [prefix] : ['.'])]);
  if (ok(untracked)) {
    for (const file of untracked.stdout.split('\u0000').filter(Boolean)) if (!files.has(file)) files.set(file, 'A');
  }
  return [...files].map(([file, status]) => ({ status, file })).sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : 0));
}
