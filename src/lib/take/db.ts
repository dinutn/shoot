import { spaceName } from "@/lib/take/space";
import type { Persona, Post } from "@/lib/take/types";

const DB_NAME = "take";
const LEGACY_NAME = "castroom";
const DB_VERSION = 1;
const MIGRATED = "take-db-migrated";

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Couldn’t read saved work."));
  });
}

async function legacyExists(): Promise<boolean> {
  if (typeof indexedDB.databases !== "function") return false;
  const list = await indexedDB.databases();
  return list.some((item) => item.name === LEGACY_NAME);
}

function openLegacy(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Couldn’t open the older save."));
  });
}

function readAll(db: IDBDatabase, name: string): Promise<unknown[]> {
  if (!db.objectStoreNames.contains(name)) return Promise.resolve([]);
  const tx = db.transaction(name, "readonly");
  return requestResult(tx.objectStore(name).getAll());
}

function readBlobs(db: IDBDatabase): Promise<{ key: string; blob: Blob }[]> {
  if (!db.objectStoreNames.contains("blobs")) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction("blobs", "readonly");
    const out: { key: string; blob: Blob }[] = [];
    const request = tx.objectStore("blobs").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve(out);
        return;
      }
      if (typeof cursor.key === "string" && cursor.value instanceof Blob) {
        out.push({ key: cursor.key, blob: cursor.value });
      }
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error("Couldn’t copy photos."));
  });
}

async function migrateLegacy(db: IDBDatabase): Promise<void> {
  // The oldest save belongs to the first account only.
  if (db.name !== DB_NAME) return;
  if (typeof localStorage !== "undefined" && localStorage.getItem(MIGRATED) === "1") return;
  const personas = await requestResult(db.transaction("personas", "readonly").objectStore("personas").count());
  const posts = await requestResult(db.transaction("posts", "readonly").objectStore("posts").count());
  if (personas || posts) {
    localStorage.setItem(MIGRATED, "1");
    return;
  }
  if (!(await legacyExists())) {
    localStorage.setItem(MIGRATED, "1");
    return;
  }
  const legacy = await openLegacy();
  try {
    const [oldPeople, oldPosts, oldBlobs] = await Promise.all([
      readAll(legacy, "personas"),
      readAll(legacy, "posts"),
      readBlobs(legacy),
    ]);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["personas", "posts", "blobs"], "readwrite");
      const people = tx.objectStore("personas");
      const postsStore = tx.objectStore("posts");
      const blobs = tx.objectStore("blobs");
      for (const persona of oldPeople) people.put(persona);
      for (const post of oldPosts) postsStore.put(post);
      for (const item of oldBlobs) blobs.put(item.blob, item.key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Couldn’t move saved work."));
      tx.onabort = () => reject(tx.error ?? new Error("Couldn’t move saved work."));
    });
    localStorage.setItem(MIGRATED, "1");
  } finally {
    legacy.close();
  }
}

function openDb(): Promise<IDBDatabase> {
  const opened = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(spaceName(DB_NAME), DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("personas")) {
        db.createObjectStore("personas", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("posts")) {
        db.createObjectStore("posts", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("blobs")) {
        db.createObjectStore("blobs");
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      migrateLegacy(db).then(
        () => resolve(db),
        (error) => {
          db.close();
          reject(error);
        },
      );
    };
    request.onerror = () => reject(request.error ?? new Error("Couldn’t open saved work."));
  });
  return withTimeout(opened, 12_000, "Saved work paused while Shoot was in the background.");
}

function finish<T>(
  tx: IDBTransaction,
  db: IDBDatabase,
  request: IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      try {
        tx.abort();
      } catch {
        // The transaction may already have finished while the app was inactive.
      }
      try {
        db.close();
      } catch {
        // Already closed.
      }
      settle(() => reject(new Error("That save paused while Shoot was in the background.")));
    }, 12_000);
    request.onerror = () => settle(() => reject(request.error ?? new Error("Couldn’t read saved work.")));
    tx.oncomplete = () =>
      settle(() => {
        db.close();
        resolve(request.result);
      });
    tx.onerror = () =>
      settle(() => {
        db.close();
        reject(tx.error ?? new Error("Couldn’t save."));
      });
    tx.onabort = () =>
      settle(() => {
        db.close();
        reject(tx.error ?? new Error("Save was cancelled."));
      });
  });
}

export async function listPersonas(): Promise<Persona[]> {
  const db = await openDb();
  const tx = db.transaction("personas", "readonly");
  return finish(tx, db, tx.objectStore("personas").getAll() as IDBRequest<Persona[]>);
}

export async function listPosts(): Promise<Post[]> {
  const db = await openDb();
  const tx = db.transaction("posts", "readonly");
  return finish(tx, db, tx.objectStore("posts").getAll() as IDBRequest<Post[]>);
}

export async function putPersona(persona: Persona): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("personas", "readwrite");
  await finish(tx, db, tx.objectStore("personas").put(persona));
}

export async function putPost(post: Post): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("posts", "readwrite");
  await finish(tx, db, tx.objectStore("posts").put(post));
}

export async function deletePersonaRecord(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("personas", "readwrite");
  await finish(tx, db, tx.objectStore("personas").delete(id));
}

export async function deletePostRecord(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("posts", "readwrite");
  await finish(tx, db, tx.objectStore("posts").delete(id));
}

export async function putBlob(id: string, blob: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("blobs", "readwrite");
  await finish(tx, db, tx.objectStore("blobs").put(blob, id));
}

export async function getBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  const tx = db.transaction("blobs", "readonly");
  const value = await finish(tx, db, tx.objectStore("blobs").get(id));
  return value instanceof Blob ? value : null;
}

export async function deleteBlob(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("blobs", "readwrite");
  await finish(tx, db, tx.objectStore("blobs").delete(id));
}
