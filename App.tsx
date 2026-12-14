import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analyzeAudio, type TrackAnalysis } from "./audio/analyzer";
import { synthesizeTrack } from "./audio/synth";
import { buildLevel, type Level } from "./game/beatmap";
import type { Quality, ResultState } from "./game/engine";
import { CAR_MODELS, colorForModel, loadCar, saveCar, type CarSetup } from "./game/vehicle";
import GameView from "./components/GameView";
import { Menu, PermissionGate, SettingsPanel } from "./components/Menu";
import SongPicker, { type LibStatus } from "./components/SongPicker";
import { Cover, Diamond, Icon, Spinner, fmt } from "./components/ui";
import {
  type Best,
  type Patch,
  type Song,
  clearSavedFiles,
  demoSongs,
  enrich,
  forgetFolder,
  isAudioName,
  loadBest,
  loadFolder,
  loadSavedFiles,
  permissionState,
  pickMusicFolder,
  readSongFile,
  requestPersistence,
  saveBest,
  saveFilesLocally,
  saveFolder,
  scanFolder,
  songFromFile,
  supportsFolderPicker,
} from "./library/library";

interface Loaded {
  song: Song;
  buffer: AudioBuffer;
  analysis: TrackAnalysis;
  level: Level;
}

type Screen = "home" | "songs" | "loading" | "ready" | "play";

const SFX_KEY = "music-drive-sfx-v1";
const loadSfx = (): { orb: boolean; crash: boolean } => {
  try {
    const v = JSON.parse(localStorage.getItem(SFX_KEY) || "null");
    if (v && typeof v === "object") return { orb: v.orb !== false, crash: v.crash !== false };
  } catch {
    /* ignore */
  }
  return { orb: true, crash: true };
};

const tick = () => new Promise<void>((r) => setTimeout(r, 30));
const MIN_BYTES = 100 * 1024;

