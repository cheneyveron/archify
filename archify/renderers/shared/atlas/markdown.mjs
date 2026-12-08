// Fork (atlas phase 1): a small, dependency-free Markdown subset rendered to
// safe HTML at build time. Generated pages stay self-contained: no parser and
// no CDN ship inside the artifact, only this already-escaped HTML.
//
// Supported blocks: ATX headings, paragraphs, unordered/ordered lists (nested
// by indentation), GFM tables with alignment, fenced code blocks, block quotes
// and thematic breaks. Supported inlines: code spans, strong, emphasis,
// strikethrough, links, autolinks and hard line breaks.
//
// Safety contract: every authored character reaches the page through
// escapeHtml. Raw HTML is never interpreted. A link becomes an anchor only for
// http(s) URLs (new tab, no opener/referrer) and for the in-diagram
// `#node:<id>` / `#relation:<id>` conventions, which the caller resolves, and
// (atlas phase 2) for `#node:<diagram>/<id>` / `#entity:<id>` when the caller
// passes a resolveLink() that maps them to a sibling page of the atlas.
// Every other destination (relative files, javascript:, data:, mailto:, page
// anchors) renders as inert text so the page can never carry a broken or
// dangerous link. Images render as their alt text; nothing is fetched.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_-]*$/;
const ENTITY = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const MAX_NESTING = 8;

