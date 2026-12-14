import type { ReactNode } from "react";
import type { Song } from "../library/library";

/* ------------------------------------------------------------------ */
/* Icons (stroke icons, 24px grid)                                      */
/* ------------------------------------------------------------------ */
const P: Record<string, ReactNode> = {
  play: <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="5.5" y="4" width="4.6" height="16" fill="currentColor" stroke="none" />
      <rect x="13.9" y="4" width="4.6" height="16" fill="currentColor" stroke="none" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.2-4.2" />
    </>
  ),
  folder: <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />,
  sliders: (
    <>
      <path d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1" />
      <circle cx="15" cy="6" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="17" cy="18" r="2" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V5.5l11-2V16" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="17.5" cy="16" r="2.5" />
    </>
  ),
  back: <path d="M15 18l-6-6 6-6" />,
  left: <path d="M14.5 6l-6 6 6 6" />,
  right: <path d="M9.5 6l6 6-6 6" />,
  refresh: <path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 4v4.5h-4.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  shield: <path d="M12 3.2l7.2 2.6v5.6c0 4.4-3 7.4-7.2 9.4-4.2-2-7.2-5-7.2-9.4V5.8z" />,
  headphones: (
    <>
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
      <rect x="3.5" y="14" width="4" height="6" rx="1.6" />
      <rect x="16.5" y="14" width="4" height="6" rx="1.6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <path d="M5 7h14M10 7V4.5h4V7m-7 0l.8 12h8.4L17 7M10 11v5m4-5v5" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" fill="currentColor" stroke="none" />
      <rect x="13.5" y="4" width="6.5" height="6.5" fill="currentColor" stroke="none" />
      <rect x="4" y="13.5" width="6.5" height="6.5" fill="currentColor" stroke="none" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" fill="currentColor" stroke="none" />
    </>
  ),
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" strokeWidth={2.6} />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8l1.6 2.3 2.7-.7.9 2.7 2.7.9-.7 2.7L21.5 12l-2.3 1.6.7 2.7-2.7.9-.9 2.7-2.7-.7L12 21.2l-1.6-2.3-2.7.7-.9-2.7-2.7-.9.7-2.7L2.5 12l2.3-1.6-.7-2.7 2.7-.9.9-2.7 2.7.7z" />
    </>
  ),
  rotate: (
    <>
      <rect x="7.5" y="3" width="9" height="15" rx="2" transform="rotate(35 12 10.5)" />
      <path d="M4 14a8 8 0 0 0 6 7M20 10a8 8 0 0 0-6-7" />
      <path d="M10 21l-.5-3.2L13 18M14 3l.5 3.2L11 6" />
    </>
  ),
  shuffle: <path d="M3 7h3.5c5 0 6 10 11 10H21m0 0l-3-3m3 3l-3 3M3 17h3.5c1.6 0 2.8-.7 3.8-1.8M13.5 8.2C14.5 7.4 15.6 7 17 7h4m0 0l-3-3m3 3l-3 3" />,
  sort: <path d="M7 4v16m0 0l-3-3m3 3l3-3M17 20V4m0 0l-3 3m3-3l3 3" />,
  square: <rect x="5" y="5" width="14" height="14" fill="currentColor" stroke="none" />,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  star: <path d="M12 3.5l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.4l-5.1 2.8 1-5.7-4.1-4 5.7-.8z" fill="currentColor" stroke="none" />,
  power: <path d="M12 3v8.5M6.6 6.8a8 8 0 1 0 10.8 0" />,
  volume: (
    <>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
    </>
  ),
  crash: (
    <>
      <path d="M12 3l1.8 5.2L19 7l-3 4.4 4.5 2.6-5.2.6L14 20l-2.4-4.6L7 18l.8-5.2L3.5 10l5-.9z" />
    </>
  ),
  orb: (
    <>
      <circle cx="12" cy="12" r="6" />
      <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1.5 0 2.2-1 2.2-2 0-1.6-1.2-1.6-1.2-3 0-1.2.9-2 2.1-2H17a3.8 3.8 0 0 0 3.8-3.8C20.8 6.4 16.9 3.2 12 3.2z" />
      <circle cx="7.6" cy="11.4" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="10" cy="7.4" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="14.6" cy="7.2" r="1.15" fill="currentColor" stroke="none" />
    </>
  ),
  gfx: (
    <>
      <rect x="3.5" y="5" width="17" height="11.5" rx="2.2" />
      <path d="M8.5 20h7M12 16.5V20" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" />
    </>
  ),
};

