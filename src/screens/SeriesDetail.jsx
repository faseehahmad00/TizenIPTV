import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../components/Toast';
import Loader from '../components/Loader';
import { isFavorite, toggleFavorite } from '../storage/favorites';
import { getCheckpoint, getSeriesContinue, formatResumeLabel } from '../storage/checkpoints';
import { isWatched } from '../storage/watched';
import { focusSelector } from '../navigation/focus';
import ScreenHeader from '../components/ScreenHeader';
import EpisodeRow from '../components/EpisodeRow';
import { Poster } from '../components/PosterCard';
import './Detail.css';

/**
 * Seasons by number, each with a list of episodes. Servers also send the seasons as a list (then
 * the episodes know their number), or episodes as an object with gaps and empty items.
 */
function bySeason(data) {
  const seasons = {};
  Object.keys(data || {}).forEach((key) => {
    const group = data[key] || [];
    const episodes = (group.id == null ? Object.values(group) : [group]).filter((ep) => ep?.id != null);
    if (!Array.isArray(data)) {
      seasons[key] = episodes;
      return;
    }
    episodes.forEach((ep) => {
      const season = ep.season == null ? Number(key) + 1 : ep.season;
      seasons[season] = [...(seasons[season] || []), ep];
    });
  });
  return seasons;
}

function buildPlaylist(episodes, seasonKey, series, client) {
  return episodes.map((ep, index) => {
    const ext = ep.container_extension || 'mp4';
    const extra = `s${seasonKey}e${ep.episode_num || ep.id}`;
    const number = ep.episode_num || index + 1;
    return {
      type: 'episode',
      id: ep.id,
      extra,
      seriesId: series.series_id,
      seriesTitle: series.name,
      season: seasonKey,
      episodeNum: number,
      title: `${series.name} · S${seasonKey}E${number}`,
      subtitle: ep.title || ep.name || '',
      poster: series.cover,
      url: client.seriesUrl(ep.id, ext),
      urlList: client.seriesUrlCandidates(ep.id, ext),
      ext,
      live: false,
    };
  });
}

