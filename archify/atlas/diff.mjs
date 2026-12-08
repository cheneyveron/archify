// Fork (atlas diff): `archify atlas diff <manifest> --base <rev>`.
//
// Builds the head atlas exactly like `atlas build` (same pages, finalize by
// default) and adds change review on top:
//
//   1. the baseline atlas is exported from the manifest's Git repository at
//      <rev> (git-tree.mjs) and compared with the working tree (diff-model.mjs);
//   2. every changed diagram is rendered from an annotated copy whose items
//      carry the upstream `change` field (added / modified / removed), with
//      removed nodes and connections put back as ghosts — the upstream change
//      review styles, badges and legend do the drawing. If that copy does not
//      render (layout gates), the head with marks only, then the plain head,
//      is used; the page's change panel lists removed items either way;
//   3. the page payload (field changes, Markdown diffs computed here) reaches
//      each renderer through the atlas context, so it is part of the page that
//      finalize checks, never patched in afterwards;
//   4. changes.html (overview) and atlas-diff.json (machine summary) are
//      written next to the pages; index.html opens changes.html when anything
//      changed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishOutputAtomically } from '../renderers/shared/cli.mjs';
import { atlasLinkResolver } from '../renderers/shared/atlas/atlas-context.mjs';
import { diffLabels } from '../renderers/shared/atlas/reader-addon.mjs';
import { AtlasError, atlasContext, atlasDiagnostic, loadAtlas } from './manifest.mjs';
import { buildAtlas } from './build.mjs';
import { changedFiles, commitInfo, exportTree, repositoryOf, workingTreeDirty } from './git-tree.mjs';
import { diffAtlases } from './diff-model.mjs';
import { renderChangesPage } from './diff-page.mjs';
import { CHANGES_PAGE, bodyAnchor, bodyHref, itemHref } from './diff-links.mjs';

export const DIFF_FILE = 'atlas-diff.json';
export { CHANGES_PAGE };

const toPosix = (value) => value.split(path.sep).join('/');

function zeroCounts() {
  return {
    total: 0,
    diagrams: { added: 0, removed: 0, changed: 0, moved: 0, renamed: 0 },
    components: { added: 0, removed: 0, modified: 0, renamed: 0, layout: 0 },
    connections: { added: 0, removed: 0, modified: 0, renamed: 0, layout: 0 },
    boundaries: { added: 0, removed: 0, modified: 0, layout: 0 },
    bodies: { added: 0, removed: 0, modified: 0, renamed: 0 },
    facets: { added: 0, removed: 0, modified: 0 },
    relations: { added: 0, removed: 0, modified: 0 },
    relationKinds: { added: 0, removed: 0, modified: 0 },
    manifest: 0,
    otherFiles: 0,
  };
}

const COLLECTIONS = { component: 'components', connection: 'connections', boundary: 'boundaries' };

