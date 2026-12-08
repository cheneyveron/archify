// Fork (atlas diff): `archify atlas diff <manifest> --base <rev>` — baseline
// read from Git, node / connection / relation / document changes, renames,
// first introduction, no change, escaping of document diffs, the annotated
// pages (upstream change marks + ghosts) and the promise that a plain
// `atlas build` is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lcs, markdownDiff, wordDiff } from '../archify/atlas/text-diff.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(__dirname, '..', 'archify', 'bin', 'archify.mjs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-diff-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const cleanEnv = () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  for (const name of ['ARCHIFY_ATLAS_CONTEXT', 'ARCHIFY_ATLAS_DIAGRAM', 'ARCHIFY_DOCUMENT_BASE', 'ARCHIFY_REPO_ROOT']) delete env[name];
  return env;
};
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: cleanEnv() }).trim();

function atlas(args) {
  const result = spawnSync(process.execPath, [cli, 'atlas', ...args, '--json'], { encoding: 'utf8', env: cleanEnv(), maxBuffer: 64 * 1024 * 1024 });
  let report = null;
  try { report = JSON.parse(result.stdout); } catch {}
  return { status: result.status, report, stderr: result.stderr };
}
const scriptJson = (html, id) => {
  const match = html.match(new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`));
  return match ? JSON.parse(match[1]) : null;
};

const API_MD = `# API

The API serves chat messages.

| Route | Method |
| --- | --- |
| /messages | GET |
| /send | POST |

\`\`\`sh
curl /messages
curl /send
\`\`\`

One.

Two.

Three.

Four.
`;
const WEB_API_MD = `# Web → API

The browser keeps one WebSocket.
Reconnects with backoff.
Heartbeat every 25 seconds.
`;

function baseState() {
  return {
    manifest: {
      schema_version: 1,
      kind: 'atlas',
      meta: { title: 'Demo', locale: 'zh-CN' },
      facets: [
        { id: 'design', label: '设计', entry: 'design/caps.architecture.json' },
        { id: 'impl', label: '实现', entry: 'impl/services.architecture.json' },
      ],
      relation_kinds: [{ id: 'realizes', label: '实现', inverse_label: '由以下实现' }],
      relations: [
        { from: 'chat-service', to: 'cap-chat', kind: 'realizes' },
        { from: 'store', to: 'cap-history', kind: 'realizes' },
      ],
    },
    caps: {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: '能力', output: 'design-caps.html', locale: 'zh-CN' },
      layout: { mode: 'auto' },
      components: [
        { id: 'cap-chat', entity: 'cap-chat', type: 'frontend', label: '聊天', body: 'docs/chat.md' },
        { id: 'cap-history', entity: 'cap-history', type: 'frontend', label: '历史' },
      ],
      connections: [{ id: 'chat-history', from: 'cap-chat', to: 'cap-history', label: 'reads' }],
    },
    services: {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: '服务', output: 'impl-services.html', locale: 'zh-CN' },
      layout: { mode: 'auto' },
      components: [
        { id: 'web', type: 'frontend', label: 'Web' },
        { id: 'api', entity: 'chat-service', type: 'backend', label: 'API', explanation: 'Serves chat messages over HTTP for the web client.', body: 'docs/api.md' },
        { id: 'db', entity: 'store', type: 'database', label: 'Postgres' },
        { id: 'cache', type: 'database', label: 'Old cache' },
      ],
      connections: [
        { id: 'web-api', from: 'web', to: 'api', label: 'WebSocket', body: 'docs/web-api.md' },
        { id: 'api-db', from: 'api', to: 'db', label: 'SQL' },
        { id: 'api-cache', from: 'api', to: 'cache', label: 'GET' },
      ],
    },
    files: {
      'design/docs/chat.md': '# 聊天\n\n用户发消息。\n',
      'impl/docs/api.md': API_MD,
      'impl/docs/web-api.md': WEB_API_MD,
      'README.md': '# Atlas\n',
    },
  };
}

