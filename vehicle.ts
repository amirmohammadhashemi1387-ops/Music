import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * CYBERPUNK GARAGE — seven fully procedural, model-free cars.
 *
 * Every body is a crisp, faceted "loft": a stack of low-poly cross-sections joined into one hard-edged shell
 * (flat shaded, so the panels catch light like cut metal). On top of that sit
 *   • a dark tinted glass canopy with a painted roof plate,
 *   • extruded angular wheel arches,
 *   • neon edge-lines traced along every hard crease,
 *   • light bars, rocker strips, thrusters, wings, vents …
 *
 * All the small parts are merged by material, so a whole car costs only ~15 draw calls — high detail that is
 * still light on the GPU. Nose points to -Z, wheels rest on y = 0. There is no glow pool under the car.
 */

/* ------------------------------------------------------------------ */
/* Public catalogue                                                    */
/* ------------------------------------------------------------------ */
export interface CarModel {
  id: string;
  name: string;
  blurb: string;
}
export const CAR_MODELS: CarModel[] = [
  { id: "ghost", name: "NEON GHOST", blurb: "Stealth razor wedge" },
  { id: "volt", name: "VOLT-X", blurb: "Twin-thruster supercar" },
  { id: "viper", name: "CHROME VIPER", blurb: "Long-hood street GT" },
  { id: "katana", name: "KATANA", blurb: "Blade-fin hypercar" },
  { id: "drift", name: "DRIFT-9", blurb: "Compact street rocket" },
  { id: "rogue", name: "ROGUE", blurb: "Armored road brute" },
  { id: "phantom", name: "PHANTOM", blurb: "Open-top roadster" },
];

export interface CarColor {
  id: string;
  name: string;
  hex: string;
}
export const CAR_COLORS: CarColor[] = [
  { id: "pink", name: "Neon pink", hex: "#ff2e97" },
  { id: "cyan", name: "Cyber cyan", hex: "#14e1ff" },
  { id: "acid", name: "Acid lime", hex: "#b6ff1a" },
  { id: "violet", name: "Ultraviolet", hex: "#8d3cff" },
  { id: "solar", name: "Solar", hex: "#ffc414" },
  { id: "crimson", name: "Crimson", hex: "#ff1f3d" },
  { id: "sunset", name: "Sunset", hex: "#ff6a1a" },
  { id: "azure", name: "Azure", hex: "#1d62ff" },
  { id: "mint", name: "Mint", hex: "#10c98a" },
  { id: "pearl", name: "Pearl", hex: "#e8ecf5" },
  { id: "onyx", name: "Onyx", hex: "#14161d" },
];

export interface CarSetup {
  model: number;
  /** colour of the currently selected model (kept for the renderer) */
  color: string;
  /** one independently saved paint colour per model id */
  colors: Record<string, string>;
}

const DEFAULT_PAINTS = ["#14161d", "#ff2e97", "#1d62ff", "#b6ff1a", "#8d3cff", "#ff6a1a", "#14e1ff"];
const freshPaints = () => Object.fromEntries(CAR_MODELS.map((m, i) => [m.id, DEFAULT_PAINTS[i] ?? CAR_COLORS[0].hex]));
export const colorForModel = (setup: CarSetup, model: number) => setup.colors[CAR_MODELS[model].id] ?? DEFAULT_PAINTS[model] ?? CAR_COLORS[0].hex;

/** Accent / neon colour that suits a body colour. */
export function neonFor(hex: string): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.s < 0.18) return new THREE.Color().setHSL(0.88, 1, hsl.l < 0.5 ? 0.62 : 0.7); // greys / white / black → pink accent
  if (hsl.l < 0.3) return new THREE.Color().setHSL((hsl.h + 0.5) % 1, 1, 0.65); // very dark colours → complementary accent
  return new THREE.Color().setHSL((hsl.h + 0.03) % 1, 0.9, 0.78);
}

export interface Vehicle {
  group: THREE.Group;
  body: THREE.MeshPhysicalMaterial;
  /** wheel spinner nodes (same order for every build) */
  spinners: THREE.Object3D[];
  setColor(hex: string): void;
  /** roll the wheels — `speed` is the world speed in units / s */
  update(dt: number, speed: number): void;
  dispose(): void;
}

/* ------------------------------------------------------------------ */
/* Spec                                                                */
/* ------------------------------------------------------------------ */
/** z · half-width · y-bottom · y-top */
type St = [number, number, number, number];
/** z · half-width · y-top of the glasshouse */
type CabSt = [number, number, number];
interface Prof {
  /** height of the widest line, as a fraction of the section height */
  mid: number;
  /** bottom width ratio (tuck-under) */
  bot: number;
  /** top width ratio (roof / hood taper) */
  top: number;
  /** centre crease height */
  ridge: number;
}
type WingKind = "none" | "blade" | "fins" | "duck";
type HeadKind = "bar" | "split" | "visor" | "quad";
type TailKind = "bar" | "quad" | "vee" | "split";
type RimKind = "spoke" | "disc" | "turbine";

interface Spec {
  hull: St[];
  prof: Prof;
  cabin: CabSt[];
  open?: boolean;
  wz: [number, number];
  wr: number;
  wx: number;
  tw: number;
  rim: RimKind;
  spokes: number;
  wing: WingKind;
  wingY?: number;
  wingZ?: number;
  wingW?: number;
  head: HeadKind;
  tail: TailKind;
  thr: 0 | 1 | 2 | 4;
  vents?: boolean;
  canards?: boolean;
  stripe?: boolean;
}