/** Classifies a link destination. Returns null for every unsupported target. */
export function classifyLink(href) {
  const value = String(href ?? '').trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
      if (/[\u0000- \u007f]/u.test(value)) return null;
      return { kind: 'web', href: url.href };
    } catch {
      return null;
    }
  }
  const node = value.match(/^#node:(.+)$/);
  if (node && IDENTIFIER.test(node[1])) return { kind: 'node', id: node[1] };
  // Fork (atlas phase 2): cross-diagram targets, resolved by the caller
  // against the atlas (see renderers/shared/atlas/atlas-context.mjs).
  const remote = node && node[1].match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\/(.+)$/);
  if (remote && IDENTIFIER.test(remote[2])) return { kind: 'diagram-node', diagram: remote[1], id: remote[2] };
  const entity = value.match(/^#entity:(.+)$/);
  if (entity && ENTITY.test(entity[1])) return { kind: 'entity', entity: entity[1] };
  const relation = value.match(/^#relation:(.+)$/);
  if (relation && IDENTIFIER.test(relation[1])) return { kind: 'relation', id: relation[1] };
  return null;
}

// ---------------------------------------------------------------------------
// Inline parsing

function findClosingBracket(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') { i += 1; continue; }
    if (c === '`') {
      const close = text.indexOf('`', i + 1);
      if (close !== -1) { i = close; continue; }
    }
    if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingParen(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') { i += 1; continue; }
    if (c === '(') depth += 1;
    else if (c === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function linkDestination(raw) {
  let value = raw.trim();
  // Optional title: [text](url "title") — the title is dropped.
  const titled = value.match(/^(\S+)\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/);
  if (titled) value = titled[1];
  if (value.startsWith('<') && value.endsWith('>')) value = value.slice(1, -1);
  return value;
}

function renderLink(innerHtml, href, context) {
  const target = classifyLink(href);
  if (!target) {
    context.links.push({ kind: 'inert', raw: href });
    return `<span class="atlas-md-inert-link">${innerHtml}</span>`;
  }
  if (target.kind === 'diagram-node' || target.kind === 'entity') {
    // Without an atlas resolver (a standalone render) these stay inert text;
    // inside an atlas build an unresolved target is a build error.
    const resolved = context.resolveLink ? context.resolveLink(target) : null;
    context.links.push({ ...target, raw: href, resolved: Boolean(resolved), atlas: Boolean(context.resolveLink) });
    if (!resolved) return `<span class="atlas-md-inert-link">${innerHtml}</span>`;
    if (resolved.local) return `<a href="#" data-atlas-node="${escapeHtml(resolved.id)}">${innerHtml}</a>`;
    return `<a href="${escapeHtml(`${resolved.href}#focus=${encodeURIComponent(resolved.id)}`)}" data-atlas-goto="${escapeHtml(resolved.href)}" data-atlas-goto-node="${escapeHtml(resolved.id)}">${innerHtml}</a>`;
  }
  context.links.push({ ...target, raw: href });
  if (target.kind === 'web') {
    return `<a href="${escapeHtml(target.href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${innerHtml}</a>`;
  }
  const attribute = target.kind === 'node' ? 'data-atlas-node' : 'data-atlas-relation';
  return `<a href="#" ${attribute}="${escapeHtml(target.id)}">${innerHtml}</a>`;
}

function renderInline(text, context, depth = 0) {
  if (depth > MAX_NESTING) return escapeHtml(text);
  let out = '';
  let buffer = '';
  const flush = () => { out += escapeHtml(buffer); buffer = ''; };
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length && /[\\`*_[\]()!<>~#|{}+.-]/.test(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }
    if (c === '\\' && text[i + 1] === '\n') {
      flush();
      out += '<br>';
      i += 2;
      continue;
    }
    if (c === '\n') {
      // Two trailing spaces mark a hard break; otherwise a soft break.
      if (buffer.endsWith('  ')) {
        buffer = buffer.replace(/ +$/, '');
        flush();
        out += '<br>';
      } else {
        buffer = buffer.replace(/ +$/, '');
        buffer += '\n';
      }
      i += 1;
      continue;
    }
    if (c === '`') {
      let ticks = 1;
      while (text[i + ticks] === '`') ticks += 1;
      const fence = '`'.repeat(ticks);
      const close = text.indexOf(fence, i + ticks);
      if (close !== -1) {
        flush();
        let code = text.slice(i + ticks, close).replace(/\n/g, ' ');
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ')) code = code.slice(1, -1);
        out += `<code>${escapeHtml(code)}</code>`;
        i = close + ticks;
        continue;
      }
      buffer += fence;
      i += ticks;
      continue;
    }
    if (c === '<') {
      const auto = text.slice(i).match(/^<(https?:\/\/[^\s<>]+)>/i);
      if (auto) {
        flush();
        out += renderLink(escapeHtml(auto[1]), auto[1], context);
        i += auto[0].length;
        continue;
      }
    }
    if (c === '!' && text[i + 1] === '[') {
      const close = findClosingBracket(text, i + 1);
      if (close !== -1 && text[close + 1] === '(') {
        const end = findClosingParen(text, close + 1);
        if (end !== -1) {
          flush();
          // Images never load: the page stays offline and self-contained.
          const alt = text.slice(i + 2, close);
          out += `<span class="atlas-md-image-alt">${renderInline(alt, context, depth + 1)}</span>`;
          i = end + 1;
          continue;
        }
      }
    }
    if (c === '[') {
      const close = findClosingBracket(text, i);
      if (close !== -1 && text[close + 1] === '(') {
        const end = findClosingParen(text, close + 1);
        if (end !== -1) {
          flush();
          const label = renderInline(text.slice(i + 1, close), context, depth + 1);
          out += renderLink(label, linkDestination(text.slice(close + 2, end)), context);
          i = end + 1;
          continue;
        }
      }
    }
    if (c === '~' && text[i + 1] === '~') {
      const close = text.indexOf('~~', i + 2);
      if (close > i + 2) {
        flush();
        out += `<del>${renderInline(text.slice(i + 2, close), context, depth + 1)}</del>`;
        i = close + 2;
        continue;
      }
    }
    if (c === '*' || c === '_') {
      const double = text[i + 1] === c;
      const marker = double ? c + c : c;
      const opensWord = /\S/.test(text[i + marker.length] || '');
      // Intraword underscores (snake_case) stay literal.
      const intraword = c === '_' && /[\p{L}\p{N}]/u.test(text[i - 1] || '');
      if (opensWord && !intraword) {
        let close = text.indexOf(marker, i + marker.length);
        while (close !== -1) {
          const beforeClose = text[close - 1];
          const afterClose = text[close + marker.length] || '';
          const singleOk = double || text[close + 1] !== c;
          const underscoreOk = c !== '_' || !/[\p{L}\p{N}]/u.test(afterClose);
          if (/\S/.test(beforeClose) && singleOk && underscoreOk && close > i + marker.length - 1) break;
          close = text.indexOf(marker, close + 1);
        }
        if (close !== -1 && close > i + marker.length) {
          flush();
          const tag = double ? 'strong' : 'em';
          out += `<${tag}>${renderInline(text.slice(i + marker.length, close), context, depth + 1)}</${tag}>`;
          i = close + marker.length;
          continue;
        }
      }
    }
    buffer += c;
    i += 1;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Block parsing

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BULLET = /^( *)([-*+])[ \t]+(.*)$/;
const ORDERED = /^( *)(\d{1,9})([.)])[ \t]+(.*)$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const TABLE_DIVIDER = /^ {0,3}\|?(?:[ \t]*:?-+:?[ \t]*\|)+(?:[ \t]*:?-+:?[ \t]*)?\|?[ \t]*$|^ {0,3}\|?[ \t]*:?-+:?[ \t]*\|?[ \t]*$/;

function expandTabs(line) {
  return line.replace(/\t/g, '    ');
}

function splitRow(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
  const cells = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\' && value[i + 1] === '|') { current += '|'; i += 1; continue; }
    if (c === '`') inCode = !inCode;
    if (c === '|' && !inCode) { cells.push(current.trim()); current = ''; continue; }
    current += c;
  }
  cells.push(current.trim());
  return cells;
}

function isBlockStart(line) {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)
    || BULLET.test(line) || ORDERED.test(line);
}

function renderBlocks(lines, context, depth = 0) {
  if (depth > MAX_NESTING) return `<p>${escapeHtml(lines.join('\n'))}</p>`;
  let html = '';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = line.match(FENCE);
    if (fence) {
      const indent = fence[1].length;
      const marker = fence[2];
      const language = fence[3].replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 32);
      const body = [];
      i += 1;
      while (i < lines.length) {
        const closing = lines[i].match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (closing && closing[1][0] === marker[0] && closing[1].length >= marker.length) { i += 1; break; }
        body.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ''));
        i += 1;
      }
      const languageAttribute = language ? ` class="language-${escapeHtml(language)}" data-language="${escapeHtml(language)}"` : '';
      html += `<pre class="atlas-md-code"><code${languageAttribute}>${escapeHtml(body.join('\n'))}</code></pre>`;
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      // Shift authored levels below the reader title (h2): # → h3 … capped at h6.
      const level = Math.min(6, heading[1].length + 2);
      html += `<h${level}>${renderInline((heading[2] || '').trim(), context)}</h${level}>`;
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      html += '<hr>';
      i += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && lines[i].trim()) {
        const quoted = lines[i].match(QUOTE);
        body.push(quoted ? quoted[1] : lines[i]);
        i += 1;
      }
      html += `<blockquote>${renderBlocks(body, context, depth + 1)}</blockquote>`;
      continue;
    }

    const listMatch = line.match(BULLET) || line.match(ORDERED);
    if (listMatch && listMatch[1].length <= 3) {
      const consumed = renderList(lines, i, context, depth);
      html += consumed.html;
      i = consumed.next;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitRow(line);
      const alignments = splitRow(lines[i + 1]).map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
      });
      if (alignments.length === header.length) {
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !isBlockStart(lines[i])) {
          rows.push(splitRow(lines[i]));
          i += 1;
        }
        const cell = (tag, value, index) => {
          const align = alignments[index] ? ` style="text-align:${alignments[index]}"` : '';
          return `<${tag}${align}>${renderInline(value ?? '', context)}</${tag}>`;
        };
        html += '<div class="atlas-md-table"><table><thead><tr>'
          + header.map((value, index) => cell('th', value, index)).join('')
          + '</tr></thead>';
        if (rows.length) {
          html += '<tbody>' + rows.map((row) => '<tr>'
            + header.map((_, index) => cell('td', row[index], index)).join('')
            + '</tr>').join('') + '</tbody>';
        }
        html += '</table></div>';
        continue;
      }
    }

    const paragraph = [];
    while (i < lines.length && lines[i].trim()) {
      if (paragraph.length && isBlockStart(lines[i])) break;
      if (paragraph.length && lines[i].includes('|') && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) break;
      paragraph.push(lines[i].replace(/^ {0,3}/, ''));
      i += 1;
    }
    html += `<p>${renderInline(paragraph.join('\n'), context)}</p>`;
  }
  return html;
}

