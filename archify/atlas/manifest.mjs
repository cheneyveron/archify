// Fork (atlas phase 2): loads an `*.atlas.json` manifest and the architecture
// diagrams it names, and derives the cross-diagram context every page needs.
// See docs/fork/atlas-design.md (phase two) for the contract.
//
// Problems are collected, not thrown one by one: the report must show every
// broken reference at once. Only an unreadable or schema-invalid manifest is
// fatal (nothing else can be checked).

import fs from 'node:fs';
import path from 'node:path';
import { validateSchema } from '../renderers/shared/validator.mjs';
import { containedBy } from '../renderers/shared/path-semantics.mjs';
import { validatePortablePath } from '../renderers/shared/portable-path.mjs';
import { ATLAS_CONTEXT_VERSION } from '../renderers/shared/atlas/atlas-context.mjs';

export class AtlasError extends Error {
  constructor(message, diagnostics) {
    super(message);
    this.diagnostics = diagnostics;
  }
}

const PAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/;

export function atlasDiagnostic(code, message, { severity = 'error', subject = {}, evidence = {}, fix } = {}) {
  return { code, severity, message, subject, evidence, supportedFixes: fix ? [fix] : [] };
}

function readJsonFile(file) {
  try {
    return { value: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    return { error };
  }
}

function realOrResolved(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/** Resolves a manifest-relative path and checks it stays inside the manifest tree. */
function resolveInside(rootReal, authored) {
  try {
    validatePortablePath(authored, { profile: 'repo' });
  } catch (error) {
    return { reason: error?.reason || 'invalid' };
  }
  const candidate = path.resolve(rootReal, ...authored.split('/'));
  let real;
  try {
    real = fs.realpathSync(candidate);
  } catch (error) {
    return { missing: true, resolved: candidate, systemCode: error?.code || 'unknown' };
  }
  if (containedBy(rootReal, real).status !== 'match') return { reason: 'escape', resolved: real };
  if (!fs.statSync(real).isFile()) return { reason: 'not-file', resolved: real };
  return { file: real };
}

/**
 * Loads the manifest and every diagram. Returns
 *   { manifestPath, manifestDir, manifest, facets, diagrams, kinds, relations, entities, diagnostics }
 * where `diagrams` is an ordered array (facet order, entry first) of
 *   { id, facet, authored, file, dir, diagram, page }
 * and `diagnostics` holds every structural problem found (errors only).
 */
export function loadAtlas(manifestInput) {
  const manifestPath = path.resolve(manifestInput);
  const read = readJsonFile(manifestPath);
  if (read.error) {
    const missing = read.error.code === 'ENOENT';
    const message = missing ? `Atlas manifest not found: ${manifestPath}` : `Atlas manifest could not be read: ${read.error.message}`;
    throw new AtlasError(message, [atlasDiagnostic(missing ? 'atlas/manifest-missing' : 'atlas/manifest-invalid', message, {
      subject: { manifest: manifestPath }, fix: 'pass an existing *.atlas.json file with valid JSON',
    })]);
  }
  const manifest = read.value;
  try {
    validateSchema('atlas', manifest);
  } catch (error) {
    const diagnostics = (error.archifyDiagnostics || [{ code: 'schema/invalid', message: error.message }]).map((entry) => ({
      ...entry,
      code: 'atlas/manifest-invalid',
      severity: 'error',
      subject: { manifest: manifestPath, ...(entry.subject || {}) },
      evidence: { schemaCode: entry.code, ...(entry.evidence || {}) },
    }));
    throw new AtlasError(`Atlas manifest does not match atlas.schema.json: ${diagnostics[0]?.message || error.message}`, diagnostics);
  }

  const manifestDir = realOrResolved(path.dirname(manifestPath));
  const diagnostics = [];
  const subject = (extra) => ({ manifest: manifestPath, ...extra });

  const facetIds = new Set();
  manifest.facets.forEach((facet, index) => {
    if (facetIds.has(facet.id)) {
      diagnostics.push(atlasDiagnostic('atlas/duplicate-facet', `Facet id ${JSON.stringify(facet.id)} is declared more than once.`, {
        subject: subject({ path: `/facets/${index}/id` }), fix: 'give every facet a unique id',
      }));
    }
    facetIds.add(facet.id);
  });

  const kinds = [];
  const kindIds = new Set();
  (manifest.relation_kinds || []).forEach((kind, index) => {
    if (kindIds.has(kind.id)) {
      diagnostics.push(atlasDiagnostic('atlas/duplicate-relation-kind', `Relation kind ${JSON.stringify(kind.id)} is declared more than once.`, {
        subject: subject({ path: `/relation_kinds/${index}/id` }), fix: 'give every relation kind a unique id',
      }));
      return;
    }
    kindIds.add(kind.id);
    kinds.push({ id: kind.id, label: kind.label, inverse: kind.inverse_label });
  });

  // Diagrams, in facet order with each facet's entry first.
  const diagrams = [];
  const byFile = new Map();
  const byPage = new Map();
  const facets = manifest.facets.map((facet, facetIndex) => {
    const authoredList = [
      { authored: facet.entry, pointer: `/facets/${facetIndex}/entry` },
      ...(facet.diagrams || []).map((authored, index) => ({ authored, pointer: `/facets/${facetIndex}/diagrams/${index}` })),
    ];
    const ids = [];
    for (const { authored, pointer } of authoredList) {
      const resolved = resolveInside(manifestDir, authored);
      if (!resolved.file) {
        const message = resolved.missing
          ? `${pointer} ${JSON.stringify(authored)} does not exist.`
          : `${pointer} ${JSON.stringify(authored)} is not a diagram file inside the manifest directory (${resolved.reason}).`;
        diagnostics.push(atlasDiagnostic('atlas/diagram-missing', message, {
          subject: subject({ path: pointer, facet: facet.id }), evidence: { path: authored, ...resolved },
          fix: 'point the facet at an existing *.architecture.json inside the manifest directory tree',
        }));
        continue;
      }
      if (byFile.has(resolved.file)) {
        diagnostics.push(atlasDiagnostic('atlas/duplicate-diagram', `${pointer} ${JSON.stringify(authored)} is already listed at ${byFile.get(resolved.file)}.`, {
          subject: subject({ path: pointer, facet: facet.id }), evidence: { path: authored },
          fix: 'list each diagram once; a diagram belongs to exactly one facet',
        }));
        continue;
      }
      byFile.set(resolved.file, pointer);
      const parsed = readJsonFile(resolved.file);
      if (parsed.error) {
        diagnostics.push(atlasDiagnostic('atlas/diagram-invalid', `${pointer} ${JSON.stringify(authored)} is not valid JSON: ${parsed.error.message}`, {
          subject: subject({ path: pointer, facet: facet.id, input: resolved.file }), fix: 'repair the diagram JSON',
        }));
        continue;
      }
      const diagram = parsed.value;
      if (diagram?.diagram_type !== 'architecture') {
        diagnostics.push(atlasDiagnostic('atlas/diagram-invalid', `${pointer} ${JSON.stringify(authored)} is not an architecture diagram.`, {
          subject: subject({ path: pointer, facet: facet.id, input: resolved.file }), evidence: { diagramType: diagram?.diagram_type ?? null },
          fix: 'atlas facets accept architecture diagrams only',
        }));
        continue;
      }
      const page = typeof diagram?.meta?.output === 'string' ? path.posix.basename(diagram.meta.output) : '';
      if (!PAGE_NAME.test(page)) {
        diagnostics.push(atlasDiagnostic('atlas/diagram-output-name', `${pointer} ${JSON.stringify(authored)} needs meta.output ending in a plain *.html file name (got ${JSON.stringify(diagram?.meta?.output ?? null)}).`, {
          subject: subject({ path: pointer, input: resolved.file }), fix: 'set meta.output to a file name such as impl-overview.html; it becomes the atlas page name and diagram id',
        }));
        continue;
      }
      const id = page.slice(0, -'.html'.length);
      const pageKey = page.toLowerCase();
      if (byPage.has(pageKey)) {
        diagnostics.push(atlasDiagnostic('atlas/output-collision', `${pointer} ${JSON.stringify(authored)} and ${byPage.get(pageKey)} both produce ${page}.`, {
          subject: subject({ path: pointer, input: resolved.file }), evidence: { page },
          fix: 'give every atlas diagram a distinct meta.output file name',
        }));
        continue;
      }
      if (pageKey === 'index.html' && diagrams.length > 0) {
        diagnostics.push(atlasDiagnostic('atlas/output-collision', `${pointer} ${JSON.stringify(authored)} produces index.html, which is reserved for the first facet's entry.`, {
          subject: subject({ path: pointer, input: resolved.file }), evidence: { page },
          fix: 'rename meta.output; only the first facet entry may be index.html',
        }));
        continue;
      }
      byPage.set(pageKey, pointer);
      ids.push(id);
      diagrams.push({ id, facet: facet.id, authored, pointer, file: resolved.file, dir: path.dirname(resolved.file), diagram, page });
    }
    return { id: facet.id, label: facet.label, ...(facet.description ? { description: facet.description } : {}), entry: ids[0] ?? null, diagrams: ids };
  });

  // Entities: unique per diagram, collected across diagrams in facet order.
  const entities = new Map();
  for (const entry of diagrams) {
    const seen = new Map();
    (Array.isArray(entry.diagram.components) ? entry.diagram.components : []).forEach((component, index) => {
      if (typeof component?.entity !== 'string') return;
      if (seen.has(component.entity)) {
        diagnostics.push(atlasDiagnostic('atlas/duplicate-entity', `Diagram ${entry.id}: components ${JSON.stringify(seen.get(component.entity))} and ${JSON.stringify(component.id)} share entity ${JSON.stringify(component.entity)}.`, {
          subject: { diagram: entry.id, input: entry.file, path: `/components/${index}/entity` }, evidence: { entity: component.entity },
          fix: 'an entity appears at most once per diagram; drop or rename one of them',
        }));
        return;
      }
      seen.set(component.entity, component.id);
      if (!entities.has(component.entity)) entities.set(component.entity, []);
      entities.get(component.entity).push({ diagram: entry.id, node: component.id });
    });
  }

  const relations = [];
  (manifest.relations || []).forEach((relation, index) => {
    let ok = true;
    if (!kindIds.has(relation.kind)) {
      ok = false;
      diagnostics.push(atlasDiagnostic('atlas/unknown-relation-kind', `/relations/${index} uses kind ${JSON.stringify(relation.kind)}, which relation_kinds does not declare.`, {
        subject: subject({ path: `/relations/${index}/kind` }), evidence: { kind: relation.kind, declared: [...kindIds] },
        fix: 'declare the kind in relation_kinds or use a declared one',
      }));
    }
    for (const end of ['from', 'to']) {
      if (!entities.has(relation[end])) {
        ok = false;
        diagnostics.push(atlasDiagnostic('atlas/unknown-entity', `/relations/${index}/${end} references entity ${JSON.stringify(relation[end])}, which no atlas diagram component declares.`, {
          subject: subject({ path: `/relations/${index}/${end}` }), evidence: { entity: relation[end] },
          fix: 'set `entity` on the matching component, or correct the relation',
        }));
      }
    }
    if (ok) relations.push({ from: relation.from, to: relation.to, kind: relation.kind, ...(relation.note ? { note: relation.note } : {}) });
  });

  return { manifestPath, manifestDir, manifest, facets, diagrams, kinds, relations, entities, diagnostics };
}

/** The context file consumed by renderers/shared/atlas/atlas-context.mjs. */
export function atlasContext(atlas) {
  const diagrams = {};
  for (const entry of atlas.diagrams) {
    const components = Array.isArray(entry.diagram.components) ? entry.diagram.components : [];
    const nodes = {};
    for (const component of components) {
      if (typeof component?.entity === 'string') nodes[component.id] = { label: String(component.label || component.id), entity: component.entity };
    }
    diagrams[entry.id] = {
      href: entry.page,
      title: String(entry.diagram.meta?.title || entry.id),
      facet: entry.facet,
      nodes,
      nodeIds: components.map((component) => component?.id).filter(Boolean),
    };
  }
  return {
    schemaVersion: ATLAS_CONTEXT_VERSION,
    title: atlas.manifest.meta.title,
    ...(atlas.manifest.meta.subtitle ? { subtitle: atlas.manifest.meta.subtitle } : {}),
    facets: atlas.facets.filter((facet) => facet.entry),
    diagrams,
    entities: Object.fromEntries(atlas.entities),
    kinds: atlas.kinds,
    relations: atlas.relations,
  };
}