/** Counts, flat item list and per-diagram / per-facet tallies. */
export function summarize(model, otherFiles) {
  const counts = zeroCounts();
  const items = [];
  const diagrams = {};
  const facets = {};
  const pageOf = new Map(model.diagrams.filter((diagram) => diagram.status !== 'removed').map((diagram) => [diagram.id, diagram.page]));
  for (const entry of model.manifest.facets) {
    counts.facets[entry.change] += 1;
    items.push({ scope: 'manifest', kind: 'facet', change: entry.change, id: entry.id, label: entry.label, fields: entry.fields.map((field) => field.field), href: `${CHANGES_PAGE}#manifest` });
  }
  for (const entry of model.manifest.diagrams) {
    counts.diagrams[entry.change] += 1;
    items.push({ scope: 'manifest', kind: 'diagram', change: entry.change, id: entry.id, label: entry.label, facet: entry.facet,
      ...(entry.fromFacet ? { fromFacet: entry.fromFacet } : {}), ...(entry.fromPath ? { fromPath: entry.fromPath } : {}),
      href: pageOf.get(entry.id) || `${CHANGES_PAGE}#diagram-${entry.id}` });
  }
  for (const entry of model.manifest.relations) {
    counts.relations[entry.change] += 1;
    items.push({ scope: 'manifest', kind: 'relation', change: entry.change, id: entry.id, from: entry.from, to: entry.to, relationKind: entry.relationKind, fields: entry.fields.map((field) => field.field), href: `${CHANGES_PAGE}#manifest` });
  }
  for (const entry of model.manifest.relationKinds) {
    counts.relationKinds[entry.change] += 1;
    items.push({ scope: 'manifest', kind: 'relation_kind', change: entry.change, id: entry.id, label: entry.label, fields: entry.fields.map((field) => field.field), href: `${CHANGES_PAGE}#manifest` });
  }
  for (const field of [...model.manifest.meta, ...model.manifest.other]) {
    counts.manifest += 1;
    items.push({ scope: 'manifest', kind: 'setting', change: 'modified', id: field.field, fields: [field.field], href: `${CHANGES_PAGE}#manifest` });
  }
  for (const diagram of model.diagrams) {
    let count = 0;
    const page = diagram.status === 'removed' ? null : diagram.page;
    if (diagram.status === 'changed') counts.diagrams.changed += 1;
    if (diagram.meta.length) {
      count += 1;
      items.push({ scope: 'diagram', kind: 'diagram', change: 'modified', facet: diagram.facet, diagram: diagram.id, id: diagram.id, label: diagram.title, fields: diagram.meta.map((field) => field.field), href: page || `${CHANGES_PAGE}#diagram-${diagram.id}` });
    }
    for (const kind of ['component', 'connection', 'boundary']) {
      for (const item of diagram[COLLECTIONS[kind]]) {
        const tally = counts[COLLECTIONS[kind]];
        tally[item.change] = (tally[item.change] || 0) + 1;
        if (item.renamedFrom) tally.renamed += 1;
        if (item.change !== 'layout') count += 1;
        items.push({
          scope: 'diagram', kind, change: item.change, facet: diagram.facet, diagram: diagram.id,
          id: item.id, label: item.label, ...(item.from !== undefined ? { from: item.from, to: item.to } : {}),
          ...(item.renamedFrom ? { renamedFrom: item.renamedFrom } : {}),
          fields: item.fields.map((field) => field.field),
          bodies: (item.bodies || []).map((body) => ({ path: body.path, change: body.change, ...(body.fromPath ? { fromPath: body.fromPath } : {}) })),
          href: page ? itemHref(page, item) : `${CHANGES_PAGE}#diagram-${diagram.id}`,
        });
      }
    }
    for (const body of diagram.bodies) {
      counts.bodies[body.change] += 1;
      items.push({
        scope: 'diagram', kind: 'body', change: body.change, facet: diagram.facet, diagram: diagram.id,
        owner: { kind: body.ownerKind, id: body.ownerId, label: body.ownerLabel }, path: body.path, file: body.file,
        ...(body.fromPath ? { fromPath: body.fromPath } : {}), ...(body.fromFile ? { fromFile: body.fromFile } : {}),
        ...(body.added !== undefined ? { addedBlocks: body.added } : {}), ...(body.removed !== undefined ? { removedBlocks: body.removed } : {}),
        href: bodyHref(page, body, diagram.id),
      });
    }
    diagrams[diagram.id] = { status: diagram.status, count, facet: diagram.facet, title: diagram.title, ...(page ? { href: page } : {}) };
    if (count) facets[diagram.facet] = (facets[diagram.facet] || 0) + count;
  }
  for (const file of otherFiles) {
    counts.otherFiles += 1;
    items.push({ scope: 'file', kind: 'file', change: file.change, path: file.path });
  }
  counts.total = items.filter((item) => item.scope !== 'file' && item.kind !== 'body' && item.change !== 'layout').length;
  return { counts, items, diagrams, facets };
}

// ---------------------------------------------------------------------------
// Annotated inputs

const GHOST_COMPONENT_FIELDS = ['id', 'type', 'label', 'sublabel', 'tag', 'icon', 'brand', 'explanation', 'status', 'since', 'row', 'col', 'pos', 'size'];
const GHOST_CONNECTION_FIELDS = ['id', 'from', 'to', 'label', 'variant', 'status', 'since'];
const pick = (item, fields) => Object.fromEntries(fields.filter((field) => item[field] !== undefined).map((field) => [field, structuredClone(item[field])]));
const connKey = (connection) => (connection.id ? `id:${connection.id}` : `edge:${connection.from}\u001f${connection.to}\u001f${connection.label || ''}`);
const boundaryKey = (boundary) => `${boundary.kind || 'boundary'}:${boundary.label || ''}`;

/**
 * The head diagram with upstream `change` marks from the model; with
 * `ghosts`, removed components / connections / boundaries of the baseline are
 * added back (stripped of body, sources, links and entity).
 */
