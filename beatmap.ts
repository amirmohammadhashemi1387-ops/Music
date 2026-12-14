import type { TrackAnalysis } from "../audio/analyzer";

export const LANES = 4;
export const LANE_W = 3;
export const ROAD_HALF = 6.5;

export interface OrbItem {
  kind: "orb";
  t: number;
  x: number;
  big: boolean;
  done: boolean;
}
export interface ObsItem {
  kind: "obs";
  t: number;
  x: number;
  w: number;
  type: 0 | 1 | 2;
  done: boolean;
}
export interface StructItem {
  kind: "gate" | "pillar" | "strip" | "shape";
  t: number;
  variant: number;
  side: number;
  strength: number;
  down: boolean;
  beatIdx: number;
  y: number;
  x: number;
}
export type Item = OrbItem | ObsItem | StructItem;

export interface Level {
  items: Item[];
  orbCount: number;
  obsCount: number;
  distAt(t: number): number;
  speedAt(t: number): number;
  laneAt(t: number): number;
}

function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * Builds the playable level from the analysis. Everything is placed on *music time*:
 * obstacles on snares, orbs on the beat grid / strong onsets, gates on bar lines.
 * The world distance is an integral of a music driven speed curve, so an item with
 * time T always reaches the player exactly at audio time T.
 */