const SPECS: Spec[] = [
  /* 0 · NEON GHOST — flat-panel stealth wedge */
  {
    hull: [
      [-2.42, 0.5, 0.36, 0.5],
      [-2.25, 0.82, 0.28, 0.6],
      [-1.55, 0.86, 0.25, 0.74],
      [-0.7, 0.98, 0.24, 0.9],
      [0.7, 1.0, 0.24, 0.94],
      [1.5, 0.92, 0.25, 0.92],
      [2.2, 0.88, 0.28, 0.88],
      [2.42, 0.78, 0.34, 0.82],
    ],
    prof: { mid: 0.5, bot: 0.78, top: 0.82, ridge: 0.05 },
    cabin: [
      [-1.15, 0.74, 0.97],
      [-0.35, 0.82, 1.4],
      [0.95, 0.8, 1.38],
      [1.8, 0.7, 1.0],
    ],
    wz: [-1.5, 1.5],
    wr: 0.4,
    wx: 0.96,
    tw: 0.42,
    rim: "disc",
    spokes: 8,
    wing: "none",
    head: "bar",
    tail: "bar",
    thr: 0,
    stripe: true,
  },
  /* 1 · VOLT-X — low supercar, big blade wing, twin thrusters */
  {
    hull: [
      [-2.45, 0.45, 0.3, 0.4],
      [-2.3, 0.8, 0.22, 0.46],
      [-1.6, 0.9, 0.2, 0.58],
      [-0.8, 1.0, 0.2, 0.72],
      [0.2, 1.04, 0.2, 0.78],
      [1.2, 1.04, 0.2, 0.82],
      [1.45, 0.94, 0.22, 0.8],
      [2.2, 0.85, 0.24, 0.76],
      [2.42, 0.7, 0.3, 0.72],
    ],
    prof: { mid: 0.45, bot: 0.7, top: 0.7, ridge: 0 },
    cabin: [
      [-0.95, 0.55, 0.78],
      [-0.2, 0.7, 1.1],
      [0.6, 0.68, 1.1],
      [1.35, 0.6, 0.86],
    ],
    wz: [-1.5, 1.45],
    wr: 0.38,
    wx: 0.96,
    tw: 0.46,
    rim: "spoke",
    spokes: 5,
    wing: "blade",
    wingY: 1.2,
    wingZ: 2.15,
    wingW: 1.9,
    head: "split",
    tail: "vee",
    thr: 2,
    vents: true,
    stripe: true,
  },
  /* 2 · CHROME VIPER — long-hood GT */
  {
    hull: [
      [-2.45, 0.55, 0.3, 0.52],
      [-2.2, 0.85, 0.24, 0.66],
      [-1.5, 0.9, 0.22, 0.82],
      [-0.5, 0.98, 0.22, 0.88],
      [0.6, 0.98, 0.22, 0.86],
      [1.5, 0.92, 0.24, 0.84],
      [2.2, 0.86, 0.28, 0.8],
      [2.42, 0.76, 0.32, 0.76],
    ],
    prof: { mid: 0.5, bot: 0.82, top: 0.8, ridge: 0 },
    cabin: [
      [-0.15, 0.66, 0.9],
      [0.5, 0.78, 1.28],
      [1.3, 0.74, 1.26],
      [1.95, 0.62, 0.92],
    ],
    wz: [-1.5, 1.5],
    wr: 0.4,
    wx: 0.96,
    tw: 0.44,
    rim: "turbine",
    spokes: 10,
    wing: "duck",
    head: "visor",
    tail: "split",
    thr: 4,
    vents: true,
  },
  /* 3 · KATANA — razor hypercar with blade fins */
  {
    hull: [
      [-2.5, 0.35, 0.3, 0.42],
      [-2.3, 0.7, 0.22, 0.48],
      [-1.5, 0.8, 0.2, 0.6],
      [-0.6, 0.92, 0.2, 0.74],
      [0.5, 0.95, 0.2, 0.8],
      [1.45, 0.88, 0.22, 0.78],
      [2.2, 0.78, 0.26, 0.72],
      [2.45, 0.6, 0.3, 0.68],
    ],
    prof: { mid: 0.4, bot: 0.62, top: 0.6, ridge: 0.06 },
    cabin: [
      [-0.7, 0.45, 0.8],
      [0.0, 0.58, 1.1],
      [0.9, 0.55, 1.08],
      [1.65, 0.4, 0.78],
    ],
    wz: [-1.5, 1.45],
    wr: 0.38,
    wx: 0.94,
    tw: 0.42,
    rim: "spoke",
    spokes: 6,
    wing: "fins",
    head: "split",
    tail: "vee",
    thr: 2,
    canards: true,
    stripe: true,
  },
  /* 4 · DRIFT-9 — compact hatch */
  {
    hull: [
      [-2.1, 0.6, 0.34, 0.56],
      [-1.95, 0.86, 0.26, 0.66],
      [-1.3, 0.9, 0.24, 0.8],
      [-0.4, 0.98, 0.24, 0.92],
      [0.8, 1.0, 0.24, 0.96],
      [1.3, 0.94, 0.25, 0.96],
      [1.95, 0.88, 0.3, 0.92],
      [2.1, 0.78, 0.36, 0.88],
    ],
    prof: { mid: 0.5, bot: 0.8, top: 0.85, ridge: 0 },
    cabin: [
      [-0.85, 0.72, 0.98],
      [-0.25, 0.8, 1.4],
      [1.25, 0.78, 1.4],
      [2.0, 0.7, 1.1],
    ],
    wz: [-1.3, 1.3],
    wr: 0.38,
    wx: 0.96,
    tw: 0.42,
    rim: "turbine",
    spokes: 8,
    wing: "blade",
    wingY: 1.5,
    wingZ: 2.02,
    wingW: 1.5,
    head: "quad",
    tail: "quad",
    thr: 2,
    vents: true,
  },
  /* 5 · ROGUE — armored brute */
  {
    hull: [
      [-2.4, 0.7, 0.42, 0.7],
      [-2.2, 0.94, 0.34, 0.82],
      [-1.5, 0.94, 0.32, 0.98],
      [-0.4, 1.06, 0.3, 1.02],
      [1.0, 1.08, 0.3, 1.0],
      [1.6, 1.0, 0.32, 1.0],
      [2.3, 0.96, 0.36, 0.96],
      [2.42, 0.9, 0.4, 0.94],
    ],
    prof: { mid: 0.5, bot: 0.85, top: 0.9, ridge: 0 },
    cabin: [
      [-0.95, 0.84, 1.08],
      [-0.3, 0.9, 1.58],
      [0.55, 0.88, 1.58],
      [1.0, 0.8, 1.12],
    ],
    wz: [-1.5, 1.55],
    wr: 0.46,
    wx: 1.02,
    tw: 0.5,
    rim: "disc",
    spokes: 8,
    wing: "none",
    head: "visor",
    tail: "bar",
    thr: 0,
    vents: true,
  },
  /* 6 · PHANTOM — open-top roadster */
  {
    hull: [
      [-2.4, 0.5, 0.32, 0.46],
      [-2.2, 0.84, 0.24, 0.58],
      [-1.5, 0.9, 0.22, 0.72],
      [-0.6, 0.96, 0.22, 0.82],
      [0.6, 0.98, 0.22, 0.82],
      [1.4, 0.92, 0.24, 0.84],
      [2.15, 0.84, 0.28, 0.78],
      [2.4, 0.66, 0.34, 0.72],
    ],
    prof: { mid: 0.45, bot: 0.75, top: 0.78, ridge: 0 },
    cabin: [
      [-0.62, 0.7, 0.84],
      [-0.3, 0.74, 1.04],
      [-0.2, 0.74, 1.04],
      [-0.12, 0.7, 0.84],
    ],
    open: true,
    wz: [-1.5, 1.45],
    wr: 0.39,
    wx: 0.96,
    tw: 0.44,
    rim: "spoke",
    spokes: 7,
    wing: "blade",
    wingY: 1.02,
    wingZ: 2.2,
    wingW: 1.5,
    head: "split",
    tail: "bar",
    thr: 2,
    stripe: true,
  },
];

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3(1, 1, 1);
const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s);

