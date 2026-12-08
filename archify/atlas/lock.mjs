// Fork (atlas phase 3): the source lock file — what each reference pointed at
// when someone last confirmed it — and the stale/drift checks built on it.
//
//   <name>.atlas.lock.json (beside <name>.atlas.json)
//   { schema_version: 1, kind: "atlas-lock", references: [
//       { diagram, owner, repo, path, line?, end_line?, sha256, head?, dirty? } ] }
//
// One entry per (diagram, owner, repo, path, line, end_line). `sha256` hashes
// the cited lines (LF-joined; the whole file when no line is cited), `head` is
// the repository HEAD when that content was pinned. Entries are sorted and an
// unchanged reference keeps its entry byte-for-byte, so a pin only diffs the
// references that actually moved or changed.

import fs from 'node:fs';
import path from 'node:path';
import { atlasDiagnostic } from './manifest.mjs';
import { fileDirty, rangeHash, sha256 } from './repositories.mjs';
import { editJsonText } from './json-edit.mjs';

export const LOCK_SCHEMA_VERSION = 1;
const MIN_DRIFT_SIGNAL = 8; // non-blank characters a moved block needs to count as "the same code"

export function lockPathFor(manifestPath) {
  const base = path.basename(manifestPath);
  const name = /\.atlas\.json$/i.test(base) ? base.replace(/\.atlas\.json$/i, '.atlas.lock.json') : `${base.replace(/\.json$/i, '')}.lock.json`;
  return path.join(path.dirname(manifestPath), name);
}

export function readLock(manifestPath) {
  const file = lockPathFor(manifestPath);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { file, present: false, entries: [] };
    return { file, present: true, error: error.message, entries: [] };
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed?.kind !== 'atlas-lock' || parsed.schema_version !== LOCK_SCHEMA_VERSION || !Array.isArray(parsed.references)) {
      return { file, present: true, error: 'not an atlas lock (kind "atlas-lock", schema_version 1)', entries: [] };
    }
    return { file, present: true, entries: parsed.references.filter((entry) => entry && typeof entry === 'object'), text };
  } catch (error) {
    return { file, present: true, error: error.message, entries: [] };
  }
}

const keyOf = (entry) => JSON.stringify([entry.diagram, entry.owner, entry.repo, entry.path, entry.line ?? null, entry.end_line ?? null]);

function compareEntries(a, b) {
  const fields = [a.diagram, b.diagram, a.owner, b.owner, a.repo, b.repo, a.path, b.path];
  for (let index = 0; index < fields.length; index += 2) {
    if (fields[index] !== fields[index + 1]) return fields[index] < fields[index + 1] ? -1 : 1;
  }
  return (a.line ?? 0) - (b.line ?? 0) || (a.end_line ?? 0) - (b.end_line ?? 0);
}

export function serializeLock(entries) {
  const references = [...new Map(entries.map((entry) => [keyOf(entry), entry])).values()].sort(compareEntries);
  const lines = references.map((entry) => `    ${JSON.stringify(orderEntry(entry))}`);
  return `{\n  "schema_version": ${LOCK_SCHEMA_VERSION},\n  "kind": "atlas-lock",\n  "references": [${lines.length ? `\n${lines.join(',\n')}\n  ` : ''}]\n}\n`;
}

function orderEntry(entry) {
  return {
    diagram: entry.diagram,
    owner: entry.owner,
    repo: entry.repo,
    path: entry.path,
    ...(entry.line ? { line: entry.line } : {}),
    ...(entry.end_line ? { end_line: entry.end_line } : {}),
    sha256: entry.sha256,
    ...(entry.head ? { head: entry.head } : {}),
    ...(entry.dirty ? { dirty: true } : {}),
  };
}

/** The lock identity of a checked reference (null when it cannot be pinned). */
function referenceKey(reference) {
  if (!reference.repo || !reference.normalizedPath) return null;
  return {
    diagram: reference.diagram,
    owner: reference.owner,
    repo: reference.repo.id,
    path: reference.normalizedPath,
    ...(reference.authored.line ? { line: reference.authored.line } : {}),
    ...(reference.authored.line && reference.authored.end_line ? { end_line: reference.authored.end_line } : {}),
  };
}

