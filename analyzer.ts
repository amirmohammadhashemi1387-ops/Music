import { FFT } from "./fft";

/**
 * Offline-but-real audio analysis.
 * The decoded PCM of the song (generated or user supplied) is run through an STFT and we derive:
 *  - kick / snare / hi-hat onsets (band-wise spectral flux + adaptive peak picking)
 *  - BPM + a phase-locked beat grid (autocorrelation + comb refinement)
 *  - bass / energy / intensity / melody contours
 *  - drop + build-up detection
 *  - a 32 band spectrum timeline
 * Everything the game does musically is driven by this data.
 */

export interface AudioBufferLike {
  sampleRate: number;
  length: number;
  duration: number;
  numberOfChannels: number;
  getChannelData(c: number): Float32Array;
}

export interface Onset {
  t: number;
  s: number;
}

export interface TrackAnalysis {
  duration: number;
  sampleRate: number;
  hop: number;
  frames: number;
  frameDur: number;
  frameT0: number;
  nBands: number;
  bass: Float32Array;
  energy: Float32Array;
  intensity: Float32Array;
  melody: Float32Array;
  build: Float32Array;
  bands: Uint8Array;
  kicks: Onset[];
  snares: Onset[];
  hats: Onset[];
  bpm: number;
  beatPeriod: number;
  beats: number[];
  downbeatPhase: number;
  drops: number[];
  dropScores: number[];
  buildLens: number[];
}

export const NBANDS = 32;
const N = 1024;
// Measured analysis latency per detector (window centre vs. the true attack), compensated here.
const DELAY_K = -0.0173;
const DELAY_S = -0.0068;
const DELAY_H = -0.0077;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function percentile(a: ArrayLike<number>, p: number) {
  const c = Float32Array.from(a as ArrayLike<number> as number[]);
  c.sort();
  return c[Math.min(c.length - 1, Math.max(0, Math.floor(p * (c.length - 1))))];
}

/** centered moving average with prefix sums */
function boxSmooth(a: Float32Array, half: number): Float32Array {
  const n = a.length;
  const ps = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) ps[i + 1] = ps[i] + a[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n - 1, i + half);
    out[i] = (ps[hi + 1] - ps[lo]) / (hi - lo + 1);
  }
  return out;
}

interface Peak {
  i: number;
  v: number;
  frac: number;
}

function pickPeaks(
  f: Float32Array,
  frameDur: number,
  minSep: number,
  winSec: number,
  kStd: number,
  floorFrac: number,
  sharp = 0,
): Peak[] {
  const n = f.length;
  const w = Math.max(2, Math.round(winSec / frameDur));
  const sep = Math.max(1, Math.round(minSep / frameDur / 2));
  const ps = new Float64Array(n + 1);
  const ps2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    ps[i + 1] = ps[i] + f[i];
    ps2[i + 1] = ps2[i] + f[i] * f[i];
  }
  const gref = percentile(f, 0.97);
  const raw: Peak[] = [];
  for (let i = 1; i < n - 1; i++) {
    const v = f[i];
    if (v <= 0 || v < f[i - 1] || v < f[i + 1]) continue;
    let ok = true;
    for (let j = Math.max(0, i - sep); j <= Math.min(n - 1, i + sep); j++) {
      if (f[j] > v) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const lo = Math.max(0, i - w);
    const hi = Math.min(n - 1, i + w);
    const cnt = hi - lo + 1;
    const mean = (ps[hi + 1] - ps[lo]) / cnt;
    const varc = Math.max(0, (ps2[hi + 1] - ps2[lo]) / cnt - mean * mean);
    const thr = mean + kStd * Math.sqrt(varc) + floorFrac * gref;
    if (v <= thr) continue;
    if (sharp > 0) {
      // transient test: a real hit stands out from the flux a few frames before/after it,
      // a slow ramp (sidechain release, filter sweep) does not
      let side = 0;
      let sc = 0;
      for (let q = 3; q <= 6; q++) {
        if (i - q >= 0) {
          side += f[i - q];
          sc++;
        }
        if (i + q < n) {
          side += f[i + q];
          sc++;
        }
      }
      if (sc && v < sharp * (side / sc) + 1e-9) continue;
    }
    const a = f[i - 1];
    const c = f[i + 1];
    const den = a - 2 * v + c;
    const frac = den !== 0 ? clamp((0.5 * (a - c)) / den, -0.5, 0.5) : 0;
    raw.push({ i, v, frac });
  }
  const minGap = Math.max(1, Math.round(minSep / frameDur));
  const out: Peak[] = [];
  for (const p of raw) {
    const last = out[out.length - 1];
    if (last && p.i - last.i < minGap) {
      if (p.v > last.v) out[out.length - 1] = p;
    } else out.push(p);
  }
  return out;
}


