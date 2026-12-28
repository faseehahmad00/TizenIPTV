/** Announces the next episode at the end of this one. The player hands it the remote's keys. */
export default function NextEpisodeCard({ cardRef, episode, seconds, onPlay, onCancel }) {
  return (
    <div className="next-episode" ref={cardRef}>
      <div className="next-episode-count">Next episode in {seconds}</div>
      <div className="next-episode-title">
        S{episode.season}E{episode.episodeNum}
        {episode.subtitle ? ` · ${episode.subtitle}` : ''}
      </div>
      <div className="next-episode-actions" data-focus-row>
        <button
          type="button"
          className="player-chip focusable"
          data-focusable="true"
          data-next-play="true"
          onClick={onPlay}
        >
          Play now
        </button>
        <button type="button" className="player-chip focusable" data-focusable="true" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