function searchDrift(lines, entry) {
  const length = (entry.end_line || entry.line) - entry.line + 1;
  const candidates = [];
  for (let start = 0; start + length <= lines.length; start += 1) {
    const block = lines.slice(start, start + length);
    if (sha256(block.join('\n')) !== entry.sha256) continue;
    if (block.join('').replace(/\s+/g, '').length < MIN_DRIFT_SIGNAL) return null;
    candidates.push(start + 1);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => Math.abs(a - entry.line) - Math.abs(b - entry.line) || a - b);
  const line = candidates[0];
  return { line, ...(entry.end_line ? { end_line: line + (entry.end_line - entry.line) } : {}), candidates: candidates.length };
}

const range = (line, endLine) => (line ? `L${line}${endLine && endLine !== line ? `-L${endLine}` : ''}` : 'whole file');

function staleRecord(reference, entry, state, extra = {}) {
  return {
    state,
    diagram: reference.diagram,
    input: reference.input,
    owner: reference.owner,
    ownerKind: reference.ownerKind,
    ownerId: reference.ownerId,
    ownerLabel: reference.ownerLabel,
    ...(reference.entity ? { entity: reference.entity } : {}),
    pointer: reference.pointer,
    repo: entry.repo,
    path: entry.path,
    ...(entry.line ? { line: entry.line } : {}),
    ...(entry.end_line ? { end_line: entry.end_line } : {}),
    bodies: reference.bodies.map((body) => body.manifestPath),
    ...(entry.head ? { pinnedHead: entry.head } : {}),
    ...extra,
  };
}

/**
 * Compares checked references with the lock. Returns
 *   { results: [{ reference, entry, key, state, drift?, hash? }], stale, unpinned, obsolete, counts }
 * state: 'ok' | 'drift' | 'changed' | 'unpinned' | 'unchecked' | 'invalid'
 */
export function compareWithLock(check, lock) {
  const byKey = new Map(lock.entries.map((entry) => [keyOf(entry), entry]));
  const used = new Set();
  const results = [];
  for (const reference of check.references) {
    const key = referenceKey(reference);
    if (!key) continue;
    const entryKey = keyOf(key);
    const entry = byKey.get(entryKey);
    if (entry) used.add(entryKey);
    if (reference.status === 'unchecked') {
      results.push({ reference, key, entry, state: 'unchecked' });
      continue;
    }
    const content = reference.read;
    if (!content || content.kind !== 'file') {
      if (reference.kind === 'directory') used.add(entryKey);
      continue;
    }
    if (reference.status === 'error' && !reference.outOfRange) {
      results.push({ reference, key, entry, state: 'invalid' });
      continue;
    }
    const hash = reference.outOfRange ? null : rangeHash(content.lines, key.line, key.end_line);
    if (!entry) {
      results.push({ reference, key, state: reference.outOfRange ? 'invalid' : 'unpinned', hash });
      continue;
    }
    if (hash && hash === entry.sha256) {
      results.push({ reference, key, entry, state: 'ok', hash });
      continue;
    }
    const drift = key.line ? searchDrift(content.lines, entry) : null;
    results.push({ reference, key, entry, state: drift ? 'drift' : 'changed', hash, ...(drift ? { drift } : {}) });
  }
  const repoAvailable = (id) => check.resolved.repos.get(id)?.available && !check.resolved.repos.get(id)?.revisionMissing;
  const obsolete = lock.entries.filter((entry) => !used.has(keyOf(entry)) && repoAvailable(entry.repo));
  const stale = results.filter((result) => result.state === 'drift' || result.state === 'changed')
    .map((result) => staleRecord(result.reference, result.entry, result.state, result.drift ? { drift: result.drift } : {}));
  const count = (state) => results.filter((result) => result.state === state).length;
  return {
    results,
    stale,
    unpinned: results.filter((result) => result.state === 'unpinned'),
    obsolete,
    counts: { pinned: lock.entries.length, ok: count('ok'), drift: count('drift'), changed: count('changed'), unpinned: count('unpinned'), unchecked: count('unchecked'), obsolete: obsolete.length },
  };
}