/** flat, uv-less, non-indexed — so everything merges with everything */
function prep(g: THREE.BufferGeometry, wantColor: boolean) {
  let o = g;
  if (g.index) {
    o = g.toNonIndexed();
    g.dispose();
  }
  o.deleteAttribute("uv");
  o.deleteAttribute("uv1");
  o.clearGroups();
  if (!o.attributes.normal) o.computeVertexNormals();
  if (wantColor && !o.attributes.color) {
    const n = o.attributes.position.count;
    o.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  } else if (!wantColor && o.attributes.color) o.deleteAttribute("color");
  return o;
}

class Bag {
  parts: Record<string, THREE.BufferGeometry[]> = {};
  edges: THREE.BufferGeometry[] = [];
  put(key: string, g: THREE.BufferGeometry, m?: THREE.Matrix4, edge = 0) {
    const o = prep(g, key === "body");
    if (m) o.applyMatrix4(m);
    (this.parts[key] ||= []).push(o);
    if (edge) this.edges.push(new THREE.EdgesGeometry(o, edge));
    return o;
  }
  /** a part and its mirror image across x = 0 */
  sym(key: string, g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, edge = 0) {
    this.put(key, g.clone(), M(x, y, z, rx, ry, rz), edge);
    this.put(key, g, M(-x, y, z, rx, -ry, -rz), edge);
  }
  merged(key: string) {
    const list = this.parts[key];
    if (!list || !list.length) return null;
    const m = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    return m;
  }
}

/** cross-section: a rounded "tumblehome" polygon (bottom, shoulder, roof) with filleted corners */
function ringPts(hw: number, yb: number, yt: number, p: Prof): [number, number][] {
  const ym = yb + (yt - yb) * p.mid;
  const V: { x: number; y: number; r: number }[] = [
    { x: hw * p.bot, y: yb, r: 0.09 },
    { x: hw, y: ym, r: 0.24 },
    { x: hw * p.top, y: yt, r: 0.2 },
  ];
  if (p.ridge > 0) V.push({ x: 0, y: yt + p.ridge, r: 0.2 });
  V.push({ x: -hw * p.top, y: yt, r: 0.2 }, { x: -hw, y: ym, r: 0.24 }, { x: -hw * p.bot, y: yb, r: 0.09 });
  const n = V.length;
  const K = 5;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = V[(i - 1 + n) % n];
    const v = V[i];
    const b = V[(i + 1) % n];
    const toward = (o: { x: number; y: number }): [number, number] => {
      const dx = o.x - v.x;
      const dy = o.y - v.y;
      const len = Math.hypot(dx, dy) || 1;
      const cut = Math.min(v.r, len * 0.48) / len;
      return [v.x + dx * cut, v.y + dy * cut];
    };
    const p0 = toward(a);
    const p1 = toward(b);
    for (let k = 0; k <= K; k++) {
      const t = k / K;
      const u = 1 - t;
      out.push([u * u * p0[0] + 2 * u * t * v.x + t * t * p1[0], u * u * p0[1] + 2 * u * t * v.y + t * t * p1[1]]);
    }
  }
  return out;
}

