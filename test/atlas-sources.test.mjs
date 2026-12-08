// Fork (atlas phase 3): atlas-managed source references across repositories —
// working-tree checks, missing-repository degradation, the lock file
// (pin / stale / drift / fix-drift), `atlas affected`, lifecycle status, and
// the promise that manifests without the new fields behave as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editJsonText, locateJsonValue } from '../archify/atlas/json-edit.mjs';
import { serializeLock } from '../archify/atlas/lock.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const renderer = path.join(skillRoot, 'renderers', 'architecture', 'render-architecture.mjs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-sources-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const cleanEnv = () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  for (const name of ['ARCHIFY_ATLAS_CONTEXT', 'ARCHIFY_ATLAS_DIAGRAM', 'ARCHIFY_DOCUMENT_BASE', 'ARCHIFY_REPO_ROOT']) delete env[name];
  return env;
};
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: cleanEnv() }).trim();

function atlas(args, { json = true, cwd } = {}) {
  const result = spawnSync(process.execPath, [cli, 'atlas', ...args, ...(json ? ['--json'] : [])], { encoding: 'utf8', env: cleanEnv(), cwd });
  let report = null;
  if (json) try { report = JSON.parse(result.stdout); } catch {}
  return { status: result.status, report, stdout: result.stdout, stderr: result.stderr };
}
const codes = (entries) => entries.map((entry) => entry.code);
const scriptJson = (html, id) => {
  const match = html.match(new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`));
  return match ? JSON.parse(match[1]) : null;
};

const CHAT_GO = `package server

// header

func HandleChat() {
\tconn := upgrade()
\tdefer conn.Close()
\tserve(conn)
}

func helper() {}
`;
const API_TS = `export async function sendMessage(text: string) {
  const res = await fetch('/api/chat', { method: 'POST', body: text });
  return res.json();
}
`;

// Two sibling repositories (nest holds the atlas) and a third that is not checked out.
function workspace(name, mutate = () => {}) {
  const root = path.join(tmp, name);
  const nest = path.join(root, 'nest');
  const web = path.join(root, 'nest-web');
  for (const repo of [nest, web]) {
    fs.mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
  }
  fs.mkdirSync(path.join(nest, 'server'), { recursive: true });
  fs.mkdirSync(path.join(nest, 'atlas', 'impl', 'docs'), { recursive: true });
  fs.mkdirSync(path.join(web, 'src'), { recursive: true });
  fs.writeFileSync(path.join(nest, 'server', 'chat.go'), CHAT_GO);
  fs.writeFileSync(path.join(web, 'src', 'api.ts'), API_TS);
  fs.writeFileSync(path.join(nest, 'atlas', 'impl', 'docs', 'chat.md'), '# Chat\n');
  const state = {
    manifest: {
      schema_version: 1,
      kind: 'atlas',
      meta: { title: 'Nest' },
      repositories: {
        nest: { path: '..', url: 'https://git.best.pm/nest/nest', link_template: 'https://git.best.pm/nest/nest/src/commit/{revision}/{path}#L{line}-L{end_line}' },
        'nest-web': { path: '../../nest-web', link_template: 'https://git.best.pm/nest/nest-web/src/branch/main/{path}#L{line}-L{end_line}' },
        'nest-apple': { path: '../../nest-apple' },
      },
      default_repo: 'nest',
      facets: [{ id: 'impl', label: 'Impl', entry: 'impl/services.architecture.json' }],
    },
    diagram: {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Services', output: 'impl-services.html' },
      layout: { mode: 'auto' },
      components: [
        { id: 'chat', type: 'backend', label: 'Chat server', body: 'docs/chat.md', sources: [{ path: 'server/chat.go', line: 5, end_line: 9, label: 'HandleChat' }] },
        { id: 'web', type: 'frontend', label: 'Web client', sources: [{ repo: 'nest-web', path: 'src/api.ts', line: 1, end_line: 4 }] },
        { id: 'ios', type: 'frontend', label: 'iOS app', status: 'planned', sources: [{ repo: 'nest-apple', path: 'App/Chat.swift' }] },
        { id: 'poller', type: 'backend', label: 'Legacy poller', status: 'retired', since: '2026-10' },
      ],
      connections: [
        { id: 'web-chat', from: 'web', to: 'chat', label: 'WebSocket', sources: [{ repo: 'nest-web', path: 'src/api.ts', line: 2 }] },
        { id: 'web-poller', from: 'web', to: 'poller', label: 'poll', status: 'retired' },
      ],
    },
  };
  mutate(state);
  const manifest = path.join(nest, 'atlas', 'nest.atlas.json');
  const diagramFile = path.join(nest, 'atlas', 'impl', 'services.architecture.json');
  fs.writeFileSync(manifest, `${JSON.stringify(state.manifest, null, 2)}\n`);
  fs.writeFileSync(diagramFile, `${JSON.stringify(state.diagram, null, 2)}\n`);
  for (const repo of [nest, web]) {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'init');
  }
  return { root, nest, web, manifest, diagramFile, lock: path.join(nest, 'atlas', 'nest.atlas.lock.json') };
}

test('json-edit replaces only the addressed value and keeps formatting', () => {
  const text = '{\n  "a": [ { "line": 6, "end_line": 11, "x": "}" } ],\n    "b":{"line":1}\n}\n';
  assert.deepEqual(locateJsonValue(text, ['a', 0, 'end_line']), { start: text.indexOf('11'), end: text.indexOf('11') + 2 });
  assert.equal(locateJsonValue(text, ['a', 1]), null);
  const edited = editJsonText(text, [{ pointer: ['a', '0', 'line'], value: 8 }, { pointer: ['a', '0', 'end_line'], value: 13 }, { pointer: ['b', 'line'], value: 2 }]);
  assert.equal(edited, '{\n  "a": [ { "line": 8, "end_line": 13, "x": "}" } ],\n    "b":{"line":2}\n}\n');
  // Lock serialisation is sorted, one entry per line, independent of input order.
  const a = { diagram: 'b', owner: 'component:x', repo: 'r', path: 'p', line: 1, sha256: 'h' };
  const b = { diagram: 'a', owner: 'component:y', repo: 'r', path: 'p', sha256: 'h' };
  assert.equal(serializeLock([a, b]), serializeLock([b, a]));
  assert.match(serializeLock([a, b]), /\n {4}\{"diagram":"a",[^\n]*\},\n {4}\{"diagram":"b"/);
});

test('sources resolve across repositories; a missing repository only warns (fails with --strict)', () => {
  const ws = workspace('multi');
  const result = atlas(['validate', ws.manifest]);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors));
  assert.deepEqual(codes(result.report.warnings), ['atlas/repo-unavailable']);
  assert.equal(result.report.warnings[0].subject.repo, 'nest-apple');
  const sources = result.report.stats.sources;
  assert.equal(sources.references, 4);
  assert.equal(sources.verified, 3);
  assert.equal(sources.unchecked, 1);
  assert.equal(sources.repositories.nest.head, git(ws.nest, 'rev-parse', 'HEAD'));
  assert.equal(sources.repositories.nest.dirty, false);
  assert.equal(sources.repositories['nest-apple'].available, false);
  assert.deepEqual(codes(result.report.info).filter((code) => code.startsWith('atlas/lock')), ['atlas/lock-missing']);

  assert.equal(atlas(['validate', ws.manifest, '--strict']).status, 1);

  // --repo points an id somewhere else (e.g. from a git worktree).
  const apple = path.join(ws.root, 'elsewhere', 'apple');
  fs.mkdirSync(path.join(apple, 'App'), { recursive: true });
  fs.writeFileSync(path.join(apple, 'App', 'Chat.swift'), 'struct Chat {}\n');
  const overridden = atlas(['validate', ws.manifest, '--strict', '--repo', `nest-apple=${apple}`]);
  assert.equal(overridden.status, 0, JSON.stringify(overridden.report?.warnings));
  assert.equal(overridden.report.stats.sources.repositories['nest-apple'].pathSource, 'override');
  assert.equal(overridden.report.stats.sources.repositories['nest-apple'].git, false);

  const unknown = atlas(['validate', ws.manifest, '--repo', 'nope=/tmp']);
  assert.equal(unknown.status, 1);
  assert.deepEqual(codes(unknown.report.errors), ['atlas/repo-override-unknown']);
  const malformed = spawnSync(process.execPath, [cli, 'atlas', 'validate', ws.manifest, '--repo', 'just-a-path'], { encoding: 'utf8', env: cleanEnv() });
  assert.equal(malformed.status, 2);
});

test('working-tree checks need no commit; broken references are errors', () => {
  const ws = workspace('worktree', (state) => {
    state.diagram.components[0].sources.push({ path: 'server/new.go', line: 1 });
    state.diagram.components[1].sources.push({ repo: 'nest-web', path: 'src/api.ts', line: 3, end_line: 40 });
    state.diagram.components[1].sources.push({ repo: 'nest-web', path: 'src/../../etc/passwd' });
    state.diagram.components[1].sources.push({ repo: 'ghost', path: 'x' });
    state.diagram.components[1].sources.push({ repo: 'nest-web', path: 'src', line: 2 });
  });
  let result = atlas(['validate', ws.manifest]);
  assert.equal(result.status, 1);
  assert.deepEqual(codes(result.report.errors).sort(), [
    'atlas/source-directory-line', 'atlas/source-line-out-of-range', 'atlas/source-missing', 'atlas/source-path-invalid', 'atlas/source-repo-unknown',
  ]);
  const missing = result.report.errors.find((entry) => entry.code === 'atlas/source-missing');
  assert.equal(missing.subject.diagram, 'impl-services');
  assert.equal(missing.subject.nodeId, 'chat');
  assert.equal(missing.subject.path, '/components/0/sources/1');

  // An uncommitted file in the working tree is enough — no SHA required.
  fs.writeFileSync(path.join(ws.nest, 'server', 'new.go'), 'package server\n');
  const diagram = JSON.parse(fs.readFileSync(ws.diagramFile, 'utf8'));
  diagram.components[1].sources.splice(1);
  fs.writeFileSync(ws.diagramFile, JSON.stringify(diagram, null, 2));
  result = atlas(['validate', ws.manifest]);
  assert.equal(result.status, 0, JSON.stringify(result.report.errors));
  assert.equal(result.report.stats.sources.repositories.nest.dirty, true);

  // Explicit revision mode reads the commit, not the working tree.
  const manifest = JSON.parse(fs.readFileSync(ws.manifest, 'utf8'));
  manifest.repositories.nest.revision = git(ws.nest, 'rev-parse', 'HEAD');
  fs.writeFileSync(ws.manifest, JSON.stringify(manifest, null, 2));
  result = atlas(['validate', ws.manifest]);
  assert.equal(result.status, 1);
  assert.deepEqual(codes(result.report.errors), ['atlas/source-missing']);
  assert.match(result.report.errors[0].message, /server\/new\.go does not exist at [0-9a-f]{12}/);
});

test('pin → code change → stale report → fix-drift → reviewed pin', () => {
  const ws = workspace('lock');
  let result = atlas(['pin', ws.manifest]);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors));
  assert.equal(result.report.counts.pinned, 3);
  assert.equal(result.report.counts.skippedUnchecked, 1);
  const lock = JSON.parse(fs.readFileSync(ws.lock, 'utf8'));
  assert.equal(lock.kind, 'atlas-lock');
  assert.deepEqual(lock.references.map((entry) => [entry.owner, entry.repo, entry.path, entry.line, entry.end_line ?? null]), [
    ['component:chat', 'nest', 'server/chat.go', 5, 9],
    ['component:web', 'nest-web', 'src/api.ts', 1, 4],
    ['connection:web-chat', 'nest-web', 'src/api.ts', 2, null],
  ]);
  assert.equal(lock.references[0].head, git(ws.nest, 'rev-parse', 'HEAD'));
  assert.equal(lock.references[0].dirty, undefined);
  const lockText = fs.readFileSync(ws.lock, 'utf8');
  result = atlas(['pin', ws.manifest]);
  assert.deepEqual(result.report.written, []);
  assert.equal(fs.readFileSync(ws.lock, 'utf8'), lockText);

  result = atlas(['validate', ws.manifest]);
  assert.deepEqual(codes(result.report.warnings), ['atlas/repo-unavailable']);
  assert.equal(result.report.stats.sources.lock.ok, 3);

  // Code moves (chat.go) and changes (api.ts).
  fs.writeFileSync(path.join(ws.nest, 'server', 'chat.go'), CHAT_GO.replace('// header\n', '// header\n// more\n// and more\n'));
  fs.writeFileSync(path.join(ws.web, 'src', 'api.ts'), API_TS.replace("'/api/chat'", "'/api/v2/chat'"));
  result = atlas(['validate', ws.manifest]);
  assert.equal(result.status, 0);
  const stale = result.report.stale;
  assert.deepEqual(stale.map((entry) => [entry.state, entry.owner, entry.path]), [
    ['drift', 'component:chat', 'server/chat.go'],
    ['changed', 'component:web', 'src/api.ts'],
    ['changed', 'connection:web-chat', 'src/api.ts'],
  ]);
  assert.deepEqual(stale[0].drift, { line: 7, end_line: 11, candidates: 1 });
  assert.deepEqual(stale[0].bodies, ['impl/docs/chat.md']);
  assert.equal(codes(result.report.warnings).filter((code) => code === 'atlas/source-stale').length, 3);
  assert.equal(atlas(['validate', ws.manifest, '--strict', '--repo', `nest-apple=${ws.web}`]).status, 1);
  const text = atlas(['validate', ws.manifest], { json: false });
  assert.match(text.stdout, /server\/chat\.go L5-L9 drifted to L7-L11/);
  assert.match(text.stdout, /src\/api\.ts L1-L4 content changed since it was pinned at [0-9a-f]{7}/);

  // fix-drift rewrites only the two numbers and leaves changed references alone.
  const before = fs.readFileSync(ws.diagramFile, 'utf8');
  result = atlas(['pin', ws.manifest, '--fix-drift']);
  assert.equal(result.status, 0);
  assert.equal(result.report.counts.fixedDrift, 1);
  assert.equal(result.report.counts.skippedChanged, 2);
  const after = fs.readFileSync(ws.diagramFile, 'utf8');
  const changedLines = after.split('\n').filter((line, index) => line !== before.split('\n')[index]);
  assert.deepEqual(changedLines.map((line) => line.trim()), ['"line": 7,', '"end_line": 11,']);
  result = atlas(['validate', ws.manifest]);
  assert.deepEqual(result.report.stale.map((entry) => entry.state), ['changed', 'changed']);

  // After reviewing the web node, accept just that owner.
  result = atlas(['pin', ws.manifest, '--only', 'impl-services/web']);
  assert.equal(result.report.counts.acceptedChange, 1);
  result = atlas(['validate', ws.manifest]);
  assert.deepEqual(result.report.stale.map((entry) => entry.owner), ['connection:web-chat']);
  atlas(['pin', ws.manifest]);
  result = atlas(['validate', ws.manifest]);
  assert.deepEqual(result.report.stale, []);

  // A reference that disappears is dropped from the lock on the next pin.
  const diagram = JSON.parse(fs.readFileSync(ws.diagramFile, 'utf8'));
  delete diagram.connections[0].sources;
  fs.writeFileSync(ws.diagramFile, JSON.stringify(diagram, null, 2));
  assert.deepEqual(codes(atlas(['validate', ws.manifest]).report.info).filter((code) => code.startsWith('atlas/lock')), ['atlas/lock-obsolete']);
  result = atlas(['pin', ws.manifest]);
  assert.equal(result.report.counts.dropped, 1);
  // Entries of a repository that is not checked out are kept, never dropped.
  assert.equal(JSON.parse(fs.readFileSync(ws.lock, 'utf8')).references.length, 2);
});

test('a new reference with a lock present is unpinned; drift that left the file range still fixes', () => {
  const ws = workspace('drift-range');
  atlas(['pin', ws.manifest]);
  const diagram = JSON.parse(fs.readFileSync(ws.diagramFile, 'utf8'));
  diagram.components[0].sources.push({ path: 'server/chat.go', line: 11 });
  fs.writeFileSync(ws.diagramFile, JSON.stringify(diagram, null, 2));
  let result = atlas(['validate', ws.manifest]);
  assert.deepEqual(codes(result.report.warnings), ['atlas/repo-unavailable', 'atlas/source-unpinned']);
  atlas(['pin', ws.manifest]);
  // Delete the top of the file: chat.go L11 ("func helper() {}") is now out of range.
  fs.writeFileSync(path.join(ws.nest, 'server', 'chat.go'), CHAT_GO.split('\n').slice(3).join('\n'));
  result = atlas(['validate', ws.manifest]);
  assert.deepEqual(codes(result.report.errors), ['atlas/source-line-out-of-range', 'atlas/source-line-out-of-range']);
  result = atlas(['pin', ws.manifest, '--fix-drift']);
  assert.equal(result.report.counts.fixedDrift, 2);
  result = atlas(['validate', ws.manifest]);
  assert.equal(result.status, 0, JSON.stringify(result.report.errors));
  assert.deepEqual(result.report.stale, []);
  const fixed = JSON.parse(fs.readFileSync(ws.diagramFile, 'utf8')).components[0].sources;
  assert.deepEqual(fixed.map((source) => [source.line, source.end_line]), [[2, 6], [8, undefined]]);
});

test('affected lists the nodes and connections citing changed files, with their bodies', () => {
  const ws = workspace('affected', (state) => {
    state.diagram.components[0].sources.push({ path: 'server' });
  });
  let result = atlas(['affected', ws.manifest, '--files', 'src/api.ts', 'nest:server/other.go', path.join(tmp, 'nowhere.txt')], { cwd: ws.web });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.report.matches.map((match) => [match.owner.kind, match.owner.id]), [['component', 'chat'], ['component', 'web'], ['connection', 'web-chat']]);
  const chat = result.report.matches[0];
  assert.deepEqual(chat.bodies.map((body) => body.path), ['impl/docs/chat.md']);
  assert.equal(chat.inputPath, 'impl/services.architecture.json');
  assert.deepEqual(chat.references.map((reference) => [reference.path, reference.changedFiles]), [['server', ['server/other.go']]]);
  assert.deepEqual(result.report.unresolved.map((entry) => entry.file), [path.join(tmp, 'nowhere.txt')]);

  fs.writeFileSync(path.join(ws.web, 'src', 'api.ts'), `${API_TS}// tweak\n`);
  result = atlas(['affected', ws.manifest, '--since', 'HEAD']);
  assert.deepEqual(result.report.matches.map((match) => match.owner.id), ['web', 'web-chat']);
  assert.deepEqual(result.report.skipped.map((entry) => entry.repo), ['nest-apple']);
  const text = atlas(['affected', ws.manifest, '--since', 'nest-web=HEAD'], { json: false });
  assert.match(text.stdout, /impl-services · component web "Web client"/);
  assert.match(text.stdout, /source: {2}nest-web:src\/api\.ts L1-4/);

  const piped = spawnSync(process.execPath, [cli, 'atlas', 'affected', ws.manifest, '--files-from', '-', '--json'], { input: 'nest:server/chat.go\n', encoding: 'utf8', env: cleanEnv() });
  assert.deepEqual(JSON.parse(piped.stdout).matches.map((match) => match.owner.id), ['chat']);
});

