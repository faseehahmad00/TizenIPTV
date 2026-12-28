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

/**
 * Time to wait for an answer. The browser's own limit is minutes, which would leave the app
 * on its loader. Some panels need a while to put a full list together.
 */
const LOGIN_TIMEOUT_MS = 20 * 1000;
const LIST_TIMEOUT_MS = 60 * 1000;
/** The guide is an extra: a slow answer must not hold up the next channel's */
const GUIDE_TIMEOUT_MS = 10 * 1000;

/**
 * GET that gives up when nothing arrives for `timeoutMs`. Not fetch: Chromium 63 cannot
 * cancel one, and a stuck request holds up the next one to the same address.
 * The browser's error text is not passed on: it can contain the address with the login in it.
 * While it runs, the request is in `open`. Aborted from there, it ends without a result or error.
 */
function get(url, headers, timeoutMs, open) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer = null;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        reject(new Error('The server did not answer in time'));
        xhr.abort();
      }, timeoutMs);
    };
    xhr.onprogress = wait;
    xhr.onload = () => resolve(xhr);
    xhr.onerror = () => reject(new Error('Could not connect to the server'));
    xhr.onloadend = () => {
      clearTimeout(timer);
      open.delete(xhr);
    };
    try {
      xhr.open('GET', url);
      Object.keys(headers).forEach((name) => xhr.setRequestHeader(name, headers[name]));
      xhr.overrideMimeType('application/json; charset=utf-8');
      xhr.send();
      open.add(xhr);
      wait();
    } catch (_) {
      xhr.onerror(); // not a valid address
    }
  });
}

async function request(server, username, password, params, timeoutMs, open = new Set()) {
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

  const res = await get(url, headers, timeoutMs, open);
  if (res.status < 200 || res.status > 299) {
    if (res.status === 401 || res.status === 403) {
      throw authError(`The server refused this login (HTTP ${res.status})`);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  try {
    return JSON.parse(res.responseText);
  } catch (_) {
    throw new Error('Invalid response from server');
  }
}

export async function authenticate(server, username, password) {
  const data = await request(server, username, password, {}, LOGIN_TIMEOUT_MS);
  if (!data || !data.user_info) {
    throw new Error('Invalid response from server');
  }
  const { auth, status } = data.user_info;
  if (auth === false || String(auth) === '0') {
    throw authError('Invalid username or password');
  }
  // These accounts can still sign in, but nothing would play
  if (/^(expired|banned|disabled)$/i.test(status || '')) {
    throw authError(`Your provider says this account is ${status.toLowerCase()}`);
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

  const open = new Set();
  const api = (params, timeoutMs = LIST_TIMEOUT_MS) =>
    request(server, username, password, params, timeoutMs, open);

  return {
    server: base,
    username,
    password,

    /** Stops everything that is still loading, for when this login is no longer used */
    cancel: () => open.forEach((xhr) => xhr.abort()),

    getLiveCategories: () => api({ action: 'get_live_categories' }),
    getLiveStreams: (categoryId) =>
      api({
        action: 'get_live_streams',
        ...(categoryId != null && categoryId !== ''
          ? { category_id: String(categoryId) }
          : {}),
      }),
    getShortEpg: (streamId, limit = 4) =>
      api(
        { action: 'get_short_epg', stream_id: String(streamId), limit: String(limit) },
        GUIDE_TIMEOUT_MS
      ),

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
