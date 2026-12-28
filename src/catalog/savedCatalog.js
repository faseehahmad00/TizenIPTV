/**
 * The last lists of each playlist, saved on the TV so that the app opens without waiting for the
 * provider. IndexedDB, because a big provider's lists do not fit in the 5 MB of localStorage.
 * Nothing here ever fails: without a saved copy the app loads the lists as on a first start.
 */
const DB_NAME = 'hometv_catalog';
const STORE = 'sections';
export const SECTIONS = ['live', 'movies', 'series'];
/** A TV that does not answer must not hold up the start */
const TIMEOUT_MS = 5000;

/** What the app uses of an item. Providers send much more, which would only take up space. */
const FIELDS = {
  live: ['stream_id', 'name', 'stream_icon', 'category_id', 'category_ids'],
  movies: [
    'stream_id',
    'name',
    'stream_icon',
    'cover',
    'category_id',
    'category_ids',
    'container_extension',
    'rating',
    'year',
  ],
  series: ['series_id', 'name', 'cover', 'category_id', 'category_ids', 'rating'],
  categories: ['category_id', 'category_name'],
};

function valuesOf(kind, item) {
  return FIELDS[kind].map((f) => (item[f] == null ? null : item[f]));
}

function fromValues(kind, values) {
  const item = {};
  FIELDS[kind].forEach((f, i) => {
    item[f] = values[i];
  });
  return item;
}

/** The items with only the fields the app uses */
export function slim(kind, items) {
  return items.map((item) => fromValues(kind, valuesOf(kind, item)));
}

export function sameItems(kind, a, b) {
  return (
    a.length === b.length &&
    a.every((item, i) => FIELDS[kind].every((f) => String(item[f]) === String(b[i][f])))
  );
}

/** Runs `work` on the store. Resolves with its result, or null if anything goes wrong. */
function withStore(mode, work) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), TIMEOUT_MS);
    const done = (value) => {
      clearTimeout(timer);
      resolve(value === undefined ? null : value);
    };
    try {
      const opening = window.indexedDB.open(DB_NAME, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
      opening.onerror = () => done(null);
      opening.onsuccess = () => {
        const db = opening.result;
        try {
          const tx = db.transaction(STORE, mode);
          let result = null;
          work(tx.objectStore(STORE), (value) => {
            result = value;
          });
          tx.oncomplete = () => {
            db.close();
            done(result);
          };
          tx.onabort = () => {
            db.close();
            done(null);
          };
        } catch (_) {
          db.close();
          done(null);
        }
      };
    } catch (_) {
      done(null);
    }
  });
}

/** Lists belong to a login: after it is edited, the old ones must not show */
function accountOf(playlist) {
  return `${playlist.username}@${playlist.server}`;
}

function infoKey(playlist, section) {
  return `${playlist.id}:${section}:info`;
}

function listKey(playlist, section) {
  return `${playlist.id}:${section}:list`;
}

export async function hasSavedCatalog(playlist) {
  const infos = await withStore('readonly', (store, setResult) => {
    const found = [];
    SECTIONS.forEach((section) => {
      store.get(infoKey(playlist, section)).onsuccess = (e) => found.push(e.target.result);
    });
    setResult(found);
  });
  return (infos || []).some((i) => i && i.count > 0 && i.account === accountOf(playlist));
}

/** { live, movies, series }, each { categories, allStreams, lastRefresh }, or null if not saved */
export async function readSavedCatalog(playlist) {
  const saved = {};
  await Promise.all(
    SECTIONS.map(async (section) => {
      saved[section] = null;
      const records = await withStore('readonly', (store, setResult) => {
        const found = {};
        store.get(infoKey(playlist, section)).onsuccess = (e) => {
          found.info = e.target.result;
        };
        store.get(listKey(playlist, section)).onsuccess = (e) => {
          found.list = e.target.result;
        };
        setResult(found);
      });
      const { info, list } = records || {};
      if (!info || !list || info.account !== accountOf(playlist)) return;
      try {
        const { categories, items } = JSON.parse(list);
        saved[section] = {
          categories: categories.map((v) => fromValues('categories', v)),
          allStreams: items.map((v) => fromValues(section, v)),
          lastRefresh: info.lastRefresh,
        };
      } catch (_) {
        /* damaged: load it again */
      }
    })
  );
  return saved;
}

/** Without `changed` only the time of the refresh is new */
export function saveSection(playlist, section, { categories, allStreams, lastRefresh }, changed) {
  return withStore('readwrite', (store) => {
    if (changed) {
      const list = JSON.stringify({
        categories: categories.map((c) => valuesOf('categories', c)),
        items: allStreams.map((s) => valuesOf(section, s)),
      });
      store.put(list, listKey(playlist, section));
    }
    store.put(
      { account: accountOf(playlist), lastRefresh, count: allStreams.length },
      infoKey(playlist, section)
    );
  });
}

export function removeSavedCatalog(playlist) {
  return withStore('readwrite', (store) => {
    SECTIONS.forEach((section) => {
      store.delete(infoKey(playlist, section));
      store.delete(listKey(playlist, section));
    });
  });
}