/** Smooth-shaded closed shell through a list of cross-sections. Output: non-indexed with smooth normals. */
function loftBase(st: St[], p: Prof) {
  const rings = st.map((s) => ringPts(s[1], s[2], s[3], p).map(([x, y]) => [x, y, s[0]] as [number, number, number]));
  const n = rings[0].length;
  const pos: number[] = [];
  const idx: number[] = [];
  rings.forEach((r) => r.forEach((v) => pos.push(v[0], v[1], v[2])));
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      const c = (i + 1) * n + ((j + 1) % n);
      const d = (i + 1) * n + j;
      idx.push(a, b, c, a, c, d);
    }
  }
  // end caps get their own vertices so they stay flat
  for (const ri of [0, rings.length - 1]) {
    let cx = 0;
    let cy = 0;
    const cz = rings[ri][0][2];
    rings[ri].forEach((v) => {
      cx += v[0] / n;
      cy += v[1] / n;
    });
    const base = pos.length / 3;
    rings[ri].forEach((v) => pos.push(v[0], v[1], v[2]));
    const ci = pos.length / 3;
    pos.push(cx, cy, cz);
    for (let j = 0; j < n; j++) idx.push(ci, base + j, base + ((j + 1) % n));
  }
  // make sure the triangles face outwards (signed volume must be positive)
  let vol = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3;
    const b = idx[i + 1] * 3;
    const c = idx[i + 2] * 3;
    vol +=
      pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) -
      pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) +
      pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { g, n, segs: rings.length - 1, idx };
}

function loft(st: St[], p: Prof): THREE.BufferGeometry {
  const { g } = loftBase(st, p);
  const flat = g.toNonIndexed();
  g.dispose();
  return flat;
}

/** roof (clean ring-segment split, no jagged edge) + the rest (glass) of a glasshouse loft */
function loftRoofGlass(st: St[], p: Prof): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const { g, n, segs, idx } = loftBase(st, p);
  const roof: number[] = [];
  const rest: number[] = [];
  const sideCount = segs * n * 6;
  for (let t = 0; t < idx.length; t += 6) {
    const dst = t < sideCount && ((t / 6) % n >= 14 && (t / 6) % n <= 20) ? roof : rest;
    for (let k = 0; k < 6 && t + k < idx.length; k++) dst.push(idx[t + k]);
  }
  const mk = (ids: number[]) => {
    const o = new THREE.BufferGeometry();
    o.setAttribute("position", g.attributes.position);
    o.setAttribute("normal", g.attributes.normal);
    o.setIndex(ids);
    return o.toNonIndexed();
  };
  const out: [THREE.BufferGeometry, THREE.BufferGeometry] = [mk(roof), mk(rest)];
  g.dispose();
  return out;
}

/** bevel the nose and tail so the hull ends are rounded instead of sawn-off */
function shapeEnds(h: St[]): St[] {
  const sc = (s: St, k: number, z: number): St => {
    const ym = (s[2] + s[3]) / 2;
    const hh = ((s[3] - s[2]) / 2) * k;
    return [z, s[1] * k, ym - hh, ym + hh];
  };
  const f = h[0];
  const r = h[h.length - 1];
  return [sc(f, 0.8, f[0]), sc(f, 0.96, f[0] + 0.09), ...h.slice(1, -1), sc(r, 0.96, r[0] - 0.09), sc(r, 0.8, r[0])];
}

/** Catmull-Rom smoothing of the glasshouse stations */
function denseCabin(c: CabSt[]): CabSt[] {
  const cr = (a: number, b: number, cc: number, d: number, t: number) =>
    0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t * t + (-a + 3 * b - 3 * cc + d) * t * t * t);
  const out: CabSt[] = [];
  const S = 5;
  for (let i = 0; i < c.length - 1; i++) {
    const p0 = c[Math.max(0, i - 1)];
    const p1 = c[i];
    const p2 = c[i + 1];
    const p3 = c[Math.min(c.length - 1, i + 2)];
    for (let k = 0; k < S; k++) {
      const t = k / S;
      out.push([p1[0] + (p2[0] - p1[0]) * t, cr(p0[1], p1[1], p2[1], p3[1], t), cr(p0[2], p1[2], p2[2], p3[2], t)]);
    }
  }
  out.push(c[c.length - 1]);
  return out;
}

