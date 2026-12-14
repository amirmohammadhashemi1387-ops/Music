import { useState } from "react";
import { CAR_COLORS, CAR_MODELS, type CarSetup } from "../game/vehicle";
import type { Quality } from "../game/engine";
import { Diamond, Icon, Segmented, Slider, ToggleRow } from "./ui";
import MenuScene from "./MenuScene";
import ColorWheel from "./ColorWheel";

interface MenuProps {
  car: CarSetup;
  onCar: (dir: 1 | -1) => void;
  onPickCar: (i: number) => void;
  onColor: (hex: string) => void;
  total: number;
  songCount: number;
  scanning: boolean;
  onPlay: () => void;
  onSongs: () => void;
  onSettings: () => void;
  onExit: () => void;
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen?.();
  } catch {
    /* not available */
  }
}

export function Menu(p: MenuProps) {
  const [paintOpen, setPaintOpen] = useState(false);
  const model = CAR_MODELS[p.car.model];
  const preset = CAR_COLORS.find((c) => c.hex.toLowerCase() === p.car.color.toLowerCase());
  const isPreset = !!preset;
  const status = p.scanning ? "Scanning your music…" : p.songCount > 0 ? `${p.songCount} songs ready` : "No songs yet · demo tracks available";
  return (
    <div className="fade-in absolute inset-0 overflow-hidden bg-[#020308]" style={{ ["--tint" as string]: p.car.color }}>
      <MenuScene model={p.car.model} color={p.car.color} />

      {/* dark vignette: the picture fades to black at the edges */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_70%_at_50%_42%,transparent_38%,rgba(0,0,0,0.55)_72%,rgba(0,0,0,0.92)_100%)]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-black via-black/70 to-transparent" />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-6 pt-[max(1.25rem,env(safe-area-inset-top))]">
        <Diamond size={44} icon="expand" label="Fullscreen" onClick={toggleFullscreen} />
        <div className="flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.04] py-2 pl-3 pr-5">
          <Icon name="star" className="h-4 w-4 text-amber-300" />
          <div className="leading-none">
            <div className="hud-font text-[1.02rem] font-semibold tabular-nums">{p.total.toLocaleString()}</div>
            <div className="mt-1 text-[0.54rem] font-semibold tracking-[0.24em] text-white/40">TOTAL SCORE</div>
          </div>
        </div>
      </div>

      {/* car switch arrows */}
      <div className="pointer-events-none absolute inset-x-0 top-[34%] flex items-center justify-between px-4 sm:px-[12%]">
        <div className="pointer-events-auto">
          <Diamond size={46} icon="left" label="Previous car" onClick={() => p.onCar(-1)} />
        </div>
        <div className="pointer-events-auto">
          <Diamond size={46} icon="right" label="Next car" onClick={() => p.onCar(1)} />
        </div>
      </div>

      {/* bottom sheet */}
      <div className="absolute inset-x-0 bottom-0 mx-auto flex w-full max-w-[440px] flex-col items-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div key={model.id} className="fade-in text-center">
          <div className="eyebrow">{model.blurb}</div>
          <div className="hud-font mt-1.5 text-[1.7rem] font-semibold leading-none tracking-[0.2em]">{model.name}</div>
        </div>

        <div className="mt-4 flex items-center gap-1.5">
          {CAR_MODELS.map((m, i) => (
            <button
              key={m.id}
              aria-label={m.name}
              onClick={() => p.onPickCar(i)}
              className="h-[5px] rounded-full transition-all duration-300"
              style={{ width: i === p.car.model ? 34 : 12, background: i === p.car.model ? p.car.color : "rgba(255,255,255,0.22)", boxShadow: i === p.car.model ? `0 0 12px ${p.car.color}` : "none" }}
            />
          ))}
        </div>

        {/* paint: one small button — the colour choices open in their own panel */}
        <button
          onClick={() => setPaintOpen(true)}
          className="mt-4 flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.06] py-1.5 pl-2 pr-4 text-[0.72rem] font-semibold tracking-[0.18em] text-white/80 transition hover:bg-white/10 active:scale-95"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/40" style={{ background: p.car.color, boxShadow: `0 0 14px ${p.car.color}` }}>
            <Icon name="palette" className="h-3.5 w-3.5 text-white mix-blend-difference" />
          </span>
          CAR COLOR
        </button>

        <div className="mt-3 flex items-center gap-2 text-[0.8rem] font-medium text-white/45">
          <span className={`h-1.5 w-1.5 rounded-full ${p.scanning ? "animate-pulse bg-amber-300" : p.songCount > 0 ? "bg-emerald-400" : "bg-white/30"}`} />
          {status}
        </div>

        <button className="btn-primary mt-4 h-[3.8rem] w-full text-[1.05rem]" onClick={p.onPlay}>
          <Icon name="play" className="h-5 w-5" />
          PLAY
        </button>

        <div className="dock mt-3.5 grid w-full grid-cols-3">
          <button className="dock-btn" onClick={p.onSongs}>
            <Icon name="music" className="h-[1.15rem] w-[1.15rem]" />
            <span>Songs</span>
          </button>
          <button className="dock-btn" onClick={p.onSettings}>
            <Icon name="sliders" className="h-[1.15rem] w-[1.15rem]" />
            <span>Settings</span>
          </button>
          <button className="dock-btn" onClick={p.onExit}>
            <Icon name="power" className="h-[1.15rem] w-[1.15rem] text-rose-300" />
            <span>Exit</span>
          </button>
        </div>
      </div>

      {paintOpen && (
        <div className="fade-in absolute inset-0 z-20 flex items-end justify-center bg-black/45 sm:items-center sm:p-4" onClick={() => setPaintOpen(false)}>
          <div
            className="panel paint-panel fade-up relative max-h-[94%] w-full max-w-md overflow-y-auto rounded-t-[2rem] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 sm:rounded-[2rem] sm:px-6 sm:pb-6"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Car paint studio"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className="relative h-12 w-12 shrink-0 rounded-full border border-white/45 shadow-[inset_0_1px_2px_rgba(255,255,255,0.5)]"
                  style={{ background: p.car.color, boxShadow: `0 0 24px ${p.car.color}66, inset 0 1px 2px rgba(255,255,255,.5)` }}
                >
                  <span className="absolute left-2 top-1.5 h-2.5 w-4 rounded-full bg-white/35 blur-[2px]" />
                </span>
                <div className="min-w-0">
                  <div className="eyebrow">Paint studio</div>
                  <h3 className="hud-font mt-1 truncate text-[1.08rem] font-semibold tracking-[0.12em]">{preset ? preset.name.toUpperCase() : "CUSTOM PAINT"}</h3>
                  <div className="mt-1 font-mono text-[0.66rem] font-medium tracking-[0.16em] text-white/40">{p.car.color.toUpperCase()}</div>
                </div>
              </div>
              <Diamond size={40} icon="close" label="Close paint studio" onClick={() => setPaintOpen(false)} />
            </div>

            <div className="mt-2">
              <ColorWheel value={p.car.color} onChange={p.onColor} />
            </div>

            <div className="mt-5">
              <div className="mb-2.5 flex items-center justify-between px-1">
                <span className="text-[0.62rem] font-semibold tracking-[0.18em] text-white/45">QUICK PAINTS</span>
                <span className="text-[0.58rem] font-medium tracking-[0.12em] text-white/25">SWIPE FOR MORE</span>
              </div>
              <div className="paint-swatches flex gap-2.5 overflow-x-auto px-1 pb-2 pt-1" role="radiogroup" aria-label="Preset car colors">
                {CAR_COLORS.map((c) => {
                  const on = c.hex.toLowerCase() === p.car.color.toLowerCase();
                  return (
                    <button
                      key={c.id}
                      role="radio"
                      aria-checked={on}
                      aria-label={c.name}
                      title={c.name}
                      onClick={() => p.onColor(c.hex)}
                      className={`relative h-9 w-9 shrink-0 rounded-full border transition duration-150 active:scale-90 ${on ? "scale-110 border-white" : "border-white/20 hover:border-white/60"}`}
                      style={{ background: c.hex, boxShadow: on ? `0 0 0 3px rgba(255,255,255,0.13), 0 0 18px ${c.hex}88` : "inset 0 1px 1px rgba(255,255,255,.3)" }}
                    >
                      {on && <Icon name="check" className={`absolute inset-0 m-auto h-4 w-4 ${isPreset && ["pearl", "solar", "acid"].includes(c.id) ? "text-black/70" : "text-white"}`} stroke={3} />}
                    </button>
                  );
                })}
              </div>
            </div>

            <button className="btn-primary mt-4 h-12 w-full text-[0.86rem]" onClick={() => setPaintOpen(false)}>
              <Icon name="check" className="h-4 w-4" />
              APPLY PAINT
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* First-launch gate: asks for access to the user's music               */
/* ------------------------------------------------------------------ */
export function PermissionGate({ mode, folderName, canPickFolder, onAllow, onSkip, onOther }: { mode: "first" | "returning"; folderName: string; canPickFolder: boolean; onAllow: () => void; onSkip: () => void; onOther: () => void }) {
  return (
    <div className="fade-in absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/80 px-6 text-center">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_30%,rgba(120,80,255,0.3),transparent_60%)]" />
      <div className="panel fade-up relative w-full max-w-sm rounded-[2rem] px-7 pb-7 pt-9">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 to-indigo-500 shadow-[0_12px_40px_rgba(168,85,247,0.5)]">
          <Icon name="music" className="h-9 w-9" stroke={2} />
        </div>
        <h2 className="hud-font mt-6 text-[1.35rem] font-semibold tracking-[0.12em]">{mode === "returning" ? "WELCOME BACK" : "ALLOW MUSIC ACCESS"}</h2>
        <p className="mt-3 text-[1.02rem] font-medium leading-snug text-white/65">
          {mode === "returning" ? (
            <>
              Tap to reconnect <span className="text-white">{folderName}</span> and load all your songs.
            </>
          ) : canPickFolder ? (
            "The game builds a race track from your own songs. Allow access and pick your Music folder — every song inside it is added automatically."
          ) : (
            "The game builds a race track from your own songs. Tap Allow, open the “Audio” section in the picker and select all your songs — they’ll all be added and remembered."
          )}
        </p>
        <button className="btn-primary mt-7 h-14 w-full text-[0.95rem]" onClick={onAllow}>
          ALLOW ACCESS
        </button>
        {canPickFolder && mode === "returning" && (
          <button className="btn-ghost mt-3 h-12 w-full text-[0.82rem]" onClick={onOther}>
            USE A DIFFERENT FOLDER
          </button>
        )}
        <button className="btn-ghost mt-3 h-12 w-full text-[0.82rem]" onClick={onSkip}>
          PLAY DEMO TRACKS FIRST
        </button>
        <p className="mt-5 flex items-center justify-center gap-2 text-[0.8rem] font-medium text-white/35">
          <Icon name="lock" className="h-4 w-4" /> Read-only · your files never leave this device
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Settings                                                             */
/* ------------------------------------------------------------------ */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="eyebrow mb-3 px-1">{title}</div>
      {children}
    </section>
  );
}

export function SettingsPanel(p: {
  quality: Quality;
  setQuality: (q: Quality) => void;
  volume: number;
  setVolume: (v: number) => void;
  sfxCrash: boolean;
  setSfxCrash: (v: boolean) => void;
  sfxOrb: boolean;
  setSfxOrb: (v: boolean) => void;
  songCount: number;
  folderName: string;
  canPickFolder: boolean;
  hasFolder: boolean;
  onClose: () => void;
  onConnect: () => void;
  onAddFiles: () => void;
  onRescan: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div className="fade-in absolute inset-0 z-40 flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-4" onClick={p.onClose}>
      <div className="panel fade-up relative max-h-[92%] w-full max-w-md overflow-y-auto rounded-t-[2rem] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:rounded-[2rem]" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
        <div className="flex items-center justify-between">
          <h3 className="hud-font text-[1.35rem] font-semibold tracking-[0.12em]">SETTINGS</h3>
          <Diamond size={42} icon="close" label="Close" onClick={p.onClose} />
        </div>

        <div className="mt-6 space-y-7">
          <Section title="Graphics">
            <Segmented value={p.quality} options={["high", "medium", "low"] as Quality[]} labels={{ high: "High", medium: "Medium", low: "Low" }} onChange={p.setQuality} />
          </Section>

          <Section title="Volume">
            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-1.5">
              <Icon name="volume" className="h-5 w-5 shrink-0 text-white/60" />
              <Slider value={p.volume} onChange={p.setVolume} />
              <span className="hud-font w-11 text-right text-sm font-semibold tabular-nums">{Math.round(p.volume * 100)}%</span>
            </div>
          </Section>

          <Section title="Sound effects">
            <div className="space-y-2.5">
              <ToggleRow icon="crash" title="Crash sound" hint="When you hit an obstacle" on={p.sfxCrash} onChange={p.setSfxCrash} />
              <ToggleRow icon="orb" title="Orb sound" hint="When you collect a point" on={p.sfxOrb} onChange={p.setSfxOrb} />
            </div>
          </Section>

          <Section title="Music library">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-400/15 text-cyan-300">
                  <Icon name="folder" className="h-6 w-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[1.05rem] font-semibold">{p.folderName || (p.songCount ? "Your songs" : "Not connected")}</div>
                  <div className="text-sm font-medium text-white/45">{p.songCount ? `${p.songCount} songs` : "No songs yet"}</div>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button className="btn-ghost flex h-11 items-center justify-center gap-2 text-[11px]" onClick={p.onAddFiles}>
                  <Icon name="plus" className="h-4 w-4" /> ADD SONGS
                </button>
                {p.canPickFolder && (
                  <button className="btn-ghost flex h-11 items-center justify-center gap-2 text-[11px]" onClick={p.onConnect}>
                    <Icon name="folder" className="h-4 w-4" /> {p.folderName ? "CHANGE" : "FOLDER"}
                  </button>
                )}
                {p.hasFolder && (
                  <button className="btn-ghost flex h-11 items-center justify-center gap-2 text-[11px]" onClick={p.onRescan}>
                    <Icon name="refresh" className="h-4 w-4" /> RESCAN
                  </button>
                )}
                {(p.hasFolder || p.songCount > 0) && (
                  <button className="btn-ghost flex h-11 items-center justify-center gap-2 !border-rose-400/40 text-[11px] !text-rose-300" onClick={p.onDisconnect}>
                    <Icon name="trash" className="h-4 w-4" /> CLEAR
                  </button>
                )}
              </div>
            </div>
          </Section>
        </div>

        <p className="mt-7 text-center text-[0.82rem] font-medium text-white/30">← → to switch lane · or swipe · collect orbs · dodge obstacles</p>
      </div>
    </div>
  );
}
