// Fork (atlas diff): text differences computed at build time.
//
//   lcs()            longest-common-subsequence alignment of two sequences
//   wordDiff()       word / CJK-character level ops for long plain-text fields
//                    (explanation, sublabel …), rendered by the viewer with
//                    textContent only
//   markdownDiff()   block-level diff of two Markdown documents, rendered with
//                    the atlas Markdown renderer into one HTML document whose
//                    added / removed blocks (paragraphs, headings, list items,
//                    table rows, code lines) carry atlas-diff-* classes, with
//                    long unchanged stretches folded into <details>.
//
// Safety: markdownDiff never builds HTML from authored text itself. It marks
// changed units with two private-use sentinel characters in the Markdown
// source (authored occurrences are replaced first), lets renderMarkdown()
// escape everything as usual, and afterwards only adds fixed class attributes,
// fixed <span> wrappers and fixed <details> markup around the escaped output.

import { escapeHtml, renderMarkdown } from '../renderers/shared/atlas/markdown.mjs';

const ADD = '';
const DEL = '';
const SENTINELS = /[]/g;
const MAX_CELLS = 4_000_000;

/**
 * Aligns `a` and `b`. Returns ops `{ op: 'eq'|'del'|'add', a?, b? }` (indices),
 * deletions before additions inside a changed stretch. Sequences too large for
 * the quadratic table degrade to "whole middle replaced".
 */
export function lcs(a, b, equal = (x, y) => x === y) {
  let start = 0;
  while (start < a.length && start < b.length && equal(a[start], b[start])) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && equal(a[endA - 1], b[endB - 1])) { endA -= 1; endB -= 1; }
  const ops = [];
  for (let i = 0; i < start; i += 1) ops.push({ op: 'eq', a: i, b: i });
  const n = endA - start;
  const m = endB - start;
  if (n && m && (n + 1) * (m + 1) <= MAX_CELLS) {
    // table[i][j] = LCS length of a[start+i..endA) and b[start+j..endB)
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] = equal(a[start + i], b[start + j])
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    const pendingAdd = [];
    const flushAdds = () => { ops.push(...pendingAdd.splice(0)); };
    while (i < n && j < m) {
      if (equal(a[start + i], b[start + j])) {
        flushAdds();
        ops.push({ op: 'eq', a: start + i, b: start + j });
        i += 1; j += 1;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
        ops.push({ op: 'del', a: start + i }); i += 1;
      } else {
        pendingAdd.push({ op: 'add', b: start + j }); j += 1;
      }
    }
    while (i < n) { ops.push({ op: 'del', a: start + i }); i += 1; }
    flushAdds();
    while (j < m) { ops.push({ op: 'add', b: start + j }); j += 1; }
  } else {
    for (let i = start; i < endA; i += 1) ops.push({ op: 'del', a: i });
    for (let j = start; j < endB; j += 1) ops.push({ op: 'add', b: j });
  }
  for (let k = 0; k < a.length - endA; k += 1) ops.push({ op: 'eq', a: endA + k, b: endB + k });
  return ops;
}

// ---------------------------------------------------------------------------
// Word level

const WORD = /[぀-ヿ㐀-鿿豈-﫿가-힯＀-￯]|[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu;

/** Word / CJK-character diff: `[['=', text] | ['-', text] | ['+', text]]`, adjacent runs merged. */
export function wordDiff(before, after) {
  const a = String(before ?? '').match(WORD) || [];
  const b = String(after ?? '').match(WORD) || [];
  const out = [];
  const push = (kind, value) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last && last[0] === kind) last[1] += value;
    else out.push([kind, value]);
  };
  if (a.length > 6000 || b.length > 6000) {
    push('-', a.join(''));
    push('+', b.join(''));
    return out;
  }
  // Group deletions and additions of one changed stretch so they read as
  // "old → new" rather than interleaved fragments.
  let dels = '';
  let adds = '';
  const flush = () => { push('-', dels); push('+', adds); dels = ''; adds = ''; };
  for (const op of lcs(a, b)) {
    if (op.op === 'eq') {
      flush();
      push('=', a[op.a]);
    } else if (op.op === 'del') dels += a[op.a];
    else adds += b[op.b];
  }
  flush();
  return out;
}

/** Line-multiset similarity in [0, 1] (Dice coefficient over trimmed non-blank lines). */
export function textSimilarity(left, right) {
  const lines = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean);
  const a = lines(left);
  const b = lines(right);
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  const counts = new Map();
  for (const line of a) counts.set(line, (counts.get(line) || 0) + 1);
  let common = 0;
  for (const line of b) {
    const count = counts.get(line);
    if (count) { common += 1; counts.set(line, count - 1); }
  }
  return (2 * common) / (a.length + b.length);
}

