// Fork (atlas phase 1): reader documents attached to diagram nodes and
// relationships. Authors keep long-form Markdown in small files next to the
// diagram JSON; the renderer resolves, validates and renders them at build
// time and the page carries only escaped HTML in one JSON block outside the
// SVG, so canonical exports never include it.
//
// This module is diagram-agnostic on purpose: it takes a parsed document, the
// directory its relative paths resolve against, and the collection names to
// read. A later multi-diagram atlas can call it once per diagram and merge the
// resulting payloads without re-implementing path rules or Markdown handling.

import fs from 'node:fs';
import path from 'node:path';
import { throwDiagnosticError } from '../diagnostics.mjs';
import { validatePortablePath } from '../portable-path.mjs';
import { containedBy } from '../path-semantics.mjs';
import { renderMarkdown } from './markdown.mjs';

export const READER_DATA_ID = 'archify-atlas-reader-data';
export const MAX_BODY_BYTES = 512 * 1024;
export const MAX_TOTAL_BODY_BYTES = 8 * 1024 * 1024;

// Diagram types whose schema accepts reader documents, with the node and
// relationship collections that may carry them.
export const READER_COLLECTIONS = Object.freeze({
  architecture: Object.freeze({ nodes: 'components', relationships: 'connections' }),
});

/** Normalizes an authored `body` value into ordered `{title?, path, pointer}` entries. */
export function bodyEntries(body, pointer) {
  if (body === undefined || body === null) return [];
  if (typeof body === 'string') return [{ path: body, pointer }];
  if (Array.isArray(body)) {
    return body.map((entry, index) => (typeof entry === 'string'
      ? { path: entry, pointer: `${pointer}/${index}` }
      : { path: entry?.path, ...(entry?.title ? { title: entry.title } : {}), pointer: `${pointer}/${index}/path` }));
  }
  return [];
}

function hasRelationshipDocs(relationship) {
  return relationship && (
    relationship.body !== undefined
    || (typeof relationship.explanation === 'string' && relationship.explanation.trim() !== '')
    || (Array.isArray(relationship.sources) && relationship.sources.length > 0)
  );
}

/**
 * A relationship's reader documents are keyed by its authored id, exactly like
 * message payloads. Positional keys would drift when authors reorder edges.
 */
export function validateReaderIdentity(diagramType, diagram) {
  const collections = READER_COLLECTIONS[diagramType];
  if (!collections) return;
  const relationships = Array.isArray(diagram?.[collections.relationships]) ? diagram[collections.relationships] : [];
  const diagnostics = [];
  relationships.forEach((relationship, index) => {
    if (!hasRelationshipDocs(relationship)) return;
    if (typeof relationship.id === 'string' && relationship.id.trim() !== '') return;
    const pointer = `/${collections.relationships}/${index}`;
    const fields = ['body', 'explanation', 'sources'].filter((field) => relationship[field] !== undefined);
    diagnostics.push({
      code: 'reader-docs/missing-id',
      severity: 'error',
      message: `${pointer} carries ${fields.join(', ')} and requires ${pointer}/id so the Viewer can resolve it`,
      subject: { diagramType, collection: collections.relationships, index, path: pointer },
      evidence: { from: relationship.from, to: relationship.to, fields },
      supportedFixes: [`set ${pointer}/id to a stable, unique relationship id`],
    });
  });
  if (diagnostics.length) throwDiagnosticError(diagnostics[0].message, diagnostics);
}

function bodyDiagnostic(code, message, pointer, evidence, fix) {
  return { code, severity: 'error', message, subject: { path: pointer }, evidence, supportedFixes: [fix] };
}

function realDirectory(baseDir) {
  try {
    return fs.realpathSync(baseDir);
  } catch {
    return path.resolve(baseDir);
  }
}

/**
 * Reads one body file. Returns `{ markdown, bytes }` or a diagnostic.
 * Paths are POSIX-relative to the diagram JSON, must not contain dot
 * segments, must end in .md/.markdown and must physically stay inside the
 * JSON's directory tree (symbolic links included).
 */
