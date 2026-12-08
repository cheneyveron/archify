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
import { ATLAS_DATA_ID } from './atlas-context.mjs';

const assetsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets');
let cachedAssets = null;

function assets() {
  cachedAssets ??= {
    css: fs.readFileSync(path.join(assetsDir, 'atlas-reader.css'), 'utf8'),
    js: fs.readFileSync(path.join(assetsDir, 'atlas-reader.js'), 'utf8'),
    atlasCss: fs.readFileSync(path.join(assetsDir, 'atlas-facets.css'), 'utf8'),
    atlasJs: fs.readFileSync(path.join(assetsDir, 'atlas-facets.js'), 'utf8'),
  };
  return cachedAssets;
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
export function injectReaderAddon(html, { documents, locale, force = false }) {
  if (!documents && !force) return html;
  const labels = readerLabels(locale);
  const { atlas = null, ...readerDocuments } = documents || { schemaVersion: 1, nodes: {}, relationships: {} };
  const payload = { ...readerDocuments, labels };
  const { css, js, atlasCss, atlasJs } = assets();
  const headIndex = html.indexOf('</head>');
  const bodyIndex = html.lastIndexOf('</body>');
  if (headIndex === -1 || bodyIndex === -1 || bodyIndex < headIndex) {
    throw new Error('reader documents: page is missing </head> or </body>');
  }
  const style = `  <style id="archify-atlas-reader-style">\n${css}  </style>\n`
    + (atlas ? `  <style id="archify-atlas-facets-style">\n${atlasCss}  </style>\n` : '');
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
    '',
  ].join('\n');
  return html.slice(0, headIndex) + style + html.slice(headIndex, bodyIndex) + drawer + html.slice(bodyIndex);
}
