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
import ChannelGuide from '../components/ChannelGuide';

const BATCH = 36;

export default function Live({ client, onBack, onPlay }) {
  const catalog = useCatalog();
  const [categoryId, setCategoryId] = useState('');
  const [streams, setStreams] = useState([]);
  const [visibleCount, setVisibleCount] = useState(BATCH);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const gridRef = useRef(null);
  /** Category on screen */
  const shownRef = useRef(null);
  const guideRef = useRef(null);

  const categories = catalog.live.categories || [];
  const refreshing = catalog.sectionRefreshing.live;
  const counts = useMemo(
    () => countByCategory(catalog.live.allStreams || []),
    [catalog.live.allStreams]
  );
  const allCount = (catalog.live.allStreams || []).length;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await catalog.ensureFresh('live');
      } catch (_) {
        /* ignore */
      }
      if (cancelled) return;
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
        const list = await catalog.loadCategory('live', categoryId);
        if (!cancelled) setStreams(list);
      } catch (e) {
        if (!cancelled) {
          setError(
            `Could not load this category: ${e.message || 'unknown error'}. Choose Refresh to try again.`
          );
          setStreams([]);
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
  }, [categoryId, catalog.live.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = streams.slice(0, visibleCount);
  const hasMore = visibleCount < streams.length;

  const loadMore = useCallback(() => {
    if (!hasMore || loadingMore) return;
    setLoadingMore(true);
    setTimeout(() => {
      setVisibleCount((c) => Math.min(streams.length, c + BATCH));
      setLoadingMore(false);
    }, 180);
  }, [hasMore, loadingMore, streams.length]);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return undefined;
    const onScroll = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 160) loadMore();
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, [loadMore, loading]);

  function playChannel(stream) {
    const list = streams.map((s) => ({
      type: 'live',
      id: s.stream_id,
      title: s.name,
      poster: s.stream_icon,
      url: (client.liveUrlCandidates
        ? client.liveUrlCandidates(s.stream_id)
        : [client.liveUrl(s.stream_id, 'ts')])[0],
      urlList: client.liveUrlCandidates
        ? client.liveUrlCandidates(s.stream_id)
        : [client.liveUrl(s.stream_id, 'ts')],
      live: true,
    }));
    const idx = streams.findIndex((s) => String(s.stream_id) === String(stream.stream_id));
    onPlay({
      ...list[Math.max(0, idx)],
      channelList: list,
      channelIndex: Math.max(0, idx),
    });
  }

  async function handleRefresh() {
    // The button is not disabled meanwhile, because that would drop the highlight
    if (refreshing) return;
    try {
      await catalog.refreshSection('live');
      toast('Live TV refreshed', 'success');
    } catch (e) {
      toast(`Could not refresh Live TV: ${e.message || 'unknown error'}`, 'error');
    }
  }

  return (
    <div className="screen">
      <ScreenHeader
        title="Live TV"
        subtitle={`${streams.length} channels · Updated ${formatRefreshTime(catalog.live.lastRefresh)}`}
        onBack={onBack}
        actions={
          <>
            {/* The key clears it when another category is chosen */}
            <ChannelGuide key={categoryId} ref={guideRef} client={client} />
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
              <Loader message={refreshing ? 'Refreshing Live TV…' : 'Loading channels…'} />
            </div>
          )}
          {error ? <div className="error-state">{error}</div> : null}
          {!loading && !refreshing && !error && !visible.length ? (
            <div className="empty">{emptyMessage(catalog, 'live', 'channels')}</div>
          ) : null}

          {!loading ? (
            <div className="grid grid-channels" ref={gridRef}>
              {visible.map((s, i) => (
                <PosterCard
                  key={s.stream_id}
                  channel
                  title={s.name}
                  subtitle={isFavorite('live', s.stream_id) ? '★ Favorite' : ''}
                  image={s.stream_icon}
                  onClick={() => playChannel(s)}
                  onFocus={() => {
                    if (guideRef.current) guideRef.current.show(s);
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