export function readBodyFile(baseDir, authoredPath, pointer) {
  if (typeof authoredPath !== 'string' || authoredPath.length === 0) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-path-invalid', `${pointer} must be a relative Markdown path.`, pointer,
      { path: authoredPath ?? null }, 'use a POSIX path relative to the diagram JSON, for example docs/api.md') };
  }
  try {
    validatePortablePath(authoredPath, { profile: 'repo' });
  } catch (error) {
    const escape = error?.reason === 'dot-segment' || error?.reason === 'absolute' || error?.reason === 'drive-relative';
    return { diagnostic: bodyDiagnostic(
      escape ? 'reader-docs/body-path-escape' : 'reader-docs/body-path-invalid',
      `${pointer} ${JSON.stringify(authoredPath)} is not a portable relative path inside the diagram directory (${error?.reason || 'invalid'}).`,
      pointer, { path: authoredPath, reason: error?.reason || 'invalid' },
      'use a forward-slash path relative to the diagram JSON without "..", "." or absolute prefixes',
    ) };
  }
  if (!/\.(?:md|markdown)$/i.test(authoredPath)) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-path-invalid', `${pointer} ${JSON.stringify(authoredPath)} must name a .md or .markdown file.`,
      pointer, { path: authoredPath, reason: 'extension' }, 'point body at a Markdown file ending in .md') };
  }
  const root = realDirectory(baseDir);
  const candidate = path.resolve(root, ...authoredPath.split('/'));
  let real;
  try {
    real = fs.realpathSync(candidate);
  } catch (error) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-file-missing', `${pointer} ${JSON.stringify(authoredPath)} does not exist next to the diagram JSON.`,
      pointer, { path: authoredPath, resolved: candidate, systemCode: error?.code || 'unknown' },
      `create ${authoredPath} relative to the diagram JSON or correct the path`) };
  }
  if (containedBy(root, real).status !== 'match') {
    return { diagnostic: bodyDiagnostic('reader-docs/body-path-escape', `${pointer} ${JSON.stringify(authoredPath)} resolves outside the diagram directory.`,
      pointer, { path: authoredPath, resolved: real, root }, 'keep body files inside the directory tree of the diagram JSON (no links that leave it)') };
  }
  let stat;
  try {
    stat = fs.statSync(real);
  } catch (error) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-file-missing', `${pointer} ${JSON.stringify(authoredPath)} could not be inspected.`,
      pointer, { path: authoredPath, systemCode: error?.code || 'unknown' }, 'make the Markdown file readable') };
  }
  if (!stat.isFile()) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-not-file', `${pointer} ${JSON.stringify(authoredPath)} is not a regular file.`,
      pointer, { path: authoredPath }, 'point body at a Markdown file, not a directory') };
  }
  if (stat.size > MAX_BODY_BYTES) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-too-large', `${pointer} ${JSON.stringify(authoredPath)} is ${stat.size} bytes; the limit is ${MAX_BODY_BYTES}.`,
      pointer, { path: authoredPath, bytes: stat.size, limit: MAX_BODY_BYTES }, 'split the document into several body entries or files') };
  }
  const bytes = fs.readFileSync(real);
  const markdown = bytes.toString('utf8');
  if (!Buffer.from(markdown, 'utf8').equals(bytes)) {
    return { diagnostic: bodyDiagnostic('reader-docs/body-encoding', `${pointer} ${JSON.stringify(authoredPath)} is not valid UTF-8.`,
      pointer, { path: authoredPath }, 'save the Markdown file as UTF-8') };
  }
  return { markdown, bytes: bytes.byteLength };
}

