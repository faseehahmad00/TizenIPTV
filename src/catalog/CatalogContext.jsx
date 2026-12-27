import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

const CatalogContext = createContext(null);
const ONE_HOUR = 60 * 60 * 1000;

const emptySection = () => ({
  categories: [],
  allStreams: [],
  byCategory: {},
  lastRefresh: null,
});

/** Panels send a list as an array or an object, and may include empty items or a number as a name */
function asArray(data) {
  if (!data || typeof data !== 'object') return [];
  if (data.user_info) throw new Error('Your provider refused the login');
  const list = Object.values(data).filter((item) => item && typeof item === 'object');
  list.forEach((item) => {
    if (typeof item.name === 'number') item.name = String(item.name);
  });
  return list;
}

export function CatalogProvider({ client, children, enabled }) {
  const [live, setLive] = useState(emptySection);
  const [movies, setMovies] = useState(emptySection);
  const [series, setSeries] = useState(emptySection);
  const [prefetching, setPrefetching] = useState(false);
  const [prefetchError, setPrefetchError] = useState('');
  const [ready, setReady] = useState(false);
  const [sectionRefreshing, setSectionRefreshing] = useState({
    live: false,
    movies: false,
    series: false,
  });
  /** Why the last load of a section failed, '' after it worked */
  const [sectionErrors, setSectionErrors] = useState({ live: '', movies: '', series: '' });
  const stateRef = useRef({ live, movies, series });
  stateRef.current = { live, movies, series };

  const refreshSection = useCallback(
    async (section) => {
      if (!client) return;
      setSectionRefreshing((s) => ({ ...s, [section]: true }));
      try {
        if (section === 'live') {
          const [categories, allStreams] = await Promise.all([
            client.getLiveCategories(),
            client.getLiveStreams(''),
          ]);
          let cats = asArray(categories);
          let streams = asArray(allStreams);
          // Some panels return empty "all" — fall back to first category
          if (!streams.length && cats[0]?.category_id != null) {
            streams = asArray(await client.getLiveStreams(cats[0].category_id));
          }
          setLive({
            categories: cats,
            allStreams: streams,
            byCategory: {},
            lastRefresh: Date.now(),
          });
        } else if (section === 'movies') {
          const [categories, allStreams] = await Promise.all([
            client.getVodCategories(),
            client.getVodStreams(''),
          ]);
          let cats = asArray(categories);
          let streams = asArray(allStreams);
          if (!streams.length && cats[0]?.category_id != null) {
            streams = asArray(await client.getVodStreams(cats[0].category_id));
          }
          setMovies({
            categories: cats,
            allStreams: streams,
            byCategory: {},
            lastRefresh: Date.now(),
          });
        } else if (section === 'series') {
          const [categories, allStreams] = await Promise.all([
            client.getSeriesCategories(),
            client.getSeries(''),
          ]);
          let cats = asArray(categories);
          let streams = asArray(allStreams);
          if (!streams.length && cats[0]?.category_id != null) {
            streams = asArray(await client.getSeries(cats[0].category_id));
          }
          setSeries({
            categories: cats,
            allStreams: streams,
            byCategory: {},
            lastRefresh: Date.now(),
          });
        }
        setSectionErrors((s) => ({ ...s, [section]: '' }));
      } catch (e) {
        setSectionErrors((s) => ({ ...s, [section]: e.message || 'unknown error' }));
        throw e;
      } finally {
        setSectionRefreshing((s) => ({ ...s, [section]: false }));
      }
    },
    [client]
  );

  /** Refresh if never loaded, empty, or older than 1 hour */
  const ensureFresh = useCallback(
    async (section) => {
      const bucket = stateRef.current[section];
      const age = bucket?.lastRefresh ? Date.now() - bucket.lastRefresh : Infinity;
      const empty = !(bucket?.allStreams && bucket.allStreams.length);
      if (empty || age >= ONE_HOUR) {
        await refreshSection(section);
      }
    },
    [refreshSection]
  );

  /** Loads all three together; one failing does not hide the others. Throws naming what failed. */
  const refreshAllSections = useCallback(async () => {
    const errors = [];
    await Promise.all(
      [
        ['live', 'Live TV'],
        ['movies', 'Movies'],
        ['series', 'Series'],
      ].map(([section, label]) =>
        refreshSection(section).catch((e) => {
          errors.push(`${label}: ${e.message || 'failed'}`);
        })
      )
    );
    if (errors.length) throw new Error(errors.join(' · '));
  }, [refreshSection]);

  const refreshAll = useCallback(async () => {
    if (!client) return;
    setPrefetching(true);
    setPrefetchError('');
    try {
      await refreshAllSections();
      setReady(true);
    } catch (e) {
      setPrefetchError(e.message || 'Failed to refresh catalog');
      setReady(true);
    } finally {
      setPrefetching(false);
    }
  }, [client, refreshAllSections]);

  useEffect(() => {
    if (!enabled || !client) {
      setReady(false);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      setPrefetching(true);
      setPrefetchError('');
      try {
        await refreshAllSections();
      } catch (e) {
        if (!cancelled) setPrefetchError(e.message || 'Failed to load catalog');
      } finally {
        if (!cancelled) {
          setPrefetching(false);
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // After logging out or changing the login, nothing may arrive for the old one
  useEffect(() => () => client?.cancel(), [client]);

  const loadCategory = useCallback(
    async (section, categoryId) => {
      if (!client) return [];
      const key = categoryId === '' || categoryId == null ? '' : String(categoryId);
      const bucket =
        section === 'live'
          ? stateRef.current.live
          : section === 'movies'
            ? stateRef.current.movies
            : stateRef.current.series;

      if (key === '') {
        return bucket.allStreams || [];
      }
      if (bucket.byCategory && bucket.byCategory[key]) {
        return bucket.byCategory[key];
      }

      let list = [];
      if (section === 'live') list = asArray(await client.getLiveStreams(key));
      else if (section === 'movies') list = asArray(await client.getVodStreams(key));
      else list = asArray(await client.getSeries(key));

      const setter = section === 'live' ? setLive : section === 'movies' ? setMovies : setSeries;
      setter((prev) => ({
        ...prev,
        byCategory: { ...prev.byCategory, [key]: list },
      }));
      return list;
    },
    [client]
  );

  const value = useMemo(
    () => ({
      live,
      movies,
      series,
      prefetching,
      prefetchError,
      ready,
      sectionRefreshing,
      sectionErrors,
      refreshAll,
      refreshSection,
      ensureFresh,
      loadCategory,
    }),
    [
      live,
      movies,
      series,
      prefetching,
      prefetchError,
      ready,
      sectionRefreshing,
      sectionErrors,
      refreshAll,
      refreshSection,
      ensureFresh,
      loadCategory,
    ]
  );

  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}

export function useCatalog() {
  const ctx = useContext(CatalogContext);
  if (!ctx) {
    throw new Error('useCatalog must be used within CatalogProvider');
  }
  return ctx;
}

/** What a page shows instead of an empty list: the reason, if the whole section is missing */
export function emptyMessage(catalog, section, names) {
  const problem = !catalog[section].allStreams.length && catalog.sectionErrors[section];
  return problem ? `Could not load ${names}: ${problem}. Choose Refresh to try again.` : `No ${names}`;
}

export function formatRefreshTime(ts) {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}
