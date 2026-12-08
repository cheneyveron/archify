// Fork (atlas diff): what changed between two versions of an atlas.
//
// Inputs are two loaded atlases (loadAtlas(); the baseline may be null when
// the manifest did not exist yet) and readers for Markdown files by their
// manifest-relative path. Field classification reuses `archify compare
// architecture` (ARCHITECTURE_DELTA_FIELD_GROUPS): topology / semantic /
// scope / evidence changes make an item "modified", geometry-only changes are
// reported as "layout" and never marked on the page.
//
// Identity: diagrams by atlas id (page name); components and connections by
// authored id (connections without id by from → to + label); boundaries by
// kind + label like compare. A removed and an added component of one diagram
// with the same entity (or, without entities, the same label and type) are one
// renamed component; connections likewise by endpoints + label. Markdown
// bodies are compared by file; a removed and an added file with similar lines
// (Dice ≥ 0.5) are one renamed body.

import path from 'node:path';
import { ARCHITECTURE_DELTA_FIELD_GROUPS } from '../delta/architecture-delta.mjs';
import { bodyEntries } from '../renderers/shared/atlas/document-bodies.mjs';
import { renderMarkdown } from '../renderers/shared/atlas/markdown.mjs';
import { markdownDiff, textSimilarity, wordDiff } from './text-diff.mjs';

const RENAME_SIMILARITY = 0.5;
const LONG_TEXT = 60;

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return value === undefined ? 'undefined' : JSON.stringify(value);
}
const same = (left, right) => stable(left) === stable(right);
const list = (value) => (Array.isArray(value) ? value : []);

