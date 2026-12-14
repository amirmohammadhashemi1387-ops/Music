import { useEffect, useRef, useState } from "react";
import { Engine, type EngineState, type HudState, type Quality, type ResultState } from "../game/engine";
import type { TrackAnalysis } from "../audio/analyzer";
import type { Level } from "../game/beatmap";
import { Diamond, Icon, fmt } from "./ui";
import type { CarSetup } from "../game/vehicle";

interface Props {
  name: string;
  artist: string;
  cover?: string;
  hue: number;
  ctx: AudioContext;
  buffer: AudioBuffer;
  analysis: TrackAnalysis;
  level: Level;
  quality: Quality;
  volume: number;
  sfxOrb: boolean;
  sfxCrash: boolean;
  prevBest: number;
  car: CarSetup;
  onResult: (r: ResultState, grade: string) => void;
  onExit: () => void;
  onRetry: () => void;
}

export function gradeOf(r: ResultState) {
  const ratio = r.orbsTotal ? r.orbs / r.orbsTotal : 0;
  return !r.completed ? "—" : ratio > 0.92 ? "S" : ratio > 0.78 ? "A" : ratio > 0.58 ? "B" : "C";
}

/** Steering button with a strictly momentary pressed colour, including touch cancellation. */
function SteerControl({ side, onSteer }: { side: "l" | "r"; onSteer: () => void }) {
  const [pressed, setPressed] = useState(false);
  return (
    <div
      className="pointer-events-auto touch-none"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setPressed(true);
        onSteer();
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        setPressed(false);
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => setPressed(false)}
      onLostPointerCapture={() => setPressed(false)}
    >
      <Diamond
        size={84}
        icon={side === "l" ? "left" : "right"}
        iconClass="h-full w-full"
        label={side === "l" ? "Steer left" : "Steer right"}
        className={`steer-btn${pressed ? " is-pressed" : ""}`}
      />
    </div>
  );
}

