import { useEffect, useMemo, useRef, useState } from 'react';
import { PosterCard } from '../components/PosterCard';
import { toast } from '../components/Toast';
import { focusDefault, focusSelector } from '../navigation/focus';
import { getCheckpoint } from '../storage/checkpoints';
import { useCatalog } from '../catalog/CatalogContext';
import ScreenHeader from '../components/ScreenHeader';
import { playlistKey } from '../storage/session';

const recentKey = () => playlistKey('search_recent');
/** Only commit a recent entry after typing has fully stopped */
const RECENT_COMMIT_MS = 1400;
/** Per section */
const MAX_RESULTS = 24;

function getRecent() {
  try {
    return JSON.parse(localStorage.getItem(recentKey()) || '[]');
  } catch {
    return [];
  }
}

function pushRecent(q) {
  const normalized = String(q || '').trim();
  if (normalized.length < 3) return;

  const b = normalized.toLowerCase();
  const list = getRecent().filter((x) => {
    const a = String(x || '').toLowerCase();
    if (!a || a === b) return false;
    if (b.startsWith(a) || a.startsWith(b)) return false;
    return true;
  });
  list.unshift(normalized);
  localStorage.setItem(recentKey(), JSON.stringify(list.slice(0, 10)));
}

function clearRecent() {
  localStorage.removeItem(recentKey());
}

export default function Search({ client, onBack, onPlay, onOpenSeries }) {
  // The lists are already in memory: downloading them again can take many seconds
  const catalog = useCatalog();
  const live = catalog.live.allStreams;
  const movies = catalog.movies.allStreams;
  const series = catalog.series.allStreams;
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [recent, setRecent] = useState(getRecent);
  const recentTimer = useRef(null);
  const lastCommitted = useRef('');

  useEffect(() => {
    focusDefault();
  }, []);

  // Filter debounce (fast)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  // Recent-search commit (slow) — only final term after idle
  useEffect(() => {
    const q = query.trim();
    if (recentTimer.current) clearTimeout(recentTimer.current);
    if (q.length < 3) return undefined;

    recentTimer.current = setTimeout(() => {
      if (q === lastCommitted.current) return;
      lastCommitted.current = q;
      pushRecent(q);
      setRecent(getRecent());
    }, RECENT_COMMIT_MS);

    return () => {
      if (recentTimer.current) clearTimeout(recentTimer.current);
    };
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const errors = [];
      await Promise.all(
        ['live', 'movies', 'series'].map((section) =>
          catalog.ensureFresh(section).catch((e) => errors.push(e))
        )
      );
      if (cancelled) return;
      if (errors.length) toast(errors[0].message || 'Search index failed', 'error');
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const results = useMemo(() => {
    if (!debounced || debounced.length < 2) {
      return { live: [], movies: [], series: [] };
    }
    const q = debounced.toLowerCase();
    // Stops at enough results: going through a big list for every letter takes long on a TV
    const filterName = (list) => {
      const found = [];
      for (let i = 0; i < list.length && found.length < MAX_RESULTS; i++) {
        if ((list[i].name || '').toLowerCase().includes(q)) found.push(list[i]);
      }
      return found;
    };
    return {
      live: filterName(live),
      movies: filterName(movies),
      series: filterName(series),
    };
  }, [debounced, live, movies, series]);

  const hasResults =
    results.live.length || results.movies.length || results.series.length;

  function commitRecentNow(term) {
    const q = String(term || query).trim();
    if (q.length < 3) return;
    lastCommitted.current = q;
    pushRecent(q);
    setRecent(getRecent());
  }

  return (
    <div className="screen">
      <ScreenHeader title="Search" onBack={onBack} />
      <div style={{ padding: '0 48px 16px' }}>
        <input
          className="input focusable"
          data-focusable="true"
          style={{ maxWidth: 800 }}
          placeholder="Search live, movies, series…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.keyCode === 13 || e.key === 'Enter') {
              commitRecentNow(query);
            }
          }}
        />
      </div>

      <div className="page-scroll">
        {!loaded ? <div className="loading">Building search index…</div> : null}

        {!query.trim() && recent.length ? (
          <section className="result-section">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                margin: '0 12px 12px',
              }}
            >
              <h2 style={{ margin: 0 }}>Recent searches</h2>
              <button
                type="button"
                className="btn danger focusable"
                data-focusable="true"
                onClick={() => {
                  clearRecent();
                  setRecent([]);
                  lastCommitted.current = '';
                  setTimeout(() => focusDefault(), 40); // this button is gone now
                  toast('Recent searches cleared', 'success');
                }}
              >
                Clear recent
              </button>
            </div>
            <div className="row-scroll">
              {recent.map((r) => (
                <button
                  key={r}
                  type="button"
                  className="btn focusable"
                  data-focusable="true"
                  style={{ marginRight: 12 }}
                  onClick={() => {
                    setQuery(r);
                    setDebounced(r);
                    // The recent searches make room for the results
                    setTimeout(() => focusSelector('.poster-card'), 40);
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {debounced.length >= 2 && !hasResults && loaded ? (
          <div className="empty">No results for “{debounced}”</div>
        ) : null}

        {results.live.length ? (
          <section className="result-section">
            <h2>Live</h2>
            <div className="row-scroll">
              {results.live.map((s) => (
                <PosterCard
                  key={`l-${s.stream_id}`}
                  channel
                  title={s.name}
                  image={s.stream_icon}
                  onClick={() => {
                    commitRecentNow(debounced);
                    onPlay({
                      type: 'live',
                      id: s.stream_id,
                      title: s.name,
                      poster: s.stream_icon,
                      url: client.liveUrl(s.stream_id, 'ts'),
                      urlList: client.liveUrlCandidates
                        ? client.liveUrlCandidates(s.stream_id)
                        : undefined,
                      live: true,
                    });
                  }}
                />
              ))}
            </div>
          </section>
        ) : null}

        {results.movies.length ? (
          <section className="result-section">
            <h2>Movies</h2>
            <div className="row-scroll">
              {results.movies.map((s) => (
                <PosterCard
                  key={`m-${s.stream_id}`}
                  title={s.name}
                  image={s.stream_icon || s.cover}
                  onClick={() => {
                    commitRecentNow(debounced);
                    const ext = s.container_extension || 'mp4';
                    const cp = getCheckpoint('movie', s.stream_id);
                    onPlay({
                      type: 'movie',
                      id: s.stream_id,
                      title: s.name,
                      poster: s.stream_icon || s.cover,
                      url: client.movieUrl(s.stream_id, ext),
                      urlList: client.movieUrlCandidates(s.stream_id, ext),
                      ext,
                      live: false,
                      startAt: cp?.position || 0,
                    });
                  }}
                />
              ))}
            </div>
          </section>
        ) : null}

        {results.series.length ? (
          <section className="result-section">
            <h2>Series</h2>
            <div className="row-scroll">
              {results.series.map((s) => (
                <PosterCard
                  key={`s-${s.series_id}`}
                  title={s.name}
                  image={s.cover}
                  onClick={() => {
                    commitRecentNow(debounced);
                    onOpenSeries(s);
                  }}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