export function buildLevel(a: TrackAnalysis): Level {
  const rng = mulberry32(Math.floor(a.bpm * 100) ^ (a.kicks.length * 7919) ^ Math.floor(a.duration * 10));
  const fd = a.frameDur;
  const frameOf = (t: number) => clamp(Math.round((t - a.frameT0) / fd), 0, a.frames - 1);
  const I = (t: number) => a.intensity[frameOf(t)];

  // ---- speed / distance (music driven) ----
  const speed = new Float32Array(a.frames);
  for (let i = 0; i < a.frames; i++) {
    const t = a.frameT0 + i * fd;
    let bump = 0;
    for (const d of a.drops) if (t > d) bump += Math.exp(-(t - d) / 5);
    // A pronounced but smooth acceleration curve: quiet passages cruise, build-ups
    // pull the speed up before the drop and high-energy sections genuinely run faster.
    const energy = a.intensity[i];
    speed[i] = (44 + 62 * energy + 12 * energy * energy) * (1 + 0.55 * Math.min(1, bump) + 0.18 * a.build[i]);
  }
  // smooth the speed so distance has no kinks
  {
    const w = Math.round(0.4 / fd);
    const out = new Float32Array(a.frames);
    let acc = 0;
    const ps = new Float64Array(a.frames + 1);
    for (let i = 0; i < a.frames; i++) ps[i + 1] = ps[i] + speed[i];
    for (let i = 0; i < a.frames; i++) {
      const lo = Math.max(0, i - w);
      const hi = Math.min(a.frames - 1, i + w);
      acc = (ps[hi + 1] - ps[lo]) / (hi - lo + 1);
      out[i] = acc;
    }
    speed.set(out);
  }
  const dist = new Float32Array(a.frames);
  for (let i = 1; i < a.frames; i++) dist[i] = dist[i - 1] + speed[i - 1] * fd;
  const distAt = (t: number) => {
    const x = (t - a.frameT0) / fd;
    if (x <= 0) return dist[0] + speed[0] * (t - a.frameT0);
    if (x >= a.frames - 1) return dist[a.frames - 1] + speed[a.frames - 1] * (t - (a.frameT0 + (a.frames - 1) * fd));
    const i = Math.floor(x);
    const f = x - i;
    return dist[i] * (1 - f) + dist[i + 1] * f;
  };
  const speedAt = (t: number) => speed[frameOf(t)];

  // ---- lane path (what the orbs follow) ----
  const beats = a.beats;
  const period = a.beatPeriod;
  const path: number[] = [];
  let cur = 0;
  let randTarget = 0;
  for (let i = 0; i < beats.length; i++) {
    if (i % 8 === 0) randTarget = (Math.floor(rng() * LANES) - (LANES - 1) / 2) * 2;
    const mel = a.melody[frameOf(beats[i])];
    const raw = mel * 4 - 2;
    const target = Math.round(0.55 * raw + 0.45 * randTarget);
    const step = clamp(target - cur, -1, 1);
    cur = clamp(cur + step, -(LANES - 1), LANES - 1);
    path.push(cur);
  }
  const laneAt = (t: number) => {
    if (!path.length) return 0;
    const f = (t - beats[0]) / period;
    if (f <= 0) return path[0];
    const i = Math.floor(f);
    if (i >= path.length - 1) return path[path.length - 1];
    return path[i] + (path[i + 1] - path[i]) * smooth(clamp((f - i) * 1.4 - 0.2, 0, 1));
  };

  // laneAt() is intentionally smooth for reading the musical path. Collectibles, however,
  // must never use that interpolated value: an even lane coordinate (-2, 0, 2) sits on a
  // divider. Snap to the nearest *odd* lane coordinate, then convert to the exact lane centre.
  const snapLane = (value: number) => {
    const laneIndex = clamp(Math.round((value + (LANES - 1)) / 2), 0, LANES - 1);
    return laneIndex * 2 - (LANES - 1);
  };
  const laneCenter = (value: number) => (snapLane(value) / 2) * LANE_W;
  const snappedLaneAt = (t: number) => snapLane(laneAt(t));

  const items: Item[] = [];
  const START = 2.0;

  // ---- orbs ----
  // Fewer, calmer pick-ups: one orb every second beat (big one on the bar line),
  // no half-beat fillers and no extra orbs on stray drums.
  const orbTimes: { t: number; big: boolean }[] = [];
  beats.forEach((t, i) => {
    if (t < START || t > a.duration - 1) return;
    const down = i % 4 === a.downbeatPhase;
    const even = i % 2 === a.downbeatPhase % 2;
    if (!down && !even) return;
    // sparse, quiet parts of the song get fewer orbs still
    if (!down && I(t) < 0.32) return;
    orbTimes.push({ t, big: down && I(t) > 0.3 });
  });
  orbTimes.sort((x, y) => x.t - y.t);
  const MIN_ORB_GAP = 0.62;
  let lastOrb = -9;
  let orbCount = 0;
  for (const o of orbTimes) {
    if (o.t - lastOrb < MIN_ORB_GAP) continue;
    lastOrb = o.t;
    items.push({ kind: "orb", t: o.t, x: laneCenter(laneAt(o.t)), big: o.big, done: false });
    orbCount++;
  }

  // ---- obstacles ----
  const obsCand = a.snares
    .filter((o) => o.s >= 0.5)
    .map((o) => ({ t: o.t, s: o.s, p: 0.14 + 0.38 * I(o.t) }));
  for (const k of a.kicks) {
    const r = (k.t - beats[0]) / period;
    const bi = Math.round(r);
    if (Math.abs(r - bi) * period < 0.04 && bi % 2 === 1 && I(k.t) > 0.75) obsCand.push({ t: k.t, s: k.s, p: 0.16 * (I(k.t) - 0.6) * 2.5 });
  }
  obsCand.sort((x, y) => x.t - y.t);
  const minGap = Math.max(1.5, period * 3);
  let lastObs = -9;
  let obsCount = 0;
  for (const c of obsCand) {
    if (c.t < 10 || c.t > a.duration - 2) continue;
    const inten = I(c.t);
    if (inten < 0.25) continue;
    if (c.t - lastObs < minGap) continue;
    if (rng() > c.p) continue;
    // lanes that are safe: far from the orb path around this time
    const free: number[] = [];
    for (let l = -(LANES - 1); l <= LANES - 1; l += 2) {
      let ok = true;
      for (let q = -3; q <= 3; q++) {
        if (Math.abs(l - snappedLaneAt(c.t + (q * period) / 8)) < 1.9) {
          ok = false;
          break;
        }
      }
      if (ok) free.push(l);
    }
    if (!free.length) continue;
    let n = 1 + (rng() < inten * 0.4 ? 1 : 0);
    n = Math.min(n, free.length);
    for (let q = 0; q < n; q++) {
      const idx = Math.floor(rng() * free.length);
      const lane = free.splice(idx, 1)[0];
      const type = (c.s > 0.85 ? 0 : rng() < 0.5 ? 1 : 2) as 0 | 1 | 2;
      items.push({ kind: "obs", t: c.t, x: (lane / 2) * LANE_W, w: 1, type, done: false });
      obsCount++;
    }
    lastObs = c.t;
  }

  // ---- structures (beat locked scenery) ----
  beats.forEach((t, i) => {
    if (t < 0 || t > a.duration) return;
    const down = i % 4 === a.downbeatPhase;
    const inten = I(t);
    const base = { t, beatIdx: i, down, strength: inten, side: 0, y: 0, x: 0 };
    items.push({ kind: "strip", variant: 0, ...base });
    if (down || (inten > 0.55 && i % 2 === 0)) items.push({ kind: "gate", variant: down ? 1 : 0, ...base });
    if (inten > 0.35 || (inten > 0.12 && i % 2 === 0)) items.push({ kind: "pillar", variant: i % 3, ...base });
    if (inten > 0.45 && i % 2 === 0) {
      const side = rng() < 0.5 ? -1 : 1;
      items.push({
        kind: "shape",
        variant: Math.floor(rng() * 3),
        ...base,
        side,
        x: side * (17 + rng() * 26),
        y: 7 + rng() * 16,
      });
    }
  });

  items.sort((x, y) => x.t - y.t);
  return { items, orbCount, obsCount, distAt, speedAt, laneAt };
}