function display(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function sourceText(source) {
  if (!source || typeof source !== 'object') return display(source);
  const lines = source.line ? ` L${source.line}${source.end_line && source.end_line !== source.line ? `-${source.end_line}` : ''}` : '';
  return `${source.repo ? `${source.repo}:` : ''}${source.path || ''}${lines}${source.label ? ` (${source.label})` : ''}`;
}

function drilldownText(target) {
  if (!target || typeof target !== 'object') return display(target);
  const where = target.href || target.diagram || '';
  return target.label ? `${target.label} → ${where}` : where;
}

function setChange(field, before, after, text = display) {
  const beforeList = list(before);
  const afterList = list(after);
  const beforeKeys = new Set(beforeList.map(stable));
  const afterKeys = new Set(afterList.map(stable));
  return {
    field,
    added: afterList.filter((entry) => !beforeKeys.has(stable(entry))).map(text),
    removed: beforeList.filter((entry) => !afterKeys.has(stable(entry))).map(text),
  };
}

function describeField(field, before, after) {
  if (field === 'sources') return setChange(field, before, after, sourceText);
  if (field === 'drilldowns') return setChange(field, before, after, drilldownText);
  if (field === 'wraps') return setChange(field, before, after);
  if (field === 'body') {
    const paths = (value) => bodyEntries(value, '').map((entry) => entry.path);
    const result = setChange(field, paths(before), paths(after));
    const titles = (value) => stable(bodyEntries(value, '').map((entry) => [entry.path, entry.title || '']));
    if (!result.added.length && !result.removed.length && titles(before) !== titles(after)) result.reordered = true;
    return result;
  }
  const entry = { field, before: display(before), after: display(after) };
  const long = (value) => typeof value === 'string' && (value.length > LONG_TEXT || value.includes('\n'));
  if (typeof before === 'string' && typeof after === 'string' && (long(before) || long(after))) entry.ops = wordDiff(before, after);
  return entry;
}

const ORDERED_SETS = new Set(['sources', 'wraps']);

/** Field-level changes of one matched item. `{ fields, layout, classifications }` */
function itemFields(kind, before, after, endpoint = (id) => id) {
  const groups = ARCHITECTURE_DELTA_FIELD_GROUPS[kind];
  const fields = [];
  const classifications = new Set();
  let layout = false;
  const known = new Set(['id']);
  for (const [group, names] of Object.entries(groups)) {
    for (const field of names) {
      known.add(field);
      let left = before?.[field];
      let right = after?.[field];
      if (kind === 'connection' && (field === 'from' || field === 'to')) left = endpoint(left);
      if (ORDERED_SETS.has(field)) {
        left = Array.isArray(left) ? [...left].sort((x, y) => (stable(x) < stable(y) ? -1 : 1)) : left;
        right = Array.isArray(right) ? [...right].sort((x, y) => (stable(x) < stable(y) ? -1 : 1)) : right;
      }
      if (same(left, right)) continue;
      if (group === 'geometry') { layout = true; continue; }
      classifications.add(group);
      fields.push(describeField(field, before?.[field], after?.[field]));
    }
  }
  // Fields the comparator does not know yet still count as meaning.
  for (const field of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (known.has(field) || same(before?.[field], after?.[field])) continue;
    classifications.add('semantic');
    fields.push(describeField(field, before?.[field], after?.[field]));
  }
  return { fields, layout, classifications: [...classifications].sort() };
}

const connectionKey = (connection, endpoint = (id) => id) => (connection?.id
  ? `id:${connection.id}`
  : `edge:${endpoint(connection?.from)}\u001f${endpoint(connection?.to)}\u001f${connection?.label || ''}`);
const boundaryKey = (boundary) => `${boundary?.kind || 'boundary'}:${boundary?.label || ''}`;

function indexBy(items, keyFor) {
  const index = new Map();
  items.forEach((item, position) => {
    if (!item || typeof item !== 'object') return;
    let key = keyFor(item);
    if (index.has(key)) key = `${key}#${position}`;
    index.set(key, item);
  });
  return index;
}

/** Pairs removed and added entries that `match` accepts, one to one and only when unambiguous. */
function pairUnique(removed, added, keyOf) {
  const pairs = [];
  const byKey = (entries) => {
    const map = new Map();
    for (const entry of entries) {
      const key = keyOf(entry);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
    return map;
  };
  const left = byKey(removed);
  const right = byKey(added);
  for (const [key, entries] of left) {
    if (entries.length === 1 && right.get(key)?.length === 1) pairs.push([entries[0], right.get(key)[0]]);
  }
  return pairs;
}

const META_IGNORED = new Set(['output']);

function metaFields(before, after) {
  const fields = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of [...keys].sort()) {
    if (META_IGNORED.has(key)) continue;
    let left = before?.[key];
    let right = after?.[key];
    if (key === 'repository') {
      // The pinned revision moves with every commit; it is provenance, not meaning.
      left = left && { ...left, revision: undefined };
      right = right && { ...right, revision: undefined };
    }
    if (!same(left, right)) fields.push(describeField(key, before?.[key], after?.[key]));
  }
  return fields;
}

/** Compares one diagram. Either side may be missing (added / removed diagram). */
function diffDiagram(baseEntry, headEntry) {
  const base = baseEntry?.diagram || {};
  const head = headEntry?.diagram || {};
  const baseComponents = indexBy(list(base.components), (component) => component.id || '');
  const headComponents = indexBy(list(head.components), (component) => component.id || '');
  const components = [];
  const removedComponents = [];
  const addedComponents = [];
  for (const [id, component] of baseComponents) if (!headComponents.has(id)) removedComponents.push(component);
  for (const [id, component] of headComponents) if (!baseComponents.has(id)) addedComponents.push(component);
  const renames = new Map();
  const renamed = [
    ...pairUnique(removedComponents, addedComponents, (component) => (typeof component.entity === 'string' ? `entity:${component.entity}` : null)),
  ];
  const pairedOut = new Set(renamed.map(([from]) => from));
  const pairedIn = new Set(renamed.map(([, to]) => to));
  renamed.push(...pairUnique(
    removedComponents.filter((component) => !pairedOut.has(component) && typeof component.entity !== 'string'),
    addedComponents.filter((component) => !pairedIn.has(component) && typeof component.entity !== 'string'),
    (component) => (component.label ? `label:${component.type || ''}\u001f${component.label}` : null),
  ));
  for (const [from, to] of renamed) renames.set(from.id, to.id);
  const renamedFrom = new Map(renamed.map(([from, to]) => [to.id, from]));
  const renamedAway = new Set(renamed.map(([from]) => from.id));

  for (const [id, component] of headComponents) {
    const previous = baseComponents.get(id) || renamedFrom.get(id);
    const label = String(component.label || id);
    if (!previous) {
      components.push({ kind: 'component', id, label, change: 'added', fields: [], ...(component.entity ? { entity: component.entity } : {}) });
      continue;
    }
    const compared = itemFields('component', previous, component);
    if (renamedFrom.has(id)) compared.fields.unshift({ field: 'id', before: previous.id, after: id });
    if (compared.fields.length) {
      components.push({ kind: 'component', id, label, change: 'modified', fields: compared.fields, classifications: compared.classifications,
        ...(renamedFrom.has(id) ? { renamedFrom: previous.id } : {}), ...(compared.layout ? { layout: true } : {}), ...(component.entity ? { entity: component.entity } : {}) });
    } else if (compared.layout) {
      components.push({ kind: 'component', id, label, change: 'layout', fields: [] });
    }
  }
  for (const [id, component] of baseComponents) {
    if (headComponents.has(id) || renamedAway.has(id)) continue;
    components.push({ kind: 'component', id, label: String(component.label || id), change: 'removed', fields: [], ...(component.entity ? { entity: component.entity } : {}) });
  }

  const endpoint = (id) => renames.get(id) ?? id;
  const baseConnections = indexBy(list(base.connections), (connection) => connectionKey(connection, endpoint));
  const headConnections = indexBy(list(head.connections), (connection) => connectionKey(connection));
  const removedConnections = [...baseConnections].filter(([key]) => !headConnections.has(key)).map(([, value]) => value);
  const addedConnections = [...headConnections].filter(([key]) => !baseConnections.has(key)).map(([, value]) => value);
  const connectionPairs = pairUnique(removedConnections, addedConnections, (connection) => `${endpoint(connection.from)}\u001f${connection.to === undefined ? '' : endpoint(connection.to)}\u001f${connection.label || ''}`);
  // pairUnique keys removed (base) and added (head) entries with one function;
  // head endpoints map to themselves, so the same key works for both sides.
  const connectionFrom = new Map(connectionPairs.map(([from, to]) => [to, from]));
  const connectionAway = new Set(connectionPairs.map(([from]) => from));
  const connections = [];
  const describeConnection = (connection) => ({
    kind: 'connection',
    id: connection.id || null,
    from: connection.from,
    to: connection.to,
    label: String(connection.label || ''),
  });
  for (const [key, connection] of headConnections) {
    const previous = baseConnections.get(key) || connectionFrom.get(connection);
    if (!previous) {
      connections.push({ ...describeConnection(connection), change: 'added', fields: [] });
      continue;
    }
    const compared = itemFields('connection', previous, connection, endpoint);
    const renamedConnection = connectionFrom.has(connection) && previous.id !== connection.id;
    if (renamedConnection) compared.fields.unshift({ field: 'id', before: previous.id ?? null, after: connection.id ?? null });
    if (compared.fields.length) {
      connections.push({ ...describeConnection(connection), change: 'modified', fields: compared.fields, classifications: compared.classifications,
        ...(renamedConnection && previous.id ? { renamedFrom: previous.id } : {}), ...(compared.layout ? { layout: true } : {}) });
    } else if (compared.layout) connections.push({ ...describeConnection(connection), change: 'layout', fields: [] });
  }
  for (const [key, connection] of baseConnections) {
    if (headConnections.has(key) || connectionAway.has(connection)) continue;
    connections.push({ ...describeConnection(connection), change: 'removed', fields: [] });
  }

  const baseBoundaries = indexBy(list(base.boundaries), boundaryKey);
  const headBoundaries = indexBy(list(head.boundaries), boundaryKey);
  const boundaries = [];
  for (const [key, boundary] of headBoundaries) {
    const previous = baseBoundaries.get(key);
    const describe = { kind: 'boundary', id: key, key, label: String(boundary.label || ''), boundaryKind: boundary.kind || 'boundary' };
    if (!previous) { boundaries.push({ ...describe, change: 'added', fields: [] }); continue; }
    const mapped = { ...previous, wraps: list(previous.wraps).map(endpoint) };
    const compared = itemFields('boundary', mapped, boundary);
    if (compared.fields.length) boundaries.push({ ...describe, change: 'modified', fields: compared.fields, classifications: compared.classifications });
    else if (compared.layout) boundaries.push({ ...describe, change: 'layout', fields: [] });
  }
  for (const [key, boundary] of baseBoundaries) {
    if (headBoundaries.has(key)) continue;
    boundaries.push({ kind: 'boundary', id: key, key, label: String(boundary.label || ''), boundaryKind: boundary.kind || 'boundary', change: 'removed', fields: [] });
  }

  const meta = baseEntry && headEntry ? metaFields(base.meta, head.meta) : [];
  const layout = baseEntry && headEntry && !same(base.layout, head.layout);
  return { components, connections, boundaries, meta, layout: Boolean(layout), renames: Object.fromEntries(renames) };
}

function bodyFile(entry, authored) {
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(entry.authored), String(authored || '')));
  return joined.startsWith('../') ? null : joined;
}

