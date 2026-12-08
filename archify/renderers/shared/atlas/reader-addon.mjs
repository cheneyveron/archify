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

const assetsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets');
let cachedAssets = null;

function assets() {
  cachedAssets ??= {
    css: fs.readFileSync(path.join(assetsDir, 'atlas-reader.css'), 'utf8'),
    js: fs.readFileSync(path.join(assetsDir, 'atlas-reader.js'), 'utf8'),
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
  const payload = { ...(documents || { schemaVersion: 1, nodes: {}, relationships: {} }), labels };
  const { css, js } = assets();
  const headIndex = html.indexOf('</head>');
  const bodyIndex = html.lastIndexOf('</body>');
  if (headIndex === -1 || bodyIndex === -1 || bodyIndex < headIndex) {
    throw new Error('reader documents: page is missing </head> or </body>');
  }
  const style = `  <style id="archify-atlas-reader-style">\n${css}  </style>\n`;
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
    '',
  ].join('\n');
  return html.slice(0, headIndex) + style + html.slice(headIndex, bodyIndex) + drawer + html.slice(bodyIndex);
}
