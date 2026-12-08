// Fork (atlas phase 2): `archify atlas validate|build`.
//
// Every diagram goes through the existing pipeline, never around it:
//   validate → the architecture renderer itself (schema, cross-collection
//              contracts, repository evidence, reader documents, layout) into
//              a temporary directory, with the atlas context so cross-diagram
//              Markdown links are resolved and checked;
//   build    → `archify finalize architecture` per diagram (validate, deliver,
//              check, browser-check) with the same context, so the published
//              page *is* the checked page and its receipts stay valid.
// `--no-finalize` swaps finalize for the renderer alone (quick iteration).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishOutputAtomically } from '../renderers/shared/cli.mjs';
import { AtlasError, atlasContext, atlasDiagnostic, loadAtlas } from './manifest.mjs';
import { atlasIntegrity } from './report.mjs';
import { checkReferences } from './repositories.mjs';
import { compareWithLock, lockDiagnostics, planPin, readLock, writePin } from './lock.mjs';
import { affectedReferences } from './affected.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(skillRoot, 'bin', 'archify.mjs');
const rendererPath = path.join(skillRoot, 'renderers', 'architecture', 'render-architecture.mjs');
export const REPORT_FILE = 'atlas-report.json';
export const RECEIPTS_DIR = 'receipts';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function childEnv(atlasFile, entry, { quality, repoRoot }) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (['ARCHIFY_LAYOUT_REPORT_PATH', 'ARCHIFY_DOCUMENT_BASE', 'ARCHIFY_ATLAS_CONTEXT', 'ARCHIFY_ATLAS_DIAGRAM'].includes(name.toUpperCase())) delete env[name];
  }
  return {
    ...env,
    ARCHIFY_ATLAS_CONTEXT: atlasFile,
    ARCHIFY_ATLAS_DIAGRAM: entry.id,
    ARCHIFY_DOCUMENT_BASE: entry.dir,
    NODE_NO_WARNINGS: '1',
    ...(quality ? { ARCHIFY_QUALITY_PROFILE: quality } : {}),
    ...(repoRoot ? { ARCHIFY_REPO_ROOT: path.resolve(repoRoot) } : {}),
  };
}

function tagged(diagnostics, entry) {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    severity: diagnostic.severity || 'error',
    subject: { ...(diagnostic.subject || {}), diagram: entry.id, input: entry.file },
  }));
}

function parseRendererFailure(result) {
  try {
    const payload = JSON.parse((result.stderr || '').trim().split('\n').pop());
    if (payload?.ok === false && Array.isArray(payload.diagnostics) && payload.diagnostics.length) return payload.diagnostics;
  } catch {}
  const message = result.error ? `Renderer could not start: ${result.error.message}` : `Renderer failed: ${(result.stderr || '').trim().slice(0, 400) || `exit ${result.status}`}`;
  return [atlasDiagnostic('atlas/render-failed', message)];
}

function renderOnly(entry, outputPath, atlasFile, options) {
  const result = spawnSync(process.execPath, [rendererPath, entry.file, outputPath], {
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...childEnv(atlasFile, entry, options), ARCHIFY_DIAGNOSTIC_FORMAT: 'json' },
  });
  if (result.status === 0 && !result.error) return { ok: true };
  return { ok: false, diagnostics: tagged(parseRendererFailure(result), entry) };
}

function finalizeDiagram(entry, outputPath, receiptsDir, atlasFile, options) {
  const args = [cliPath, 'finalize', 'architecture', entry.file, outputPath, '--json', '--no-update-notice', '--out-dir', receiptsDir];
  if (options.quality) args.push('--quality', options.quality);
  if (options.repoRoot) args.push('--repo-root', path.resolve(options.repoRoot));
  const result = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: 64 * 1024 * 1024,
    env: childEnv(atlasFile, entry, options),
  });
  let summary = null;
  try { summary = JSON.parse((result.stdout || '').trim().split('\n').pop()); } catch {}
  if (result.status === 0 && summary?.ok) return { ok: true, summary };
  const diagnostics = Array.isArray(summary?.diagnostics) && summary.diagnostics.length
    ? summary.diagnostics.filter((diagnostic) => diagnostic.severity !== 'warning')
    : [atlasDiagnostic('atlas/finalize-failed', `finalize failed (exit ${result.status}): ${(result.stderr || '').trim().slice(0, 400)}`)];
  return { ok: false, summary, diagnostics: tagged(diagnostics.length ? diagnostics : [atlasDiagnostic('atlas/finalize-failed', `finalize reported ${summary?.status || 'failure'}`)], entry) };
}

