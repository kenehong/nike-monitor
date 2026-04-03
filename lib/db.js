// IndexedDB wrapper for Nike Monitor
// Stores: products, priceHistory, interactions, preferences

const DB_NAME = "nikeMonitorDB";
const DB_VERSION = 1;

let dbInstance = null;

function open() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;

      // Products — all seen products with metadata + score
      if (!db.objectStoreNames.contains("products")) {
        const store = db.createObjectStore("products", { keyPath: "id" });
        store.createIndex("lastSeen", "lastSeen");
        store.createIndex("score", "score");
      }

      // Price history — snapshots per product
      if (!db.objectStoreNames.contains("priceHistory")) {
        const store = db.createObjectStore("priceHistory", { autoIncrement: true });
        store.createIndex("productId", "productId");
        store.createIndex("productId_timestamp", ["productId", "timestamp"]);
      }

      // Interactions — like/skip log
      if (!db.objectStoreNames.contains("interactions")) {
        const store = db.createObjectStore("interactions", { autoIncrement: true });
        store.createIndex("productId", "productId");
        store.createIndex("action", "action");
        store.createIndex("timestamp", "timestamp");
      }

      // Preferences — learned weights
      if (!db.objectStoreNames.contains("preferences")) {
        db.createObjectStore("preferences", { keyPath: "type" });
      }
    };

    req.onsuccess = (e) => {
      dbInstance = e.target.result;
      dbInstance.onclose = () => { dbInstance = null; };
      resolve(dbInstance);
    };

    req.onerror = (e) => reject(e.target.error);
  });
}

// Generic transaction helper
async function tx(storeName, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    const result = fn(store);
    t.oncomplete = () => resolve(result._result ?? result);
    t.onerror = (e) => reject(e.target.error);
  });
}

// Wrap IDBRequest as promise
function req(idbRequest) {
  return new Promise((resolve, reject) => {
    idbRequest.onsuccess = () => resolve(idbRequest.result);
    idbRequest.onerror = (e) => reject(e.target.error);
  });
}

// ---- Products ----

export async function putProduct(product) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("products", "readwrite");
    t.objectStore("products").put({ ...product, lastSeen: Date.now() });
    t.oncomplete = () => resolve();
    t.onerror = (e) => reject(e.target.error);
  });
}

export async function putProducts(products) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("products", "readwrite");
    const store = t.objectStore("products");
    for (const p of products) {
      store.put({ ...p, lastSeen: Date.now() });
    }
    t.oncomplete = () => resolve();
    t.onerror = (e) => reject(e.target.error);
  });
}

export async function getProduct(id) {
  const db = await open();
  return req(db.transaction("products").objectStore("products").get(id));
}

export async function getAllProducts() {
  const db = await open();
  return req(db.transaction("products").objectStore("products").getAll());
}

export async function getSeenIds() {
  const db = await open();
  return req(db.transaction("products").objectStore("products").getAllKeys());
}

// ---- Price History ----

export async function addPriceSnapshot(productId, price, fullPrice) {
  const db = await open();
  const now = Date.now();
  // Deduplicate: only one snapshot per product per day
  const dayKey = new Date(now).toISOString().slice(0, 10);

  return new Promise((resolve, reject) => {
    const t = db.transaction("priceHistory", "readwrite");
    const store = t.objectStore("priceHistory");

    // Check if we already have a snapshot today
    const idx = store.index("productId");
    const getReq = idx.getAll(productId);
    getReq.onsuccess = () => {
      const existing = getReq.result || [];
      const todayExists = existing.some(
        (s) => new Date(s.timestamp).toISOString().slice(0, 10) === dayKey
      );
      if (!todayExists) {
        store.add({ productId, price, fullPrice, timestamp: now });
      }
    };

    t.oncomplete = () => resolve();
    t.onerror = (e) => reject(e.target.error);
  });
}

export async function getPriceHistory(productId, days = 90) {
  const db = await open();
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;

  return new Promise((resolve, reject) => {
    const t = db.transaction("priceHistory");
    const idx = t.objectStore("priceHistory").index("productId");
    const getReq = idx.getAll(productId);
    getReq.onsuccess = () => {
      const all = getReq.result || [];
      resolve(all.filter((s) => s.timestamp >= cutoff).sort((a, b) => a.timestamp - b.timestamp));
    };
    t.onerror = (e) => reject(e.target.error);
  });
}

// ---- Interactions ----

export async function recordInteraction(productId, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("interactions", "readwrite");
    t.objectStore("interactions").add({ productId, action, timestamp: Date.now() });
    t.oncomplete = () => resolve();
    t.onerror = (e) => reject(e.target.error);
  });
}

export async function getAllInteractions() {
  const db = await open();
  return req(db.transaction("interactions").objectStore("interactions").getAll());
}

// ---- Preferences ----

export async function getPreferences() {
  const db = await open();
  return req(db.transaction("preferences").objectStore("preferences").getAll());
}

export async function setPreference(type, weights) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("preferences", "readwrite");
    t.objectStore("preferences").put({ type, weights, updatedAt: Date.now() });
    t.oncomplete = () => resolve();
    t.onerror = (e) => reject(e.target.error);
  });
}

// ---- Cleanup ----

export async function cleanOldPriceHistory(days = 90) {
  const db = await open();
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;

  return new Promise((resolve, reject) => {
    const t = db.transaction("priceHistory", "readwrite");
    const store = t.objectStore("priceHistory");
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        if (cursor.value.timestamp < cutoff) cursor.delete();
        cursor.continue();
      }
    };
    t.oncomplete = () => resolve();
    t.onerror = (e) => reject(e.target.error);
  });
}

// ---- Migration from v1 chrome.storage ----

export async function migrateFromV1() {
  const { seenIds, lastResults } = await chrome.storage.local.get(["seenIds", "lastResults"]);

  if (lastResults && lastResults.length > 0) {
    const db = await open();
    const t = db.transaction("products", "readwrite");
    const store = t.objectStore("products");

    for (const group of lastResults) {
      for (const p of group.products || []) {
        store.put({ ...p, lastSeen: Date.now(), score: 0 });
      }
    }

    await new Promise((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = (e) => reject(e.target.error);
    });

    // Clean up legacy keys
    chrome.storage.local.remove(["seenIds", "lastResults", "lastCheck"]);
    console.log("[Nike Monitor] Migrated v1 data to IndexedDB");
  }
}
