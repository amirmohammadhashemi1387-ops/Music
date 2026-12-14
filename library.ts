import type { TrackPreset } from "../audio/synth";
import { PRESETS } from "../audio/synth";
import { readId3 } from "./id3";

export interface Song {
  id: string;
  kind: "file" | "demo";
  title: string;
  artist: string;
  album?: string;
  duration: number; // seconds, 0 = unknown yet
  cover?: string; // blob url
  hue: number;
  accent: string;
  added: number;
  file?: File;
  handle?: FileSystemFileHandle;
  preset?: TrackPreset;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)$/i;
const MIN_BYTES = 150 * 1024; // skip ringtones / notification sounds
const MAX_FILES = 4000;

export const isAudioName = (n: string) => AUDIO_EXT.test(n);

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};
export const accentOf = (hue: number) => `hsl(${hue} 90% 68%)`;

export function demoSongs(): Song[] {
  return PRESETS.map((p, i) => {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(p.accent);
    let hue = 300;
    if (m) {
      const [r, g, b] = [1, 2, 3].map((k) => parseInt(m[k], 16) / 255);
      const mx = Math.max(r, g, b);
      const d = mx - Math.min(r, g, b);
      if (d > 0) hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      hue = Math.round(((hue * 60) % 360 + 360) % 360);
    }
    return {
      id: "demo-" + p.id,
      kind: "demo" as const,
      title: p.name,
      artist: p.tagline,
      duration: 0,
      hue,
      accent: p.accent,
      added: i,
      preset: p,
    };
  });
}

export function songFromFile(file: File, path: string, handle?: FileSystemFileHandle): Song {
  const id = `${path}|${file.size}`;
  const hue = hash(id) % 360;
  const title = file.name.replace(AUDIO_EXT, "").replace(/[_]+/g, " ").trim();
  // "Artist - Title" naming convention
  const m = /^(.{2,60}?)\s+-\s+(.{2,})$/.exec(title);
  return {
    id,
    kind: "file",
    title: m ? m[2] : title,
    artist: m ? m[1] : "Unknown artist",
    duration: 0,
    hue,
    accent: accentOf(hue),
    added: file.lastModified || 0,
    file,
    handle,
  };
}

export async function readSongFile(song: Song): Promise<File> {
  if (song.handle) {
    try {
      return await song.handle.getFile();
    } catch {
      /* fall back to the cached File */
    }
  }
  if (!song.file) throw new Error("This song is no longer available.");
  return song.file;
}

/* ------------------------------------------------------------------ */
/* folder access                                                       */
/* ------------------------------------------------------------------ */
type AnyDir = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  queryPermission?(d: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(d: { mode: "read" }): Promise<PermissionState>;
};

export const supportsFolderPicker = () => typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

export async function pickMusicFolder(): Promise<FileSystemDirectoryHandle> {
  const w = window as unknown as { showDirectoryPicker: (o?: object) => Promise<FileSystemDirectoryHandle> };
  try {
    return await w.showDirectoryPicker({ id: "neon-pulse-music", mode: "read", startIn: "music" });
  } catch (e) {
    if ((e as DOMException)?.name === "TypeError") return await w.showDirectoryPicker({ id: "neon-pulse-music", mode: "read" });
    throw e;
  }
}

