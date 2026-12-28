import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { CategoryList, countByCategory } from '../components/CategoryList';
import { PosterCard } from '../components/PosterCard';
import Loader from '../components/Loader';
import { toast } from '../components/Toast';
import { isFavorite } from '../storage/favorites';
import { ensureFocus } from '../navigation/focus';
import { useCatalog, emptyMessage, formatRefreshTime } from '../catalog/CatalogContext';
import { IconButton } from '../components/Icons';
import ScreenHeader from '../components/ScreenHeader';

const BATCH = 36;

export default function Series({ onBack, onOpenSeries }) {
  const catalog = useCatalog();
  const [categoryId, setCategoryId] = useState('');
  const [list, setList] = useState([]);
  const [visibleCount, setVisibleCount] = useState(BATCH);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const gridRef = useRef(null);
  /** Category on screen */
  const shownRef = useRef(null);

  const categories = catalog.series.categories || [];
  const refreshing = catalog.sectionRefreshing.series;
  const counts = useMemo(
    () => countByCategory(catalog.series.allStreams || []),
    [catalog.series.allStreams]
  );
  const allCount = (catalog.series.allStreams || []).length;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        await catalog.ensureFresh('series');
      } catch (_) {
        /* continue */
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    // New lists for the category on screen replace it in place, without losing the highlight
    if (shownRef.current !== categoryId) {
      setLoading(true);
      setVisibleCount(BATCH);
    }
    shownRef.current = categoryId;
    setError('');
    (async () => {
      try {
        const data = await catalog.loadCategory('series', categoryId);
        if (!cancelled) setList(data);
      } catch (e) {
        if (!cancelled) {
          setError(
            `Could not load this category: ${e.message || 'unknown error'}. Choose Refresh to try again.`
          );
          setList([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
          setTimeout(() => ensureFocus(), 50);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [categoryId, catalog.series.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) => (s.name || '').toLowerCase().includes(q));
  }, [list, query]);

  const visible = filtered.slice(0, visibleCount);
  const hasMore = visibleCount < filtered.length;

  const loadMore = useCallback(() => {
    if (!hasMore || loadingMore) return;
    setLoadingMore(true);
    setTimeout(() => {
      setVisibleCount((c) => Math.min(filtered.length, c + BATCH));
      setLoadingMore(false);
    }, 180);
  }, [hasMore, loadingMore, filtered.length]);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return undefined;
    const onScroll = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 160) loadMore();
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, [loadMore, loading]);

  async function handleRefresh() {
    // The button is not disabled meanwhile, because that would drop the highlight
    if (refreshing) return;
    try {
      await catalog.refreshSection('series');
      toast('Series refreshed', 'success');
    } catch (e) {
      toast(`Could not refresh Series: ${e.message || 'unknown error'}`, 'error');
    }
  }

  return (
    <div className="screen">
      <ScreenHeader
        title="Series"
        subtitle={`${filtered.length} titles · Updated ${formatRefreshTime(catalog.series.lastRefresh)}`}
        onBack={onBack}
        actions={
          <>
            <input
              className="input focusable header-search"
              data-focusable="true"
              placeholder="Search series…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(BATCH);
                if (gridRef.current) gridRef.current.scrollTop = 0; // show the first results
              }}
            />
            <IconButton icon="refresh" label="Refresh" onClick={handleRefresh} />
          </>
        }
      />

      <div className="layout-split">
        <CategoryList
          categories={categories}
          activeId={categoryId}
          onSelect={setCategoryId}
          counts={counts}
          allCount={allCount}
        />
        <div className="content-area">
          {(loading || refreshing) && (
            <div className="content-loader-overlay">
              <Loader message={refreshing ? 'Refreshing series…' : 'Loading series…'} />
            </div>
          )}
          {error ? <div className="error-state">{error}</div> : null}
          {!loading && !refreshing && !error && !visible.length ? (
            <div className="empty">{emptyMessage(catalog, 'series', 'series')}</div>
          ) : null}

          {!loading ? (
            <div className="grid" ref={gridRef}>
              {visible.map((s, i) => (
                <PosterCard
                  key={s.series_id}
                  title={s.name}
                  subtitle={
                    isFavorite('series', s.series_id)
                      ? '★ Favorite'
                      : s.rating
                        ? `★ ${s.rating}`
                        : ''
                  }
                  image={s.cover}
                  onClick={() => onOpenSeries(s)}
                  onFocus={() => {
                    if (i >= visible.length - 14) loadMore();
                  }}
                />
              ))}
              {loadingMore || hasMore ? (
                <div className="grid-lazy-loader">
                  {loadingMore ? <Loader message="Loading more…" /> : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