/* ------------------------------------------------------------------ */
/* Small timeline preview of the analysed track                        */
/* ------------------------------------------------------------------ */
function Timeline({ a }: { a: TrackAnalysis }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = c.clientWidth;
    const H = c.clientHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, W, H);
    const X = (t: number) => (t / a.duration) * W;

    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "rgba(255,63,168,0.95)");
    grad.addColorStop(1, "rgba(25,230,255,0.08)");
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, H);
    const step = Math.max(1, Math.floor(a.frames / W));
    for (let i = 0; i < a.frames; i += step) g.lineTo(X(a.frameT0 + i * a.frameDur), H - 2 - a.intensity[i] * (H - 14));
    g.lineTo(W, H);
    g.fill();

    a.drops.forEach((t) => {
      g.fillStyle = "rgba(255,255,255,0.9)";
      g.fillRect(X(t) - 0.5, 4, 1.5, H - 8);
    });
  }, [a]);
  return <canvas ref={ref} className="h-20 w-full rounded-2xl border border-white/10 bg-white/[0.04]" />;
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */
export default function App() {
  const ctxRef = useRef<AudioContext | null>(null);
  const cache = useRef(new Map<string, Loaded>());
  const job = useRef(0); // increments on every load / cancel so stale jobs are ignored
  const maxP = useRef(0);

  const [screen, setScreen] = useState<Screen>("home");
  const [progress, setProgress] = useState({ label: "", p: 0 });
  const [pending, setPending] = useState<Song | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [quality, setQuality] = useState<Quality>("high");
  const [volume, setVolume] = useState(0.8);
  const [runId, setRunId] = useState(0);
  const [runBest, setRunBest] = useState(0);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState(false);
  const [byeBye, setByeBye] = useState(false);
  const [car, setCarState] = useState<CarSetup>(loadCar);
  const setCar = (fn: (c: CarSetup) => CarSetup) => setCarState(fn);
  const carRef = useRef(car);
  carRef.current = car;
  // A colour-wheel drag can produce 60 updates per second. Keep the 3D preview live,
  // but coalesce synchronous localStorage writes into one short trailing save.
  useEffect(() => {
    const id = window.setTimeout(() => saveCar(car), 100);
    return () => window.clearTimeout(id);
  }, [car]);
  useEffect(() => {
    const flush = () => saveCar(carRef.current);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const [sfx, setSfx] = useState(loadSfx);
  const setSfxKey = (k: "orb" | "crash", v: boolean) =>
    setSfx((p) => {
      const n = { ...p, [k]: v };
      try {
        localStorage.setItem(SFX_KEY, JSON.stringify(n));
      } catch {
        /* ignore */
      }
      return n;
    });

  /* ---- library ---- */
  const demos = useMemo(demoSongs, []);
  const [songs, setSongs] = useState<Song[]>([]);
  const songsRef = useRef<Song[]>([]);
  songsRef.current = songs;
  const [lib, setLib] = useState<LibStatus>("idle");
  const [booted, setBooted] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [saving, setSaving] = useState("");
  const [folderName, setFolderName] = useState("");
  const folderRef = useRef<FileSystemDirectoryHandle | null>(null);
  const scanAbort = useRef<AbortController | null>(null);
  const saveAbort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [best, setBest] = useState<Record<string, Best>>(loadBest);
  const bestRef = useRef(best);
  bestRef.current = best;
  const total = useMemo(() => Object.values(best).reduce((n, b) => n + b.score, 0), [best]);

  const patches = useRef(new Map<string, Patch>());
  const patchTimer = useRef(0);
  const onPatch = useCallback((id: string, p: Patch) => {
    patches.current.set(id, p);
    if (patchTimer.current) return;
    patchTimer.current = window.setTimeout(() => {
      patchTimer.current = 0;
      const m = patches.current;
      patches.current = new Map();
      setSongs((prev) => prev.map((s) => (m.has(s.id) ? { ...s, ...m.get(s.id) } : s)));
    }, 250);
  }, []);

  const resetSongs = () => {
    songsRef.current.forEach((s) => s.cover && URL.revokeObjectURL(s.cover));
    setSongs([]);
  };

  /** Adds a batch of plain files (picked by the user, or restored from the on-device cache). */
  const ingestFiles = useCallback(
    (files: File[], opts: { persist: boolean; silent?: boolean }) => {
      const fresh: Song[] = [];
      for (const f of files) {
        if (!(f.type.startsWith("audio/") || isAudioName(f.name))) continue;
        if (f.size < MIN_BYTES) continue; // ringtones / notification sounds
        fresh.push(songFromFile(f, `${f.name}|${f.lastModified}`));
      }
      if (!fresh.length) return 0;
      const have = new Set(songsRef.current.map((s) => s.id));
      const add = fresh.filter((s) => !have.has(s.id));
      setSongs((prev) => {
        const h = new Set(prev.map((s) => s.id));
        return [...prev, ...add.filter((s) => !h.has(s.id))];
      });
      setLib("ready");
      scanAbort.current?.abort();
      const ac = new AbortController();
      scanAbort.current = ac;
      enrich(add, onPatch, ac.signal);
      if (opts.persist && add.length) {
        saveAbort.current?.abort();
        const sa = new AbortController();
        saveAbort.current = sa;
        requestPersistence();
        saveFilesLocally(
          add,
          (d, t) => !sa.signal.aborted && setSaving(d < t ? `REMEMBERING YOUR SONGS ${d}/${t}` : ""),
          sa.signal,
        ).then(() => setSaving(""));
      }
      return add.length;
    },
    [onPatch],
  );

  const startScan = useCallback(
    async (h: FileSystemDirectoryHandle) => {
      scanAbort.current?.abort();
      const ac = new AbortController();
      scanAbort.current = ac;
      setError("");
      setLib("scanning");
      setFolderName(h.name);
      resetSongs();
      try {
        const all = await scanFolder(h, (b) => !ac.signal.aborted && setSongs((prev) => [...prev, ...b]), ac.signal);
        if (ac.signal.aborted) return;
        setLib("ready");
        enrich(all, onPatch, ac.signal);
      } catch (e) {
        console.error(e);
        if (ac.signal.aborted) return;
        setError("Couldn’t read that folder. Please choose it again.");
        setLib("idle");
      }
    },
    [onPatch],
  );

  // On launch: bring back whatever the user shared last time
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const h = await loadFolder();
        if (h && !dead) {
          folderRef.current = h;
          setFolderName(h.name);
          if (await permissionState(h, false)) {
            if (!dead) startScan(h);
          } else if (!dead) setLib("needs-permission");
        } else {
          const files = await loadSavedFiles();
          if (!dead && files.length) ingestFiles(files, { persist: false, silent: true });
        }
      } finally {
        if (!dead) setBooted(true);
      }
    })();
    return () => {
      dead = true;
      scanAbort.current?.abort();
      saveAbort.current?.abort();
    };
  }, [startScan, ingestFiles]);

  const openFilePicker = () => fileInput.current?.click();

  const connect = async () => {
    setError("");
    setSettings(false);
    if (!supportsFolderPicker()) {
      openFilePicker();
      return;
    }
    try {
      const h = await pickMusicFolder();
      folderRef.current = h;
      saveFolder(h);
      startScan(h);
      setScreen("songs");
    } catch (e) {
      const n = (e as DOMException)?.name;
      if (n === "AbortError") return;
      // blocked (e.g. embedded frame) → let the user pick files instead
      openFilePicker();
    }
  };

  const reconnect = async () => {
    const h = folderRef.current;
    if (!h) return connect();
    if (await permissionState(h, true)) {
      startScan(h);
      setScreen("songs");
    } else setError("Access wasn’t granted. Tap “Allow access” and choose Allow.");
  };

  const rescan = () => {
    setSettings(false);
    if (folderRef.current) reconnect();
  };

  const onFilesChosen = (list: FileList | null) => {
    if (!list || !list.length) return;
    const n = ingestFiles(Array.from(list), { persist: true });
    if (!n) {
      setError("No usable audio files were selected.");
      return;
    }
    setError("");
    setSettings(false);
    setScreen("songs");
  };

  const disconnect = async () => {
    scanAbort.current?.abort();
    saveAbort.current?.abort();
    await forgetFolder();
    await clearSavedFiles();
    folderRef.current = null;
    resetSongs();
    setFolderName("");
    setSaving("");
    setLib("idle");
    setSettings(false);
    setSkipped(false);
  };

  /* ---- audio / loading ---- */
  const getCtx = () => {
    if (!ctxRef.current) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new AC({ latencyHint: "interactive" });
    }
    return ctxRef.current;
  };

  const report = useCallback((label: string, p: number) => {
    maxP.current = Math.max(maxP.current, p); // never let the bar go backwards
    setProgress({ label, p: maxP.current });
  }, []);

  const finishLoad = useCallback(
    async (song: Song, buffer: AudioBuffer, base: number, token: number) => {
      const analysis = await analyzeAudio(buffer, (p, label) => {
        if (token === job.current) report(label, base + p * (0.97 - base));
      });
      if (token !== job.current) return;
      report("Building the road", 0.98);
      await tick();
      const level = buildLevel(analysis);
      if (token !== job.current) return;
      const l: Loaded = { song, buffer, analysis, level };
      cache.current.set(song.id, l);
      while (cache.current.size > 3) cache.current.delete(cache.current.keys().next().value!); // keep memory in check
      setLoaded(l);
      setScreen("ready");
    },
    [report],
  );

  const openSong = async (s: Song) => {
    setError("");
    const ctx = getCtx();
    const hit = cache.current.get(s.id);
    if (hit) {
      setLoaded(hit);
      setScreen("ready");
      return;
    }
    const token = ++job.current;
    maxP.current = 0;
    setPending(s);
    setScreen("loading");
    try {
      let buf: AudioBuffer;
      let base: number;
      if (s.kind === "demo" && s.preset) {
        report("Creating the track", 0);
        await tick();
        buf = await synthesizeTrack(s.preset, (x) => {
          if (token === job.current) report("Creating the track", x * 0.6);
        });
        base = 0.6;
      } else {
        report("Reading the file", 0.02);
        const file = await readSongFile(s);
        const data = await file.arrayBuffer();
        report("Decoding audio", 0.08);
        buf = await ctx.decodeAudioData(data);
        base = 0.1;
        if (token === job.current && buf.duration < 15) throw new Error("This song is too short (minimum 15 seconds).");
      }
      if (token !== job.current) return;
      await finishLoad(s, buf, base, token);
    } catch (e) {
      console.error(e);
      if (token !== job.current) return;
      setError(e instanceof Error && e.message.includes("short") ? e.message : s.kind === "demo" ? "Couldn’t create this track in your browser." : "Couldn’t open that song. It may be in a format your browser can’t decode.");
      setScreen("songs");
    }
  };

  const cancelLoad = () => {
    job.current++;
    setScreen("songs");
  };

  const beginRun = async () => {
    const ctx = getCtx();
    await ctx.resume();
    setRunBest(loaded ? (bestRef.current[loaded.song.id]?.score ?? 0) : 0);
    setRunId((n) => n + 1);
  };

  const startRace = async () => {
    await beginRun();
    setScreen("play");
  };

  const onResult = (r: ResultState, grade: string) => {
    if (!loaded || !r.completed) return;
    const id = loaded.song.id;
    const prev = bestRef.current[id];
    if (prev && prev.score >= r.score) return;
    const next = { ...bestRef.current, [id]: { score: r.score, grade } };
    setBest(next);
    saveBest(next);
  };

  const selectCar = (model: number) => {
    setCar((c) => ({ ...c, model, color: colorForModel(c, model) }));
  };
  const changeCar = (dir: 1 | -1) => {
    setCar((c) => {
      const model = (c.model + dir + CAR_MODELS.length) % CAR_MODELS.length;
      return { ...c, model, color: colorForModel(c, model) };
    });
  };

  const goPlay = () => {
    setScreen("songs");
  };

  const allowAccess = () => (lib === "needs-permission" ? reconnect() : connect());

  /* ---- views ---- */
  const input = <input ref={fileInput} type="file" accept="audio/*" multiple className="hidden" onChange={(e) => { onFilesChosen(e.target.files); e.target.value = ""; }} />;

  if (screen === "play" && loaded) {
    return (
      <div className="app-shell">
        <GameView
          key={runId}
          name={loaded.song.title}
          artist={loaded.song.artist}
          cover={loaded.song.cover}
          hue={loaded.song.hue}
          ctx={getCtx()}
          buffer={loaded.buffer}
          analysis={loaded.analysis}
          level={loaded.level}
          quality={quality}
          volume={volume}
          sfxOrb={sfx.orb}
          sfxCrash={sfx.crash}
          prevBest={runBest}
          car={car}
          onResult={onResult}
          onExit={() => setScreen("home")}
          onRetry={beginRun}
        />
      </div>
    );
  }

  const a = loaded?.analysis;
  const gateOpen = booted && screen === "home" && !skipped && songs.length === 0 && lib !== "scanning" && !settings;

  return (
    <div className="app-shell bg-[#05060d]">
      {input}

      {screen === "home" && (
        <Menu
          car={car}
          onCar={changeCar}
          onPickCar={selectCar}
          onColor={(hex) =>
            setCar((c) => ({
              ...c,
              color: hex,
              colors: { ...c.colors, [CAR_MODELS[c.model].id]: hex },
            }))
          }
          total={total}
          songCount={songs.length}
          scanning={lib === "scanning"}
          onPlay={goPlay}
          onSongs={goPlay}
          onSettings={() => setSettings(true)}
          onExit={() => {
            window.close();
            setByeBye(true);
          }}
        />
      )}

      {screen === "songs" && (
        <SongPicker
          songs={songs}
          demos={demos}
          status={lib}
          best={best}
          error={error}
          saving={saving}
          onBack={() => setScreen("home")}
          onPlay={openSong}
          onAdd={openFilePicker}
        />
      )}

      {gateOpen && (
        <PermissionGate
          mode={lib === "needs-permission" ? "returning" : "first"}
          folderName={folderName}
          canPickFolder={supportsFolderPicker()}
          onAllow={allowAccess}
          onOther={connect}
          onSkip={() => {
            setSkipped(true);
            setScreen("songs");
          }}
        />
      )}

      {/* --------------------------- LOADING -------------------------- */}
      {screen === "loading" && pending && (
        <main className="app-bg fade-in absolute inset-0 flex items-center justify-center p-6">
          <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(ellipse at 50% 35%, hsla(${pending.hue},90%,50%,0.3), transparent 60%)` }} />
          <div className="relative w-full max-w-[400px] text-center">
            <div className="relative mx-auto h-40 w-40">
              <div className="absolute -inset-3 rounded-full opacity-50 blur-2xl" style={{ background: pending.accent }} />
              <Cover song={pending} className="relative h-40 w-40" icon="h-12 w-12" />
            </div>
            <div className="eyebrow mt-8">Building your track</div>
            <div dir="auto" className="mt-3 truncate text-[1.6rem] font-semibold text-white">
              {pending.title}
            </div>
            <div dir="auto" className="mt-1 truncate text-lg font-medium text-white/50">
              {pending.artist}
            </div>

            <div className="mt-8 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-gradient-to-r from-fuchsia-400 via-white to-cyan-300 shadow-[0_0_14px_rgba(255,255,255,0.6)] transition-[width] duration-300" style={{ width: `${Math.max(4, Math.round(progress.p * 100))}%` }} />
            </div>
            <div className="mt-3 flex items-center justify-between text-[0.95rem] font-medium text-white/60">
              <span className="flex items-center gap-2">
                <Spinner className="h-3.5 w-3.5" />
                {progress.label}
              </span>
              <span className="hud-font tabular-nums">{Math.round(progress.p * 100)}%</span>
            </div>

            <div className="mt-9 flex justify-center">
              <Diamond size={60} icon="close" label="Cancel" onClick={cancelLoad} />
            </div>
          </div>
        </main>
      )}

      {/* ---------------------------- READY --------------------------- */}
      {screen === "ready" && loaded && a && (
        <main className="app-bg fade-in absolute inset-0 flex flex-col overflow-y-auto px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(0.9rem,env(safe-area-inset-top))]">
          <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(ellipse at 50% 18%, hsla(${loaded.song.hue},90%,50%,0.3), transparent 62%)` }} />
          <div className="relative mx-auto flex w-full max-w-md items-center justify-between">
            <Diamond size={48} icon="back" label="Back" onClick={() => setScreen("songs")} />
            <div className="eyebrow">Ready to race</div>
            <div className="w-12" />
          </div>

          <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-6 text-center">
            <div className="relative h-44 w-44 sm:h-52 sm:w-52">
              <div className="absolute -inset-4 rounded-full opacity-50 blur-2xl" style={{ background: loaded.song.accent }} />
              <Cover song={loaded.song} className="relative h-full w-full" icon="h-14 w-14" />
            </div>
            <h2 dir="auto" className="mt-7 line-clamp-2 text-[1.8rem] font-semibold leading-tight text-white">
              {loaded.song.title}
            </h2>
            <div dir="auto" className="mt-1 text-lg font-medium text-white/55">
              {loaded.song.artist}
            </div>

            <div className="glass mt-7 w-full rounded-3xl p-3">
              <Timeline a={a} />
              <div className="hud-font mt-1.5 flex justify-between px-1 text-[11px] tabular-nums text-white/45">
                <span>0:00</span>
                <span>{fmt(a.duration)}</span>
              </div>
            </div>

            <div className="mt-4 grid w-full grid-cols-3 gap-3">
              {[
                { l: "BPM", v: a.bpm.toFixed(0) },
                { l: "DROPS", v: String(a.drops.length) },
                { l: "LENGTH", v: fmt(a.duration) },
              ].map((x) => (
                <div key={x.l} className="glass rounded-2xl py-3">
                  <div className="hud-font text-xl font-semibold tabular-nums">{x.v}</div>
                  <div className="mt-0.5 text-[10px] font-semibold tracking-[0.22em] text-white/45">{x.l}</div>
                </div>
              ))}
            </div>

            <button className="btn-primary pulse-glow mt-8 h-16 w-full max-w-xs text-[1.1rem]" onClick={startRace}>
              <Icon name="play" className="h-6 w-6" />
              START RACE
            </button>
            <div className="mt-5 flex items-center gap-2 text-[0.95rem] font-medium text-white/40">
              <Icon name="headphones" className="h-5 w-5" /> Best with headphones
            </div>
          </div>
        </main>
      )}

      {/* --------------------------- SETTINGS -------------------------- */}
      {settings && (
        <SettingsPanel
          quality={quality}
          setQuality={setQuality}
          volume={volume}
          setVolume={setVolume}
          sfxCrash={sfx.crash}
          setSfxCrash={(v) => setSfxKey("crash", v)}
          sfxOrb={sfx.orb}
          setSfxOrb={(v) => setSfxKey("orb", v)}
          songCount={songs.length}
          folderName={folderName}
          canPickFolder={supportsFolderPicker()}
          hasFolder={!!folderRef.current}
          onClose={() => setSettings(false)}
          onConnect={connect}
          onAddFiles={() => {
            setSettings(false);
            openFilePicker();
          }}
          onRescan={rescan}
          onDisconnect={disconnect}
        />
      )}

      {byeBye && (
        <div className="app-bg fade-in absolute inset-0 z-50 flex flex-col items-center justify-center text-center" onClick={() => setByeBye(false)}>
          <div className="hud-font text-2xl font-semibold tracking-[0.14em] neon-text">SEE YOU ON THE ROAD</div>
          <p className="mt-3 text-lg font-medium text-white/50">You can close this tab now.</p>
          <div className="mt-8">
            <Diamond size={64} icon="back" label="Back" onClick={() => setByeBye(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