/** Report diagnostics for a lock comparison. */
export function lockDiagnostics(atlas, lock, comparison) {
  const warnings = [];
  const info = [];
  if (lock.error) {
    warnings.push(atlasDiagnostic('atlas/lock-invalid', `${path.basename(lock.file)} could not be used: ${lock.error}.`, {
      severity: 'warning', subject: { manifest: atlas.manifestPath, lock: lock.file }, fix: 'regenerate it with `archify atlas pin <manifest>`',
    }));
    return { warnings, info };
  }
  if (!lock.present) {
    info.push(atlasDiagnostic('atlas/lock-missing', `No ${path.basename(lock.file)} yet: source references are checked, but changes since the last review cannot be detected.`, {
      severity: 'info', subject: { manifest: atlas.manifestPath, lock: lock.file }, fix: 'run `archify atlas pin <manifest>` and commit the lock file',
    }));
    return { warnings, info };
  }
  for (const result of comparison.results) {
    const { reference, entry, key } = result;
    const subject = {
      diagram: reference.diagram, input: reference.input, path: reference.pointer,
      ...(reference.ownerKind === 'component' ? { nodeId: reference.ownerId } : { relationshipId: reference.ownerId }),
    };
    const where = `${key.repo}:${key.path} ${range(key.line, key.end_line)}`;
    const owner = `${reference.diagram} · ${reference.ownerKind} ${reference.ownerId}`;
    const bodies = reference.bodies.map((body) => body.manifestPath);
    if (result.state === 'drift') {
      warnings.push(atlasDiagnostic('atlas/source-stale', `${owner}: ${where} drifted to ${range(result.drift.line, result.drift.end_line)} (same content${result.drift.candidates > 1 ? `, ${result.drift.candidates} matches, nearest chosen` : ''}).`, {
        severity: 'warning', subject, evidence: { state: 'drift', repo: key.repo, sourcePath: key.path, line: key.line, ...(key.end_line ? { endLine: key.end_line } : {}), drift: result.drift, bodies, pinnedHead: entry.head ?? null },
        fix: 'run `archify atlas pin <manifest> --fix-drift` to rewrite the line numbers',
      }));
    } else if (result.state === 'changed') {
      warnings.push(atlasDiagnostic('atlas/source-stale', `${owner}: ${where} ${key.line ? 'content changed' : 'file changed'} since it was pinned${entry.head ? ` at ${entry.head.slice(0, 7)}` : ''}.`, {
        severity: 'warning', subject, evidence: { state: 'changed', repo: key.repo, sourcePath: key.path, ...(key.line ? { line: key.line } : {}), ...(key.end_line ? { endLine: key.end_line } : {}), bodies, pinnedHead: entry.head ?? null },
        fix: `reread the code, update the node/connection text${bodies.length ? ` (${bodies.join(', ')})` : ''} and sources, then \`archify atlas pin <manifest> --only ${reference.diagram}/${reference.ownerId}\``,
      }));
    } else if (result.state === 'unpinned') {
      warnings.push(atlasDiagnostic('atlas/source-unpinned', `${owner}: ${where} is not in the lock file yet.`, {
        severity: 'warning', subject, evidence: { repo: key.repo, sourcePath: key.path, bodies },
        fix: `confirm the citation, then \`archify atlas pin <manifest> --only ${reference.diagram}/${reference.ownerId}\``,
      }));
    }
  }
  if (comparison.obsolete.length) {
    info.push(atlasDiagnostic('atlas/lock-obsolete', `${comparison.obsolete.length} lock entr${comparison.obsolete.length === 1 ? 'y no longer matches' : 'ies no longer match'} any reference; the next pin drops ${comparison.obsolete.length === 1 ? 'it' : 'them'}.`, {
      severity: 'info', subject: { manifest: atlas.manifestPath, lock: lock.file }, evidence: { entries: comparison.obsolete.map((entry) => `${entry.diagram} ${entry.owner} ${entry.repo}:${entry.path} ${range(entry.line, entry.end_line)}`) },
    }));
  }
  return { warnings, info };
}

function matchesOnly(only, diagram, ownerId) {
  if (!only?.length) return true;
  return only.some((filter) => filter === diagram || filter === `${diagram}/${ownerId}`);
}

const ownerIdOf = (owner) => owner.slice(owner.indexOf(':') + 1);

/**
 * Computes the pin: new lock entries and (with fixDrift) JSON line edits.
 * Pure apart from reading; `writePin()` applies it.
 */
