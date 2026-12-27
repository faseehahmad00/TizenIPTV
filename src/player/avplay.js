/**
 * Samsung Tizen AVPlay controller + HTML5 fallback.
 * Seek uses absolute seekTo + sticky seek-lock so UI doesn't flicker/revert.
 */

import { createPlaybackDiagnostics, detectUrlKind } from './diagnostics';

/**
 * The TV has a single AVPlay engine, shared by every controller. The latest open() owns
 * it, so a stream that was left while still loading cannot stop the one that replaced it.
 */
let engineOwner = 0;

const FULL_SCREEN_RECT = { left: 0, top: 0, width: 1920, height: 1080 };

function hasAvplay() {
  return typeof window !== 'undefined' && window.webapis && window.webapis.avplay;
}

export function setAvplayPageTransparent(active) {
  try {
    const method = active ? 'add' : 'remove';
    document.body.classList[method]('avplay-active');
    document.documentElement.classList[method]('avplay-active');
    const root = document.getElementById('root');
    if (root) root.classList[method]('avplay-active');
  } catch (_) {
    /* ignore */
  }
}

const PREPARE_TIMEOUT_MS = 18000;
const SEEK_LOCK_MS = 5000;
const SEEK_STICKY_MS = 10000;

/** displayRect returns where the video goes, in 1920x1080 coordinates. Default: full screen. */
export function createPlayerController({
  onBuffering,
  onError,
  onEnded,
  onTimeUpdate,
  onDiagnostics,
  displayRect = () => FULL_SCREEN_RECT,
} = {}) {
  const mode = hasAvplay() ? 'avplay' : 'html5';
  let videoEl = null;
  /** engineOwner value of this controller's current stream, 0 when closed */
  let session = 0;
  let cancelPrepare = null;
  const diagnostics = createPlaybackDiagnostics({ onUpdate: onDiagnostics, readState });

  function ownsEngine(id = session) {
    return id !== 0 && id === session && id === engineOwner;
  }

  function readState() {
    const times = { currentTime: lastKnownTime, duration: lastKnownDuration };
    try {
      if (mode === 'avplay') {
        return { ...times, state: ownsEngine() ? window.webapis.avplay.getState() : 'NONE' };
      }
      if (!videoEl) return { ...times, state: 'NONE' };
      const code = videoEl.error ? videoEl.error.code : 0;
      return {
        ...times,
        state: `${videoEl.paused ? 'PAUSED' : 'PLAYING'}/ready${videoEl.readyState}/net${videoEl.networkState}/err${code}`,
      };
    } catch (_) {
      return { ...times, state: 'unknown' };
    }
  }

  let timeTimer = null;
  let prepared = false;
  let isLive = false;
  let lastKnownTime = 0;
  let lastKnownDuration = 0;
  /** Ignore engine times that disagree with target until confirmed or sticky expires */
  let seekLockUntil = 0;
  let seekStickyUntil = 0;
  let seekTargetSec = 0;
  let seekGeneration = 0;

  function clearTimer() {
    if (timeTimer) {
      clearInterval(timeTimer);
      timeTimer = null;
    }
  }

  function emitTime(force = false) {
    const now = Date.now();
    if (!force && (now < seekLockUntil || now < seekStickyUntil)) {
      if (onTimeUpdate) onTimeUpdate(seekTargetSec, lastKnownDuration);
      return;
    }
    if (onTimeUpdate) onTimeUpdate(lastKnownTime, lastKnownDuration);
  }

  function acceptEngineTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return;
    const now = Date.now();

    if (now < seekLockUntil || now < seekStickyUntil) {
      if (Math.abs(sec - seekTargetSec) <= 2.5) {
        seekLockUntil = 0;
        seekStickyUntil = 0;
        lastKnownTime = sec;
        emitTime(true);
        return;
      }
      // Still disagreeing — keep reporting target (no flicker)
      if (now < seekStickyUntil) {
        if (onTimeUpdate) onTimeUpdate(seekTargetSec, lastKnownDuration);
        return;
      }
      // Sticky expired with no confirmation: accept engine (stream may have refused seek)
      seekLockUntil = 0;
      seekStickyUntil = 0;
    }

    // Ignore sudden zero spikes mid-playback
    if (sec === 0 && lastKnownTime > 3) return;
    lastKnownTime = sec;
    emitTime(true);
  }

  function readDuration() {
    try {
      if (mode === 'avplay') {
        if (isLive) return 0;
        const raw = window.webapis.avplay.getDuration();
        if (!(raw > 0)) return 0;
        // Samsung docs: milliseconds. Some builds already return seconds.
        // Prefer the unit that yields a plausible VOD length (1 min … 12 h).
        const asSec = raw / 1000;
        if (asSec >= 60 && asSec <= 12 * 3600) return asSec;
        if (raw >= 60 && raw <= 12 * 3600) return raw;
        return asSec > 0 ? asSec : 0;
      }
      if (videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        return videoEl.duration;
      }
    } catch (_) {
      /* ignore */
    }
    return lastKnownDuration;
  }

  function startTimer() {
    clearTimer();
    timeTimer = setInterval(() => {
      try {
        if (mode === 'avplay') {
          const t = (window.webapis.avplay.getCurrentTime() || 0) / 1000;
          const d = readDuration();
          if (d > 0) lastKnownDuration = d;
          acceptEngineTime(t);
        } else if (videoEl) {
          if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
            lastKnownDuration = videoEl.duration;
          }
          acceptEngineTime(videoEl.currentTime);
        }
      } catch (_) {
        /* ignore */
      }
    }, 350);
  }

  function getCurrentTime() {
    const now = Date.now();
    if (now < seekLockUntil || now < seekStickyUntil) return seekTargetSec;
    return lastKnownTime;
  }

  function getDuration() {
    return lastKnownDuration;
  }

  function applyDisplay() {
    if (mode !== 'avplay') return;
    const avplay = window.webapis.avplay;
    try {
      const r = displayRect();
      avplay.setDisplayRect(r.left, r.top, r.width, r.height);
    } catch (_) {
      /* ignore */
    }
    try {
      avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN');
    } catch (_) {
      /* ignore */
    }
  }

  function ensureSeekableState() {
    if (mode !== 'avplay') return;
    const avplay = window.webapis.avplay;
    try {
      const state = avplay.getState();
      if (state !== 'PLAYING' && state !== 'PAUSED' && state !== 'READY') {
        avplay.play();
      }
    } catch (_) {
      /* ignore */
    }
  }

  function armSeekLock(target) {
    seekTargetSec = target;
    lastKnownTime = target;
    seekLockUntil = Date.now() + SEEK_LOCK_MS;
    seekStickyUntil = Date.now() + SEEK_STICKY_MS;
    seekGeneration += 1;
    emitTime(true);
    return seekGeneration;
  }

  /**
   * Absolute seek. Locks UI time until engine confirms (±2.5s) or sticky timeout.
   */
  function seekTo(seconds, { fromUser = true } = {}) {
    if (isLive) return;
    const dur = lastKnownDuration || readDuration();
    let target = Math.max(0, Number(seconds) || 0);
    if (dur > 0) target = Math.min(target, Math.max(0, dur - 1));

    const gen = fromUser ? armSeekLock(target) : ((seekTargetSec = target), (lastKnownTime = target), seekGeneration);
    const targetMs = Math.floor(target * 1000);

    if (mode === 'avplay') {
      ensureSeekableState();
      const avplay = window.webapis.avplay;

      const onOk = () => {
        if (gen !== seekGeneration) return;
        lastKnownTime = target;
        seekTargetSec = target;
        // Short lock after success so late stale callbacks don't snap back
        seekLockUntil = Date.now() + 800;
        seekStickyUntil = Date.now() + 2500;
        emitTime(true);
      };

      const onFail = () => {
        if (gen !== seekGeneration) return;
        try {
          const curMs = avplay.getCurrentTime() || 0;
          const delta = targetMs - curMs;
          if (Math.abs(delta) < 400) {
            onOk();
            return;
          }
          if (delta >= 0) {
            avplay.jumpForward(Math.abs(delta), onOk, () => {
              seekLockUntil = 0;
              seekStickyUntil = 0;
            });
          } else {
            avplay.jumpBackward(Math.abs(delta), onOk, () => {
              seekLockUntil = 0;
              seekStickyUntil = 0;
            });
          }
        } catch (_) {
          seekLockUntil = 0;
          seekStickyUntil = 0;
        }
      };

      try {
        // Pause → seek → play is more reliable on some Tizen 5 panels
        try {
          if (avplay.getState() === 'PLAYING') avplay.pause();
        } catch (_) {
          /* ignore */
        }
        avplay.seekTo(targetMs, onOk, onFail);
        try {
          avplay.play();
        } catch (_) {
          /* ignore */
        }
      } catch (_) {
        onFail();
        try {
          avplay.play();
        } catch (__) {
          /* ignore */
        }
      }
      return;
    }

    if (videoEl) {
      try {
        videoEl.currentTime = target;
        seekLockUntil = Date.now() + 500;
        seekStickyUntil = Date.now() + 1500;
      } catch (_) {
        seekLockUntil = 0;
        seekStickyUntil = 0;
      }
    }
  }

  function seekBy(deltaSeconds) {
    if (isLive) return;
    seekTo(getCurrentTime() + deltaSeconds, { fromUser: true });
  }

  function closeAvplayQuiet() {
    try {
      window.webapis.avplay.stop();
    } catch (_) {
      /* ignore */
    }
    try {
      window.webapis.avplay.close();
    } catch (_) {
      /* ignore */
    }
  }

  function configureStreaming(live, url) {
    const avplay = window.webapis.avplay;
    try {
      avplay.setTimeoutForBuffering(live ? 15 : 10);
    } catch (_) {
      /* ignore */
    }
    try {
      if (live) {
        avplay.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=LOWEST');
      } else {
        avplay.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=AVERAGE');
      }
    } catch (_) {
      /* optional */
    }
    // Helps some Xtream panels that block empty/odd UAs
    try {
      avplay.setStreamingProperty(
        'USER_AGENT',
        'Mozilla/5.0 (SMART-TV; Linux; Tizen 5.0) AppleWebKit/537.36'
      );
    } catch (_) {
      /* optional */
    }
    // Hint mime for HLS when extension is present
    try {
      if (String(url).indexOf('.m3u8') >= 0) {
        avplay.setStreamingProperty('COOKIE', '');
      }
    } catch (_) {
      /* optional */
    }
  }

  /** Resolves when the engine is ready. An engine error or close() before that rejects. */
  function prepareAvplay(id) {
    const avplay = window.webapis.avplay;
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cancelPrepare = null;
        fn(value);
      };
      const timer = setTimeout(() => {
        if (ownsEngine(id)) closeAvplayQuiet();
        settle(reject, new Error('Prepare timeout'));
      }, PREPARE_TIMEOUT_MS);
      cancelPrepare = (e) => settle(reject, e || new Error('AVPlay prepare failed'));

      try {
        avplay.prepareAsync(
          () => {
            if (!settled) prepared = true;
            settle(resolve);
          },
          (e) => settle(reject, e || new Error('AVPlay prepare failed'))
        );
      } catch (e) {
        settle(reject, e || new Error('AVPlay prepare failed'));
      }
    });
  }

  async function open(url, options = {}) {
    if (cancelPrepare) cancelPrepare(new Error('Replaced by another stream'));
    engineOwner += 1;
    session = engineOwner;
    const id = session;
    diagnostics.start(url, {
      playerType: mode === 'avplay' ? 'AVPlay' : 'HTML5',
      live: options.live,
    });
    diagnostics.log('open', detectUrlKind(url));
    try {
      await openStream(id, url, options);
      diagnostics.log('playing');
    } catch (e) {
      if (id === session) diagnostics.log('open-failed', e);
      throw e;
    }
  }

  async function openStream(id, url, { live = false, startAt = 0 }) {
    prepared = false;
    isLive = !!live;
    seekLockUntil = 0;
    seekStickyUntil = 0;
    lastKnownTime = !live && startAt > 0 ? startAt : 0;
    lastKnownDuration = 0;
    seekTargetSec = lastKnownTime;

    if (mode === 'avplay') {
      setAvplayPageTransparent(true);
      closeAvplayQuiet();

      const avplay = window.webapis.avplay;
      avplay.open(url);
      applyDisplay();
      configureStreaming(live, url);

      avplay.setListener({
        onbufferingstart: () => {
          if (!ownsEngine(id)) return;
          diagnostics.log('buffering');
          if (onBuffering) onBuffering(true);
        },
        onbufferingcomplete: () => {
          if (!ownsEngine(id)) return;
          diagnostics.log('buffered');
          if (onBuffering) onBuffering(false);
        },
        onstreamcompleted: () => {
          if (!ownsEngine(id)) return;
          diagnostics.log('completed');
          if (onEnded) onEnded();
        },
        onerror: (err) => {
          if (!ownsEngine(id)) return;
          diagnostics.log('error', err);
          // Before it is ready this is a failed open, so the caller can try the next address
          if (cancelPrepare) cancelPrepare(new Error(String((err && err.message) || err)));
          else if (prepared && onError) onError(err);
        },
        oncurrentplaytime: (tMs) => {
          if (!ownsEngine(id)) return;
          const sec = (tMs || 0) / 1000;
          const d = readDuration();
          if (d > 0) lastKnownDuration = d;
          acceptEngineTime(sec);
        },
      });

      await prepareAvplay(id);
      diagnostics.log('prepared');
      applyDisplay();

      if (!live && startAt > 5) {
        try {
          avplay.seekTo(
            Math.floor(startAt * 1000),
            () => {},
            // Some streams refuse to seek before playback starts: try again once playing
            () => {
              if (prepared && ownsEngine(id)) seekTo(startAt);
            }
          );
          lastKnownTime = startAt;
          seekTargetSec = startAt;
        } catch (_) {
          /* ignore */
        }
      }

      avplay.play();
      startTimer();
      return;
    }

    // HTML5 fallback (simulator) — never use m3u8 (triggers missing 'hls' module)
    if (String(url).includes('.m3u8')) {
      throw new Error('HLS (.m3u8) not supported in simulator — try .ts on device');
    }

    if (!videoEl) {
      videoEl = document.createElement('video');
      videoEl.id = 'iptv-html5-player';
      videoEl.setAttribute('playsinline', 'true');
      Object.assign(videoEl.style, {
        position: 'fixed',
        zIndex: '150',
        background: 'var(--video-bg)',
        objectFit: 'contain',
      });
      document.body.appendChild(videoEl);
      videoEl.addEventListener('waiting', () => onBuffering && onBuffering(true));
      videoEl.addEventListener('playing', () => onBuffering && onBuffering(false));
      videoEl.addEventListener('ended', () => onEnded && onEnded());
      videoEl.addEventListener('error', () => {
        // Before it is ready, play() rejects and the caller tries the next address
        if (prepared && onError) onError('HTML5 media error');
      });
      ['loadedmetadata', 'canplay', 'waiting', 'stalled', 'ended', 'error'].forEach((name) =>
        videoEl.addEventListener(name, () => diagnostics.log(name))
      );
      videoEl.addEventListener('timeupdate', () => {
        if (!videoEl) return; // closed with this event still queued
        if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
          lastKnownDuration = videoEl.duration;
        }
        acceptEngineTime(videoEl.currentTime);
      });
      videoEl.addEventListener('seeked', () => {
        if (!videoEl) return;
        seekLockUntil = 0;
        seekStickyUntil = 0;
        if (Number.isFinite(videoEl.currentTime)) {
          lastKnownTime = videoEl.currentTime;
          emitTime(true);
        }
      });
    }

    const rect = displayRect();
    ['left', 'top', 'width', 'height'].forEach((k) => {
      videoEl.style[k] = `${rect[k]}px`;
    });
    videoEl.style.display = 'block';
    videoEl.src = url;
    videoEl.load();
    await videoEl.play();
    if (!live && startAt > 5) {
      videoEl.currentTime = startAt;
      lastKnownTime = startAt;
    }
    prepared = true;
    startTimer();
  }

  function play() {
    try {
      if (mode === 'avplay') window.webapis.avplay.play();
      else if (videoEl) videoEl.play();
    } catch (_) {
      /* ignore */
    }
  }

  function pause() {
    try {
      if (mode === 'avplay') window.webapis.avplay.pause();
      else if (videoEl) videoEl.pause();
    } catch (_) {
      /* ignore */
    }
  }

  function togglePlay() {
    try {
      if (mode === 'avplay') {
        const state = window.webapis.avplay.getState();
        if (state === 'PLAYING') pause();
        else play();
      } else if (videoEl) {
        if (videoEl.paused) play();
        else pause();
      }
    } catch (_) {
      /* ignore */
    }
  }

  function close() {
    const owned = ownsEngine();
    if (session) diagnostics.log('close');
    session = 0;
    clearTimer();
    if (cancelPrepare) cancelPrepare(new Error('Closed'));
    seekLockUntil = 0;
    seekStickyUntil = 0;
    try {
      if (mode === 'avplay' && owned) closeAvplayQuiet();
    } catch (_) {
      /* ignore */
    }
    if (videoEl) {
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
        videoEl.remove();
      } catch (_) {
        /* ignore */
      }
      videoEl = null;
    }
    if (owned) setAvplayPageTransparent(false);
    prepared = false;
  }

  function isPlaying() {
    try {
      if (mode === 'avplay') return window.webapis.avplay.getState() === 'PLAYING';
      return !!(videoEl && !videoEl.paused);
    } catch {
      return false;
    }
  }

  return {
    open,
    play,
    pause,
    togglePlay,
    seekTo,
    seekBy,
    close,
    applyDisplay,
    getCurrentTime,
    getDuration,
    isPlaying,
    getMode: () => mode,
    isPrepared: () => prepared,
    hasAvplay: () => mode === 'avplay',
  };
}
