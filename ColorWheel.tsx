import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";

interface Hsv {
  h: number;
  s: number;
  v: number;
}

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const normalizeHex = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : "#ff2e97");

export function hexToHsv(input: string): Hsv {
  const hex = normalizeHex(input);
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  return { h: (h + 360) % 360, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const sector = Math.floor(((h % 360) + 360) % 360 / 60);
  const rgb = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][sector];
  return `#${rgb.map((n) => Math.round((n + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A genuine two-axis colour wheel: drag around the circumference for hue and
 * towards / away from the centre for saturation. Value has its own slider so
 * dark paints are just as easy to dial in as neon ones.
 */
export default function ColorWheel({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const wheelRef = useRef<HTMLDivElement>(null);
  const pointerId = useRef<number | null>(null);
  const emitted = useRef("");

  useEffect(() => {
    const next = normalizeHex(value);
    // Do not reconstruct HSV from our own live preview: pure black / white would
    // otherwise forget the hue and saturation currently under the user's finger.
    if (next !== emitted.current) setHsv(hexToHsv(next));
    emitted.current = "";
  }, [value]);

  const update = (next: Hsv) => {
    const clean = { h: (next.h + 360) % 360, s: clamp(next.s), v: clamp(next.v) };
    setHsv(clean);
    const hex = hsvToHex(clean);
    emitted.current = hex;
    onChange(hex);
  };

  const pick = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    const radius = Math.max(1, Math.min(r.width, r.height) / 2);
    const h = (Math.atan2(dx, -dy) * 180) / Math.PI;
    const s = Math.hypot(dx, dy) / radius;
    update({ ...hsv, h, s });
  };

  const keyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 15 : 4;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      update({ ...hsv, h: hsv.h + (e.key === "ArrowLeft" ? -step : step) });
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      update({ ...hsv, s: hsv.s + (e.key === "ArrowUp" ? 0.05 : -0.05) });
    } else if (e.key === "Home") {
      e.preventDefault();
      update({ ...hsv, s: 0 });
    } else if (e.key === "End") {
      e.preventDefault();
      update({ ...hsv, s: 1 });
    }
  };

  const angle = (hsv.h * Math.PI) / 180;
  const markerLeft = 50 + Math.sin(angle) * hsv.s * 50;
  const markerTop = 50 - Math.cos(angle) * hsv.s * 50;
  const color = hsvToHex(hsv);
  const brightColor = hsvToHex({ ...hsv, v: 1 });

  return (
    <div className="flex flex-col items-center">
      <div className="relative p-3">
        <div
          className="pointer-events-none absolute inset-0 rounded-full opacity-45"
          style={{
            background: "repeating-conic-gradient(from 0deg, rgba(255,255,255,.5) 0deg 1deg, transparent 1deg 15deg)",
            WebkitMask: "radial-gradient(circle, transparent 0 91%, #000 92% 96%, transparent 97%)",
            mask: "radial-gradient(circle, transparent 0 91%, #000 92% 96%, transparent 97%)",
          }}
        />
        <div
          ref={wheelRef}
          role="slider"
          tabIndex={0}
          aria-label="Paint hue and saturation"
          aria-valuetext={`${color}, hue ${Math.round(hsv.h)} degrees, saturation ${Math.round(hsv.s * 100)} percent`}
          aria-valuenow={Math.round(hsv.h)}
          aria-valuemin={0}
          aria-valuemax={360}
          className="relative aspect-square w-[clamp(190px,58vw,246px)] cursor-crosshair touch-none select-none rounded-full outline-none transition-shadow focus-visible:ring-4 focus-visible:ring-white/30"
          onKeyDown={keyDown}
          onPointerDown={(e) => {
            if (e.button !== 0 && e.pointerType === "mouse") return;
            pointerId.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            pick(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (pointerId.current === e.pointerId) pick(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (pointerId.current !== e.pointerId) return;
            pointerId.current = null;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
          }}
          onPointerCancel={() => (pointerId.current = null)}
        >
          <div
            className="absolute inset-0 overflow-hidden rounded-full border border-white/25 shadow-[0_18px_55px_rgba(0,0,0,0.5),inset_0_0_0_1px_rgba(255,255,255,0.08)]"
            style={{
              background:
                "radial-gradient(circle, rgba(255,255,255,1) 0%, rgba(255,255,255,0) 100%), conic-gradient(from 0deg, #ff0000 0deg, #ffff00 60deg, #00ff00 120deg, #00ffff 180deg, #0000ff 240deg, #ff00ff 300deg, #ff0000 360deg)",
            }}
          >
            <div className="pointer-events-none absolute inset-0 rounded-full bg-black transition-opacity duration-75" style={{ opacity: 1 - hsv.v }} />
            <div className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_28px_rgba(0,0,0,0.24)]" />
          </div>
          <span
            className="pointer-events-none absolute h-7 w-7 rounded-full border-[3px] border-white shadow-[0_2px_8px_rgba(0,0,0,0.85),0_0_0_1px_rgba(0,0,0,0.55)]"
            style={{ left: `${markerLeft}%`, top: `${markerTop}%`, transform: "translate(-50%, -50%)", background: color }}
          />
        </div>
      </div>

      <p className="mt-1 text-center text-[0.61rem] font-semibold tracking-[0.16em] text-white/40">DRAG TO PICK · CENTER = SOFT · EDGE = VIVID</p>

      <div className="mt-5 flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.035] px-4 py-3">
        <Icon name="sun" className="h-5 w-5 shrink-0 text-white/55" />
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between text-[0.61rem] font-semibold tracking-[0.16em] text-white/45">
            <span>BRIGHTNESS</span>
            <span className="tabular-nums text-white/75">{Math.round(hsv.v * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={hsv.v}
            aria-label="Paint brightness"
            onChange={(e) => update({ ...hsv, v: Number(e.target.value) })}
            className="slider brightness-slider"
            style={{
              ["--p" as string]: `${hsv.v * 100}%`,
              ["--track" as string]: `linear-gradient(90deg, #050508 0%, ${brightColor} 100%)`,
            }}
          />
        </div>
      </div>
    </div>
  );
}
