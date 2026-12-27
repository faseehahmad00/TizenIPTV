import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { ToastHost, toast } from './components/Toast';
import Loader from './components/Loader';
import Player from './components/Player';
import ExitConfirm from './components/ExitConfirm';
import ConnectionError from './components/ConnectionError';
import Login from './screens/Login';
import Home from './screens/Home';
import Live from './screens/Live';
import Movies from './screens/Movies';
import MovieDetail from './screens/MovieDetail';
import Series from './screens/Series';
import SeriesDetail from './screens/SeriesDetail';
import Search from './screens/Search';
import Favorites from './screens/Favorites';
import Settings from './screens/Settings';
import Themes from './screens/Themes';
import PlaybackTest from './screens/PlaybackTest';
import ContinueWatching from './screens/ContinueWatching';
import { authenticate, createXtreamClient } from './api/xtream';
import { getSession } from './storage/session';
import {
  bindRemoteKeys,
  captureFocus,
  focusDefault,
  focusSelector,
  KEY,
  registerRemoteKeys,
  restoreFocus,
} from './navigation/focus';
import { CatalogProvider, useCatalog } from './catalog/CatalogContext';
import { registerWatching } from './storage/checkpoints';

function snapshotNav(screen, movieItem, seriesItem, detailReturn) {
  return {
    screen,
    movieItem,
    seriesItem,
    detailReturn,
    focus: captureFocus(),
  };
}

const COLOR_KEY_SCREENS = {
  [KEY.RED]: 'live',
  [KEY.GREEN]: 'movies',
  [KEY.YELLOW]: 'series',
  [KEY.BLUE]: 'search',
};

const SECTION_LABELS = { live: 'Live TV', movies: 'Movies', series: 'Series' };

/** Names what is still loading: "Loading Movies & Series…" */
function catalogLoadingMessage(sectionRefreshing) {
  const names = Object.keys(SECTION_LABELS)
    .filter((section) => sectionRefreshing[section])
    .map((section) => SECTION_LABELS[section]);
  if (!names.length) return 'Updating Live TV, Movies & Series…';
  const last = names.pop();
  return `Loading ${names.length ? `${names.join(', ')} & ` : ''}${last}…`;
}

function exitApp() {
  try {
    if (window.tizen?.application) {
      window.tizen.application.getCurrentApplication().exit();
      return;
    }
  } catch (_) {
    /* ignore */
  }
  // Browser / simulator fallback
  try {
    window.close();
  } catch (_) {
    /* ignore */
  }
}

