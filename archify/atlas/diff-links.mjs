// Fork (atlas diff): deep links into an atlas diff build. The forms are part of
// the contract (docs/fork/atlas-design.md, "Atlas diff"): agents paste them
// into their reports.

export const CHANGES_PAGE = 'changes.html';

const encodePath = (value) => encodeURIComponent(value).replace(/%2F/gi, '/');

/** Stable anchor for a body on changes.html. */
export function bodyAnchor(diagram, file) {
  return `body-${diagram}-${file}`.replace(/[^A-Za-z0-9_-]+/g, '-');
}

/** Deep link of one item (see docs/fork/atlas-design.md, "Atlas diff"). */
export function itemHref(page, item) {
  if (!page) return null;
  if (item.kind === 'component' && item.id) return `${page}#focus=${encodeURIComponent(item.id)}`;
  if (item.kind === 'connection' && item.id) return `${page}#relation=${encodeURIComponent(item.id)}`;
  return page;
}

export function bodyHref(page, body, diagram) {
  if (body.change === 'removed' || body.detached || !page) return `${CHANGES_PAGE}#${bodyAnchor(diagram, body.file || body.path)}`;
  const owner = itemHref(page, { kind: body.ownerKind, id: body.ownerId });
  return `${owner}${owner.includes('#') ? '&' : '#'}atlas-diff=body:${encodePath(body.path)}`;
}

