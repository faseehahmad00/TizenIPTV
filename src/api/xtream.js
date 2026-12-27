import { normalizeServerUrl } from '../storage/session';

function isDevBrowser() {
  return typeof window !== 'undefined' && !window.tizen && import.meta.env.DEV;
}

/** The server answered and refused the login (as opposed to being unreachable). */
function authError(message) {
  const err = new Error(message);
  err.isAuthError = true;
  return err;
}

async function request(server, username, password, params = {}) {
  const base = normalizeServerUrl(server);
  const query = new URLSearchParams({
    username,
    password,
    ...params,
  });

  let url = `${base}/player_api.php?${query.toString()}`;

  const headers = {};
  if (isDevBrowser()) {
    // Route through Vite proxy; target origin sent via header
    headers['x-xtream-target'] = url;
    const pathAndQuery = `/player_api.php?${query.toString()}`;
    url = `/xtream-proxy${pathAndQuery}`;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw authError(`HTTP ${res.status}`);
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function authenticate(server, username, password) {
  const data = await request(server, username, password);
  if (!data || !data.user_info) {
    throw new Error('Invalid response from server');
  }
  const status = (data.user_info.auth || data.user_info.status || '').toString();
  if (status === '0' || status.toLowerCase() === 'disabled') {
    throw authError('Account disabled or invalid credentials');
  }
  if (data.user_info.auth === 0) {
    throw authError('Invalid username or password');
  }
  return data;
}

/** AVPlay opens HLS; the HTML5 fallback does not */
function hasAvplay() {
  return typeof window !== 'undefined' && !!(window.webapis && window.webapis.avplay);
}

/** The provider's own format first, then the ones panels commonly also offer */
function vodUrlCandidates(prefix, ext) {
  const own = (ext || 'mp4').replace(/^\./, '');
  const formats = hasAvplay() ? [own, 'mp4', 'm3u8'] : [own, 'mp4'];
  return formats.filter((f, i) => formats.indexOf(f) === i).map((f) => `${prefix}.${f}`);
}

export function createXtreamClient(session) {
  const { server, username, password } = session;
  const base = normalizeServerUrl(server);

  const api = (params) => request(server, username, password, params);

  return {
    server: base,
    username,
    password,

    getLiveCategories: () => api({ action: 'get_live_categories' }),
    getLiveStreams: (categoryId) =>
      api({
        action: 'get_live_streams',
        ...(categoryId != null && categoryId !== ''
          ? { category_id: String(categoryId) }
          : {}),
      }),
    getShortEpg: (streamId, limit = 4) =>
      api({ action: 'get_short_epg', stream_id: String(streamId), limit: String(limit) }),

    getVodCategories: () => api({ action: 'get_vod_categories' }),
    getVodStreams: (categoryId) =>
      api({
        action: 'get_vod_streams',
        ...(categoryId != null && categoryId !== ''
          ? { category_id: String(categoryId) }
          : {}),
      }),
    getVodInfo: (vodId) => api({ action: 'get_vod_info', vod_id: String(vodId) }),

    getSeriesCategories: () => api({ action: 'get_series_categories' }),
    getSeries: (categoryId) =>
      api({
        action: 'get_series',
        ...(categoryId != null && categoryId !== ''
          ? { category_id: String(categoryId) }
          : {}),
      }),
    getSeriesInfo: (seriesId) =>
      api({ action: 'get_series_info', series_id: String(seriesId) }),

    liveUrl(streamId, format = 'ts') {
      const fmt = format === 'm3u8' ? 'm3u8' : 'ts';
      return `${base}/live/${username}/${password}/${streamId}.${fmt}`;
    },
    /**
     * Order matters for fail-fast:
     * - Device AVPlay: .ts first (most Xtream panels), then .m3u8, then bare
     * - Simulator/HTML5: .ts / bare only (m3u8 needs missing 'hls' module)
     */
    liveUrlCandidates(streamId) {
      const ts = `${base}/live/${username}/${password}/${streamId}.ts`;
      const m3u8 = `${base}/live/${username}/${password}/${streamId}.m3u8`;
      const bare = `${base}/live/${username}/${password}/${streamId}`;
      return hasAvplay() ? [ts, m3u8, bare] : [ts, bare];
    },
    movieUrl(streamId, ext = 'mp4') {
      const e = (ext || 'mp4').replace(/^\./, '');
      return `${base}/movie/${username}/${password}/${streamId}.${e}`;
    },
    movieUrlCandidates(streamId, ext) {
      return vodUrlCandidates(`${base}/movie/${username}/${password}/${streamId}`, ext);
    },
    seriesUrl(episodeId, ext = 'mp4') {
      const e = (ext || 'mp4').replace(/^\./, '');
      return `${base}/series/${username}/${password}/${episodeId}.${e}`;
    },
    seriesUrlCandidates(episodeId, ext) {
      return vodUrlCandidates(`${base}/series/${username}/${password}/${episodeId}`, ext);
    },
  };
}
