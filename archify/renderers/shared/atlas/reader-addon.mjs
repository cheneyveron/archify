// Fork (atlas phase 1): injects the reader-document add-on into a finished
// page. The upstream template is never edited: a diagram without reader
// documents keeps byte-identical output, and the add-on (one <style>, one JSON
// block, the drawer markup and one classic <script>) is appended only when a
// document authors reader content. Keeping it out of the template also keeps
// this fork's diff away from the generated viewer when merging upstream.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLocale } from '../i18n.mjs';
import { READER_DATA_ID } from './document-bodies.mjs';
import { ATLAS_DATA_ID, ATLAS_DIFF_DATA_ID } from './atlas-context.mjs';

const assetsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets');
let cachedAssets = null;

function assets() {
  cachedAssets ??= {
    css: fs.readFileSync(path.join(assetsDir, 'atlas-reader.css'), 'utf8'),
    js: fs.readFileSync(path.join(assetsDir, 'atlas-reader.js'), 'utf8'),
    atlasCss: fs.readFileSync(path.join(assetsDir, 'atlas-facets.css'), 'utf8'),
    atlasJs: fs.readFileSync(path.join(assetsDir, 'atlas-facets.js'), 'utf8'),
    statusCss: fs.readFileSync(path.join(assetsDir, 'atlas-status.css'), 'utf8'),
    statusJs: fs.readFileSync(path.join(assetsDir, 'atlas-status.js'), 'utf8'),
  };
  return cachedAssets;
}

// Fork (atlas diff): read only when a page carries a diff payload.
let cachedDiffAssets = null;
function diffAssets() {
  cachedDiffAssets ??= {
    css: fs.readFileSync(path.join(assetsDir, 'atlas-diff.css'), 'utf8'),
    js: fs.readFileSync(path.join(assetsDir, 'atlas-diff.js'), 'utf8'),
  };
  return cachedDiffAssets;
}

const LABELS = {
  en: {
    read: 'Read full text', readAria: 'Read the full document for {label}', close: 'Close reader',
    relationship: 'Relationship', node: 'Component', verified: 'Verified sources', sections: 'Sections',
  },
  'zh-CN': {
    read: '阅读全文', readAria: '阅读 {label} 的完整文档', close: '关闭阅读器',
    relationship: '连线', node: '组件', verified: '已核对的源码', sections: '章节',
  },
  'zh-TW': {
    read: '閱讀全文', readAria: '閱讀 {label} 的完整文件', close: '關閉閱讀器',
    relationship: '連線', node: '元件', verified: '已核對的原始碼', sections: '章節',
  },
};

// Fork (atlas phase 2): facet switcher and "other facets" Passport block.
const ATLAS_LABELS = {
  en: {
    facets: 'Facets', diagrams: 'Diagrams in this facet', otherFacets: 'Other facets', sameEntity: 'Same entity',
    here: 'on this page', notDrawn: 'not drawn', entry: 'entry',
    indirect: 'indirect', via: 'via', more: '{n} more', alsoFrom: 'Also reachable from {label}',
  },
  'zh-CN': {
    facets: '侧面', diagrams: '本侧面的图', otherFacets: '其它侧面', sameEntity: '同一实体',
    here: '本页', notDrawn: '未出现在任何图中', entry: '入口',
    indirect: '间接相关', via: '经由', more: '另外 {n} 项', alsoFrom: '同样从「{label}」可达',
  },
  'zh-TW': {
    facets: '側面', diagrams: '本側面的圖', otherFacets: '其它側面', sameEntity: '同一實體',
    here: '本頁', notDrawn: '未出現在任何圖中', entry: '入口',
    indirect: '間接相關', via: '經由', more: '另外 {n} 項', alsoFrom: '同樣從「{label}」可達',
  },
};

