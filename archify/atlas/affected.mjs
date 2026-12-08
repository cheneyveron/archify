// Fork (atlas phase 3): `archify atlas affected` — which nodes and connections
// cite the files an agent just changed, and which Markdown bodies to update.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { atlasDiagnostic } from './manifest.mjs';
import { normalizeSourcePath } from './repositories.mjs';

const toPosix = (value) => value.split(path.sep).join('/');

function git(cwd, args) {
  const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return { ok: !result.error && result.status === 0, stdout: result.stdout ?? '' };
}

function realOrResolved(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    // A deleted file: resolve its nearest existing parent so symlinked roots still match.
    const parent = path.dirname(file);
    if (parent === file) return file;
    return path.join(realOrResolved(parent), path.basename(file));
  }
}

/** Maps a user-given file to { repo, path } or { unresolved, reason }. */
function resolveFile(value, repos, cwd) {
  const colon = value.indexOf(':');
  if (colon > 0 && repos.has(value.slice(0, colon)) && !path.isAbsolute(value)) {
    const normalized = normalizeSourcePath(value.slice(colon + 1));
    return normalized.path ? { repo: value.slice(0, colon), path: normalized.path, given: value } : { unresolved: value, reason: normalized.reason };
  }
  const absolute = realOrResolved(path.resolve(cwd, value));
  let best = null;
  for (const repo of repos.values()) {
    if (!repo.root) continue;
    const relative = path.relative(repo.root, absolute);
    if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
    if (!best || repo.root.length > best.repo.root.length) best = { repo, relative };
  }
  if (!best) return { unresolved: value, reason: 'not inside any available declared repository (use <repo>:<path>)' };
  return { repo: best.repo.id, path: best.relative ? toPosix(best.relative) : '.', given: value };
}

/** Files changed since `rev` in a repository (tracked diff against the working tree, plus untracked files). */
function changedSince(repo, rev) {
  if (!git(repo.root, ['rev-parse', '--verify', '-q', `${rev}^{commit}`]).ok) return null;
  const diff = git(repo.root, ['diff', '--name-only', '--relative', '--no-renames', rev, '--']);
  const untracked = git(repo.root, ['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...diff.stdout.split('\n'), ...untracked.stdout.split('\n')].map((line) => line.trim()).filter(Boolean))];
}

/**
 * Returns { files, unresolved, skipped, matches, diagnostics }.
 * `files`: user paths and/or `<repo>:<path>`; `since`: ['<rev>' | '<repo>=<rev>'].
 */
export function affectedReferences(atlas, check, { files = [], since = [], cwd = process.cwd() } = {}) {
  const repos = check.resolved.repos;
  const diagnostics = [];
  const changed = [];
  const unresolved = [];
  const skipped = [];
  for (const value of files) {
    const resolved = resolveFile(value, repos, cwd);
    if (resolved.unresolved) unresolved.push({ file: resolved.unresolved, reason: resolved.reason });
    else changed.push(resolved);
  }
  for (const value of since) {
    const at = value.indexOf('=');
    const scoped = at > 0 && repos.has(value.slice(0, at));
    const rev = scoped ? value.slice(at + 1) : value;
    for (const repo of repos.values()) {
      if (scoped && repo.id !== value.slice(0, at)) continue;
      if (!repo.available || !repo.git.isRepo) {
        skipped.push({ repo: repo.id, since: rev, reason: repo.available ? 'not a Git repository' : 'not available on this machine' });
        continue;
      }
      const list = changedSince(repo, rev);
      if (!list) {
        skipped.push({ repo: repo.id, since: rev, reason: `${rev} is not a commit here` });
        continue;
      }
      for (const file of list) changed.push({ repo: repo.id, path: file, given: `${repo.id}:${file} (since ${rev})` });
    }
  }
  const unique = [...new Map(changed.map((entry) => [`${entry.repo}\0${entry.path}`, entry])).values()];
  const byRepo = new Map();
  for (const entry of unique) {
    if (!byRepo.has(entry.repo)) byRepo.set(entry.repo, []);
    byRepo.get(entry.repo).push(entry.path);
  }

  const groups = new Map();
  for (const reference of check.references) {
    if (!reference.repoId) continue;
    const normalized = reference.normalizedPath ?? normalizeSourcePath(reference.authored.path).path;
    if (!normalized) continue;
    const touched = (byRepo.get(reference.repoId) || []).filter((file) => normalized === '.' || file === normalized || file.startsWith(`${normalized}/`));
    if (!touched.length) continue;
    const key = `${reference.diagram}\0${reference.owner}`;
    if (!groups.has(key)) {
      groups.set(key, {
        diagram: reference.diagram,
        facet: reference.facet,
        input: reference.input,
        inputPath: toPosix(path.relative(atlas.manifestDir, reference.input)),
        owner: { kind: reference.ownerKind, id: reference.ownerId, label: reference.ownerLabel, ...(reference.entity ? { entity: reference.entity } : {}) },
        bodies: reference.bodies.map((body) => ({ path: body.manifestPath, file: body.file, ...(body.title ? { title: body.title } : {}) })),
        references: [],
      });
    }
    groups.get(key).references.push({
      pointer: reference.pointer,
      repo: reference.repoId,
      path: normalized,
      ...(reference.authored.line ? { line: reference.authored.line } : {}),
      ...(reference.authored.end_line ? { end_line: reference.authored.end_line } : {}),
      changedFiles: touched,
      status: reference.status,
    });
  }
  for (const entry of unresolved) {
    diagnostics.push(atlasDiagnostic('atlas/affected-unresolved', `${entry.file}: ${entry.reason}.`, { severity: 'warning', subject: { file: entry.file } }));
  }
  return { files: unique, unresolved, skipped, matches: [...groups.values()], diagnostics };
}

export function formatAffected(result) {
  const lines = [];
  lines.push(`atlas affected: ${result.matches.length} node(s)/connection(s) cite ${result.files.length} changed file(s)`);
  for (const match of result.matches) {
    lines.push(`  ${match.diagram} · ${match.owner.kind} ${match.owner.id} "${match.owner.label}"${match.owner.entity ? ` [entity ${match.owner.entity}]` : ''}`);
    lines.push(`    diagram: ${match.inputPath}`);
    for (const reference of match.references) {
      const range = reference.line ? ` L${reference.line}${reference.end_line && reference.end_line !== reference.line ? `-${reference.end_line}` : ''}` : '';
      lines.push(`    source:  ${reference.repo}:${reference.path}${range}  (${reference.pointer})${reference.path === reference.changedFiles[0] ? '' : ` ← ${reference.changedFiles.join(', ')}`}`);
    }
    for (const body of match.bodies) lines.push(`    body:    ${body.path}`);
    if (!match.bodies.length) lines.push('    body:    (none — explanation/label only)');
  }
  for (const entry of result.unresolved) lines.push(`  unresolved: ${entry.file} — ${entry.reason}`);
  for (const entry of result.skipped) lines.push(`  skipped: ${entry.repo} (--since ${entry.since}): ${entry.reason}`);
  return lines.join('\n');
}