export async function permissionState(h: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> {
  const d = h as AnyDir;
  try {
    if ((await d.queryPermission?.({ mode: "read" })) === "granted") return true;
    if (ask && (await d.requestPermission?.({ mode: "read" })) === "granted") return true;
  } catch {
    /* ignore */
  }
  return false;
}

export async function scanFolder(
  root: FileSystemDirectoryHandle,
  onBatch: (songs: Song[]) => void,
  signal: AbortSignal,
): Promise<Song[]> {
  const all: Song[] = [];
  let batch: Song[] = [];
  const flush = () => {
    if (batch.length) {
      onBatch(batch);
      batch = [];
    }
  };
  async function walk(dir: AnyDir, path: string, depth: number) {
    for await (const [name, h] of dir.entries()) {
      if (signal.aborted || all.length >= MAX_FILES) return;
      if (name.startsWith(".") || name.startsWith("$")) continue;
      if (h.kind === "directory") {
        if (depth < 8) await walk(h as AnyDir, path + name + "/", depth + 1);
      } else if (isAudioName(name)) {
        try {
          const fh = h as FileSystemFileHandle;
          const file = await fh.getFile();
          if (file.size < MIN_BYTES) continue;
          const s = songFromFile(file, path + name, fh);
          all.push(s);
          batch.push(s);
          if (batch.length >= 40) flush();
        } catch {
          /* unreadable file */
        }
      }
    }
  }
  await walk(root as AnyDir, "", 0);
  flush();
  return all;
}

/* ------------------------------------------------------------------ */
/* persistence of the folder permission (IndexedDB)                    */
/* ------------------------------------------------------------------ */
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open("neon-pulse", 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains("kv")) r.result.createObjectStore("kv");
      if (!r.result.objectStoreNames.contains("files")) r.result.createObjectStore("files");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kv<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction("kv", mode);
    const rq = fn(tx.objectStore("kv"));
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
export const saveFolder = (h: FileSystemDirectoryHandle) => kv("readwrite", (s) => s.put(h, "music-folder")).catch(() => undefined);
export const loadFolder = () => kv<FileSystemDirectoryHandle | undefined>("readonly", (s) => s.get("music-folder")).catch(() => undefined);
export const forgetFolder = () => kv("readwrite", (s) => s.delete("music-folder")).catch(() => undefined);

/* ------------------------------------------------------------------ */
/* remembered songs (files the user shared are cached on-device so the  */
/* library is there the next time the game opens)                       */
/* ------------------------------------------------------------------ */
export async function requestPersistence() {
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}

export async function loadSavedFiles(): Promise<File[]> {
  try {
    const db = await idb();
    return await new Promise<File[]>((res) => {
      const out: File[] = [];
      const rq = db.transaction("files", "readonly").objectStore("files").openCursor();
      rq.onsuccess = () => {
        const c = rq.result;
        if (!c) return res(out);
        if (c.value instanceof Blob) out.push(c.value as File);
        c.continue();
      };
      rq.onerror = () => res(out);
    });
  } catch {
    return [];
  }
}

export async function saveFilesLocally(songs: Song[], onProgress?: (done: number, total: number) => void, signal?: AbortSignal) {
  try {
    const db = await idb();
    const have = await new Promise<Set<string>>((res) => {
      const rq = db.transaction("files", "readonly").objectStore("files").getAllKeys();
      rq.onsuccess = () => res(new Set((rq.result as IDBValidKey[]).map(String)));
      rq.onerror = () => res(new Set());
    });
    const todo = songs.filter((s) => s.file && !have.has(s.id));
    let done = 0;
    for (const s of todo) {
      if (signal?.aborted) return;
      try {
        const est = await navigator.storage?.estimate?.();
        if (est?.quota && est.usage !== undefined && est.usage + s.file!.size > est.quota * 0.8) return;
      } catch {
        /* ignore */
      }
      await new Promise<void>((res) => {
        const tx = db.transaction("files", "readwrite");
        tx.objectStore("files").put(s.file!, s.id);
        tx.oncomplete = () => res();
        tx.onerror = () => res();
        tx.onabort = () => res();
      });
      onProgress?.(++done, todo.length);
    }
  } catch {
    /* storage unavailable — songs simply won't be remembered */
  }
}

export const clearSavedFiles = () =>
  idb()
    .then(
      (db) =>
        new Promise<void>((res) => {
          const tx = db.transaction("files", "readwrite");
          tx.objectStore("files").clear();
          tx.oncomplete = () => res();
          tx.onerror = () => res();
        }),
    )
    .catch(() => undefined);

/* ------------------------------------------------------------------ */
/* background metadata (tags, cover art, duration)                     */
/* ------------------------------------------------------------------ */
function probeDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    let done = false;
    const end = (d: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      a.removeAttribute("src");
      a.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) ? d : 0);
    };
    const timer = setTimeout(() => end(0), 5000);
    a.preload = "metadata";
    a.onloadedmetadata = () => end(a.duration);
    a.onerror = () => end(0);
    a.src = url;
  });
}

export type Patch = Partial<Pick<Song, "title" | "artist" | "album" | "cover" | "duration">>;

export async function enrich(songs: Song[], onPatch: (id: string, p: Patch) => void, signal: AbortSignal) {
  const queue = songs.filter((s) => s.kind === "file" && s.file);
  let i = 0;
  const worker = async () => {
    while (!signal.aborted) {
      const s = queue[i++];
      if (!s) return;
      const patch: Patch = {};
      try {
        const [tags, dur] = await Promise.all([readId3(s.file!), probeDuration(s.file!)]);
        if (tags.title) patch.title = tags.title;
        if (tags.artist) patch.artist = tags.artist;
        if (tags.album) patch.album = tags.album;
        if (tags.cover) patch.cover = URL.createObjectURL(tags.cover);
        if (dur) patch.duration = dur;
      } catch {
        /* ignore */
      }
      onPatch(s.id, patch);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

/* ------------------------------------------------------------------ */
/* best scores                                                         */
/* ------------------------------------------------------------------ */
export interface Best {
  score: number;
  grade: string;
}
export const BEST_KEY = "neon-pulse-best-v1";
export function loadBest(): Record<string, Best> {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY) || "{}");
  } catch {
    return {};
  }
}
export function saveBest(b: Record<string, Best>) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(b));
  } catch {
    /* ignore */
  }
}
