// Fork (atlas phase 2): integrity report for an atlas — the part that keeps a
// web of diagrams and Markdown maintainable. Errors fail validate/build;
// warnings fail only with --strict; `info` entries are statistics.

import fs from 'node:fs';
import path from 'node:path';
import { bodyEntries } from '../renderers/shared/atlas/document-bodies.mjs';
import { atlasDiagnostic } from './manifest.mjs';

const MAX_SCANNED_ENTRIES = 50000;
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git']);

function toPosix(relative) {
  return relative.split(path.sep).join('/');
}

function realOrNull(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

/** Markdown files under `root`, skipping hidden directories, node_modules and `skip` directories. */
function markdownFiles(root, skip) {
  const files = [];
  const stack = [root];
  let scanned = 0;
  let truncated = false;
  while (stack.length) {
    const directory = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      scanned += 1;
      if (scanned > MAX_SCANNED_ENTRIES) {
        truncated = true;
        break;
      }
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) continue;
        if (skip.some((dir) => dir === full)) continue;
        stack.push(full);
      } else if (entry.isFile() && /\.(?:md|markdown)$/i.test(entry.name)) {
        files.push(full);
      }
    }
    if (truncated) break;
  }
  return { files: files.sort(), truncated };
}

function referencedDocuments(atlas) {
  const referenced = new Set();
  for (const entry of atlas.diagrams) {
    for (const collection of ['components', 'connections']) {
      const items = Array.isArray(entry.diagram[collection]) ? entry.diagram[collection] : [];
      items.forEach((item, index) => {
        for (const body of bodyEntries(item?.body, `/${collection}/${index}/body`)) {
          if (typeof body.path !== 'string') continue;
          const real = realOrNull(path.resolve(entry.dir, ...body.path.split('/')));
          if (real) referenced.add(real);
        }
      });
    }
  }
  return referenced;
}

function ignored(relative, patterns) {
  return patterns.some((pattern) => (pattern.endsWith('/') ? relative.startsWith(pattern) : relative === pattern));
}

/**
 * Computes warnings and statistics. `outDir` (absolute, may not exist yet) is
 * excluded from the orphan scan so generated files never count.
 */
