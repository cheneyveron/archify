// Fork (atlas diff): changes.html — the overview page of `archify atlas diff`.
// A standalone, self-contained page (no script dependency other than a tiny
// theme toggle): base / head, totals, manifest changes, then facet → diagram →
// item lists whose entries deep-link into the annotated pages. Every authored
// string goes through escapeHtml; removed documents embed the Markdown
// renderer's already-escaped HTML.

import { escapeHtml } from '../renderers/shared/atlas/markdown.mjs';
import { bodyAnchor, bodyHref, itemHref } from './diff-links.mjs';

const esc = escapeHtml;
const KIND_COLLECTIONS = [['component', 'components'], ['connection', 'connections'], ['boundary', 'boundaries']];

function pill(change, labels) {
  const text = labels[change] || change;
  return `<span class="pill pill-${esc(change)}">${esc(text)}</span>`;
}

function fieldNames(fields, labels) {
  return fields.map((field) => labels.fields[field.field] || field.field);
}

function shortValue(value) {
  if (value === null || value === undefined) return '∅';
  const text = String(value);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

function fieldSummary(fields, labels) {
  const parts = [];
  for (const field of fields) {
    const name = esc(labels.fields[field.field] || field.field);
    if (field.added || field.removed) {
      const bits = [];
      if (field.added?.length) bits.push(`<ins>+${field.added.length}</ins>`);
      if (field.removed?.length) bits.push(`<del>−${field.removed.length}</del>`);
      parts.push(`${name} ${bits.join(' ')}`);
    } else if (field.changed) {
      parts.push(name);
    } else if (field.ops) {
      parts.push(name);
    } else if ('before' in field) {
      parts.push(`${name}: <del>${esc(shortValue(field.before))}</del> → <ins>${esc(shortValue(field.after))}</ins>`);
    } else parts.push(name);
  }
  return parts.join(' · ');
}

function itemLabel(item, labels, diagramNodes) {
  if (item.kind === 'connection') {
    const name = (id) => diagramNodes.get(id) || id;
    return `${esc(name(item.from))} → ${esc(name(item.to))}${item.label ? ` <span class="muted">· ${esc(item.label)}</span>` : ''}`;
  }
  return esc(item.label || item.id);
}

function bodyLine(body, diagram, page, labels) {
  const href = bodyHref(page, body, diagram.id);
  const counts = body.added !== undefined || body.removed !== undefined
    ? ` <small class="muted">${body.added ? `<ins>+${body.added}</ins> ` : ''}${body.removed ? `<del>−${body.removed}</del>` : ''}</small>` : '';
  const moved = body.fromPath ? ` <small class="muted">${esc(labels.bodyRenamed.replace('{path}', body.fromPath))}</small>` : '';
  if (body.change === 'removed' || body.detached) {
    const anchor = bodyAnchor(diagram.id, body.file || body.path);
    return `<li class="body"><details id="${esc(anchor)}"><summary>${pill('removed', labels)}<span class="kind">${esc(labels.bodies)}</span><code>${esc(body.path)}</code>${counts}</summary><div class="atlas-md removed-body">${body.baseHtml || ''}</div></details></li>`;
  }
  return `<li class="body"><a href="${esc(href)}">${pill(body.change, labels)}<span class="kind">${esc(labels.bodies)}</span><code>${esc(body.path)}</code></a>${counts}${moved}</li>`;
}

function diagramSection(diagram, atlas, labels, annotation) {
  const page = diagram.status === 'removed' ? null : diagram.page;
  const entry = atlas.diagrams.find((candidate) => candidate.id === diagram.id);
  const nodes = new Map();
  for (const component of Array.isArray(entry?.diagram?.components) ? entry.diagram.components : []) if (component?.id) nodes.set(component.id, String(component.label || component.id));
  for (const item of diagram.components) if (!nodes.has(item.id)) nodes.set(item.id, item.label);
  const status = diagram.status === 'added' ? pill('added', labels) : diagram.status === 'removed' ? pill('removed', labels) : '';
  const title = page ? `<a href="${esc(page)}">${esc(diagram.title)}</a>` : esc(diagram.title);
  const rows = [];
  if (diagram.meta.length) rows.push(`<li><div class="row">${pill('modified', labels)}<span class="kind">${esc(labels.diagram)}</span><span>${fieldSummary(diagram.meta, labels)}</span></div></li>`);
  const layoutOnly = [];
  const bodiesShown = new Set();
  for (const [kind, collection] of KIND_COLLECTIONS) {
    for (const item of diagram[collection]) {
      if (item.change === 'layout') { layoutOnly.push(item); continue; }
      const href = page ? itemHref(page, item) : null;
      const label = itemLabel(item, labels, nodes);
      const head = href
        ? `<a class="row" href="${esc(href)}">${pill(item.change, labels)}<span class="kind">${esc(labels[collection])}</span><strong>${label}</strong>${item.id && kind !== 'boundary' ? `<code>${esc(item.id)}</code>` : ''}</a>`
        : `<div class="row">${pill(item.change, labels)}<span class="kind">${esc(labels[collection])}</span><strong>${label}</strong>${item.id && kind !== 'boundary' ? `<code>${esc(item.id)}</code>` : ''}</div>`;
      const renamed = item.renamedFrom ? `<small class="muted">${esc(labels.renamedFrom.replace('{id}', item.renamedFrom))}</small>` : '';
      const fields = item.fields.filter((field) => field.field !== 'id' && field.field !== 'bodyContent');
      const summary = item.change === 'modified' && fields.length ? `<div class="fields">${fieldSummary(fields, labels)}</div>` : '';
      const bodies = diagram.bodies.filter((body) => body.ownerKind === kind && body.ownerId === item.id);
      bodies.forEach((body) => bodiesShown.add(body));
      const bodyList = bodies.length ? `<ul class="bodies">${bodies.map((body) => bodyLine(body, diagram, page, labels)).join('')}</ul>` : '';
      rows.push(`<li class="item item-${esc(item.change)}">${head}${renamed}${summary}${bodyList}</li>`);
    }
  }
  const strayBodies = diagram.bodies.filter((body) => !bodiesShown.has(body));
  if (strayBodies.length) rows.push(`<li><ul class="bodies">${strayBodies.map((body) => bodyLine(body, diagram, page, labels)).join('')}</ul></li>`);
  const layout = layoutOnly.length
    ? `<p class="muted layout">${esc(labels.layout)}: ${layoutOnly.map((item) => esc(item.label || item.id)).join('、')}</p>` : '';
  const mode = annotation?.[diagram.id] && annotation[diagram.id] !== 'ghosts' && diagram.status === 'changed' && [...diagram.components, ...diagram.connections].some((item) => item.change === 'removed')
    ? `<p class="muted">${esc(labels.notDrawn)}</p>` : '';
  return `<article class="diagram" id="diagram-${esc(diagram.id)}"><h3>${title} ${status}</h3>${mode}<ul class="items">${rows.join('')}</ul>${layout}</article>`;
}

function manifestSection(model, labels, atlas) {
  const m = model.manifest;
  const rows = [];
  const facetLabel = (id) => atlas.facets.find((facet) => facet.id === id)?.label || id;
  for (const facet of m.facets) rows.push(`<li><div class="row">${pill(facet.change, labels)}<span class="kind">${esc(labels.facet)}</span><strong>${esc(facet.label || facet.id)}</strong><code>${esc(facet.id)}</code></div>${facet.fields.length ? `<div class="fields">${fieldSummary(facet.fields, labels)}</div>` : ''}</li>`);
  for (const diagram of m.diagrams) {
    const extra = diagram.fromFacet ? ` <small class="muted">${esc(facetLabel(diagram.fromFacet))} → ${esc(facetLabel(diagram.facet))}</small>` : diagram.fromPath ? ` <small class="muted">${esc(diagram.fromPath)} → ${esc(diagram.path)}</small>` : diagram.path ? ` <small class="muted">${esc(diagram.path)}</small>` : '';
    const target = diagram.change === 'removed' ? `#diagram-${diagram.id}` : `${diagram.id}.html`;
    rows.push(`<li><a class="row" href="${esc(target)}">${pill(diagram.change, labels)}<span class="kind">${esc(labels.diagram)}</span><strong>${esc(diagram.label)}</strong><code>${esc(diagram.id)}</code></a>${extra}</li>`);
  }
  for (const relation of m.relations) {
    rows.push(`<li><div class="row">${pill(relation.change, labels)}<span class="kind">${esc(labels.relation)}</span><code>${esc(relation.from)}</code> <strong>${esc(relation.relationKind)}</strong> <code>${esc(relation.to)}</code></div>${relation.fields.length ? `<div class="fields">${fieldSummary(relation.fields, labels)}</div>` : ''}</li>`);
  }
  for (const kind of m.relationKinds) rows.push(`<li><div class="row">${pill(kind.change, labels)}<span class="kind">${esc(labels.relationKind)}</span><strong>${esc(kind.label || kind.id)}</strong><code>${esc(kind.id)}</code></div>${kind.fields.length ? `<div class="fields">${fieldSummary(kind.fields, labels)}</div>` : ''}</li>`);
  for (const field of [...m.meta, ...m.other]) rows.push(`<li><div class="row">${pill('modified', labels)}<span class="kind">${esc(labels.setting)}</span><span>${fieldSummary([field], labels)}</span></div></li>`);
  if (!rows.length) return '';
  return `<section id="manifest"><h2>${esc(labels.manifest)}</h2><ul class="items">${rows.join('')}</ul></section>`;
}

function revisionLine(label, info, extra = '') {
  if (!info?.short) return `<div class="rev"><span class="rev-label">${esc(label)}</span><span class="muted">—</span>${extra}</div>`;
  const date = info.date ? info.date.slice(0, 16).replace('T', ' ') : '';
  return `<div class="rev"><span class="rev-label">${esc(label)}</span><code>${esc(info.short)}</code> <span>${esc(info.subject)}</span>${date ? ` <span class="muted">· ${esc(date)}</span>` : ''}${extra}</div>`;
}

const PAGE_CSS = `
:root{color-scheme:dark;--bg:#020617;--panel:#0f172a;--line:#1e293b;--text:#f1f5f9;--muted:#94a3b8;--accent:#38bdf8;--add:#34d399;--mod:#fbbf24;--del:#fb7185;--move:#7dd3fc;--add-bg:rgba(52,211,153,.12);--del-bg:rgba(251,113,133,.12);--mod-bg:rgba(251,191,36,.12)}
[data-theme="light"]{color-scheme:light;--bg:#f4f5f7;--panel:#fff;--line:#e2e8f0;--text:#111827;--muted:#5b6474;--accent:#0369a1;--add:#047857;--mod:#b45309;--del:#be123c;--move:#0369a1;--add-bg:rgba(5,150,105,.1);--del-bg:rgba(225,29,72,.08);--mod-bg:rgba(217,119,6,.1)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}
main{max-width:64rem;margin:0 auto;padding:1.25rem 1rem 4rem}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
code{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:color-mix(in srgb,var(--line) 70%,transparent);padding:.05rem .35rem;border-radius:.3rem;overflow-wrap:anywhere}
.top{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
.top a.back{font-weight:600}
button.theme{font:inherit;font-size:12px;color:var(--muted);background:var(--panel);border:1px solid var(--line);border-radius:.45rem;padding:.25rem .6rem;cursor:pointer}
h1{font-size:1.5rem;margin:.9rem 0 .5rem}
h2{font-size:1.1rem;margin:2rem 0 .6rem;padding-bottom:.35rem;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:.5rem}
h3{font-size:1rem;margin:0 0 .5rem;display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.revs{display:grid;gap:.25rem;padding:.75rem .9rem;background:var(--panel);border:1px solid var(--line);border-radius:.6rem}
.rev{overflow-wrap:anywhere}.rev-label{display:inline-block;min-width:3.2rem;color:var(--muted);font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
.dirty{margin-left:.4rem;color:var(--mod);font-weight:600;font-size:12px}
.totals{display:flex;flex-wrap:wrap;gap:.5rem;margin:.9rem 0}
.total{background:var(--panel);border:1px solid var(--line);border-radius:.6rem;padding:.45rem .75rem;min-width:6.5rem}
.total strong{display:block;font-size:1.25rem;line-height:1.2}.total span{color:var(--muted);font-size:12px}
.total.add strong{color:var(--add)}.total.mod strong{color:var(--mod)}.total.del strong{color:var(--del)}
.empty{font-size:1.1rem;padding:1.5rem;text-align:center;background:var(--panel);border:1px dashed var(--line);border-radius:.6rem}
.count{font-size:12px;font-weight:700;color:var(--bg);background:var(--mod);border-radius:999px;padding:0 .45rem}
.diagram{background:var(--panel);border:1px solid var(--line);border-radius:.6rem;padding:.8rem .9rem;margin:.6rem 0}
ul.items,ul.bodies{list-style:none;margin:0;padding:0}
ul.items>li{padding:.4rem 0;border-top:1px solid color-mix(in srgb,var(--line) 70%,transparent)}
ul.items>li:first-child{border-top:0}
ul.bodies{margin:.25rem 0 0 1.25rem;display:grid;gap:.2rem}
.row{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap;color:var(--text)}
a.row:hover strong{text-decoration:underline}
.kind{color:var(--muted);font-size:11px;font-weight:700;letter-spacing:.03em}
.fields{color:var(--muted);font-size:12.5px;margin:.15rem 0 0 .2rem;overflow-wrap:anywhere}
.muted{color:var(--muted)}small{font-size:12px}
ins{color:var(--add);text-decoration:none;background:var(--add-bg);border-radius:.2rem;padding:0 .15rem}
del{color:var(--del);background:var(--del-bg);border-radius:.2rem;padding:0 .15rem}
.pill{display:inline-block;font-size:11px;font-weight:700;border-radius:.3rem;padding:.05rem .4rem;border:1px solid currentColor;white-space:nowrap}
.pill-added{color:var(--add);background:var(--add-bg)}.pill-modified{color:var(--mod);background:var(--mod-bg)}.pill-removed{color:var(--del);background:var(--del-bg)}
.pill-renamed,.pill-moved{color:var(--move)}.pill-layout{color:var(--muted)}
li.body details summary{cursor:pointer;display:flex;align-items:center;gap:.45rem;flex-wrap:wrap}
.removed-body{margin:.5rem 0 .25rem;padding:.6rem .8rem;border-left:3px solid var(--del);background:var(--del-bg);border-radius:.3rem;overflow-x:auto}
.atlas-md{font-size:13.5px}.atlas-md pre{overflow-x:auto;background:color-mix(in srgb,var(--line) 60%,transparent);padding:.5rem;border-radius:.35rem}
.atlas-md table{border-collapse:collapse}.atlas-md td,.atlas-md th{border:1px solid var(--line);padding:.2rem .45rem}.atlas-md .atlas-md-table{overflow-x:auto}
footer{margin-top:2.5rem;color:var(--muted);font-size:12px}
section:target,article:target,details:target{outline:2px solid var(--accent);outline-offset:4px;border-radius:.5rem}
@media (max-width:760px){main{padding:.9rem .75rem 3rem}.total{min-width:calc(50% - .25rem)}h1{font-size:1.3rem}}
`;

const THEME_SCRIPT = `(function(){var t=null;try{t=new URLSearchParams(location.search).get('theme')}catch(_){}if(t!=='light'&&t!=='dark'){try{t=localStorage.getItem('archify-theme')}catch(_){}}if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.setAttribute('data-theme',t)})();`;
const TOGGLE_SCRIPT = `(function(){var b=document.getElementById('theme-toggle');if(!b)return;b.addEventListener('click',function(){var n=document.documentElement.getAttribute('data-theme')==='light'?'dark':'light';document.documentElement.setAttribute('data-theme',n);try{localStorage.setItem('archify-theme',n)}catch(_){}});var h=location.hash.slice(1);if(h){var e=document.getElementById(h);if(e&&e.tagName==='DETAILS')e.open=true}})();`;

export function renderChangesPage({ atlas, model, payload, labels, annotation, locale }) {
  const title = atlas.manifest.meta.title;
  const counts = payload.counts;
  const sum = (key) => ['components', 'connections', 'boundaries'].reduce((total, collection) => total + (counts[collection][key] || 0), 0);
  const totals = [
    ['add', sum('added'), labels.added],
    ['mod', sum('modified'), labels.modified],
    ['del', sum('removed'), labels.removed],
    ['', counts.bodies.added + counts.bodies.modified + counts.bodies.removed + counts.bodies.renamed, labels.bodies],
  ];
  const first = atlas.diagrams[0];
  const back = first ? `<a class="back" href="${esc(first.page)}">← ${esc(title)}</a>` : `<span>${esc(title)}</span>`;
  const sections = [];
  const manifest = manifestSection(model, labels, atlas);
  if (manifest) sections.push(manifest);
  const facetOrder = [...atlas.facets.map((facet) => facet.id)];
  for (const diagram of model.diagrams) if (!facetOrder.includes(diagram.facet)) facetOrder.push(diagram.facet);
  for (const facetId of facetOrder) {
    const facet = atlas.facets.find((candidate) => candidate.id === facetId);
    const diagrams = model.diagrams.filter((diagram) => diagram.facet === facetId && diagram.status !== 'unchanged');
    if (!diagrams.length) continue;
    const count = payload.facets[facetId] || 0;
    sections.push(`<section id="facet-${esc(facetId)}"><h2>${esc(facet?.label || facetId)}${count ? ` <span class="count">${count}</span>` : ''}</h2>${diagrams.map((diagram) => diagramSection(diagram, atlas, labels, annotation)).join('')}</section>`);
  }
  if (payload.otherFiles.length) {
    sections.push(`<section id="files"><h2>${esc(labels.files)}</h2><ul class="items">${payload.otherFiles.map((file) => `<li><div class="row">${pill(file.change, labels)}<code>${esc(file.path)}</code></div></li>`).join('')}</ul></section>`);
  }
  const empty = payload.changed ? '' : `<p class="empty">${esc(labels.none || 'No changes')}</p>`;
  const intro = payload.firstIntroduction ? `<p class="muted">${esc(labels.firstIntroduction || '')}</p>` : '';
  const dirty = payload.head.dirty ? `<span class="dirty">${esc(labels.dirty || '+ uncommitted changes')}</span>` : '';
  return `<!DOCTYPE html>
<html lang="${esc(locale || 'en')}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(labels.changes)} · ${esc(title)}</title>
<script>${THEME_SCRIPT}</script>
<style>${PAGE_CSS}</style>
</head>
<body>
<main>
<div class="top">${back}<button class="theme" id="theme-toggle" type="button">◐</button></div>
<h1>${esc(labels.changesTitle)}</h1>
<div class="revs">${revisionLine(labels.base || 'base', payload.base)}${revisionLine(labels.head || 'head', payload.head, dirty)}</div>
${intro}<div class="totals">${totals.map(([tone, value, text]) => `<div class="total ${tone}"><strong>${value}</strong><span>${esc(text)}</span></div>`).join('')}</div>
${empty}${sections.join('\n')}
<footer>archify atlas diff · <a href="atlas-diff.json">atlas-diff.json</a></footer>
</main>
<script>${TOGGLE_SCRIPT}</script>
</body>
</html>
`;
}