// ---------------------------------------------------------------------------
// Markdown units

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HEADING = /^( {0,3}#{1,6}[ \t]+)/;
const HEADING_ONLY = /^ {0,3}#{1,6}[ \t]*$/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST = /^( *(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/;
const QUOTE = /^( {0,3}> ?)/;
const TABLE_DIVIDER = /^ {0,3}\|?(?:[ \t]*:?-+:?[ \t]*\|)+(?:[ \t]*:?-+:?[ \t]*)?\|?[ \t]*$|^ {0,3}\|?[ \t]*:?-+:?[ \t]*\|?[ \t]*$/;

function blockStart(line) {
  return FENCE.test(line) || HEADING.test(line) || HEADING_ONLY.test(line) || RULE.test(line) || QUOTE.test(line) || LIST.test(line);
}

/**
 * Splits Markdown into diff units: every paragraph, heading, list item (with
 * its continuation lines), block quote, table row and code line is one unit;
 * blank lines, fences and table dividers are structural units (aligned but
 * never highlighted).
 */
export function markdownUnits(source) {
  const lines = String(source ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(SENTINELS, '�').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const units = [];
  const unit = (kind, unitLines, extra = {}) => units.push({ kind, lines: unitLines, structural: ['blank', 'fence', 'divider', 'rule'].includes(kind), ...extra });
  let fence = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (fence) {
      const close = line.match(FENCE_CLOSE);
      if (close && close[1][0] === fence.marker[0] && close[1].length >= fence.marker.length) {
        unit('fence', [line]);
        fence = null;
      } else unit('code', [line], { indent: fence.indent });
      i += 1;
      continue;
    }
    if (!line.trim()) { unit('blank', [line]); i += 1; continue; }
    const open = line.match(FENCE);
    if (open) {
      fence = { marker: open[2], indent: open[1].length };
      unit('fence', [line]);
      i += 1;
      continue;
    }
    if (HEADING.test(line) || HEADING_ONLY.test(line)) { unit('heading', [line]); i += 1; continue; }
    if (RULE.test(line)) { unit('rule', [line]); i += 1; continue; }
    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && lines[i].trim()) { body.push(lines[i]); i += 1; }
      unit('quote', body);
      continue;
    }
    if (LIST.test(line)) {
      const body = [line];
      i += 1;
      while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !QUOTE.test(lines[i]) && !RULE.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      unit('item', body);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      unit('row', [line]);
      unit('divider', [lines[i + 1]]);
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !blockStart(lines[i])) {
        unit('row', [lines[i]]);
        i += 1;
      }
      continue;
    }
    const body = [];
    while (i < lines.length && lines[i].trim()) {
      if (body.length && blockStart(lines[i])) break;
      if (body.length && lines[i].includes('|') && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) break;
      body.push(lines[i]);
      i += 1;
    }
    unit('paragraph', body);
  }
  for (const entry of units) entry.key = `${entry.kind}\u0000${entry.lines.map((value) => value.trimEnd()).join('\n')}`;
  return units;
}