export function annotatedDiagram(head, base, model, { ghosts }) {
  const copy = structuredClone(head);
  for (const collection of ['components', 'connections', 'boundaries']) {
    for (const item of Array.isArray(copy[collection]) ? copy[collection] : []) if (item && typeof item === 'object') delete item.change;
  }
  const marks = (items) => new Map(items.filter((item) => item.change === 'added' || item.change === 'modified').map((item) => [item.kind === 'connection' ? connKey(item) : item.kind === 'boundary' ? item.key : item.id, item.change]));
  const componentMarks = marks(model.components);
  const connectionMarks = marks(model.connections);
  const boundaryMarks = marks(model.boundaries);
  copy.components = Array.isArray(copy.components) ? copy.components : [];
  for (const component of copy.components) if (componentMarks.has(component?.id)) component.change = componentMarks.get(component.id);
  for (const connection of Array.isArray(copy.connections) ? copy.connections : []) {
    if (connectionMarks.has(connKey(connection))) connection.change = connectionMarks.get(connKey(connection));
  }
  for (const boundary of Array.isArray(copy.boundaries) ? copy.boundaries : []) {
    if (boundaryMarks.has(boundaryKey(boundary))) boundary.change = boundaryMarks.get(boundaryKey(boundary));
  }
  if (!ghosts || !base) return copy;
  const renames = model.renames || {};
  const endpoint = (id) => renames[id] ?? id;
  const removedComponents = new Set(model.components.filter((item) => item.change === 'removed').map((item) => item.id));
  const ghostIds = new Set();
  for (const component of Array.isArray(base.components) ? base.components : []) {
    if (!component?.id || !removedComponents.has(component.id)) continue;
    copy.components.push({ ...pick(component, GHOST_COMPONENT_FIELDS), change: 'removed' });
    ghostIds.add(component.id);
  }
  const nodeIds = new Set(copy.components.map((component) => component.id));
  // A ghost stays inside the boundary it belonged to, when that boundary still exists.
  const headBoundaries = new Map((Array.isArray(copy.boundaries) ? copy.boundaries : []).map((boundary) => [boundaryKey(boundary), boundary]));
  for (const boundary of Array.isArray(base.boundaries) ? base.boundaries : []) {
    const target = headBoundaries.get(boundaryKey(boundary));
    if (!target) continue;
    for (const id of Array.isArray(boundary.wraps) ? boundary.wraps : []) if (ghostIds.has(id) && !target.wraps.includes(id)) target.wraps.push(id);
  }
  const removedConnections = new Set(model.connections.filter((item) => item.change === 'removed').map(connKey));
  const ghostConnections = [];
  for (const connection of Array.isArray(base.connections) ? base.connections : []) {
    if (!connection || !removedConnections.has(connKey(connection))) continue;
    const ghost = { ...pick(connection, GHOST_CONNECTION_FIELDS), from: endpoint(connection.from), to: endpoint(connection.to), change: 'removed' };
    if (nodeIds.has(ghost.from) && nodeIds.has(ghost.to)) ghostConnections.push(ghost);
  }
  if (ghostConnections.length) copy.connections = [...(Array.isArray(copy.connections) ? copy.connections : []), ...ghostConnections];
  const removedBoundaries = new Set(model.boundaries.filter((item) => item.change === 'removed').map((item) => item.key));
  for (const boundary of Array.isArray(base.boundaries) ? base.boundaries : []) {
    if (!removedBoundaries.has(boundaryKey(boundary))) continue;
    const wraps = (Array.isArray(boundary.wraps) ? boundary.wraps : []).map(endpoint).filter((id) => nodeIds.has(id));
    if (wraps.length) (copy.boundaries ||= []).push({ kind: boundary.kind, label: boundary.label, wraps, change: 'removed' });
  }
  return copy;
}

const hasGhosts = (model) => [...model.components, ...model.connections, ...model.boundaries].some((item) => item.change === 'removed');

// ---------------------------------------------------------------------------
// Page payloads

