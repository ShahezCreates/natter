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
    get: (name, key) => done(store(name).get(key)),
    put: (name, value, key) => done(key === undefined ? store(name, 'readwrite').put(value) : store(name, 'readwrite').put(value, key)),
    del: (name, key) => done(store(name, 'readwrite').delete(key)),
  };
}

// Ask the browser not to evict our data when storage runs low.
export const persistStorage = () => navigator.storage?.persist?.().catch(() => {});