function biquadInPlace(x: Float32Array, b0: number, b1: number, b2: number, a1: number, a2: number) {
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
}

/** 4th-order Butterworth (two RBJ biquads) */
function butter4(x: Float32Array, sr: number, fc: number, type: "lp" | "hp") {
  for (const Q of [0.5412, 1.3066]) {
    const w0 = (2 * Math.PI * fc) / sr;
    const c = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Q);
    const a0 = 1 + alpha;
    let b0: number, b1: number, b2: number;
    if (type === "lp") {
      b0 = (1 - c) / 2;
      b1 = 1 - c;
      b2 = (1 - c) / 2;
    } else {
      b0 = (1 + c) / 2;
      b1 = -(1 + c);
      b2 = (1 + c) / 2;
    }
    biquadInPlace(x, b0 / a0, b1 / a0, b2 / a0, (-2 * c) / a0, (1 - alpha) / a0);
  }
}

/**
 * Time-domain onset function of a band: filter -> short-window RMS -> log compression -> rise detector.
 * Much better time resolution than an STFT for kick fundamentals (<60 Hz) and hats.
 */
function bandEnvelopeFlux(
  mono: Float32Array,
  sr: number,
  type: "lp" | "hp",
  fc: number,
  win: number,
  gain: number,
  lag: number,
  frames: number,
  hop: number,
  frameCenterOffset: number,
): Float32Array {
  const x = Float32Array.from(mono);
  butter4(x, sr, fc, type);
  // Hann weighted energy: no ripple from low-frequency tones even with a short window
  const w = new Float32Array(win);
  let wsum = 0;
  for (let i = 0; i < win; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / win);
    wsum += w[i];
  }
  const c = new Float32Array(frames);
  const half = win >> 1;
  for (let f = 0; f < frames; f++) {
    const start = f * hop + frameCenterOffset - half;
    let s = 0;
    for (let i = 0; i < win; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < x.length) s += w[i] * x[idx] * x[idx];
    }
    c[f] = Math.log1p(gain * Math.sqrt(s / wsum));
  }
  const out = new Float32Array(frames);
  for (let f = lag + 2; f < frames; f++) {
    const base = 0.5 * (c[f - lag] + c[f - lag - 1]);
    const d = c[f] - Math.max(base, c[f - 1] * 0.9);
    out[f] = d > 0 ? d : 0;
  }
  return out;
}

function estimateTempo(odfIn: Float32Array, frameDur: number): { bpm: number; phiFrames: number; periodFrames: number } {
  const n = odfIn.length;
  // detrend (subtract local mean) and half-wave rectify
  const lm = boxSmooth(odfIn, Math.round(0.5 / frameDur));
  const odf = new Float32Array(n);
  for (let i = 0; i < n; i++) odf[i] = Math.max(0, odfIn[i] - lm[i]);

  const minLag = Math.floor(60 / 185 / frameDur) - 2;
  const maxLag = Math.ceil((4 * 60) / 70 / frameDur) + 3;
  const acf = new Float64Array(maxLag + 2);
  for (let lag = Math.max(1, minLag); lag <= maxLag; lag++) {
    let s = 0;
    const lim = n - lag;
    for (let i = 0; i < lim; i++) s += odf[i] * odf[i + lag];
    acf[lag] = s / lim;
  }
  const at = (x: number) => {
    const i = Math.floor(x);
    const fr = x - i;
    return acf[i] * (1 - fr) + acf[i + 1] * fr;
  };
  let bestBpm = 120;
  let bestScore = -1;
  for (let bpm = 70; bpm <= 180; bpm += 0.25) {
    const L = 60 / bpm / frameDur;
    let s = 0;
    for (let k = 1; k <= 4; k++) s += at(k * L);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 122) / 0.65, 2));
    s *= prior;
    if (s > bestScore) {
      bestScore = s;
      bestBpm = bpm;
    }
  }

  // comb refinement for precise period + phase
  const sm = boxSmooth(boxSmooth(odf, 1), 1);
  const P0 = 60 / bestBpm / frameDur;
  let bestP = P0;
  let bestPhi = 0;
  let best = -1;
  for (let si = 0; si <= 120; si++) {
    const P = P0 * (1 + (si - 60) * 0.00025);
    const nPhi = Math.ceil(P * 2);
    for (let pi = 0; pi < nPhi; pi++) {
      const phi = pi * 0.5;
      let s = 0;
      let c = 0;
      for (let x = phi; x < n - 1; x += P) {
        const i = x | 0;
        const fr = x - i;
        s += sm[i] * (1 - fr) + sm[i + 1] * fr;
        c++;
      }
      s /= c || 1;
      if (s > best) {
        best = s;
        bestP = P;
        bestPhi = phi;
      }
    }
  }
  return { bpm: 60 / (bestP * frameDur), phiFrames: bestPhi, periodFrames: bestP };
}

