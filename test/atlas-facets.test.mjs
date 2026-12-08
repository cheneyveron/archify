// Fork (atlas phase 2): atlas manifests, cross-diagram identity, the facet
// viewer payload and the integrity report — plus the promise that diagrams
// rendered outside an atlas are unaffected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyLink, renderMarkdown } from '../archify/renderers/shared/atlas/markdown.mjs';
import { facetRoutes } from '../archify/renderers/shared/atlas/atlas-context.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const renderer = path.join(skillRoot, 'renderers', 'architecture', 'render-architecture.mjs');
const exampleManifest = path.join(skillRoot, 'examples', 'atlas', 'support-chat.atlas.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-facets-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const cleanEnv = () => {
  const env = { ...process.env };
  for (const name of ['ARCHIFY_ATLAS_CONTEXT', 'ARCHIFY_ATLAS_DIAGRAM', 'ARCHIFY_DOCUMENT_BASE']) delete env[name];
  return env;
};

function atlas(args) {
  const result = spawnSync(process.execPath, [cli, 'atlas', ...args, '--json'], { encoding: 'utf8', env: cleanEnv() });
  let report = null;
  try { report = JSON.parse(result.stdout); } catch {}
  return { status: result.status, report, stderr: result.stderr };
}
const codes = (entries) => entries.map((entry) => entry.code);
const scriptJson = (html, id) => {
  const match = html.match(new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`));
  return match ? JSON.parse(match[1]) : null;
};
const svgOf = (html) => html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';

function diagram(output, components, connections = []) {
  return { schema_version: 1, diagram_type: 'architecture', meta: { title: output, output: `${output}.html` }, layout: { mode: 'auto' }, components, connections };
}

// A scratch atlas: two facets, a design and an implementation diagram.
function project(name, mutate = () => {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, 'design', 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'impl', 'docs'), { recursive: true });
  const files = {
    'design/docs/cap.md': '# Capability\n\nRealized by [the API](#entity:svc-api) and [its store](#node:impl-overview/db).\n',
    'impl/docs/api.md': '# API\n\nSee [capability](#entity:cap-orders).\n',
  };
  const state = {
    manifest: {
      schema_version: 1,
      kind: 'atlas',
      meta: { title: 'Scratch atlas' },
      facets: [
        { id: 'design', label: 'Design', entry: 'design/overview.architecture.json' },
        { id: 'impl', label: 'Implementation', entry: 'impl/overview.architecture.json' },
      ],
      relation_kinds: [{ id: 'realizes', label: 'realizes', inverse_label: 'realized by' }],
      relations: [{ from: 'svc-api', to: 'cap-orders', kind: 'realizes' }],
    },
    design: diagram('design-overview', [
      { id: 'orders', entity: 'cap-orders', type: 'backend', label: 'Orders', body: 'docs/cap.md' },
      { id: 'goal', type: 'external', label: 'Goal', explanation: 'Constraint.' },
    ], [{ id: 'goal-orders', from: 'goal', to: 'orders', label: 'limits' }]),
    impl: diagram('impl-overview', [
      { id: 'api', entity: 'svc-api', type: 'backend', label: 'API', body: 'docs/api.md' },
      { id: 'db', entity: 'svc-db', type: 'database', label: 'DB' },
    ], [{ id: 'api-db', from: 'api', to: 'db', label: 'SQL' }]),
    files,
  };
  mutate(state);
  for (const [file, content] of Object.entries(state.files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  if (state.design) fs.writeFileSync(path.join(dir, 'design/overview.architecture.json'), JSON.stringify(state.design, null, 2));
  if (state.impl) fs.writeFileSync(path.join(dir, 'impl/overview.architecture.json'), JSON.stringify(state.impl, null, 2));
  const manifest = path.join(dir, 'scratch.atlas.json');
  fs.writeFileSync(manifest, JSON.stringify(state.manifest, null, 2));
  return { dir, manifest };
}

test('cross-diagram link syntax is classified and stays inert without an atlas', () => {
  assert.deepEqual(classifyLink('#node:impl-overview/db'), { kind: 'diagram-node', diagram: 'impl-overview', id: 'db' });
  assert.deepEqual(classifyLink('#entity:svc.api-v2'), { kind: 'entity', entity: 'svc.api-v2' });
  assert.equal(classifyLink('#node:bad/../x'), null);
  assert.equal(classifyLink('#entity:9bad'), null);
  const standalone = renderMarkdown('[a](#entity:svc-api) [b](#node:x/y)');
  assert.match(standalone.html, /<span class="atlas-md-inert-link">a<\/span>/);
  assert.equal(standalone.links.every((link) => link.atlas === false), true);
  const resolved = renderMarkdown('[a](#entity:svc-api) [b](#node:x/y)', {
    resolveLink: (target) => (target.kind === 'entity' ? { href: 'impl.html', id: 'api' } : { local: true, id: 'y' }),
  });
  assert.match(resolved.html, /<a href="impl\.html#focus=api" data-atlas-goto="impl\.html" data-atlas-goto-node="api">a<\/a>/);
  assert.match(resolved.html, /<a href="#" data-atlas-node="y">b<\/a>/);
});

test('facet routes follow relations transitively and pick the nearest entity deterministically', () => {
  const context = {
    facets: [
      { id: 'design', entry: 'd', diagrams: ['d'] },
      { id: 'impl', entry: 'i', diagrams: ['i', 'i2'] },
      { id: 'deploy', entry: 'p', diagrams: ['p'] },
      { id: 'far', entry: 'f', diagrams: ['f'] },
    ],
    diagrams: { d: { facet: 'design' }, i: { facet: 'impl' }, i2: { facet: 'impl' }, p: { facet: 'deploy' }, f: { facet: 'far' } },
    entities: {
      'cap-history': [{ diagram: 'd', node: 'history' }],
      store: [{ diagram: 'i', node: 'store' }, { diagram: 'i2', node: 'store' }],
      chat: [{ diagram: 'i', node: 'chat' }],
      'pg-host': [{ diagram: 'p', node: 'pg' }],
      'chat-pod': [{ diagram: 'p', node: 'chat-pod' }],
      lonely: [{ diagram: 'f', node: 'x' }],
    },
    relations: [
      { from: 'store', to: 'cap-history', kind: 'realizes' },
      { from: 'chat', to: 'cap-history', kind: 'realizes' },
      { from: 'store', to: 'pg-host', kind: 'runs_on' },
      { from: 'chat', to: 'chat-pod', kind: 'runs_on' },
      { from: 'chat-pod', to: 'mesh', kind: 'joins' },
      { from: 'mesh', to: 'lonely', kind: 'joins' },
    ],
  };
  context.entities.mesh = [];
  const routes = facetRoutes(context);
  // Same entity: distance 0, empty path.
  assert.deepEqual(routes['cap-history'].design, { distance: 0, candidates: [{ entity: 'cap-history', places: [{ diagram: 'd', node: 'history' }], path: [] }] });
  // Direct relation: distance 1, both realizers in manifest order, every place in facet order.
  assert.equal(routes['cap-history'].impl.distance, 1);
  assert.deepEqual(routes['cap-history'].impl.candidates.map((c) => c.entity), ['store', 'chat']);
  assert.deepEqual(routes['cap-history'].impl.candidates[0].places.map((p) => p.diagram), ['i', 'i2']);
  // Two hops design → deploy, nearest batch in deterministic order with paths.
  const deploy = routes['cap-history'].deploy;
  assert.equal(deploy.distance, 2);
  assert.deepEqual(deploy.candidates.map((c) => c.entity), ['pg-host', 'chat-pod']);
  assert.deepEqual(deploy.candidates[0].path, [
    { entity: 'store', kind: 'realizes', direction: 'in' },
    { entity: 'pg-host', kind: 'runs_on', direction: 'out' },
  ]);
  // Hop limit (3): `far` is four hops away (cap-history → chat → chat-pod → mesh → lonely).
  assert.equal(routes['cap-history'].far, undefined);
  assert.equal(facetRoutes(context, 4)['cap-history'].far.distance, 4);
  // Reverse direction works too: deploy → design in two hops.
  assert.equal(routes['pg-host'].design.distance, 2);
  assert.deepEqual(routes['pg-host'].design.candidates[0].path.map((s) => s.direction), ['in', 'out']);
});

test('a schema-invalid manifest fails with atlas/manifest-invalid', () => {
  const { manifest } = project('schema', (state) => {
    state.manifest.kind = 'pack';
    delete state.manifest.facets[0].entry;
  });
  const result = atlas(['validate', manifest]);
  assert.equal(result.status, 1);
  assert.equal(result.report.ok, false);
  assert.ok(result.report.errors.length >= 1);
  assert.deepEqual([...new Set(codes(result.report.errors))], ['atlas/manifest-invalid']);
});

test('broken references are all reported at once', () => {
  const { manifest } = project('broken', (state) => {
    state.manifest.facets.push({ id: 'deploy', label: 'Deploy', entry: 'deploy/missing.architecture.json' });
    state.manifest.relations.push({ from: 'svc-api', to: 'nowhere', kind: 'realizes' });
    state.manifest.relations.push({ from: 'svc-api', to: 'cap-orders', kind: 'hosts' });
    state.impl.components.push({ id: 'api2', entity: 'svc-api', type: 'backend', label: 'API 2' });
    state.files['impl/docs/api.md'] = '# API\n\n[gone](#entity:ghost) and [bad node](#node:design-overview/nope).\n';
  });
  const result = atlas(['validate', manifest]);
  assert.equal(result.status, 1);
  const found = codes(result.report.errors);
  for (const code of ['atlas/diagram-missing', 'atlas/unknown-entity', 'atlas/unknown-relation-kind', 'atlas/duplicate-entity', 'reader-docs/unknown-link-target']) {
    assert.ok(found.includes(code), `${code} missing from ${found.join(', ')}`);
  }
  const links = result.report.errors.filter((entry) => entry.code === 'reader-docs/unknown-link-target');
  assert.deepEqual(links.map((entry) => entry.evidence.link).sort(), ['#entity:ghost', '#node:design-overview/nope']);
  assert.equal(links[0].subject.diagram, 'impl-overview');
});

test('orphan documents and isolated entities are warnings; --strict fails on them', () => {
  const { manifest } = project('orphans', (state) => {
    state.files['design/docs/old-notes.md'] = '# Old\n';
    state.files['README.md'] = '# Atlas readme\n';
    state.files['drafts/idea.md'] = '# Idea\n';
    state.manifest.orphan_ignore = ['README.md'];
    state.impl.components.push({ id: 'cache', entity: 'svc-cache', type: 'database', label: 'Cache' });
  });
  const relaxed = atlas(['validate', manifest]);
  assert.equal(relaxed.status, 0, JSON.stringify(relaxed.report?.errors));
  assert.equal(relaxed.report.ok, true);
  assert.deepEqual(relaxed.report.stats.documents.orphans, ['design/docs/old-notes.md', 'drafts/idea.md']);
  const warnings = codes(relaxed.report.warnings);
  assert.equal(warnings.filter((code) => code === 'atlas/orphan-document').length, 2);
  assert.deepEqual(relaxed.report.stats.isolatedEntities.sort(), ['svc-cache', 'svc-db']);
  assert.ok(warnings.includes('atlas/isolated-entity'));
  assert.equal(relaxed.report.stats.undocumented.byDiagram['impl-overview'].undocumented, 2);
  assert.ok(codes(relaxed.report.info).includes('atlas/undocumented-nodes'));
  const strict = atlas(['validate', manifest, '--strict']);
  assert.equal(strict.status, 1);
  assert.equal(strict.report.ok, false);
  assert.equal(strict.report.errors.length, 0);
});

test('build writes one page per diagram with the facet payload and resolved cross-diagram links', () => {
  const out = path.join(tmp, 'example-build');
  const result = atlas(['build', exampleManifest, '--out-dir', out, '--no-finalize']);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors));
  assert.deepEqual(result.report.pages.map((page) => page.diagram), ['design-capabilities', 'impl-services', 'impl-chat', 'deploy-cluster']);
  const index = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(index, /location\.replace\("design-capabilities\.html" \+ location\.search \+ location\.hash\)/);
  const report = JSON.parse(fs.readFileSync(path.join(out, 'atlas-report.json'), 'utf8'));
  assert.equal(report.ok, true);
  assert.deepEqual(report.warnings, []);

  const html = fs.readFileSync(path.join(out, 'impl-services.html'), 'utf8');
  const data = scriptJson(html, 'archify-atlas-data');
  assert.equal(data.current, 'impl-services');
  assert.deepEqual(data.facets.map((facet) => [facet.id, facet.entry, facet.diagrams]), [
    ['design', 'design-capabilities', ['design-capabilities']],
    ['implementation', 'impl-services', ['impl-services', 'impl-chat']],
    ['deployment', 'deploy-cluster', ['deploy-cluster']],
  ]);
  assert.deepEqual(data.diagrams['impl-chat'].nodes, { store: { label: 'PostgreSQL', entity: 'message-store' } });
  assert.equal(data.diagrams['impl-services'].nodes.chat.entity, 'chat-service');
  assert.deepEqual(data.kinds.map((kind) => kind.inverse), ['由以下实现', '承载']);
  assert.equal(data.labels.otherFacets, '其它侧面');
  assert.equal(data.labels.indirect, '间接相关');
  assert.equal(data.maxHops, 3);
  assert.match(html, /<style id="archify-atlas-facets-style">/);
  assert.match(html, /<script id="archify-atlas-facets-script">/);

  const reader = scriptJson(html, 'archify-atlas-reader-data');
  const chatApi = reader.nodes.chat.bodies[0].html;
  assert.match(chatApi, /<a href="impl-chat\.html#focus=send" data-atlas-goto="impl-chat\.html" data-atlas-goto-node="send">/);
  assert.match(chatApi, /<a href="deploy-cluster\.html#focus=chat-pod" data-atlas-goto="deploy-cluster\.html"/);
  assert.match(chatApi, /<a href="#" data-atlas-node="gateway">/);
  assert.equal(reader.atlas, undefined, 'atlas payload must not leak into the reader block');
  // A `#entity:` link to an entity on the same page stays an in-page link.
  const design = scriptJson(fs.readFileSync(path.join(out, 'design-capabilities.html'), 'utf8'), 'archify-atlas-reader-data');
  assert.match(design.nodes.conversation.bodies[0].html, /<a href="#" data-atlas-node="latency">/);
  assert.match(design.nodes.identity.bodies[0].html, /<a href="impl-services\.html#focus=gateway"/);
  // Design → deployment is two hops (cap-history ← realizes — message-store — runs_on → pg-primary).
  const designData = scriptJson(fs.readFileSync(path.join(out, 'design-capabilities.html'), 'utf8'), 'archify-atlas-data');
  const toDeploy = designData.routes['cap-history'].deployment;
  assert.equal(toDeploy.distance, 2);
  assert.deepEqual(toDeploy.candidates.map((candidate) => candidate.entity), ['pg-primary', 'chat-pod']);
  assert.deepEqual(toDeploy.candidates[0].places, [{ diagram: 'deploy-cluster', node: 'pg' }]);
  assert.deepEqual(toDeploy.candidates[0].path.map((step) => step.entity), ['message-store', 'pg-primary']);
  assert.equal(designData.routes['cap-history'].implementation.distance, 1);
  // Canonical exports clone the SVG only; none of the atlas data is inside it.
  assert.doesNotMatch(svgOf(html), /archify-atlas|atlas-facet|data-atlas-goto|message-store/);
});

