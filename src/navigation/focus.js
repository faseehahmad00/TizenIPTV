/**
 * Lightweight spatial focus for Samsung TV remotes.
 * Single document keydown listener — nested bindRemoteKeys stack (no double-move).
 */

const KEY = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  ENTER: 13,
  BACK: 10009,
  /** Samsung Return / Back on many TV remotes */
  RETURN: 461,
  ESCAPE: 27,
  PLAY: 415,
  PAUSE: 19,
  PLAY_PAUSE: 10252,
  STOP: 413,
  FF: 417,
  REW: 412,
  MEDIA_PLAY_PAUSE: 10252,
};

const handlerStack = [];
let listenerAttached = false;
let lastNavAt = 0;
let lastNavKey = 0;
/** Longer cooldown — Tizen remotes often double-fire arrow keys */
const NAV_COOLDOWN_MS = 280;

function isVisible(el) {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function getFocusables(root = document) {
  return Array.from(root.querySelectorAll('[data-focusable="true"]')).filter(
    (el) => !el.hasAttribute('disabled') && isVisible(el)
  );
}

function overlapAxis(a0, a1, b0, b1) {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function scoreCandidate(current, candidate, dir) {
  const a = current.getBoundingClientRect();
  const b = candidate.getBoundingClientRect();
  const acx = a.left + a.width / 2;
  const acy = a.top + a.height / 2;
  const bcx = b.left + b.width / 2;
  const bcy = b.top + b.height / 2;

  let primary = Infinity;
  let secondary = 0;
  let inDirection = false;

  if (dir === 'left') {
    inDirection = bcx < acx - 4;
    primary = acx - bcx;
    secondary = Math.abs(acy - bcy) - overlapAxis(a.top, a.bottom, b.top, b.bottom) * 0.5;
  } else if (dir === 'right') {
    inDirection = bcx > acx + 4;
    primary = bcx - acx;
    secondary = Math.abs(acy - bcy) - overlapAxis(a.top, a.bottom, b.top, b.bottom) * 0.5;
  } else if (dir === 'up') {
    inDirection = bcy < acy - 4;
    primary = acy - bcy;
    const ox = overlapAxis(a.left, a.right, b.left, b.right);
    secondary = Math.abs(acx - bcx) - ox * 1.2;
  } else if (dir === 'down') {
    inDirection = bcy > acy + 4;
    primary = bcy - acy;
    const ox = overlapAxis(a.left, a.right, b.left, b.right);
    secondary = Math.abs(acx - bcx) - ox * 1.2;
  }

  if (!inDirection || primary < 0) return Infinity;
  // Prefer nearest neighbor heavily (stops skipping every other card)
  return primary * 3 + Math.max(0, secondary) * 1.2;
}

/** Index-based move inside poster grids — reliable 1-step left/right */
function moveFocusInPosterGrid(dir, current) {
  const grid = current.closest?.('.grid');
  if (!grid) return undefined;

  const items = Array.from(grid.querySelectorAll('[data-focusable="true"]')).filter(
    (el) => !el.hasAttribute('disabled') && isVisible(el)
  );
  const idx = items.indexOf(current);
  if (idx < 0 || items.length < 2) return undefined;

  // Estimate columns from first row (same top)
  const firstTop = Math.round(items[0].getBoundingClientRect().top);
  let cols = 0;
  for (let i = 0; i < items.length; i++) {
    if (Math.abs(Math.round(items[i].getBoundingClientRect().top) - firstTop) <= 12) cols++;
    else break;
  }
  cols = Math.max(1, cols);

  let nextIdx = -1;
  if (dir === 'left') {
    // First column → fall through to spatial (category sidebar)
    if (idx % cols === 0) return undefined;
    nextIdx = idx - 1;
  } else if (dir === 'right') {
    nextIdx = idx + 1;
    if (nextIdx >= items.length) return current; // stay on last
  } else if (dir === 'up') {
    nextIdx = idx - cols;
    // Top row → fall through to spatial (header back / search)
    if (nextIdx < 0) return undefined;
  } else if (dir === 'down') {
    nextIdx = idx + cols;
    if (nextIdx >= items.length) {
      // last partial row — clamp to last item if moving down from above
      if (idx < items.length - 1 && Math.floor(idx / cols) < Math.floor((items.length - 1) / cols)) {
        nextIdx = items.length - 1;
      } else {
        return current;
      }
    }
  }

  if (nextIdx < 0 || nextIdx >= items.length) return current;
  const best = items[nextIdx];
  if (!best || best === current) return current;
  best.focus();
  best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return best;
}

/**
 * Left/right inside a [data-focus-row] steps through that row and stops at its ends.
 * Distance scoring alone can jump to a button in the row below.
 */
function moveFocusInRow(dir, current) {
  if (dir !== 'left' && dir !== 'right') return undefined;
  const row = current.closest?.('[data-focus-row]');
  if (!row) return undefined;
  const items = getFocusables(row);
  const next = items[items.indexOf(current) + (dir === 'left' ? -1 : 1)];
  if (!next) return current;
  next.focus();
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return next;
}

export function moveFocus(dir, root = document) {
  const items = getFocusables(root);
  if (!items.length) return null;

  const active = document.activeElement;
  let current = items.includes(active) ? active : null;
  if (!current) {
    current = items[0];
    current.focus();
    return current;
  }

  const rowResult = moveFocusInRow(dir, current);
  if (rowResult !== undefined) return rowResult;

  // Prefer deterministic grid stepping for poster lists
  if (current.classList?.contains('poster-card') || current.closest?.('.grid')) {
    const gridResult = moveFocusInPosterGrid(dir, current);
    if (gridResult !== undefined) return gridResult;
  }

  let best = null;
  let bestScore = Infinity;
  for (const el of items) {
    if (el === current) continue;
    const s = scoreCandidate(current, el, dir);
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }

  if (best) {
    best.focus();
    best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return best;
}

export function focusFirst(root = document) {
  const items = getFocusables(root);
  if (items[0]) {
    items[0].focus();
    return items[0];
  }
  return null;
}

export function focusSelector(selector, root = document) {
  const el = (root || document).querySelector(selector);
  if (el && isVisible(el)) {
    el.focus();
    return el;
  }
  return focusFirst(root);
}

function topHandler() {
  return handlerStack[handlerStack.length - 1] || null;
}

function onDocumentKeyDown(e) {
  if (e.repeat) return;

  const code = e.keyCode || e.which;
  const cfg = topHandler();
  if (!cfg) return;

  const root = cfg.root;
  const isArrow =
    code === KEY.LEFT || code === KEY.RIGHT || code === KEY.UP || code === KEY.DOWN;

  if (isArrow) {
    // Block native focus hopping (causes +1 skip on Tizen)
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    const now = Date.now();
    if (now - lastNavAt < NAV_COOLDOWN_MS && (lastNavKey === code || lastNavKey === 0)) {
      return;
    }
    lastNavAt = now;
    lastNavKey = code;

    const dir =
      code === KEY.LEFT ? 'left' : code === KEY.RIGHT ? 'right' : code === KEY.UP ? 'up' : 'down';
    if (cfg.onArrow && cfg.onArrow(dir, e) === true) return;
    moveFocus(dir, root);
    return;
  }

  if (code === KEY.ENTER) {
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    if (cfg.onEnter) {
      cfg.onEnter(e);
    } else {
      const el = document.activeElement;
      if (el && el.getAttribute('data-focusable') === 'true' && typeof el.click === 'function') {
        el.click();
      }
    }
  } else if (code === KEY.BACK || code === KEY.ESCAPE || code === KEY.RETURN) {
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    if (cfg.onBack) cfg.onBack(e);
  } else if (
    code === KEY.PLAY ||
    code === KEY.PAUSE ||
    code === KEY.PLAY_PAUSE ||
    code === KEY.STOP ||
    code === KEY.FF ||
    code === KEY.REW
  ) {
    if (cfg.onMedia) cfg.onMedia(code, e);
  }
}

function onTizenHwKey(e) {
  const name = String(e.keyName || e.key || '').toLowerCase();
  if (name !== 'back') return;
  try {
    e.preventDefault();
    e.stopPropagation();
  } catch (_) {
    /* ignore */
  }
  const cfg = topHandler();
  if (cfg && cfg.onBack) cfg.onBack(e);
}

function ensureListener() {
  if (listenerAttached) return;
  document.addEventListener('keydown', onDocumentKeyDown, true);
  window.addEventListener('tizenhwkey', onTizenHwKey, true);
  listenerAttached = true;
}

export function bindRemoteKeys(opts = {}) {
  const entry = {
    onBack: opts.onBack,
    onEnter: opts.onEnter,
    onMedia: opts.onMedia,
    onArrow: opts.onArrow,
    root: opts.root,
  };
  handlerStack.push(entry);
  ensureListener();

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const idx = handlerStack.indexOf(entry);
    if (idx >= 0) handlerStack.splice(idx, 1);
  };
}

export { KEY };