export async function analyzeAudio(
  buf: AudioBufferLike,
  onProgress?: (p: number, label: string) => void,
): Promise<TrackAnalysis> {
  const sr = buf.sampleRate;
  const len = buf.length;
  const duration = buf.duration;
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const hop = duration > 420 ? 512 : 256;
  const frames = Math.max(16, Math.floor((len - N) / hop) + 1);
  const frameDur = hop / sr;
  const frameT0 = N / 2 / sr;
  const nb = N / 2 + 1;
  const binHz = sr / N;
  const bin = (hz: number) => clamp(Math.round(hz / binHz), 1, nb - 3);
  const nyq = sr / 2;

  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));

  const kLo = bin(35),
    kHi = bin(150);
  const sLo = bin(1800),
    sHi = bin(Math.min(7000, nyq * 0.8));
  const bLo = bin(80),
    bHi = bin(900);
  const mLo = bin(250),
    mHi = bin(3000);
  const eLo1 = bin(40),
    eHi1 = bin(200),
    eHi2 = bin(8000);

  // band edges
  const fmin = 40;
  const fmax = Math.min(16000, nyq * 0.9);
  const bandLo: number[] = [];
  const bandHi: number[] = [];
  for (let j = 0; j < NBANDS; j++) {
    const f0 = fmin * Math.pow(fmax / fmin, j / NBANDS);
    const f1 = fmin * Math.pow(fmax / fmin, (j + 1) / NBANDS);
    const lo = clamp(Math.floor(f0 / binHz), 1, nb - 2);
    const hi = clamp(Math.max(lo, Math.ceil(f1 / binHz) - 1), lo, nb - 2);
    bandLo.push(lo);
    bandHi.push(hi);
  }

  let fluxK: Float32Array = new Float32Array(frames);
  const fluxS = new Float32Array(frames);
  let fluxH: Float32Array = new Float32Array(frames);
  const fluxB = new Float32Array(frames);
  const bassLin = new Float32Array(frames);
  const eLog = new Float32Array(frames);
  const cent = new Float32Array(frames);
  const bandsRaw = new Float32Array(frames * NBANDS);

  const fft = new FFT(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let prev = new Float32Array(nb);
  let cur = new Float32Array(nb);
  const mag = new Float32Array(nb);
  const invScale = 4 / N;

  const flux = (lo: number, hi: number) => {
    let s = 0;
    for (let k = lo; k <= hi; k++) {
      const pm = Math.max(prev[k - 1], prev[k], prev[k + 1]);
      const d = cur[k] - pm;
      if (d > 0) s += d;
    }
    return s;
  };
  /** flux weighted by how "broadband" the onset is: noise bursts (snare / hats) raise most bins at once,
   *  tonal notes (synth, vocals) raise only a few. */
  const fluxBroad = (lo: number, hi: number) => {
    let s = 0;
    let c = 0;
    for (let k = lo; k <= hi; k++) {
      const pm = Math.max(prev[k - 1], prev[k], prev[k + 1]);
      const d = cur[k] - pm;
      if (d > 0) {
        s += d;
        if (d > 0.35) c++;
      }
    }
    const frac = c / (hi - lo + 1);
    return s * frac;
  };

  let lastCent = 0.5;
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    if (ch1) for (let i = 0; i < N; i++) re[i] = (ch0[off + i] + ch1[off + i]) * 0.5 * win[i];
    else for (let i = 0; i < N; i++) re[i] = ch0[off + i] * win[i];
    im.fill(0);
    fft.transform(re, im);
    for (let k = 0; k < nb; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * invScale;
      mag[k] = m;
      cur[k] = Math.log1p(120 * m);
    }
    if (f > 0) {
      fluxS[f] = fluxBroad(sLo, sHi);
      fluxB[f] = flux(bLo, bHi);
    }
    // bass (linear magnitude) 30-150 Hz
    let bl = 0;
    for (let k = kLo; k <= kHi; k++) bl += mag[k];
    bassLin[f] = bl / (kHi - kLo + 1);
    // loudness-ish
    let e1 = 0;
    for (let k = eLo1; k <= eHi1; k++) e1 += cur[k];
    let e2 = 0;
    for (let k = eHi1 + 1; k <= eHi2; k++) e2 += cur[k];
    eLog[f] = 0.5 * (e1 / (eHi1 - eLo1 + 1)) + 0.5 * (e2 / Math.max(1, eHi2 - eHi1));
    // centroid (log-frequency) of the melodic range
    let wsum = 0;
    let fsum = 0;
    for (let k = mLo; k <= mHi; k++) {
      const w = mag[k] * mag[k];
      wsum += w;
      fsum += w * Math.log2(k * binHz);
    }
    if (wsum > 1e-9) lastCent = fsum / wsum;
    cent[f] = lastCent;
    // bands
    for (let j = 0; j < NBANDS; j++) {
      let s = 0;
      for (let k = bandLo[j]; k <= bandHi[j]; k++) s += cur[k];
      bandsRaw[f * NBANDS + j] = s / (bandHi[j] - bandLo[j] + 1);
    }
    const t = prev;
    prev = cur;
    cur = t;

    if (f % 1500 === 1499) {
      onProgress?.((f / frames) * 0.8, "Scanning spectrum");
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  {
    const mono = new Float32Array(len);
    if (ch1) for (let i = 0; i < len; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
    else mono.set(ch0);
    fluxK = bandEnvelopeFlux(mono, sr, "lp", 170, 1536, 40, 4, frames, hop, N / 2);
    fluxH = bandEnvelopeFlux(mono, sr, "hp", 8500, 384, 120, 2, frames, hop, N / 2);
  }
  onProgress?.(0.82, "Detecting drums");
  await new Promise((r) => setTimeout(r, 0));

  // ---- onsets ----
  const kPeaks = pickPeaks(fluxK, frameDur, 0.12, 0.45, 1.1, 0.1, 2.2);
  const sPeaks = pickPeaks(fluxS, frameDur, 0.16, 0.45, 1.3, 0.12, 1.8);
  const hPeaks = pickPeaks(fluxH, frameDur, 0.05, 0.3, 1.0, 0.1, 1.6);
  const toOnsets = (peaks: Peak[], minStrength: number, delay: number): Onset[] => {
    if (!peaks.length) return [];
    const ref = percentile(
      peaks.map((p) => p.v),
      0.7,
    );
    return peaks
      .map((p) => ({
        t: (p.i + p.frac) * frameDur + frameT0 + delay,
        s: clamp(p.v / (ref || 1), 0, 1),
      }))
      .filter((o) => o.s >= minStrength)
      .map((o) => ({ t: o.t, s: Math.max(0.25, o.s) }));
  };
  const kicks = toOnsets(kPeaks, 0.72, DELAY_K);
  const snares = toOnsets(sPeaks, 0.5, DELAY_S);
  const hats = toOnsets(hPeaks, 0.25, DELAY_H);

  // ---- tempo ----
  onProgress?.(0.88, "Detecting tempo");
  await new Promise((r) => setTimeout(r, 0));
  const pk = percentile(fluxK, 0.95) || 1;
  const ps = percentile(fluxS, 0.95) || 1;
  const ph = percentile(fluxH, 0.95) || 1;
  const odf = new Float32Array(frames);
  for (let i = 0; i < frames; i++) odf[i] = fluxK[i] / pk + 0.8 * (fluxS[i] / ps) + 0.3 * (fluxH[i] / ph);
  let { bpm, phiFrames, periodFrames } = estimateTempo(odf, frameDur);
  // fold into a musical range
  if (bpm > 178) {
    bpm /= 2;
    periodFrames *= 2;
  }
  const beatPeriod = periodFrames * frameDur;
  let t0 = phiFrames * frameDur + frameT0 + DELAY_K;
  // lock the grid onto the detected kick drums (circular mean of their offsets from the grid)
  {
    let sum = 0;
    let cnt = 0;
    for (const k of kicks) {
      if (k.s < 0.6) continue;
      const r = (k.t - t0) / beatPeriod;
      const off = (r - Math.round(r)) * beatPeriod;
      if (Math.abs(off) < 0.06) {
        sum += off;
        cnt++;
      }
    }
    if (cnt > 8) t0 += sum / cnt;
  }
  while (t0 - beatPeriod >= -0.001) t0 -= beatPeriod;
  while (t0 < -0.001) t0 += beatPeriod;
  const beats: number[] = [];
  for (let t = t0; t < duration; t += beatPeriod) beats.push(t);

  for (const k of kicks) {
    const r = (k.t - t0) / beatPeriod;
    const off = Math.abs(r - Math.round(r)) * beatPeriod;
    if (off > 0.05) k.s *= 0.7;
  }

  // downbeat: the beat in the 4-cycle with most harmonic/low-end change
  const bsm = boxSmooth(fluxB, 1);
  const phaseScore = [0, 0, 0, 0];
  for (let i = 0; i < beats.length; i++) {
    const fi = clamp(Math.round((beats[i] - frameT0) / frameDur), 2, frames - 3);
    let m = 0;
    for (let j = fi - 2; j <= fi + 2; j++) m = Math.max(m, bsm[j]);
    phaseScore[((i % 4) + 4) % 4] += m;
  }
  let downbeatPhase = 0;
  for (let m = 1; m < 4; m++) if (phaseScore[m] > phaseScore[downbeatPhase]) downbeatPhase = m;

  // ---- loudness / intensity ----
  onProgress?.(0.92, "Mapping energy");
  await new Promise((r) => setTimeout(r, 0));
  const L1 = boxSmooth(eLog, Math.round(0.25 / frameDur));
  const lo = percentile(L1, 0.08);
  const hi = percentile(L1, 0.92);
  const Ln = new Float32Array(frames);
  for (let i = 0; i < frames; i++) Ln[i] = clamp((L1[i] - lo) / (hi - lo + 1e-6), 0, 1);

  const bs = boxSmooth(bassLin, 2);
  const bp = percentile(bs, 0.97) || 1;
  const bassN = new Float32Array(frames);
  for (let i = 0; i < frames; i++) bassN[i] = clamp(bs[i] / bp, 0, 1.2);

  // onset density (kicks + snares per second)
  const secs = Math.ceil(duration) + 1;
  const dens = new Float32Array(secs);
  for (const o of kicks) dens[Math.min(secs - 1, Math.floor(o.t))] += o.s * 0.6;
  for (const o of snares) dens[Math.min(secs - 1, Math.floor(o.t))] += o.s;
  const densS = boxSmooth(dens, 2);
  const dRef = percentile(densS, 0.95) || 1;

  const Ls = boxSmooth(Ln, Math.round(1.2 / frameDur));
  const intensity = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const sec = Math.min(secs - 1, Math.floor(frameT0 + i * frameDur));
    intensity[i] = 0.7 * Ls[i] + 0.3 * clamp(densS[sec] / dRef, 0, 1);
  }
  {
    const a = percentile(intensity, 0.05);
    const b = percentile(intensity, 0.95);
    for (let i = 0; i < frames; i++) intensity[i] = clamp((intensity[i] - a) / (b - a + 1e-6), 0, 1);
  }

  // ---- melody contour ----
  const cs = boxSmooth(cent, Math.round(0.35 / frameDur));
  const ca = percentile(cs, 0.05);
  const cb = percentile(cs, 0.95);
  const melody = new Float32Array(frames);
  for (let i = 0; i < frames; i++) melody[i] = clamp((cs[i] - ca) / (cb - ca + 1e-6), 0, 1);

  // ---- drops ----
  const dtStep = 0.1;
  const m = Math.floor(duration / dtStep);
  const bassS3 = boxSmooth(bassN, Math.round(0.3 / frameDur));
  const Ln3 = boxSmooth(Ln, Math.round(0.3 / frameDur));
  const Dsig = new Float32Array(m);
  for (let j = 0; j < m; j++) {
    const fi = clamp(Math.round((j * dtStep - frameT0) / frameDur), 0, frames - 1);
    Dsig[j] = 0.6 * Math.min(1, bassS3[fi]) + 0.4 * Ln3[fi];
  }
  const mean = (a: number, b: number) => {
    a = Math.max(0, a);
    b = Math.min(m - 1, b);
    if (b < a) return 0;
    let s = 0;
    for (let i = a; i <= b; i++) s += Dsig[i];
    return s / (b - a + 1);
  };
  const cands: { j: number; sc: number; post: number }[] = [];
  for (let j = 15; j < m - 10; j++) {
    const pre = mean(j - 30, j - 3);
    const post = mean(j + 2, j + 25);
    const sc = post - pre;
    if (sc > 0.33 && post > 0.55 && pre < 0.5) cands.push({ j, sc, post });
  }
  const maxPost = cands.reduce((m, c) => Math.max(m, c.post), 0);
  // a real drop lands in the loudest part of the track; the first drum entrance is quieter
  for (let q = cands.length - 1; q >= 0; q--) if (cands[q].post < maxPost * 0.8) cands.splice(q, 1);
  cands.sort((a, b) => b.sc - a.sc);
  const chosen: number[] = [];
  for (const c of cands) {
    if (chosen.every((o) => Math.abs(o - c.j) * dtStep > 12)) chosen.push(c.j);
  }
  const drops: number[] = [];
  const dropScores: number[] = [];
  const maxSc = cands.length ? cands[0].sc : 1;
  for (const j of chosen) {
    const sc = cands.find((c) => c.j === j)!.sc;
    if (sc < maxSc * 0.5) continue;
    // refine: steepest rise nearby
    let bj = j;
    let bv = -1;
    for (let q = Math.max(4, j - 10); q <= Math.min(m - 6, j + 10); q++) {
      const r = mean(q + 1, q + 5) - mean(q - 5, q - 1);
      if (r > bv) {
        bv = r;
        bj = q;
      }
    }
    let td = bj * dtStep;
    // snap to nearest beat if close
    let nearest = td;
    let nd = 1e9;
    for (const b of beats) {
      const d = Math.abs(b - td);
      if (d < nd) {
        nd = d;
        nearest = b;
      }
      if (b > td + 1) break;
    }
    if (nd < beatPeriod * 0.45) td = nearest;
    drops.push(td);
    dropScores.push(sc);
  }
  {
    const order = drops.map((_, i) => i).sort((a, b) => drops[a] - drops[b]);
    const d2 = order.map((i) => drops[i]);
    const s2 = order.map((i) => dropScores[i]);
    drops.splice(0, drops.length, ...d2);
    dropScores.splice(0, dropScores.length, ...s2);
  }

  // prefer drops that are preceded by a build-up (snare roll); fall back to all if none qualify
  {
    const keep = drops.map((td) => snares.filter((o) => o.t > td - 5 && o.t < td - 0.3).length >= 5);
    if (keep.some(Boolean)) {
      for (let q = drops.length - 1; q >= 0; q--)
        if (!keep[q]) {
          drops.splice(q, 1);
          dropScores.splice(q, 1);
        }
    }
  }

  const buildLens = drops.map(() => clamp(beatPeriod * 16, 4, 10));
  const build = new Float32Array(frames);
  drops.forEach((td, di) => {
    const len2 = buildLens[di];
    for (let i = 0; i < frames; i++) {
      const t = frameT0 + i * frameDur;
      if (t >= td - len2 && t < td) {
        const x = (t - (td - len2)) / len2;
        build[i] = Math.max(build[i], x * x * (3 - 2 * x));
      }
    }
  });

  // ---- spectrum timeline ----
  const bands = new Uint8Array(frames * NBANDS);
  for (let j = 0; j < NBANDS; j++) {
    const col = new Float32Array(frames);
    for (let i = 0; i < frames; i++) col[i] = bandsRaw[i * NBANDS + j];
    const ref = Math.max(0.05, percentile(col, 0.95));
    for (let i = 0; i < frames; i++) bands[i * NBANDS + j] = clamp((col[i] / ref) * 0.85, 0, 1) * 255;
  }

  const energy = new Float32Array(frames);
  for (let i = 0; i < frames; i++) energy[i] = Ln[i];

  onProgress?.(1, "Done");
  return {
    duration,
    sampleRate: sr,
    hop,
    frames,
    frameDur,
    frameT0,
    nBands: NBANDS,
    bass: bassN,
    energy,
    intensity,
    melody,
    build,
    bands,
    kicks,
    snares,
    hats,
    bpm,
    beatPeriod,
    beats,
    downbeatPhase,
    drops,
    dropScores,
    buildLens,
  };
}
