import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { TrackAnalysis } from "../audio/analyzer";
import { buildVehicle, DEFAULT_CAR, type CarSetup, type Vehicle } from "./vehicle";
import { LANE_W, LANES, ROAD_HALF, type Item, type Level, type ObsItem, type OrbItem, type StructItem } from "./beatmap";
import { Scenery } from "./scenery";
import {
  PARTICLE_FRAG,
  PARTICLE_VERT,
  POST_FRAG,
  ROAD_FRAG,
  ROAD_VERT,
  SKY_FRAG,
  SKY_VERT,
  TERRAIN_FRAG,
  TERRAIN_VERT,
} from "./shaders";

export type Quality = "high" | "medium" | "low";
export type EngineState = "ready" | "running" | "paused" | "over" | "done";

export interface HudState {
  t: number;
  duration: number;
  score: number;
  streak: number;
  mult: number;
  shield: number;
  label: string;
  intensity: number;
  beat: number;
  countdown: number;
  orbs: number;
  orbsTotal: number;
  hits: number;
  bpm: number;
  kick: number;
  snare: number;
  hat: number;
  bass: number;
  /** current world speed, smoothed from the music-driven speed curve */
  speed: number;
}
export interface ResultState {
  completed: boolean;
  score: number;
  orbs: number;
  orbsTotal: number;
  hits: number;
  maxStreak: number;
  duration: number;
  reached: number;
}
export interface EngineCallbacks {
  onHud(h: HudState): void;
  onState(s: EngineState): void;
  onEnd(r: ResultState): void;
  onToast(text: string, color: string): void;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const LEAD = 2.8;
const VIEW = 380;

interface Palette {
  c1: THREE.Color;
  c2: THREE.Color;
  c3: THREE.Color;
  fog: THREE.Color;
  sunTop: THREE.Color;
  sunBot: THREE.Color;
}
const mkPal = (c1: string, c2: string, c3: string, fog: string, st: string, sb: string): Palette => ({
  c1: new THREE.Color(c1),
  c2: new THREE.Color(c2),
  c3: new THREE.Color(c3),
  fog: new THREE.Color(fog),
  sunTop: new THREE.Color(st),
  sunBot: new THREE.Color(sb),
});

/**
 * The world is a chain of biomes. While you drive, the road, ground, sky, colours and roadside scenery
 * cross-fade from one biome into the next over a long stretch (see `bioBlend`) — there is never a hard cut.
 */
interface Biome {
  pal: Palette;
  wet: number; // 1 = mirror water, 0 = dry ground
  hill: number; // height of the hills/dunes beside the road
  dash: number; // 0 = solid neon rails, 1 = segmented rails
  mono: number; // sky monoliths
  stars: number;
  city: number; // night skyline
  sun: number; // setting sun disc
  aurora: number;
  wind: number; // how much the road itself winds
  roll: number; // rolling hills on the road
  g1: THREE.Color;
  g2: THREE.Color;
  scn: number; // roadside scenery type (see scenery.ts)
  dens: number; // scenery density
}
const mkBiome = (pal: Palette, o: Omit<Biome, "pal" | "g1" | "g2">, g1: string, g2: string): Biome => ({ pal, ...o, g1: new THREE.Color(g1), g2: new THREE.Color(g2) });
const BIOMES: Biome[] = [
  // 0 · neon ocean (the original look)
  mkBiome(mkPal("#ff3fa8", "#eafcff", "#7a5cff", "#25f5ff", "#14c8ff", "#1c62e8"), { wet: 1, hill: 0, dash: 0, mono: 1, stars: 0, city: 0, sun: 0, aurora: 0, wind: 0.25, roll: 0.1, scn: 0, dens: 0.3 }, "#04101c", "#0a2a40"),
  // 1 · sunset dunes
  mkBiome(mkPal("#19e6ff", "#fff3c0", "#ff7ad9", "#ffb25a", "#ff5fa2", "#7a2fc9"), { wet: 0.1, hill: 1, dash: 0.35, mono: 0.3, stars: 0, city: 0, sun: 1, aurora: 0, wind: 0.5, roll: 0.5, scn: 1, dens: 0.7 }, "#4a1f4d", "#ffa05a"),
  // 2 · aurora ice fields
  mkBiome(mkPal("#ff4fd8", "#f0fff8", "#2cffc0", "#55e8d2", "#0b2d66", "#127f9c"), { wet: 0.3, hill: 0.8, dash: 0.2, mono: 0.2, stars: 0.7, city: 0, sun: 0, aurora: 1, wind: 0.45, roll: 0.35, scn: 2, dens: 0.8 }, "#0b3a5a", "#d8f6ff"),
  // 3 · night city
  mkBiome(mkPal("#ffd23a", "#ffffff", "#ff4fd8", "#4a2fb0", "#0a0630", "#2a1a7a"), { wet: 0.8, hill: 0.1, dash: 1, mono: 0.05, stars: 1, city: 1, sun: 0, aurora: 0, wind: 0.3, roll: 0.05, scn: 3, dens: 0.85 }, "#07061a", "#2a2470"),
  // 4 · crimson canyon
  mkBiome(mkPal("#ff7a3a", "#fff0e0", "#ff3f8a", "#ff8a62", "#6a1a9a", "#4a0f5a"), { wet: 0.05, hill: 1.5, dash: 0.6, mono: 0.25, stars: 0, city: 0, sun: 0.65, aurora: 0, wind: 0.85, roll: 0.6, scn: 4, dens: 0.7 }, "#2a0a22", "#d4502e"),
];
const NUM = ["wet", "hill", "dash", "mono", "stars", "city", "sun", "aurora", "wind", "roll"] as const;
type BioScalars = Record<(typeof NUM)[number], number>;

// ---------- shared geometry ----------
const G = {
  orb: new THREE.IcosahedronGeometry(0.55, 1),
  halo: new THREE.SphereGeometry(1, 14, 10),
  ring: new THREE.TorusGeometry(0.95, 0.045, 6, 28),
  box: new THREE.BoxGeometry(1, 1, 1),
  boxEdges: new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
  cone: new THREE.ConeGeometry(1, 1, 4),
  coneEdges: new THREE.EdgesGeometry(new THREE.ConeGeometry(1, 1, 4)),
  gateA: new THREE.TorusGeometry(10.5, 0.22, 4, 8),
  gateB: new THREE.TorusGeometry(9.4, 0.09, 4, 8),
  plane: new THREE.PlaneGeometry(1, 1),
  shapes: [
    new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1, 0)),
    new THREE.EdgesGeometry(new THREE.OctahedronGeometry(1, 0)),
    new THREE.EdgesGeometry(new THREE.TorusGeometry(1, 0.28, 4, 6)),
  ],
};

interface Part {
  mat: THREE.MeshBasicMaterial | THREE.LineBasicMaterial;
  k: number;
  fixedColor?: THREE.Color;
}
interface Visual {
  obj: THREE.Group;
  parts: Part[];
  key: string;
}
interface Active {
  item: Item;
  v: Visual;
}

const meshMat = (opts: { opacity?: number; additive?: boolean } = {}) =>
  new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: opts.opacity !== undefined || !!opts.additive,
    opacity: opts.opacity ?? 1,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    depthWrite: !(opts.opacity !== undefined || opts.additive),
    side: THREE.DoubleSide,
    fog: false,
  });
const lineMat = () => new THREE.LineBasicMaterial({ color: 0xffffff, fog: false });

