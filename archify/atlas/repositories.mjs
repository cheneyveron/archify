// Fork (atlas phase 3): atlas-managed source references across several Git
// repositories. See docs/fork/atlas-design.md, "Atlas 阶段三".
//
// A manifest that declares `repositories` takes source checking away from the
// single-diagram `meta.repository` + `revision` path:
//   - every `sources[]` entry resolves to a repository id
//     (`sources[].repo` → diagram `meta.repo` → `meta.repository.url` matched
//     against a declared url → manifest `default_repo` → the only repository);
//   - references are checked against the working tree (default) or a declared
//     `revision`, in one pass in the atlas process;
//   - a repository missing on this machine degrades its references to
//     "unchecked" warnings instead of failing the build.
// The result also carries, per diagram, the evidence payload the renderer
// embeds (same shape the upstream Viewer reads), handed over through the atlas
// context file.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { containedBy } from '../renderers/shared/path-semantics.mjs';
import { bodyEntries } from '../renderers/shared/atlas/document-bodies.mjs';
import { parseRepositoryRemote, repositorySourceHref, repositoryTreeHref } from '../renderers/shared/repository-location.mjs';
import { atlasDiagnostic } from './manifest.mjs';

const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const CONTROL_CHARACTER_RE = /[\u0000-\u001f\u007f]/;
const SHA_RE = /^[a-f0-9]{40}$/i;

function git(cwd, args, options = {}) {
  const result = spawnSync('git', ['--no-replace-objects', '-C', cwd, ...args], {
    encoding: options.encoding === null ? undefined : 'utf8',
    maxBuffer: MAX_SOURCE_BYTES * 2,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_OPTIONAL_LOCKS: '0' },
  });
  return { ok: !result.error && result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

const toPosix = (value) => value.split(path.sep).join('/');

/** Parses `--repo id=/path` values. Returns { overrides: Map, problems: [] }. */
export function parseRepoOverrides(values = []) {
  const overrides = new Map();
  const problems = [];
  for (const value of values) {
    const at = value.indexOf('=');
    const id = at > 0 ? value.slice(0, at) : '';
    const target = at > 0 ? value.slice(at + 1) : '';
    if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(id) || !target) problems.push(value);
    else overrides.set(id, target);
  }
  return { overrides, problems };
}

/** Source path rules shared with the upstream verifier: repo-relative POSIX, no dot segments, no .git. */
export function normalizeSourcePath(value) {
  const authored = String(value ?? '');
  if (authored === '.' || authored === './') return { path: '.' };
  const trimmed = authored.replace(/^\.\//, '').replace(/\/$/, '');
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\\') || CONTROL_CHARACTER_RE.test(trimmed) || /^[A-Za-z]:/.test(trimmed)) {
    return { reason: 'must be a repository-relative POSIX path' };
  }
  const segments = trimmed.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..') || segments[0] === '.git') {
    return { reason: 'may not contain empty, "." or ".." segments or address .git' };
  }
  return { path: segments.join('/') };
}

export function splitLines(content) {
  if (!content.length) return [];
  const lines = content.split(/\r\n|\n|\r/);
  if (/(?:\r\n|\n|\r)$/.test(content)) lines.pop();
  return lines;
}

/** True when the working-tree file differs from HEAD (modified, added or untracked). */
export function fileDirty(repo, sourcePath) {
  return repo.mode === 'workspace' && repo.git.dirtyFiles.has(`${repo.git.prefix}${sourcePath}`);
}

export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** Hash of lines [line, endLine] (1-based, inclusive), or of the whole file when line is absent. */
export function rangeHash(lines, line, endLine) {
  if (!line) return sha256(lines.join('\n'));
  return sha256(lines.slice(line - 1, (endLine || line)).join('\n'));
}

/**
 * Resolves the manifest's repositories and per-run overrides into
 * { declared, repos: Map<id, repo>, defaultRepo, diagnostics }.
 */
