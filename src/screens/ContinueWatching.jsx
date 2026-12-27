import { useEffect, useRef, useState } from 'react';
import { PosterCard } from '../components/PosterCard';
import ScreenHeader from '../components/ScreenHeader';
import { focusCardAt } from '../navigation/focus';
import { toast } from '../components/Toast';
import {
  getContinueWatching,
  removeCheckpoint,
  clearAllCheckpoints,
  formatResumeLabel,
} from '../storage/checkpoints';

export default function ContinueWatching({ onBack, onOpenItem, active = true, resumeTick = 0 }) {
  const [items, setItems] = useState(() => getContinueWatching());
  const listRef = useRef(null);

  function refresh() {
    setItems(getContinueWatching());
  }

  useEffect(() => {
    if (active) refresh();
  }, [active, resumeTick]);

  return (
    <div className="screen">
      <ScreenHeader
        title="Continue Watching"
        subtitle={`${items.length} in progress`}
        onBack={onBack}
        actions={
          items.length ? (
            <button
              type="button"
              className="btn danger focusable"
              data-focusable="true"
              onClick={() => {
                clearAllCheckpoints();
                refresh();
                focusCardAt(listRef, 0);
                toast('Continue watching cleared', 'success');
              }}
            >
              Clear all
            </button>
          ) : null
        }
      />

      {!items.length ? (
        <div className="empty">Nothing to continue — start a movie or episode</div>
      ) : (
        <div className="card-list" ref={listRef}>
          {items.map((c, index) => (
            <div key={`${c.type}-${c.id}-${c.extra || ''}`} className="card-list-item">
              <PosterCard
                title={c.type === 'episode' && c.seriesTitle ? c.seriesTitle : c.title}
                subtitle={
                  c.type === 'episode'
                    ? `S${c.season}E${c.episodeNum || ''} · ${formatResumeLabel(c.position, c.duration)}`
                    : formatResumeLabel(c.position, c.duration)
                }
                image={c.poster}
                onClick={() => onOpenItem(c)}
              />
              <button
                type="button"
                className="btn focusable card-list-remove"
                data-focusable="true"
                onClick={() => {
                  removeCheckpoint(c.type, c.id, c.extra || '');
                  refresh();
                  focusCardAt(listRef, index);
                  toast('Removed', 'success');
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