function buildVisual(key: string): Visual {
  const obj = new THREE.Group();
  const parts: Part[] = [];
  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.MeshBasicMaterial, k: number) => {
    const m = new THREE.Mesh(geo, mat);
    obj.add(m);
    parts.push({ mat, k });
    return m;
  };
  const addLines = (geo: THREE.BufferGeometry, k: number) => {
    const mat = lineMat();
    const l = new THREE.LineSegments(geo, mat);
    obj.add(l);
    parts.push({ mat, k });
    return l;
  };
  switch (key) {
    case "orb": {
      addMesh(G.orb, meshMat(), 2.6);
      const h = addMesh(G.halo, meshMat({ opacity: 0.2, additive: true }), 1.2);
      h.scale.setScalar(1.05);
      const r = addMesh(G.ring, meshMat({ additive: true, opacity: 0.8 }), 1.6);
      r.rotation.x = Math.PI / 2;
      break;
    }
    case "obs0":
    case "obs1": {
      const low = key === "obs1";
      const sy = low ? 1.3 : 3.6;
      const f = addMesh(G.box, meshMat({ opacity: 0.28, additive: true }), 1.0);
      f.scale.set(2.4, sy, 1.6);
      f.position.y = sy / 2;
      const e = addLines(G.boxEdges, 2.8);
      e.scale.set(2.4, sy, 1.6);
      e.position.y = sy / 2;
      const top = addMesh(G.box, meshMat({ additive: true, opacity: 0.9 }), 2.8);
      top.scale.set(2.4, 0.12, 1.6);
      top.position.y = sy;
      break;
    }
    case "obs2": {
      const f = addMesh(G.cone, meshMat({ opacity: 0.3, additive: true }), 1.0);
      f.scale.set(1.5, 3.4, 1.5);
      f.position.y = 1.7;
      const e = addLines(G.coneEdges, 2.8);
      e.scale.set(1.5, 3.4, 1.5);
      e.position.y = 1.7;
      break;
    }
    case "gate": {
      const a = addMesh(G.gateA, meshMat({ additive: true, opacity: 0.95 }), 2.3);
      a.rotation.z = Math.PI / 8;
      const b = addMesh(G.gateB, meshMat({ additive: true, opacity: 0.6 }), 1.2);
      b.rotation.z = Math.PI / 8;
      break;
    }
    case "pillar": {
      for (const s of [-1, 1]) {
        const f = addMesh(G.box, meshMat({ opacity: 0.3, additive: true }), 0.9);
        f.name = "pf";
        f.position.x = s * (ROAD_HALF + 3.4);
        const e = addLines(G.boxEdges, 2.4);
        e.name = "pe";
        e.position.x = s * (ROAD_HALF + 3.4);
        const c = addMesh(G.box, meshMat({ additive: true, opacity: 0.95 }), 3.0);
        c.name = "pc";
        c.position.x = s * (ROAD_HALF + 3.4);
      }
      break;
    }
    case "strip": {
      const p = addMesh(G.plane, meshMat({ additive: true, opacity: 0.9 }), 1.6);
      p.rotation.x = -Math.PI / 2;
      p.scale.set(ROAD_HALF * 2.1, 0.55, 1);
      p.position.y = 0.06;
      break;
    }
    default: {
      // shape0..2
      const idx = Number(key.replace("shape", "")) || 0;
      addLines(G.shapes[idx], 2.2);
      break;
    }
  }
  return { obj, parts, key };
}