function renderList(lines, start, context, depth) {
  const first = lines[start].match(BULLET) || lines[start].match(ORDERED);
  const ordered = !lines[start].match(BULLET);
  const baseIndent = first[1].length;
  const sibling = (line) => {
    const match = ordered ? line.match(ORDERED) : line.match(BULLET);
    return match && match[1].length === baseIndent ? match : null;
  };
  const items = [];
  let loose = false;
  let i = start;
  while (i < lines.length) {
    const match = sibling(lines[i]);
    if (!match) break;
    const contentIndent = ordered ? baseIndent + match[2].length + match[3].length + 1 : baseIndent + 2;
    const body = [ordered ? match[4] : match[3]];
    i += 1;
    let blankRun = 0;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim()) { blankRun += 1; i += 1; continue; }
      const indent = next.match(/^ */)[0].length;
      if (indent >= Math.min(contentIndent, baseIndent + 2)) {
        if (blankRun) { loose = true; for (let k = 0; k < blankRun; k += 1) body.push(''); }
        blankRun = 0;
        body.push(next.slice(Math.min(indent, contentIndent)));
        i += 1;
        continue;
      }
      if (!blankRun && !isBlockStart(next)) {
        // Lazy continuation of the item's paragraph.
        body.push(next.trim());
        i += 1;
        continue;
      }
      break;
    }
    items.push(body);
    if (blankRun) {
      if (i < lines.length && sibling(lines[i])) loose = true;
      else { i -= blankRun; break; }
    }
  }
  const startAttribute = ordered && Number(first[2]) !== 1 ? ` start="${Number(first[2])}"` : '';
  const tag = ordered ? 'ol' : 'ul';
  const rendered = items.map((body) => {
    const task = !ordered && body[0] ? body[0].match(/^\[([ xX])\][ \t]+(.*)$/) : null;
    const content = task ? [task[2], ...body.slice(1)] : body;
    let inner = renderBlocks(content, context, depth + 1);
    if (!loose) inner = inner.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
    const box = task ? `<span class="atlas-md-task" data-checked="${task[1] === ' ' ? 'false' : 'true'}" aria-hidden="true"></span>` : '';
    return `<li>${box}${inner}</li>`;
  }).join('');
  return { html: `<${tag}${startAttribute}>${rendered}</${tag}>`, next: i };
}

/**
 * Renders authored Markdown to escaped HTML.
 * Returns { html, links } where links lists every authored link destination
 * with its classification so callers can validate in-diagram references.
 */
export function renderMarkdown(source, { resolveLink = null } = {}) {
  const context = { links: [], resolveLink };
  const text = String(source ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n').map(expandTabs);
  const html = renderBlocks(lines, context);
  return { html, links: context.links };
}
