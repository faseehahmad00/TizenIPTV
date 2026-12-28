import { useEffect, useRef, useState, useCallback } from 'react';
import { createPlayerController } from '../player/avplay';
import { bindRemoteKeys, KEY, ensureFocus, focusSelector, moveFocus } from '../navigation/focus';
import { saveCheckpoint, finishWatching, isNearlyFinished, registerWatching } from '../storage/checkpoints';
import {
  EMPTY_DIAGNOSTICS,
  detectUrlKind,
  formatDiagnosticsEntry,
  sanitizeText,
} from '../player/diagnostics';
import { storageKey } from '../storage/keys';
import { Icon } from './Icons';
import NowNext from './NowNext';
import NextEpisodeCard from './NextEpisodeCard';
import TrackMenu from './TrackMenu';
import { toast } from './Toast';
import './Player.css';

const RETRY_DELAYS_MS = [10000, 20000, 3000];
/** A stream open this long was working, even if the TV reported no time for it */
const STABLE_MS = 60 * 1000;
/** Save often — 2 min alone is too sparse if pause hooks miss */
const CHECKPOINT_INTERVAL_MS = 30 * 1000;

/** The next episode is announced this long before the end */
const NEXT_CARD_SEC = 15;
/** Time to answer when an episode ended without that, such as when its length is not known */
const NEXT_AFTER_END_SEC = 10;
/** Shorter videos would show it for much of their time */
const NEXT_MIN_LENGTH_SEC = 60;

const DIAGNOSTICS_KEY = storageKey('debug_playback');

