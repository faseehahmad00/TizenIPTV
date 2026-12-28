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
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406,
  CH_UP: 427,
  CH_DOWN: 428,
};

/** Keys the TV only sends to apps that ask for them */
const REGISTERED_KEYS = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaFastForward',
  'MediaRewind',
  'ColorF0Red',
  'ColorF1Green',
  'ColorF2Yellow',
  'ColorF3Blue',
  'ChannelUp',
  'ChannelDown',
];

export function registerRemoteKeys() {
  REGISTERED_KEYS.forEach((name) => {
    try {
      window.tizen.tvinputdevice.registerKey(name);
    } catch (_) {
      /* this TV has no such key: still register the others */
    }
  });
}

const handlerStack = [];
let listenerAttached = false;
let lastNavAt = 0;
let lastNavKey = 0;
/** Longer cooldown — Tizen remotes often double-fire arrow keys */
const NAV_COOLDOWN_MS = 280;
/** Pace of the highlight while an arrow is held down */
const HOLD_STEP_MS = 120;
let pressedKey = 0;
let holding = false;
let lastArrowEventAt = 0;
/** Media, color and channel keys: a repeat the TV does not mark follows the last event within this time */
const HELD_KEY_MS = 600;
let lastOtherKeyAt = 0;
/** Some TVs report one Back press as both keydown and tizenhwkey */
const BACK_DEDUPE_MS = 250;
let lastBackAt = 0;
let lastBackSource = '';
/** Room kept around a focused item at the edge of a scroll area, for its ring */
const REVEAL_MARGIN = 12;

function isVisible(el) {
  if (!el) return false;
  // Size first: it is the cheap way to skip the items of pages hidden behind this one
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
}

function topHandler() {
  return handlerStack[handlerStack.length - 1] || null;
}

/** Area the remote currently controls: an open dialog or the player, else the page */
function activeRoot() {
  const root = topHandler()?.root;
  return (typeof root === 'function' ? root() : root) || document;
}

function reveal(el) {
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const style = window.getComputedStyle(p);
    const scrollY = /auto|scroll/.test(style.overflowY) && p.scrollHeight > p.clientHeight;
    const scrollX = /auto|scroll/.test(style.overflowX) && p.scrollWidth > p.clientWidth;
    if (!scrollY && !scrollX) continue;
    const a = el.getBoundingClientRect();
    const b = p.getBoundingClientRect();
    if (scrollY) {
      if (a.top < b.top + REVEAL_MARGIN) p.scrollTop -= b.top + REVEAL_MARGIN - a.top;
      else if (a.bottom > b.bottom - REVEAL_MARGIN) p.scrollTop += a.bottom - b.bottom + REVEAL_MARGIN;
    }
    if (scrollX) {
      if (a.left < b.left + REVEAL_MARGIN) p.scrollLeft -= b.left + REVEAL_MARGIN - a.left;
      else if (a.right > b.right - REVEAL_MARGIN) p.scrollLeft += a.right - b.right + REVEAL_MARGIN;
    }
  }
}

function focusEl(el) {
  el.focus();
  reveal(el);
  return el;
}

function canFocus(el) {
  return el.getAttribute('data-focusable') === 'true' && !el.hasAttribute('disabled') && isVisible(el);
}

export function getFocusables(root = activeRoot()) {
  return Array.from(root.querySelectorAll('[data-focusable="true"]')).filter(canFocus);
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
    // Above the whole item: something higher beside it does not count
    inDirection = bcy < a.top;
    primary = acy - bcy;
    const ox = overlapAxis(a.left, a.right, b.left, b.right);
    secondary = Math.abs(acx - bcx) - ox * 1.2;
  } else if (dir === 'down') {
    inDirection = bcy > a.bottom;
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

  // All cards of a grid can be chosen. Measuring each of them takes long in a big list
  const items = Array.from(grid.querySelectorAll('[data-focusable="true"]'));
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
      // The next cards are on their way: wait, so a held Down keeps its column
      if (grid.querySelector('.grid-lazy-loader .loader-wrap')) return current;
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
  return focusEl(best);
}

/**
 * Left/right inside a [data-focus-row] or .row-scroll, and up/down inside a
 * [data-focus-column], step through it and stop at its ends. Distance scoring alone can
 * jump to a button beside it. Up from the top of a column goes on to the page header.
 * A [data-focus-column="active"] is entered at its active item, whatever is nearest.
 */
function moveFocusInRow(dir, current) {
  const sideways = dir === 'left' || dir === 'right';
  const row = current.closest?.(sideways ? '[data-focus-row], .row-scroll' : '[data-focus-column]');
  if (!row) return undefined;
  const items = getFocusables(row);
  const next = items[items.indexOf(current) + (dir === 'right' || dir === 'down' ? 1 : -1)];
  if (next) return focusEl(next);
  return dir === 'up' ? undefined : current;
}

export function moveFocus(dir, root = activeRoot()) {
  const current = document.activeElement;
  if (!current || !root.contains(current) || !canFocus(current)) return focusDefault(root);

  const rowResult = moveFocusInRow(dir, current);
  if (rowResult !== undefined) return rowResult;

  // Prefer deterministic grid stepping for poster lists
  if (current.classList?.contains('poster-card') || current.closest?.('.grid')) {
    const gridResult = moveFocusInPosterGrid(dir, current);
    if (gridResult !== undefined) return gridResult;
  }

  // Left and right do not climb from the page into its header: that is what up is for
  const skipHeader = (dir === 'left' || dir === 'right') && !current.closest('header');
  let best = null;
  let bestScore = Infinity;
  for (const el of root.querySelectorAll('[data-focusable="true"]')) {
    if (el === current || (skipHeader && el.closest('header'))) continue;
    const s = scoreCandidate(current, el, dir);
    if (s < bestScore && canFocus(el)) {
      bestScore = s;
      best = el;
    }
  }

  const column = best?.closest('[data-focus-column="active"]');
  if (column && !column.contains(current)) best = column.querySelector('.active') || best;

  if (best) focusEl(best);
  return best;
}