/** Body references of an atlas: file → [{ diagram, kind, id, label, path, title? }]. */
function bodyReferences(atlas) {
  const references = new Map();
  for (const entry of atlas?.diagrams || []) {
    const add = (kind, item, collection, index) => {
      if (!item || item.body === undefined) return;
      const id = item.id || null;
      if (!id) return;
      for (const body of bodyEntries(item.body, `/${collection}/${index}/body`)) {
        const file = bodyFile(entry, body.path);
        if (!file) continue;
        if (!references.has(file)) references.set(file, []);
        references.get(file).push({
          diagram: entry.id,
          kind,
          id,
          label: kind === 'component' ? String(item.label || id) : String(item.label || `${item.from} → ${item.to}`),
          path: body.path,
          ...(body.title ? { title: body.title } : {}),
        });
      }
    };
    list(entry.diagram.components).forEach((item, index) => add('component', item, 'components', index));
    list(entry.diagram.connections).forEach((item, index) => add('connection', item, 'connections', index));
  }
  return references;
}

const normalizeText = (text) => (text == null ? null : String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n'));

/**
 * Markdown body changes, by file. Returns `[{ file, change, fromFile?, similarity?, owners, baseOwners, base, head }]`
 * for added / removed / modified / renamed files that a node or connection references on either side.
 */
function bodyChanges(baseAtlas, headAtlas, readBase, readHead) {
  const baseRefs = bodyReferences(baseAtlas);
  const headRefs = bodyReferences(headAtlas);
  const files = [...new Set([...baseRefs.keys(), ...headRefs.keys()])].sort();
  const changes = [];
  const added = [];
  const removed = [];
  for (const file of files) {
    const base = normalizeText(readBase(file));
    const head = normalizeText(readHead(file));
    const record = { file, base, head, owners: headRefs.get(file) || [], baseOwners: baseRefs.get(file) || [] };
    if (base !== null && head !== null) {
      if (base !== head) changes.push({ ...record, change: 'modified' });
    } else if (head !== null) added.push(record);
    else if (base !== null) removed.push(record);
  }
  // Renames: best-scoring pairs first.
  const candidates = [];
  for (const to of added) {
    for (const from of removed) {
      const score = textSimilarity(from.base, to.head);
      if (score >= RENAME_SIMILARITY) candidates.push({ from, to, score });
    }
  }
  candidates.sort((left, right) => right.score - left.score || (left.to.file < right.to.file ? -1 : 1));
  const usedFrom = new Set();
  const usedTo = new Set();
  for (const { from, to, score } of candidates) {
    if (usedFrom.has(from) || usedTo.has(to)) continue;
    usedFrom.add(from);
    usedTo.add(to);
    changes.push({ ...to, base: from.base, change: 'renamed', fromFile: from.file, fromOwners: from.baseOwners, similarity: Math.round(score * 100) / 100 });
  }
  for (const record of added) if (!usedTo.has(record)) changes.push({ ...record, change: 'added' });
  for (const record of removed) if (!usedFrom.has(record)) changes.push({ ...record, change: 'removed' });
  return { changes: changes.sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : 0)), referenced: new Set([...baseRefs.keys(), ...headRefs.keys()]) };
}