export function resolveRepositories(atlas, { overrides = new Map() } = {}) {
  const declared = atlas.manifest.repositories && typeof atlas.manifest.repositories === 'object' ? atlas.manifest.repositories : null;
  const diagnostics = [];
  const repos = new Map();
  if (!declared) {
    for (const id of overrides.keys()) {
      diagnostics.push(atlasDiagnostic('atlas/repo-override-unknown', `--repo ${id}=… was given, but the manifest declares no repositories.`, {
        subject: { manifest: atlas.manifestPath, repo: id }, fix: 'declare `repositories` in the manifest (see atlas-design phase 3) or drop --repo',
      }));
    }
    return { declared: false, repos, defaultRepo: null, diagnostics };
  }
  for (const id of overrides.keys()) {
    if (!Object.hasOwn(declared, id)) {
      diagnostics.push(atlasDiagnostic('atlas/repo-override-unknown', `--repo ${id}=… names a repository the manifest does not declare (declared: ${Object.keys(declared).join(', ')}).`, {
        subject: { manifest: atlas.manifestPath, repo: id }, evidence: { declared: Object.keys(declared) },
        fix: 'use one of the declared repository ids',
      }));
    }
  }
  for (const [id, spec] of Object.entries(declared)) {
    const overridden = overrides.has(id);
    const authoredPath = overridden ? overrides.get(id) : spec.path;
    const resolvedPath = overridden ? path.resolve(authoredPath) : path.resolve(path.dirname(atlas.manifestPath), authoredPath);
    const repo = {
      id,
      label: spec.label || id,
      url: spec.url || null,
      authoredPath: spec.path,
      path: resolvedPath,
      pathSource: overridden ? 'override' : 'manifest',
      available: false,
      root: null,
      git: { isRepo: false, head: null, dirty: null, dirtyFiles: new Set(), prefix: '' },
      mode: spec.revision ? 'revision' : 'workspace',
      revision: spec.revision ? spec.revision.toLowerCase() : null,
      linkTemplate: spec.link_template || null,
      linkMode: spec.link_mode || 'web',
    };
    let real = null;
    try {
      real = fs.realpathSync(resolvedPath);
      if (!fs.statSync(real).isDirectory()) real = null;
    } catch {}
    if (real) {
      repo.available = true;
      repo.root = real;
      const top = git(real, ['rev-parse', '--show-toplevel']);
      if (top.ok) {
        repo.git.isRepo = true;
        repo.git.prefix = git(real, ['rev-parse', '--show-prefix']).stdout.trim();
        const head = git(real, ['rev-parse', '--verify', '-q', 'HEAD']);
        repo.git.head = head.ok ? head.stdout.trim() : null;
        const status = git(real, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.']);
        repo.git.dirtyFiles = new Set(status.ok ? status.stdout.split('\0').filter(Boolean).map((record) => record.slice(3)) : []);
        repo.git.dirty = status.ok ? repo.git.dirtyFiles.size > 0 : null;
      }
      if (repo.mode === 'revision') {
        const type = repo.git.isRepo ? git(real, ['cat-file', '-t', repo.revision]) : { ok: false };
        if (!type.ok || type.stdout.trim() !== 'commit') {
          diagnostics.push(atlasDiagnostic('atlas/repo-revision-unavailable', `Repository ${id}: revision ${repo.revision} is not a commit available in ${real}.`, {
            subject: { manifest: atlas.manifestPath, repo: id, path: `/repositories/${id}/revision` }, evidence: { revision: repo.revision, root: real, isRepo: repo.git.isRepo },
            fix: 'fetch the commit, pin an available full SHA, or drop `revision` to check the working tree',
          }));
          repo.revisionMissing = true;
        }
      }
    }
    repos.set(id, repo);
  }
  let defaultRepo = atlas.manifest.default_repo ?? null;
  if (defaultRepo && !repos.has(defaultRepo)) {
    diagnostics.push(atlasDiagnostic('atlas/source-repo-unknown', `default_repo ${JSON.stringify(defaultRepo)} is not declared in repositories.`, {
      subject: { manifest: atlas.manifestPath, path: '/default_repo' }, fix: 'name a declared repository id',
    }));
    defaultRepo = null;
  }
  if (!defaultRepo && repos.size === 1) defaultRepo = [...repos.keys()][0];
  return { declared: true, repos, defaultRepo, diagnostics };
}

function urlIdentity(url) {
  return parseRepositoryRemote(url, { authored: true })?.identity ?? (typeof url === 'string' ? url.replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase() : null);
}

/** Repository id a diagram's sources default to, or null. */
function diagramDefaultRepo(diagram, resolved) {
  if (typeof diagram?.meta?.repo === 'string') return { id: diagram.meta.repo, from: '/meta/repo' };
  const url = diagram?.meta?.repository?.url;
  if (typeof url === 'string') {
    const identity = urlIdentity(url);
    for (const repo of resolved.repos.values()) {
      if (repo.url && urlIdentity(repo.url) === identity) return { id: repo.id, from: '/meta/repository/url' };
    }
  }
  return resolved.defaultRepo ? { id: resolved.defaultRepo, from: '/default_repo' } : null;
}

/**
 * Every source reference of every atlas diagram, in diagram order, with its
 * owner (component / connection), reader body paths and resolved repository.
 */
export function collectReferences(atlas, resolved) {
  const references = [];
  for (const entry of atlas.diagrams) {
    const fallback = diagramDefaultRepo(entry.diagram, resolved);
    for (const [collection, ownerKind] of [['components', 'component'], ['connections', 'connection']]) {
      const items = Array.isArray(entry.diagram[collection]) ? entry.diagram[collection] : [];
      items.forEach((item, index) => {
        if (!Array.isArray(item?.sources) || !item.sources.length) return;
        const ownerId = typeof item.id === 'string' ? item.id : `#${index}`;
        const bodies = bodyEntries(item.body, `/${collection}/${index}/body`)
          .filter((body) => typeof body.path === 'string')
          .map((body) => {
            const file = path.resolve(entry.dir, ...body.path.split('/'));
            return { path: body.path, file, manifestPath: toPosix(path.relative(atlas.manifestDir, file)), ...(body.title ? { title: body.title } : {}) };
          });
        item.sources.forEach((source, sourceIndex) => {
          const repoId = typeof source?.repo === 'string' ? source.repo : fallback?.id ?? null;
          references.push({
            diagram: entry.id,
            facet: entry.facet,
            input: entry.file,
            collection,
            index,
            ownerKind,
            ownerId,
            owner: `${ownerKind}:${ownerId}`,
            ownerLabel: ownerKind === 'component'
              ? String(item.label || ownerId)
              : `${item.from} → ${item.to}${item.label ? ` · ${item.label}` : ''}`,
            ...(typeof item.entity === 'string' ? { entity: item.entity } : {}),
            bodies,
            sourceIndex,
            pointer: `/${collection}/${index}/sources/${sourceIndex}`,
            authored: source || {},
            repoId,
            repoFrom: typeof source?.repo === 'string' ? `/${collection}/${index}/sources/${sourceIndex}/repo` : fallback?.from ?? null,
          });
        });
      });
    }
  }
  return references;
}

/** Reads one repository path (workspace or revision). Cached per repo+path. */
function contentReader() {
  const cache = new Map();
  return (repo, sourcePath) => {
    const key = `${repo.id}\0${sourcePath}`;
    if (cache.has(key)) return cache.get(key);
    let result;
    if (repo.mode === 'revision') {
      const object = `${repo.revision}:${repo.git.prefix}${sourcePath === '.' ? '' : sourcePath}`;
      const type = git(repo.root, ['cat-file', '-t', object]);
      if (!type.ok) result = { missing: true };
      else if (type.stdout.trim() === 'tree') result = { kind: 'directory' };
      else if (type.stdout.trim() !== 'blob') result = { missing: true };
      else {
        const shown = git(repo.root, ['show', object]);
        result = shown.ok ? { kind: 'file', content: shown.stdout } : { unreadable: 'git show failed' };
      }
    } else {
      const candidate = sourcePath === '.' ? repo.root : path.resolve(repo.root, ...sourcePath.split('/'));
      let real = null;
      try {
        real = fs.realpathSync(candidate);
      } catch {
        result = { missing: true };
      }
      if (real) {
        if (containedBy(repo.root, real).status !== 'match' && real !== repo.root) result = { escape: real };
        else {
          const stat = fs.statSync(real);
          if (stat.isDirectory()) result = { kind: 'directory' };
          else if (!stat.isFile()) result = { unreadable: 'not a regular file' };
          else if (stat.size > MAX_SOURCE_BYTES) result = { unreadable: `larger than ${MAX_SOURCE_BYTES} bytes` };
          else {
            try {
              result = { kind: 'file', content: fs.readFileSync(real, 'utf8'), file: real };
            } catch (error) {
              result = { unreadable: error.message };
            }
          }
        }
      }
    }
    if (result.kind === 'file') result.lines = splitLines(result.content);
    cache.set(key, result);
    return result;
  };
}

function fillTemplate(template, { path: sourcePath, line, endLine, revision }) {
  const encodedPath = sourcePath === '.' ? '' : sourcePath.split('/').map(encodeURIComponent).join('/');
  let value = template;
  if (!line) {
    const hash = value.indexOf('#');
    if (hash >= 0 && /\{(?:line|end_line)\}/.test(value.slice(hash))) value = value.slice(0, hash);
  }
  value = value
    .replaceAll('{path}', encodedPath)
    .replaceAll('{revision}', encodeURIComponent(revision || 'HEAD'))
    .replaceAll('{line}', line ? String(line) : '')
    .replaceAll('{end_line}', line ? String(endLine || line) : '');
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function linkRevision(repo) {
  return repo.mode === 'revision' ? repo.revision : repo.git.head;
}

function sourceHref(repo, source) {
  if (repo.linkMode === 'local-only') return null;
  const revision = linkRevision(repo);
  if (repo.linkTemplate) return fillTemplate(repo.linkTemplate, { ...source, revision });
  if (!repo.url || !revision) return null;
  const location = parseRepositoryRemote(repo.url, { authored: true });
  if (!location?.provider || location.protocol !== 'https:' || location.endpoint !== 'standard') return null;
  return repositorySourceHref(location.provider, location.url, revision, source);
}

function repositoryHref(repo) {
  if (repo.linkMode === 'local-only' || repo.linkTemplate) return null;
  const revision = linkRevision(repo);
  const location = repo.url && revision ? parseRepositoryRemote(repo.url, { authored: true }) : null;
  if (!location?.provider || location.protocol !== 'https:' || location.endpoint !== 'standard') return null;
  return repositoryTreeHref(location.provider, location.url, revision);
}

function referenceSubject(reference, extra = {}) {
  return {
    diagram: reference.diagram,
    input: reference.input,
    path: reference.pointer,
    ...(reference.ownerKind === 'component' ? { nodeId: reference.ownerId } : { relationshipId: reference.ownerId }),
    ...extra,
  };
}

/** Public summary of a repository for reports. */
export function repositorySummary(repo) {
  return {
    id: repo.id,
    path: repo.path,
    pathSource: repo.pathSource,
    available: repo.available,
    mode: repo.mode,
    ...(repo.revision ? { revision: repo.revision } : {}),
    ...(repo.available ? { git: repo.git.isRepo, head: repo.git.head, dirty: repo.git.dirty } : {}),
  };
}

/**
 * Checks every reference. Returns
 *   { resolved, references, errors, warnings, evidence: { <diagramId>: payload|null }, stats }
 * Each reference gains `status` ('verified' | 'unchecked' | 'error'),
 * `repo` (resolved repo object or null), `normalizedPath`, `kind`
 * ('file' | 'directory'), `content` access through `read`.
 */
export function checkReferences(atlas, { overrides } = {}) {
  const resolved = resolveRepositories(atlas, { overrides });
  const errors = [...resolved.diagnostics.filter((d) => d.code !== 'atlas/repo-override-unknown')];
  const usageErrors = resolved.diagnostics.filter((d) => d.code === 'atlas/repo-override-unknown');
  const warnings = [];
  if (!resolved.declared) {
    return { resolved, references: [], errors: usageErrors, warnings, evidence: null, stats: null, read: null };
  }
  const read = contentReader();
  const references = collectReferences(atlas, resolved);
  const unchecked = new Map();
  for (const reference of references) {
    const authored = reference.authored;
    if (!reference.repoId) {
      reference.status = 'error';
      errors.push(atlasDiagnostic('atlas/source-repo-required', `Diagram ${reference.diagram}: ${reference.pointer} names no repository and no default applies.`, {
        subject: referenceSubject(reference), fix: 'set sources[].repo, the diagram meta.repo, or the manifest default_repo',
      }));
      continue;
    }
    const repo = resolved.repos.get(reference.repoId);
    if (!repo) {
      reference.status = 'error';
      errors.push(atlasDiagnostic('atlas/source-repo-unknown', `Diagram ${reference.diagram}: ${reference.pointer} uses repository ${JSON.stringify(reference.repoId)} (from ${reference.repoFrom}), which the manifest does not declare.`, {
        subject: referenceSubject(reference), evidence: { repo: reference.repoId, declared: [...resolved.repos.keys()] },
        fix: 'declare the repository in the manifest or correct the id',
      }));
      continue;
    }
    reference.repo = repo;
    const normalized = normalizeSourcePath(authored.path);
    if (!normalized.path) {
      reference.status = 'error';
      errors.push(atlasDiagnostic('atlas/source-path-invalid', `Diagram ${reference.diagram}: ${reference.pointer}/path ${JSON.stringify(authored.path)} ${normalized.reason}.`, {
        subject: referenceSubject(reference), evidence: { repo: repo.id, sourcePath: authored.path }, fix: 'use a repository-relative path with forward slashes',
      }));
      continue;
    }
    reference.normalizedPath = normalized.path;
    if (authored.end_line && !authored.line) {
      reference.status = 'error';
      errors.push(atlasDiagnostic('atlas/source-line-invalid', `Diagram ${reference.diagram}: ${reference.pointer}/end_line requires line.`, {
        subject: referenceSubject(reference), fix: 'add line or remove end_line',
      }));
      continue;
    }
    if (authored.end_line && authored.end_line < authored.line) {
      reference.status = 'error';
      errors.push(atlasDiagnostic('atlas/source-line-invalid', `Diagram ${reference.diagram}: ${reference.pointer}/end_line must be ≥ line.`, {
        subject: referenceSubject(reference), evidence: { line: authored.line, endLine: authored.end_line }, fix: 'use an end_line greater than or equal to line',
      }));
      continue;
    }
    if (!repo.available || repo.revisionMissing) {
      reference.status = 'unchecked';
      if (!unchecked.has(repo.id)) unchecked.set(repo.id, []);
      unchecked.get(repo.id).push(reference);
      continue;
    }
    const content = read(repo, normalized.path);
    reference.read = content;
    const where = `${repo.id}:${normalized.path}`;
    const at = repo.mode === 'revision' ? `at ${repo.revision.slice(0, 12)}` : 'in the working tree';
    if (content.missing || content.escape || content.unreadable) {
      reference.status = 'error';
      const code = content.missing ? 'atlas/source-missing' : content.escape ? 'atlas/source-path-invalid' : 'atlas/source-unreadable';
      const why = content.missing ? 'does not exist' : content.escape ? `resolves outside the repository (${content.escape})` : `could not be read (${content.unreadable})`;
      errors.push(atlasDiagnostic(code, `Diagram ${reference.diagram}: ${reference.pointer} ${where} ${why} ${at}.`, {
        subject: referenceSubject(reference), evidence: { repo: repo.id, sourcePath: normalized.path, root: repo.root, mode: repo.mode },
        fix: content.missing ? 'cite an existing file or directory (run `archify atlas affected` to see who cites renamed files)' : 'cite a regular file inside the repository',
      }));
      continue;
    }
    reference.kind = content.kind;
    if (content.kind === 'directory' && authored.line) {
      reference.status = 'error';
      errors.push(atlasDiagnostic('atlas/source-directory-line', `Diagram ${reference.diagram}: ${reference.pointer} ${where} is a directory; only files have lines.`, {
        subject: referenceSubject(reference), evidence: { repo: repo.id, sourcePath: normalized.path }, fix: 'drop line/end_line or cite a file',
      }));
      continue;
    }
    if (content.kind === 'file' && authored.line) {
      const requested = authored.end_line || authored.line;
      if (requested > content.lines.length) {
        reference.status = 'error';
        reference.outOfRange = true;
        errors.push(atlasDiagnostic('atlas/source-line-out-of-range', `Diagram ${reference.diagram}: ${reference.pointer} asks for line ${requested}, but ${where} has ${content.lines.length} lines ${at}.`, {
          subject: referenceSubject(reference), evidence: { repo: repo.id, sourcePath: normalized.path, line: authored.line, ...(authored.end_line ? { endLine: authored.end_line } : {}), lineCount: content.lines.length },
          fix: 'reread the file and cite the lines that show the fact (`archify atlas pin --fix-drift` repairs pure line drift)',
        }));
        continue;
      }
    }
    reference.status = 'verified';
  }
  for (const [id, list] of unchecked) {
    const repo = resolved.repos.get(id);
    const diagrams = [...new Set(list.map((reference) => reference.diagram))];
    const why = repo.revisionMissing ? `its revision ${repo.revision} is unavailable` : `${repo.path} does not exist on this machine`;
    warnings.push(atlasDiagnostic('atlas/repo-unavailable', `Repository ${id}: ${why}; ${list.length} reference(s) in ${diagrams.join(', ')} were not checked.`, {
      severity: 'warning', subject: { manifest: atlas.manifestPath, repo: id }, evidence: { path: repo.path, pathSource: repo.pathSource, references: list.length, diagrams },
      fix: `check it out at ${repo.path} or pass --repo ${id}=<path>`,
    }));
  }

  // Per-diagram evidence payloads (verified references only).
  const evidence = {};
  const multi = resolved.repos.size > 1;
  for (const entry of atlas.diagrams) {
    const own = references.filter((reference) => reference.diagram === entry.id && reference.status === 'verified');
    if (!own.length) {
      evidence[entry.id] = null;
      continue;
    }
    const preferred = diagramDefaultRepo(entry.diagram, resolved)?.id;
    const header = resolved.repos.get(preferred && own.some((reference) => reference.repo.id === preferred) ? preferred : own[0].repo.id);
    const nodes = {};
    const relationships = {};
    const usedRepos = new Map();
    for (const reference of own) {
      const repo = reference.repo;
      usedRepos.set(repo.id, repo);
      const authored = reference.authored;
      const base = {
        path: reference.normalizedPath,
        ...(authored.line ? { line: authored.line } : {}),
        ...(authored.end_line ? { endLine: authored.end_line } : {}),
        ...(reference.kind === 'directory' ? { kind: 'directory' } : {}),
      };
      const href = sourceHref(repo, base);
      const item = {
        ...base,
        ...(multi && repo.id !== header.id ? { path: `${repo.id}:${reference.normalizedPath}`, repoPath: reference.normalizedPath } : {}),
        ...(authored.label ? { label: authored.label } : {}),
        repo: repo.id,
        ...(href ? { href } : {}),
      };
      const bucket = reference.ownerKind === 'component' ? nodes : relationships;
      (bucket[reference.ownerId] ||= []).push(item);
    }
    const head = linkRevision(header);
    const repoHref = repositoryHref(header);
    evidence[entry.id] = {
      schemaVersion: 1,
      verified: true,
      mode: 'atlas',
      repository: {
        url: header.url || `atlas-repository:${header.id}`,
        revision: head || 'working-tree',
        shortRevision: head ? `${head.slice(0, 7)}${header.mode === 'workspace' && header.git.dirty ? '-dirty' : ''}` : 'working tree',
        label: header.label,
        ...(repoHref ? { href: repoHref } : {}),
      },
      repositories: Object.fromEntries([...usedRepos.values()].map((repo) => [repo.id, {
        label: repo.label, mode: repo.mode, revision: linkRevision(repo), ...(repo.mode === 'workspace' ? { dirty: repo.git.dirty } : {}),
      }])),
      referenceCount: own.length,
      nodes,
      ...(Object.keys(relationships).length ? { relationships } : {}),
    };
  }

  const count = (status) => references.filter((reference) => reference.status === status).length;
  return {
    resolved,
    references,
    errors: [...usageErrors, ...errors],
    warnings,
    evidence,
    read,
    stats: {
      references: references.length,
      verified: count('verified'),
      unchecked: count('unchecked'),
      errors: count('error'),
      defaultRepo: resolved.defaultRepo,
      repositories: Object.fromEntries([...resolved.repos.values()].map((repo) => [repo.id, repositorySummary(repo)])),
    },
  };
}

export { SHA_RE };