function markUnit(unit, sentinel) {
  if (unit.structural) return unit.lines;
  const [first, ...rest] = unit.lines;
  let at = 0;
  if (unit.kind === 'heading') at = (first.match(HEADING)?.[1] || first.match(/^ {0,3}#{1,6}/)?.[0] || '').length;
  else if (unit.kind === 'item') at = first.match(LIST)[1].length;
  else if (unit.kind === 'quote') {
    at = first.match(QUOTE)[1].length;
    const inner = first.slice(at).match(LIST) || first.slice(at).match(HEADING);
    if (inner) at += inner[1].length;
  } else if (unit.kind === 'row') {
    const lead = first.match(/^ *\|? */)[0];
    at = lead.length;
  } else if (unit.kind === 'code') {
    const spaces = first.match(/^ */)[0].length;
    at = Math.min(spaces, unit.indent || 0);
  } else {
    at = first.match(/^ {0,3}/)[0].length;
  }
  return [first.slice(0, at) + sentinel + first.slice(at), ...rest];
}

const PROSE = new Set(['paragraph', 'quote']);
const MARKABLE = new Set(['p', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'wbr']);

function markRenderedHtml(html) {
  // Code lines: one sentinel marks one line inside <pre><code>.
  html = html.replace(/(<pre class="atlas-md-code"><code[^>]*>)([\s\S]*?)(<\/code><\/pre>)/g, (_all, open, body, close) => open + body.split('\n').map((line) => {
    if (line.includes(ADD)) return `<span class="atlas-diff-line atlas-diff-add">${line.replace(SENTINELS, '')}</span>`;
    if (line.includes(DEL)) return `<span class="atlas-diff-line atlas-diff-del">${line.replace(SENTINELS, '')}</span>`;
    return line;
  }).join('\n') + close);
  // Blocks: the innermost paragraph / list item / table row / heading /
  // quote around a sentinel gets the class.
  const tokens = html.match(/<[^>]+>|[^<]+/g) || [];
  const stack = [];
  const marks = new Map();
  tokens.forEach((token, index) => {
    if (token.startsWith('</')) {
      const name = token.slice(2, -1).trim().toLowerCase();
      for (let k = stack.length - 1; k >= 0; k -= 1) {
        if (stack[k].name === name) { stack.length = k; break; }
      }
      return;
    }
    if (token.startsWith('<')) {
      const name = token.slice(1).match(/^[a-zA-Z0-9]+/)?.[0]?.toLowerCase() || '';
      if (!VOID.has(name) && !token.endsWith('/>')) stack.push({ name, index });
      return;
    }
    const kinds = [token.includes(ADD) && 'add', token.includes(DEL) && 'del'].filter(Boolean);
    if (!kinds.length) return;
    let owner = null;
    for (let k = stack.length - 1; k >= 0; k -= 1) {
      if (MARKABLE.has(stack[k].name)) { owner = stack[k]; break; }
    }
    if (owner) {
      const set = marks.get(owner.index) || new Set();
      kinds.forEach((kind) => set.add(kind));
      marks.set(owner.index, set);
    }
    tokens[index] = token.replace(SENTINELS, '');
  });
  for (const [index, kinds] of marks) {
    const kind = kinds.size > 1 ? 'mod' : [...kinds][0];
    tokens[index] = tokens[index].replace(/^<([a-zA-Z0-9]+)/, `<$1 class="atlas-diff-block atlas-diff-${kind}"`);
  }
  return tokens.join('');
}

/** Splits rendered Markdown HTML into its top-level elements. */
function topLevelElements(html) {
  const tokens = html.match(/<[^>]+>|[^<]+/g) || [];
  const elements = [];
  let depth = 0;
  let current = '';
  for (const token of tokens) {
    current += token;
    if (token.startsWith('</')) depth -= 1;
    else if (token.startsWith('<')) {
      const name = token.slice(1).match(/^[a-zA-Z0-9]+/)?.[0]?.toLowerCase() || '';
      if (!VOID.has(name) && !token.endsWith('/>')) depth += 1;
    }
    if (depth <= 0) {
      depth = 0;
      if (current.trim()) elements.push(current);
      current = '';
    }
  }
  if (current.trim()) elements.push(current);
  return elements;
}

function visibleLines(element) {
  if (element.startsWith('<div class="atlas-md-table"')) return (element.match(/<tr[\s>]/g) || []).length || 1;
  if (element.startsWith('<pre')) return element.split('\n').length;
  if (/^<(?:ul|ol)[\s>]/.test(element)) return (element.match(/<li[\s>]/g) || []).length || 1;
  return 1;
}

function foldUnchanged(html, foldLabel, { context = 1, minimum = 2 } = {}) {
  const elements = topLevelElements(html);
  const changed = elements.map((element) => element.includes('atlas-diff-'));
  const keep = changed.map((value, index) => value
    || changed.slice(Math.max(0, index - context), index).some(Boolean)
    || changed.slice(index + 1, index + 1 + context).some(Boolean));
  let out = '';
  let run = [];
  const flush = () => {
    if (run.length >= minimum) {
      const lines = run.reduce((sum, element) => sum + visibleLines(element), 0);
      out += `<details class="atlas-diff-fold"><summary>${escapeHtml(foldLabel.replace('{n}', String(lines)))}</summary><div class="atlas-diff-fold-body">${run.join('')}</div></details>`;
    } else out += run.join('');
    run = [];
  };
  elements.forEach((element, index) => {
    if (keep[index]) { flush(); out += element; } else run.push(element);
  });
  flush();
  return out;
}

/**
 * Diff of two Markdown documents as rendered HTML.
 * Returns { html, added, removed, unchanged } (unit counts; structural units
 * excluded). `before` null means a new document (everything added).
 */
export function markdownDiff(before, after, { resolveLink = null, foldLabel = '… {n} unchanged lines' } = {}) {
  const a = before == null ? [] : markdownUnits(before);
  const b = after == null ? [] : markdownUnits(after);
  const ops = lcs(a, b, (x, y) => x.key === y.key);
  const merged = [];
  let previous = null;
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const op of ops) {
    const unit = op.op === 'del' ? a[op.a] : b[op.b];
    if (previous && PROSE.has(previous.kind) && PROSE.has(unit.kind)) merged.push('');
    if (previous && previous.kind === 'row' && unit.kind === 'paragraph') merged.push('');
    if (op.op === 'eq') {
      merged.push(...unit.lines);
      if (!unit.structural) unchanged += 1;
    } else {
      merged.push(...markUnit(unit, op.op === 'add' ? ADD : DEL));
      if (!unit.structural) { if (op.op === 'add') added += 1; else removed += 1; }
    }
    previous = unit;
  }
  const rendered = renderMarkdown(merged.join('\n'), { resolveLink }).html;
  const marked = markRenderedHtml(rendered).replace(SENTINELS, '');
  return { html: foldUnchanged(marked, foldLabel), added, removed, unchanged };
}