function AuthedApp({
  session,
  client,
  onSessionChange,
  onLogout,
  initialExitConfirm = false,
}) {
  const catalog = useCatalog();
  const [screen, setScreen] = useState('home');
  const [seriesItem, setSeriesItem] = useState(null);
  const [movieItem, setMovieItem] = useState(null);
  const [playerItem, setPlayerItem] = useState(null);
  /** Where list is parked under detail: 'movies' | 'series' | 'continue' | 'search' | 'favorites' */
  const [detailReturn, setDetailReturn] = useState('movies');
  const [resumeTick, setResumeTick] = useState(0);
  const [exitConfirm, setExitConfirm] = useState(initialExitConfirm);

  const historyRef = useRef([]);
  /** What was highlighted before the player / exit dialog opened */
  const playerFocusRef = useRef(null);
  const exitFocusRef = useRef(null);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const detailReturnRef = useRef(detailReturn);
  detailReturnRef.current = detailReturn;
  const movieItemRef = useRef(movieItem);
  movieItemRef.current = movieItem;
  const seriesItemRef = useRef(seriesItem);
  seriesItemRef.current = seriesItem;
  const exitConfirmRef = useRef(exitConfirm);
  exitConfirmRef.current = exitConfirm;

  const applySnapshot = useCallback((snap) => {
    setScreen(snap.screen || 'home');
    setMovieItem(snap.movieItem || null);
    setSeriesItem(snap.seriesItem || null);
    setDetailReturn(snap.detailReturn || 'movies');
    setTimeout(() => restoreFocus(snap.focus), 50);
  }, []);

  const navigateTo = useCallback(
    (nextScreen, opts = {}) => {
      const current = snapshotNav(
        screenRef.current,
        movieItemRef.current,
        seriesItemRef.current,
        detailReturnRef.current
      );
      // Don't push duplicate if already there
      if (current.screen !== nextScreen || opts.forcePush) {
        historyRef.current.push(current);
      }

      if (opts.detailReturn != null) setDetailReturn(opts.detailReturn);
      if (opts.movieItem !== undefined) setMovieItem(opts.movieItem);
      if (opts.seriesItem !== undefined) setSeriesItem(opts.seriesItem);
      if (opts.clearMovie) setMovieItem(null);
      if (opts.clearSeries) setSeriesItem(null);
      setScreen(nextScreen);
      setExitConfirm(false);
      setTimeout(() => focusDefault(), 50);
    },
    []
  );

  const closeExitConfirm = useCallback(() => {
    setExitConfirm(false);
    setTimeout(() => restoreFocus(exitFocusRef.current), 40);
  }, []);

  const goBack = useCallback(() => {
    if (exitConfirmRef.current) {
      closeExitConfirm();
      return;
    }

    const prev = historyRef.current.pop();
    if (prev) {
      applySnapshot(prev);
      return;
    }

    // No history — ask before leaving the app
    if (screenRef.current !== 'home') {
      setMovieItem(null);
      setSeriesItem(null);
      setScreen('home');
      setTimeout(() => focusDefault(), 50);
      return;
    }
    exitFocusRef.current = captureFocus();
    setExitConfirm(true);
  }, [applySnapshot, closeExitConfirm]);

  const loadingCatalog = !catalog.ready || catalog.prefetching;

  useEffect(() => {
    if (playerItem || exitConfirm) return undefined;
    return bindRemoteKeys({
      onBack: () => goBack(),
      onMedia: (code) => {
        const target = COLOR_KEY_SCREENS[code];
        // Not while loading, and never throw away a half-typed login
        if (!target || loadingCatalog || screenRef.current === 'editLogin') return;
        if (screenRef.current === target) return;
        navigateTo(target);
        // These jump between main pages, so Back goes Home. Keeping every page visited
        // would also mean pressing Back once for each color key ever pressed.
        historyRef.current.length = 1;
      },
    });
  }, [playerItem, exitConfirm, loadingCatalog, goBack, navigateTo]);

  const startPlayback = useCallback((item) => {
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
          position: Number(item.startAt) || 0,
          duration: 0,
          seriesId: item.seriesId || '',
          season: item.season || '',
          episodeNum: item.episodeNum || '',
          seriesTitle: item.seriesTitle || '',
          startAt: item.startAt,
        });
      }
    } catch (_) {
      /* never block playback */
    }
    setPlayerItem(item);
  }, []);

  const handlePlay = useCallback(
    (item) => {
      playerFocusRef.current = captureFocus();
      startPlayback(item);
    },
    [startPlayback]
  );

  const handleSwitchEpisode = useCallback(
    (ep, index, playlist) => {
      startPlayback({
        ...ep,
        playlist,
        playlistIndex: index,
      });
    },
    [startPlayback]
  );

  const handleSwitchChannel = useCallback(
    (ch, index, channelList) => {
      startPlayback({
        ...ch,
        channelList,
        channelIndex: index,
      });
    },
    [startPlayback]
  );

  // First page after the catalog has loaded
  useEffect(() => {
    if (loadingCatalog) return undefined;
    const t = setTimeout(() => focusDefault(), 40);
    return () => clearTimeout(t);
  }, [loadingCatalog]);

  useEffect(() => {
    if (!loadingCatalog && catalog.prefetchError) {
      toast(`Could not load ${catalog.prefetchError}`, 'error');
    }
  }, [loadingCatalog, catalog.prefetchError]);

  const exitDialog = exitConfirm ? (
    <ExitConfirm onCancel={closeExitConfirm} onConfirm={exitApp} />
  ) : null;

  if (loadingCatalog) {
    return (
      <>
        <Loader
          fullScreen
          message={
            catalog.prefetchError
              ? `Catalog warning: ${catalog.prefetchError}`
              : catalogLoadingMessage(catalog.sectionRefreshing)
          }
        />
        {catalog.prefetchError ? (
          <div
            style={{
              position: 'fixed',
              bottom: 80,
              left: 0,
              right: 0,
              zIndex: 510,
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <button
              type="button"
              className="btn primary focusable"
              data-focusable="true"
              onClick={() => catalog.refreshAll()}
            >
              Retry
            </button>
          </div>
        ) : null}
        {exitDialog}
      </>
    );
  }

  return (
    <>
      {screen === 'home' ? (
        <Home session={session} onNavigate={(s) => navigateTo(s)} />
      ) : null}

      {screen === 'live' ? (
        <Live client={client} onBack={goBack} onPlay={handlePlay} />
      ) : null}

      {screen === 'continue' ||
      ((screen === 'movieDetail' || screen === 'seriesDetail') && detailReturn === 'continue') ? (
        <div className={screen === 'continue' ? 'screen-host' : 'screen-parked'}>
          <ContinueWatching
            active={screen === 'continue'}
            resumeTick={resumeTick}
            onBack={goBack}
            onOpenItem={(c) => {
              if (c.type === 'movie') {
                navigateTo('movieDetail', {
                  detailReturn: 'continue',
                  movieItem: {
                    stream_id: c.id,
                    name: c.title,
                    stream_icon: c.poster,
                    cover: c.poster,
                  },
                  clearSeries: true,
                });
                return;
              }
              if (c.type === 'episode' && c.seriesId) {
                const seriesName =
                  c.seriesTitle || String(c.title || '').split(' · ')[0] || 'Series';
                navigateTo('seriesDetail', {
                  detailReturn: 'continue',
                  seriesItem: {
                    series_id: c.seriesId,
                    name: seriesName,
                    cover: c.poster,
                    resumeEpisode: { id: c.id, extra: c.extra || '' },
                  },
                  clearMovie: true,
                });
              }
            }}
          />
        </div>
      ) : null}

      {screen === 'movies' || (screen === 'movieDetail' && detailReturn === 'movies') ? (
        <div className={screen === 'movies' ? 'screen-host' : 'screen-parked'}>
          <Movies
            onBack={goBack}
            onOpenMovie={(m) => {
              navigateTo('movieDetail', {
                detailReturn: 'movies',
                movieItem: m,
                clearSeries: true,
              });
            }}
          />
        </div>
      ) : null}

      {screen === 'movieDetail' && movieItem ? (
        <MovieDetail
          client={client}
          movie={movieItem}
          resumeTick={resumeTick}
          onBack={goBack}
          onPlay={handlePlay}
        />
      ) : null}

      {screen === 'series' || (screen === 'seriesDetail' && detailReturn === 'series') ? (
        <div className={screen === 'series' ? 'screen-host' : 'screen-parked'}>
          <Series
            onBack={goBack}
            onOpenSeries={(s) => {
              navigateTo('seriesDetail', {
                detailReturn: 'series',
                seriesItem: s,
                clearMovie: true,
              });
            }}
          />
        </div>
      ) : null}

      {screen === 'seriesDetail' && seriesItem ? (
        <SeriesDetail
          client={client}
          series={seriesItem}
          resumeTick={resumeTick}
          onBack={goBack}
          onPlay={handlePlay}
        />
      ) : null}

      {screen === 'search' || (screen === 'seriesDetail' && detailReturn === 'search') ? (
        <div className={screen === 'search' ? 'screen-host' : 'screen-parked'}>
          <Search
            client={client}
            onBack={goBack}
            onPlay={handlePlay}
            onOpenSeries={(s) => {
              navigateTo('seriesDetail', {
                detailReturn: 'search',
                seriesItem: s,
                clearMovie: true,
              });
            }}
          />
        </div>
      ) : null}

      {screen === 'favorites' || (screen === 'seriesDetail' && detailReturn === 'favorites') ? (
        <div className={screen === 'favorites' ? 'screen-host' : 'screen-parked'}>
          <Favorites
            client={client}
            onBack={goBack}
            onPlay={handlePlay}
            onOpenSeries={(s) => {
              navigateTo('seriesDetail', {
                detailReturn: 'favorites',
                seriesItem: s,
                clearMovie: true,
              });
            }}
          />
        </div>
      ) : null}

      {screen === 'settings' ? (
        <Settings
          session={session}
          onBack={goBack}
          onOpenThemes={() => navigateTo('themes')}
          onEditLogin={() => navigateTo('editLogin')}
          onPlaybackTest={() => navigateTo('playbackTest')}
          onLogout={onLogout}
        />
      ) : null}

      {screen === 'themes' ? <Themes onBack={goBack} /> : null}

      {screen === 'playbackTest' ? <PlaybackTest client={client} onBack={goBack} /> : null}

      {screen === 'editLogin' ? (
        <Login
          editing
          initial={session}
          onBack={goBack}
          onSuccess={(s) => {
            onSessionChange(s);
            goBack();
          }}
        />
      ) : null}

      {playerItem ? (
        <Player
          item={playerItem}
          startPosition={Number(playerItem.startAt) || 0}
          onClose={() => {
            setPlayerItem(null);
            setResumeTick((t) => t + 1);
            setTimeout(() => {
              // Movies: land on "Continue playing", which may have just appeared
              if (screenRef.current === 'movieDetail') focusSelector('[data-detail-play="true"]');
              else restoreFocus(playerFocusRef.current);
            }, 50);
          }}
          onSwitchEpisode={handleSwitchEpisode}
          onSwitchChannel={handleSwitchChannel}
        />
      ) : null}

      {exitDialog}
    </>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [connectError, setConnectError] = useState('');
  const [session, setSession] = useState(null);
  /** Saved login that did not sign in at startup: shown in the form to correct or retry */
  const [failedLogin, setFailedLogin] = useState(null);
  const [loginExitConfirm, setLoginExitConfirm] = useState(false);
  /** What was highlighted before the exit dialog opened */
  const loginExitFocusRef = useRef(null);

  // Renaming the playlist must not reload the catalog, so depend on the login only
  const { server, username, password } = session || {};
  const client = useMemo(
    () => (server ? createXtreamClient({ server, username, password }) : null),
    [server, username, password]
  );

  const connect = useCallback(async () => {
    const saved = getSession();
    setConnectError('');
    if (!saved) {
      setBooting(false);
      return;
    }
    setBooting(true);
    try {
      const data = await authenticate(saved.server, saved.username, saved.password);
      setSession({
        ...saved,
        userInfo: data.user_info || saved.userInfo,
        serverInfo: data.server_info || saved.serverInfo,
      });
    } catch (e) {
      if (e.isAuthError) {
        // The server refused this login: show it in the form to correct
        setFailedLogin(saved);
        toast(`Could not sign in: ${e.message || 'unknown error'}. Check your login.`, 'error');
      } else {
        // Server or network problem: the saved login is still good
        setConnectError(e.message || 'Connection failed');
      }
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    connect();
  }, [connect]);

  // An exit dialog opened while starting up has been handed to the signed-in app
  useEffect(() => {
    if (session) setLoginExitConfirm(false);
  }, [session]);

  const requestLoginExit = useCallback(() => {
    loginExitFocusRef.current = captureFocus();
    setLoginExitConfirm(true);
  }, []);
  /** From the form back to the "Can't reach your server" page */
  const closeLoginForm = useCallback(() => setFailedLogin(null), []);

  // The login form and the signed-in app handle Back themselves
  const unreachable = !!connectError && !failedLogin;
  const starting = booting || unreachable;
  useEffect(() => {
    if (!starting || loginExitConfirm) return undefined;
    return bindRemoteKeys({ onBack: requestLoginExit });
  }, [starting, loginExitConfirm, requestLoginExit]);

  useEffect(() => {
    registerRemoteKeys();
  }, []);

  const exitDialog = loginExitConfirm ? (
    <ExitConfirm
      onCancel={() => {
        setLoginExitConfirm(false);
        setTimeout(() => restoreFocus(loginExitFocusRef.current), 40);
      }}
      onConfirm={exitApp}
    />
  ) : null;

  if (booting) {
    return (
      <>
        <Loader fullScreen message="Starting HomeTV…" />
        <ToastHost />
        {exitDialog}
      </>
    );
  }

  if (unreachable) {
    return (
      <>
        <ConnectionError
          detail={connectError}
          onRetry={connect}
          onEditLogin={() => setFailedLogin(getSession())}
        />
        <ToastHost />
        {exitDialog}
      </>
    );
  }

  if (!session || !client) {
    return (
      <>
        <Login
          initial={failedLogin}
          onSuccess={(s) => {
            setFailedLogin(null);
            setConnectError('');
            setSession(s);
          }}
          onBack={connectError ? closeLoginForm : requestLoginExit}
        />
        <ToastHost />
        {exitDialog}
      </>
    );
  }

  // ToastHost is second here as well, so "Logged in" and "Logged out" survive the page change
  return (
    <>
      {/* A changed login starts over with an empty catalog, so no old channels remain */}
      <CatalogProvider key={JSON.stringify([server, username, password])} client={client} enabled>
        <AuthedApp
          session={session}
          client={client}
          initialExitConfirm={loginExitConfirm}
          onSessionChange={setSession}
          onLogout={() => {
            setFailedLogin(null);
            setSession(null);
          }}
        />
      </CatalogProvider>
      <ToastHost />
    </>
  );
}
