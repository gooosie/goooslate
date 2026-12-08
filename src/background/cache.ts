const DB_NAME = 'goooslate_cache_db';
const DB_VERSION = 1;
const STORE_NAME = 'translations';
const MAX_MEMORY_ENTRIES = 2500;
const MAX_DB_ENTRIES = 10000;

interface CacheRecord {
  key: string;
  value: string;
  ts: number;
}

function waitForTransaction(tx: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    tx.oncomplete = () => finish(true);
    tx.onerror = () => finish(false);
    tx.onabort = () => finish(false);
  });
}

export class TranslationCache {
  private memory = new Map<string, string>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private writesSincePrune = 0;
  private checkedOnOpen = false;
  private readonly maxDbEntries: number;

  constructor(maxDbEntries = MAX_DB_ENTRIES) {
    this.maxDbEntries = maxDbEntries;
  }

  private resetDbHandle(): void {
    this.dbPromise = null;
    this.checkedOnOpen = false;
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
              store.createIndex('ts', 'ts', { unique: false });
            }
          };
          req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => {
              try {
                db.close();
              } catch {
                // ignore
              }
              this.resetDbHandle();
            };
            db.onclose = () => {
              this.resetDbHandle();
            };
            if (!this.checkedOnOpen) {
              this.checkedOnOpen = true;
              void this.pruneOldEntries(db);
            }
            resolve(db);
          };
          req.onerror = () => {
            this.resetDbHandle();
            resolve(null);
          };
          req.onblocked = () => {
            resolve(null);
          };
        } catch {
          this.resetDbHandle();
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  private setMemory(key: string, value: string): void {
    if (this.memory.has(key)) {
      this.memory.delete(key);
    } else if (this.memory.size >= MAX_MEMORY_ENTRIES) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey !== undefined) {
        this.memory.delete(oldestKey);
      }
    }
    this.memory.set(key, value);
  }

  async get(key: string): Promise<string | undefined> {
    const inMem = this.memory.get(key);
    if (inMem !== undefined) {
      this.memory.delete(key);
      this.memory.set(key, inMem);
      return inMem;
    }

    const db = await this.openDb();
    if (!db) return undefined;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (val: string | undefined) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        tx.onabort = () => finish(undefined);
        tx.onerror = () => finish(undefined);
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => {
          const record = req.result as CacheRecord | undefined;
          if (record?.value) {
            this.setMemory(key, record.value);
            finish(record.value);
          } else {
            finish(undefined);
          }
        };
        req.onerror = () => finish(undefined);
      } catch {
        finish(undefined);
      }
    });
  }

  async set(key: string, value: string): Promise<void> {
    this.setMemory(key, value);

    const db = await this.openDb();
    if (!db) return;

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: CacheRecord = { key, value, ts: Date.now() };
      tx.objectStore(STORE_NAME).put(record);
      await waitForTransaction(tx);
    } catch {
      return;
    }

    this.writesSincePrune++;
    if (this.writesSincePrune >= 200) {
      this.writesSincePrune = 0;
      void this.pruneOldEntries(db);
    }
  }

  async pruneOldEntries(dbArg?: IDBDatabase | null): Promise<void> {
    const db = dbArg ?? (await this.openDb());
    if (!db) return;

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - this.maxDbEntries;
        if (excess <= 0) return;
        const idx = store.index('ts');
        let deleted = 0;
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor && deleted < excess) {
            cursor.delete();
            deleted++;
            cursor.continue();
          }
        };
      };
      await waitForTransaction(tx);
    } catch {
      // Cache pruning failures should never break translations
    }
  }

  async clear(): Promise<void> {
    this.memory.clear();
    const db = await this.openDb();
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await waitForTransaction(tx);
    } catch {
      // ignore
    }
  }

  async getStats(): Promise<{ memoryCount: number; dbCount: number }> {
    const db = await this.openDb();
    if (!db) return { memoryCount: this.memory.size, dbCount: 0 };
    const dbCount = await new Promise<number>((resolve) => {
      let settled = false;
      const finish = (n: number) => {
        if (settled) return;
        settled = true;
        resolve(n);
      };
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        tx.onabort = () => finish(0);
        tx.onerror = () => finish(0);
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => finish(req.result);
        req.onerror = () => finish(0);
      } catch {
        finish(0);
      }
    });
    return { memoryCount: this.memory.size, dbCount };
  }
}

export const translationCache = new TranslationCache();
