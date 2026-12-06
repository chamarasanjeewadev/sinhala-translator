// Keeps a visitor's in-progress tool work across the trip to login and back.
// Written only when they click Log in / Sign up (never autosaved), expires after 24 h, deleted once restored.
// Small values go in localStorage and are written first and synchronously, so they survive the page unloading
// even if the file write is slow; files such as scan images go in IndexedDB afterwards, capped at 25 MB.

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FILES_BYTES = 25 * 1024 * 1024;
const PREFIX = "hv-return:";
const key = (tool: string) => PREFIX + tool;

function parse(raw: string | null): Stored | null {
  try {
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

/** Shape and age check; anything else in storage is treated as junk. */
function isLive(s: Stored | null, now: number): s is Stored {
  return (
    !!s &&
    typeof s.path === "string" &&
    typeof s.savedAt === "number" &&
    typeof s.data === "object" &&
    s.data !== null &&
    now - s.savedAt <= TTL_MS &&
    s.savedAt <= now + 60_000
  );
}

/** `data` goes to localStorage; `files` (images, audio) to IndexedDB, sized by `filesBytes` when it isn't plain JSON. */
export type SnapshotParts = { data: unknown; files?: unknown; filesBytes?: number };
type Source = { tool: string; get: () => SnapshotParts | null };
type Stored = { path: string; savedAt: number; data: unknown; files: "kept" | "dropped" | "none" };

let source: Source | null = null;
let swept = false;

/** Drop snapshots nobody came back for (expired, corrupt or dated in the future), files included. */
export function sweepSnapshots(): void {
  try {
    const now = Date.now();
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      if (isLive(parse(localStorage.getItem(k)), now)) continue;
      localStorage.removeItem(k);
      void idbTake(k.slice(PREFIX.length));
    }
  } catch {
    /* storage blocked */
  }
}

/** A tool page says how to snapshot itself; the newest registration wins. Returns the unregister function. */
export function registerSnapshotSource(tool: string, get: Source["get"]): () => void {
  if (!swept) {
    swept = true;
    sweepSnapshots(); // a visitor who clicked Log in and never came back leaves work behind; clear it on the next visit
  }
  const mine = { tool, get };
  source = mine;
  return () => {
    if (source === mine) source = null;
  };
}

export const hasSnapshotSource = () => source !== null;

/** Snapshot the registered tool, if it has anything worth keeping. Never throws. */
export async function saveSnapshot(): Promise<void> {
  sweepSnapshots();
  const src = source;
  const parts = src?.get();
  if (!src || !parts) return;
  // "dropped" until the files are safely stored: if they are over the cap or storage refuses, restore asks for them again.
  const stored: Stored = { path: location.pathname, savedAt: Date.now(), data: parts.data, files: parts.files === undefined ? "none" : "dropped" };
  const write = () => {
    try {
      localStorage.setItem(key(src.tool), JSON.stringify(stored));
      return true;
    } catch {
      return false; // storage blocked or full: nothing can be restored
    }
  };
  if (!write() || stored.files === "none") return;
  if ((parts.filesBytes ?? JSON.stringify(parts.files).length) > MAX_FILES_BYTES) return;
  try {
    await idbPut(src.tool, parts.files);
    stored.files = "kept";
    write();
  } catch {
    /* files stay "dropped" */
  }
}

export type Restored<T> = { data: T; files?: unknown; filesLost: boolean };

/**
 * The snapshot for this tool on this page, removed from storage as it is read; null when there is none,
 * it expired, or it was taken on another page. Safe to call twice (StrictMode): the second call gets null.
 */
export async function takeSnapshot<T>(tool: string): Promise<Restored<T> | null> {
  let stored: Stored;
  try {
    const raw = localStorage.getItem(key(tool));
    if (!raw) return null;
    const parsed = parse(raw);
    if (!isLive(parsed, Date.now())) {
      localStorage.removeItem(key(tool));
      void idbTake(tool);
      return null;
    }
    stored = parsed;
    if (stored.path !== location.pathname) return null; // another page's work: leave it for that page
    localStorage.removeItem(key(tool));
  } catch {
    return null;
  }
  const files = stored.files === "kept" ? await idbTake(tool) : undefined;
  return { data: stored.data as T, files, filesLost: stored.files === "dropped" || (stored.files === "kept" && files === undefined) };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("hv-return", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(tool: string, value: unknown): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put(value, tool);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function idbTake(tool: string): Promise<unknown> {
  try {
    const db = await openDb();
    try {
      return await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction("files", "readwrite");
        const store = tx.objectStore("files");
        const read = store.get(tool);
        store.delete(tool);
        tx.oncomplete = () => resolve(read.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}
