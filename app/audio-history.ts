export type StoredEditorState = {
  selectionStart: number;
  selectionEnd: number;
  editStart: number;
  editEnd: number;
  splitMarkers: number[];
};

export type StoredTrackSettings = {
  volumeDb: number;
  bass: number;
  reverb: number;
  pitch: number;
  looping: boolean;
  zoom: number;
  editor: StoredEditorState;
};

export type StoredTrack = {
  id: string;
  ownerId: string;
  fileName: string;
  name: string;
  type: string;
  size: number;
  duration: number;
  createdAt: number;
  updatedAt: number;
  settings: StoredTrackSettings;
};

type StoredFile = {
  id: string;
  blob: Blob;
};

const DATABASE_NAME = 'slax-studio';
const DATABASE_VERSION = 1;
const TRACK_STORE = 'tracks';
const FILE_STORE = 'files';
const USER_KEY = 'slax-studio-user-id';
export const HISTORY_LIMIT = 50;

let databasePromise: Promise<IDBDatabase> | null = null;

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(TRACK_STORE)) {
        database.createObjectStore(TRACK_STORE, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(FILE_STORE)) {
        database.createObjectStore(FILE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return databasePromise;
}

export function getLocalUserId() {
  const existing = window.localStorage.getItem(USER_KEY);
  if (existing) return existing;
  const userId = crypto.randomUUID();
  window.localStorage.setItem(USER_KEY, userId);
  return userId;
}

export async function listStoredTracks(ownerId: string) {
  const database = await openDatabase();
  const transaction = database.transaction(TRACK_STORE, 'readonly');
  const tracks = await requestResult(
    transaction.objectStore(TRACK_STORE).getAll() as IDBRequest<StoredTrack[]>,
  );
  return tracks
    .filter((track) => track.ownerId === ownerId)
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, HISTORY_LIMIT);
}

export async function getStoredAudio(id: string) {
  const database = await openDatabase();
  const transaction = database.transaction(FILE_STORE, 'readonly');
  const stored = await requestResult(
    transaction.objectStore(FILE_STORE).get(id) as IDBRequest<StoredFile | undefined>,
  );
  return stored?.blob ?? null;
}

export async function deleteStoredTrack(id: string) {
  const database = await openDatabase();
  const transaction = database.transaction([TRACK_STORE, FILE_STORE], 'readwrite');
  const deleted = transactionDone(transaction);
  transaction.objectStore(TRACK_STORE).delete(id);
  transaction.objectStore(FILE_STORE).delete(id);
  await deleted;
}

export async function saveStoredTrack(track: StoredTrack, blob: Blob) {
  const database = await openDatabase();
  const transaction = database.transaction([TRACK_STORE, FILE_STORE], 'readwrite');
  const saved = transactionDone(transaction);
  transaction.objectStore(TRACK_STORE).put(track);
  transaction.objectStore(FILE_STORE).put({ id: track.id, blob } satisfies StoredFile);
  await saved;

  const tracks = await listStoredTracks(track.ownerId);
  const allTransaction = database.transaction(TRACK_STORE, 'readonly');
  const allTracks = await requestResult(
    allTransaction.objectStore(TRACK_STORE).getAll() as IDBRequest<StoredTrack[]>,
  );
  const keep = new Set(tracks.map((item) => item.id));
  const expired = allTracks.filter((item) => item.ownerId === track.ownerId && !keep.has(item.id));
  if (expired.length) {
    const cleanup = database.transaction([TRACK_STORE, FILE_STORE], 'readwrite');
    const cleaned = transactionDone(cleanup);
    for (const item of expired) {
      cleanup.objectStore(TRACK_STORE).delete(item.id);
      cleanup.objectStore(FILE_STORE).delete(item.id);
    }
    await cleaned;
  }
  return listStoredTracks(track.ownerId);
}

export async function updateStoredTrackSettings(id: string, settings: StoredTrackSettings) {
  const database = await openDatabase();
  const transaction = database.transaction(TRACK_STORE, 'readwrite');
  const updated = transactionDone(transaction);
  const store = transaction.objectStore(TRACK_STORE);
  const track = await requestResult(store.get(id) as IDBRequest<StoredTrack | undefined>);
  if (track) store.put({ ...track, settings, updatedAt: Date.now() } satisfies StoredTrack);
  await updated;
}