// Fork (atlas diff): change review labels (pages and the changes.html overview).
const DIFF_LABELS = {
  en: {
    changes: 'Changes', changesTitle: 'All changes since the baseline', added: 'Added', modified: 'Modified', removed: 'Removed', renamed: 'Renamed', layout: 'Layout only', moved: 'Moved',
    thisDiagram: 'Changes in this diagram', diagramAdded: 'New diagram', noChanges: 'No changes in this diagram', thisChange: 'This change',
    renamedFrom: 'was {id}', before: 'Before', after: 'Now', notDrawn: 'removed — not drawn on this page', openAll: 'All changes',
    components: 'Nodes', connections: 'Connections', boundaries: 'Boundaries', bodies: 'Documents', diagram: 'Diagram',
    viewDiff: 'Changes', viewCurrent: 'Current', bodyAdded: 'New document', bodyRenamed: 'Moved from {path}', bodyUnchanged: 'Text unchanged', bodyRemoved: 'Removed document',
    base: 'Base', head: 'Head', manifest: 'Manifest', facet: 'Facet', relation: 'Relation', relationKind: 'Relation kind', setting: 'Setting', files: 'Other files', dirty: '+ uncommitted changes', none: 'No changes', firstIntroduction: 'The baseline has no atlas: everything is new.',
    fold: '… {n} unchanged lines', fieldAdded: 'added', fieldRemoved: 'removed', empty: '(none)',
    fields: { id: 'ID', label: 'Label', sublabel: 'Sublabel', type: 'Type', tag: 'Tag', icon: 'Icon', brand: 'Brand', explanation: 'Explanation', href: 'Link', drilldowns: 'Drill-downs', entity: 'Entity', status: 'Status', since: 'Since', sources: 'Sources', body: 'Document files', bodyContent: 'Document text', emphasis: 'Emphasis', change: 'Change mark', from: 'From', to: 'To', variant: 'Line style', wraps: 'Members', title: 'Title', subtitle: 'Subtitle', note: 'Note', inverse_label: 'Inverse label', description: 'Description', diagrams: 'Diagrams', entry: 'Entry' },
  },
  'zh-CN': {
    changes: '变化', changesTitle: '与基线相比的全部变化', added: '新增', modified: '已修改', removed: '已删除', renamed: '改名', layout: '仅布局', moved: '移动',
    thisDiagram: '本图变化', diagramAdded: '本图为新增', noChanges: '本图无变化', thisChange: '本次变化',
    renamedFrom: '原 id：{id}', before: '之前', after: '现在', notDrawn: '已删除（本页未画出）', openAll: '全部变化',
    components: '节点', connections: '连线', boundaries: '边界', bodies: '正文', diagram: '图',
    viewDiff: '变化', viewCurrent: '现在', bodyAdded: '新增正文', bodyRenamed: '移自 {path}', bodyUnchanged: '正文内容未变', bodyRemoved: '已删除的正文',
    base: '基线', head: '头部', manifest: '清单', facet: '侧面', relation: '关系', relationKind: '关系类型', setting: '清单字段', files: '其它文件', dirty: '含未提交改动', none: '无变化', firstIntroduction: '基线里还没有图集：全部视为新增。',
    fold: '… {n} 行未变', fieldAdded: '新增', fieldRemoved: '删除', empty: '（无）',
    fields: { id: 'ID', label: '名称', sublabel: '副标题', type: '类型', tag: '标签', icon: '图标', brand: '品牌标', explanation: '说明', href: '链接', drilldowns: '下钻', entity: '实体', status: '状态', since: '起始时间', sources: '源码引用', body: '正文文件', bodyContent: '正文内容', emphasis: '强调', change: '变更标记', from: '起点', to: '终点', variant: '线型', wraps: '包含节点', title: '标题', subtitle: '副标题', note: '备注', inverse_label: '反向名称', description: '描述', diagrams: '图', entry: '入口' },
  },
  'zh-TW': {
    changes: '變化', changesTitle: '與基線相比的全部變化', added: '新增', modified: '已修改', removed: '已刪除', renamed: '改名', layout: '僅佈局', moved: '移動',
    thisDiagram: '本圖變化', diagramAdded: '本圖為新增', noChanges: '本圖無變化', thisChange: '本次變化',
    renamedFrom: '原 id：{id}', before: '之前', after: '現在', notDrawn: '已刪除（本頁未畫出）', openAll: '全部變化',
    components: '節點', connections: '連線', boundaries: '邊界', bodies: '正文', diagram: '圖',
    viewDiff: '變化', viewCurrent: '現在', bodyAdded: '新增正文', bodyRenamed: '移自 {path}', bodyUnchanged: '正文內容未變', bodyRemoved: '已刪除的正文',
    base: '基線', head: '頭部', manifest: '清單', facet: '側面', relation: '關係', relationKind: '關係類型', setting: '清單欄位', files: '其它檔案', dirty: '含未提交改動', none: '無變化', firstIntroduction: '基線裡還沒有圖集：全部視為新增。',
    fold: '… {n} 行未變', fieldAdded: '新增', fieldRemoved: '刪除', empty: '（無）',
    fields: { id: 'ID', label: '名稱', sublabel: '副標題', type: '類型', tag: '標籤', icon: '圖示', brand: '品牌標', explanation: '說明', href: '連結', drilldowns: '下鑽', entity: '實體', status: '狀態', since: '起始時間', sources: '原始碼引用', body: '正文檔案', bodyContent: '正文內容', emphasis: '強調', change: '變更標記', from: '起點', to: '終點', variant: '線型', wraps: '包含節點', title: '標題', subtitle: '副標題', note: '備註', inverse_label: '反向名稱', description: '描述', diagrams: '圖', entry: '入口' },
  },
};