test('build embeds multi-repository evidence with template links and lifecycle status', () => {
  const ws = workspace('build');
  const out = path.join(ws.root, 'out');
  const result = atlas(['build', ws.manifest, '--out-dir', out, '--no-finalize']);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors));
  const html = fs.readFileSync(path.join(out, 'impl-services.html'), 'utf8');
  const evidence = scriptJson(html, 'archify-source-evidence-data');
  const head = git(ws.nest, 'rev-parse', 'HEAD');
  assert.equal(evidence.repository.label, 'nest');
  assert.equal(evidence.repository.revision, head);
  assert.equal(evidence.nodes.chat[0].href, `https://git.best.pm/nest/nest/src/commit/${head}/server/chat.go#L5-L9`);
  assert.equal(evidence.nodes.web[0].path, 'nest-web:src/api.ts');
  assert.equal(evidence.nodes.web[0].href, 'https://git.best.pm/nest/nest-web/src/branch/main/src/api.ts#L1-L4');
  assert.equal(evidence.relationships['web-chat'][0].href, 'https://git.best.pm/nest/nest-web/src/branch/main/src/api.ts#L2-L2');
  assert.equal(evidence.nodes.ios, undefined, 'unchecked references are not shown as verified');
  const status = scriptJson(html, 'archify-atlas-status-data');
  assert.deepEqual(status.nodes, { ios: { status: 'planned' }, poller: { status: 'retired', since: '2026-10' } });
  assert.deepEqual(status.relationships, [{ id: 'web-poller', from: 'web', to: 'poller', status: 'retired' }]);
  assert.deepEqual(status.counts, { retired: 2, planned: 1 });
  assert.match(html, /<style id="archify-atlas-status-style">/);
  assert.match(html, /<script id="archify-atlas-status-script">/);
  const svg = html.match(/<svg\b[\s\S]*?<\/svg>/)[0];
  assert.doesNotMatch(svg, /atlas-status/, 'status stays out of the canonical SVG');
});

