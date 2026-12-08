// Fork (atlas phase 1): reader documents on architecture components and
// connections — schema, path rules, build-time Markdown safety, and the
// promise that documents without the new fields render exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture, git, evidencePayload } from './helpers/repository-evidence-fixture.mjs';
import { renderMarkdown, classifyLink } from '../archify/renderers/shared/atlas/markdown.mjs';
import { validateSchema } from '../archify/renderers/shared/validator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const renderer = path.join(skillRoot, 'renderers', 'architecture', 'render-architecture.mjs');
const exampleJson = path.join(skillRoot, 'examples', 'atlas-reader.architecture.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-reader-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

function readerData(html) {
  const match = html.match(/<script id="archify-atlas-reader-data" type="application\/json">([\s\S]*?)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
}
function svgOf(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}
function render(input, name = path.basename(input, '.json')) {
  const output = path.join(tmp, `${name}.html`);
  execFileSync(process.execPath, [renderer, input, output], { stdio: ['ignore', 'ignore', 'pipe'] });
  return fs.readFileSync(output, 'utf8');
}
function validate(input, extra = []) {
  const result = spawnSync(process.execPath, [cli, 'validate', 'architecture', input, '--json', ...extra], { encoding: 'utf8' });
  let receipt = {};
  try { receipt = JSON.parse(result.stdout || '{}'); } catch {}
  return { status: result.status, receipt, stderr: result.stderr };
}
function codes(receipt) {
  return (receipt.diagnostics || []).map((entry) => entry.code);
}
// A scratch project: diagram JSON plus Markdown files beside it.
function project(name, mutate, files = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  const diagram = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Reader docs', output: 'reader.html' },
    layout: { mode: 'auto' },
    components: [
      { id: 'api', type: 'backend', label: 'API' },
      { id: 'db', type: 'database', label: 'Store' },
    ],
    connections: [{ id: 'api-db', from: 'api', to: 'db', label: 'SQL' }],
  };
  mutate?.(diagram);
  for (const [file, content] of Object.entries({ 'docs/api.md': '# API\n\nHello.\n', ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  const input = path.join(dir, 'diagram.architecture.json');
  fs.writeFileSync(input, JSON.stringify(diagram, null, 2));
  return { dir, input };
}

test('the bundled example embeds node and connection documents outside the SVG', () => {
  const html = render(exampleJson, 'example');
  const data = readerData(html);
  assert.ok(data, 'reader data block missing');
  assert.deepEqual(Object.keys(data.nodes).sort(), ['chat', 'gateway', 'store', 'web']);
  assert.deepEqual(data.nodes.chat.bodies.map((body) => body.title), ['Interface', 'Runbook']);
  assert.match(data.nodes.gateway.bodies[0].html, /<table>/);
  assert.match(data.nodes.chat.bodies[0].html, /<pre class="atlas-md-code"><code class="language-proto"/);
  assert.match(data.nodes.web.bodies[0].html, /<a href="#" data-atlas-node="gateway">API Gateway<\/a>/);
  assert.match(data.nodes.web.bodies[0].html, /<a href="#" data-atlas-relation="web-gateway">/);
  assert.match(data.nodes.chat.bodies[0].html, /<a href="https:\/\/example\.com\/chat\/outbox" target="_blank" rel="noopener noreferrer"/);
  assert.match(data.nodes.chat.bodies[0].html, /<span class="atlas-md-inert-link">the old spec<\/span>/);
  assert.equal(data.relationships['web-gateway'].explanation.startsWith('One long-lived socket'), true);
  assert.equal(data.relationships['web-gateway'].bodies, undefined);
  assert.equal(data.relationships['gateway-chat'].label, 'gRPC');
  assert.equal(data.relationships['gateway-chat'].bodies.length, 1);
  assert.equal(data.labels.read, 'Read full text');
  const svg = svgOf(html);
  assert.doesNotMatch(svg, /Runbook|outbox|heartbeats|atlas-md/);
  assert.match(html, /<style id="archify-atlas-reader-style">/);
  assert.match(html, /<aside class="atlas-reader no-print" id="atlas-reader" hidden/);
  assert.match(html, /<script id="archify-atlas-reader-script">/);
});

test('diagrams without reader documents carry no add-on at all', () => {
  const html = render(path.join(skillRoot, 'examples', 'web-app.architecture.json'), 'plain');
  assert.doesNotMatch(html, /atlas-reader|archify-atlas/);
  const { input } = project('no-docs');
  assert.doesNotMatch(render(input), /atlas-reader|archify-atlas/);
});

test('validate resolves body paths against the original JSON, not its snapshot', () => {
  const { input } = project('validate-ok', (d) => {
    d.components[0].body = 'docs/api.md';
    d.connections[0].body = [{ title: 'Contract', path: 'docs/api.md' }];
    d.connections[0].explanation = 'Pooled connections.';
  });
  const result = validate(input);
  assert.equal(result.status, 0, JSON.stringify(result.receipt).slice(0, 600));
  assert.equal(result.receipt.ok, true);
});

test('deliver renders a staged snapshot and still embeds the documents', () => {
  const { dir, input } = project('deliver-ok', (d) => { d.components[0].body = 'docs/api.md'; });
  const output = path.join(dir, 'out', 'reader.html');
  const result = spawnSync(process.execPath, [cli, 'deliver', 'architecture', input, output, '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`.slice(0, 800));
  const data = readerData(fs.readFileSync(output, 'utf8'));
  assert.match(data.nodes.api.bodies[0].html, /<h3>API<\/h3>/);
});

test('missing, escaping, non-Markdown and dangling body references fail validation with stable codes', () => {
  const missing = project('missing', (d) => { d.components[0].body = 'docs/nope.md'; });
  const r1 = validate(missing.input);
  assert.notEqual(r1.status, 0);
  assert.ok(codes(r1.receipt).includes('reader-docs/body-file-missing'), JSON.stringify(r1.receipt).slice(0, 600));

  const dotdot = project('dotdot', (d) => { d.components[0].body = '../outside.md'; });
  const r2 = validate(dotdot.input);
  assert.notEqual(r2.status, 0, 'a ../ path must be rejected');
  assert.match(JSON.stringify(r2.receipt), /components\/0\/body/);

  for (const bad of ['/etc/passwd.md', 'docs\\api.md', 'docs/./api.md', 'docs/api.txt']) {
    const value = project(`bad-${bad.replace(/[^a-z]/gi, '')}`, (d) => { d.components[0].body = bad; });
    assert.notEqual(validate(value.input).status, 0, `${bad} must be rejected`);
  }

  const outside = path.join(tmp, 'outside-secret.md');
  fs.writeFileSync(outside, '# secret\n');
  const linked = project('symlink-escape', (d) => { d.components[0].body = 'docs/link.md'; });
  fs.symlinkSync(outside, path.join(linked.dir, 'docs', 'link.md'));
  const r3 = validate(linked.input);
  assert.notEqual(r3.status, 0);
  assert.ok(codes(r3.receipt).includes('reader-docs/body-path-escape'), JSON.stringify(r3.receipt).slice(0, 600));

  const directory = project('directory', (d) => { d.components[0].body = 'docs/folder.md'; });
  fs.mkdirSync(path.join(directory.dir, 'docs', 'folder.md'));
  assert.ok(codes(validate(directory.input).receipt).includes('reader-docs/body-not-file'));

  const dangling = project('dangling', (d) => { d.components[0].body = 'docs/api.md'; }, {
    'docs/api.md': 'See [ghost](#node:ghost) and [edge](#relation:nope).\n',
  });
  const r4 = validate(dangling.input);
  assert.notEqual(r4.status, 0);
  assert.deepEqual(codes(r4.receipt).filter((code) => code === 'reader-docs/unknown-link-target').length, 2);
});

test('a connection with reader documents must carry an id', () => {
  const { input } = project('no-id', (d) => {
    delete d.connections[0].id;
    d.connections[0].explanation = 'Needs an id.';
  });
  const result = validate(input);
  assert.notEqual(result.status, 0);
  assert.ok(codes(result.receipt).includes('reader-docs/missing-id'), JSON.stringify(result.receipt).slice(0, 600));
});

test('component and connection sources accept up to eight entries; connection explanation is bounded', () => {
  const base = JSON.parse(fs.readFileSync(exampleJson, 'utf8'));
  const sources = (count) => Array.from({ length: count }, (_, index) => ({ path: `src/file-${index}.js` }));
  const withSources = (target, count) => {
    const diagram = structuredClone(base);
    diagram.meta.repository = { url: 'https://github.com/example/repo', revision: 'a'.repeat(40) };
    if (target === 'component') diagram.components[0].sources = sources(count);
    else diagram.connections[0].sources = sources(count);
    return diagram;
  };
  for (const target of ['component', 'connection']) {
    assert.doesNotThrow(() => validateSchema('architecture', withSources(target, 8)), `${target}: 8 sources`);
    assert.throws(() => validateSchema('architecture', withSources(target, 9)), `${target}: 9 sources`);
  }
  const long = structuredClone(base);
  long.connections[0].explanation = 'x'.repeat(1201);
  assert.throws(() => validateSchema('architecture', long));
  // Other diagram types keep the upstream limit of three.
  const workflow = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'agent-tool-call.workflow.json'), 'utf8'));
  workflow.meta.repository = { url: 'https://github.com/example/repo', revision: 'a'.repeat(40) };
  workflow.nodes[0].sources = sources(4);
  assert.throws(() => validateSchema('workflow', workflow));
});

test('connection sources are verified against the pinned revision and shipped per relationship', () => {
  const { root, input, diagram } = fixture();
  diagram.connections[0].sources = [{ path: 'src/router.js', line: 2, label: 'route()' }];
  diagram.connections[0].explanation = 'Edge traffic enters through the CDN.';
  fs.writeFileSync(input, JSON.stringify(diagram, null, 2));
  const output = path.join(root, 'out.html');
  execFileSync(process.execPath, [cli, 'render', 'architecture', input, output, '--repo-root', root], { stdio: 'pipe' });
  const html = fs.readFileSync(output, 'utf8');
  const evidence = evidencePayload(html);
  const id = diagram.connections[0].id;
  assert.equal(evidence.relationships[id][0].path, 'src/router.js');
  assert.equal(evidence.relationships[id][0].line, 2);
  assert.equal(evidence.referenceCount, 3);
  assert.equal(readerData(html).relationships[id].explanation, 'Edge traffic enters through the CDN.');

  diagram.connections[0].sources = [{ path: 'src/missing.js' }];
  fs.writeFileSync(input, JSON.stringify(diagram, null, 2));
  const failed = spawnSync(process.execPath, [cli, 'validate', 'architecture', input, '--json', '--repo-root', root], { encoding: 'utf8' });
  assert.notEqual(failed.status, 0);
  const receipt = JSON.parse(failed.stdout);
  const diagnostic = receipt.diagnostics.find((entry) => entry.code === 'repository-evidence/file-missing');
  assert.ok(diagnostic, JSON.stringify(receipt).slice(0, 600));
  assert.equal(diagnostic.subject.path, '/connections/0/sources/0/path');
  assert.equal(diagnostic.subject.relationshipId, id);
  assert.ok(git(root, 'rev-parse', 'HEAD'));
});

test('raw HTML and dangerous links in Markdown are escaped or made inert', () => {
  const hostile = [
    '# <script>alert(1)</script>',
    '',
    '<img src=x onerror=alert(1)>',
    '',
    '[js](javascript:alert(1)) [js2](JaVaScRiPt:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=) [vb](vbscript:x)',
    '[quote](https://example.com/"onmouseover="alert(1)) [rel](./x.md) [anchor](#top) [mail](mailto:a@b.c)',
    '![pic](https://tracker.example/pixel.png)',
    '',
    '| a | b |',
    '|---|---|',
    '| <b>x</b> | `</script><script>alert(2)</script>` |',
    '',
    '```html" onload="x',
    '</code></pre><script>alert(3)</script>',
    '```',
  ].join('\n');
  const { html, links } = renderMarkdown(hostile);
  assert.doesNotMatch(html, /<script|<img|<b>|javascript:|vbscript:|data:text|mailto:/i);
  assert.doesNotMatch(html, /<[^>]*\son\w+=/i, 'no event-handler attribute inside any emitted tag');
  assert.doesNotMatch(html, /href="(?!https:\/\/example\.com\/|#")/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<span class="atlas-md-image-alt">pic<\/span>/);
  assert.equal(links.filter((link) => link.kind === 'inert').length, 7);
  assert.equal(classifyLink('https://user:pass@example.com/'), null);
  assert.deepEqual(classifyLink('#node:chat'), { kind: 'node', id: 'chat' });
  assert.equal(classifyLink('#node:bad id'), null);

  // End to end: a hostile body cannot break out of the JSON block.
  const { input } = project('xss', (d) => { d.components[0].body = 'docs/api.md'; }, { 'docs/api.md': hostile });
  const page = render(input);
  const scripts = page.match(/<script\b/g).length;
  const plain = render(project('xss-plain', (d) => { d.components[0].body = 'docs/api.md'; }).input, 'xss-plain');
  assert.equal(scripts, plain.match(/<script\b/g).length, 'hostile Markdown must not add script elements');
  const data = readerData(page);
  assert.doesNotMatch(data.nodes.api.bodies[0].html, /<script|javascript:/i);
});

test('the Markdown subset renders headings, lists, tables, code, quotes and inline marks', () => {
  const { html } = renderMarkdown([
    '## Title',
    '',
    'Text with **bold**, *em*, `code`, ~~old~~ and snake_case_name.',
    '',
    '- one',
    '  - nested',
    '- two',
    '',
    '3. three',
    '4. four',
    '',
    '| L | C | R |',
    '|:--|:-:|--:|',
    '| a | b | c |',
    '',
    '```js',
    'const x = 1 < 2;',
    '```',
    '',
    '> quoted',
    '',
    '---',
  ].join('\n'));
  assert.match(html, /<h4>Title<\/h4>/);
  assert.match(html, /<strong>bold<\/strong>, <em>em<\/em>, <code>code<\/code>, <del>old<\/del> and snake_case_name\./);
  assert.match(html, /<ul><li>one<ul><li>nested<\/li><\/ul><\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<ol start="3"><li>three<\/li><li>four<\/li><\/ol>/);
  assert.match(html, /<th style="text-align:left">L<\/th><th style="text-align:center">C<\/th><th style="text-align:right">R<\/th>/);
  assert.match(html, /<pre class="atlas-md-code"><code class="language-js" data-language="js">const x = 1 &lt; 2;<\/code><\/pre>/);
  assert.match(html, /<blockquote><p>quoted<\/p><\/blockquote><hr>/);
});
