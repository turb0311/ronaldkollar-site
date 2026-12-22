/* Keep the playlist on this phone with IndexedDB when Safari allows it. */
(function (global) {
  const DB_NAME = "cabin-deck";
  const DB_VERSION = 1;

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("IndexedDB is not available"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("tracks")) {
          db.createObjectStore("tracks", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("state")) {
          db.createObjectStore("state", { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Could not open saved songs"));
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Save failed"));
      tx.onabort = () => reject(tx.error || new Error("Save was interrupted"));
    });
  }

  async function withStore(storeName, mode, fn) {
    const db = await openDb();
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const result = await fn(store, tx);
      await txDone(tx);
      return result;
    } finally {
      db.close();
    }
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveLibrary(tracks, state) {
    const db = await openDb();
    try {
      const tx = db.transaction(["tracks", "state"], "readwrite");
      const trackStore = tx.objectStore("tracks");
      const stateStore = tx.objectStore("state");
      trackStore.clear();
      tracks.forEach((track) => {
        trackStore.put({
          id: track.id,
          name: track.name,
          type: track.type,
          size: track.size,
          lastModified: track.lastModified,
          blob: track.blob,
          title: track.title,
          artist: track.artist,
          album: track.album,
          artBlob: track.artBlob || null,
          duration: track.duration || 0,
          order: track.order,
        });
      });
      stateStore.put({ key: "player", ...state });
      await txDone(tx);
    } finally {
      db.close();
    }
  }

  async function loadLibrary() {
    const db = await openDb();
    try {
      const tx = db.transaction(["tracks", "state"], "readonly");
      const tracks = await reqToPromise(tx.objectStore("tracks").getAll());
      const state = await reqToPromise(tx.objectStore("state").get("player"));
      await txDone(tx);
      tracks.sort((a, b) => (a.order || 0) - (b.order || 0));
      return { tracks, state: state || null };
    } finally {
      db.close();
    }
  }

  async function clearLibrary() {
    const db = await openDb();
    try {
      const tx = db.transaction(["tracks", "state"], "readwrite");
      tx.objectStore("tracks").clear();
      tx.objectStore("state").clear();
      await txDone(tx);
    } finally {
      db.close();
    }
  }

  async function saveState(state) {
    return withStore("state", "readwrite", (store) => {
      store.put({ key: "player", ...state });
    });
  }

  global.TrackDb = { saveLibrary, loadLibrary, clearLibrary, saveState };
})(window);