function redirectPage(atlas, target) {
  const title = escapeHtml(atlas.manifest.meta.title);
  const lang = escapeHtml(atlas.manifest.meta.locale || 'en');
  const links = atlas.facets.filter((facet) => facet.entry)
    .map((facet) => `<li><a href="${escapeHtml(`${facet.entry}.html`)}">${escapeHtml(facet.label)}</a></li>`).join('');
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta http-equiv="refresh" content="0; url=${escapeHtml(target)}">
<script>location.replace(${JSON.stringify(target)} + location.search + location.hash);</script>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:3rem auto;max-width:36rem;padding:0 1rem}</style>
</head>
<body>
<h1>${title}</h1>
<ul>${links}</ul>
</body>
</html>
`;
}

function baseReport(command, atlas, { strict }) {
  return {
    schemaVersion: 1,
    command: `atlas ${command}`,
    manifest: atlas?.manifestPath ?? null,
    title: atlas?.manifest?.meta?.title ?? null,
    strict: Boolean(strict),
    ok: false,
    errors: [],
    warnings: [],
    info: [],
    stats: {},
  };
}

function finish(report) {
  report.ok = report.errors.length === 0 && (!report.strict || report.warnings.length === 0);
  return report;
}

function withContextFile(atlas, run, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-'));
  try {
    const file = path.join(directory, 'atlas-context.json');
    fs.writeFileSync(file, JSON.stringify({ ...atlasContext(atlas), ...extra }));
    return run(file, directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function load(command, manifest, options) {
  try {
    return { atlas: loadAtlas(manifest) };
  } catch (error) {
    if (!(error instanceof AtlasError)) throw error;
    const report = baseReport(command, null, options);
    report.manifest = path.resolve(manifest);
    report.title = null;
    report.errors = error.diagnostics;
    return { report: finish(report) };
  }
}

// Fork (atlas phase 3): atlas-managed source checks (manifest `repositories`).
// Returns the context extension for the renderers ({} for legacy manifests,
// whose diagrams keep the single-diagram meta.repository + revision path).
function applySourceChecks(atlas, report, options) {
  const check = checkReferences(atlas, { overrides: options.repos });
  report.errors.push(...check.errors);
  if (!check.resolved.declared) return { check, context: {} };
  report.warnings.push(...check.warnings);
  const lock = readLock(atlas.manifestPath);
  const comparison = compareWithLock(check, lock);
  const diagnostics = lockDiagnostics(atlas, lock, comparison);
  report.warnings.push(...diagnostics.warnings);
  report.info.push(...diagnostics.info);
  report.stats.sources = {
    ...check.stats,
    lock: { path: lock.file, present: lock.present, ...(lock.error ? { error: lock.error } : {}), ...comparison.counts },
  };
  report.stale = comparison.stale;
  return { check, context: { sourceEvidence: check.evidence } };
}

function resolveOutDir(atlas, outDir) {
  if (outDir) return path.resolve(outDir);
  if (atlas.manifest.meta.out_dir) return path.resolve(path.dirname(atlas.manifestPath), ...atlas.manifest.meta.out_dir.split('/'));
  return null;
}

/** Validates the manifest, every diagram and every cross-diagram link without writing outputs. */
export function validateAtlas(manifest, options = {}) {
  const loaded = load('validate', manifest, options);
  if (loaded.report) return loaded.report;
  const { atlas } = loaded;
  const report = baseReport('validate', atlas, options);
  report.errors.push(...atlas.diagnostics);
  const integrity = atlasIntegrity(atlas, { outDir: resolveOutDir(atlas, options.outDir) });
  report.warnings.push(...integrity.warnings);
  report.info.push(...integrity.info);
  report.stats = integrity.stats;
  const sources = applySourceChecks(atlas, report, options);
  withContextFile(atlas, (file, directory) => {
    for (const entry of atlas.diagrams) {
      const rendered = renderOnly(entry, path.join(directory, entry.page), file, options);
      if (!rendered.ok) report.errors.push(...rendered.diagnostics);
    }
  }, sources.context);
  return finish(report);
}

/** Builds every page into outDir, plus index.html and atlas-report.json. */
export function buildAtlas(manifest, options = {}) {
  // Fork (atlas diff): `archify atlas diff` builds through here with a plan
  // (options.diff) that swaps annotated inputs in, extends the context and
  // writes its own pages. Without it nothing below changes.
  const command = options.command || 'build';
  const loaded = load(command, manifest, options);
  if (loaded.report) return loaded.report;
  const { atlas } = loaded;
  const report = baseReport(command, atlas, options);
  const outDir = resolveOutDir(atlas, options.outDir);
  if (!outDir) {
    report.errors.push(atlasDiagnostic('atlas/out-dir-missing', 'atlas build needs --out-dir <dir> or meta.out_dir in the manifest.', {
      subject: { manifest: atlas.manifestPath }, fix: 'pass --out-dir <dir>',
    }));
    return finish(report);
  }
  report.outDir = outDir;
  report.errors.push(...atlas.diagnostics);
  const integrity = atlasIntegrity(atlas, { outDir });
  report.warnings.push(...integrity.warnings);
  report.info.push(...integrity.info);
  report.stats = integrity.stats;
  const sources = applySourceChecks(atlas, report, options);
  if (report.errors.length) return finish(report);
  if (atlas.diagrams.some((entry) => path.resolve(entry.dir) === outDir || entry.file.startsWith(outDir + path.sep))) {
    report.errors.push(atlasDiagnostic('atlas/out-dir-overlaps-input', `--out-dir ${outDir} contains atlas diagram inputs.`, {
      subject: { outDir }, fix: 'build into a separate directory',
    }));
    return finish(report);
  }

  const plan = options.diff ? options.diff(atlas, { report, outDir }) : null;
  if (report.errors.length) return finish(report);

  fs.mkdirSync(outDir, { recursive: true });
  const receiptsDir = path.join(outDir, RECEIPTS_DIR);
  report.pages = [];
  withContextFile(atlas, (file) => {
    for (const entry of atlas.diagrams) {
      const outputPath = path.join(outDir, entry.page);
      const attempts = plan ? plan.inputs(entry) : [{ file: entry.file }];
      let result = null;
      let used = null;
      for (const [index, attempt] of attempts.entries()) {
        const input = attempt.file === entry.file ? entry : { ...entry, file: attempt.file };
        result = options.finalize === false
          ? renderOnly(input, outputPath, file, options)
          : finalizeDiagram(input, outputPath, receiptsDir, file, options);
        used = attempt;
        if (result.ok || index === attempts.length - 1) break;
        report.warnings.push(atlasDiagnostic('atlas/diff-annotation-fallback', `${entry.id}: the ${attempt.mode} rendering failed (${result.diagnostics[0]?.code || 'error'}: ${String(result.diagnostics[0]?.message || '').slice(0, 300)}); retrying as ${attempts[index + 1].mode}.`, {
          severity: 'warning', subject: { diagram: entry.id, input: entry.file }, evidence: { mode: attempt.mode, next: attempts[index + 1].mode, diagnostics: result.diagnostics.slice(0, 3) },
        }));
      }
      if (!result.ok) {
        report.errors.push(...result.diagnostics.map((diagnostic) => ({ ...diagnostic, subject: { ...(diagnostic.subject || {}), input: entry.file } })));
        continue;
      }
      report.pages.push({
        diagram: entry.id,
        facet: entry.facet,
        input: entry.file,
        path: outputPath,
        ...(plan ? { annotation: used.mode } : {}),
        ...(result.summary ? { finalize: result.summary.status, gates: result.summary.gates, receipt: result.summary.evidence?.receipt } : {}),
      });
    }
  }, { ...sources.context, ...(plan?.context || {}) });
  const first = atlas.diagrams[0];
  if (first && first.page.toLowerCase() !== 'index.html') {
    const indexPath = path.join(outDir, 'index.html');
    publishOutputAtomically(indexPath, redirectPage(atlas, plan?.indexTarget || first.page));
    report.index = indexPath;
  } else if (first) {
    report.index = path.join(outDir, first.page);
  }
  finish(report);
  if (plan?.finish) {
    plan.finish(report);
    finish(report);
  }
  report.reportPath = path.join(outDir, REPORT_FILE);
  publishOutputAtomically(report.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

function sourceCommandReport(command, atlas, options) {
  const report = baseReport(command, atlas, options);
  report.errors.push(...atlas.diagnostics.filter((diagnostic) => diagnostic.code === 'atlas/diagram-missing' || diagnostic.code === 'atlas/diagram-invalid'));
  const check = checkReferences(atlas, { overrides: options.repos });
  report.errors.push(...check.errors);
  if (!check.resolved.declared && !check.errors.length) {
    report.errors.push(atlasDiagnostic('atlas/repositories-required', `atlas ${command} needs the manifest to declare \`repositories\` (atlas-managed sources).`, {
      subject: { manifest: atlas.manifestPath }, fix: 'declare repositories (and default_repo) in the manifest; see docs/fork/atlas-design.md phase 3',
    }));
  }
  report.warnings.push(...check.warnings);
  return { report, check };
}