export function diffLabels(locale) {
  return DIFF_LABELS[localeKey(locale)];
}

// Fork (atlas phase 3): lifecycle status.
export const STATUS_DATA_ID = 'archify-atlas-status-data';
const STATUS_LABELS = {
  en: { legend: 'Status', retired: 'Retired', planned: 'Planned', live: 'Live', since: 'since {date}', relationship: 'Connection' },
  'zh-CN': { legend: '状态', retired: '已退役', planned: '计划中', live: '在用', since: '自 {date}', relationship: '连线' },
  'zh-TW': { legend: '狀態', retired: '已退役', planned: '計畫中', live: '使用中', since: '自 {date}', relationship: '連線' },
};

/**
 * Status payload for an architecture diagram, or null when no component or
 * connection authors `status` / `since` (the page then stays byte-identical).
 */
export function statusPayload(diagramType, diagram) {
  if (diagramType !== 'architecture' || !diagram) return null;
  const pick = (item) => ({
    status: ['retired', 'planned'].includes(item.status) ? item.status : 'live',
    ...(typeof item.since === 'string' ? { since: item.since } : {}),
  });
  const authored = (item) => item && (item.status !== undefined || item.since !== undefined);
  const nodes = {};
  const relationships = [];
  const counts = { retired: 0, planned: 0 };
  for (const component of Array.isArray(diagram.components) ? diagram.components : []) {
    if (!authored(component) || typeof component.id !== 'string') continue;
    nodes[component.id] = pick(component);
    if (counts[nodes[component.id].status] !== undefined) counts[nodes[component.id].status] += 1;
  }
  for (const connection of Array.isArray(diagram.connections) ? diagram.connections : []) {
    if (!authored(connection)) continue;
    const record = {
      ...(typeof connection.id === 'string' ? { id: connection.id } : {}),
      from: connection.from,
      to: connection.to,
      ...(!connection.id && connection.label ? { label: connection.label } : {}),
      ...pick(connection),
    };
    relationships.push(record);
    if (counts[record.status] !== undefined) counts[record.status] += 1;
  }
  if (!Object.keys(nodes).length && !relationships.length) return null;
  return { schemaVersion: 1, nodes, relationships, counts };
}

function localeKey(locale) {
  const resolved = resolveLocale(locale);
  if (LABELS[resolved]) return resolved;
  const lower = String(locale || '').toLowerCase();
  return lower.startsWith('zh-t') || lower === 'zh-hk' || lower === 'zh-mo' ? 'zh-TW' : lower.startsWith('zh') ? 'zh-CN' : 'en';
}

export function atlasLabels(locale) {
  return ATLAS_LABELS[localeKey(locale)];
}