export function focusFirst(root = activeRoot()) {
  const items = getFocusables(root);
  return items[0] ? focusEl(items[0]) : null;
}

/**
 * Starting highlight for a page: the element marked data-autofocus, else the first
 * item in the content. Header icons and destructive buttons only as a last resort.
 */
export function focusDefault(root = activeRoot()) {
  const items = getFocusables(root);
  const el =
    items.find((i) => i.getAttribute('data-autofocus') === 'true') ||
    items.find((i) => !i.closest('header') && !i.classList.contains('danger')) ||
    items[0];
  return el ? focusEl(el) : null;
}

/** Keep the current highlight if it is still usable, else pick the default */
export function ensureFocus(root = activeRoot()) {
  const active = document.activeElement;
  if (getFocusables(root).includes(active)) return active;
  return focusDefault(root);
}

/** Remember the highlighted item so Back can return to it */
export function captureFocus() {
  const el = document.activeElement;
  if (!el || el.getAttribute('data-focusable') !== 'true') return null;
  return { el, key: el.getAttribute('data-focus-key') };
}

export function restoreFocus(saved, root = activeRoot()) {
  const items = getFocusables(root);
  const el =
    saved &&
    (items.find((i) => i === saved.el) ||
      (saved.key && items.find((i) => i.getAttribute('data-focus-key') === saved.key)));
  return el ? focusEl(el) : focusDefault(root);
}

/** After a card is removed: highlight the one that took its place */
export function focusCardAt(listRef, index) {
  setTimeout(() => {
    const cards = listRef.current ? getFocusables(listRef.current).filter((i) => i.classList.contains('poster-card')) : [];
    const el = cards[Math.min(index, cards.length - 1)];
    if (el) focusEl(el);
    else focusDefault();
  }, 40);
}

/**
 * Highlights the first visible match. Without one the highlight stays where it is: a page
 * that finishes loading behind the player or another page must not move it.
 */
export function focusSelector(selector, root = activeRoot()) {
  const el = getFocusables(root).find((i) => i.matches(selector));
  return el ? focusEl(el) : ensureFocus(root);
}

function handleBack(source, e) {
  const now = Date.now();
  if (source !== lastBackSource && now - lastBackAt < BACK_DEDUPE_MS) return;
  lastBackAt = now;
  lastBackSource = source;
  const cfg = topHandler();
  if (cfg && cfg.onBack) cfg.onBack(e);
}

/** True when this arrow press should move, false for a double-fire or a too-early repeat */
function acceptArrow(code, repeat) {
  const now = Date.now();
  // Some TVs do not mark repeats, so a second keydown without a keyup counts too
  const isRepeat = repeat || pressedKey === code;
  // A gap in the repeats means the key was released, even if its keyup was missed
  const wasHolding = holding && lastNavKey === code && now - lastArrowEventAt < NAV_COOLDOWN_MS;
  pressedKey = code;
  lastArrowEventAt = now;
  if (lastNavKey === code && now - lastNavAt < (wasHolding ? HOLD_STEP_MS : NAV_COOLDOWN_MS)) {
    return false;
  }
  holding = isRepeat;
  // While held, count from when the step was due, so a slow repeat rate does not slow the pace
  lastNavAt = wasHolding ? Math.max(lastNavAt + HOLD_STEP_MS, now - HOLD_STEP_MS / 2) : now;
  lastNavKey = code;
  return true;
}

function releaseKey() {
  pressedKey = 0;
  holding = false;
}

function onDocumentKeyDown(e) {
  const code = e.keyCode || e.which;
  const cfg = topHandler();
  if (!cfg) return;

  const isArrow =
    code === KEY.LEFT || code === KEY.RIGHT || code === KEY.UP || code === KEY.DOWN;

  if (isArrow) {
    // Block native focus hopping (causes +1 skip on Tizen)
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    if (!acceptArrow(code, e.repeat)) return;

    const dir =
      code === KEY.LEFT ? 'left' : code === KEY.RIGHT ? 'right' : code === KEY.UP ? 'up' : 'down';
    if (cfg.onArrow && cfg.onArrow(dir, e) === true) return;
    moveFocus(dir);
    return;
  }

  // Only arrows act again while held
  if (e.repeat) return;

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
    handleBack('keydown', e);
  } else if (
    code === KEY.PLAY ||
    code === KEY.PAUSE ||
    code === KEY.PLAY_PAUSE ||
    code === KEY.STOP ||
    code === KEY.FF ||
    code === KEY.REW ||
    code === KEY.RED ||
    code === KEY.GREEN ||
    code === KEY.YELLOW ||
    code === KEY.BLUE ||
    code === KEY.CH_UP ||
    code === KEY.CH_DOWN
  ) {
    const now = Date.now();
    const held = code >= KEY.RED && pressedKey === code && now - lastOtherKeyAt < HELD_KEY_MS;
    pressedKey = code;
    lastOtherKeyAt = now;
    if (!held && cfg.onMedia) cfg.onMedia(code, e);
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
  handleBack('hwkey', e);
}

function ensureListener() {
  if (listenerAttached) return;
  document.addEventListener('keydown', onDocumentKeyDown, true);
  document.addEventListener('keyup', releaseKey, true);
  window.addEventListener('blur', releaseKey);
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