test('status renders in a single-diagram render too; fields without effect keep output byte-identical', () => {
  const dir = path.join(tmp, 'single');
  fs.mkdirSync(dir, { recursive: true });
  const base = {
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'Single', output: 'single.html' }, layout: { mode: 'auto' },
    components: [{ id: 'a', type: 'backend', label: 'A' }, { id: 'b', type: 'database', label: 'B' }],
    connections: [{ from: 'a', to: 'b', label: 'SQL' }],
  };
  const render = (name, diagram) => {
    const input = path.join(dir, `${name}.architecture.json`);
    fs.writeFileSync(input, JSON.stringify(diagram));
    execFileSync(process.execPath, [renderer, input, path.join(dir, `${name}.html`)], { env: cleanEnv(), stdio: 'pipe' });
    return fs.readFileSync(path.join(dir, `${name}.html`), 'utf8');
  };
  const plain = render('plain', base);
  assert.equal(render('repo', { ...base, meta: { ...base.meta, repo: 'nest' } }), plain);
  assert.doesNotMatch(plain, /archify-atlas-status/);
  const retired = render('retired', { ...base, components: [base.components[0], { ...base.components[1], status: 'retired' }], connections: [{ ...base.connections[0], status: 'retired' }] });
  const status = scriptJson(retired, 'archify-atlas-status-data');
  assert.deepEqual(status.relationships, [{ from: 'a', to: 'b', label: 'SQL', status: 'retired' }]);
  assert.doesNotMatch(retired, /archify-atlas-reader-data/, 'status alone does not inject the reader drawer');
});