export function Icon({ name, className = "h-5 w-5", stroke = 2 }: { name: keyof typeof P | string; className?: string; stroke?: number }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {P[name]}
    </svg>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <span className={`inline-block animate-[spin_0.8s_linear_infinite] rounded-full border-2 border-white/20 border-t-white ${className}`} />;
}

/* ------------------------------------------------------------------ */
/* Diamond button                                                       */
/* ------------------------------------------------------------------ */
export function Diamond({
  size = 72,
  icon,
  iconClass = "h-full w-full",
  solid,
  tint,
  onClick,
  label,
  className = "",
  children,
}: {
  size?: number;
  icon?: string;
  iconClass?: string;
  solid?: boolean;
  tint?: "pink";
  onClick?: () => void;
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button className={`dia ${solid ? "solid" : ""} ${tint ? "tint-pink" : ""} ${className}`} style={{ width: size, height: size }} onClick={onClick} aria-label={label}>
      <span className="dia-box" />
      <span className="dia-in" style={{ width: size * 0.5, height: size * 0.5 }}>
        {children ?? (icon && <Icon name={icon} className={iconClass.includes("w-") ? iconClass : "h-full w-full"} stroke={2.4} />)}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Cover art                                                            */
/* ------------------------------------------------------------------ */
export function Cover({ song, className = "h-12 w-12", icon = "h-5 w-5" }: { song: Pick<Song, "cover" | "hue" | "kind">; className?: string; icon?: string }) {
  const shape = { borderRadius: "22%" };
  if (song.cover) return <img src={song.cover} alt="" draggable={false} style={shape} className={`shrink-0 object-cover shadow-lg shadow-black/40 ${className}`} />;
  return (
    <div className={`flex shrink-0 items-center justify-center text-white ${className}`} style={{ ...shape, background: `linear-gradient(135deg, hsl(${song.hue} 90% 58%), hsl(${(song.hue + 70) % 360} 85% 32%))` }}>
      <Icon name="music" className={icon} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Controls                                                             */
/* ------------------------------------------------------------------ */
export function Segmented<T extends string>({ value, options, onChange, labels }: { value: T; options: T[]; onChange: (v: T) => void; labels?: Record<string, string> }) {
  return (
    <div className="flex gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1">
      {options.map((o) => (
        <button
          key={o}
          onClick={() => onChange(o)}
          className={`flex-1 rounded-full px-3 py-2.5 text-[13px] font-semibold tracking-wider transition ${value === o ? "bg-white text-[#0a0b14] shadow-[0_4px_18px_rgba(255,255,255,0.25)]" : "text-white/65 hover:text-white"}`}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

/** Labelled ON / OFF switch row. */
export function ToggleRow({ icon, title, hint, on, onChange }: { icon: string; title: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-left transition hover:bg-white/[0.07]" onClick={() => onChange(!on)} role="switch" aria-checked={on}>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${on ? "bg-emerald-400/15 text-emerald-300" : "bg-white/[0.06] text-white/45"}`}>
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[1.02rem] font-semibold leading-tight text-white">{title}</span>
        {hint && <span className="mt-0.5 block text-[0.82rem] font-medium text-white/45">{hint}</span>}
      </span>
      <span className={`hud-font w-8 text-right text-xs font-bold tracking-widest ${on ? "text-emerald-300" : "text-white/40"}`}>{on ? "ON" : "OFF"}</span>
      <span className={`switch ${on ? "on" : ""}`} />
    </button>
  );
}

export function Slider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <input type="range" min={0} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} className="slider" style={{ ["--p" as string]: `${value * 100}%` }} />;
}

export const fmt = (s: number) => {
  s = Math.max(0, s);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};
