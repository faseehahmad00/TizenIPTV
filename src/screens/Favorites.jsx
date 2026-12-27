import { useEffect, useMemo, useRef, useState } from 'react';
import { PosterCard } from '../components/PosterCard';
import { getFavorites, removeFavorite } from '../storage/favorites';
import { getCheckpoint } from '../storage/checkpoints';
import { focusCardAt } from '../navigation/focus';
import { toast } from '../components/Toast';
import ScreenHeader from '../components/ScreenHeader';

export default function Favorites({ client, active = true, onBack, onPlay, onOpenSeries }) {
  const [tick, setTick] = useState(0);
  // Read again on return, in case one was removed on its own page
  const favorites = useMemo(() => getFavorites(), [tick, active]);

  const listRef = useRef(null);
  /** Changes on every OK and on leaving, so a slow answer cannot start a movie too late */
  const requestRef = useRef(0);
  useEffect(
    () => () => {
      requestRef.current += 1;
    },
    [active]
  );

  async function openItem(item) {
    if (item.type === 'live') {
      onPlay({
        type: 'live',
        id: item.id,
        title: item.title,
        poster: item.poster,
        url: client.liveUrl(item.id, 'ts'),
        urlList: client.liveUrlCandidates ? client.liveUrlCandidates(item.id) : undefined,
        live: true,
      });
      return;
    }
    if (item.type === 'movie') {
      requestRef.current += 1;
      const request = requestRef.current;
      let ext = 'mp4';
      try {
        const info = await client.getVodInfo(item.id);
        ext =
          info?.movie_data?.container_extension ||
          info?.info?.container_extension ||
          'mp4';
      } catch {
        /* use default */
      }
      if (request !== requestRef.current) return;
      const cp = getCheckpoint('movie', item.id);
      onPlay({
        type: 'movie',
        id: item.id,
        title: item.title,
        poster: item.poster,
        url: client.movieUrl(item.id, ext),
        urlList: client.movieUrlCandidates(item.id, ext),
        ext,
        live: false,
        startAt: cp?.position || 0,
      });
      return;
    }
    if (item.type === 'series') {
      onOpenSeries({ series_id: item.id, name: item.title, cover: item.poster });
    }
  }

  return (
    <div className="screen">
      <ScreenHeader
        title="Favorites"
        subtitle={`${favorites.length} saved`}
        onBack={onBack}
      />

      {!favorites.length ? <div className="empty">No favorites yet</div> : null}

      <div className="card-list" ref={listRef}>
        {favorites.map((f, index) => (
          <div key={`${f.type}-${f.id}`} className="card-list-item">
            <PosterCard
              channel={f.type === 'live'}
              title={f.title}
              subtitle={f.type}
              image={f.poster}
              onClick={() => openItem(f)}
            />
            <button
              type="button"
              className="btn focusable card-list-remove"
              data-focusable="true"
              onClick={() => {
                removeFavorite(f.type, f.id);
                toast('Removed', 'success');
                setTick((t) => t + 1);
                focusCardAt(listRef, index);
              }}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