function writeState(root, state) {
  const atlasDir = path.join(root, 'atlas');
  fs.rmSync(atlasDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(atlasDir, 'design'), { recursive: true });
  fs.mkdirSync(path.join(atlasDir, 'impl'), { recursive: true });
  fs.writeFileSync(path.join(atlasDir, 'demo.atlas.json'), `${JSON.stringify(state.manifest, null, 2)}\n`);
  fs.writeFileSync(path.join(atlasDir, 'design', 'caps.architecture.json'), `${JSON.stringify(state.caps, null, 2)}\n`);
  fs.writeFileSync(path.join(atlasDir, 'impl', 'services.architecture.json'), `${JSON.stringify(state.services, null, 2)}\n`);
  for (const [file, content] of Object.entries(state.files)) {
    fs.mkdirSync(path.dirname(path.join(atlasDir, file)), { recursive: true });
    fs.writeFileSync(path.join(atlasDir, file), content);
  }
  return path.join(atlasDir, 'demo.atlas.json');
}

function repository(name) {
  const root = path.join(tmp, name);
  fs.mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, '.gitignore'), 'out/\n');
  return root;
}

function commit(root, message) {
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', message);
  return git(root, 'rev-parse', 'HEAD');
}

// The head of the main scenario: every kind of change at once.
function headState() {
  const state = baseState();
  const services = state.services;
  // modified node (label + long explanation) with a modified document
  Object.assign(services.components[1], { label: 'Chat API', explanation: 'Serves chat messages over HTTP and WebSocket for the web and iOS clients.' });
  // renamed node: same entity, new id
  services.components[2] = { id: 'pg', entity: 'store', type: 'database', label: 'Postgres' };
  services.connections[1] = { id: 'api-db', from: 'api', to: 'pg', label: 'SQL' };
  // removed node + its connection (ghosts), added node + connection
  services.components.splice(3, 1);
  services.connections.splice(2, 1);
  services.components.push({ id: 'queue', type: 'messagebus', label: 'Queue', body: 'docs/queue.md' });
  services.connections.push({ id: 'api-queue', from: 'api', to: 'queue', label: 'publish' });
  // moved document (similar content)
  services.connections[0].body = 'docs/edges/web-api.md';
  delete state.files['impl/docs/web-api.md'];
  state.files['impl/docs/edges/web-api.md'] = WEB_API_MD.replace('Heartbeat every 25 seconds.', 'Heartbeat every 20 seconds.');
  state.files['impl/docs/api.md'] = API_MD
    .replace('The API serves chat messages.', 'The API serves chat messages and receipts.')
    .replace('| /send | POST |', '| /send | POST |\n| /receipts | GET |')
    .replace('curl /send', 'curl -X POST /send')
    .replace('Four.', 'Four.\n\nInjected <script>alert(1)</script> and [x](javascript:alert(1)) <img src=x onerror=alert(2)>');
  state.files['impl/docs/queue.md'] = '# Queue\n\nNew document.\n';
  // removed document
  delete state.caps.components[0].body;
  delete state.files['design/docs/chat.md'];
  // relations: one removed, one added
  state.manifest.relations = [
    { from: 'chat-service', to: 'cap-chat', kind: 'realizes' },
    { from: 'chat-service', to: 'cap-history', kind: 'realizes' },
  ];
  state.files['README.md'] = '# Atlas\n\nMaintenance notes.\n';
  return state;
}

test('text diff: alignment, word ops, block-level Markdown diff with folding', () => {
  const ops = lcs(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'e']).map((op) => op.op).join(',');
  assert.equal(ops, 'eq,del,add,eq,eq,add');
  assert.deepEqual(wordDiff('数据库连接 pool of 10', '数据库连接池 pool of 20'), [['=', '数据库连接'], ['+', '池'], ['=', ' pool of '], ['-', '10'], ['+', '20']]);
  const before = '# T\n\n- one\n- two\n\nA\n\nB\n\nC\n\nD\n\n| a |\n| - |\n| 1 |\n';
  const after = '# T\n\n- one\n- three\n\nA\n\nB\n\nC\n\nD\n\n| a |\n| - |\n| 2 |\n';
  const diff = markdownDiff(before, after, { foldLabel: '… {n} 行未变' });
  assert.match(diff.html, /<li class="atlas-diff-block atlas-diff-del">two<\/li><li class="atlas-diff-block atlas-diff-add">three<\/li>/);
  assert.match(diff.html, /<tr class="atlas-diff-block atlas-diff-del"><td>1<\/td><\/tr><tr class="atlas-diff-block atlas-diff-add"><td>2<\/td><\/tr>/);
  assert.match(diff.html, /<details class="atlas-diff-fold"><summary>… 2 行未变<\/summary>/);
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 2);
  // Authored private-use characters cannot forge a mark.
  const forged = markdownDiff('x\n', 'x\n\ny\n');
  assert.doesNotMatch(forged.html, /|/);
  assert.match(forged.html, /<p class="atlas-diff-block atlas-diff-add">�y<\/p>/);
});