test('build runs finalize per diagram and reports its gates', () => {
  const { manifest } = project('finalize');
  const out = path.join(tmp, 'finalize-build');
  const result = atlas(['build', manifest, '--out-dir', out, '--quality', 'standard']);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors).slice(0, 2000));
  for (const page of result.report.pages) {
    assert.equal(page.finalize, 'pass');
    assert.deepEqual(page.gates, { validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'pass' });
    assert.ok(fs.existsSync(page.receipt));
  }
  const html = fs.readFileSync(path.join(out, 'design-overview.html'), 'utf8');
  assert.equal(scriptJson(html, 'archify-atlas-data').current, 'design-overview');
  const reader = scriptJson(html, 'archify-atlas-reader-data');
  assert.match(reader.nodes.orders.bodies[0].html, /data-atlas-goto="impl-overview\.html" data-atlas-goto-node="api"/);
  assert.match(reader.nodes.orders.bodies[0].html, /impl-overview\.html#focus=db/);
});

test('a component entity changes nothing outside an atlas', () => {
  const dir = path.join(tmp, 'standalone');
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/a.md'), '# A\n\n[elsewhere](#entity:svc-x)\n');
  const plain = diagram('plain', [
    { id: 'a', type: 'backend', label: 'A', body: 'docs/a.md' },
    { id: 'b', type: 'database', label: 'B' },
  ], [{ id: 'a-b', from: 'a', to: 'b', label: 'SQL' }]);
  const withEntity = structuredClone(plain);
  withEntity.components[0].entity = 'svc-a';
  withEntity.components[1].entity = 'svc-b';
  const outputs = [plain, withEntity].map((value, index) => {
    const input = path.join(dir, `d${index}.architecture.json`);
    const output = path.join(dir, `d${index}.html`);
    fs.writeFileSync(input, JSON.stringify(value));
    execFileSync(process.execPath, [renderer, input, output], { stdio: ['ignore', 'ignore', 'pipe'], env: cleanEnv() });
    return fs.readFileSync(output);
  });
  assert.ok(outputs[0].equals(outputs[1]), 'entity must not change a standalone render');
  const html = outputs[0].toString('utf8');
  assert.doesNotMatch(html, /archify-atlas-data|atlas-facets/);
  assert.match(scriptJson(html, 'archify-atlas-reader-data').nodes.a.bodies[0].html, /<span class="atlas-md-inert-link">elsewhere<\/span>/);
});

test('a half-configured atlas environment is rejected', () => {
  const input = path.join(skillRoot, 'examples', 'web-app.architecture.json');
  const result = spawnSync(process.execPath, [renderer, input, path.join(tmp, 'half.html')], {
    encoding: 'utf8', env: { ...cleanEnv(), ARCHIFY_ATLAS_DIAGRAM: 'web', ARCHIFY_DIAGNOSTIC_FORMAT: 'json' },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /atlas\/context-invalid/);
});

test('architecture compare resolves reader bodies against the authored JSON', () => {
  const example = path.join(skillRoot, 'examples', 'atlas-reader.architecture.json');
  const out = path.join(tmp, 'compare');
  fs.mkdirSync(out, { recursive: true });
  const result = spawnSync(process.execPath, [cli, 'compare', 'architecture', example, example, path.join(out, 'delta.html'), '--json'], { encoding: 'utf8', env: cleanEnv() });
  assert.equal(result.status, 0, result.stdout.slice(0, 800));
  assert.equal(JSON.parse(result.stdout).ok, true);
});
