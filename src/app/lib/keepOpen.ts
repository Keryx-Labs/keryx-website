/**
 * Keeps an unlocked wallet open from one page of the site to the next, in the same tab. The phrase
 * stays encrypted in sessionStorage; its key sits in IndexedDB and cannot be exported.
 */

const SLOT = "krx_open";
const DB = "krx_open";
const STORE = "keys";
/** Keys left behind by closed tabs are dropped after a day. */
const STALE_MS = 24 * 60 * 60 * 1000;

interface Slot {
  id: string;
  iv: number[];
  ct: number[];
  /** Last user activity, in ms. */
  at: number;
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

function readSlot(): Slot | null {
  try {
    return JSON.parse(sessionStorage.getItem(SLOT) ?? "null") as Slot | null;
  } catch {
    return null;
  }
}

export const isKeptOpen = (): boolean => readSlot() !== null;

let generation = 0;

/** Remembers the phrase for the next page. Without browser storage the wallet simply locks there. */
export async function keepOpen(mnemonic: string): Promise<void> {
  forgetOpen();
  const turn = generation;
  try {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(mnemonic));
    const id = crypto.randomUUID();
    await withStore("readwrite", (store) => {
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        if (Date.now() - (entry.value as { at: number }).at > STALE_MS) entry.delete();
        entry.continue();
      };
      return store.put({ key, at: Date.now() }, id);
    });
    if (turn !== generation) {
      await withStore("readwrite", (store) => store.delete(id));
      return;
    }
    const slot: Slot = { id, iv: [...iv], ct: [...new Uint8Array(ct)], at: Date.now() };
    sessionStorage.setItem(SLOT, JSON.stringify(slot));
  } catch {
    // Storage refused.
  }
}

/** The phrase kept by the previous page, unless the wallet sat idle for `maxIdleMs`. */
export async function reopen(maxIdleMs: number): Promise<string | null> {
  const slot = readSlot();
  if (!slot) return null;
  try {
    if (Date.now() - slot.at < maxIdleMs) {
      const entry = await withStore<{ key: CryptoKey } | undefined>("readonly", (store) => store.get(slot.id));
      if (entry) {
        const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(slot.iv) }, entry.key, new Uint8Array(slot.ct));
        return new TextDecoder().decode(data);
      }
    }
  } catch {
    // Unreadable: the password opens the wallet again.
  }
  forgetOpen();
  return null;
}

/** Records user activity, so the idle time counts across pages. */
export function touchOpen(): void {
  const slot = readSlot();
  if (!slot || Date.now() - slot.at < 5_000) return;
  try {
    sessionStorage.setItem(SLOT, JSON.stringify({ ...slot, at: Date.now() }));
  } catch {
    // Storage refused.
  }
}

export function forgetOpen(): void {
  generation++;
  const slot = readSlot();
  try {
    sessionStorage.removeItem(SLOT);
  } catch {
    // Storage refused.
  }
  if (slot) withStore("readwrite", (store) => store.delete(slot.id)).catch(() => {});
}