test('atlas diff: nodes, connections, relations and documents (added, modified, removed, renamed)', () => {
  const root = repository('main');
  writeState(root, baseState());
  const base = commit(root, 'atlas: base');
  const manifest = writeState(root, headState());
  const out = path.join(root, 'out');
  const result = atlas(['diff', manifest, '--base', base, '--out-dir', out, '--no-finalize']);
  assert.equal(result.status, 0, result.stderr + JSON.stringify(result.report?.errors));
  const summary = result.report;
  assert.equal(summary.changed, true);
  assert.equal(summary.base.sha, base);
  assert.equal(summary.head.dirty, true);
  assert.deepEqual(summary.counts.components, { added: 1, removed: 1, modified: 3, renamed: 1, layout: 0 });
  assert.deepEqual(summary.counts.connections, { added: 1, removed: 1, modified: 1, renamed: 0, layout: 0 });
  assert.deepEqual(summary.counts.bodies, { added: 1, removed: 1, modified: 1, renamed: 1 });
  assert.deepEqual(summary.counts.relations, { added: 1, removed: 1, modified: 0 });
  assert.deepEqual(summary.otherFiles, [{ change: 'modified', path: 'README.md' }]);
  const find = (predicate) => summary.items.find(predicate);
  const api = find((item) => item.kind === 'component' && item.id === 'api');
  assert.equal(api.change, 'modified');
  assert.deepEqual(api.fields, ['label', 'explanation', 'bodyContent']);
  assert.equal(api.href, 'impl-services.html#focus=api');
  const renamed = find((item) => item.kind === 'component' && item.id === 'pg');
  assert.equal(renamed.renamedFrom, 'db');
  assert.equal(find((item) => item.kind === 'connection' && item.id === 'api-db'), undefined, 'endpoint renames do not modify the connection');
  assert.equal(find((item) => item.kind === 'component' && item.id === 'cache').change, 'removed');
  assert.equal(find((item) => item.kind === 'connection' && item.id === 'api-cache').href, 'impl-services.html#relation=api-cache');
  const moved = find((item) => item.kind === 'body' && item.change === 'renamed');
  assert.deepEqual([moved.path, moved.fromPath, moved.owner.id], ['docs/edges/web-api.md', 'docs/web-api.md', 'web-api']);
  assert.equal(moved.href, 'impl-services.html#relation=web-api&atlas-diff=body:docs/edges/web-api.md');
  assert.equal(find((item) => item.kind === 'body' && item.path === 'docs/api.md').href, 'impl-services.html#focus=api&atlas-diff=body:docs/api.md');
  const removedBody = find((item) => item.kind === 'body' && item.change === 'removed');
  assert.equal(removedBody.owner.id, 'cap-chat');
  assert.match(removedBody.href, /^changes\.html#body-design-caps-design-docs-chat-md$/);

  // Files: overview, summary, redirect, report.
  for (const file of ['changes.html', 'atlas-diff.json', 'index.html', 'atlas-report.json', 'impl-services.html', 'design-caps.html']) assert.ok(fs.existsSync(path.join(out, file)), file);
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /location\.replace\("changes\.html"/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'atlas-diff.json'), 'utf8')).counts, summary.counts);
  const overview = fs.readFileSync(path.join(out, 'changes.html'), 'utf8');
  assert.match(overview, /href="impl-services\.html#focus=api&amp;atlas-diff=body:docs\/api\.md"/);
  assert.match(overview, /<details id="body-design-caps-design-docs-chat-md">/);
  assert.match(overview, /用户发消息。/, 'removed document text is readable on the overview');
  assert.match(overview, /原 id：db/);
  assert.match(overview, /含未提交改动/);

  // The changed page: upstream change marks, ghosts, payload.
  const page = fs.readFileSync(path.join(out, 'impl-services.html'), 'utf8');
  assert.match(page, /data-node-id="queue"[^>]*data-change="added"/);
  assert.match(page, /data-node-id="api"[^>]*data-change="modified"/);
  assert.match(page, /data-node-id="cache"[^>]*data-change="removed"/, 'removed node drawn as a ghost');
  assert.match(page, /data-edge-id="api-cache"[^>]*data-change="removed"/);
  assert.match(page, /data-node-id="web"(?![^>]*data-change=)/);
  assert.equal(summary.pages.diagrams['impl-services'].annotation, 'ghosts');
  const payload = scriptJson(page, 'archify-atlas-diff-data');
  assert.equal(payload.summary.total, summary.counts.total);
  assert.equal(payload.summary.facets.impl, 7);
  const apiItem = payload.page.items.find((item) => item.id === 'api');
  const explanation = apiItem.fields.find((field) => field.field === 'explanation');
  assert.ok(explanation.ops.some(([kind, text]) => kind === '+' && text.includes('WebSocket')));
  assert.deepEqual(apiItem.fields.find((field) => field.field === 'label'), { field: 'label', before: 'API', after: 'Chat API' });
  const doc = payload.page.bodies['docs/api.md'];
  assert.equal(doc.change, 'modified');
  assert.match(doc.html, /<tr class="atlas-diff-block atlas-diff-add"><td>\/receipts<\/td>/);
  assert.match(doc.html, /<span class="atlas-diff-line atlas-diff-del">curl \/send<\/span>/);
  assert.match(doc.html, /atlas-diff-fold/);
  // XSS: authored markup inside the diff stays escaped text.
  assert.match(doc.html, /Injected &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(doc.html, /&lt;img src=x onerror=alert\(2\)&gt;/);
  assert.match(doc.html, /<span class="atlas-md-inert-link">x<\/span>/);
  assert.doesNotMatch(doc.html, /<script|<img|javascript:/);
  assert.doesNotMatch(page, /<script>alert|<img src=x/);
  assert.equal(payload.page.bodies['docs/queue.md'].change, 'added');
  assert.equal(payload.page.bodies['docs/edges/web-api.md'].fromPath, 'docs/web-api.md');
  // SVG exports never carry the review payload.
  const svg = page.match(/<svg viewBox="0 0 [^"]+" role="img"[\s\S]*?<\/svg>/)[0];
  assert.doesNotMatch(svg, /atlas-diff/);

  // An unchanged page of the same build is the plain build's page plus the
  // injected diff blocks, nothing else.
  const plainOut = path.join(root, 'out-plain');
  const plain = atlas(['build', manifest, '--out-dir', plainOut, '--no-finalize']);
  assert.equal(plain.status, 0, JSON.stringify(plain.report?.errors));
  const stripDiff = (html) => html
    .replace(/ {2}<style id="archify-atlas-diff-style">[\s\S]*?<\/style>\n/, '')
    .replace(/ {2}<script id="archify-atlas-diff-data" type="application\/json">[\s\S]*?<\/script>\n/, '')
    .replace(/ {2}<script id="archify-atlas-diff-script">[\s\S]*?<\/script>\n/, '');
  // design-caps changed only by its removed body; compare a page with no change at all instead:
  const plainCaps = fs.readFileSync(path.join(plainOut, 'design-caps.html'), 'utf8');
  assert.doesNotMatch(plainCaps, /atlas-diff/);
  assert.doesNotMatch(fs.readFileSync(path.join(plainOut, 'index.html'), 'utf8'), /changes\.html/);
  assert.ok(!fs.existsSync(path.join(plainOut, 'changes.html')));
  assert.ok(!fs.existsSync(path.join(plainOut, 'atlas-diff.json')));
  const report = JSON.parse(fs.readFileSync(path.join(plainOut, 'atlas-report.json'), 'utf8'));
  assert.equal(report.command, 'atlas build');
  assert.ok(report.pages.every((entry) => !('annotation' in entry)));
  // Unchanged diagram: byte-identical once the diff blocks are removed.
  const unchangedRoot = repository('unchanged-page');
  const state = baseState();
  writeState(unchangedRoot, state);
  const unchangedBase = commit(unchangedRoot, 'base');
  state.manifest.relations.push({ from: 'chat-service', to: 'cap-history', kind: 'realizes' });
  const unchangedManifest = writeState(unchangedRoot, state);
  const diffOut = path.join(unchangedRoot, 'out-diff');
  const buildOut = path.join(unchangedRoot, 'out-build');
  assert.equal(atlas(['diff', unchangedManifest, '--base', unchangedBase, '--out-dir', diffOut, '--no-finalize']).status, 0);
  assert.equal(atlas(['build', unchangedManifest, '--out-dir', buildOut, '--no-finalize']).status, 0);
  for (const file of ['design-caps.html', 'impl-services.html']) {
    const diffPage = fs.readFileSync(path.join(diffOut, file), 'utf8');
    assert.match(diffPage, /archify-atlas-diff-data/);
    assert.equal(stripDiff(diffPage), fs.readFileSync(path.join(buildOut, file), 'utf8'), file);
  }
  void stripDiff;
});