// ---------- particles ----------
class Particles {
  readonly max = 3500;
  pos = new Float32Array(this.max * 3);
  vel = new Float32Array(this.max * 3);
  col = new Float32Array(this.max * 4);
  size = new Float32Array(this.max);
  life = new Float32Array(this.max);
  maxLife = new Float32Array(this.max);
  base = new Float32Array(this.max * 3);
  scroll = new Float32Array(this.max);
  geo = new THREE.BufferGeometry();
  points: THREE.Points;
  mat: THREE.ShaderMaterial;
  cursor = 0;
  sizeDirty = true;
  constructor() {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 4));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: { uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }
  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    c: THREE.Color,
    life: number,
    size: number,
    boost = 2,
    scroll = 1,
  ) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = c.r * boost;
    this.col[i * 4 + 1] = c.g * boost;
    this.col[i * 4 + 2] = c.b * boost;
    this.col[i * 4 + 3] = 1;
    this.size[i] = size;
    this.sizeDirty = true;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.scroll[i] = scroll;
  }
  update(dt: number, worldSpeed: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.col[i * 4 + 3] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = this.life[i] / this.maxLife[i];
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += (this.vel[i * 3 + 2] + worldSpeed * this.scroll[i]) * dt;
      this.vel[i * 3 + 1] -= 6 * dt;
      this.col[i * 4 + 3] = Math.max(0, k);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    if (this.sizeDirty) this.geo.attributes.aSize.needsUpdate = true;
    this.sizeDirty = false;
  }
}

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private post: ShaderPass;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1400);
  private particles = new Particles();
  private raf = 0;
  private disposed = false;
  private ro: ResizeObserver;

  // audio
  private ctx: AudioContext;
  private src: AudioBufferSourceNode | null = null;
  private musicGain: GainNode;
  private analyser: AnalyserNode;
  private fft: Uint8Array<ArrayBuffer>;
  private startCtx = 0;
  private spec = new Float32Array(32);
  private bandBins: [number, number][] = [];

  // timeline
  state: EngineState = "ready";
  private t = -LEAD;
  private lastNow = 0;
  private ki = 0;
  private si = 0;
  private hi = 0;
  private bi = 0;
  private di = 0;

  // envelopes
  private kick = 0;
  private snare = 0;
  private hat = 0;
  private beatEnv = 0;
  private dropEnv = 0;
  private dropLong = 0;
  private bassSm = 0;
  private flash = 0;
  private crash = 0;
  private roll = 0;
  private camKick = 0;
  private curve = 0;
  private hill = 0;
  private speedSm = 55;
  private pulseIdx = 0;
  private dropsPassed = 0;
  private pal: Palette = {
    c1: BIOMES[0].pal.c1.clone(),
    c2: BIOMES[0].pal.c2.clone(),
    c3: BIOMES[0].pal.c3.clone(),
    fog: BIOMES[0].pal.fog.clone(),
    sunTop: BIOMES[0].pal.sunTop.clone(),
    sunBot: BIOMES[0].pal.sunBot.clone(),
  };
  private stride = 3600;
  private bioNow = {} as BioScalars;
  private bioPal: Palette = {
    c1: new THREE.Color(),
    c2: new THREE.Color(),
    c3: new THREE.Color(),
    fog: new THREE.Color(),
    sunTop: new THREE.Color(),
    sunBot: new THREE.Color(),
  };
  private envU: Record<string, THREE.IUniform> = {
    uMono: { value: 1 },
    uStars: { value: 0 },
    uCity: { value: 0 },
    uSun: { value: 0 },
    uAurora: { value: 0 },
    uClock: { value: 0 },
  };
  private biomeU: Record<string, THREE.IUniform> = {};
  private scenery: Scenery;
  private fogObj = new THREE.Fog(0x000000, 190, 440);
  private clock = 0;
  private cc1 = new THREE.Color();
  private cc2 = new THREE.Color();
  private cc3 = new THREE.Color();
  private tmp = new THREE.Color();

  // world
  private level: Level;
  private a: TrackAnalysis;
  private road: THREE.Mesh;
  private terrain: THREE.Mesh;
  private sky: THREE.Mesh;
  private roadU: Record<string, THREE.IUniform>;
  private terrU: Record<string, THREE.IUniform>;
  private skyU: Record<string, THREE.IUniform>;
  private pulses: THREE.Vector4[] = [0, 1, 2, 3].map(() => new THREE.Vector4(-100, 0, 0, 0));
  private carObj: THREE.Group;
  private vehicle: Vehicle;
  private spawnPtr = 0;
  private active: Active[] = [];
  private pool = new Map<string, Visual[]>();
  private bursts: { m: THREE.LineSegments; age: number; mat: THREE.LineBasicMaterial; spin: number }[] = [];
  private wx = 0;
  private wy = 0;
  /** beat-driven bump of the *surroundings* at the last warp() distance (never applied to the road) */
  private wp = 0;
  private envRT: THREE.WebGLRenderTarget | null = null;

  // player — store an actual zero-based lane index, never a position on a divider.
  // For four lanes these map exactly to x = -4.5, -1.5, +1.5, +4.5.
  private lane = Math.floor(LANES / 2);
  private px = (this.lane - (LANES - 1) / 2) * LANE_W;
  private target = this.px;
  private vx = 0;
  private vxSm = 0;
  private invuln = 0;
  private score = 0;
  private streak = 0;
  private maxStreak = 0;
  private shield = 100;
  private orbs = 0;
  private hits = 0;
  private lastHud = 0;
  private opts: { quality: Quality; volume: number; car?: CarSetup; sfxOrb?: boolean; sfxCrash?: boolean };
  private cb: EngineCallbacks;
  private canvas: HTMLCanvasElement;
  private quality: Quality;

  constructor(
    canvas: HTMLCanvasElement,
    ctx: AudioContext,
    buffer: AudioBuffer,
    a: TrackAnalysis,
    level: Level,
    opts: { quality: Quality; volume: number; car?: CarSetup; sfxOrb?: boolean; sfxCrash?: boolean },
    cb: EngineCallbacks,
  ) {
    this.canvas = canvas;
    this.ctx = ctx;
    this.a = a;
    // The analysed level is cached per song and shared between runs, but the engine marks items as
    // `done` while playing. Give every run its own fresh item list, otherwise orbs that were already
    // collected / passed in a previous run stay invisible (and un-collectable) on a replay.
    this.level = {
      ...level,
      items: level.items.map((it) => {
        const copy = { ...it } as Item;
        if (copy.kind === "orb" || copy.kind === "obs") copy.done = false;
        return copy;
      }),
    };
    this.cb = cb;
    this.opts = opts;
    this.quality = opts.quality;
    this.buffer = buffer;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.maxScale = opts.quality === "high" ? Math.min(dpr, 1.5) : opts.quality === "medium" ? Math.min(dpr, 1.0) : 0.8;
    this.scale = this.maxScale;
    this.renderer.setPixelRatio(this.scale);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene.fog = this.fogObj;

    // biome set-up: one full cycle is spread over the song so short and long tracks both travel far
    const total = level.distAt(a.duration) - level.distAt(0);
    this.stride = clamp(total / 4.2, 2600, 6400);
    this.biomeU = {
      uStride: { value: this.stride },
      uBA: { value: BIOMES.map((b) => new THREE.Vector4(b.wet, b.hill, b.dash, 0)) },
      uBG1: { value: BIOMES.map((b) => b.g1) },
      uBG2: { value: BIOMES.map((b) => b.g2) },
    };
    this.sampleBiome(level.distAt(-LEAD) + 240);
    for (const k of ["c1", "c2", "c3", "fog", "sunTop", "sunBot"] as const) this.pal[k].copy(this.bioPal[k]);

    // sky
    this.skyU = {
      uBeat: { value: 0 },
      uKick: { value: 0 },
      uSnare: { value: 0 },
      uHat: { value: 0 },
      uDrop: { value: 0 },
      uBuild: { value: 0 },
      uInt: { value: 0 },
      uCol1: { value: this.cc1 },
      uCol2: { value: this.cc2 },
      uCol3: { value: this.cc3 },
      uFog: { value: this.pal.fog },
      uSunTop: { value: this.pal.sunTop },
      uSunBot: { value: this.pal.sunBot },
      uSpec: { value: this.spec },
      ...this.envU,
    };
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 32, 16),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: this.skyU,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: true,
      }),
    );
    // drawn after the ground (opaque pass, depth-tested at the far plane) so the expensive sky shader only runs on visible sky pixels
    this.sky.renderOrder = 50;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    const common = () => ({
      uCurve: { value: 0 },
      uHill: { value: 0 },
      uNow: { value: 0 },
      uPulse: { value: this.pulses },
      uDist: { value: 0 },
      uKick: { value: 0 },
      uSnare: { value: 0 },
      uBass: { value: 0 },
      uDrop: { value: 0 },
      uHat: { value: 0 },
      uCol1: { value: this.cc1 },
      uCol2: { value: this.cc2 },
      uCol3: { value: this.cc3 },
      uFog: { value: this.pal.fog },
      uSunTop: { value: this.pal.sunTop },
      uSunBot: { value: this.pal.sunBot },
      uSpec: { value: this.spec },
      uBeat: { value: 0 },
      ...this.envU,
      ...this.biomeU,
    });
    this.roadU = { ...common(), uWidth: { value: 1 }, uBeatPulse: { value: 0 } };
    const roadGeo = new THREE.PlaneGeometry(16, 460, 8, 190);
    roadGeo.rotateX(-Math.PI / 2);
    roadGeo.translate(0, 0, -210);
    this.road = new THREE.Mesh(
      roadGeo,
      new THREE.ShaderMaterial({ vertexShader: ROAD_VERT, fragmentShader: ROAD_FRAG, uniforms: this.roadU }),
    );
    this.road.renderOrder = -5;
    this.road.frustumCulled = false;
    this.scene.add(this.road);

    this.terrU = { ...common(), uAmp: { value: 10 } };
    const terrGeo = new THREE.PlaneGeometry(380, 460, this.quality === "low" ? 44 : 72, this.quality === "low" ? 60 : 110);
    terrGeo.rotateX(-Math.PI / 2);
    terrGeo.translate(0, 0, -210);
    this.terrain = new THREE.Mesh(
      terrGeo,
      new THREE.ShaderMaterial({ vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, uniforms: this.terrU }),
    );
    this.terrain.renderOrder = -4; // after the road: its pixels under the road fail the depth test before they are shaded
    this.terrain.frustumCulled = false;
    this.scene.add(this.terrain);

    const setup = opts.car ?? DEFAULT_CAR;
    this.vehicle = buildVehicle(setup.model, setup.color);
    this.carObj = this.vehicle.group;
    this.scene.add(this.carObj);
    // soft studio environment → the clear-coated paint, glass and rims get real reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new RoomEnvironment();
    this.envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.45;
    envScene.dispose();
    pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight(0xcfeaff, 0x1a2a60, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(-4, 9, 6);
    this.scene.add(sun);
    const back = new THREE.DirectionalLight(0x9db4ff, 1.4);
    back.position.set(5, 3, -8);
    this.scene.add(back);
    this.scene.add(this.particles.points);
    this.scenery = new Scenery(this.scene, VIEW, (sPos, r) => {
      const bl = this.bioBlend(sPos);
      const b = BIOMES[r < bl.f ? bl.b : bl.a];
      return { type: b.scn, dens: b.dens * (this.quality === "low" ? 0.6 : 1) };
    });

    // snare geometric bursts
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const m = new THREE.LineSegments(G.shapes[i % 3], mat);
      m.visible = false;
      this.scene.add(m);
      this.bursts.push({ m, age: 9, mat, spin: 0 });
    }

    // post
    // multisampled HDR target: crisp car edges / neon lines without paying for a full-screen AA pass
    const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: opts.quality === "high" ? 4 : opts.quality === "medium" ? 2 : 0 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.55, 0.9);
    this.bloom.enabled = opts.quality !== "low";
    this.composer.addPass(this.bloom);
    this.post = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uKick: { value: 0 },
        uSnare: { value: 0 },
        uDrop: { value: 0 },
        uBlur: { value: 0 },
        uChroma: { value: 1 },
        uCrash: { value: 0 },
        uFlash: { value: 0 },
        uTime: { value: 0 },
        uFlashCol: { value: new THREE.Color(1, 0.4, 0.9) },
      },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: POST_FRAG,
    });
    this.composer.addPass(this.post);
    this.composer.addPass(new OutputPass());

    // audio graph
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = opts.volume;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.5;
    this.fft = new Uint8Array(this.analyser.frequencyBinCount);
    this.musicGain.connect(this.analyser);
    this.musicGain.connect(ctx.destination);
    const binHz = ctx.sampleRate / 1024;
    for (let j = 0; j < 32; j++) {
      const f0 = 40 * Math.pow(15000 / 40, j / 32);
      const f1 = 40 * Math.pow(15000 / 40, (j + 1) / 32);
      const lo = Math.max(1, Math.floor(f0 / binHz));
      this.bandBins.push([lo, Math.max(lo, Math.ceil(f1 / binHz) - 1)]);
    }

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.camera.position.set(0, 3.3, 8.5);
    this.updateColors(0.016, true);
    this.prewarm();
    this.lastNow = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.live = true;
    window.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("visibilitychange", this.onVis);
  }

  private buffer: AudioBuffer;

  /**
   * Compile every shader program and upload every geometry once, before the countdown starts,
   * so nothing stalls the first time an orb / obstacle / gate scrolls into view.
   */
  private prewarm() {
    const keys = ["orb", "obs0", "obs1", "obs2", "gate", "pillar", "strip", "shape0", "shape1", "shape2"];
    const vis: Visual[] = [];
    for (const k of keys) {
      const v = this.acquire(k);
      v.obj.position.set(0, 1, -20);
      vis.push(v);
    }
    try {
      this.renderer.compile(this.scene, this.camera);
      this.composer.render(0.0001);
    } catch {
      /* warming up is best effort */
    }
    for (const v of vis) this.release(v);
  }

  // adaptive resolution: keeps the frame rate steady on slower GPUs
  private scale = 1;
  private maxScale = 1;
  private ftAvg = 16;
  private live = false;
  private sizeKey = "";
  private ceil = 10;
  private lastRaise = -1e9;
  private lastDrop = -1e9;
  private ftCount = 0;
  private lastFrameAt = 0;
  private clockErr = 0;

  // ---------------- lifecycle ----------------
  start() {
    if (this.src) return;
    const s = this.ctx.createBufferSource();
    s.buffer = this.buffer;
    s.connect(this.musicGain);
    this.startCtx = this.ctx.currentTime + LEAD;
    s.start(this.startCtx);
    this.src = s;
    this.t = -LEAD;
    this.setState("running");
  }
  private setState(s: EngineState) {
    this.state = s;
    this.cb.onState(s);
  }
  pause() {
    if (this.state !== "running") return;
    this.ctx.suspend();
    this.setState("paused");
  }
  resume() {
    if (this.state !== "paused") return;
    this.ctx.resume().then(() => {
      this.lastNow = performance.now();
    });
    this.setState("running");
  }
  setVolume(v: number) {
    this.musicGain.gain.value = v;
  }
  setSfx(orb: boolean, crash: boolean) {
    this.opts.sfxOrb = orb;
    this.opts.sfxCrash = crash;
  }
  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("visibilitychange", this.onVis);
    this.ro.disconnect();
    try {
      this.src?.stop();
    } catch {
      /* already stopped */
    }
    this.src?.disconnect();
    this.musicGain.disconnect();
    this.analyser.disconnect();
    if (this.ctx.state === "suspended") this.ctx.resume();
    this.vehicle.dispose();
    this.envRT?.dispose();
    this.scenery.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  // ---------------- input ----------------
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      if (!e.repeat) this.steer(-1);
    } else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      if (!e.repeat) this.steer(1);
    } else if (e.key === "Escape" || e.key === "p" || e.key === "P") {
      if (this.state === "running") this.pause();
      else if (this.state === "paused") this.resume();
    } else return;
    e.preventDefault();
  };
  /** One press = exactly one adjacent lane; the destination is always a lane centre. */
  steer(dir: -1 | 1) {
    if (this.state !== "running") return;
    this.lane = clamp(this.lane + dir, 0, LANES - 1);
    this.target = (this.lane - (LANES - 1) / 2) * LANE_W;
  }
  private onVis = () => {
    if (document.hidden && this.state === "running") this.pause();
  };

  private resize() {
    const p = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(2, p.clientWidth);
    const h = Math.max(2, p.clientHeight);
    const key = `${w}x${h}@${this.scale.toFixed(3)}`;
    if (key === this.sizeKey) return; // setSize() wipes the drawing buffer – only do it when something really changed
    this.sizeKey = key;
    this.renderer.setPixelRatio(this.scale);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.scale);
    this.composer.setSize(w, h);
    this.bloom.setSize(Math.max(2, Math.round(w * this.scale * 0.5)), Math.max(2, Math.round(h * this.scale * 0.5)));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.particles.mat.uniforms.uPx.value = (h / 800) * this.renderer.getPixelRatio();
    // repaint right away: otherwise the browser would present the freshly cleared (black) buffer for one frame
    if (this.live && !this.disposed) this.composer.render(0.0001);
  }

  // ---------------- clock ----------------
  private measureAudio(): number | null {
    const c = this.ctx;
    const ts = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    if (ts && ts.contextTime && ts.performanceTime && c.state === "running") {
      return ts.contextTime + (performance.now() - ts.performanceTime) / 1000 - this.startCtx;
    }
    const lat = (c.outputLatency || 0) + (c.baseLatency || 0);
    return c.currentTime - lat - this.startCtx;
  }

  // ---------------- main loop ----------------
  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, Math.max(0.0001, (now - this.lastNow) / 1000));
    this.lastNow = now;
    if (this.state === "running") {
      this.t += dt;
      const m = this.measureAudio();
      if (m !== null) {
        // low-pass the (noisy) audio clock estimate and only ever nudge the game clock by a few percent per frame,
        // so the world never jitters even when the browser reports a coarse output timestamp
        this.clockErr += ((m - this.t) - this.clockErr) * 0.08;
        if (Math.abs(this.clockErr) > 0.2) {
          this.t += this.clockErr;
          this.clockErr = 0;
        } else {
          const nudge = clamp(this.clockErr * 0.12, -dt * 0.06, dt * 0.06);
          this.t += nudge;
          this.clockErr -= nudge;
        }
      }
    }
    this.update(dt, this.state === "running");
    this.composer.render(dt);
    this.adapt(now);
  };

  /**
   * Trade resolution for frame rate only when the GPU is clearly struggling, and win it back once it has
   * headroom (works on 60 Hz screens too). If a raise immediately fails, that level is capped for good.
   */
  private adapt(now: number) {
    const ft = this.lastFrameAt ? now - this.lastFrameAt : 16;
    this.lastFrameAt = now;
    if (this.state !== "running" || ft > 100) return;
    this.ftAvg += (ft - this.ftAvg) * 0.1;
    if (++this.ftCount < 40) return;
    this.ftCount = 0;
    const minScale = Math.min(this.maxScale, 0.6);
    const top = Math.min(this.maxScale, this.ceil);
    if (this.ftAvg > 20.5 && this.scale > minScale + 0.01) {
      // heavier drop the slower we are, so a weak GPU settles within a second or two
      const step = this.ftAvg > 30 ? 0.3 : 0.15;
      const next = Math.max(minScale, this.scale - step);
      if (now - this.lastRaise < 10000) this.ceil = next;
      this.lastDrop = now;
      this.setScale(next);
    } else if (this.ftAvg < 18 && this.scale < top - 0.01 && now - this.lastDrop > 5000) {
      this.lastRaise = now;
      this.setScale(Math.min(top, this.scale + 0.1));
    }
  }
  private setScale(v: number) {
    this.scale = v;
    this.ftAvg = 16.7;
    this.ftCount = -30; // skip the hitch caused by re-allocating the render targets
    this.resize();
  }

  private trigger(list: { t: number; s: number }[], ptr: number, fn: (s: number) => void, minS: number): number {
    const t = this.t;
    while (ptr < list.length && list[ptr].t <= t) {
      if (t - list[ptr].t < 0.14 && list[ptr].s >= minS) fn(list[ptr].s);
      ptr++;
    }
    return ptr;
  }

  private update(dt: number, live: boolean) {
    const a = this.a;
    const t = this.t;
    const fi = clamp(Math.round((t - a.frameT0) / a.frameDur), 0, a.frames - 1);
    const inten = a.intensity[fi];
    const build = a.build[fi];

    if (live) {
      this.kick *= Math.exp(-dt * 5.2);
      this.snare *= Math.exp(-dt * 6.5);
      this.hat *= Math.exp(-dt * 11);
      this.beatEnv *= Math.exp(-dt * 4);
      this.dropEnv *= Math.exp(-dt * 0.55);
      this.dropLong *= Math.exp(-dt * 0.16);
      this.flash *= Math.exp(-dt * 7);
      this.crash *= Math.exp(-dt * 3.2);
      this.roll *= Math.exp(-dt * 2.4);
      this.camKick *= Math.exp(-dt * 8);
      this.invuln = Math.max(0, this.invuln - dt);
      if (t >= 0) {
        this.ki = this.trigger(a.kicks, this.ki, (s) => this.onKick(s), 0.34);
        this.si = this.trigger(a.snares, this.si, (s) => this.onSnare(s), 0.38);
        this.hi = this.trigger(a.hats, this.hi, (s) => this.onHat(s), 0.2);
        while (this.bi < a.beats.length && a.beats[this.bi] <= t) {
          if (t - a.beats[this.bi] < 0.14) this.beatEnv = 1;
          this.bi++;
        }
        while (this.di < a.drops.length && a.drops[this.di] <= t) {
          if (t - a.drops[this.di] < 0.3) this.onDrop();
          this.di++;
        }
      }
    }
    const bassNow = a.bass[fi];
    this.bassSm += (bassNow - this.bassSm) * (1 - Math.exp(-dt * 18));

    // world state from music
    const speed = this.level.speedAt(t);
    this.speedSm += (speed - this.speedSm) * (1 - Math.exp(-dt * 3.8));
    const melody = a.melody[fi];
    const D0 = this.level.distAt(t);
    // which biome is the horizon showing? (look-ahead so the sky matches the ground that is coming)
    this.sampleBiome(D0 + 240);
    const B = this.bioNow;
    const curveT =
      (melody - 0.5) * 2.2 * (0.35 + 0.65 * inten) + this.dropLong * 0.6 * Math.sin(this.dropsPassed * 2.1) + Math.sin(D0 * 0.00085) * 0.8 * B.wind;
    this.curve += (curveT - this.curve) * (1 - Math.exp(-dt * 0.9));
    const hillT = (inten - 0.45) * 1.1 + this.dropLong * 0.5 + Math.sin(D0 * 0.00062 + 1.3) * 0.5 * B.roll;
    // the road only ever climbs or stays flat — a downhill crest would hide the road ahead until you reach it
    this.hill += (Math.max(0, hillT) - this.hill) * (1 - Math.exp(-dt * 0.8));

    this.updateColors(dt, false, melody);
    this.updateSpectrum(live);

    // uniforms
    const wScale = 1; // the road keeps a constant width — it never pumps with the beat
    const beatPos = a.beats.length ? (t - a.beats[0]) / a.beatPeriod : 0;
    for (const U of [this.roadU, this.terrU]) {
      U.uCurve.value = this.curve;
      U.uHill.value = this.hill;
      U.uNow.value = t;
      U.uDist.value = D0;
      U.uKick.value = this.kick;
      U.uSnare.value = this.snare;
      U.uBass.value = this.bassSm;
      U.uDrop.value = Math.min(1.2, this.dropEnv + this.dropLong * 0.3);
      U.uHat.value = this.hat;
      U.uBeat.value = beatPos;
      U.uKick.value = this.kick;
    }
    this.roadU.uWidth.value = wScale;
    this.roadU.uBeatPulse.value = this.beatEnv;
    this.terrU.uAmp.value = 3.5 + 8 * this.bassSm + 5 * inten + 3 * this.dropLong + 4.5 * this.kick + 1.5 * this.beatEnv;
    this.clock += dt;
    const E = this.envU;
    E.uMono.value = B.mono;
    E.uStars.value = B.stars;
    E.uCity.value = B.city;
    E.uSun.value = B.sun;
    E.uAurora.value = B.aurora;
    E.uClock.value = this.clock;
    this.fogObj.color.copy(this.pal.fog);
    const S = this.skyU;
    S.uBeat.value = beatPos;
    S.uKick.value = this.kick;
    S.uSnare.value = this.snare;
    S.uHat.value = this.hat;
    S.uDrop.value = this.dropEnv;
    S.uBuild.value = build;
    S.uInt.value = inten;
    this.sky.position.copy(this.camera.position);

    // player: critically damped spring towards the centre of the chosen lane (smooth ease-in / ease-out)
    {
      const W = 22;
      const steps = Math.max(1, Math.ceil(dt / 0.008));
      const h = dt / steps;
      let v = this.vx;
      let x = this.px;
      for (let i = 0; i < steps; i++) {
        v += (W * W * (this.target - x) - 2 * W * v) * h;
        x += v * h;
      }
      // Finish exactly on the lane centre instead of approaching it forever asymptotically.
      if (Math.abs(this.target - x) < 0.001 && Math.abs(v) < 0.02) {
        x = this.target;
        v = 0;
      }
      this.px = x;
      this.vx = v;
      this.vxSm += (v - this.vxSm) * (1 - Math.exp(-dt * 25));
    }
    const carX = this.px * wScale;
    this.carObj.position.set(carX, 0, 0);
    this.carObj.rotation.z = clamp(-this.vxSm * 0.009, -0.3, 0.3);
    this.carObj.rotation.y = clamp(-this.vxSm * 0.006, -0.22, 0.22);
    // Keep the chassis planted: music-reactive lighting remains, but the car no longer bounces on kicks.
    this.carObj.position.y = 0.04;
    this.carObj.visible = this.invuln <= 0 || Math.floor(this.invuln * 14) % 2 === 0;
    if (live) this.vehicle.update(dt, this.speedSm);

    // items
    this.updateItems(D0, t, wScale, live, dt);
    this.scenery.update(
      D0,
      (d) => {
        this.warp(d);
        return { x: this.wx, y: this.wy, p: this.wp };
      },
      { kick: this.kick, bass: this.bassSm, snare: this.snare, hat: this.hat, beat: this.beatEnv, c1: this.cc1, c2: this.cc2, c3: this.cc3, sunBot: this.pal.sunBot, fog: this.pal.fog },
      this.clock,
    );

    // trail particles
    if (live && this.state === "running" && t > -1) {
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -0.65 : 0.65;
        this.particles.spawn(carX + side, 0.7, 2.3, (Math.random() - 0.5) * 0.4, 0.25 + Math.random() * 0.45, 0, i === 0 ? this.cc1 : this.cc2, 0.45, 0.8, 2.0);
      }
    }
    this.particles.update(live ? dt : 0, this.speedSm);

    // game rules
    if (live && t >= 0 && this.state === "running") {
      const mult = 1 + Math.min(7, Math.floor(this.streak / 8));
      this.score += 20 * mult * dt;
      if (t >= a.duration - 0.05) this.finish(true);
    }

    this.updateCamera(dt, inten, build, carX);
    this.updateBursts(dt);
    this.updatePost(dt, inten, build);

    // hud
    const nowMs = performance.now();
    if (nowMs - this.lastHud > 100) {
      this.lastHud = nowMs;
      const mult = 1 + Math.min(7, Math.floor(this.streak / 8));
      let label = "ATMOSPHERE";
      if (t < 0) label = "GET READY";
      else if (this.dropLong > 0.45) label = "DROP";
      else if (build > 0.25) label = "BUILD-UP";
      else if (inten > 0.62) label = "OVERDRIVE";
      else if (inten > 0.3) label = "CRUISE";
      const beatIdx = a.beats.length ? Math.floor(beatPos) : 0;
      this.cb.onHud({
        t,
        duration: a.duration,
        score: Math.floor(this.score),
        streak: this.streak,
        mult,
        shield: this.shield,
        label,
        intensity: inten,
        beat: (((beatIdx - a.downbeatPhase) % 4) + 4) % 4,
        countdown: t < 0 ? Math.ceil(-t) : 0,
        orbs: this.orbs,
        orbsTotal: this.level.orbCount,
        hits: this.hits,
        bpm: a.bpm,
        kick: this.kick,
        snare: this.snare,
        hat: this.hat,
        bass: this.bassSm,
        speed: this.speedSm,
      });
    }
  }

  // ---------------- music events ----------------
  private onKick(s: number) {
    this.kick = Math.max(this.kick, s);
    this.pulseIdx = (this.pulseIdx + 1) % 4;
    this.pulses[this.pulseIdx].set(this.t, s, 0, 0);
    const n = Math.round(12 + 14 * s);
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1;
      this.particles.spawn(
        side * (ROAD_HALF + 0.3 + Math.random() * 1.2) + this.wx,
        0.2,
        -(4 + Math.random() * 60),
        side * (1 + Math.random() * 5),
        5 + Math.random() * 9 * s,
        0,
        i % 3 === 0 ? this.cc2 : this.cc1,
        0.9 + Math.random() * 0.5,
        1.1 + Math.random(),
        2.4,
      );
    }
  }
  private onSnare(s: number) {
    this.snare = Math.max(this.snare, s);
    const b = this.bursts.find((x) => x.age > 1.2) ?? this.bursts[0];
    b.age = 0;
    b.m.visible = true;
    b.m.position.set((Math.random() - 0.5) * 60, 14 + Math.random() * 26, -230 - Math.random() * 40);
    b.m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    b.spin = 1 + Math.random() * 2;
    (b.mat.color as THREE.Color).copy(Math.random() < 0.5 ? this.cc1 : this.cc2).multiplyScalar(2.0);
    for (let i = 0; i < 6; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 5 + Math.random() * 12;
      this.particles.spawn(this.wx + (Math.random() - 0.5) * 18, 3 + Math.random() * 6, -(25 + Math.random() * 70), Math.cos(ang) * sp, Math.sin(ang) * sp * 0.6, 0, i % 2 ? this.cc1 : this.cc2, 0.6, 1.2, 2.4);
    }
  }
  private onHat(s: number) {
    this.hat = Math.max(this.hat, s);
    for (let i = 0; i < 5; i++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      this.particles.spawn(side * (9 + Math.random() * 24) + this.wx, 0.5 + Math.random() * 5, -(15 + Math.random() * 120), 0, 2 + Math.random() * 2.5, 0, this.cc2, 0.4, 0.6, 2.4);
    }
  }
  private onDrop() {
    this.dropEnv = 1;
    this.dropLong = 1;
    this.dropsPassed++;
    this.cb.onToast("DROP", "#ffffff");
    for (let i = 0; i < 70; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 8 + Math.random() * 42;
      this.particles.spawn(this.wx, 3 + Math.random() * 3, -30 - Math.random() * 60, Math.cos(ang) * sp, Math.sin(ang) * sp * 0.7, 0, [this.cc1, this.cc2, this.cc3][i % 3], 1.2 + Math.random() * 0.8, 1.8 + Math.random() * 1.6, 2.6);
    }
    for (const b of this.bursts) {
      b.age = 0;
      b.m.visible = true;
      b.m.position.set((Math.random() - 0.5) * 120, 20 + Math.random() * 40, -260);
      b.spin = 1 + Math.random() * 2;
      (b.mat.color as THREE.Color).copy(this.cc2).multiplyScalar(1.1);
    }
  }

  // ---------------- biomes ----------------
  /** Which two biomes are we between at world distance `s`, and how far across (0..1)? Mirrors the GLSL. */
  private bioBlend(s: number) {
    const p = s / this.stride;
    const i0 = Math.floor(p);
    const f = smoothstep(0.45, 1.0, p - i0);
    const n = BIOMES.length;
    return { a: ((i0 % n) + n) % n, b: (((i0 + 1) % n) + n) % n, f };
  }
  private sampleBiome(s: number) {
    const { a, b, f } = this.bioBlend(s);
    const A = BIOMES[a];
    const Bq = BIOMES[b];
    for (const k of NUM) this.bioNow[k] = A[k] + (Bq[k] - A[k]) * f;
    for (const k of ["c1", "c2", "c3", "fog", "sunTop", "sunBot"] as const) this.bioPal[k].copy(A.pal[k]).lerp(Bq.pal[k], f);
  }

  // ---------------- visuals ----------------
  private updateColors(dt: number, instant: boolean, melody = 0.5) {
    const target = this.bioPal;
    const k = instant ? 1 : 1 - Math.exp(-dt * 1.6);
    this.pal.c1.lerp(target.c1, k);
    this.pal.c2.lerp(target.c2, k);
    this.pal.c3.lerp(target.c3, k);
    this.pal.fog.lerp(target.fog, k);
    this.pal.sunTop.lerp(target.sunTop, k);
    this.pal.sunBot.lerp(target.sunBot, k);
    // melodic contour rotates hue slightly
    const dh = (melody - 0.5) * 0.14;
    this.cc1.copy(this.pal.c1).offsetHSL(dh, 0, 0);
    this.cc2.copy(this.pal.c2).offsetHSL(dh, 0, 0);
    this.cc3.copy(this.pal.c3).offsetHSL(dh * 0.6, 0, 0);
  }

  private updateSpectrum(live: boolean) {
    if (live) {
      this.analyser.getByteFrequencyData(this.fft);
      for (let j = 0; j < 32; j++) {
        const [lo, hi] = this.bandBins[j];
        let m = 0;
        for (let k = lo; k <= hi; k++) m = Math.max(m, this.fft[k]);
        const v = Math.pow(m / 255, 1.6) * (1 + (j / 32) * 1.1);
        this.spec[j] += (v - this.spec[j]) * (v > this.spec[j] ? 0.7 : 0.2);
      }
    } else for (let j = 0; j < 32; j++) this.spec[j] *= 0.9;
  }

  private warp(d: number) {
    const dd = Math.max(0, d);
    this.wx = this.curve * dd * dd * 0.0006;
    let p = 0;
    for (const v of this.pulses) {
      const age = this.t - v.x;
      const fade = clamp(1 - age / 2.0, 0, 1);
      const q = (dd - age * 110) / 14;
      p += v.y * fade * Math.exp(-q * q);
    }
    // road + objects on it only follow the slow track curvature; the beat bump is exposed separately for the scenery
    this.wy = this.hill * dd * dd * 0.0003;
    this.wp = p * 2.2 * smoothstep(6, 40, dd);
  }

  private acquire(key: string): Visual {
    const list = this.pool.get(key);
    const v = list && list.length ? list.pop()! : buildVisual(key);
    this.scene.add(v.obj);
    return v;
  }
  private release(v: Visual) {
    this.scene.remove(v.obj);
    let list = this.pool.get(v.key);
    if (!list) this.pool.set(v.key, (list = []));
    list.push(v);
  }
  private keyOf(it: Item) {
    switch (it.kind) {
      case "orb":
        return "orb";
      case "obs":
        return "obs" + it.type;
      case "shape":
        return "shape" + it.variant;
      default:
        return it.kind;
    }
  }

  private updateItems(D0: number, t: number, wScale: number, live: boolean, dt: number) {
    const items = this.level.items;
    // spawn
    while (this.spawnPtr < items.length) {
      const it = items[this.spawnPtr];
      const d = this.level.distAt(it.t) - D0;
      if (d > VIEW) break;
      this.spawnPtr++;
      if (d < -15 || it.kind === "strip") continue;
      this.active.push({ item: it, v: this.acquire(this.keyOf(it)) });
    }
    const flashK = 1 + 1.5 * this.kick + 0.5 * this.beatEnv;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const { item, v } = this.active[i];
      const d = this.level.distAt(item.t) - D0;
      if (d < -24) {
        this.release(v);
        this.active.splice(i, 1);
        continue;
      }
      this.warp(d);
      const age = t - item.t;
      const pass = age > 0 ? Math.exp(-age * 5) : 0;
      const appear = smoothstep(VIEW, VIEW - 60, d);
      const o = v.obj;
      let role: THREE.Color = this.cc1;
      let bright = flashK + 2.2 * pass;
      switch (item.kind) {
        case "orb": {
          const it = item as OrbItem;
          o.position.set(it.x * wScale + this.wx, 1.25 + 0.65 * this.beatEnv + 0.25 * this.kick + this.wy, -d);
          o.rotation.y += dt * 3;
          const sc = (it.big ? 1.9 : 1.1) * (1 + 0.5 * this.kick) * appear * (it.done ? 0 : 1);
          o.scale.setScalar(Math.max(0.001, sc));
          role = it.big ? this.tmp.setRGB(1, 0.8, 0.25) : this.cc2;
          if (live && !it.done && d < 0.9) {
            it.done = true;
            if (Math.abs(this.px - it.x) < (it.big ? 2.5 : 1.9)) this.collect(it);
            else this.missOrb();
          }
          break;
        }
        case "obs": {
          const it = item as ObsItem;
          o.position.set(it.x * wScale + this.wx, this.wy, -d);
          o.scale.set(1 + 0.1 * this.kick, (1 + 0.32 * this.kick) * appear + 0.001, 1 + 0.1 * this.kick);
          if (it.type === 2) o.rotation.y += dt * 1.5 + this.snare * 0.1;
          role = this.cc1;
          bright = 1.2 + 1.4 * this.kick + 1.0 * pass;
          if (live && !it.done && Math.abs(d) < 1.9 && Math.abs(this.px - it.x) < 1.25 + 0.8) {
            it.done = true;
            this.crashInto(it);
          }
          break;
        }
        case "gate": {
          const it = item as StructItem;
          const sc = (it.down ? 1.18 : 1) * (1 + 0.2 * this.bassSm + 0.14 * this.kick + 0.1 * pass) * appear;
          o.position.set(this.wx, 1.2 + this.wy, -d);
          o.scale.setScalar(Math.max(0.001, sc));
          role = it.beatIdx % 2 ? this.cc1 : this.cc2;
          if (it.down) role = this.tmp.copy(role).lerp(this.cc3, 0.5);
          bright = 0.9 + 2.2 * this.kick + 3 * pass + (it.down ? 0.6 : 0);
          break;
        }
        case "pillar": {
          const it = item as StructItem;
          o.position.set(this.wx, this.wy, -d);
          const h = (5 + 5 * it.strength + 9 * this.bassSm + 3.5 * this.kick + 2 * pass) * appear + 0.01;
          for (const c of o.children) {
            if (c.name === "pf" || c.name === "pe") {
              c.scale.set(1.0 + 0.35 * this.kick, h, 1.0 + 0.35 * this.kick);
              c.position.y = h / 2;
            } else if (c.name === "pc") {
              c.scale.set(1.3 + 0.5 * this.kick, 0.4 + 0.25 * this.kick, 1.3 + 0.5 * this.kick);
              c.position.y = h + 0.1;
            }
          }
          role = it.variant === 0 ? this.cc3 : it.variant === 1 ? this.cc1 : this.cc2;
          bright = 0.8 + 1.7 * this.kick + 2.6 * pass;
          break;
        }
        case "strip": {
          const it = item as StructItem;
          o.position.set(this.wx, this.wy + 0.02, -d);
          o.scale.set(wScale, 1, 1);
          role = it.down ? this.cc1 : this.cc2;
          bright = (it.down ? 1.3 : 0.7) + 3.2 * pass;
          break;
        }
        case "shape": {
          const it = item as StructItem;
          o.position.set(it.x + this.wx, it.y + this.wy + 3.2 * this.bassSm + 1.6 * this.kick, -d);
          const sc = (3.2 + 2.2 * it.strength) * (1 + 0.6 * this.kick + 0.25 * pass + 0.15 * this.snare) * appear;
          o.scale.setScalar(Math.max(0.001, sc));
          o.rotation.set(it.variant * 1.7 + D0 * 0.012 + 0.35 * this.kick, it.beatIdx * 0.7 + D0 * 0.02 + 0.5 * this.snare, 0);
          role = it.variant === 0 ? this.cc1 : it.variant === 1 ? this.cc2 : this.cc3;
          bright = 0.8 + 0.9 * this.snare + 1.2 * this.kick;
          break;
        }
      }
      if (item.kind === "gate" || item.kind === "pillar" || item.kind === "shape" || item.kind === "strip") {
        // background structures: capped brightness, fading out with distance so they never stack into a white wall
        const far = 1 - 0.82 * smoothstep(60, 300, d);
        const k = item.kind === "pillar" ? 0.5 : item.kind === "shape" ? 0.55 : item.kind === "strip" ? 0.7 : 0.6;
        bright = Math.min(bright, 2.3) * far * k;
      } else if (item.kind === "obs") {
        bright = Math.min(bright, 2.4);
      }
      for (const p of v.parts) {
        p.mat.color.copy(role).multiplyScalar(p.k * bright * 0.5);
      }
    }
  }

  private collect(it: OrbItem) {
    this.orbs++;
    this.streak++;
    this.maxStreak = Math.max(this.maxStreak, this.streak);
    const mult = 1 + Math.min(7, Math.floor(this.streak / 8));
    this.score += (it.big ? 800 : 160) * mult;
    this.shield = Math.min(100, this.shield + (it.big ? 10 : 2.2));
    if (this.opts.sfxOrb !== false) this.ping(this.streak, it.big);
    const c = it.big ? this.tmp.setRGB(1, 0.85, 0.3) : this.cc2;
    for (let i = 0; i < (it.big ? 40 : 14); i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 8;
      this.particles.spawn(it.x + Math.cos(ang) * 0.4, 1.3, 0.2, Math.cos(ang) * sp, Math.sin(ang) * sp + 2, (Math.random() - 0.5) * 6, c, 0.6, 1.2, 2.6, 0.6);
    }
    if (this.streak > 0 && this.streak % 8 === 0) this.cb.onToast(`x${1 + Math.min(7, Math.floor(this.streak / 8))} COMBO`, "#22e5ff");
  }
  private missOrb() {
    if (this.streak >= 8) this.cb.onToast("COMBO LOST", "#ff5a8a");
    this.streak = 0;
  }
  private crashInto(_it: ObsItem) {
    if (this.invuln > 0) return;
    this.hits++;
    this.streak = 0;
    this.shield -= 25;
    this.invuln = 1.4;
    this.crash = 1;
    this.flash = 0.6;
    this.camKick = 1.5;
    this.roll = 0.12;
    if (this.opts.sfxCrash !== false) this.crashSfx();
    for (let i = 0; i < 90; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 4 + Math.random() * 18;
      this.particles.spawn(this.px, 0.8, -1, Math.cos(ang) * sp, Math.abs(Math.sin(ang)) * sp, (Math.random() - 0.5) * 20, i % 2 ? this.tmp.setRGB(1, 0.2, 0.2) : this.tmp.setRGB(1, 0.7, 0.2), 0.9, 1.8, 2.8, 0.8);
    }
    this.cb.onToast("IMPACT", "#ff4466");
    if (this.shield <= 0) {
      this.shield = 0;
      this.finish(false);
    }
  }

  private finish(completed: boolean) {
    if (this.state !== "running") return;
    this.setState(completed ? "done" : "over");
    if (!completed) {
      const g = this.musicGain.gain;
      g.cancelScheduledValues(this.ctx.currentTime);
      g.setValueAtTime(g.value, this.ctx.currentTime);
      g.linearRampToValueAtTime(0, this.ctx.currentTime + 0.8);
    }
    this.cb.onEnd({
      completed,
      score: Math.floor(this.score),
      orbs: this.orbs,
      orbsTotal: this.level.orbCount,
      hits: this.hits,
      maxStreak: this.maxStreak,
      duration: this.a.duration,
      reached: Math.max(0, this.t),
    });
  }

  // ---------------- sfx ----------------
  private ping(streak: number, big: boolean) {
    const c = this.ctx;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const n = scale[streak % scale.length] + (big ? 12 : 0);
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "triangle";
    o.frequency.value = 660 * Math.pow(2, n / 12);
    const t0 = c.currentTime;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.12 * this.opts.volume + 0.02, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + (big ? 0.5 : 0.22));
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + 0.55);
  }
  private crashSfx() {
    const c = this.ctx;
    const t0 = c.currentTime;
    const len = Math.floor(c.sampleRate * 0.5);
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const s = c.createBufferSource();
    s.buffer = b;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(5000, t0);
    lp.frequency.exponentialRampToValueAtTime(200, t0 + 0.45);
    const g = c.createGain();
    g.gain.value = 0.5 * Math.max(0.3, this.opts.volume);
    s.connect(lp).connect(g).connect(c.destination);
    s.start(t0);
  }

  // ---------------- camera & post ----------------
  private updateCamera(dt: number, inten: number, build: number, carX: number) {
    const cam = this.camera;
    const spd = clamp((this.speedSm - 50) / 50, -0.2, 1.4);
    // the frame never pumps with the beat: only the slow song intensity, speed and crashes move the camera
    // narrow (portrait) screens get a slightly wider lens so the outer lanes still fit
    const narrow = clamp(1.25 - cam.aspect, 0, 0.9);
    const fov = 68 + 2 * inten + 4 * build + 5 * this.camKick + 7 * spd + narrow * 14;
    cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 6));
    cam.updateProjectionMatrix();
    const shake = 0.008 + 0.25 * this.crash;
    const ts = this.t * 37;
    const sx = Math.sin(ts) * shake;
    const sy = Math.cos(ts * 1.3) * shake;
    // follow the car sideways a bit more, so the outer lanes are never near the screen edge
    const camX = carX * 0.74;
    let camY = 3.2 - 0.4 * this.camKick + 0.3 * build;
    let camZ = 8.6 - 0.8 * this.camKick + 0.8 * build;

    // Framing guarantee: the nearest (rear) corners of the car must always be inside the frame, with a margin.
    // Horizontal half-extent at depth d is  d * tan(fov/2) * aspect  →  pull the camera back until it fits.
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect;
    const sideOff = Math.abs(carX - camX) + 1.75; // car half-width + roll / yaw swing + visual margin
    const needDepth = (sideOff * 1.14) / Math.max(0.1, tanH);
    const rearZ = 2.6; // distance of the car's rear bumper from its centre
    camZ = Math.max(camZ, needDepth + rearZ);
    camY += Math.max(0, camZ - 9.4) * 0.22; // keep the same viewing angle when pulled back

    cam.position.set(camX + sx, camY + sy, camZ);
    this.warp(40);
    cam.lookAt(carX * 0.5 + this.wx * 0.5, 1.6 + this.wy * 0.5, -26);
    cam.rotateZ(this.roll - this.vxSm * 0.0018 + Math.sin(ts * 0.7) * 0.004 * this.crash);
  }

  private updateBursts(dt: number) {
    for (const b of this.bursts) {
      if (b.age > 1.2) {
        b.m.visible = false;
        continue;
      }
      b.age += dt;
      const k = b.age / 1.2;
      b.m.scale.setScalar(8 + 40 * k);
      b.m.rotation.x += dt * b.spin;
      b.m.rotation.y += dt * b.spin * 0.7;
      b.mat.opacity = (1 - k) * 0.45;
    }
  }

  private updatePost(dt: number, inten: number, build: number) {
    const u = this.post.uniforms;
    // the whole picture stays steady — no beat blur, no beat flash, no beat chromatic wobble
    u.uKick.value = 0;
    u.uSnare.value = 0;
    u.uDrop.value = 0;
    u.uBlur.value = 0.0015 + 0.006 * Math.max(0, (this.speedSm - 50) / 70) + 0.003 * build;
    u.uChroma.value = 0.3;
    u.uCrash.value = Math.min(1, this.crash) * 0.5;
    u.uFlash.value = this.flash * 0.09; // only crashes set this
    u.uTime.value += dt;
    (u.uFlashCol.value as THREE.Color).copy(this.cc1).lerp(this.tmp.setRGB(1, 1, 1), 0.5);
    this.bloom.strength = 0.2 - 0.06 * inten;
    this.bloom.radius = 0.45;
    this.bloom.threshold = 1.0;
  }
}
