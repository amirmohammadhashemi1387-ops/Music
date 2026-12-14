import { useEffect, useMemo, useRef, useState } from "react";
import type { Best, Song } from "../library/library";
import { Cover, Diamond, Icon, Spinner, fmt } from "./ui";

export type LibStatus = "idle" | "needs-permission" | "scanning" | "ready";

interface Props {
  songs: Song[];
  demos: Song[];
  status: LibStatus;
  best: Record<string, Best>;
  error: string;
  saving: string;
  onBack: () => void;
  onPlay: (s: Song) => void;
  onAdd: () => void;
}

const ROW = 92; // px per row (card + gap) — big, thumb-friendly targets
const THUMB_H = 72;
type Sort = "new" | "az" | "artist";
const SORT_LABEL: Record<Sort, string> = { new: "NEWEST", az: "A – Z", artist: "ARTIST" };
const NEXT_SORT: Record<Sort, Sort> = { new: "az", az: "artist", artist: "new" };

const GRADE: Record<string, string> = { S: "#ffd34a", A: "#19e6ff", B: "#b07bff", C: "#ffffff" };

export default function SongPicker(p: Props) {
  const [tab, setTab] = useState<"mine" | "demo">(p.songs.length > 0 || p.status === "scanning" ? "mine" : "demo");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("az");
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 600 });
  const [dragging, setDragging] = useState(false);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const base = tab === "demo" ? p.demos : p.songs;
    const f = needle ? base.filter((s) => (s.title + " " + s.artist + " " + (s.album ?? "")).toLowerCase().includes(needle)) : base.slice();
    if (tab === "mine") {
      if (sort === "az") f.sort((a, b) => a.title.localeCompare(b.title));
      else if (sort === "artist") f.sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
      else f.sort((a, b) => b.added - a.added);
    }
    return f;
  }, [p.songs, p.demos, tab, q, sort]);

  // measure the scroller
  useEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, h: el.clientHeight })));
    ro.observe(el);
    setView((v) => ({ ...v, h: el.clientHeight }));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    setView((v) => ({ ...v, top: 0 }));
  }, [tab, q, sort]);

  const total = list.length * ROW + 24;
  const maxScroll = Math.max(0, total - view.h);
  const ratio = maxScroll > 0 ? Math.min(1, view.top / maxScroll) : 0;
  const trackH = Math.max(1, view.h);
  const thumbTop = ratio * (trackH - THUMB_H);

  const first = Math.max(0, Math.floor(view.top / ROW) - 4);
  const last = Math.min(list.length, Math.ceil((view.top + view.h) / ROW) + 4);

  const indexAt = Math.min(list.length - 1, Math.max(0, Math.floor((view.top + (dragging ? view.h * 0.35 : 0)) / ROW)));
  const cur = list[indexAt];
  const bubble = !cur ? "" : tab === "demo" || sort === "new" ? String(indexAt + 1) : ((sort === "artist" ? cur.artist : cur.title).trim().charAt(0).toUpperCase() || "#");

  // scrubber drag
  const trackRef = useRef<HTMLDivElement>(null);
  const seek = (clientY: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    const k = Math.min(1, Math.max(0, (clientY - r.top - THUMB_H / 2) / Math.max(1, r.height - THUMB_H)));
    scroller.current!.scrollTop = k * maxScroll;
  };

  const shuffle = () => {
    const pool = list.length ? list : tab === "mine" ? p.songs : p.demos;
    if (pool.length) p.onPlay(pool[Math.floor(Math.random() * pool.length)]);
  };

  const empty = list.length === 0;
  const hasAny = p.songs.length > 0;

  return (
    <div className="app-bg fade-in absolute inset-0 flex flex-col">
      {/* header */}
      <header className="relative z-10 flex items-center gap-3 px-4 pb-3 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <Diamond size={48} icon="back" label="Back" onClick={p.onBack} />
        <div className="min-w-0 flex-1 text-center">
          <div className="hud-font text-[1.1rem] font-semibold tracking-[0.16em]">SELECT TRACK</div>
          <div className="mt-0.5 text-[0.72rem] font-semibold tracking-[0.22em] text-cyan-300/80">
            {tab === "mine" ? `${p.songs.length} SONGS` : `${p.demos.length} DEMOS`}
            {p.status === "scanning" && " · SCANNING…"}
          </div>
        </div>
        <Diamond size={48} icon="plus" label="Add music" onClick={p.onAdd} tint="pink" />
      </header>

      {/* controls */}
      <div className="relative z-10 space-y-3 px-4 pb-3">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/60" />
          <input
            dir="auto"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search songs or artists"
            className="neon-input h-13 w-full px-12 text-[1.1rem] font-medium placeholder:text-white/35"
            style={{ userSelect: "text", height: 52 }}
          />
          {q && (
            <button className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-white/80" onClick={() => setQ("")} aria-label="Clear">
              <Icon name="close" className="h-6 w-6" />
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <button className={`pill-tab h-11 flex-1 px-2 text-[12px] font-semibold ${tab === "mine" ? "on" : ""}`} onClick={() => setTab("mine")}>
            MY MUSIC
          </button>
          <button className={`pill-tab h-11 flex-1 px-2 text-[12px] font-semibold ${tab === "demo" ? "on" : ""}`} onClick={() => setTab("demo")}>
            DEMO
          </button>
          {tab === "mine" && (
            <button className="pill-tab flex h-11 flex-1 items-center justify-center gap-1.5 px-2 text-[12px] font-semibold" onClick={() => setSort(NEXT_SORT[sort])}>
              <Icon name="sort" className="h-4 w-4" />
              {SORT_LABEL[sort]}
            </button>
          )}
          <button className="pill-tab flex h-11 w-12 items-center justify-center" onClick={shuffle} aria-label="Random song">
            <Icon name="shuffle" className="h-5 w-5" />
          </button>
        </div>
      </div>

      {p.error && <div className="relative z-10 mx-4 mb-2 rounded-2xl border border-rose-400/40 bg-rose-500/15 px-4 py-2.5 text-[0.95rem] font-medium text-rose-100">{p.error}</div>}
      {p.saving && <div className="relative z-10 mx-4 mb-2 text-center text-xs font-semibold tracking-[0.2em] text-white/45">{p.saving}</div>}

      {/* list */}
      <div className="relative z-10 min-h-0 flex-1">
        <div
          ref={scroller}
          className="absolute inset-0 overflow-y-auto overscroll-contain pl-4 pr-[68px]"
          onScroll={(e) => {
            const t = (e.currentTarget as HTMLDivElement).scrollTop;
            setView((v) => (Math.abs(v.top - t) < 0.5 ? v : { ...v, top: t }));
          }}
        >
          <div style={{ height: total, position: "relative" }}>
            {list.slice(first, last).map((s, k) => {
              const i = first + k;
              const b = p.best[s.id];
              return (
                <button
                  key={s.id}
                  onClick={() => p.onPlay(s)}
                  className="row-card absolute left-0 right-0 flex items-center gap-4 px-3 text-left"
                  style={{ top: i * ROW + 8, height: ROW - 10 }}
                >
                  <Cover song={s} className="h-[60px] w-[60px]" icon="h-6 w-6" />
                  <div className="min-w-0 flex-1">
                    <div dir="auto" className="truncate text-[1.18rem] font-semibold leading-tight text-white">
                      {s.title}
                    </div>
                    <div dir="auto" className="mt-0.5 truncate text-[0.98rem] font-medium text-white/50">
                      {s.artist}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {b && (
                      <span className="hud-font text-lg font-bold" style={{ color: GRADE[b.grade] ?? "#fff", textShadow: `0 0 10px ${GRADE[b.grade] ?? "#fff"}` }}>
                        {b.grade}
                      </span>
                    )}
                    <span className="hud-font text-[11px] tabular-nums text-white/45">{s.duration > 0 ? fmt(s.duration) : s.kind === "demo" ? "DEMO" : ""}</span>
                  </div>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white"><Icon name="play" className="h-5 w-5" /></span>
                </button>
              );
            })}
          </div>
        </div>

        {empty && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
            {p.status === "scanning" ? (
              <>
                <Spinner className="h-8 w-8" />
                <div className="mt-4 text-xl font-semibold text-white/70">Looking for your music…</div>
              </>
            ) : q ? (
              <div className="text-xl font-semibold text-white/60">No match for “{q}”</div>
            ) : tab === "mine" && !hasAny ? (
              <>
                <div className="text-xl font-semibold text-white/70">No songs yet</div>
                <button className="btn-primary pointer-events-auto mt-5 h-12 px-8 text-[0.85rem]" onClick={p.onAdd}>
                  ADD MUSIC
                </button>
              </>
            ) : null}
          </div>
        )}

        {/* fat fast-scroll bar */}
        {!empty && maxScroll > 0 && (
          <div
            ref={trackRef}
            className="absolute bottom-2 right-1.5 top-0 z-20 w-[56px] touch-none"
            onPointerDown={(e) => {
              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
              setDragging(true);
              seek(e.clientY);
            }}
            onPointerMove={(e) => dragging && seek(e.clientY)}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
          >
            <div className="absolute inset-y-0 left-1/2 w-[4px] -translate-x-1/2 rounded-full bg-white/10" />
            <div className="scrub-thumb absolute left-0 flex w-full items-center justify-center" style={{ top: thumbTop, height: THUMB_H, filter: dragging ? "brightness(1.25)" : undefined }}>
              <div className="flex flex-col gap-1.5">
                <span className="block h-[2px] w-5 rounded-full bg-black/45" />
                <span className="block h-[2px] w-5 rounded-full bg-black/45" />
                <span className="block h-[2px] w-5 rounded-full bg-black/45" />
              </div>
            </div>
            {dragging && (
              <div className="panel pointer-events-none absolute right-[68px] flex h-[84px] min-w-[84px] items-center justify-center rounded-3xl px-3 text-[2.4rem] font-bold text-white hud-font" style={{ top: thumbTop }}>
                {bubble}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="h-[max(0.5rem,env(safe-area-inset-bottom))]" />
    </div>
  );
}