test('atlas diff: no change, first introduction, unknown base, finalize', () => {
  const root = repository('quiet');
  const manifest = writeState(root, baseState());
  const head = commit(root, 'atlas: base');
  const out = path.join(root, 'out');
  const quiet = atlas(['diff', manifest, '--base', 'HEAD', '--out-dir', out, '--no-finalize']);
  assert.equal(quiet.status, 0, JSON.stringify(quiet.report?.errors));
  assert.equal(quiet.report.changed, false);
  assert.equal(quiet.report.counts.total, 0);
  assert.equal(quiet.report.head.dirty, false);
  assert.equal(quiet.report.base.sha, head);
  assert.match(fs.readFileSync(path.join(out, 'changes.html'), 'utf8'), /<p class="empty">无变化<\/p>/);
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /location\.replace\("design-caps\.html"/);
  assert.equal(scriptJson(fs.readFileSync(path.join(out, 'impl-services.html'), 'utf8'), 'archify-atlas-diff-data').summary.total, 0);

  const unknown = atlas(['diff', manifest, '--base', 'no-such-rev', '--out-dir', out, '--no-finalize']);
  assert.equal(unknown.status, 1);
  assert.equal(unknown.report.errors[0].code, 'atlas/diff-base-unknown');
  const missing = spawnSync(process.execPath, [cli, 'atlas', 'diff', manifest], { encoding: 'utf8', env: cleanEnv() });
  assert.equal(missing.status, 2);

  // First introduction: the baseline commit has no atlas at all.
  const fresh = repository('fresh');
  fs.writeFileSync(path.join(fresh, 'code.txt'), 'x\n');
  const before = commit(fresh, 'code only');
  const freshManifest = writeState(fresh, baseState());
  commit(fresh, 'atlas: introduce');
  const first = atlas(['diff', freshManifest, '--base', before, '--out-dir', path.join(fresh, 'out')]);
  assert.equal(first.status, 0, JSON.stringify(first.report?.errors));
  assert.equal(first.report.firstIntroduction, true);
  assert.equal(first.report.base.manifest, false);
  assert.equal(first.report.counts.components.added, 6);
  assert.equal(first.report.counts.connections.added, 4);
  assert.equal(first.report.counts.bodies.added, 3);
  assert.equal(first.report.diagrams['impl-services'].status, 'added');
  // Full finalize ran (delivery receipts) and added diagrams stay unmarked.
  assert.equal(first.report.pages.diagrams['impl-services'].finalize, 'pass');
  const freshPage = fs.readFileSync(path.join(fresh, 'out', 'impl-services.html'), 'utf8');
  assert.doesNotMatch(freshPage, /<g [^>]*data-node-id="[^"]+"[^>]*data-change=/);
  assert.match(fs.readFileSync(path.join(fresh, 'out', 'changes.html'), 'utf8'), /基线里还没有图集/);
});

test('atlas diff: finalize renders annotated pages with ghosts through every gate', () => {
  const root = repository('finalize');
  writeState(root, baseState());
  const base = commit(root, 'base');
  const manifest = writeState(root, headState());
  const result = atlas(['diff', manifest, '--base', base, '--out-dir', path.join(root, 'out')]);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors));
  assert.equal(result.report.pages.diagrams['impl-services'].finalize, 'pass');
  assert.equal(result.report.pages.diagrams['impl-services'].annotation, 'ghosts');
  assert.deepEqual(result.report.warnings.filter((entry) => entry.code === 'atlas/diff-annotation-fallback'), []);
  assert.ok(fs.existsSync(path.join(root, 'out', 'receipts')));
});
