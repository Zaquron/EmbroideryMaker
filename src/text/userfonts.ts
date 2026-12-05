import { addUserFont } from './fonts';

const DB = 'embroidery-maker';
const STORE = 'fonts';

interface Rec {
  id: string;
  name: string;
  data: ArrayBuffer;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = f(t.objectStore(STORE));
    t.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

/** Store a loaded font permanently in this browser. Returns false when the browser refuses storage. */
export async function persistFont(id: string, name: string, data: ArrayBuffer): Promise<boolean> {
  try {
    await tx('readwrite', (s) => s.put({ id, name, data } as Rec));
    return true;
  } catch {
    return false;
  }
}

export async function forgetFont(id: string): Promise<void> {
  try {
    await tx('readwrite', (s) => s.delete(id));
  } catch {
    /* nothing stored */
  }
}

/** Re-register every stored font at start-up. Returns how many were restored. */
export async function restoreUserFonts(): Promise<number> {
  try {
    const all = await tx<Rec[]>('readonly', (s) => s.getAll());
    let n = 0;
    for (const r of all) {
      try {
        addUserFont(r.data, r.name);
        n++;
      } catch {
        /* damaged entry: ignore */
      }
    }
    return n;
  } catch {
    return 0;
  }
}
