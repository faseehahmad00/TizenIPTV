import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { readSavedCatalog, sameItems, saveSection, SECTIONS, slim } from './savedCatalog';

const CatalogContext = createContext(null);
const ONE_HOUR = 60 * 60 * 1000;

const emptySection = () => ({
  categories: [],
  allStreams: [],
  byCategory: {},
  lastRefresh: null,
  /** Counts changes of the lists, so pages only read them again when there is something new */
  version: 0,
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

const LABELS = { live: 'Live TV', movies: 'Movies', series: 'Series' };

const API = {
  live: ['getLiveCategories', 'getLiveStreams'],
  movies: ['getVodCategories', 'getVodStreams'],
  series: ['getSeriesCategories', 'getSeries'],
};

function inCategory(item, key) {
  if (String(item.category_id) === key) return true;
  return Array.isArray(item.category_ids) && item.category_ids.some((id) => String(id) === key);
}

/**
 * The lists of one playlist. With a saved copy they are there at once, and are refreshed behind
 * the pages. Mount a new provider for another playlist or login.
 */
export function CatalogProvider({ client, playlist, children }) {
  const [live, setLive] = useState(emptySection);
  const [movies, setMovies] = useState(emptySection);
  const [series, setSeries] = useState(emptySection);
  const [prefetching, setPrefetching] = useState(false);
  const [prefetchError, setPrefetchError] = useState('');
  const [ready, setReady] = useState(false);
  /** Sections somebody is waiting for. A refresh behind the pages is not among them. */
  const [sectionRefreshing, setSectionRefreshing] = useState({
    live: false,
    movies: false,
    series: false,
  });
  /** Why the last load of a section failed, '' after it worked */
  const [sectionErrors, setSectionErrors] = useState({ live: '', movies: '', series: '' });
  const stateRef = useRef({ live, movies, series });
  const downloadsRef = useRef({});
  const mountedRef = useRef(false);

  const setSection = useCallback((section, bucket) => {
    stateRef.current = { ...stateRef.current, [section]: bucket };
    ({ live: setLive, movies: setMovies, series: setSeries })[section](bucket);
  }, []);

  /** Downloads a section, once at a time. What is on screen changes only if the lists did. */
  const download = useCallback(
    (section) => {
      const running = downloadsRef.current[section];
      if (running) return running;

      const [getCategories, getItems] = API[section];
      const run = async () => {
        const [categoryData, itemData] = await Promise.all([
          client[getCategories](),
          client[getItems](''),
        ]);
        const categories = slim('categories', asArray(categoryData));
        let allStreams = slim(section, asArray(itemData));
        // Some panels return empty "all" — fall back to first category
        if (!allStreams.length && categories[0]?.category_id != null) {
          allStreams = slim(section, asArray(await client[getItems](categories[0].category_id)));
        }
        const old = stateRef.current[section];
        if (!allStreams.length && old.allStreams.length) throw new Error('The server sent an empty list');

        const changed =
          !old.lastRefresh ||
          !sameItems('categories', old.categories, categories) ||
          !sameItems(section, old.allStreams, allStreams);
        const bucket = {
          ...(changed ? { categories, allStreams, version: old.version + 1 } : old),
          byCategory: {},
          lastRefresh: Date.now(),
        };
        setSection(section, bucket);
        // Once the page has been drawn: preparing a big list keeps the TV busy for a moment
        setTimeout(() => {
          if (mountedRef.current) saveSection(playlist, section, bucket, changed);
        }, 300);
      };

      const finish = (problem) => {
        downloadsRef.current[section] = null;
        setSectionErrors((s) => ({ ...s, [section]: problem }));
      };
      const promise = run().then(
        () => finish(''),
        (e) => {
          finish(e.message || 'unknown error');
          throw e;
        }
      );
      downloadsRef.current[section] = promise;
      return promise;
    },
    [client, playlist.id, setSection] // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** For when somebody waits for it: shows as refreshing, and throws if it fails */
  const refreshSection = useCallback(
    async (section) => {
      setSectionRefreshing((s) => ({ ...s, [section]: true }));
      try {
        await download(section);
        // Also without changes: a category that had to be asked for separately may have failed
        const bucket = stateRef.current[section];
        setSection(section, { ...bucket, version: bucket.version + 1 });
      } finally {
        setSectionRefreshing((s) => ({ ...s, [section]: false }));
      }
    },
    [download, setSection]
  );

  /** Waits only if there is nothing to show yet. Lists older than 1 hour refresh behind the page. */
  const ensureFresh = useCallback(
    async (section) => {
      const { allStreams, lastRefresh } = stateRef.current[section];
      if (!allStreams.length) await refreshSection(section);
      else if (Date.now() - lastRefresh >= ONE_HOUR) download(section).catch(() => {});
    },
    [download, refreshSection]
  );

  /** Loads all three together; one failing does not hide the others. Throws naming what failed. */
  const refreshAllSections = useCallback(async () => {
    const errors = [];
    await Promise.all(
      SECTIONS.map((section) =>
        refreshSection(section).catch((e) => {
          errors.push(`${LABELS[section]}: ${e.message || 'failed'}`);
        })
      )
    );
    if (errors.length) throw new Error(errors.join(' · '));
  }, [refreshSection]);

  const refreshAll = useCallback(async () => {
    setPrefetching(true);
    setPrefetchError('');
    try {
      await refreshAllSections();
    } catch (e) {
      setPrefetchError(e.message || 'Failed to refresh catalog');
    } finally {
      setReady(true);
      setPrefetching(false);
    }
  }, [refreshAllSections]);

  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;
    (async () => {
      const saved = await readSavedCatalog(playlist);
      if (cancelled) return;
      if (!SECTIONS.some((section) => saved[section]?.allStreams.length)) {
        refreshAll();
        return;
      }
      SECTIONS.forEach((section) => {
        if (saved[section]) setSection(section, { ...emptySection(), ...saved[section], version: 1 });
      });
      setReady(true);
      // The first page first, then the refresh behind it
      setTimeout(() => {
        if (cancelled) return;
        SECTIONS.forEach((section) => {
          (saved[section] ? download : refreshSection)(section).catch(() => {});
        });
      }, 1500);
    })();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      // After logging out or changing the login, nothing may arrive for the old one
      client.cancel();
      downloadsRef.current = {};
    };
  }, [client, playlist.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Why the lists on screen are old, '' if they are not */
  const staleReason = useMemo(() => {
    const old = SECTIONS.filter((s) => sectionErrors[s] && { live, movies, series }[s].allStreams.length);
    if (!old.length) return '';
    return `Could not refresh ${old.map((s) => LABELS[s]).join(', ')}: ${sectionErrors[old[0]]}`;
  }, [sectionErrors, live, movies, series]);

  const loadCategory = useCallback(
    async (section, categoryId) => {
      const { allStreams, byCategory } = stateRef.current[section];
      const key = categoryId == null ? '' : String(categoryId);
      if (key === '') return allStreams;
      if (byCategory[key]) return byCategory[key];

      let list = allStreams.filter((item) => inCategory(item, key));
      // Panels that do not send everything at once: ask for this category
      if (!list.length) list = slim(section, asArray(await client[API[section][1]](key)));
      stateRef.current[section].byCategory[key] = list;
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
      staleReason,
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
      staleReason,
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