export default function SeriesDetail({ client, series, onBack, onPlay, resumeTick = 0 }) {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [seasonKey, setSeasonKey] = useState(null);
  const [error, setError] = useState('');
  /** Episode picked in Continue Watching; the latest one takes over once something plays */
  const pickedRef = useRef(series.resumeEpisode || null);
  const findContinue = useCallback(() => {
    const picked = pickedRef.current;
    return (
      (picked && getCheckpoint('episode', picked.id, picked.extra)) ||
      getSeriesContinue(series.series_id)
    );
  }, [series.series_id]);
  const listRef = useRef(null);
  const [continueCp, setContinueCp] = useState(findContinue);

  useEffect(() => {
    setContinueCp(findContinue());
  }, [findContinue, resumeTick]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const data = await client.getSeriesInfo(series.series_id);
        if (cancelled) return;
        const grouped = bySeason(data?.episodes);
        setInfo({ ...data, episodes: grouped });
        const seasons = Object.keys(grouped).sort((a, b) => Number(a) - Number(b));
        const cont = findContinue();
        const preferred =
          cont?.season != null && seasons.includes(String(cont.season))
            ? String(cont.season)
            : seasons[0] || null;
        setSeasonKey(preferred);
      } catch (e) {
        if (!cancelled) {
          setError(
            `Could not load the episodes: ${e.message || 'unknown error'}. Go back and open the series again to retry.`
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, series.series_id, findContinue]);

  useEffect(() => {
    if (loading || error) return undefined;
    const t = setTimeout(() => focusSelector('[data-detail-play="true"]'), 50);
    return () => clearTimeout(t);
  }, [loading, error]);

  function goBack(e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    onBack();
  }

  const seasonKeys = useMemo(
    () => Object.keys(info?.episodes || {}).sort((a, b) => Number(a) - Number(b)),
    [info]
  );

  const episodes = useMemo(() => {
    if (!info?.episodes || seasonKey == null) return [];
    return info.episodes[seasonKey] || [];
  }, [info, seasonKey]);

  const playlist = useMemo(
    () => buildPlaylist(episodes, seasonKey, series, client),
    [episodes, seasonKey, series, client]
  );

  /** Read again after the player closes */
  const progress = useMemo(
    () =>
      playlist.map((item) => ({
        checkpoint: getCheckpoint('episode', item.id, item.extra),
        watched: isWatched(item.id),
      })),
    [playlist, resumeTick] // eslint-disable-line react-hooks/exhaustive-deps
  );

  /**
   * Plays on from this episode into the next seasons. Season 0 holds specials, which are
   * neither before the first season nor after the last.
   */
  function playFrom(season, index, startAt) {
    const seasons =
      Number(season) === 0 ? [season] : seasonKeys.filter((k) => Number(k) !== 0);
    const list = [];
    let start = 0;
    seasons.forEach((k) => {
      if (String(k) === String(season)) start = list.length + index;
      list.push(...buildPlaylist(info.episodes[k], k, series, client));
    });
    pickedRef.current = null;
    onPlay({ ...list[start], playlist: list, playlistIndex: start, startAt });
  }

  function continuePlaying() {
    const cont = continueCp;
    if (!cont || !info?.episodes) return;
    // Found by its id, because the server may have moved it to another season since
    const isSaved = (ep) => String(ep.id) === String(cont.id);
    const season = seasonKeys.find((k) => info.episodes[k].some(isSaved));
    if (season == null) {
      toast('Could not find saved episode', 'error');
      return;
    }
    if (String(seasonKey) !== season) setSeasonKey(season);
    playFrom(season, info.episodes[season].findIndex(isSaved), cont.position || 0);
  }

  const canContinue = !!continueCp;

  return (
    <div className="screen detail-screen">
      <ScreenHeader
        title={series.name}
        subtitle={
          seasonKeys.length
            ? `${seasonKeys.length} ${seasonKeys.length === 1 ? 'season' : 'seasons'}`
            : 'Series'
        }
        onBack={goBack}
        actions={
          <button
            type="button"
            className="btn focusable"
            data-focusable="true"
            onClick={() => {
              const added = toggleFavorite({
                type: 'series',
                id: series.series_id,
                title: series.name,
                poster: series.cover,
              });
              toast(added ? 'Added to favorites' : 'Removed from favorites', 'success');
            }}
          >
            {isFavorite('series', series.series_id) ? '★ Favorite' : '☆ Favorite'}
          </button>
        }
      />

      {loading ? <Loader message="Loading episodes…" /> : null}
      {error ? <div className="error-state">{error}</div> : null}

      {!loading && !error ? (
        <div className="detail-body series-detail-body">
          <div className="detail-poster-wrap">
            <div className="detail-poster">
              <Poster src={series.cover} />
            </div>
            {canContinue ? (
              <button
                type="button"
                className="btn primary focusable detail-continue"
                data-focusable="true"
                data-detail-play="true"
                onClick={continuePlaying}
              >
                Continue playing
                <span>
                  S{continueCp.season}E{continueCp.episodeNum || ''} ·{' '}
                  {formatResumeLabel(continueCp.position, continueCp.duration)}
                </span>
              </button>
            ) : null}
            {info?.info?.plot ? <p className="detail-plot">{info.info.plot}</p> : null}
          </div>
          <div className="sidebar" data-focus-column="active">
            {seasonKeys.map((k) => (
              <button
                key={k}
                type="button"
                className={`sidebar-item focusable ${String(seasonKey) === String(k) ? 'active' : ''}`}
                data-focusable="true"
                onClick={() => setSeasonKey(k)}
              >
                Season {k}
              </button>
            ))}
          </div>
          <div className="episode-list" ref={listRef}>
            {episodes.map((ep, index) => (
              <EpisodeRow
                key={ep.id}
                episode={ep}
                number={playlist[index].episodeNum}
                checkpoint={progress[index].checkpoint}
                watched={progress[index].watched}
                listRef={listRef}
                playFirst={!canContinue && index === 0}
                onClick={() => playFrom(seasonKey, index, 0)}
              />
            ))}
            {!episodes.length ? <div className="empty">No episodes</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
