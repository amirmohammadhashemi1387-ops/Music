/** GLSL for the synthwave world. Everything reacts to uniforms driven by the audio analysis. */

export const WARP = /* glsl */ `
uniform float uCurve;
uniform float uHill;
uniform float uNow;
uniform vec4 uPulse[4];
float pulseAt(float d){
  float p = 0.0;
  for (int i = 0; i < 4; i++) {
    float age = uNow - uPulse[i].x;
    float fade = clamp(1.0 - age / 2.0, 0.0, 1.0);
    float q = (d - age * 110.0) / 14.0;
    p += uPulse[i].y * fade * exp(-q * q);
  }
  return p * 2.2 * smoothstep(6.0, 40.0, d);
}
// the road (and everything standing on it) only follows the slow curves of the track — never the beat
vec2 warp(float d){
  return vec2(uCurve * d * d * 0.0006, uHill * d * d * 0.0003);
}
`;

const NOISE = /* glsl */ `
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1,0)), f.x), mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){ float a = 0.5; float s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }
`;

/**
 * Biomes: the world slowly morphs while you drive. Every biome owns a few numbers and two ground colours;
 * they are cross-faded as a function of the *distance travelled* (s), so the horizon ahead already shows
 * where the road is going and the change never happens in a single step.
 */
export const NB = 5;
const BIOME = /* glsl */ `
#define NB ${NB}
uniform float uStride;
uniform vec4 uBA[NB];   // x wet(0 asphalt .. 1 mirror water) · y hill amplitude · z dashed rails · w unused
uniform vec3 uBG1[NB];  // ground, low
uniform vec3 uBG2[NB];  // ground, high
struct Bio { vec4 a; vec3 g1; vec3 g2; };
Bio biomeAt(float s){
  float p = s / uStride;
  float i0 = floor(p);
  float f = smoothstep(0.45, 1.0, p - i0);
  int a = int(mod(i0, float(NB)));
  int b = int(mod(i0 + 1.0, float(NB)));
  Bio r;
  r.a = mix(uBA[a], uBA[b], f);
  r.g1 = mix(uBG1[a], uBG1[b], f);
  r.g2 = mix(uBG2[a], uBG2[b], f);
  return r;
}
`;

