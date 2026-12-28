/**
 * Samsung Tizen AVPlay controller + HTML5 fallback.
 * Seek uses absolute seekTo + sticky seek-lock so UI doesn't flicker/revert.
 */

import { createPlaybackDiagnostics, detectUrlKind } from './diagnostics';
import { findChoice, readAvplayTracks, readVideoTracks, subtitleText } from './tracks';

/**
 * The TV has a single AVPlay engine, shared by every controller. The latest open() owns
 * it, so a stream that was left while still loading cannot stop the one that replaced it.
 */
let engineOwner = 0;

const FULL_SCREEN_RECT = { left: 0, top: 0, width: 1920, height: 1080 };

function hasAvplay() {
  return typeof window !== 'undefined' && window.webapis && window.webapis.avplay;
}

/**
 * AVPlay draws its picture behind the page. Samsung's guide asks for this element where the
 * video goes, placed before open(), so that the TV lets the picture through there.
 */
let avplayObject = null;

export function setAvplayPageTransparent(active, rect = FULL_SCREEN_RECT) {
  try {
    const method = active ? 'add' : 'remove';
    document.body.classList[method]('avplay-active');
    document.documentElement.classList[method]('avplay-active');
    const root = document.getElementById('root');
    if (root) root.classList[method]('avplay-active');

    if (!active) {
      if (avplayObject) avplayObject.remove();
      avplayObject = null;
      return;
    }
    if (!avplayObject) {
      avplayObject = document.createElement('object');
      avplayObject.type = 'application/avplayer';
      document.body.appendChild(avplayObject);
    }
    Object.assign(avplayObject.style, {
      position: 'fixed',
      zIndex: '-1', // under the controls, which must keep the highlight and the keys
      pointerEvents: 'none',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  } catch (_) {
    /* ignore */
  }
}

/** Samsung asks apps to hold off the screensaver while a video plays, and to allow it otherwise */
function allowScreensaver(allowed) {
  try {
    const { appcommon } = window.webapis;
    const { SCREEN_SAVER_ON, SCREEN_SAVER_OFF } = appcommon.AppCommonScreenSaverState;
    appcommon.setScreenSaver(allowed ? SCREEN_SAVER_ON : SCREEN_SAVER_OFF);
  } catch (_) {
    /* not on this TV */
  }
}

const PREPARE_TIMEOUT_MS = 18000;
const SEEK_LOCK_MS = 5000;
const SEEK_STICKY_MS = 10000;
/** How often the tracks are asked for after a start: some streams only list them after a moment */
const TRACK_READS = 20;
/** For a subtitle that comes without a time to show it */
const SUBTITLE_SEC = 6;

const NO_TRACKS = { audio: [], text: [] };

/**
 * displayRect returns where the video goes, in 1920x1080 coordinates. Default: full screen.
 * trackChoices holds what was chosen in selectTrack: { audio, text }, each { index, language }.
 * Pass the same object to the next controller to keep the choice.
 */
export function createPlayerController({
  onBuffering,
  onError,
  onEnded,
  onTimeUpdate,
  onDiagnostics,
  onTracks,
  onTrackRefused,
  onSubtitle,
  trackChoices = {},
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
  /** Samsung allows no other call until an AVPlay seek has answered, so they run one at a time */
  let seeking = false;
  /** What the person asked for. AVPlay is brought in line once a seek has answered */
  let wantsPlay = false;
  /** True until the engine has confirmed the position a stream was opened at */
  let resuming = false;
  /** True while another app is on screen and AVPlay has given up the TV's video hardware */
  let suspended = false;

  let tracks = NO_TRACKS;
  /** Index of the playing audio track and of the subtitles shown; null for unknown or off */
  let selected = { audio: null, text: null };
  let trackReadsLeft = 0;
  /** Kinds of tracks whose choice has yet to be handed to the engine */
  let pendingTracks = [];
  let subtitleUntil = 0;

  function emitTracks() {
    if (onTracks) onTracks({ ...tracks, selected: { ...selected } });
  }

  function showSubtitle(text, seconds) {
    subtitleUntil = text ? lastKnownTime + (seconds > 0 ? seconds : SUBTITLE_SEC) : 0;
    if (onSubtitle) onSubtitle(text);
  }

  function resetTracks() {
    tracks = NO_TRACKS;
    selected = { audio: null, text: null };
    trackReadsLeft = TRACK_READS;
    pendingTracks = [];
    showSubtitle('');
    emitTracks();
  }

  /** The audio track that plays, or null when the TV does not tell */
  function playingAudio() {
    if (mode === 'avplay') {
      const current = Array.prototype.find.call(
        window.webapis.avplay.getCurrentStreamInfo() || [],
        (info) => info && info.type === 'AUDIO' && Number(info.index) >= 0
      );
      return current ? Number(current.index) : null;
    }
    const on = tracks.audio.find((t) => videoEl.audioTracks[t.index].enabled);
    return on ? on.index : null;
  }

  function readTracks() {
    if (trackReadsLeft <= 0) return;
    trackReadsLeft -= 1;
    try {
      const next =
        mode === 'avplay'
          ? readAvplayTracks(window.webapis.avplay.getTotalTrackInfo())
          : readVideoTracks(videoEl);
      if (next.audio.length === tracks.audio.length && next.text.length === tracks.text.length) return;
      tracks = next;
      selected.audio = playingAudio();
      ['audio', 'text'].forEach((kind) => {
        if (trackChoices[kind] && findChoice(tracks[kind], trackChoices[kind])) addPending(kind);
      });
      // Samsung: with several audio tracks the app must pick one, or there may be no sound
      if (selected.audio == null && tracks.audio.length > 1) addPending('audio');
      emitTracks();
    } catch (e) {
      diagnostics.log('tracks-failed', e);
    }
  }

  function addPending(kind) {
    if (pendingTracks.indexOf(kind) < 0) pendingTracks.push(kind);
  }

  /** Audio can only be switched while playing, subtitles also while paused, neither during a seek */
  function canSwitch(kind) {
    if (seeking || suspended || !prepared) return false;
    if (mode !== 'avplay') return true;
    const state = window.webapis.avplay.getState();
    return state === 'PLAYING' || (kind === 'text' && state === 'PAUSED');
  }

  function switchEngineTrack(kind, index) {
    if (mode === 'avplay') {
      window.webapis.avplay.setSelectTrack(kind === 'audio' ? 'AUDIO' : 'TEXT', index);
      return;
    }
    const list = kind === 'audio' ? videoEl.audioTracks : videoEl.textTracks;
    tracks[kind].forEach((t) => {
      if (kind === 'audio') {
        list[t.index].enabled = t.index === index;
        return;
      }
      const track = list[t.index];
      track.oncuechange = null;
      track.mode = t.index === index ? 'hidden' : 'disabled'; // hidden still reports its cues
      if (t.index !== index) return;
      track.oncuechange = () => {
        const cues = Array.prototype.map.call(track.activeCues || [], (cue) => cue.text);
        showSubtitle(subtitleText(cues.join('\n')), Infinity);
      };
    });
  }

  function applyPendingTracks() {
    pendingTracks = pendingTracks.filter((kind) => {
      if (!canSwitch(kind)) return true;
      const choice = trackChoices[kind];
      const track =
        (choice && findChoice(tracks[kind], choice)) || (kind === 'audio' ? tracks.audio[0] : null);
      if (!track) return false;
      try {
        switchEngineTrack(kind, track.index);
        selected[kind] = track.index;
        diagnostics.log(`${kind}-track`, track.label);
      } catch (e) {
        diagnostics.log(`${kind}-track-refused`, e);
        delete trackChoices[kind];
        if (choice && onTrackRefused) onTrackRefused(kind);
      }
      emitTracks();
      return false;
    });
  }

  /** kind is 'audio' or 'text'. An index of null turns the subtitles off. */
  function selectTrack(kind, index) {
    const track = tracks[kind].find((t) => t.index === index);
    if (track) {
      trackChoices[kind] = { index, language: track.language };
      addPending(kind);
      applyPendingTracks();
      return;
    }
    if (kind !== 'text') return;
    // The engine may go on sending them, but nothing shows
    delete trackChoices.text;
    pendingTracks = pendingTracks.filter((k) => k !== 'text');
    selected.text = null;
    showSubtitle('');
    emitTracks();
  }

  /** Part of the clock that runs while a stream is open */
  function updateTracks() {
    if (!prepared || seeking || suspended) return;
    readTracks();
    if (pendingTracks.length) applyPendingTracks();
    if (subtitleUntil && lastKnownTime >= subtitleUntil) showSubtitle('');
  }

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
    if (!prepared || !Number.isFinite(sec) || sec < 0) return;
    if (seeking) {
      // The engine still reports the place it is leaving
      emitTime(true);
      return;
    }
    const now = Date.now();

    if (now < seekLockUntil || now < seekStickyUntil) {
      if (Math.abs(sec - seekTargetSec) <= 2.5) {
        seekLockUntil = 0;
        seekStickyUntil = 0;
        resuming = false;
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
    if (resuming) {
      resuming = false;
      // Seeks land up to about 10 s early, on a full picture. Further off means that the TV did not
      // use the place it was given to start at: ask once more, now it plays
      if (seekTargetSec - sec > 15) {
        seekTo(seekTargetSec);
        return;
      }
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
        updateTracks();
      } catch (_) {
        /* ignore */
      }
    }, 350);
  }

  function getCurrentTime() {
    const now = Date.now();
    if (seeking || now < seekLockUntil || now < seekStickyUntil) return seekTargetSec;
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
      // Fits the picture into the area without changing its shape, like the HTML5 player
      avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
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
    if (subtitleUntil) showSubtitle('');
    seekTargetSec = target;
    lastKnownTime = target;
    seekLockUntil = Date.now() + SEEK_LOCK_MS;
    seekStickyUntil = Date.now() + SEEK_STICKY_MS;
    emitTime(true);
  }

  /** After a seek: plays on or stays paused, as the person last asked */
  function applyPlayState() {
    try {
      const avplay = window.webapis.avplay;
      const playing = avplay.getState() === 'PLAYING';
      if (wantsPlay && !playing) avplay.play();
      else if (!wantsPlay && playing) avplay.pause();
    } catch (e) {
      diagnostics.log('play-refused', e);
    }
  }

  /** Moves AVPlay to seekTargetSec, then on to a newer target if one was set meanwhile */
  function runAvplaySeek() {
    const avplay = window.webapis.avplay;
    const id = session;
    const target = seekTargetSec;
    const targetMs = Math.floor(target * 1000);
    seeking = true;

    const settle = () => {
      clearTimeout(timer);
      if (!ownsEngine(id)) return;
      seeking = false;
      if (seekTargetSec !== target) runAvplaySeek();
      else applyPlayState();
    };
    const onAnswer = (moved) => {
      if (ownsEngine(id) && seekTargetSec === target) {
        // Short lock after success so late stale callbacks don't snap back
        seekLockUntil = moved ? Date.now() + 800 : 0;
        seekStickyUntil = moved ? Date.now() + 2500 : 0;
      }
      settle();
    };
    // No answer must not leave the video paused. A late one is still handled above.
    const timer = setTimeout(settle, SEEK_LOCK_MS);

    const onRefused = () => {
      if (!ownsEngine(id)) return;
      try {
        if (avplay.getState() === 'READY') {
          // Some streams refuse to seek before playback starts: try again once playing
          clearTimeout(timer);
          avplay.play();
          runAvplaySeek();
          return;
        }
        const delta = targetMs - (avplay.getCurrentTime() || 0);
        if (Math.abs(delta) < 400) onAnswer(true);
        else if (delta > 0) avplay.jumpForward(delta, () => onAnswer(true), () => onAnswer(false));
        else avplay.jumpBackward(-delta, () => onAnswer(true), () => onAnswer(false));
      } catch (_) {
        onAnswer(false);
      }
    };

    ensureSeekableState();
    try {
      // Pause → seek → play is more reliable on some Tizen 5 panels
      if (avplay.getState() === 'PLAYING') avplay.pause();
    } catch (_) {
      /* ignore */
    }
    try {
      avplay.seekTo(targetMs, () => onAnswer(true), onRefused);
    } catch (_) {
      onRefused();
    }
  }

  /**
   * Absolute seek. Locks UI time until engine confirms (±2.5s) or sticky timeout.
   */
  function seekTo(seconds) {
    if (isLive) return;
    const dur = lastKnownDuration || readDuration();
    let target = Math.max(0, Number(seconds) || 0);
    if (dur > 0) target = Math.min(target, Math.max(0, dur - 1));
    armSeekLock(target);

    if (mode === 'avplay') {
      if (!seeking) runAvplaySeek();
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
    seekTo(getCurrentTime() + deltaSeconds);
  }

  /** Home, another app or power off. Samsung asks for suspend and restore here, not pause and play */
  function onVisibility() {
    if (mode !== 'avplay' || !prepared || !ownsEngine()) return;
    try {
      if (document.hidden) {
        window.webapis.avplay.suspend();
        suspended = true;
      } else if (suspended) {
        suspended = false;
        window.webapis.avplay.restore();
        ['audio', 'text'].forEach((kind) => {
          if (trackChoices[kind]) addPending(kind);
        });
        if (!isLive) {
          // Same as opening it at a saved place: keep that until the engine is back there
          resuming = true;
          armSeekLock(lastKnownTime);
        }
      }
      diagnostics.log(document.hidden ? 'suspended' : 'restored');
    } catch (e) {
      diagnostics.log('suspend-failed', e);
      // Could not come back: an error opens the stream again at the same place
      if (!document.hidden && onError) onError(e);
    }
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
    document.addEventListener('visibilitychange', onVisibility);
    try {
      await openStream(id, url, options);
      allowScreensaver(false);
      diagnostics.log('playing');
    } catch (e) {
      if (id === session) diagnostics.log('open-failed', e);
      throw e;
    }
  }

  async function openStream(id, url, { live = false, startAt = 0 }) {
    prepared = false;
    isLive = !!live;
    seeking = false;
    suspended = false;
    resuming = !live && startAt > 5;
    resetTracks();
    seekLockUntil = 0;
    seekStickyUntil = 0;
    lastKnownTime = !live && startAt > 0 ? startAt : 0;
    lastKnownDuration = 0;
    seekTargetSec = lastKnownTime;

    if (mode === 'avplay') {
      setAvplayPageTransparent(true, displayRect());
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
        onsubtitlechange: (durationMs, text, type) => {
          // Type 1 is a picture, which comes as raw data
          if (!ownsEngine(id) || seeking || selected.text == null || String(type) === '1') return;
          showSubtitle(subtitleText(text), Number(durationMs) / 1000);
        },
      });

      await prepareAvplay(id);
      diagnostics.log('prepared');
      applyDisplay();

      wantsPlay = true;
      if (resuming) seekTo(startAt);
      try {
        avplay.play();
      } catch (e) {
        // Refused while the seek runs: it starts to play once that has answered
        if (!seeking) throw e;
      }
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
    if (resuming) seekTo(startAt);
    prepared = true;
    startTimer();
  }

  function play() {
    wantsPlay = true;
    allowScreensaver(false);
    if (seeking) return;
    try {
      if (mode === 'avplay') window.webapis.avplay.play();
      else if (videoEl) videoEl.play();
    } catch (_) {
      /* ignore */
    }
  }

  function pause() {
    wantsPlay = false;
    allowScreensaver(true);
    if (seeking) return;
    try {
      if (mode === 'avplay') window.webapis.avplay.pause();
      else if (videoEl) videoEl.pause();
    } catch (_) {
      /* ignore */
    }
  }

  function togglePlay() {
    if (isPlaying()) pause();
    else play();
  }

  function close() {
    const owned = ownsEngine();
    if (session) diagnostics.log('close');
    session = 0;
    document.removeEventListener('visibilitychange', onVisibility);
    clearTimer();
    if (cancelPrepare) cancelPrepare(new Error('Closed'));
    seeking = false;
    wantsPlay = false;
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
    if (owned) {
      setAvplayPageTransparent(false);
      allowScreensaver(true);
    }
    prepared = false;
  }

  function isPlaying() {
    if (seeking) return wantsPlay;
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
    selectTrack,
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