/**
 * Records what every reference currently points at in the lock file.
 * fixDrift: rewrite line numbers of references whose code only moved.
 * only: restrict to diagrams (\`<diagram>\`) or owners (\`<diagram>/<id>\`).
 */
export function pinAtlas(manifest, options = {}) {
  const loaded = load('pin', manifest, options);
  if (loaded.report) return loaded.report;
  const { atlas } = loaded;
  const { report, check } = sourceCommandReport('pin', atlas, options);
  report.stats = check.stats || {};
  if (report.errors.some((diagnostic) => !diagnostic.code.startsWith('atlas/source-'))) return finish(report);
  const lock = readLock(atlas.manifestPath);
  if (lock.error) {
    report.warnings.push(atlasDiagnostic('atlas/lock-invalid', `${path.basename(lock.file)} could not be used (${lock.error}); it is rewritten from scratch.`, {
      severity: 'warning', subject: { lock: lock.file },
    }));
  }
  const plan = planPin(check, lock, { fixDrift: Boolean(options.fixDrift), only: options.only || [] });
  report.lock = lock.file;
  report.fixDrift = Boolean(options.fixDrift);
  report.only = options.only || [];
  report.counts = plan.counts;
  report.actions = plan.actions;
  report.written = options.dryRun ? [] : writePin(plan, lock);
  report.dryRun = Boolean(options.dryRun);
  // Pinning is not blocked by broken references elsewhere, but they still fail the command.
  return finish(report);
}

/** Nodes / connections citing the given files (or files changed since a revision). */
export function affectedAtlas(manifest, options = {}) {
  const loaded = load('affected', manifest, options);
  if (loaded.report) return loaded.report;
  const { atlas } = loaded;
  const { report, check } = sourceCommandReport('affected', atlas, options);
  report.stats = check.stats || {};
  // Broken references do not hide matches: only usage errors stop the query.
  report.errors = report.errors.filter((diagnostic) => !diagnostic.code.startsWith('atlas/source-'));
  if (report.errors.length) return finish(report);
  const result = affectedReferences(atlas, check, { files: options.files || [], since: options.since || [], cwd: options.cwd });
  report.warnings.push(...result.diagnostics);
  Object.assign(report, { files: result.files, unresolved: result.unresolved, skipped: result.skipped, matches: result.matches });
  report.ok = true;
  return report;
}