/** Shared "sky" lookup — used by the sky dome and by the water to fake a mirror reflection. */
const SKYLIB = /* glsl */ `
uniform vec3 uFog;
uniform vec3 uSunTop;
uniform vec3 uSunBot;
uniform vec3 uCol1;
uniform vec3 uCol3;
uniform float uKick;
uniform float uDrop;
uniform float uBeat;
uniform float uSpec[32];
uniform float uMono;
uniform float uStars;
uniform float uCity;
uniform float uSun;
uniform float uAurora;
uniform float uClock;
float sHash(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float sBox(float a, float e, float c, float hw, float h){ return step(abs(a - c), hw) * step(0.0, e) * step(e, h); }
float sFrame(float a, float e, float c, float hw, float h, float th){
  return sBox(a, e, c, hw, h) * (1.0 - sBox(a, e, c, hw - th, h - th));
}
float gLive = 1.0;
float spec(float k){ int i = int(clamp(k, 0.0, 31.0)); return uSpec[i] * gLive; }
vec3 skyColor(vec3 dir){
  float h = max(dir.y, 0.0);
  vec3 col = mix(uFog, uSunTop, smoothstep(0.0, 0.85, h));
  float az = atan(dir.x, -dir.z);
  float el = dir.y / max(length(dir.xz), 0.0001);
  // stars (night biome)
  if (uStars > 0.01) {
    vec2 sp = vec2(az * 50.0, dir.y * 72.0);
    vec2 id = floor(sp);
    float r = sHash(id.x * 57.0 + id.y * 131.0);
    float tw = 0.65 + 0.35 * sin(uClock * 2.0 + r * 50.0);
    float star = step(0.972, r) * smoothstep(0.5, 0.05, length(fract(sp) - 0.5)) * tw;
    col += vec3(0.85, 0.9, 1.0) * star * uStars * smoothstep(0.03, 0.3, dir.y);
  }
  // aurora curtains (ice biome)
  if (uAurora > 0.01) {
    float band = sin(az * 3.0 + uClock * 0.15 + sin(az * 7.0 + uClock * 0.1) * 0.6) * 0.5 + 0.5;
    float elv = smoothstep(0.1, 0.34, dir.y) * smoothstep(0.9, 0.42, dir.y);
    col += mix(uCol3, uCol1, 0.5 + 0.5 * sin(az * 2.0 + uClock * 0.2)) * band * band * elv * uAurora * 0.5;
  }
  // soft sun glow just above the horizon
  vec2 q = vec2(az * 1.0, el - 0.22);
  float dd = length(q);
  col += vec3(1.0, 1.0, 1.0) * exp(-dd * 4.0) * 0.2;
  col += uCol1 * exp(-dd * 1.6) * 0.04;
  // setting sun disc with synthwave slits (dune biome)
  if (uSun > 0.01) {
    float R = 0.2 * uSun;
    float disc = smoothstep(R, R - 0.01, dd);
    float slit = 1.0 - smoothstep(0.0, -0.1, q.y) * (1.0 - step(0.0, sin(q.y * 95.0)));
    vec3 sc = mix(vec3(1.0, 0.86, 0.4), vec3(1.0, 0.22, 0.55), smoothstep(R, -R, q.y));
    col = mix(col, sc * 0.78, disc * slit * 0.9);
  }
  // far skyline of thin slabs (depth layer)
  float cell = floor(az * 16.0);
  float hh = sHash(cell + 3.0);
  float farM = step(0.45, hh) * step(abs(fract(az * 16.0) - 0.5), 0.34) * step(0.0, el) * step(el, 0.06 + 0.2 * hh * hh);
  col = mix(col, mix(uSunBot, uFog, 0.55), farM * 0.85 * (1.0 - uCity));
  // night city skyline with lit windows
  if (uCity > 0.01) {
    float cA = az * 22.0;
    float cc = floor(cA);
    float ch = sHash(cc + 11.0);
    float wd = step(abs(fract(cA) - 0.5), 0.38 + 0.1 * sHash(cc + 4.0));
    float bh = 0.025 + 0.3 * ch * ch * ch;
    float cm = wd * step(0.0, el) * step(el, bh);
    vec2 wc = vec2(cA * 7.0, el * 95.0);
    float win = step(0.78, sHash(floor(wc.x) * 7.0 + floor(wc.y) * 13.0 + cc * 3.0)) * step(0.3, fract(wc.x)) * step(fract(wc.y), 0.55);
    col = mix(col, mix(uSunBot * 0.4, uFog * 0.2, 0.4), cm * uCity);
    col += mix(uCol1, vec3(1.0, 0.85, 0.55), 0.55) * win * cm * uCity * 0.55;
  }
  // big monoliths — they breathe with the music
  float m = 0.0;
  float b;
  b = sBox(az, el, -0.05, 0.20, 0.50 * (1.0 + 0.16 * spec(3.0)));      m = max(m, b);
  b = sFrame(az, el, 0.30, 0.36, 0.95 * (1.0 + 0.08 * spec(9.0)), 0.07); m = max(m, b);
  b = sBox(az, el, -0.42, 0.07, 0.80 * (1.0 + 0.14 * spec(14.0)));     m = max(m, b);
  b = sFrame(az, el, -0.80, 0.22, 0.52 * (1.0 + 0.1 * spec(20.0)), 0.05); m = max(m, b);
  b = sBox(az, el, 0.85, 0.12, 0.62 * (1.0 + 0.16 * spec(6.0)));       m = max(m, b);
  b = sBox(az, el, 1.25, 0.25, 0.35 * (1.0 + 0.2 * spec(1.0)));        m = max(m, b);
  b = sBox(az, el, -1.25, 0.18, 0.70 * (1.0 + 0.12 * spec(24.0)));     m = max(m, b);
  b = sFrame(az, el, 1.85, 0.3, 0.6, 0.06);                            m = max(m, b);
  b = sBox(az, el, -1.9, 0.2, 0.45);                                   m = max(m, b);
  vec3 mono = uSunBot * (0.78 + 0.45 * clamp(el, 0.0, 1.0));
  col = mix(col, mono, m * 0.92 * uMono);
  return col;
}
`;

export const ROAD_VERT = /* glsl */ `
${WARP}
uniform float uWidth;
varying float vLat;
varying float vD;
varying vec3 vW;
void main(){
  float d = max(-position.z, 0.0);
  vec2 w = warp(d);
  vec3 p = vec3(position.x * uWidth + w.x, w.y, position.z);
  vLat = position.x;
  vD = -position.z;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ROAD_FRAG = /* glsl */ `