function pagePayload(diagram) {
  const items = [];
  for (const kind of ['component', 'connection', 'boundary']) {
    for (const item of diagram[COLLECTIONS[kind]]) {
      items.push({
        kind, id: item.id, ...(item.key ? { key: item.key } : {}), label: item.label, change: item.change,
        ...(item.from !== undefined ? { from: item.from, to: item.to } : {}),
        ...(item.renamedFrom ? { renamedFrom: item.renamedFrom } : {}),
        ...(item.layout ? { layout: true } : {}),
        fields: item.fields,
        ...(item.bodies?.length ? { bodies: item.bodies } : {}),
      });
    }
  }
  const bodies = {};
  for (const body of diagram.bodies) {
    if (body.change === 'removed' || body.detached) continue;
    bodies[body.path] = {
      change: body.change,
      ownerKind: body.ownerKind,
      ownerId: body.ownerId,
      ...(body.fromPath ? { fromPath: body.fromPath } : {}),
      ...(body.html ? { html: body.html } : {}),
      ...(body.added !== undefined ? { added: body.added } : {}),
      ...(body.removed !== undefined ? { removed: body.removed } : {}),
    };
  }
  const removedBodies = diagram.bodies.filter((body) => body.change === 'removed' || body.detached)
    .map((body) => ({ ownerKind: body.ownerKind, ownerId: body.ownerId, path: body.path, href: `${CHANGES_PAGE}#${bodyAnchor(diagram.id, body.file)}` }));
  return { status: diagram.status, title: diagram.title, meta: diagram.meta, items, bodies, removedBodies };
}

// ---------------------------------------------------------------------------