/** Extrude a (z, y) profile across x (centred). */
function extrudeAcross(pts: [number, number][], width: number) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false });
  g.translate(0, 0, -width / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

/** angular wheel arch: a half-ring band around the wheel, extruded across the tyre width */
function fenderGeo(inner: number, outer: number, w: number) {
  const N = 9;
  const a0 = Math.PI * 1.07;
  const a1 = -Math.PI * 0.07;
  const o: [number, number][] = [];
  const i: [number, number][] = [];
  for (let k = 0; k <= N; k++) {
    const a = a0 + ((a1 - a0) * k) / N;
    o.push([Math.cos(a) * outer, Math.sin(a) * outer]);
    i.push([Math.cos(a) * inner, Math.sin(a) * inner]);
  }
  return extrudeAcross([...o, ...i.reverse()], w);
}

/** thin ribbon (both faces) – used for neon strips that hug the hull. Row: x0, y0, x1, y1, z */
function ribbon(rows: [number, number, number, number, number][]) {
  const pos: number[] = [];
  for (let i = 0; i < rows.length - 1; i++) {
    const [ax0, ay0, ax1, ay1, az] = rows[i];
    const [bx0, by0, bx1, by1, bz] = rows[i + 1];
    pos.push(ax0, ay0, az, ax1, ay1, az, bx1, by1, bz, ax0, ay0, az, bx1, by1, bz, bx0, by0, bz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** translate along x, rotate about x by `a`, then push out to radius `r` along the rotated y axis */
const radial = (x: number, a: number, r: number) => new THREE.Matrix4().makeTranslation(x, 0, 0).multiply(new THREE.Matrix4().makeRotationX(a)).multiply(new THREE.Matrix4().makeTranslation(0, r, 0));

/* ------------------------------------------------------------------ */
/* The builder                                                         */
/* ------------------------------------------------------------------ */
export function buildVehicle(modelIndex: number, colorHex: string): Vehicle {
  const spec = SPECS[clamp(modelIndex, 0, SPECS.length - 1)];
  const group = new THREE.Group();
  const toDispose: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (toDispose.push(x), x);

  const hull = shapeEnds(spec.hull);
  const P = spec.prof;
  const zMin = hull[0][0];
  const zMax = hull[hull.length - 1][0];
  const [WZF, WZR] = spec.wz;
  const WR = spec.wr;

  const hullAt = (z: number) => {
    if (z <= hull[0][0]) return { hw: hull[0][1], yb: hull[0][2], yt: hull[0][3] };
    for (let i = 0; i < hull.length - 1; i++) {
      const a = hull[i];
      const b = hull[i + 1];
      if (z <= b[0]) {
        const t = (z - a[0]) / (b[0] - a[0]);
        return { hw: lerp(a[1], b[1], t), yb: lerp(a[2], b[2], t), yt: lerp(a[3], b[3], t) };
      }
    }
    const l = hull[hull.length - 1];
    return { hw: l[1], yb: l[2], yt: l[3] };
  };
  /** x of the hull surface at height y for a section */
  const surfX = (hw: number, yb: number, yt: number, y: number) => {
    const ym = yb + (yt - yb) * P.mid;
    return y <= ym ? lerp(hw * P.bot, hw, clamp((y - yb) / (ym - yb), 0, 1)) : lerp(hw, hw * P.top, clamp((y - ym) / (yt - ym), 0, 1));
  };

  /** wheel track: the tyre face sits just proud of the flank, so arches read as part of the body */
  const wxAt = (z: number) => Math.min(spec.wx, hullAt(z).hw * 0.97 - spec.tw / 2 + 0.11);

  /* ---------- materials ---------- */
  const skin = new THREE.Color(colorHex);
  const neonC = neonFor(colorHex);
  const body = keep(
    new THREE.MeshPhysicalMaterial({
      color: skin,
      metalness: 0.72,
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.05,
      vertexColors: true,
      emissive: skin.clone(),
      emissiveIntensity: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
  );
  const glass = keep(new THREE.MeshStandardMaterial({ color: 0x0b1a33, metalness: 0.9, roughness: 0.06, envMapIntensity: 2.4, emissive: 0x0a2447, emissiveIntensity: 0.55 }));
  const carbon = keep(new THREE.MeshStandardMaterial({ color: 0x0a0b11, metalness: 0.55, roughness: 0.4, side: THREE.DoubleSide }));
  const metal = keep(new THREE.MeshStandardMaterial({ color: 0x23273a, metalness: 1, roughness: 0.26, envMapIntensity: 1.5, side: THREE.DoubleSide }));
  const rubber = keep(new THREE.MeshStandardMaterial({ color: 0x0b0b0f, metalness: 0, roughness: 0.78 }));
  const neon = keep(new THREE.MeshBasicMaterial({ color: neonC.clone().multiplyScalar(3.2), toneMapped: false, side: THREE.DoubleSide }));
  const head = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color("#d8f6ff").multiplyScalar(4), toneMapped: false }));
  const tail = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color("#ff1450").multiplyScalar(4), toneMapped: false }));
  const lineMat = keep(new THREE.LineBasicMaterial({ color: neonC.clone().multiplyScalar(2.2), fog: false, toneMapped: false }));

  const bag = new Bag();

  /* ---------- hull ---------- */
  {
    const g = loft(hull, P);
    const yMin = Math.min(...hull.map((s) => s[2]));
    const pa = g.attributes.position;
    const col = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const t = clamp((pa.getY(i) - (yMin + 0.02)) / 0.16, 0, 1);
      const k = 0.1 + 0.9 * t * t * (3 - 2 * t); // dark rockers, painted upper body
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    bag.put("body", g, undefined, 28);
  }

  /* ---------- glasshouse ---------- */
  {
    const st: St[] = denseCabin(spec.cabin).map(([z, hw, yTop]) => {
      const h = hullAt(z);
      return [z, Math.min(hw, h.hw * 0.95), h.yt - 0.08, Math.max(yTop, h.yt + 0.03)];
    });
    const [roof, glassPart] = loftRoofGlass(st, { mid: 0.28, bot: 1, top: 0.66, ridge: 0 });
    bag.put("glass", glassPart);
    if (!spec.open) bag.put("body", roof, undefined, 30);
    else roof.dispose();
  }

  /* ---------- wheel arches ---------- */
  {
    const fg = fenderGeo(WR + 0.035, WR + 0.1, spec.tw + 0.06);
    for (const wz of spec.wz) bag.sym("body", fg.clone(), wxAt(wz), WR, wz, 0, 0, 0, 30);
    fg.dispose();
  }

  /* ---------- neon strips hugging the body ---------- */
  const strip = (frac: number, h: number, za: number, zb: number) => {
    const zs = [za, ...hull.map((s) => s[0]).filter((z) => z > za + 0.05 && z < zb - 0.05), zb];
    for (const sg of [1, -1]) {
      const rows = zs.map((z) => {
        const s = hullAt(z);
        const y = s.yb + (s.yt - s.yb) * frac;
        const x0 = surfX(s.hw, s.yb, s.yt, y - h / 2) + 0.006;
        const x1 = surfX(s.hw, s.yb, s.yt, y + h / 2) + 0.006;
        return [x0 * sg, y - h / 2, x1 * sg, y + h / 2, z] as [number, number, number, number, number];
      });
      bag.put("neon", ribbon(rows));
    }
  };
  const gap = WR * 1.3;
  strip(P.mid, 0.02, WZF + gap, WZR - gap);
  strip(0.08, 0.016, WZF + gap, WZR - gap);

  /* centre racing stripe along the hood / deck */
  if (spec.stripe) {
    const run = (za: number, zb: number) => {
      const zs = [za, ...hull.map((s) => s[0]).filter((z) => z > za + 0.05 && z < zb - 0.05), zb];
      const rows = zs.map((z) => {
        const s = hullAt(z);
        const y = s.yt + P.ridge + 0.006;
        return [-0.03, y, 0.03, y, z] as [number, number, number, number, number];
      });
      bag.put("neon", ribbon(rows));
    };
    run(zMin + 0.25, spec.cabin[0][0] - 0.05);
    run(spec.cabin[spec.cabin.length - 1][0] + 0.05, zMax - 0.25);
  }

  /* ---------- lights ---------- */
  {
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const f = hull[0];
    const fz = f[0] - 0.004;
    const fy = f[3] - 0.075;
    const fw = f[1];
    if (spec.head === "bar") bag.put("head", box(fw * 1.84, 0.045, 0.03), M(0, fy, fz));
    else if (spec.head === "visor") {
      bag.put("head", box(fw * 1.84, 0.075, 0.03), M(0, fy, fz));
      bag.put("head", box(fw * 1.2, 0.02, 0.03), M(0, f[2] + 0.07, fz));
    } else if (spec.head === "split") bag.sym("head", box(fw * 0.72, 0.04, 0.03), fw * 0.5, fy, fz, 0, 0, 0.3);
    else for (const x of [0.16, 0.42]) bag.sym("head", box(0.18, 0.055, 0.03), x, fy, fz);

    const r = hull[hull.length - 1];
    const rz = r[0] + 0.004;
    const ry = lerp(r[2], r[3], 0.66);
    const rw = r[1];
    if (spec.tail === "bar") {
      bag.put("tail", box(rw * 1.84, 0.05, 0.03), M(0, ry, rz));
      bag.put("tail", box(rw * 0.9, 0.018, 0.03), M(0, ry - 0.12, rz));
    } else if (spec.tail === "split") bag.sym("tail", box(rw * 0.78, 0.055, 0.03), rw * 0.5, ry, rz);
    else if (spec.tail === "vee") bag.sym("tail", box(rw * 0.8, 0.05, 0.03), rw * 0.5, ry, rz, 0, 0, -0.32);
    else for (const x of [0.2, 0.46]) bag.sym("tail", box(0.17, 0.07, 0.03), x, ry, rz);
  }

  /* ---------- rear thrusters ---------- */
  if (spec.thr) {
    const r = hull[hull.length - 1];
    const y = lerp(r[2], r[3], 0.34);
    const xs = spec.thr === 1 ? [0] : spec.thr === 2 ? [0.36] : [0.24, 0.5];
    const shell = new THREE.CylinderGeometry(0.095, 0.125, 0.22, 14, 1, true).rotateX(Math.PI / 2);
    const core = new THREE.CircleGeometry(0.082, 14);
    for (const x of xs) {
      const place = (sx: number) => {
        bag.put("metal", shell.clone(), M(sx, y, r[0] + 0.07));
        bag.put("neon", core.clone(), M(sx, y, r[0] + 0.045));
      };
      place(x);
      if (x !== 0) place(-x);
    }
    shell.dispose();
    core.dispose();
  }

  /* ---------- aero ---------- */
  {
    const w = 1.45;
    const zf = zMin + 0.32;
    bag.put("carbon", new THREE.BoxGeometry(w, 0.024, 0.46), M(0, hull[0][2] - 0.04, zf));
    bag.put("neon", new THREE.BoxGeometry(w - 0.04, 0.012, 0.012), M(0, hull[0][2] - 0.04, zf - 0.23));
    if (spec.canards) bag.sym("carbon", new THREE.BoxGeometry(0.4, 0.016, 0.22), hull[1][1] + 0.12, 0.34, zMin + 0.6, 0, 0, 0.22);
    for (const sx of [-0.45, -0.15, 0.15, 0.45]) bag.put("carbon", new THREE.BoxGeometry(0.02, 0.1, 0.36), M(sx, hull[hull.length - 1][2], zMax - 0.2));
  }

  /* ---------- hood vents ---------- */
  if (spec.vents && P.ridge === 0) {
    const vz = (zMin + 0.7 + spec.cabin[0][0] - 0.25) / 2;
    const s0 = hullAt(vz - 0.25);
    const s1 = hullAt(vz + 0.25);
    const ang = -Math.atan((s1.yt - s0.yt) / 0.5);
    const yv = hullAt(vz).yt + 0.006;
    bag.sym("carbon", new THREE.BoxGeometry(0.34, 0.012, 0.52), 0.42, yv, vz, ang);
    for (const dz of [-0.16, 0, 0.16]) bag.sym("neon", new THREE.BoxGeometry(0.28, 0.008, 0.018), 0.42, yv + 0.008, vz + dz, ang);
  }

  /* ---------- wings ---------- */
  {
    const rearTop = hullAt(zMax - 0.5).yt;
    if (spec.wing === "blade" || spec.wing === "duck") {
      const duck = spec.wing === "duck";
      const wy = duck ? hullAt(zMax - 0.3).yt + 0.02 : (spec.wingY ?? 1.2);
      const wz = duck ? zMax - 0.3 : (spec.wingZ ?? 2.1);
      const ww = duck ? 1.7 : (spec.wingW ?? 1.7);
      const foil: [number, number][] = [
        [-0.24, 0],
        [-0.12, 0.05],
        [0.14, 0.04],
        [0.28, 0.0],
        [0.1, -0.03],
        [-0.1, -0.02],
      ];
      bag.put("body", extrudeAcross(foil, ww), M(0, wy, wz), 30);
      bag.put("neon", new THREE.BoxGeometry(ww - 0.06, 0.012, 0.012), M(0, wy - 0.03, wz + 0.1));
      if (!duck) {
        bag.sym("carbon", new THREE.BoxGeometry(0.03, 0.24, 0.5), ww / 2, wy + 0.02, wz + 0.02);
        bag.sym("neon", new THREE.BoxGeometry(0.034, 0.014, 0.5), ww / 2, wy + 0.145, wz + 0.02);
        bag.sym("carbon", new THREE.BoxGeometry(0.05, wy - rearTop + 0.05, 0.12), 0.42, (wy + rearTop) / 2 - 0.02, wz - 0.02);
      }
    } else if (spec.wing === "fins") {
      const fin = extrudeAcross(
        [
          [-0.95, 0],
          [0.2, 0],
          [0.34, 0.4],
          [-0.12, 0.3],
        ],
        0.035,
      );
      const y0 = hullAt(zMax - 0.7).yt;
      bag.sym("body", fin, 0.58, y0 - 0.05, zMax - 0.6, 0, 0, 0, 30);
      bag.sym("neon", new THREE.BoxGeometry(0.04, 0.012, 0.5), 0.58, y0 + 0.3, zMax - 0.95, -0.2);
    }
  }

  /* ---------- open cockpit ---------- */
  if (spec.open) {
    const yt = 0.835;
    bag.put("carbon", new THREE.BoxGeometry(1.2, 0.03, 1.55), M(0, yt, 0.62));
    for (const sx of [-0.3, 0.3]) {
      bag.put("carbon", new THREE.BoxGeometry(0.3, 0.38, 0.2), M(sx, yt + 0.2, 1.1));
      bag.put("neon", new THREE.BoxGeometry(0.26, 0.012, 0.02), M(sx, yt + 0.4, 1.0));
    }
    bag.put("body", new THREE.BoxGeometry(1.5, 0.06, 0.08), M(0, yt + 0.42, 1.42), 30);
    bag.put("neon", new THREE.BoxGeometry(1.44, 0.01, 0.01), M(0, yt + 0.455, 1.38));
    for (const sx of [-0.62, 0.62]) bag.put("carbon", new THREE.BoxGeometry(0.05, 0.4, 0.08), M(sx, yt + 0.22, 1.42));
  }

  /* ---------- assemble static meshes ---------- */
  const matFor: Record<string, THREE.Material> = { body, glass, carbon, metal, neon, head, tail };
  for (const key of Object.keys(bag.parts)) {
    const g = bag.merged(key);
    if (!g) continue;
    keep(g);
    group.add(new THREE.Mesh(g, matFor[key]));
  }
  if (bag.edges.length) {
    const eg = mergeGeometries(bag.edges, false);
    bag.edges.forEach((e) => e.dispose());
    if (eg) {
      keep(eg);
      const ls = new THREE.LineSegments(eg, lineMat);
      ls.frustumCulled = false;
      group.add(ls);
    }
  }

  /* ---------- wheels ---------- */
  const wb = new Bag();
  {
    const R = WR;
    const tw = spec.tw;
    // tyre with rounded shoulders (lathe → axis along x)
    const tyre: THREE.Vector2[] = (
      [
        [R * 0.6, -tw / 2],
        [R * 0.88, -tw / 2],
        [R * 0.97, -tw * 0.38],
        [R, -tw * 0.2],
        [R, tw * 0.2],
        [R * 0.97, tw * 0.38],
        [R * 0.88, tw / 2],
        [R * 0.6, tw / 2],
      ] as [number, number][]
    ).map(([x, y]) => new THREE.Vector2(x, y));
    wb.put("rubber", new THREE.LatheGeometry(tyre, 28).rotateZ(-Math.PI / 2));
    const fx = tw * 0.4;
    wb.put("metal", new THREE.CylinderGeometry(R * 0.68, R * 0.68, 0.04, 28).rotateZ(Math.PI / 2), M(fx - 0.02, 0, 0)); // rim face
    wb.put("metal", new THREE.CylinderGeometry(R * 0.17, R * 0.17, 0.08, 14).rotateZ(Math.PI / 2), M(fx + 0.04, 0, 0)); // hub
    wb.put("neon", new THREE.CylinderGeometry(R * 0.07, R * 0.07, 0.09, 10).rotateZ(Math.PI / 2), M(fx + 0.045, 0, 0)); // hub light
    wb.put("neon", new THREE.TorusGeometry(R * 0.68, 0.014, 6, 36).rotateY(Math.PI / 2), M(fx + 0.01, 0, 0)); // neon rim ring
    wb.put("metal", new THREE.CylinderGeometry(R * 0.5, R * 0.5, 0.02, 24).rotateZ(Math.PI / 2), M(tw * 0.12, 0, 0)); // brake disc
    const n = spec.spokes;
    if (spec.rim === "disc") {
      wb.put("carbon", new THREE.CylinderGeometry(R * 0.66, R * 0.66, 0.025, 28).rotateZ(Math.PI / 2), M(fx + 0.02, 0, 0));
      for (let i = 0; i < n; i++) wb.put("neon", new THREE.BoxGeometry(0.012, R * 0.22, 0.026), radial(fx + 0.036, (i / n) * Math.PI * 2, R * 0.42));
    } else {
      const turbine = spec.rim === "turbine";
      const len = R * 0.56;
      for (let i = 0; i < n; i++) {
        const g = turbine ? new THREE.BoxGeometry(0.045, len, 0.022).rotateY(0.75) : new THREE.BoxGeometry(0.03, len, 0.075);
        wb.put("metal", g, radial(fx + 0.025, (i / n) * Math.PI * 2, R * 0.1 + len / 2));
      }
    }
  }
  const tireG = keep(wb.merged("rubber")!);
  const metalG = keep(wb.merged("metal")!);
  const neonG = keep(wb.merged("neon")!);
  const carbonG = wb.parts.carbon?.length ? keep(wb.merged("carbon")!) : null;

  const spinners: THREE.Object3D[] = [];
  const dirs: number[] = [];
  for (const sx of [-1, 1])
    for (const sz of [WZF, WZR]) {
      const w = new THREE.Group();
      const sp = new THREE.Group();
      sp.add(new THREE.Mesh(tireG, rubber), new THREE.Mesh(metalG, metal), new THREE.Mesh(neonG, neon));
      if (carbonG) sp.add(new THREE.Mesh(carbonG, carbon));
      w.add(sp);
      w.position.set(sx * wxAt(sz), WR, sz);
      if (sx < 0) w.rotation.y = Math.PI;
      group.add(w);
      spinners.push(sp);
      dirs.push(sx < 0 ? 1 : -1);
    }

  return {
    group,
    body,
    spinners,
    setColor(hex: string) {
      const c = new THREE.Color(hex);
      const n = neonFor(hex);
      body.color.copy(c);
      body.emissive.copy(c);
      neon.color.copy(n).multiplyScalar(3.2);
      lineMat.color.copy(n).multiplyScalar(2.2);
    },
    update(dt: number, speed: number) {
      const w = (8 + speed * 0.12) * dt; // capped: never fast enough to alias into a wagon-wheel
      for (let i = 0; i < spinners.length; i++) spinners[i].rotation.x += dirs[i] * w;
    },
    dispose() {
      toDispose.forEach((d) => d.dispose());
    },
  };
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */
export const CAR_KEY = "music-drive-car-v4";
export const DEFAULT_CAR: CarSetup = { model: 0, color: DEFAULT_PAINTS[0], colors: freshPaints() };
const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-fA-F]{6}$/.test(s);
export const loadCar = (): CarSetup => {
  const colors = freshPaints();
  let model = 0;
  try {
    const v = JSON.parse(localStorage.getItem(CAR_KEY) || "null");
    if (v && typeof v === "object") {
      const m = Number(v.model);
      model = Number.isInteger(m) && m >= 0 && m < CAR_MODELS.length ? m : 0;
      if (isHex(v.color)) colors[CAR_MODELS[model].id] = v.color;
      if (v.colors && typeof v.colors === "object") {
        for (const car of CAR_MODELS) {
          const saved = (v.colors as Record<string, unknown>)[car.id];
          if (isHex(saved)) colors[car.id] = saved;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return { model, color: colors[CAR_MODELS[model].id], colors };
};
export const saveCar = (c: CarSetup) => {
  try {
    localStorage.setItem(CAR_KEY, JSON.stringify(c));
  } catch {
    /* ignore */
  }
};
