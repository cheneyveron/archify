// Fork (atlas phase 2): the renderer side of a multi-diagram atlas.
//
// `archify atlas build` resolves the manifest once, writes one context file
// (facets, every diagram's page name and entity-bearing nodes, relation kinds
// and relations) and renders each diagram through the normal CLI pipeline
// (finalize: validate, deliver, check, browser-check) with two environment
// variables:
//
//   ARCHIFY_ATLAS_CONTEXT  absolute path of that context JSON
//   ARCHIFY_ATLAS_DIAGRAM  the atlas id of the diagram being rendered
//
// The renderer then (1) resolves cross-diagram Markdown links against the
// atlas and (2) adds a small page payload that the injected atlas viewer
// script uses for the facet switcher and the "other facets" Passport block.
// Without the variables nothing changes: no payload, cross-diagram links are
// inert text, and output stays byte-identical to a plain render.

import fs from 'node:fs';
import { throwDiagnosticError } from '../diagnostics.mjs';

export const ATLAS_DATA_ID = 'archify-atlas-data';
export const ATLAS_CONTEXT_VERSION = 1;

function contextFailure(message, evidence) {
  throwDiagnosticError(message, [{
    code: 'atlas/context-invalid',
    severity: 'error',
    message,
    subject: { env: 'ARCHIFY_ATLAS_CONTEXT' },
    evidence,
    supportedFixes: ['run the diagram through `archify atlas build`, or unset ARCHIFY_ATLAS_CONTEXT / ARCHIFY_ATLAS_DIAGRAM'],
  }]);
}

/** Returns `{ context, diagramId }` when the render belongs to an atlas build, else null. */
export function readAtlasContext(diagramType, env = process.env) {
  const file = env.ARCHIFY_ATLAS_CONTEXT;
  const diagramId = env.ARCHIFY_ATLAS_DIAGRAM;
  if (!file && !diagramId) return null;
  if (!file || !diagramId) contextFailure('ARCHIFY_ATLAS_CONTEXT and ARCHIFY_ATLAS_DIAGRAM must be set together.', { file: file || null, diagram: diagramId || null });
  if (diagramType !== 'architecture') contextFailure(`Atlas pages support architecture diagrams only, not ${diagramType}.`, { diagramType });
  let context;
  try {
    context = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    contextFailure(`Atlas context could not be read: ${error.message}`, { file });
  }
  if (context?.schemaVersion !== ATLAS_CONTEXT_VERSION || !context.diagrams || typeof context.diagrams !== 'object') {
    contextFailure('Atlas context has an unsupported shape.', { file, schemaVersion: context?.schemaVersion ?? null });
  }
  if (!Object.hasOwn(context.diagrams, diagramId)) contextFailure(`Atlas context has no diagram ${JSON.stringify(diagramId)}.`, { file, diagram: diagramId });
  return { context, diagramId };
}

function componentEntities(diagram) {
  const nodes = {};
  for (const component of Array.isArray(diagram?.components) ? diagram.components : []) {
    if (component && typeof component.entity === 'string' && component.id) {
      nodes[component.id] = { label: String(component.label || component.id), entity: component.entity };
    }
  }
  return nodes;
}

/**
 * Link resolver for renderMarkdown(): maps `#node:<diagram>/<id>` and
 * `#entity:<id>` to `{ local, id }` (same page) or `{ href, id }` (sibling
 * page). Entities prefer the current diagram, then facet order.
 */
export function atlasLinkResolver({ context, diagramId }, diagram) {
  const ownIds = new Set((Array.isArray(diagram?.components) ? diagram.components : []).map((component) => component?.id).filter(Boolean));
  const ownEntities = componentEntities(diagram);
  return (target) => {
    if (target.kind === 'diagram-node') {
      if (target.diagram === diagramId) return ownIds.has(target.id) ? { local: true, id: target.id } : null;
      const other = context.diagrams[target.diagram];
      if (!other || !Array.isArray(other.nodeIds) || !other.nodeIds.includes(target.id)) return null;
      return { href: other.href, id: target.id };
    }
    if (target.kind === 'entity') {
      const local = Object.entries(ownEntities).find(([, node]) => node.entity === target.entity);
      if (local) return { local: true, id: local[0] };
      const first = (context.entities?.[target.entity] || [])[0];
      if (!first || !context.diagrams[first.diagram]) return null;
      return { href: context.diagrams[first.diagram].href, id: first.node };
    }
    return null;
  };
}

/**
 * The JSON the atlas viewer script reads. Only entity-bearing nodes of other
 * diagrams are listed; the current diagram's map comes from the diagram that
 * is actually being rendered (the staged snapshot), not from the context.
 */
export function atlasPagePayload({ context, diagramId }, diagram) {
  const diagrams = {};
  for (const [id, entry] of Object.entries(context.diagrams)) {
    diagrams[id] = {
      href: entry.href,
      title: entry.title,
      facet: entry.facet,
      nodes: id === diagramId ? componentEntities(diagram) : (entry.nodes || {}),
    };
  }
  return {
    schemaVersion: 1,
    title: context.title,
    current: diagramId,
    facets: context.facets,
    diagrams,
    kinds: context.kinds || [],
    relations: context.relations || [],
  };
}