export function atlasIntegrity(atlas, { outDir = null } = {}) {
  const warnings = [];
  const info = [];

  // Orphan documents.
  const skip = [];
  if (outDir) {
    const real = realOrNull(outDir) || path.resolve(outDir);
    skip.push(real);
  }
  const { files, truncated } = markdownFiles(atlas.manifestDir, skip);
  const referenced = referencedDocuments(atlas);
  const patterns = atlas.manifest.orphan_ignore || [];
  const orphans = [];
  for (const file of files) {
    const real = realOrNull(file);
    if (!real || referenced.has(real)) continue;
    const relative = toPosix(path.relative(atlas.manifestDir, file));
    if (ignored(relative, patterns)) continue;
    orphans.push(relative);
    warnings.push(atlasDiagnostic('atlas/orphan-document', `${relative} is not the body of any node or connection in the atlas.`, {
      severity: 'warning', subject: { path: relative },
      fix: 'reference it from a component/connection `body`, delete it, or list it in orphan_ignore',
    }));
  }
  if (truncated) {
    warnings.push(atlasDiagnostic('atlas/orphan-scan-truncated', `Stopped the orphan-document scan after ${MAX_SCANNED_ENTRIES} entries.`, {
      severity: 'warning', subject: { path: '.' }, fix: 'move the manifest closer to the diagrams it describes',
    }));
  }

  // Isolated entities: drawn once and related to nothing.
  const related = new Set();
  for (const relation of atlas.relations) {
    related.add(relation.from);
    related.add(relation.to);
  }
  const isolated = [];
  for (const [entity, occurrences] of atlas.entities) {
    if (occurrences.length > 1 || related.has(entity)) continue;
    isolated.push(entity);
    warnings.push(atlasDiagnostic('atlas/isolated-entity', `Entity ${JSON.stringify(entity)} appears only in ${occurrences[0].diagram} (node ${occurrences[0].node}) and has no relation.`, {
      severity: 'warning', subject: { diagram: occurrences[0].diagram, node: occurrences[0].node }, evidence: { entity },
      fix: 'draw it in another facet, add a relation, or drop the entity field',
    }));
  }

  // Drill-down links that leave the atlas.
  const pages = new Set(atlas.diagrams.map((entry) => entry.page.toLowerCase()));
  for (const entry of atlas.diagrams) {
    (Array.isArray(entry.diagram.components) ? entry.diagram.components : []).forEach((component, index) => {
      const targets = [
        ...(Array.isArray(component?.drilldowns) ? component.drilldowns.map((target) => target?.href) : []),
        ...(typeof component?.href === 'string' ? [component.href] : []),
      ];
      for (const href of targets) {
        if (typeof href !== 'string') continue;
        const page = href.replace(/[?#].*$/, '').toLowerCase();
        if (pages.has(page)) continue;
        warnings.push(atlasDiagnostic('atlas/drilldown-outside-atlas', `Diagram ${entry.id}: component ${JSON.stringify(component.id)} drills down to ${href}, which is not an atlas page.`, {
          severity: 'warning', subject: { diagram: entry.id, path: `/components/${index}` }, evidence: { href },
          fix: 'add the target diagram to a facet (its meta.output must match the href), or fix the href',
        }));
      }
    });
  }

  // Statistics: nodes with neither body nor explanation.
  const undocumented = {};
  let undocumentedTotal = 0;
  let nodeTotal = 0;
  for (const entry of atlas.diagrams) {
    const components = Array.isArray(entry.diagram.components) ? entry.diagram.components : [];
    const bare = components
      .filter((component) => component?.body === undefined && !(typeof component?.explanation === 'string' && component.explanation.trim()))
      .map((component) => component.id);
    nodeTotal += components.length;
    undocumentedTotal += bare.length;
    undocumented[entry.id] = { nodes: components.length, undocumented: bare.length, ids: bare };
    if (bare.length) {
      info.push(atlasDiagnostic('atlas/undocumented-nodes', `Diagram ${entry.id}: ${bare.length} of ${components.length} nodes have neither body nor explanation (${bare.join(', ')}).`, {
        severity: 'info', subject: { diagram: entry.id }, evidence: { ids: bare },
      }));
    }
  }

  return {
    warnings,
    info,
    stats: {
      facets: atlas.facets.length,
      diagrams: atlas.diagrams.length,
      entities: atlas.entities.size,
      relations: atlas.relations.length,
      documents: { scanned: files.length, referenced: files.filter((file) => referenced.has(realOrNull(file))).length, orphans },
      isolatedEntities: isolated,
      undocumented: { total: undocumentedTotal, nodes: nodeTotal, byDiagram: undocumented },
    },
  };
}

/** Human-readable summary of a report. */
export function formatAtlasReport(report) {
  const lines = [];
  const { stats } = report;
  lines.push(`${report.command}: ${report.ok ? 'ok' : 'FAILED'} — ${report.title}`);
  lines.push(`  ${stats.facets} facet(s), ${stats.diagrams} diagram(s), ${stats.entities} entit${stats.entities === 1 ? 'y' : 'ies'}, ${stats.relations} relation(s)`);
  lines.push(`  ${report.errors.length} error(s), ${report.warnings.length} warning(s)${report.strict ? ' (strict: warnings fail)' : ''}`);
  for (const entry of report.errors) {
    lines.push(`  error   [${entry.code}] ${entry.subject?.diagram ? `${entry.subject.diagram}: ` : ''}${entry.message}`);
    for (const fix of entry.supportedFixes || []) lines.push(`          fix: ${fix}`);
  }
  for (const entry of report.warnings) lines.push(`  warning [${entry.code}] ${entry.message}`);
  if (stats.undocumented) {
    lines.push(`  undocumented nodes (no body, no explanation): ${stats.undocumented.total}/${stats.undocumented.nodes}`);
    for (const [id, entry] of Object.entries(stats.undocumented.byDiagram)) {
      if (entry.undocumented) lines.push(`    ${id}: ${entry.undocumented}/${entry.nodes} (${entry.ids.join(', ')})`);
    }
  }
  if (report.pages?.length) {
    lines.push('  pages:');
    for (const page of report.pages) lines.push(`    ${page.path}${page.finalize ? ` (finalize ${page.finalize})` : ''}`);
  }
  if (report.reportPath) lines.push(`  report: ${report.reportPath}`);
  return lines.join('\n');
}
