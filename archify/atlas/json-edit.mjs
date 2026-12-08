// Fork (atlas phase 3): minimal-diff edits of authored JSON. Locates the text
// span of a value by JSON pointer segments and replaces only that span, so
// formatting, indentation and key order of the rest of the file stay as the
// author wrote them.

export function locateJsonValue(text, segments) {
  let i = 0;
  const ws = () => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i += 1;
  };
  const readString = () => {
    const start = i;
    i += 1;
    while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    i += 1;
    return JSON.parse(text.slice(start, i));
  };
  const skipValue = () => {
    ws();
    const c = text[i];
    if (c === '"') return void readString();
    if (c === '{' || c === '[') {
      const close = c === '{' ? '}' : ']';
      i += 1;
      ws();
      if (text[i] === close) { i += 1; return undefined; }
      for (;;) {
        if (c === '{') { ws(); readString(); ws(); i += 1; }
        skipValue();
        ws();
        if (text[i] === ',') { i += 1; continue; }
        i += 1;
        return undefined;
      }
    }
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i += 1;
    return undefined;
  };
  const find = (depth) => {
    ws();
    if (depth === segments.length) {
      const start = i;
      skipValue();
      return { start, end: i };
    }
    const segment = segments[depth];
    const c = text[i];
    if (c === '{') {
      i += 1;
      for (;;) {
        ws();
        if (text[i] === '}') return null;
        const key = readString();
        ws();
        i += 1; // ':'
        if (key === String(segment)) return find(depth + 1);
        skipValue();
        ws();
        if (text[i] === ',') i += 1;
        else return null;
      }
    }
    if (c === '[') {
      i += 1;
      let index = 0;
      for (;;) {
        ws();
        if (text[i] === ']') return null;
        if (index === Number(segment)) return find(depth + 1);
        skipValue();
        ws();
        if (text[i] === ',') { i += 1; index += 1; }
        else return null;
      }
    }
    return null;
  };
  return find(0);
}

/** Applies [{ pointer: [...segments], value }] edits; throws if a pointer is not found. */
export function editJsonText(text, edits) {
  const spans = edits.map((edit) => {
    const span = locateJsonValue(text, edit.pointer);
    if (!span) throw new Error(`JSON pointer /${edit.pointer.join('/')} not found`);
    return { ...span, value: JSON.stringify(edit.value) };
  }).sort((a, b) => b.start - a.start);
  let result = text;
  for (const span of spans) result = result.slice(0, span.start) + span.value + result.slice(span.end);
  return result;
}