${WARP}
${SKYLIB}
${NOISE}
${BIOME}
uniform float uDist;
uniform vec3 uCol2;
varying float vLat;
varying float vD;
varying vec3 vW;
float line(float v, float w){ float aa = fwidth(v) * 1.2 + 1e-4; return 1.0 - smoothstep(w, w + aa, abs(v)); }
void main(){
  // the street is calm: no ripples, no travelling pulses, no beat-driven light
  gLive = 0.0;
  float d = vD;
  float s = d + uDist;
  float ax = abs(vLat);
  Bio B = biomeAt(s);
  float wet = B.a.x;
  vec3 view = normalize(vW - cameraPosition);
  vec3 r = normalize(vec3(view.x, abs(view.y), view.z));
  float fres = pow(1.0 - clamp(abs(view.y), 0.0, 1.0), 2.2);
  vec3 wetDeep = uSunBot * 0.09 + vec3(0.004, 0.012, 0.03);
  vec3 asphalt = B.g1 * 0.16 + vec3(0.012, 0.014, 0.024);
  asphalt *= 0.85 + 0.3 * vnoise(vec2(vLat * 2.5, s * 1.6));
  vec3 deep = mix(asphalt, wetDeep, wet);
  float refl = mix(0.3, 1.0, wet);
  vec3 col = mix(deep, skyColor(r), (0.06 + 0.8 * fres) * refl);
  // cross lines that rush past
  float gz = line(fract(s / 12.0) - 0.5, 0.012);
  col += uCol3 * gz * 0.1;
  // lane dashes
  float dash = step(fract(s / 9.0), 0.5);
  float l1 = line(ax - 3.0, 0.06) * dash;
  col += mix(vec3(1.0), uCol2, 0.3) * l1 * 0.6;
  // 4 lanes → 3 dividers: the two outer ones plus a continuous centre line
  col += mix(vec3(1.0), uCol2, 0.3) * line(ax, 0.05) * 0.45;
  // neon rails (solid on open water, segmented in the other worlds)
  float seg = mix(1.0, smoothstep(0.0, 0.08, 0.62 - fract(s / 7.0)), B.a.z);
  float rail = line(ax - 6.55, 0.22) * seg;
  float glow = exp(-abs(ax - 6.55) * 0.9) * mix(1.0, 0.45 + 0.55 * seg, B.a.z);
  col += uCol1 * rail * 1.9;
  col += uCol1 * glow * 0.3;
  float inner = line(ax - 5.8, 0.04);
  col += mix(vec3(1.0), uCol1, 0.5) * inner * 0.3;
  float fog = smoothstep(170.0, 440.0, d);
  col = mix(col, uFog, fog);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const TERRAIN_VERT = /* glsl */ `
${WARP}
${NOISE}
${BIOME}
uniform float uDist;
varying float vD;
varying float vX;
varying float vS;
varying float vH;
varying vec3 vN;
varying vec3 vW;
float terrH(float x, float s, float amp){
  float edge = smoothstep(24.0, 78.0, abs(x));
  float n = fbm(vec2(x * 0.022, s * 0.017));
  float rg = 1.0 - abs(vnoise(vec2(x * 0.03 + 7.0, s * 0.024)) * 2.0 - 1.0);
  return edge * amp * (n * 15.0 + rg * rg * 10.0);
}
void main(){
  float d = max(-position.z, 0.0);
  float x = position.x;
  float s = -position.z + uDist;
  vec2 w = warp(d);
  float edge = smoothstep(11.0, 46.0, abs(x));
  float amp = biomeAt(s).a.y;
  float h = terrH(x, s, amp);
  float e = 3.0;
  float dhx = (terrH(x + e, s, amp) - terrH(x - e, s, amp)) / (2.0 * e);
  float dhs = (terrH(x, s + e, amp) - terrH(x, s - e, amp)) / (2.0 * e);
  vN = normalize(vec3(-dhx, 1.0, dhs));
  vH = h;
  // the ground follows the road exactly (never sits above it), otherwise it swallows the road in the distance
  vec3 p = vec3(x + w.x, -0.12 + h + w.y + pulseAt(d) * edge * edge, position.z);
  vD = -position.z;
  vX = x;
  vS = s;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const TERRAIN_FRAG = /* glsl */ `
${SKYLIB}
${NOISE}
${BIOME}
uniform float uSnare;
uniform float uBass;
uniform float uHat;
uniform vec3 uCol2;
varying float vD;
varying float vX;
varying float vS;
varying float vH;
varying vec3 vN;
varying vec3 vW;
void main(){
  Bio B = biomeAt(vS);
  float wet = B.a.x;
  vec3 view = normalize(vW - cameraPosition);
  float fres = pow(1.0 - clamp(abs(view.y), 0.0, 1.0), 2.2);

  // --- mirror water ---
  vec3 water = vec3(0.0);
  if (wet > 0.004) {
    float rip = fbm(vec2(vX * 0.55, vS * 0.16)) - 0.5;
    float rip2 = vnoise(vec2(vX * 1.7, vS * 0.5)) - 0.5;
    vec3 r = normalize(vec3(view.x + rip * 0.07, abs(view.y) + rip2 * 0.004, view.z));
    vec3 deep = uSunBot * 0.1 + vec3(0.004, 0.012, 0.03);
    water = mix(deep, skyColor(r), 0.05 + 0.85 * fres);
    float sp = smoothstep(0.34, 0.5, rip + rip2 * 0.4) * (0.15 + uHat * 0.5 + uSnare * 0.3);
    water += vec3(1.0) * sp * 0.25 * smoothstep(20.0, 120.0, vD);
    water += uCol1 * 0.03 * uKick * (1.0 - fres);
  }

  // --- solid ground (sand / ice / city floor / canyon rock) ---
  vec3 solid = vec3(0.0);
  if (wet < 0.996) {
    vec3 N = normalize(vN);
    vec3 L = normalize(vec3(0.15, 0.5, -0.85));
    float diff = clamp(dot(N, L), 0.0, 1.0);
    float amb = 0.22 + 0.3 * N.y;
    float hn = clamp(vH / 20.0, 0.0, 1.0);
    float grain = vnoise(vec2(vX * 0.6, vS * 0.3));
    vec3 base = mix(B.g1, B.g2, clamp(hn * 1.25 + (grain - 0.5) * 0.3, 0.0, 1.0));
    solid = base * (amb + 0.95 * diff);
    solid += uFog * 0.16 * pow(1.0 - clamp(abs(view.y), 0.0, 1.0), 3.0);
    solid += uCol1 * (0.03 + 0.1 * uKick) * smoothstep(0.1, 0.9, hn);
    // faint glowing grid so even dry ground feels electric
    float gx = smoothstep(0.94, 1.0, abs(fract(vX / 18.0) - 0.5) * 2.0);
    float gs = smoothstep(0.94, 1.0, abs(fract(vS / 18.0) - 0.5) * 2.0);
    solid += uCol3 * (gx + gs) * 0.07 * (1.0 - wet) * (0.5 + uBass);
  }

  vec3 col = mix(solid, water, wet);
  float fog = smoothstep(200.0, 440.0, vD);
  col = mix(col, uFog, fog);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vDir = wp.xyz - cameraPosition;
  vec4 cp = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // pin the dome to the far plane: it is drawn last and only where nothing else covers the pixel
  gl_Position = vec4(cp.xy, cp.w * 0.99999, cp.w);
}
`;

export const SKY_FRAG = /* glsl */ `
${SKYLIB}
uniform float uSnare;
uniform float uHat;
uniform float uBuild;
uniform float uInt;
uniform vec3 uCol2;
varying vec3 vDir;
void main(){
  vec3 dir = normalize(vDir);
  vec3 col = skyColor(vec3(dir.x, max(dir.y, 0.0), dir.z));
  if (dir.y < 0.0) col = mix(col, uFog, 0.0);
    gl_FragColor = vec4(col, 1.0);
}
`;

export const PARTICLE_VERT = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
uniform float uPx;
varying vec4 vColor;
void main(){
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uPx * (60.0 / max(-mv.z, 1.0)), 1.0, 80.0);
  gl_Position = projectionMatrix * mv;
}
`;

export const PARTICLE_FRAG = /* glsl */ `
varying vec4 vColor;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(vColor.rgb * 0.45 * a * vColor.a, a * vColor.a);
}
`;

export const POST_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uKick;
uniform float uSnare;
uniform float uDrop;
uniform float uBlur;
uniform float uChroma;
uniform float uCrash;
uniform float uFlash;
uniform float uTime;
uniform vec3 uFlashCol;
varying vec2 vUv;
void main(){
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  float blur = uBlur;
  float ca = uChroma * (0.003 + r2 * 0.014);
  vec3 col = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 4; i++) {
    float k = float(i) / 3.0;
    float sc = 1.0 - blur * k;
    float w = 1.0 - k * 0.7;
    vec2 uv = c * sc;
    col.r += texture2D(tDiffuse, uv * (1.0 + ca) + 0.5).r * w;
    col.g += texture2D(tDiffuse, uv + 0.5).g * w;
    col.b += texture2D(tDiffuse, uv * (1.0 - ca) + 0.5).b * w;
    wsum += w;
  }
  col /= wsum;
  // vignette
  col *= 1.0 - smoothstep(0.3, 1.0, r2 * 2.2) * 0.3;
  // scanlines
  
  // soft highlight roll-off: bright areas keep their colour instead of blowing out to white
  vec3 hi = max(col - 0.72, 0.0);
  col = min(col, vec3(0.72)) + 0.28 * (1.0 - exp(-hi * 3.2));
  col += uFlashCol * uFlash;
  col = mix(col, col * vec3(1.6, 0.25, 0.25) + vec3(0.25, 0.0, 0.0) * uCrash, uCrash);
  gl_FragColor = vec4(col, 1.0);
}
`;
