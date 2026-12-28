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
import { getPlaylists, getSession, setActivePlaylist } from './storage/session';
import {
  bindRemoteKeys,
  captureFocus,
  ensureFocus,
  focusDefault,
  focusSelector,
  KEY,
  registerRemoteKeys,
  restoreFocus,
} from './navigation/focus';
import { CatalogProvider, useCatalog } from './catalog/CatalogContext';
import { hasSavedCatalog, removeSavedCatalog } from './catalog/savedCatalog';
import { registerWatching } from './storage/checkpoints';

let lastPageId = 0;

function newPage(name, item) {
  lastPageId += 1;
  return { id: lastPageId, name, item, focus: null };
}

/** The open pages, after noting what is highlighted on the one on screen */
function withFocus(pages) {
  // Nothing is highlighted yet when keys follow each other quickly: keep the earlier note
  const focus = captureFocus();
  return pages.map((p, i) => (focus && i === pages.length - 1 ? { ...p, focus } : p));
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
  loginProblem,
  onSessionChange,
  onSwitchPlaylist,
  onLogout,
  initialExitConfirm = false,
}) {
  const catalog = useCatalog();
  /**
   * Open pages, oldest first; the last one is on screen. The others stay mounted but hidden,
   * so Back finds them as they were left: same category, scroll position and highlight.
   */
  const [pages, setPages] = useState(() => [newPage('home')]);
  const [playerItem, setPlayerItem] = useState(null);
  const [resumeTick, setResumeTick] = useState(0);
  const [exitConfirm, setExitConfirm] = useState(initialExitConfirm);

  /** What was highlighted before the player opened */
  const playerFocusRef = useRef(null);
  const focusTimerRef = useRef(0);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const screen = pages[pages.length - 1].name;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const exitConfirmRef = useRef(exitConfirm);
  exitConfirmRef.current = exitConfirm;

  /** Sets the highlight once the page is there. When keys follow quickly only the last one counts */
  const focusLater = useCallback((setFocus) => {
    clearTimeout(focusTimerRef.current);
    focusTimerRef.current = setTimeout(setFocus, 50);
  }, []);

  /** Shows the last of these pages, with the highlight on the item it was left on */
  const showPages = useCallback(
    (open) => {
      setPages(open);
      setExitConfirm(false);
      focusLater(() => restoreFocus(open[open.length - 1].focus));
    },
    [focusLater]
  );

  const navigateTo = useCallback(
    (name, item) => {
      const open = withFocus(pagesRef.current).filter((p) => p.name !== name);
      showPages(open.concat(newPage(name, item)));
    },
    [showPages]
  );

  /**
   * The color keys jump between main pages, so Back goes Home from there. A list that is
   * still open under a movie or series comes back as it was left.
   */
  const jumpTo = useCallback(
    (name) => {
      const open = withFocus(pagesRef.current);
      showPages([open[0], open.find((p) => p.name === name) || newPage(name)]);
    },
    [showPages]
  );

  const closeExitConfirm = useCallback(() => showPages(pagesRef.current), [showPages]);

  const goBack = useCallback(() => {
    if (exitConfirmRef.current) {
      closeExitConfirm();
      return;
    }

    const open = pagesRef.current;
    if (open.length > 1) {
      showPages(open.slice(0, -1));
      return;
    }

    // Home: ask before leaving the app
    setPages(withFocus(open));
    setExitConfirm(true);
  }, [closeExitConfirm, showPages]);

  const loadingCatalog = !catalog.ready || catalog.prefetching;

  useEffect(() => {
    if (playerItem || exitConfirm) return undefined;
    return bindRemoteKeys({
      onBack: () => goBack(),
      onMedia: (code) => {
        const target = COLOR_KEY_SCREENS[code];
        // Not while loading, and never throw away a half-typed login
        if (!target || loadingCatalog || /Login$/.test(screenRef.current)) return;
        if (screenRef.current !== target) jumpTo(target);
      },
    });
  }, [playerItem, exitConfirm, loadingCatalog, goBack, jumpTo]);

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

  // First page after the catalog has loaded, unless the exit dialog is open over it
  useEffect(() => {
    if (loadingCatalog) return undefined;
    const t = setTimeout(() => ensureFocus(), 40);
    return () => clearTimeout(t);
  }, [loadingCatalog]);

  useEffect(() => {
    if (!loadingCatalog && catalog.prefetchError) {
      toast(`Could not load ${catalog.prefetchError}`, 'error');
    }
  }, [loadingCatalog, catalog.prefetchError]);

  // The key keeps the dialog, and the button highlighted in it, when loading ends behind it
  const exitDialog = exitConfirm ? (
    <ExitConfirm key="exit" onCancel={closeExitConfirm} onConfirm={exitApp} />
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

  /** render(item, active) for a page that is open, hidden unless it is the one on screen */
  const page = (name, render) => {
    const open = pages.find((p) => p.name === name);
    const active = name === screen;
    if (!open) return null;
    return (
      <div key={open.id} className={active ? 'screen-host' : 'screen-parked'}>
        {render(open.item, active)}
      </div>
    );
  };

  return (
    <>
      {page('home', () => (
        <Home
          session={session}
          notice={
            loginProblem
              ? `${loginProblem}. Showing the saved lists. To try again, open Settings and choose Edit login.`
              : catalog.staleReason && `${catalog.staleReason}. Showing the saved lists.`
          }
          onNavigate={(name) => navigateTo(name)}
        />
      ))}

      {page('live', () => (
        <Live client={client} onBack={goBack} onPlay={handlePlay} />
      ))}

      {page('continue', (_, active) => (
        <ContinueWatching
          active={active}
          resumeTick={resumeTick}
          onBack={goBack}
          onOpenItem={(c) => {
            if (c.type === 'movie') {
              navigateTo('movieDetail', {
                stream_id: c.id,
                name: c.title,
                stream_icon: c.poster,
                cover: c.poster,
              });
              return;
            }
            if (c.type === 'episode' && c.seriesId) {
              navigateTo('seriesDetail', {
                series_id: c.seriesId,
                name: c.seriesTitle || String(c.title || '').split(' · ')[0] || 'Series',
                cover: c.poster,
                resumeEpisode: { id: c.id, extra: c.extra || '' },
              });
            }
          }}
        />
      ))}

      {page('movies', () => (
        <Movies onBack={goBack} onOpenMovie={(m) => navigateTo('movieDetail', m)} />
      ))}

      {page('movieDetail', (movie) => (
        <MovieDetail
          client={client}
          movie={movie}
          resumeTick={resumeTick}
          onBack={goBack}
          onPlay={handlePlay}
        />
      ))}

      {page('series', () => (
        <Series onBack={goBack} onOpenSeries={(s) => navigateTo('seriesDetail', s)} />
      ))}

      {page('seriesDetail', (series) => (
        <SeriesDetail
          client={client}
          series={series}
          resumeTick={resumeTick}
          onBack={goBack}
          onPlay={handlePlay}
        />
      ))}

      {page('search', () => (
        <Search
          client={client}
          onBack={goBack}
          onPlay={handlePlay}
          onOpenSeries={(s) => navigateTo('seriesDetail', s)}
        />
      ))}

      {page('favorites', (_, active) => (
        <Favorites
          client={client}
          active={active}
          onBack={goBack}
          onPlay={handlePlay}
          onOpenSeries={(s) => navigateTo('seriesDetail', s)}
        />
      ))}

      {page('settings', () => (
        <Settings
          session={session}
          onBack={goBack}
          onOpenThemes={() => navigateTo('themes')}
          onEditLogin={() => navigateTo('editLogin')}
          onAddPlaylist={() => navigateTo('addLogin')}
          onSwitchPlaylist={onSwitchPlaylist}
          onPlaybackTest={() => navigateTo('playbackTest')}
          onLogout={onLogout}
        />
      ))}

      {page('themes', () => (
        <Themes onBack={goBack} />
      ))}

      {page('playbackTest', () => (
        <PlaybackTest client={client} onBack={goBack} />
      ))}

      {page('editLogin', () => (
        <Login
          editing
          initial={{ ...session, problem: loginProblem }}
          onBack={goBack}
          onSuccess={(s) => {
            onSessionChange(s);
            goBack();
          }}
        />
      ))}

      {page('addLogin', () => (
        <Login adding onBack={goBack} onSuccess={onSessionChange} />
      ))}

      {playerItem ? (
        <Player
          client={client}
          item={playerItem}
          startPosition={Number(playerItem.startAt) || 0}
          onClose={() => {
            setPlayerItem(null);
            setResumeTick((t) => t + 1);
            focusLater(() => {
              // Movies: land on "Continue playing", which may have just appeared
              if (screenRef.current === 'movieDetail') focusSelector('[data-detail-play="true"]');
              else restoreFocus(playerFocusRef.current);
            });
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
  /** True when connectError is the server refusing the login */
  const [refused, setRefused] = useState(false);
  /** Why the server refused the login after the app had opened with the saved lists */
  const [loginProblem, setLoginProblem] = useState('');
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
    setRefused(false);
    setLoginProblem('');
    if (!saved) {
      setBooting(false);
      return;
    }
    setBooting(true);
    // With saved lists the app opens at once, and signs in behind the first page
    const openNow = await hasSavedCatalog(saved);
    if (openNow) {
      setSession(saved);
      setBooting(false);
    }
    /** Not when the playlist was changed or its login edited since */
    const isCurrent = (s) =>
      !!s && ['id', 'server', 'username', 'password'].every((k) => s[k] === saved[k]);
    try {
      const data = await authenticate(saved.server, saved.username, saved.password);
      const info = {
        userInfo: data.user_info || saved.userInfo,
        serverInfo: data.server_info || saved.serverInfo,
      };
      if (openNow) setSession((s) => (isCurrent(s) ? { ...s, ...info } : s));
      else setSession({ ...saved, ...info });
    } catch (e) {
      const problem = `Could not sign in: ${e.message || 'unknown error'}`;
      if (openNow) {
        // Without a connection the refresh of the lists says so
        if (e.isAuthError && isCurrent(getSession())) setLoginProblem(problem);
      } else if (e.isAuthError && getPlaylists().length < 2) {
        // The server refused this login: show it in the form to correct, with the reason
        setFailedLogin({ ...saved, problem });
      } else {
        // Server or network problem, or there are other playlists to use instead
        setRefused(!!e.isAuthError);
        setConnectError(e.message || 'Connection failed');
      }
    } finally {
      // Otherwise it was set above, and another playlist may be starting by now
      if (!openNow) setBooting(false);
    }
  }, []);

  const openPlaylist = useCallback(
    (id) => {
      setActivePlaylist(id);
      setSession(null);
      connect();
    },
    [connect]
  );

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
          refused={refused}
          name={getSession()?.playlistName}
          others={getPlaylists().filter((p) => p.id !== getSession()?.id)}
          onUse={openPlaylist}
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
      {/* Another playlist or login starts over, so nothing of the old one remains on any page */}
      <CatalogProvider key={JSON.stringify([session.id, server, username, password])} client={client} playlist={session}>
        <AuthedApp
          session={session}
          client={client}
          initialExitConfirm={loginExitConfirm}
          loginProblem={loginProblem}
          onSessionChange={(s) => {
            setLoginProblem('');
            setSession(s);
          }}
          onSwitchPlaylist={openPlaylist}
          onLogout={(next) => {
            removeSavedCatalog(session);
            setFailedLogin(null);
            setSession(null);
            if (next) connect();
          }}
        />
      </CatalogProvider>
      <ToastHost />
    </>
  );
}