function manifestDiff(baseAtlas, headAtlas) {
  const baseManifest = baseAtlas?.manifest || null;
  const headManifest = headAtlas.manifest;
  const result = { meta: [], facets: [], diagrams: [], relations: [], relationKinds: [], other: [] };
  if (!baseManifest) return result;
  result.meta = metaFields(baseManifest.meta, headManifest.meta).filter((field) => field.field !== 'out_dir');

  const baseFacets = new Map(list(baseManifest.facets).map((facet) => [facet.id, facet]));
  const headFacets = new Map(list(headManifest.facets).map((facet) => [facet.id, facet]));
  for (const [id, facet] of headFacets) {
    const previous = baseFacets.get(id);
    if (!previous) { result.facets.push({ kind: 'facet', id, label: facet.label, change: 'added', fields: [] }); continue; }
    const fields = ['label', 'description', 'entry', 'diagrams'].filter((field) => !same(previous[field], facet[field]))
      .map((field) => (field === 'diagrams' ? { ...setChange(field, previous.diagrams, facet.diagrams), ...(same([...list(previous.diagrams)].sort(), [...list(facet.diagrams)].sort()) ? { reordered: true } : {}) } : describeField(field, previous[field], facet[field])));
    if (fields.length) result.facets.push({ kind: 'facet', id, label: facet.label, change: 'modified', fields });
  }
  for (const [id, facet] of baseFacets) if (!headFacets.has(id)) result.facets.push({ kind: 'facet', id, label: facet.label, change: 'removed', fields: [] });

  const baseDiagrams = new Map((baseAtlas.diagrams || []).map((entry) => [entry.id, entry]));
  const headDiagrams = new Map(headAtlas.diagrams.map((entry) => [entry.id, entry]));
  const title = (entry) => String(entry.diagram?.meta?.title || entry.id);
  for (const [id, entry] of headDiagrams) {
    const previous = baseDiagrams.get(id);
    if (!previous) result.diagrams.push({ kind: 'diagram', id, label: title(entry), facet: entry.facet, path: entry.authored, change: 'added' });
    else if (previous.facet !== entry.facet) result.diagrams.push({ kind: 'diagram', id, label: title(entry), facet: entry.facet, fromFacet: previous.facet, change: 'moved' });
    else if (previous.authored !== entry.authored) result.diagrams.push({ kind: 'diagram', id, label: title(entry), facet: entry.facet, path: entry.authored, fromPath: previous.authored, change: 'renamed' });
  }
  for (const [id, entry] of baseDiagrams) {
    if (!headDiagrams.has(id)) result.diagrams.push({ kind: 'diagram', id, label: title(entry), facet: entry.facet, path: entry.authored, change: 'removed' });
  }

  const relationKey = (relation) => `${relation.from}\u001f${relation.kind}\u001f${relation.to}`;
  const baseRelations = new Map(list(baseManifest.relations).map((relation) => [relationKey(relation), relation]));
  const headRelations = new Map(list(headManifest.relations).map((relation) => [relationKey(relation), relation]));
  for (const [key, relation] of headRelations) {
    const previous = baseRelations.get(key);
    const describe = { kind: 'relation', id: `${relation.from} ${relation.kind} ${relation.to}`, from: relation.from, to: relation.to, relationKind: relation.kind };
    if (!previous) result.relations.push({ ...describe, change: 'added', fields: [] });
    else if (!same(previous.note, relation.note)) result.relations.push({ ...describe, change: 'modified', fields: [describeField('note', previous.note, relation.note)] });
  }
  for (const [key, relation] of baseRelations) {
    if (!headRelations.has(key)) result.relations.push({ kind: 'relation', id: `${relation.from} ${relation.kind} ${relation.to}`, from: relation.from, to: relation.to, relationKind: relation.kind, change: 'removed', fields: [] });
  }

  const baseKinds = new Map(list(baseManifest.relation_kinds).map((kind) => [kind.id, kind]));
  const headKinds = new Map(list(headManifest.relation_kinds).map((kind) => [kind.id, kind]));
  for (const [id, kind] of headKinds) {
    const previous = baseKinds.get(id);
    if (!previous) { result.relationKinds.push({ kind: 'relation_kind', id, label: kind.label, change: 'added', fields: [] }); continue; }
    const fields = ['label', 'inverse_label'].filter((field) => previous[field] !== kind[field]).map((field) => describeField(field, previous[field], kind[field]));
    if (fields.length) result.relationKinds.push({ kind: 'relation_kind', id, label: kind.label, change: 'modified', fields });
  }
  for (const [id, kind] of baseKinds) if (!headKinds.has(id)) result.relationKinds.push({ kind: 'relation_kind', id, label: kind.label, change: 'removed', fields: [] });

  const handled = new Set(['schema_version', 'kind', 'meta', 'facets', 'relations', 'relation_kinds']);
  for (const key of new Set([...Object.keys(baseManifest), ...Object.keys(headManifest)])) {
    if (handled.has(key) || same(baseManifest[key], headManifest[key])) continue;
    result.other.push(describeField(key, baseManifest[key], headManifest[key]));
  }
  return result;
}