export default function GameView(p: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [state, setState] = useState<EngineState>("ready");
  const [result, setResult] = useState<ResultState | null>(null);
  const [toast, setToast] = useState<{ text: string; color: string; id: number } | null>(null);
  const toastId = useRef(0);
  const onResult = useRef(p.onResult);
  onResult.current = p.onResult;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const engine = new Engine(
      canvas,
      p.ctx,
      p.buffer,
      p.analysis,
      p.level,
      { quality: p.quality, volume: p.volume, car: p.car, sfxOrb: p.sfxOrb, sfxCrash: p.sfxCrash },
      {
        onHud: setHud,
        onState: setState,
        onEnd: setResult,
        onToast: (text, color) => {
          const id = ++toastId.current;
          setToast({ text, color, id });
          setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 1200);
        },
      },
    );
    engineRef.current = engine;
    engine.start();
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (result) onResult.current(result, gradeOf(result));
  }, [result]);

  const steer = (dir: -1 | 1) => engineRef.current?.steer(dir);

  // swipe anywhere on the screen: every ~40px of horizontal drag changes exactly one lane
  const swipe = useRef<{ id: number; x: number } | null>(null);
  const onSwipeDown = (e: React.PointerEvent) => {
    swipe.current = { id: e.pointerId, x: e.clientX };
  };
  const onSwipeMove = (e: React.PointerEvent) => {
    const s = swipe.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) >= 40) {
      steer(dx < 0 ? -1 : 1);
      s.x = e.clientX;
    }
  };
  const onSwipeEnd = (e: React.PointerEvent) => {
    if (swipe.current?.id === e.pointerId) swipe.current = null;
  };

  const shield = hud?.shield ?? 100;
  const mult = hud?.mult ?? 1;
  const score = hud?.score ?? 0;
  const prog = hud ? Math.min(1, Math.max(0, hud.t / Math.max(1, hud.duration))) : 0;
  const shieldCol = shield > 55 ? "#ffffff" : shield > 25 ? "#ffd23a" : "#ff4d6d";

  return (
    <div
      className="absolute inset-0 touch-none select-none overflow-hidden bg-black"
      onPointerDown={onSwipeDown}
      onPointerMove={onSwipeMove}
      onPointerUp={onSwipeEnd}
      onPointerCancel={onSwipeEnd}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* top HUD */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <button
          className="glass pointer-events-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition active:scale-90"
          onClick={() => engineRef.current?.pause()}
          aria-label="Pause"
        >
          <Icon name="pause" className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 sm:w-[26rem] sm:flex-none">
          {/* title + progress */}
          <div className="glass relative h-11 overflow-hidden rounded-full">
            <div className="absolute inset-y-0 left-0 rounded-full bg-white/90" style={{ width: `${Math.max(4, prog * 100)}%` }} />
            <div dir="auto" className="relative flex h-full items-center px-4 text-[0.95rem] font-semibold text-white mix-blend-difference">
              <span className="truncate">{p.artist && p.artist !== "Unknown artist" ? `${p.artist} - ${p.name}` : p.name}</span>
            </div>
          </div>
          {/* score + shield */}
          <div className="mt-2.5 flex items-center justify-between gap-3 px-1.5">
            <div className="hud-font text-[1.4rem] font-semibold tabular-nums text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)]">
              {score.toLocaleString()}
              <span className={`ml-2 text-sm ${mult > 1 ? "text-amber-300" : "text-white/50"}`}>×{mult}</span>
            </div>
            <div className="flex items-center gap-2">
              <Icon name="shield" className="h-5 w-5 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]" />
              <div className="h-[7px] w-24 overflow-hidden rounded-full bg-black/45 sm:w-32">
                <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${shield}%`, background: shieldCol, boxShadow: `0 0 10px ${shieldCol}` }} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* countdown */}
      {state === "running" && hud && hud.t < 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div key={hud.countdown} className="hud-font animate-[pop_0.9s_ease-out] text-[7rem] font-bold leading-none text-white drop-shadow-[0_0_30px_rgba(255,255,255,0.6)]">
            {hud.countdown > 0 ? hud.countdown : "GO"}
          </div>
        </div>
      )}

      {/* toast */}
      {toast && (
        <div key={toast.id} className="pointer-events-none absolute inset-x-0 top-[24%] flex justify-center">
          <div className="hud-font animate-[toast_1.2s_ease-out_forwards] text-[14px] font-semibold tracking-[0.35em] text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.7)]">{toast.text}</div>
        </div>
      )}

      {/* live speed readout — driven by the actual music-reactive world velocity */}
      {state === "running" && hud && hud.t >= 0 && (
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-center drop-shadow-[0_2px_10px_rgba(0,0,0,0.7)]"
          style={{ bottom: "calc(max(1.4rem, env(safe-area-inset-bottom)) + 3.4rem)" }}
        >
          <div className={`text-[9px] font-bold tracking-[0.3em] transition-colors ${hud.speed > 90 ? "text-amber-300" : "text-white/50"}`}>{hud.speed > 90 ? "BOOST" : "SPEED"}</div>
          <div className="hud-font mt-0.5 text-2xl font-semibold leading-none tabular-nums text-white">
            {Math.round(hud.speed * 2.4)}
            <span className="ml-1 text-[9px] font-medium tracking-[0.16em] text-white/50">KM/H</span>
          </div>
          <div className="mx-auto mt-1.5 h-[3px] w-24 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-white transition-[width] duration-150" style={{ width: `${Math.min(100, Math.max(4, (hud.speed / 170) * 100))}%` }} />
          </div>
        </div>
      )}

      {/* touch controls */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between px-4 sm:px-8"
        style={{ paddingBottom: "calc(max(1rem, env(safe-area-inset-bottom)) + 3.4rem)" }}
      >
        <SteerControl side="l" onSteer={() => steer(-1)} />
        <SteerControl side="r" onSteer={() => steer(1)} />
      </div>

      {/* pause */}
      {state === "paused" && (
        <Overlay>
          <div className="panel fade-up w-[min(24rem,92vw)] rounded-[2rem] p-7 text-center">
            <div className="eyebrow">Paused</div>
            <div dir="auto" className="mt-4 truncate text-2xl font-semibold text-white">
              {p.name}
            </div>
            <div dir="auto" className="mt-1 truncate text-lg font-medium text-white/50">
              {p.artist}
            </div>
            <div className="mt-8 flex items-center justify-center gap-5">
              <Diamond size={60} icon="close" label="Exit" onClick={p.onExit} />
              <Diamond size={92} solid icon="play" label="Resume" onClick={() => engineRef.current?.resume()} />
              <Diamond size={60} icon="refresh" label="Restart" onClick={p.onRetry} />
            </div>
          </div>
        </Overlay>
      )}

      {/* result */}
      {(state === "over" || state === "done") && result && <Result r={result} prevBest={p.prevBest} name={p.name} onExit={p.onExit} onRetry={p.onRetry} />}
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return <div className="fade-in absolute inset-0 flex items-center justify-center bg-black/70 p-4">{children}</div>;
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 text-left">
      <div className="text-[10px] font-semibold tracking-[0.22em] text-white/45">{label}</div>
      <div className="hud-font mt-1 text-[1.25rem] font-semibold tabular-nums text-white">
        {value}
        {sub && <span className="ml-1 text-sm font-normal text-white/40">{sub}</span>}
      </div>
    </div>
  );
}

function Result({ r, prevBest, name, onExit, onRetry }: { r: ResultState; prevBest: number; name: string; onExit: () => void; onRetry: () => void }) {
  const grade = gradeOf(r);
  const ok = r.completed;
  const isBest = ok && r.score > prevBest;
  return (
    <Overlay>
      <div className="panel fade-up w-[min(28rem,92vw)] rounded-[2rem] p-7 text-center">
        <div className="eyebrow">{ok ? "Track complete" : "Run ended"}</div>
        <div dir="auto" className="mx-auto mt-2 max-w-full truncate text-xl font-semibold text-white">
          {name}
        </div>

        <div className="mt-5 flex justify-center">
          <div className="hud-font flex h-28 w-28 items-center justify-center rounded-full border border-white/25 bg-white/[0.06] shadow-[0_0_50px_rgba(255,255,255,0.15)]">
            <span className="text-5xl font-bold text-white">{ok ? grade : `${Math.round((r.reached / Math.max(1, r.duration)) * 100)}%`}</span>
          </div>
        </div>

        <div className="mt-6 min-h-6">
          {isBest && <span className="hud-font inline-flex rounded-full bg-[#ffd34a] px-3.5 py-1 text-[11px] font-bold tracking-[0.2em] text-black">NEW BEST</span>}
          {!ok && (
            <span className="text-base font-medium text-white/50">
              Reached {fmt(r.reached)} of {fmt(r.duration)}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label="SCORE" value={r.score.toLocaleString()} />
          <Stat label="ORBS" value={String(r.orbs)} sub={`/ ${r.orbsTotal}`} />
          <Stat label="BEST STREAK" value={String(r.maxStreak)} />
          <Stat label="IMPACTS" value={String(r.hits)} />
        </div>

        <div className="mt-8 flex items-center justify-center gap-6">
          <Diamond size={60} icon="back" label="Back" onClick={onExit} />
          <Diamond size={92} solid icon="refresh" label="Play again" onClick={onRetry} />
        </div>
      </div>
    </Overlay>
  );
}
