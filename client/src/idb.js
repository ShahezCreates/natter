// Minimal IndexedDB wrapper. Everything a user sends or receives is saved
// here, on their own phone or computer; the server keeps no chats or files.
const VERSION = 1;

export function openDb(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('messages')) {
        const s = d.createObjectStore('messages', { keyPath: 'id' });
        s.createIndex('peer', 'peer');
      }
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
      if (!d.objectStoreNames.contains('contacts')) d.createObjectStore('contacts', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(wrap(req.result));
    req.onerror = () => reject(req.error);
  });
}

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

function wrap(d) {
  const store = (name, mode = 'readonly') => d.transaction(name, mode).objectStore(name);
  return {
    all: (name) => done(store(name).getAll()),
    keys: (name) => done(store(name).getAllKeys()),
    count: (name) => done(store(name).count()),
    get: (name, key) => done(store(name).get(key)),
    put: (name, value, key) => done(key === undefined ? store(name, 'readwrite').put(value) : store(name, 'readwrite').put(value, key)),
    del: (name, key) => done(store(name, 'readwrite').delete(key)),
  };
}

// Ask the browser not to evict our data when storage runs low.
export const persistStorage = () => navigator.storage?.persist?.().catch(() => {});

// Copies one account's chats into another database on this device, for when
// the same person's account comes back under a new id (it was deleted and
// made again, or the server moved to a new database). Their own old id in
// each message is swapped for the new one. The old database is left as is.
export async function copyChats(fromName, to, oldId, newId) {
  const from = await openDb(fromName);
  const swap = (v) => (v === oldId ? newId : v);
  for (const m of await from.all('messages')) await to.put('messages', { ...m, from: swap(m.from), to: swap(m.to) });
  for (const c of await from.all('contacts')) if (c.id !== oldId) await to.put('contacts', c);
  for (const key of await from.keys('files')) await to.put('files', await from.get('files', key), key);
}