export function planPin(check, lock, { fixDrift = false, only = [] } = {}) {
  const comparison = compareWithLock(check, lock);
  const entries = new Map();
  const keep = (entry) => entries.set(keyOf(entry), entry);
  const actions = [];
  const edits = new Map(); // input file -> [{ pointer, value }]
  const addEdit = (reference, field, value) => {
    if (!edits.has(reference.input)) edits.set(reference.input, []);
    edits.get(reference.input).push({ pointer: [...reference.pointer.split('/').slice(1), field], value });
  };
  const fresh = (result) => ({
    ...result.key,
    sha256: result.hash,
    ...(result.reference.repo.git.head ? { head: result.reference.repo.git.head } : {}),
    ...(fileDirty(result.reference.repo, result.key.path) ? { dirty: true } : {}),
  });
  const handled = new Set();
  for (const result of comparison.results) {
    const { reference, entry, key } = result;
    const selected = matchesOnly(only, reference.diagram, reference.ownerId);
    const describe = { diagram: reference.diagram, owner: reference.owner, pointer: reference.pointer, repo: key.repo, path: key.path, line: key.line ?? null, end_line: key.end_line ?? null };
    if (entry) handled.add(keyOf(entry));
    if (!selected || result.state === 'unchecked' || result.state === 'invalid') {
      if (entry) keep(entry);
      if (selected && result.state !== 'ok') actions.push({ action: result.state === 'unchecked' ? 'skipped-unchecked' : 'skipped-invalid', ...describe });
      continue;
    }
    if (result.state === 'ok') {
      keep(entry);
    } else if (result.state === 'unpinned') {
      keep(fresh(result));
      actions.push({ action: 'pinned', ...describe });
    } else if (result.state === 'drift') {
      if (fixDrift) {
        const moved = { ...entry, line: result.drift.line, ...(entry.end_line ? { end_line: result.drift.end_line } : {}) };
        keep(moved);
        addEdit(reference, 'line', result.drift.line);
        if (reference.authored.end_line !== undefined) addEdit(reference, 'end_line', result.drift.end_line ?? result.drift.line);
        actions.push({ action: 'fixed-drift', ...describe, to: { line: result.drift.line, end_line: result.drift.end_line ?? null } });
      } else {
        keep(entry);
        actions.push({ action: 'skipped-drift', ...describe, to: { line: result.drift.line, end_line: result.drift.end_line ?? null } });
      }
    } else if (result.state === 'changed') {
      if (fixDrift) {
        keep(entry);
        actions.push({ action: 'skipped-changed', ...describe });
      } else {
        keep(fresh(result));
        actions.push({ action: 'accepted-change', ...describe });
      }
    }
  }
  // Lock entries no current reference produced: keep those we could not check
  // or that the --only filter excludes; drop the rest.
  for (const entry of lock.entries) {
    const key = keyOf(entry);
    if (handled.has(key) || entries.has(key)) continue;
    const repo = check.resolved.repos.get(entry.repo);
    const checkable = repo?.available && !repo.revisionMissing;
    if (!checkable || !comparison.obsolete.includes(entry) || !matchesOnly(only, entry.diagram, ownerIdOf(entry.owner))) {
      keep(entry);
      continue;
    }
    actions.push({ action: 'dropped', diagram: entry.diagram, owner: entry.owner, repo: entry.repo, path: entry.path, line: entry.line ?? null, end_line: entry.end_line ?? null });
  }
  const count = (action) => actions.filter((entry) => entry.action === action).length;
  return {
    comparison,
    entries: [...entries.values()],
    edits,
    actions,
    counts: {
      references: check.references.length,
      locked: entries.size,
      pinned: count('pinned'),
      acceptedChange: count('accepted-change'),
      fixedDrift: count('fixed-drift'),
      skippedDrift: count('skipped-drift'),
      skippedChanged: count('skipped-changed'),
      skippedInvalid: count('skipped-invalid'),
      skippedUnchecked: count('skipped-unchecked'),
      dropped: count('dropped'),
    },
  };
}

/** Writes JSON edits (minimal diff) and the lock file. Returns the list of written files. */
export function writePin(plan, lock) {
  const written = [];
  for (const [input, edits] of plan.edits) {
    const before = fs.readFileSync(input, 'utf8');
    const after = editJsonText(before, edits);
    JSON.parse(after);
    if (after !== before) {
      fs.writeFileSync(input, after);
      written.push(input);
    }
  }
  const text = serializeLock(plan.entries);
  if (text !== lock.text) {
    fs.writeFileSync(lock.file, text);
    written.push(lock.file);
  }
  return written;
}
