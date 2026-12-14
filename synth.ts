/**
 * Offline synthwave track generator.
 * Renders a complete song (intro, groove, breakdown, build-up, DROP, outro) into an AudioBuffer
 * with an OfflineAudioContext. The result is treated like any user-supplied file: the game
 * analyses the rendered PCM, it never reads the "score" used to create it.
 */

export type SectionKind = "intro" | "groove" | "break" | "build" | "drop" | "outro";

export interface TrackPreset {
  id: string;
  name: string;
  tagline: string;
  bpm: number;
  root: number; // midi
  chords: { off: number; minor: boolean }[];
  layout: [SectionKind, number][];
  arp: number[];
  seed: number;
  leadOct: number;
  bassStyle: 0 | 1 | 2;
  accent: string;
}

export const PRESETS: TrackPreset[] = [
  {
    id: "neon-horizon",
    name: "Neon Horizon",
    tagline: "118 BPM · A minor · classic outrun",
    bpm: 118,
    root: 45,
    chords: [
      { off: 0, minor: true },
      { off: -4, minor: false },
      { off: 3, minor: false },
      { off: -2, minor: false },
    ],
    layout: [
      ["intro", 8],
      ["groove", 8],
      ["break", 4],
      ["build", 4],
      ["drop", 16],
      ["break", 8],
      ["build", 4],
      ["drop", 16],
      ["outro", 8],
    ],
    arp: [0, 1, 2, 3, 2, 1, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1],
    seed: 1984,
    leadOct: 0,
    bassStyle: 0,
    accent: "#ff3df0",
  },
  {
    id: "chrome-drive",
    name: "Chrome Drive",
    tagline: "128 BPM · E minor · night highway",
    bpm: 128,
    root: 40,
    chords: [
      { off: 0, minor: true },
      { off: -4, minor: false },
      { off: 3, minor: false },
      { off: -2, minor: false },
    ],
    layout: [
      ["intro", 4],
      ["groove", 8],
      ["build", 4],
      ["drop", 16],
      ["break", 4],
      ["build", 4],
      ["drop", 16],
      ["break", 4],
      ["build", 4],
      ["drop", 8],
      ["outro", 4],
    ],
    arp: [0, 2, 4, 2, 1, 3, 5, 3, 0, 2, 4, 2, 5, 4, 3, 1],
    seed: 2077,
    leadOct: 0,
    bassStyle: 1,
    accent: "#22e5ff",
  },
  {
    id: "laser-pulse",
    name: "Laser Pulse",
    tagline: "140 BPM · D minor · hyper arcade",
    bpm: 140,
    root: 38,
    chords: [
      { off: 0, minor: true },
      { off: 5, minor: true },
      { off: -4, minor: false },
      { off: -5, minor: false },
    ],
    layout: [
      ["intro", 4],
      ["groove", 8],
      ["build", 4],
      ["drop", 16],
      ["break", 8],
      ["build", 4],
      ["drop", 16],
      ["outro", 8],
    ],
    arp: [0, 3, 1, 4, 2, 5, 3, 4, 0, 3, 1, 4, 2, 5, 4, 3],
    seed: 4242,
    leadOct: 1,
    bassStyle: 2,
    accent: "#a855f7",
  },
];

function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const SCALE = [0, 2, 3, 5, 7, 8, 10];