export function readerLabels(locale) {
  const resolved = resolveLocale(locale);
  return LABELS[resolved] || LABELS[String(locale || '').toLowerCase().startsWith('zh-t') ? 'zh-TW' : String(locale || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'];
}

function serializeScriptJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll(' ', '\\u2028')
    .replaceAll(' ', '\\u2029');
}

const escapeAttribute = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** True when a diagram needs the add-on even without Markdown bodies. */
export function needsReaderAddon(diagramType, diagram, documents) {
  if (documents) return true;
  if (diagramType !== 'architecture') return false;
  const wide = (items) => Array.isArray(items) && items.some((item) => Array.isArray(item?.sources) && item.sources.length > 3);
  return wide(diagram?.components) || wide(diagram?.connections);
}

/**
 * Returns `html` with the add-on injected, or `html` unchanged when there is
 * nothing to add. `documents` is the payload from loadReaderDocuments().
 */
export function injectReaderAddon(html, { documents, locale, force = false, status = null }) {
  if (!documents && !force && !status) return html;
  if (!documents && !force) return injectStatusAddon(html, { status, locale });
  return injectStatusAddon(injectReader(html, { documents, locale }), { status, locale });
}

function injectStatusAddon(html, { status, locale }) {
  if (!status) return html;
  const { statusCss, statusJs } = assets();
  const headIndex = html.indexOf('</head>');
  const bodyIndex = html.lastIndexOf('</body>');
  if (headIndex === -1 || bodyIndex === -1 || bodyIndex < headIndex) throw new Error('atlas status: page is missing </head> or </body>');
  const style = `  <style id="archify-atlas-status-style">\n${statusCss}  </style>\n`;
  const script = [
    `  <script id="${STATUS_DATA_ID}" type="application/json">${serializeScriptJson({ ...status, labels: STATUS_LABELS[localeKey(locale)] })}</script>`,
    `  <script id="archify-atlas-status-script">\n${statusJs}  </script>`,
    '',
  ].join('\n');
  return html.slice(0, headIndex) + style + html.slice(headIndex, bodyIndex) + script + html.slice(bodyIndex);
}

function injectReader(html, { documents, locale }) {
  const labels = readerLabels(locale);
  const { atlas = null, diff = null, ...readerDocuments } = documents || { schemaVersion: 1, nodes: {}, relationships: {} };
  const payload = { ...readerDocuments, labels };
  const { css, js, atlasCss, atlasJs } = assets();
  const headIndex = html.indexOf('</head>');
  const bodyIndex = html.lastIndexOf('</body>');
  if (headIndex === -1 || bodyIndex === -1 || bodyIndex < headIndex) {
    throw new Error('reader documents: page is missing </head> or </body>');
  }
  const style = `  <style id="archify-atlas-reader-style">\n${css}  </style>\n`
    + (atlas ? `  <style id="archify-atlas-facets-style">\n${atlasCss}  </style>\n` : '')
    + (diff ? `  <style id="archify-atlas-diff-style">\n${diffAssets().css}  </style>\n` : '');
  const drawer = [
    `  <script id="${READER_DATA_ID}" type="application/json">${serializeScriptJson(payload)}</script>`,
    '  <aside class="atlas-reader no-print" id="atlas-reader" hidden role="dialog" aria-modal="false" aria-labelledby="atlas-reader-title">',
    '    <header class="atlas-reader-head">',
    '      <div><span class="atlas-reader-eyebrow" id="atlas-reader-eyebrow"></span><h2 class="atlas-reader-title" id="atlas-reader-title"></h2></div>',
    `      <button class="atlas-reader-close" id="atlas-reader-close" type="button" aria-label="${escapeAttribute(labels.close)}" title="${escapeAttribute(labels.close)}">&#215;</button>`,
    '    </header>',
    `    <nav class="atlas-reader-toc" id="atlas-reader-toc" hidden aria-label="${escapeAttribute(labels.sections)}"></nav>`,
    '    <div class="atlas-reader-body" id="atlas-reader-body" tabindex="0" aria-labelledby="atlas-reader-title"></div>',
    '  </aside>',
    `  <script id="archify-atlas-reader-script">\n${js}  </script>`,
    ...(atlas ? [
      `  <script id="${ATLAS_DATA_ID}" type="application/json">${serializeScriptJson({ ...atlas, labels: atlasLabels(locale) })}</script>`,
      `  <script id="archify-atlas-facets-script">\n${atlasJs}  </script>`,
    ] : []),
    ...(diff ? [
      `  <script id="${ATLAS_DIFF_DATA_ID}" type="application/json">${serializeScriptJson({ ...diff, labels: diffLabels(locale) })}</script>`,
      `  <script id="archify-atlas-diff-script">\n${diffAssets().js}  </script>`,
    ] : []),
    '',
  ].join('\n');
  return html.slice(0, headIndex) + style + html.slice(headIndex, bodyIndex) + drawer + html.slice(bodyIndex);
}
