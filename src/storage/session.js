import { storageKey, removeStorageKey } from './keys';

/**
 * Saved playlists (logins), each with an `id` that never changes, also not when its login is
 * edited. The `id` keeps favorites, watch progress and other data of each playlist apart.
 */
const PLAYLISTS_KEY = storageKey('playlists');
const ACTIVE_KEY = storageKey('active_playlist');
/** The only login, from before there could be several */
const OLD_SESSION_KEY = storageKey('session');

/** This playlist's data has the names it had before there could be several, so it carries over */
const FIRST_ID = 'main';

/** Everything saved for one playlist. Removing the playlist removes these. */
const PLAYLIST_DATA = ['favorites', 'checkpoints', 'watched', 'search_recent', 'history'];

export function normalizeServerUrl(url) {
  let u = (url || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) {
    u = `http://${u}`;
  }
  return u.replace(/\/+$/, '');
}

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function writePlaylists(list) {
  localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(list));
}

export function getPlaylists() {
  const saved = readJson(PLAYLISTS_KEY);
  if (Array.isArray(saved)) return saved;

  const old = readJson(OLD_SESSION_KEY);
  if (!old || !old.server) return [];
  const list = [{ ...old, id: FIRST_ID }];
  try {
    writePlaylists(list);
    removeStorageKey('session');
  } catch {
    /* no room: the old login stays and is read again next time */
  }
  return list;
}

/** The playlist in use, or null when signed out */
export function getSession() {
  const list = getPlaylists();
  const id = localStorage.getItem(ACTIVE_KEY);
  return list.find((p) => p.id === id) || list[0] || null;
}

export function setActivePlaylist(id) {
  localStorage.setItem(ACTIVE_KEY, id);
  activeId = id;
}

/** Another playlist with the same login */
export function findSameLogin({ id, server, username }) {
  return getPlaylists().find((p) => p.id !== id && p.server === server && p.username === username);
}

/** Changes the playlist with this id, or adds one if it has no id yet. It becomes the one in use. */
export function saveSession(session) {
  const list = getPlaylists();
  const saved = { ...session, id: session.id || `p${Date.now().toString(36)}` };
  const index = list.findIndex((p) => p.id === saved.id);
  if (index < 0) list.push(saved);
  else list[index] = saved;
  writePlaylists(list);
  setActivePlaylist(saved.id);
  return saved;
}

/** Id of the playlist in use. Lists ask for it once per card, so it is read from storage once. */
let activeId = null;

/** Storage key for data of one playlist: the one in use, unless an id is given */
export function playlistKey(name, id = activeId || (activeId = getSession()?.id)) {
  return storageKey(id && id !== FIRST_ID ? `${name}_${id}` : name);
}

/** Removes a playlist with everything saved for it. Another one, if there is any, comes in use. */
export function removePlaylist(id) {
  PLAYLIST_DATA.forEach((name) => {
    try {
      localStorage.removeItem(playlistKey(name, id));
    } catch {
      /* ignore */
    }
  });
  writePlaylists(getPlaylists().filter((p) => p.id !== id));
  removeStorageKey('active_playlist');
  activeId = null;
  return getSession();
}