function failure(code, message, manifest, fix) {
  return {
    schemaVersion: 1,
    command: 'atlas diff',
    manifest: path.resolve(manifest),
    ok: false,
    changed: false,
    errors: [atlasDiagnostic(code, message, { subject: { manifest: path.resolve(manifest) }, fix })],
    warnings: [],
    info: [],
  };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Runs the diff build. Returns the atlas-diff summary (also written to <out>/atlas-diff.json). */
export function diffAtlas(manifest, options = {}) {
  const manifestPath = path.resolve(manifest);
  if (!fs.existsSync(manifestPath)) {
    // Let the build report the missing manifest the usual way.
    return { ...buildAtlas(manifest, { ...options, command: 'diff' }), changed: false };
  }
  const repository = repositoryOf(path.dirname(manifestPath));
  if (!repository) {
    return failure('atlas/diff-not-a-repository', `${manifestPath} is not inside a Git working tree; atlas diff reads the baseline from Git.`, manifest, 'run atlas diff on a manifest that is committed to a Git repository');
  }
  const baseInfo = commitInfo(repository.root, options.base);
  if (!baseInfo) {
    return failure('atlas/diff-base-unknown', `--base ${JSON.stringify(options.base)} is not a commit in ${repository.root}.`, manifest, 'pass a commit, branch or tag that exists in the repository holding the manifest (fetch it first in shallow CI clones)');
  }
  const headInfo = commitInfo(repository.root, 'HEAD');
  const manifestReal = fs.realpathSync(manifestPath);
  const manifestRel = toPosix(path.relative(repository.root, manifestReal));
  const manifestDirRel = repository.prefix;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-diff-'));
  const timings = {};
  let summary = null;
  try {
    const started = Date.now();
    const baseRoot = path.join(scratch, 'base');
    fs.mkdirSync(baseRoot, { recursive: true });
    exportTree(repository.root, baseInfo.sha, manifestDirRel, baseRoot);
    const baseManifestFile = path.join(baseRoot, ...manifestRel.split('/'));
    const baseManifestDir = path.join(baseRoot, ...(manifestDirRel ? manifestDirRel.split('/') : []));
    const warnings = [];
    let baseAtlas = null;
    if (fs.existsSync(baseManifestFile)) {
      try {
        baseAtlas = loadAtlas(baseManifestFile);
      } catch (error) {
        if (!(error instanceof AtlasError)) throw error;
        warnings.push(atlasDiagnostic('atlas/diff-base-invalid', `The baseline manifest at ${baseInfo.short} could not be loaded (${error.message}); every item is treated as new.`, {
          severity: 'warning', subject: { manifest: manifestPath, base: baseInfo.sha },
        }));
      }
    }
    timings.baseline = Date.now() - started;
    let model = null;
    let payload = null;

    const plan = (atlas, { report, outDir }) => {
      const planned = Date.now();
      const locale = atlas.manifest.meta.locale;
      const localized = diffLabels(locale);
      const context = atlasContext(atlas);
      const headById = new Map(atlas.diagrams.map((entry) => [entry.id, entry]));
      model = diffAtlases(baseAtlas, atlas, {
        readBase: (file) => readText(path.join(baseManifestDir, ...file.split('/'))),
        readHead: (file) => readText(path.join(atlas.manifestDir, ...file.split('/'))),
        resolverFor: (id) => (headById.has(id) ? atlasLinkResolver({ context, diagramId: id }, headById.get(id).diagram) : null),
        foldLabel: localized.fold,
      });
      // Files under the manifest directory that changed but are neither the
      // manifest, a diagram, nor a referenced document (README, notes, lock …).
      const outRel = outDir ? toPosix(path.relative(repository.root, fs.existsSync(outDir) ? fs.realpathSync(outDir) : outDir)) : null;
      const known = new Set([manifestRel]);
      const toRepo = (file) => (manifestDirRel ? `${manifestDirRel}/${file}` : file);
      for (const entry of [...(baseAtlas?.diagrams || []), ...atlas.diagrams]) known.add(toRepo(entry.authored));
      for (const file of model.referencedBodies) known.add(toRepo(file));
      const otherFiles = changedFiles(repository.root, baseInfo.sha, manifestDirRel)
        .filter((entry) => !known.has(entry.file) && !(outRel && !outRel.startsWith('..') && (entry.file === outRel || entry.file.startsWith(`${outRel}/`))))
        .map((entry) => ({ change: entry.status === 'A' ? 'added' : entry.status === 'D' ? 'removed' : 'modified', path: manifestDirRel ? entry.file.slice(manifestDirRel.length + 1) : entry.file }));
      const dirty = workingTreeDirty(repository.root, manifestDirRel, outRel && !outRel.startsWith('..') ? [outRel] : []);
      const tallies = summarize(model, otherFiles);
      const contentChanged = tallies.counts.total > 0 || model.diagrams.some((diagram) => diagram.bodies.length);
      payload = {
        base: { rev: options.base, sha: baseInfo.sha, short: baseInfo.short, subject: baseInfo.subject, date: baseInfo.date, manifest: Boolean(baseAtlas) },
        head: { sha: headInfo?.sha || null, short: headInfo?.short || null, subject: headInfo?.subject || '', date: headInfo?.date || '', dirty },
        changed: contentChanged || otherFiles.length > 0,
        contentChanged,
        firstIntroduction: !baseAtlas,
        ...tallies,
        otherFiles,
      };
      report.warnings.push(...warnings);

      // Annotated inputs for changed diagrams.
      const annotatedRoot = path.join(scratch, 'annotated');
      const inputs = new Map();
      const baseById = new Map((baseAtlas?.diagrams || []).map((entry) => [entry.id, entry]));
      for (const diagram of model.diagrams) {
        const entry = headById.get(diagram.id);
        if (!entry || diagram.status !== 'changed') continue;
        const marked = [...diagram.components, ...diagram.connections, ...diagram.boundaries].some((item) => item.change !== 'layout');
        if (!marked) continue;
        const directory = path.join(annotatedRoot, diagram.id);
        fs.mkdirSync(directory, { recursive: true });
        const attempts = [];
        const base = baseById.get(diagram.id)?.diagram || null;
        if (hasGhosts(diagram) && base) {
          const file = path.join(directory, `ghosts-${path.basename(entry.file)}`);
          fs.writeFileSync(file, `${JSON.stringify(annotatedDiagram(entry.diagram, base, diagram, { ghosts: true }), null, 2)}\n`);
          attempts.push({ file, mode: 'ghosts' });
        }
        const file = path.join(directory, `marks-${path.basename(entry.file)}`);
        fs.writeFileSync(file, `${JSON.stringify(annotatedDiagram(entry.diagram, base, diagram, { ghosts: false }), null, 2)}\n`);
        attempts.push({ file, mode: 'marks' });
        attempts.push({ file: entry.file, mode: 'plain' });
        inputs.set(diagram.id, attempts);
      }
      timings.compare = Date.now() - planned;
      const pages = {};
      for (const diagram of model.diagrams) if (headById.has(diagram.id)) pages[diagram.id] = pagePayload(diagram);
      const pageSummary = {
        base: payload.base, head: payload.head, total: tallies.counts.total, counts: tallies.counts,
        facets: tallies.facets, diagrams: tallies.diagrams, changesHref: CHANGES_PAGE, changed: payload.changed,
      };
      return {
        context: { diff: { summary: pageSummary, pages } },
        inputs: (entry) => inputs.get(entry.id) || [{ file: entry.file, mode: 'plain' }],
        indexTarget: payload.changed ? CHANGES_PAGE : null,
        finish: (finalReport) => {
          const annotation = Object.fromEntries((finalReport.pages || []).filter((page) => page.annotation).map((page) => [page.diagram, page.annotation]));
          const html = renderChangesPage({ atlas, model, payload, labels: localized, annotation, locale });
          const changesPath = path.join(outDir, CHANGES_PAGE);
          publishOutputAtomically(changesPath, html);
          finalReport.changes = changesPath;
          payload.annotation = annotation;
        },
      };
    };

    const buildStarted = Date.now();
    const report = buildAtlas(manifest, { ...options, command: 'diff', diff: plan });
    timings.build = Date.now() - buildStarted;
    timings.total = Date.now() - started;
    summary = {
      schemaVersion: 1,
      command: 'atlas diff',
      manifest: manifestPath,
      title: report.title,
      ok: report.ok,
      strict: report.strict,
      ...(payload || { changed: false }),
      pages: {
        outDir: report.outDir || null,
        index: report.index ? path.basename(report.index) : null,
        changes: report.changes ? CHANGES_PAGE : null,
        diagrams: Object.fromEntries((report.pages || []).map((page) => [page.diagram, { href: path.basename(page.path), ...(page.annotation ? { annotation: page.annotation } : {}), ...(page.finalize ? { finalize: page.finalize } : {}) }])),
      },
      errors: report.errors,
      warnings: report.warnings,
      info: report.info,
      timings,
      ...(report.reportPath ? { reportPath: report.reportPath } : {}),
    };
    delete summary.annotation;
    if (report.outDir && report.changes) {
      summary.diffPath = path.join(report.outDir, DIFF_FILE);
      publishOutputAtomically(summary.diffPath, `${JSON.stringify(summary, null, 2)}\n`);
    }
    return summary;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** Human-readable summary for the terminal. */
export function formatDiffReport(summary) {
  const lines = [];
  lines.push(`atlas diff: ${summary.ok ? 'ok' : 'FAILED'}${summary.title ? ` — ${summary.title}` : ''}`);
  if (summary.base) {
    lines.push(`  base ${summary.base.short} ${summary.base.subject}${summary.base.manifest ? '' : ' (no atlas yet: everything is new)'}`);
    lines.push(`  head ${summary.head.short || '(no commit)'} ${summary.head.subject}${summary.head.dirty ? ' + uncommitted changes' : ''}`);
  }
  if (summary.counts) {
    const c = summary.counts;
    const tally = (entry) => `+${entry.added || 0} ~${entry.modified || 0} −${entry.removed || 0}${entry.renamed ? ` (${entry.renamed} renamed)` : ''}`;
    if (!summary.changed) lines.push('  no changes');
    else {
      lines.push(`  ${c.total} change(s): nodes ${tally(c.components)}, connections ${tally(c.connections)}, boundaries ${tally(c.boundaries)}, documents ${tally(c.bodies)}`);
      lines.push(`  manifest: facets ${tally(c.facets)}, diagrams +${c.diagrams.added} −${c.diagrams.removed}${c.diagrams.moved ? ` ↔${c.diagrams.moved}` : ''}, relations ${tally(c.relations)}, relation kinds ${tally(c.relationKinds)}${c.manifest ? `, ${c.manifest} setting(s)` : ''}${c.otherFiles ? `; ${c.otherFiles} other file(s)` : ''}`);
      for (const [id, entry] of Object.entries(summary.diagrams || {})) {
        if (entry.count || entry.status === 'removed') lines.push(`    ${id}: ${entry.status}, ${entry.count} item(s)${summary.pages?.diagrams?.[id]?.annotation ? ` [${summary.pages.diagrams[id].annotation}]` : ''}`);
      }
    }
  }
  for (const entry of summary.errors || []) {
    lines.push(`  error   [${entry.code}] ${entry.subject?.diagram ? `${entry.subject.diagram}: ` : ''}${entry.message}`);
    for (const fix of entry.supportedFixes || []) lines.push(`          fix: ${fix}`);
  }
  for (const entry of summary.warnings || []) lines.push(`  warning [${entry.code}] ${entry.message}`);
  if (summary.pages?.outDir && summary.pages.changes) lines.push(`  overview: ${path.join(summary.pages.outDir, summary.pages.changes)}`);
  if (summary.diffPath) lines.push(`  summary: ${summary.diffPath}`);
  if (summary.timings) lines.push(`  time: ${(summary.timings.total / 1000).toFixed(1)}s (build ${(summary.timings.build / 1000).toFixed(1)}s)`);
  return lines.join('\n');
}
