// Where floating panels and chat windows go, as plain arithmetic on boxes: no DOM, so it is shared
// by the chrome (served ahead of chrome-client.js) and the page script (createSdkJs), and tested in
// Node. Every export must be a self-contained function: server.js serializes each one with
// toString() into the browser, where they meet only each other.

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box */
/** @typedef {{ left: number, top: number }} Point */

/**
 * The nearest place for a panel `width` × `height` at `at` that covers none of `boxes` (keeping a
 * 12px gap) and stays inside `view`; `at` itself when it covers none already, or when no such
 * place exists. Candidates are beside each box (at the panel's own top, and at that top pulled
 * into view) and above or below it (at the panel's own left).
 * @param {Point} at @param {number} width @param {number} height @param {Box[]} boxes @param {Box} view
 * @returns {Point}
 */
export function clearOfBoxes(at, width, height, boxes, view) {
  const gap = 12;
  const hits = (/** @type {Point} */ p) =>
    boxes.some(
      (b) =>
        p.left < b.right + gap &&
        p.left + width > b.left - gap &&
        p.top < b.bottom + gap &&
        p.top + height > b.top - gap,
    );
  if (!boxes.length || !hits(at)) return at;
  const inView = (/** @type {Point} */ p) =>
    p.left >= view.left && p.left + width <= view.right && p.top >= view.top && p.top + height <= view.bottom;
  const keepTop = Math.max(view.top, Math.min(at.top, view.bottom - height));
  const spots = boxes.flatMap((b) => [
    { left: b.right + gap, top: at.top },
    { left: b.left - gap - width, top: at.top },
    { left: at.left, top: b.bottom + gap },
    { left: at.left, top: b.top - gap - height },
    { left: b.right + gap, top: keepTop },
    { left: b.left - gap - width, top: keepTop },
  ]);
  /** @type {Point | null} */
  let best = null;
  for (const p of spots) {
    if (!inView(p) || hits(p)) continue;
    if (!best || Math.hypot(p.left - at.left, p.top - at.top) < Math.hypot(best.left - at.left, best.top - at.top))
      best = p;
  }
  return best || at;
}

/**
 * The first free place for a new thread window the size of `home`, which is where it would open
 * (the Threads panel's place), or null when there is none. Places are rows: the first runs right
 * from `home`, windows side by side 12px apart; when it is full the next row starts one cascade
 * step (28px) up and to the right and fills the same way, and so on (driver, round 56). A place is
 * taken when a window sits on it, or covers a third of it. A window of the cascade's own, sitting
 * on a place of a lower row, may lie under it; a `fixed` one (This session) always counts.
 * @param {{ left: number, top: number, width: number, height: number }} home
 * @param {{ r: Box, fixed?: boolean }[]} others the windows already open
 * @param {Box} view
 * @returns {Point | null}
 */
export function freePlace(home, others, view) {
  const step = 28;
  const gap = 12;
  const { width, height } = home;
  const onPlaceBelow = (/** @type {Box} */ r, /** @type {number} */ top) => {
    if (r.top < top + step - 4) return false;
    const row = Math.round((home.top - r.top) / step);
    if (row < 0 || Math.abs(home.top - row * step - r.top) >= 4) return false;
    const across = r.left - (home.left + row * step);
    const col = Math.round(across / (width + gap));
    return col >= 0 && Math.abs(across - col * (width + gap)) < 4;
  };
  const taken = (/** @type {number} */ left, /** @type {number} */ top) =>
    others.some(({ r, fixed }) => {
      if (Math.abs(r.left - left) < 14 && Math.abs(r.top - top) < 14) return true;
      if (!fixed && onPlaceBelow(r, top)) return false;
      const w = Math.min(r.right, left + width) - Math.max(r.left, left);
      const h = Math.min(r.bottom, top + height) - Math.max(r.top, top);
      return w > 0 && h > 0 && w * h > (width * height) / 3;
    });
  for (let row = 0; row < 40; row++) {
    const top = Math.round(home.top - row * step);
    if (top < view.top) break;
    for (let col = 0; ; col++) {
      const left = Math.round(home.left + row * step + col * (width + gap));
      if (left + width > view.right) break;
      if (!taken(left, top)) return { left, top };
    }
  }
  return null;
}

/**
 * How far a window `box` that `target` would hide entirely steps out from under it when there is
 * no free place: enough to show `peek` px past it, right and up where the view has room, otherwise
 * left and down (driver, round 53). Null when it is not hidden entirely, or cannot move at all.
 * @param {Box} box @param {Box} target @param {Box} view @param {number} [peek]
 * @returns {{ dx: number, dy: number } | null}
 */
export function stepOutOffset(box, target, view, peek = 28) {
  const hidden =
    box.left >= target.left && box.right <= target.right && box.top >= target.top && box.bottom <= target.bottom;
  if (!hidden) return null;
  const right = target.right + peek - box.right;
  const left = target.left - peek - box.left;
  const up = target.top - peek - box.top;
  const down = target.bottom + peek - box.bottom;
  const dx = box.right + right <= view.right ? right : box.left + left >= view.left ? left : 0;
  const dy = box.top + up >= view.top ? up : box.bottom + down <= view.bottom ? down : 0;
  return dx || dy ? { dx, dy } : null;
}