function readDiagnosticsFlag() {
  try {
    return localStorage.getItem(DIAGNOSTICS_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function formatName(url) {
  const kind = detectUrlKind(url);
  return kind === 'unknown' ? 'other' : kind.toUpperCase();
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default function Player({
  client,
  item,
  startPosition = 0,
  onClose,
  onSwitchEpisode,
  onSwitchChannel,
}) {
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsVisibleRef = useRef(true);
  const rootRef = useRef(null);
  const [buffering, setBuffering] = useState(false);
  const [current, setCurrent] = useState(startPosition || 0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(false);
  const [retryLabel, setRetryLabel] = useState('');
  const [sliderPct, setSliderPct] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [diagnosticsOn, setDiagnosticsOn] = useState(readDiagnosticsFlag);
  const [diagnostics, setDiagnostics] = useState(EMPTY_DIAGNOSTICS);

  /** From the controller: { audio, text, selected } */
  const [tracks, setTracks] = useState(null);
  const [subtitle, setSubtitle] = useState('');
  const [trackMenuOpen, setTrackMenuOpen] = useState(false);
  /** Kept for the next episode or channel, until the player closes */
  const trackChoicesRef = useRef({});
  const hasTrackChoice = !!tracks && (tracks.audio.length > 1 || tracks.text.length > 0);
  const trackMenuShown = trackMenuOpen && hasTrackChoice;

  const playerRef = useRef(null);
  const hideTimer = useRef(null);
  const resumeAtRef = useRef(startPosition || 0);
  const urlIndexRef = useRef(0);
  const draggingRef = useRef(false);
  const durationRef = useRef(0);
  const scrubCommitTimer = useRef(null);
  const lastCommitAt = useRef(0);
  const sliderPctRef = useRef(0);
  const itemRef = useRef(item);
  itemRef.current = item;
  const currentRef = useRef(startPosition || 0);
  const durationUiRef = useRef(0);

  /** Id of a title that was played to the end: closing it must not save a place in it again */
  const finishedRef = useRef(null);
  const markFinished = useCallback((it) => {
    finishedRef.current = it.id;
    finishWatching(it);
  }, []);

  const persistProgress = useCallback((force = false, target = null) => {
    try {
      const it = target || itemRef.current;
      if (!it || it.live || it.type === 'live') return;
      if (finishedRef.current === it.id) return;
      if (!it.type || it.id == null || it.id === '') return;

      const p = playerRef.current;
      let t = Number(resumeAtRef.current) || Number(currentRef.current) || 0;
      try {
        if (p) {
          const pt = p.getCurrentTime();
          if (progressedRef.current && Number.isFinite(pt) && pt > 0) t = pt;
        }
      } catch (_) {
        /* keep UI time */
      }

      let d = Math.max(Number(durationRef.current) || 0, Number(durationUiRef.current) || 0);
      try {
        if (p) {
          const pd = p.getDuration();
          if (Number.isFinite(pd) && pd > 0) d = Math.max(d, pd);
        }
      } catch (_) {
        /* ignore */
      }

      if (!force && t < 5) return;

      const ok = saveCheckpoint({
        type: it.type,
        id: it.id,
        extra: it.extra || '',
        title: it.title || '',
        poster: it.poster || '',
        url: it.url || '',
        ext: it.ext || '',
        position: t,
        duration: d,
        seriesId: it.seriesId || '',
        season: it.season || '',
        episodeNum: it.episodeNum || '',
        seriesTitle: it.seriesTitle || '',
      });
      return ok;
    } catch (_) {
      return false;
    }
  }, []);

  const exitPlayer = useCallback(() => {
    try {
      persistProgress(true);
    } catch (_) {
      /* ignore */
    }
    try {
      playerRef.current?.close();
    } catch (_) {
      /* ignore */
    }
    onClose();
  }, [onClose, persistProgress]);

  const exitPlayerRef = useRef(exitPlayer);
  exitPlayerRef.current = exitPlayer;
  /** The episode is over and the next one is counted down */
  const endedRef = useRef(false);
  const persistProgressRef = useRef(persistProgress);
  persistProgressRef.current = persistProgress;
  const openedAtRef = useRef(0);
  /** True once the current stream has really played: its format works and its clock can be saved */
  const progressedRef = useRef(false);
  const switchChannelRef = useRef(null);
  /** What the media, channel and color keys do, also while the track menu is open */
  const mediaKeyRef = useRef(null);

  const playlist = item.playlist || null;
  const playlistIndex = typeof item.playlistIndex === 'number' ? item.playlistIndex : -1;
  const hasPrevEp = playlist && playlistIndex > 0;
  const hasNextEp = playlist && playlistIndex >= 0 && playlistIndex < playlist.length - 1;
  const isSeries = !!playlist;
  const channelList = item.channelList || null;
  const channelIndex = typeof item.channelIndex === 'number' ? item.channelIndex : -1;
  const hasPrevCh = channelList && channelIndex > 0;
  const hasNextCh = channelList && channelIndex >= 0 && channelIndex < channelList.length - 1;
  const urlList = item.urlList && item.urlList.length ? item.urlList : [item.url];

  /** Cancelled for the episode that is playing: at its end the player closes */
  const [nextCancelled, setNextCancelled] = useState(false);
  /** Seconds left before the next episode once this one has ended, null while it plays */
  const [endCountdown, setEndCountdown] = useState(null);
  const ended = endCountdown != null;
  endedRef.current = ended;
  const remaining = duration - current;
  const nearEnd =
    progressedRef.current &&
    !dragging &&
    duration >= NEXT_MIN_LENGTH_SEC &&
    remaining <= NEXT_CARD_SEC &&
    remaining >= -2;
  const nextCardOpen = !!hasNextEp && !nextCancelled && (ended || (nearEnd && !trackMenuShown));
  const nextCardRef = useRef(null);
  const nextCardOpenRef = useRef(false);
  nextCardOpenRef.current = nextCardOpen;
  const nextCancelledRef = useRef(false);
  nextCancelledRef.current = nextCancelled;

  const playNextRef = useRef(null);
  playNextRef.current = () => {
    markFinished(item);
    // Nothing of this episode's end may show for the next one
    progressedRef.current = false;
    setEndCountdown(null);
    onSwitchEpisode(playlist[playlistIndex + 1], playlistIndex + 1, playlist);
  };

  const cancelNextRef = useRef(null);
  cancelNextRef.current = () => {
    if (ended) {
      exitPlayer();
      return;
    }
    setNextCancelled(true);
    setTimeout(() => {
      if (controlsVisibleRef.current) ensureFocus();
    }, 0);
  };

  const bumpControls = useCallback(() => {
    controlsVisibleRef.current = true;
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      controlsVisibleRef.current = false;
      setControlsVisible(false);
    }, 4500);
  }, []);

  const toggleDiagnostics = useCallback(() => {
    setDiagnosticsOn((on) => {
      try {
        localStorage.setItem(DIAGNOSTICS_KEY, on ? '0' : '1');
      } catch (_) {
        /* lasts until the player closes */
      }
      return !on;
    });
  }, []);

  const syncPaused = useCallback(() => {
    const p = playerRef.current;
    if (p) setPaused(!p.isPlaying());
  }, []);

  /** Set once every retry has failed: starts over at the same place */
  const tryAgainRef = useRef(null);

  const togglePlay = useCallback(() => {
    if (endedRef.current) {
      playNextRef.current();
      return;
    }
    if (tryAgainRef.current) {
      tryAgainRef.current();
      return;
    }
    const p = playerRef.current;
    if (!p) return;
    const wasPlaying = p.isPlaying();
    p.togglePlay();
    syncPaused();
    if (wasPlaying) persistProgressRef.current(true);
  }, [syncPaused]);

  const setPct = useCallback((pct) => {
    const clamped = Math.max(0, Math.min(100, pct));
    sliderPctRef.current = clamped;
    setSliderPct(clamped);
    return clamped;
  }, []);

  const commitSeekSeconds = useCallback(
    (sec) => {
      if (item.live) return;
      const p = playerRef.current;
      if (!p || !p.isPrepared()) return;
      const now = Date.now();
      if (now - lastCommitAt.current < 200) return;
      lastCommitAt.current = now;

      const d = durationRef.current || p.getDuration() || 0;
      const target = Math.max(0, d > 0 ? Math.min(sec, d - 1) : sec);
      resumeAtRef.current = target;
      currentRef.current = target;
      finishedRef.current = null;
      setCurrent(target);
      if (d > 0) setPct(Math.min(100, (target / d) * 100));
      p.seekTo(target);
      bumpControls();
    },
    [item.live, bumpControls, setPct]
  );

  const doSeekBy = useCallback(
    (delta) => {
      if (item.live) return;
      const p = playerRef.current;
      if (!p || !p.isPrepared()) return;
      const base = p.getCurrentTime() || resumeAtRef.current || 0;
      commitSeekSeconds(base + delta);
    },
    [item.live, commitSeekSeconds]
  );

  const previewPct = useCallback(
    (pct) => {
      draggingRef.current = true;
      setDragging(true);
      const clamped = setPct(pct);
      const d = durationRef.current;
      if (d > 0) setCurrent((clamped / 100) * d);
      bumpControls();
      if (scrubCommitTimer.current) clearTimeout(scrubCommitTimer.current);
      scrubCommitTimer.current = setTimeout(() => {
        const dur = durationRef.current;
        if (dur > 0) commitSeekSeconds((clamped / 100) * dur);
        draggingRef.current = false;
        setDragging(false);
        scrubCommitTimer.current = null;
      }, 450);
    },
    [bumpControls, commitSeekSeconds, setPct]
  );

  useEffect(() => {
    let cancelled = false;
    let retrying = false;
    let retriesUsed = 0;
    setNextCancelled(false);
    setEndCountdown(null);
    setTrackMenuOpen(false);
    finishedRef.current = null;
    progressedRef.current = false;
    let playedSec = 0;
    let lastSec = 0;
    resumeAtRef.current = startPosition || 0;
    currentRef.current = startPosition || 0;
    urlIndexRef.current = 0;
    setCurrent(startPosition || 0);
    sliderPctRef.current = 0;
    setSliderPct(0);
    setDuration(0);
    durationRef.current = 0;
    durationUiRef.current = 0;

    // Ensure continue-watching has this title as soon as player opens
    try {
      if (item && !item.live && item.type !== 'live' && item.type && item.id != null) {
        registerWatching({
          type: item.type,
          id: item.id,
          extra: item.extra || '',
          title: item.title || '',
          poster: item.poster || '',
          url: item.url || '',
          ext: item.ext || '',
          position: startPosition || 0,
          duration: 0,
          seriesId: item.seriesId || '',
          season: item.season || '',
          episodeNum: item.episodeNum || '',
          seriesTitle: item.seriesTitle || '',
          startAt: startPosition,
        });
      }
    } catch (_) {
      /* never block playback */
    }

    openedAtRef.current = Date.now();

    const controller = createPlayerController({
      onBuffering: (v) => {
        if (!retrying) setBuffering(v);
      },
      onError: async (err) => {
        if (cancelled || retrying) return;
        const next = urlIndexRef.current + 1;
        if (!item.live && !progressedRef.current && next < urlList.length) {
          // It opened but this TV cannot play it: go straight to the next format
          try {
            await openFailFast(resumeAtRef.current, next);
            if (!cancelled) onOpened();
            return;
          } catch (_) {
            /* fall through to the timed retries */
          }
        }
        if (!cancelled) await runRetries(String(err || 'Playback error'));
      },
      onEnded: () => {
        if (cancelled) return;
        const it = itemRef.current;
        const t = Math.max(currentRef.current || 0, resumeAtRef.current || 0);
        const d = Math.max(durationRef.current || 0, durationUiRef.current || 0);
        const aliveMs = Date.now() - (openedAtRef.current || 0);

        // Early ones can be bogus (common with some Xtream/AVPlay streams), and a channel has no end
        if (it?.live || (aliveMs < 20000 && !isNearlyFinished(t, d))) {
          persistProgressRef.current(true);
          // If the TV counts no time for a channel, nothing shows whether an early one is bogus
          if (!it?.live || playedSec > 0 || aliveMs >= 20000) checkStopped();
          return;
        }

        // Some streams never tell their length: then the end itself is all there is to go by
        if (it && !it.live && (d <= 0 || t >= d - 5 || isNearlyFinished(t, d))) {
          markFinished(it);
        } else if (it && !it.live) {
          try {
            persistProgressRef.current(true);
          } catch (_) {
            /* ignore */
          }
        }
        if (!hasNextEp || !onSwitchEpisode || nextCancelledRef.current) exitPlayerRef.current();
        else if (nextCardOpenRef.current) playNextRef.current();
        else {
          setTrackMenuOpen(false);
          setEndCountdown(NEXT_AFTER_END_SEC);
        }
      },
      trackChoices: trackChoicesRef.current,
      onTracks: (next) => {
        if (cancelled) return;
        setTracks(next);
        // A new start: the menu must not come back by itself
        if (!next.audio.length && !next.text.length) setTrackMenuOpen(false);
      },
      onTrackRefused: (kind) => {
        if (!cancelled) toast(`This TV could not switch the ${kind === 'text' ? 'subtitles' : 'audio'}`, 'error');
      },
      onSubtitle: (text) => {
        if (!cancelled) setSubtitle(text);
      },
      onDiagnostics: (next) => {
        if (!cancelled) setDiagnostics(next);
      },
      onTimeUpdate: (t, d) => {
        if (t > lastSec && t - lastSec < 2) playedSec += t - lastSec;
        lastSec = t;
        if (playedSec > 2) {
          progressedRef.current = true;
          retriesUsed = 0;
        }
        if (draggingRef.current) return;
        if (d > 0) {
          durationRef.current = d;
          durationUiRef.current = d;
          setDuration(d);
        }
        currentRef.current = t;
        setCurrent(t);
        // A stream that fails right away must not replace the saved place
        if (progressedRef.current) resumeAtRef.current = t;
        if (d > 0) setPct(Math.min(100, (t / d) * 100));
      },
    });
    playerRef.current = controller;

    // Periodic continue-watching save (every 30 seconds)
    const checkpointTimer = setInterval(() => {
      if (cancelled) return;
      persistProgressRef.current();
    }, CHECKPOINT_INTERVAL_MS);

    async function tryOpen(url, startAt) {
      progressedRef.current = false;
      playedSec = 0;
      lastSec = item.live ? 0 : startAt || 0;
      await controller.open(url, { live: !!item.live, startAt: item.live ? 0 : startAt });
    }

    function onOpened() {
      openedAtRef.current = Date.now();
      setRetryLabel('');
      setBuffering(false);
      setPaused(false);
      bumpControls();
    }

    async function openFailFast(startAt, firstIndex = 0) {
      let lastError = null;
      for (let i = firstIndex; i < urlList.length; i++) {
        if (cancelled) return;
        const url = urlList[i] || item.url;
        urlIndexRef.current = i;
        if (i > 0 && !item.live) {
          setBuffering(true);
          setRetryLabel(`Trying another format (${formatName(url)})…`);
        }
        try {
          await tryOpen(url, startAt);
          return;
        } catch (e) {
          lastError = e;
          try {
            controller.close();
          } catch (_) {
            /* ignore */
          }
        }
      }
      throw lastError || new Error('All stream URLs failed');
    }

    async function runRetries(reason) {
      if (retrying || cancelled) return;
      retrying = true;
      const startAt = item.live ? 0 : resumeAtRef.current || 0;
      const keepFormat = !item.live && progressedRef.current;
      let lastError = reason;
      try {
        controller.close();
      } catch (_) {
        /* ignore */
      }

      // Streams that open but never play share one set of retries, so this always ends
      if (Date.now() - openedAtRef.current > STABLE_MS) retriesUsed = 0;

      for (let attempt = retriesUsed + 1; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        if (cancelled) return;
        retriesUsed = attempt;
        const delay = RETRY_DELAYS_MS[attempt - 1];
        setRetryLabel(`Failed — retry ${attempt}/3 in ${Math.round(delay / 1000)}s…`);
        setBuffering(true);
        await sleep(delay);
        if (cancelled) return;

        setRetryLabel(`Retrying ${attempt}/3…`);
        try {
          if (urlList.length > 1) {
            // A movie that was already playing only lost its connection: same format first
            const first = (urlIndexRef.current + (keepFormat ? 0 : 1)) % urlList.length;
            const rotated = [...urlList.slice(first), ...urlList.slice(0, first)];
            let opened = false;
            let err = null;
            for (let i = 0; i < rotated.length; i++) {
              try {
                await tryOpen(rotated[i], startAt);
                urlIndexRef.current = (first + i) % urlList.length;
                opened = true;
                break;
              } catch (e) {
                if (cancelled) return;
                err = e;
                try {
                  controller.close();
                } catch (_) {
                  /* ignore */
                }
              }
            }
            if (!opened) throw err || new Error('Retry failed');
          } else {
            await tryOpen(item.url, startAt);
          }
          if (cancelled) return;
          retrying = false;
          onOpened();
          return;
        } catch (e) {
          if (cancelled) return;
          lastError = e?.message || String(e);
          try {
            controller.close();
          } catch (_) {
            /* ignore */
          }
        }
      }
      setBuffering(false);
      setPaused(true);
      retrying = false;
      tryAgainRef.current = start;
      const what = item.live ? 'channel' : 'video';
      setRetryLabel(
        `Could not play this ${what}: ${sanitizeText(lastError)}\nPress OK to try again or Back to leave`
      );
      bumpControls();
      focusPlay();
    }

    /** The TV says it is over before the end. The connection was lost, unless the clock still runs */
    function checkStopped() {
      const stoppedAt = currentRef.current;
      setTimeout(() => {
        if (!cancelled && currentRef.current < stoppedAt + 1) runRetries('The stream stopped');
      }, 3000);
    }

    async function start() {
      tryAgainRef.current = null;
      retriesUsed = 0;
      setRetryLabel('');
      setBuffering(true);
      try {
        await openFailFast(resumeAtRef.current);
        if (cancelled) return;
        onOpened();
        setTimeout(() => ensureFocus(), 80);
      } catch (e) {
        if (!cancelled) await runRetries(e?.message || 'Failed to start playback');
      }
    }
    start();

    const focusPlay = () => setTimeout(() => focusSelector('[data-player-play="true"]'), 50);

    mediaKeyRef.current = (code) => {
      if (!endedRef.current) bumpControls();
      else if (code === KEY.PAUSE || code === KEY.FF || code === KEY.REW) return;
      if (code === KEY.YELLOW) {
        toggleDiagnostics();
      } else if (code === KEY.CH_UP || code === KEY.CH_DOWN) {
        if (item.live) switchChannelRef.current(code === KEY.CH_UP ? 1 : -1);
      } else if (code === KEY.PLAY) {
        if (!controller.isPlaying()) togglePlay();
      } else if (code === KEY.PAUSE) {
        controller.pause();
        setPaused(true);
        persistProgressRef.current(true);
      } else if (code === KEY.PLAY_PAUSE || code === KEY.MEDIA_PLAY_PAUSE) {
        togglePlay();
      } else if (code === KEY.STOP) {
        exitPlayerRef.current();
      } else if (code === KEY.FF && !item.live) {
        doSeekBy(30);
      } else if (code === KEY.REW && !item.live) {
        doSeekBy(-30);
      }
    };

    const unbind = bindRemoteKeys({
      root: () => rootRef.current,
      onBack: () => {
        if (nextCardOpenRef.current) cancelNextRef.current();
        else exitPlayerRef.current();
      },
      onArrow: (dir) => {
        const wasHidden = !controlsVisibleRef.current;
        if (nextCardOpenRef.current && (endedRef.current || (wasHidden && dir !== 'up'))) {
          // The card has the keys. Up brings the controls while the episode still plays
          moveFocus(dir, nextCardRef.current);
          return true;
        }
        bumpControls();
        if (wasHidden) {
          // First press only brings the controls back
          focusPlay();
          return true;
        }
        const el = document.activeElement;
        if (!item.live && el && el.classList.contains('player-seek') && (dir === 'left' || dir === 'right')) {
          const d = durationRef.current;
          const stepPct = d > 0 ? Math.max(0.5, (30 / d) * 100) : 2;
          const next = sliderPctRef.current + (dir === 'right' ? stepPct : -stepPct);
          previewPct(next);
          return true; // consume — don't move focus
        }
        return false;
      },
      onEnter: () => {
        const wasHidden = !controlsVisibleRef.current;
        if (nextCardOpenRef.current && nextCardRef.current.contains(document.activeElement)) {
          document.activeElement.click();
          return;
        }
        bumpControls();
        if (wasHidden) focusPlay();
        const el = wasHidden ? null : document.activeElement;
        if (el && el.classList.contains('player-seek')) {
          if (scrubCommitTimer.current) {
            clearTimeout(scrubCommitTimer.current);
            scrubCommitTimer.current = null;
          }
          const d = durationRef.current;
          if (d > 0 && draggingRef.current) {
            commitSeekSeconds((sliderPctRef.current / 100) * d);
            draggingRef.current = false;
            setDragging(false);
          }
          return;
        }
        if (el && el.getAttribute('data-focusable') === 'true' && el.tagName !== 'INPUT') {
          el.click();
          return;
        }
        togglePlay();
      },
      onMedia: (code) => mediaKeyRef.current(code),
    });

    setTimeout(() => ensureFocus(), 0);

    return () => {
      cancelled = true;
      clearInterval(checkpointTimer);
      try {
        // itemRef already points at the next episode here, so name the one being closed
        persistProgressRef.current(true, item);
      } catch (_) {
        /* ignore */
      }
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (scrubCommitTimer.current) clearTimeout(scrubCommitTimer.current);
      scrubCommitTimer.current = null;
      draggingRef.current = false;
      setDragging(false);
      unbind();
      try {
        controller.close();
      } catch (_) {
        /* ignore */
      }
    };
  }, [item.url, item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (endCountdown == null) return undefined;
    if (endCountdown <= 0) {
      playNextRef.current();
      return undefined;
    }
    const t = setTimeout(() => setEndCountdown(endCountdown - 1), 1000);
    return () => clearTimeout(t);
  }, [endCountdown]);

  // The highlight goes to the card, but not away from controls that are in use
  useEffect(() => {
    if (nextCardOpen && (ended || !controlsVisible)) {
      focusSelector('[data-next-play="true"]', nextCardRef.current);
    }
  }, [nextCardOpen, ended, controlsVisible]);

  // Home, another app or power off: the TV may never come back to this page
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) persistProgressRef.current(true);
      else setTimeout(syncPaused, 1000);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncPaused]);

  // Any pause (UI / remote) → save continue watching
  useEffect(() => {
    if (!paused || item.live || item.type === 'live') return undefined;
    const t = setTimeout(() => {
      try {
        persistProgressRef.current(true);
      } catch (_) {
        /* ignore */
      }
    }, 80);
    return () => clearTimeout(t);
  }, [paused, item.live, item.type]);

  function onSliderInput(e) {
    const pct = Number(e.target.value);
    draggingRef.current = true;
    setDragging(true);
    setPct(pct);
    const d = durationRef.current;
    if (d > 0) {
      const next = (pct / 100) * d;
      currentRef.current = next;
      setCurrent(next);
    }
    bumpControls();
  }

  function onSliderCommit(e) {
    const pct = setPct(Number(e.target.value));
    const d = durationRef.current;
    if (d > 0) commitSeekSeconds((pct / 100) * d);
    draggingRef.current = false;
    setDragging(false);
  }

  function switchEpisode(delta) {
    if (!playlist || !onSwitchEpisode) return;
    if (delta > 0 && nextCardOpen) {
      playNextRef.current();
      return;
    }
    const next = playlistIndex + delta;
    if (next < 0 || next >= playlist.length) return;
    persistProgress(true);
    onSwitchEpisode(playlist[next], next, playlist);
  }

  function switchChannel(delta) {
    if (!channelList || !onSwitchChannel) return;
    const next = channelIndex + delta;
    if (next < 0 || next >= channelList.length) return;
    onSwitchChannel(channelList[next], next, channelList);
  }

  switchChannelRef.current = switchChannel;

  const displayCurrent = dragging
    ? duration > 0
      ? (sliderPct / 100) * duration
      : current
    : current;

  return (
    <div
      ref={rootRef}
      className="player-overlay"
      onMouseMove={bumpControls}
      onClick={() => {
        if (!controlsVisible) bumpControls();
      }}
    >
      <div className="player-backdrop" />

      {buffering || retryLabel ? (
        <div className="player-buffer">{retryLabel || 'Buffering…'}</div>
      ) : null}

      {diagnosticsOn ? (
        <div className="player-diagnostics">
          <div className="player-diagnostics-head">
            Playback details · {diagnostics.context.playerType} · {diagnostics.context.urlKind}
            {diagnostics.context.live ? ' · live' : ''}
          </div>
          <div>{diagnostics.context.url}</div>
          {diagnostics.entries.map((entry, i) => (
            <div key={i} className="player-diagnostics-line">
              {formatDiagnosticsEntry(entry)}
            </div>
          ))}
        </div>
      ) : null}

      {nextCardOpen ? (
        <NextEpisodeCard
          cardRef={nextCardRef}
          episode={playlist[playlistIndex + 1]}
          seconds={ended ? endCountdown : Math.max(0, Math.ceil(remaining))}
          onPlay={() => playNextRef.current()}
          onCancel={() => cancelNextRef.current()}
        />
      ) : null}

      {subtitle ? (
        <div className={`player-subtitle ${controlsVisible && !ended ? 'is-raised' : ''}`}>
          <span>{subtitle}</span>
        </div>
      ) : null}

      {trackMenuShown ? (
        <TrackMenu
          tracks={tracks}
          onSelect={(kind, index) => playerRef.current?.selectTrack(kind, index)}
          onMedia={(code) => mediaKeyRef.current(code)}
          onClose={() => {
            setTrackMenuOpen(false);
            bumpControls();
            setTimeout(() => focusSelector('[data-player-tracks="true"]'), 50);
          }}
        />
      ) : null}

      <div className={`player-ui ${controlsVisible && !ended && !trackMenuShown ? 'is-visible' : 'is-hidden'}`}>
        <div className="player-top">
          <div className="player-top-left">
            <button
              type="button"
              className="icon-btn player-back-icon focusable"
              data-focusable="true"
              aria-label="Back"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                exitPlayer();
              }}
            >
              <Icon name="back" size={28} />
            </button>
            <div>
              <div className="player-title">{item.title}</div>
              {item.subtitle ? <div className="player-sub">{item.subtitle}</div> : null}
            </div>
          </div>
          {hasTrackChoice ? (
            <button
              type="button"
              className="player-chip player-tracks-btn focusable"
              data-focusable="true"
              data-player-tracks="true"
              onClick={() => setTrackMenuOpen(true)}
            >
              {[tracks.audio.length > 1 && 'Audio', tracks.text.length > 0 && 'Subtitles']
                .filter(Boolean)
                .join(' & ')}
            </button>
          ) : null}
        </div>

        <div className="player-center-zone">
          <button
            type="button"
            className="player-play-btn focusable"
            data-focusable="true"
            data-autofocus="true"
            data-player-play="true"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              togglePlay();
              bumpControls();
            }}
          >
            <Icon name={paused ? 'play' : 'pause'} size={44} />
          </button>
        </div>

        <div className="player-bottom">
          {!item.live ? (
            <>
              <div className="player-time-row">
                <span>{formatTime(displayCurrent)}</span>
                <span>{formatTime(duration)}</span>
              </div>
              <div className="player-seek-wrap">
                <div className="player-seek-fill" style={{ width: `${sliderPct}%` }} />
                <input
                  type="range"
                  className="player-seek focusable"
                  data-focusable="true"
                  min={0}
                  max={100}
                  step={0.05}
                  value={sliderPct}
                  onFocus={bumpControls}
                  onMouseDown={() => {
                    draggingRef.current = true;
                    setDragging(true);
                  }}
                  onTouchStart={() => {
                    draggingRef.current = true;
                    setDragging(true);
                  }}
                  onInput={onSliderInput}
                  onChange={onSliderCommit}
                  onMouseUp={onSliderCommit}
                  onTouchEnd={onSliderCommit}
                  onBlur={() => {
                    if (scrubCommitTimer.current) return;
                    draggingRef.current = false;
                    setDragging(false);
                  }}
                />
              </div>

              <div className="player-transport" data-focus-row>
                <button
                  type="button"
                  className="player-chip focusable"
                  data-focusable="true"
                  aria-label="Rewind 30 seconds"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    doSeekBy(-30);
                  }}
                >
                  <Icon name="rewind" size={28} />
                </button>

                {isSeries ? (
                  <button
                    type="button"
                    className="player-chip focusable"
                    data-focusable="true"
                    disabled={!hasPrevEp}
                    aria-label="Previous episode"
                    onClick={() => switchEpisode(-1)}
                  >
                    <Icon name="prev" size={26} />
                    <span>Ep</span>
                  </button>
                ) : null}

                {isSeries ? (
                  <button
                    type="button"
                    className="player-chip focusable"
                    data-focusable="true"
                    disabled={!hasNextEp}
                    aria-label="Next episode"
                    onClick={() => switchEpisode(1)}
                  >
                    <span>Ep</span>
                    <Icon name="next" size={26} />
                  </button>
                ) : null}

                <button
                  type="button"
                  className="player-chip focusable"
                  data-focusable="true"
                  aria-label="Forward 30 seconds"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    doSeekBy(30);
                  }}
                >
                  <Icon name="forward" size={28} />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="player-guide">
                <NowNext compact client={client} streamId={item.id} />
              </div>
              <div className="player-transport player-live-transport" data-focus-row>
                <span className="badge">LIVE</span>
                <button
                  type="button"
                  className="player-chip focusable"
                  data-focusable="true"
                  disabled={!hasPrevCh}
                  aria-label="Previous channel"
                  onClick={() => switchChannel(-1)}
                >
                  <Icon name="prev" size={26} />
                </button>
                <button
                  type="button"
                  className="player-chip focusable"
                  data-focusable="true"
                  disabled={!hasNextCh}
                  aria-label="Next channel"
                  onClick={() => switchChannel(1)}
                >
                  <Icon name="next" size={26} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
