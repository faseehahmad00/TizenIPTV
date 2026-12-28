import { playlistKey } from './session';

/** Ids of finished episodes, latest first. Only ids, and not without end, to save room on the TV */
const MAX_WATCHED = 3000;

let ids = [];
let lookup = {};
/** Storage key, and so the playlist, that `ids` belongs to */
let loadedKey = '';

function setIds(list) {
  ids = list;
  lookup = {};
  ids.forEach((id) => {
    lookup[id] = true;
  });
}

function load() {
  const key = playlistKey('watched');
  if (loadedKey === key) return;
  loadedKey = key;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(key));
  } catch {
    /* start with none */
  }
  setIds(Array.isArray(saved) ? saved.map(String) : []);
}

export function isWatched(episodeId) {
  load();
  return !!lookup[String(episodeId)];
}

export function markWatched(episodeId) {
  if (episodeId == null || episodeId === '') return;
  load();
  const id = String(episodeId);
  if (ids[0] === id) return;
  setIds([id].concat(ids.filter((other) => other !== id)).slice(0, MAX_WATCHED));
  try {
    localStorage.setItem(loadedKey, JSON.stringify(ids));
  } catch {
    /* known until the app closes */
  }
}