export async function synthesizeTrack(p: TrackPreset, onProgress?: (p: number) => void): Promise<AudioBuffer> {
  // 32 kHz is plenty for this music and renders ~27% faster than 44.1 kHz (important on phones)
  const sr = 32000;
  const spb = 60 / p.bpm;
  const bar = spb * 4;
  const s16 = spb / 4;
  const totalBars = p.layout.reduce((a, [, n]) => a + n, 0);
  const dur = totalBars * bar + 2.5;
  const oc = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
  const rnd = mulberry32(p.seed);

  // ---------- buses ----------
  const gapGain = oc.createGain();
  const comp = oc.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 12;
  comp.ratio.value = 5;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  const master = oc.createGain();
  master.gain.value = 0.9;
  gapGain.connect(comp);
  comp.connect(master);
  master.connect(oc.destination);

  const drumBus = oc.createGain();
  const bassPump = oc.createGain();
  const bassBus = oc.createGain();
  const musicPump = oc.createGain();
  const musicBus = oc.createGain();
  const fxBus = oc.createGain();
  drumBus.connect(gapGain);
  bassBus.connect(bassPump).connect(gapGain);
  musicBus.connect(musicPump).connect(gapGain);
  fxBus.connect(gapGain);

  // reverb
  const irLen = Math.floor(sr * 2.4);
  const ir = oc.createBuffer(2, irLen, sr);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < irLen; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / irLen, 3.2);
  }
  const conv = oc.createConvolver();
  conv.buffer = ir;
  const revSend = oc.createGain();
  const revRet = oc.createGain();
  revRet.gain.value = 0.55;
  revSend.connect(conv).connect(revRet).connect(gapGain);

  // ping-pong-ish delay
  const dlySend = oc.createGain();
  const dL = oc.createDelay(2);
  const dR = oc.createDelay(2);
  dL.delayTime.value = spb * 0.75;
  dR.delayTime.value = spb * 0.5;
  const fbL = oc.createGain();
  const fbR = oc.createGain();
  fbL.gain.value = 0.38;
  fbR.gain.value = 0.38;
  const merger = oc.createChannelMerger(2);
  const dlyRet = oc.createGain();
  dlyRet.gain.value = 0.4;
  dlySend.connect(dL);
  dlySend.connect(dR);
  dL.connect(fbL).connect(dL);
  dR.connect(fbR).connect(dR);
  dL.connect(merger, 0, 0);
  dR.connect(merger, 0, 1);
  merger.connect(dlyRet).connect(gapGain);

  // noise
  const noiseBuf = oc.createBuffer(1, sr * 2, sr);
  {
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  }
  const noiseSrc = (t: number, dur2: number, loop = false) => {
    const s = oc.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = loop;
    s.start(t, rnd() * 1.5);
    s.stop(t + dur2);
    return s;
  };

  // ---------- voices ----------
  const kick = (t: number, v = 1) => {
    const o = oc.createOscillator();
    const g = oc.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(175, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    o.connect(g).connect(drumBus);
    o.start(t);
    o.stop(t + 0.45);
  };

  const snare = (t: number, v = 1) => {
    const n = noiseSrc(t, 0.3);
    const bp = oc.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2600;
    bp.Q.value = 0.6;
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.55 * v, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    n.connect(bp).connect(g);
    g.connect(drumBus);
    const rs = oc.createGain();
    rs.gain.value = 0.5;
    g.connect(rs).connect(revSend);
    const o = oc.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    const og = oc.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.35 * v, t + 0.002);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    o.connect(og).connect(drumBus);
    o.start(t);
    o.stop(t + 0.13);
  };

  const hat = (t: number, v = 1, open = false) => {
    const d = open ? 0.2 : 0.045;
    const n = noiseSrc(t, d + 0.02);
    const hp = oc.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 8200;
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.2 * v, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.001, t + d);
    n.connect(hp).connect(g).connect(drumBus);
  };

  const crash = (t: number, v = 1) => {
    const n = noiseSrc(t, 2.6);
    const hp = oc.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 5200;
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.38 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    n.connect(hp).connect(g);
    g.connect(fxBus);
    const rs = oc.createGain();
    rs.gain.value = 0.3;
    g.connect(rs).connect(revSend);
  };

  const boom = (t: number) => {
    const o = oc.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 1.4);
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(1.0, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
    o.connect(g).connect(fxBus);
    o.start(t);
    o.stop(t + 1.7);
  };

  const bassNote = (t: number, d: number, midi: number, v = 1) => {
    const o = oc.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = mtof(midi);
    const lp = oc.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + d * 0.9);
    const g = oc.createGain();
    // legato envelope: notes overlap slightly so a rolling bassline has no gaps (no fake "kicks")
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.2 * v, t + 0.014);
    g.gain.setValueAtTime(0.2 * v, t + d - 0.014);
    g.gain.linearRampToValueAtTime(0.0001, t + d);
    o.connect(lp).connect(g).connect(bassBus);
    const s = oc.createOscillator();
    s.type = "sine";
    s.frequency.value = mtof(midi - 12);
    const sg = oc.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.linearRampToValueAtTime(0.22 * v, t + 0.014);
    sg.gain.setValueAtTime(0.22 * v, t + d - 0.014);
    sg.gain.linearRampToValueAtTime(0.0001, t + d);
    s.connect(sg).connect(bassBus);
    o.start(t);
    s.start(t);
    o.stop(t + d + 0.02);
    s.stop(t + d + 0.02);
  };

  const pad = (t: number, d: number, notes: number[], v: number, bright = 1100) => {
    const lp = oc.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(bright * 0.6, t);
    lp.frequency.linearRampToValueAtTime(bright, t + d * 0.6);
    lp.Q.value = 0.8;
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + Math.min(0.5, d * 0.3));
    g.gain.setValueAtTime(v, t + d - 0.15);
    g.gain.linearRampToValueAtTime(0.0001, t + d + 0.25);
    lp.connect(g);
    g.connect(musicBus);
    const rs = oc.createGain();
    rs.gain.value = 0.35;
    g.connect(rs).connect(revSend);
    for (const n of notes) {
      for (const det of [-9, 9]) {
        const o = oc.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(n);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + d + 0.3);
      }
    }
  };

  const arpNote = (t: number, d: number, midi: number, v: number, bright: number) => {
    const o = oc.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = mtof(midi);
    const lp = oc.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 3;
    lp.frequency.setValueAtTime(bright, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(300, bright * 0.2), t + d);
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.11 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(lp).connect(g);
    g.connect(musicBus);
    const ds = oc.createGain();
    ds.gain.value = 0.55;
    g.connect(ds).connect(dlySend);
    o.start(t);
    o.stop(t + d + 0.02);
  };

  const leadNote = (t: number, d: number, midi: number, v: number) => {
    const lp = oc.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3400;
    lp.Q.value = 1.2;
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.13 * v, t + 0.012);
    g.gain.setValueAtTime(0.1 * v, t + Math.max(0.02, d - 0.06));
    g.gain.linearRampToValueAtTime(0.0001, t + d + 0.04);
    lp.connect(g);
    g.connect(musicBus);
    const rs = oc.createGain();
    rs.gain.value = 0.45;
    g.connect(rs).connect(revSend);
    const ds = oc.createGain();
    ds.gain.value = 0.4;
    g.connect(ds).connect(dlySend);
    const lfo = oc.createOscillator();
    lfo.frequency.value = 5.5;
    const lg = oc.createGain();
    lg.gain.value = 7;
    lfo.connect(lg);
    for (const [type, det] of [
      ["sawtooth", -8],
      ["sawtooth", 8],
      ["square", 0],
    ] as const) {
      const o = oc.createOscillator();
      o.type = type;
      o.frequency.value = mtof(midi);
      o.detune.value = det;
      lg.connect(o.detune);
      o.connect(lp);
      o.start(t);
      o.stop(t + d + 0.08);
    }
    lfo.start(t);
    lfo.stop(t + d + 0.08);
  };

  const riser = (t: number, d: number) => {
    const n = noiseSrc(t, d, true);
    const bp = oc.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(250, t);
    bp.frequency.exponentialRampToValueAtTime(9000, t + d);
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.32, t + d);
    n.connect(bp).connect(g);
    g.connect(fxBus);
    const rs = oc.createGain();
    rs.gain.value = 0.3;
    g.connect(rs).connect(revSend);
    const o = oc.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(1760, t + d);
    const og = oc.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.05, t + d);
    const lp = oc.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2500;
    o.connect(lp).connect(og).connect(fxBus);
    o.start(t);
    o.stop(t + d);
  };

  const duck = (t: number, depth = 0.22) => {
    musicPump.gain.setValueAtTime(depth, t);
    musicPump.gain.linearRampToValueAtTime(1, t + spb * 0.6);
    bassPump.gain.setValueAtTime(0.08, t);
    bassPump.gain.linearRampToValueAtTime(1, t + spb * 0.55);
  };

  // ---------- arrangement ----------
  type BarInfo = { kind: SectionKind; i: number; len: number };
  const bars: BarInfo[] = [];
  for (const [kind, n] of p.layout) for (let i = 0; i < n; i++) bars.push({ kind, i, len: n });

  const phrases = new Map<string, { step: number; len: number; deg: number }[]>();
  const templates = [
    [0, 3, 6, 10, 12],
    [0, 2, 4, 8, 10, 12, 14],
    [0, 4, 8, 12],
    [0, 3, 6, 8, 11, 14],
  ];
  const degOfChord = (off: number) => {
    const pc = (off + 12) % 12;
    let best = 0;
    let bd = 99;
    SCALE.forEach((s, i) => {
      const d = Math.min(Math.abs(s - pc), 12 - Math.abs(s - pc));
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
  const makePhrase = (chordOff: number, sustain: boolean) => {
    const out: { step: number; len: number; deg: number }[] = [];
    let deg = degOfChord(chordOff) + [0, 2, 4][Math.floor(rnd() * 3)] + 7;
    if (sustain) {
      out.push({ step: 0, len: 12, deg });
      out.push({ step: 12, len: 4, deg: deg + (rnd() < 0.5 ? 1 : -1) });
      return out;
    }
    const tpl = templates[Math.floor(rnd() * templates.length)];
    tpl.forEach((st, k) => {
      const next = k + 1 < tpl.length ? tpl[k + 1] : 16;
      out.push({ step: st, len: Math.max(1, next - st), deg });
      deg += [-2, -1, -1, 0, 1, 1, 2][Math.floor(rnd() * 7)];
      deg = Math.max(5, Math.min(15, deg));
    });
    return out;
  };

  const scheduleBar = (b: number) => {
    const { kind, i, len } = bars[b];
    const barStart = b * bar;
    if (kind === "drop" && (b === 0 || bars[b - 1].kind !== "drop")) {
      // silence right before the drop makes the impact hit harder
      const g0 = barStart - spb * 0.55;
      gapGain.gain.setValueAtTime(1, g0);
      gapGain.gain.linearRampToValueAtTime(0.0, g0 + 0.01);
      gapGain.gain.setValueAtTime(0.0, barStart - 0.001);
      gapGain.gain.setValueAtTime(1, barStart);
    }
    const chord = p.chords[b % p.chords.length];
    const cr = p.root + chord.off;
    const third = chord.minor ? 3 : 4;
    const tones = [0, third, 7, 12, 12 + third, 19];
    const dropVar = kind === "drop" && b > bars.findIndex((x) => x.kind === "drop") + 20;

    const hasKick =
      kind === "groove" ||
      kind === "drop" ||
      (kind === "outro" && i < len / 2) ||
      (kind === "build" && i >= len - 2) ||
      (kind === "intro" && i >= len - 2 && len >= 8);
    const hasSnare = kind === "drop" || (kind === "groove" && i >= 4) || (kind === "outro" && i < len / 2);
    const hasHats =
      kind === "groove" ||
      kind === "drop" ||
      (kind === "outro" && i < len / 2) ||
      (kind === "build" && i >= 1) ||
      (kind === "intro" && i >= len - 2);
    const hasBass = kind === "groove" || kind === "drop" || (kind === "outro" && i < len / 2);
    const hasArp = kind !== "build" || true;
    const hasLead = kind === "drop" || (kind === "break" && i >= 1);

    // pad
    {
      const v = kind === "break" ? 0.038 : kind === "drop" ? 0.03 : kind === "intro" ? 0.034 : 0.028;
      const notes = [cr + 12, cr + 12 + third, cr + 19, cr + 24];
      const bright = kind === "drop" ? 1800 : kind === "break" ? 1400 : 900;
      if (!(kind === "outro" && i >= len - 1)) pad(barStart, bar, notes, v, bright);
      else pad(barStart, bar, notes, v * 0.5, 700);
    }

    // drums
    for (let beat = 0; beat < 4; beat++) {
      const t = barStart + beat * spb;
      const lastBeatOfBuild = kind === "build" && i === len - 1 && beat === 3;
      if (hasKick && !lastBeatOfBuild) {
        kick(t, kind === "drop" ? 1 : 0.9);
        duck(t, kind === "drop" ? 0.2 : 0.35);
        if (kind === "drop" && p.bassStyle === 2 && beat % 2 === 1) {
          // extra off-kick for the hyper track
          kick(t + spb * 0.5, 0.6);
          duck(t + spb * 0.5, 0.45);
        }
      }
      if (hasSnare && (beat === 1 || beat === 3)) snare(t, kind === "drop" ? 1 : 0.8);
    }
    if (hasHats) {
      for (let st = 0; st < 16; st++) {
        const t = barStart + st * s16;
        if (kind === "drop") {
          if (st % 4 === 2) hat(t, 1, true);
          else if (st % 2 === 0) hat(t, 0.6);
          else hat(t, 0.35);
        } else if (kind === "build") {
          if (st % 2 === 0) hat(t, 0.4 + (i / len) * 0.5);
        } else if (st % 4 === 2) hat(t, 0.9, true);
        else if (st % 2 === 0 && kind !== "intro") hat(t, 0.4);
      }
    }

    // snare roll in builds
    if (kind === "build") {
      const prog = i / len;
      const stepEvery = i < len / 2 ? 4 : i < len - 1 ? 2 : 1;
      for (let st = 0; st < 16; st += stepEvery) {
        if (i === len - 1 && st >= 12) break; // gap before drop
        snare(barStart + st * s16, 0.35 + prog * 0.65);
      }
      if (i === 0) riser(barStart, len * bar - spb * 0.5);
    }

    // drop impact
    if (kind === "drop" && i === 0) {
      crash(barStart, 1);
      boom(barStart);
      kick(barStart, 1.1);
    } else if (kind === "drop" && i % 8 === 0) crash(barStart, 0.6);

    // bass: continuous, legato line (the kick sidechain carves the rhythm, like in real synthwave mixes)
    if (hasBass) {
      const step = kind === "drop" ? 1 : 2;
      for (let st = 0; st < 16; st += step) {
        const t = barStart + st * s16;
        let oct = 0;
        if (kind === "drop") {
          if (p.bassStyle === 0) oct = st % 4 === 3 ? 12 : 0;
          else if (p.bassStyle === 1) oct = st % 8 === 7 || st % 8 === 3 ? 12 : st % 4 === 2 ? 7 : 0;
          else oct = st % 4 === 3 ? 7 : st % 4 === 1 ? 12 : 0;
        } else oct = st % 8 === 6 ? 12 : 0;
        if (dropVar && st % 8 === 6) oct = 12;
        bassNote(t, s16 * step * 1.1, cr + oct, kind === "drop" ? 1 : 0.8);
      }
    }

    // arp
    if (hasArp) {
      const vol = kind === "intro" ? (i < 2 ? 0 : 0.55) : kind === "break" ? 0.5 : kind === "build" ? 0.7 : kind === "drop" ? 0.9 : 0.75;
      if (vol > 0) {
        for (let st = 0; st < 16; st++) {
          if (kind === "break" && st % 2 === 1) continue;
          const idx = p.arp[st];
          const midi = cr + 24 + tones[idx];
          const bright = kind === "drop" ? 4200 : 2600;
          arpNote(barStart + st * s16, s16 * 1.6, midi, vol * (st % 4 === 0 ? 1.15 : 0.85), bright);
        }
      }
    }

    // lead
    if (hasLead) {
      const sustain = kind === "break";
      const key = `${kind}-${dropVar ? "v" : "a"}-${b % p.chords.length}`;
      let ph = phrases.get(key);
      if (!ph) {
        ph = makePhrase(chord.off, sustain);
        phrases.set(key, ph);
      }
      for (const n of ph) {
        const oct = p.leadOct + (dropVar ? 1 : 0);
        const dg = n.deg;
        const midi = p.root + 24 + SCALE[((dg % 7) + 7) % 7] + 12 * Math.floor(dg / 7) + oct * 12 - 12;
        leadNote(barStart + n.step * s16, n.len * s16 * 0.95, midi, kind === "drop" ? 1 : 0.8);
      }
    }
  };

  // Schedule only a couple of bars ahead: nodes that are scheduled far in the future are still
  // processed every render quantum, so scheduling the whole song at once is extremely slow.
  const AHEAD = 2;
  onProgress?.(0);
  for (let b = 0; b < Math.min(AHEAD, bars.length); b++) scheduleBar(b);
  for (let b = 0; b + AHEAD < bars.length; b++) {
    oc.suspend(b * bar + bar * 0.5)
      .then(() => {
        scheduleBar(b + AHEAD);
        onProgress?.(Math.min(0.98, (b + AHEAD + 1) / bars.length));
        oc.resume();
      })
      .catch((err) => console.warn("suspend failed", err));
  }

  // final fade out
  const endT = totalBars * bar;
  master.gain.setValueAtTime(0.9, endT - 4 * bar);
  master.gain.linearRampToValueAtTime(0.0, endT + 0.5);

  const rendered = await oc.startRendering();
  onProgress?.(1);
  // normalise
  let peak = 0;
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    const d = rendered.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak > 0) {
    const k = 0.92 / peak;
    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const d = rendered.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] *= k;
    }
  }
  return rendered;
}