function plainExplanation(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Resolves and renders every reader document in one diagram.
 *
 * Returns null when the diagram authors no reader documents (so the caller
 * leaves the page byte-identical), otherwise:
 *   { schemaVersion: 1, nodes: { id: { bodies } }, relationships: { id: { from, to, label, explanation?, bodies? } } }
 * where each body is `{ title?, path, html }`.
 *
 * Every failure is collected and thrown together as diagnostics with stable
 * `reader-docs/*` codes.
 */
export function loadReaderDocuments(diagramType, diagram, { baseDir, resolveLink = null }) {
  const collections = READER_COLLECTIONS[diagramType];
  if (!collections) return null;
  const nodes = Array.isArray(diagram?.[collections.nodes]) ? diagram[collections.nodes] : [];
  const relationships = Array.isArray(diagram?.[collections.relationships]) ? diagram[collections.relationships] : [];
  const nodeIds = new Set(nodes.map((node) => node?.id).filter(Boolean));
  const relationshipIds = new Set(relationships.map((relationship) => relationship?.id).filter(Boolean));
  const diagnostics = [];
  const cache = new Map();
  let totalBytes = 0;

  function render(entries) {
    const bodies = [];
    for (const entry of entries) {
      let loaded = cache.get(entry.path);
      if (!loaded) {
        loaded = readBodyFile(baseDir, entry.path, entry.pointer);
        if (!loaded.diagnostic) {
          totalBytes += loaded.bytes;
          const rendered = renderMarkdown(loaded.markdown, { resolveLink });
          loaded = { ...loaded, ...rendered };
          for (const link of rendered.links) {
            if (link.kind === 'diagram-node' || link.kind === 'entity') {
              // Fork (atlas phase 2): only an atlas build can resolve these.
              if (link.atlas && !link.resolved) {
                const what = link.kind === 'entity' ? `entity ${JSON.stringify(link.entity)}` : `node ${JSON.stringify(link.id)} in diagram ${JSON.stringify(link.diagram)}`;
                diagnostics.push(bodyDiagnostic('reader-docs/unknown-link-target',
                  `${entry.pointer} ${JSON.stringify(entry.path)} links to ${link.raw}, but the atlas has no ${what}.`,
                  entry.pointer, { path: entry.path, link: link.raw, kind: link.kind, ...(link.diagram ? { diagram: link.diagram, id: link.id } : { entity: link.entity }) },
                  link.kind === 'entity' ? 'set that entity on a component of an atlas diagram, or fix the link' : 'use an atlas diagram id (its output file name without .html) and an existing component id'));
              }
              continue;
            }
            const known = link.kind === 'node' ? nodeIds.has(link.id) : link.kind === 'relation' ? relationshipIds.has(link.id) : true;
            if (!known) {
              diagnostics.push(bodyDiagnostic('reader-docs/unknown-link-target',
                `${entry.pointer} ${JSON.stringify(entry.path)} links to ${link.raw}, but this diagram has no ${link.kind === 'node' ? 'node' : 'relationship'} with id ${JSON.stringify(link.id)}.`,
                entry.pointer, { path: entry.path, link: link.raw, kind: link.kind, id: link.id },
                `use an existing ${link.kind === 'node' ? 'component' : 'connection'} id in the link, or remove the link`));
            }
          }
          cache.set(entry.path, loaded);
        }
      }
      if (loaded.diagnostic) {
        diagnostics.push(loaded.diagnostic);
        continue;
      }
      bodies.push({ ...(entry.title ? { title: entry.title } : {}), path: entry.path, html: loaded.html });
    }
    return bodies;
  }

  const result = { schemaVersion: 1, nodes: {}, relationships: {} };
  nodes.forEach((node, index) => {
    const entries = bodyEntries(node?.body, `/${collections.nodes}/${index}/body`);
    if (!entries.length) return;
    const bodies = render(entries);
    if (bodies.length) result.nodes[node.id] = { bodies };
  });
  relationships.forEach((relationship, index) => {
    if (!hasRelationshipDocs(relationship) || !relationship.id) return;
    const entries = bodyEntries(relationship.body, `/${collections.relationships}/${index}/body`);
    const bodies = render(entries);
    const explanation = plainExplanation(relationship.explanation);
    result.relationships[relationship.id] = {
      from: relationship.from,
      to: relationship.to,
      ...(relationship.label ? { label: relationship.label } : {}),
      ...(explanation ? { explanation } : {}),
      ...(bodies.length ? { bodies } : {}),
    };
  });
  if (totalBytes > MAX_TOTAL_BODY_BYTES) {
    diagnostics.push(bodyDiagnostic('reader-docs/body-too-large', `Reader documents total ${totalBytes} bytes; the limit is ${MAX_TOTAL_BODY_BYTES}.`,
      `/${collections.nodes}`, { bytes: totalBytes, limit: MAX_TOTAL_BODY_BYTES }, 'move detail into fewer, shorter documents or split the diagram'));
  }
  if (diagnostics.length) throwDiagnosticError(diagnostics[0].message, diagnostics);
  if (!Object.keys(result.nodes).length && !Object.keys(result.relationships).length) return null;
  return result;
}

/** Directory that authored body paths resolve against for one render. */
export function readerBaseDirectory(inputPath, env = process.env) {
  // CLI commands render a staged snapshot of the JSON; they pass the original
  // input directory so relative body paths keep their authored meaning.
  const override = env.ARCHIFY_DOCUMENT_BASE;
  return override ? path.resolve(override) : path.dirname(path.resolve(inputPath));
}
