import { useEffect, useRef, useState } from 'react';
import { normalizeDuration } from '../storage/checkpoints';
import { Poster } from './PosterCard';
import { Icon } from './Icons';

/** Rows this far outside the list get their picture too, so it is there when they scroll in */
const PICTURE_MARGIN_PX = 600;
/** Less than this was only opened */
const STARTED_SEC = 5;
/** A watched episode keeps its mark for longer */
const STARTED_AGAIN_SEC = 30;

/** Seconds, from a number of them or a time such as "00:42:10". 0 when unknown. */
function episodeSeconds(info) {
  const seconds = Number(info?.duration_secs);
  if (seconds > 0) return seconds;
  const parts = String(info?.duration || '').split(':').map(Number);
  if (parts.length !== 3 || parts.some((n) => !(n >= 0))) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function formatMinutes(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes} min`;
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** True once the row has been in or near the visible part of the list */
function useNearView(rowRef, listRef) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { root: listRef.current, rootMargin: `${PICTURE_MARGIN_PX}px 0px` }
    );
    observer.observe(rowRef.current);
    return () => observer.disconnect();
  }, [near, rowRef, listRef]);
  return near;
}

export default function EpisodeRow({
  episode,
  number,
  checkpoint,
  watched,
  listRef,
  playFirst = false,
  onClick,
}) {
  const rowRef = useRef(null);
  // All pictures of a long season at once would keep the TV busy for a long time
  const near = useNearView(rowRef, listRef);

  const info = episode.info || {};
  const title = episode.title || episode.name || '';
  const position = Number(checkpoint?.position) || 0;
  const length = episodeSeconds(info) || normalizeDuration(position, checkpoint?.duration);
  const started = position >= (watched ? STARTED_AGAIN_SEC : STARTED_SEC);
  const showProgress = started && length > position;

  return (
    <button
      ref={rowRef}
      type="button"
      className="btn focusable episode-item"
      data-focusable="true"
      data-detail-play={playFirst ? 'true' : undefined}
      onClick={onClick}
    >
      <span className="episode-thumb">
        <span className="episode-thumb-number">{number}</span>
        {near ? <Poster src={info.movie_image || info.cover_big} /> : null}
      </span>
      <span className="episode-info">
        <span className="episode-title">
          E{number}
          {title ? ` · ${title}` : ''}
        </span>
        {length > 0 ? (
          <div className="episode-meta">
            {formatMinutes(length)}
            {showProgress ? ` · ${formatMinutes(length - position)} left` : ''}
          </div>
        ) : null}
        {showProgress ? (
          <div className="episode-progress">
            <div style={{ width: `${Math.max(1, (position / length) * 100)}%` }} />
          </div>
        ) : null}
      </span>
      {watched && !started ? (
        <span className="episode-watched">
          <Icon name="check" size={26} />
          Watched
        </span>
      ) : null}
    </button>
  );
}