/**
 * The whole atlas difference.
 *
 * options: { readBase(file), readHead(file) (manifest-relative POSIX paths → text|null),
 *            resolverFor(diagramId) → resolveLink|null, foldLabel }
 */
export function diffAtlases(baseAtlas, headAtlas, { readBase, readHead, resolverFor = () => null, foldLabel } = {}) {
  const manifest = manifestDiff(baseAtlas, headAtlas);
  const baseById = new Map((baseAtlas?.diagrams || []).map((entry) => [entry.id, entry]));
  const headById = new Map(headAtlas.diagrams.map((entry) => [entry.id, entry]));
  const diagrams = [];
  const facetOrder = headAtlas.diagrams.map((entry) => entry.id);
  for (const entry of baseAtlas?.diagrams || []) if (!headById.has(entry.id)) facetOrder.push(entry.id);
  for (const id of facetOrder) {
    const baseEntry = baseById.get(id) || null;
    const headEntry = headById.get(id) || null;
    const compared = diffDiagram(baseEntry, headEntry);
    diagrams.push({
      id,
      facet: (headEntry || baseEntry).facet,
      title: String((headEntry || baseEntry).diagram?.meta?.title || id),
      page: (headEntry || baseEntry).page,
      input: (headEntry || baseEntry).authored,
      status: !baseEntry ? 'added' : !headEntry ? 'removed' : 'unchanged',
      ...compared,
      bodies: [],
    });
  }
  const byId = new Map(diagrams.map((diagram) => [diagram.id, diagram]));

  const bodies = bodyChanges(baseAtlas, headAtlas, readBase, readHead);
  const describeOwner = (record) => {
    if (record.ownerKind === 'component') return { kind: 'component', id: record.ownerId, label: record.ownerLabel };
    const entry = headById.get(record.diagramId) || baseById.get(record.diagramId);
    const connection = list(entry?.diagram?.connections).find((candidate) => candidate?.id === record.ownerId) || {};
    return { kind: 'connection', id: record.ownerId, from: connection.from, to: connection.to, label: String(connection.label || '') };
  };
  for (const change of bodies.changes) {
    const owners = change.change === 'removed' ? change.baseOwners : (change.owners.length ? change.owners : change.baseOwners);
    for (const owner of owners) {
      const diagram = byId.get(owner.diagram);
      if (!diagram) continue;
      const onHead = change.change !== 'removed' && change.owners.includes(owner);
      const record = {
        diagramId: owner.diagram,
        file: change.file,
        path: owner.path,
        change: change.change,
        ownerKind: owner.kind,
        ownerId: owner.id,
        ownerLabel: owner.label,
        ...(owner.title ? { title: owner.title } : {}),
        ...(change.fromFile ? { fromFile: change.fromFile, similarity: change.similarity } : {}),
      };
      if (change.change === 'renamed') {
        const previous = (change.fromOwners || []).find((candidate) => candidate.diagram === owner.diagram && candidate.id === owner.id) || (change.fromOwners || [])[0];
        if (previous) record.fromPath = previous.diagram === owner.diagram ? previous.path : change.fromFile;
      }
      if (onHead && (change.change === 'modified' || change.change === 'renamed')) {
        const rendered = markdownDiff(change.base, change.head, { resolveLink: resolverFor(owner.diagram), foldLabel });
        Object.assign(record, { added: rendered.added, removed: rendered.removed, html: rendered.html });
      } else if (change.change === 'added') {
        record.added = blockCount(change.head);
      } else if (change.change === 'removed' || !onHead) {
        const before = renderMarkdown(change.base ?? '');
        record.baseHtml = before.html;
        record.removed = blockCount(change.base);
        if (change.change !== 'removed') record.detached = true;
      }
      diagram.bodies.push(record);
      attachBody(diagram, record, onHead, describeOwner);
    }
  }

  for (const diagram of diagrams) {
    if (diagram.status !== 'unchanged') continue;
    const changed = [...diagram.components, ...diagram.connections, ...diagram.boundaries].some((item) => item.change !== 'layout')
      || diagram.meta.length || diagram.bodies.length;
    if (changed) diagram.status = 'changed';
    else if (diagram.layout || [...diagram.components, ...diagram.connections, ...diagram.boundaries].length) diagram.status = 'layout';
  }
  const referenced = bodies.referenced;
  return { manifest, diagrams, referencedBodies: referenced };
}

function blockCount(text) {
  return text == null ? 0 : String(text).split(/\n\s*\n/).filter((block) => block.trim()).length;
}

function attachBody(diagram, record, onHead, describe) {
  const collection = record.ownerKind === 'component' ? diagram.components : diagram.connections;
  let item = collection.find((candidate) => candidate.id === record.ownerId);
  if (!item) {
    item = { ...describe(record), change: 'modified', fields: [] };
    collection.push(item);
  } else if (item.change === 'layout') {
    item.change = 'modified';
    item.layout = true;
  }
  item.bodies ||= [];
  item.bodies.push({ path: record.path, change: record.change, ...(record.fromPath ? { fromPath: record.fromPath } : {}), ...(record.detached ? { detached: true } : {}) });
  if (onHead && item.change === 'modified' && record.change !== 'removed') {
    let field = item.fields.find((entry) => entry.field === 'bodyContent');
    if (!field) {
      field = { field: 'bodyContent', changed: [] };
      item.fields.push(field);
    }
    field.changed.push(record.path);
  }
}