test('a manifest without repositories keeps revision-pinned meta.repository checks', () => {
  const root = path.join(tmp, 'legacy');
  const repo = path.join(root, 'svc');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/svc');
  fs.writeFileSync(path.join(repo, 'src', 'main.go'), 'package main\n\nfunc main() {}\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  const revision = git(repo, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(repo, 'atlas', 'impl'), { recursive: true });
  const manifest = path.join(repo, 'atlas', 'legacy.atlas.json');
  fs.writeFileSync(manifest, JSON.stringify({ schema_version: 1, kind: 'atlas', meta: { title: 'Legacy' }, facets: [{ id: 'impl', label: 'Impl', entry: 'impl/a.architecture.json' }] }));
  fs.writeFileSync(path.join(repo, 'atlas', 'impl', 'a.architecture.json'), JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'A', output: 'a.html', repository: { url: 'https://github.com/example/svc', revision } }, layout: { mode: 'auto' },
    components: [{ id: 'main', type: 'backend', label: 'Main', sources: [{ path: 'src/main.go', line: 3 }] }, { id: 'db', type: 'database', label: 'DB' }],
    connections: [{ from: 'main', to: 'db' }],
  }));
  // The working tree loses line 3, but the pinned revision still has it.
  fs.writeFileSync(path.join(repo, 'src', 'main.go'), 'package main\n');
  let result = atlas(['validate', manifest, '--repo-root', repo]);
  assert.equal(result.status, 0, JSON.stringify(result.report?.errors));
  assert.equal(result.report.stats.sources, undefined);
  assert.equal(result.report.stale, undefined);
  assert.deepEqual(result.report.info.filter((entry) => entry.code.startsWith('atlas/lock')), []);
  const out = path.join(root, 'out');
  result = atlas(['build', manifest, '--repo-root', repo, '--out-dir', out, '--no-finalize']);
  assert.equal(result.status, 0);
  const evidence = scriptJson(fs.readFileSync(path.join(out, 'a.html'), 'utf8'), 'archify-source-evidence-data');
  assert.equal(evidence.repository.revision, revision);
  assert.equal(evidence.mode, undefined);
  // pin / affected explain what they need.
  result = atlas(['pin', manifest]);
  assert.equal(result.status, 1);
  assert.deepEqual(codes(result.report.errors), ['atlas/repositories-required']);
});
