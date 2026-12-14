import { useEffect, useRef } from "react";
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { CAR_MODELS, buildVehicle, neonFor, type Vehicle } from "../game/vehicle";

/* ------------------------------------------------------------------ */
/* Backdrop: near-black dome with a faint teal haze just above the horizon */
/* ------------------------------------------------------------------ */
const BG_VERT = `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BG_FRAG = `
varying vec3 vDir;
uniform vec3 uTint;
void main(){
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 haze = vec3(0.012, 0.085, 0.115);
  vec3 col = haze * exp(-max(y, 0.0) * 9.0) * smoothstep(-0.02, 0.012, y) ;
  col += vec3(0.004, 0.006, 0.012);
  col += uTint * 0.012 * exp(-abs(y) * 6.0);
  gl_FragColor = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------ */
/* Water: custom Reflector shader — rippled mirror, bright & grey in the distance, dark red under the car,
   ragged dark edges on both sides (like the reference image).                                            */
/* ------------------------------------------------------------------ */
const WATER_SHADER = {
  name: "MenuWater",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTime: { value: 0 },
    uTint: { value: new THREE.Color("#e3162b") },
    uPulse: { value: 0 },
    uHalf: { value: 14 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vW;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vW = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec3 uTint;
    uniform float uPulse;
    uniform float uHalf;
    varying vec4 vUv;
    varying vec3 vW;

    float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p){
      vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    // value noise with analytic derivatives: height + gradient from ONE evaluation (was 3 full evaluations)
    vec3 vnoiseD(vec2 p){
      vec2 i = floor(p); vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      vec2 du = 6.0 * f * (1.0 - f);
      float a = hash21(i), b = hash21(i + vec2(1.0, 0.0)), c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
      float k = a - b - c + d;
      return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du.x * ((b - a) + k * u.y), du.y * ((c - a) + k * u.x));
    }
    // wavy height field: wide streaks that travel towards the camera → vec3(height, d/dx, d/dz)
    vec3 height(vec2 p, float t){
      vec3 a = vnoiseD(vec2(p.x * 0.55 + t * 0.04, p.y * 1.7 + t * 0.55));
      vec3 b = vnoiseD(vec2(p.x * 1.6 - t * 0.07, p.y * 4.6 + t * 0.9) + 7.3);
      vec3 c = vnoiseD(vec2(p.x * 3.8 + t * 0.1, p.y * 9.0 + t * 1.3) + 19.1);
      float h = a.x + 0.55 * b.x + 0.25 * c.x;
      vec2 g = vec2(a.y * 0.55 + 0.55 * b.y * 1.6 + 0.25 * c.y * 3.8, a.z * 1.7 + 0.55 * b.z * 4.6 + 0.25 * c.z * 9.0);
      return vec3(h, g * 0.7);
    }

    void main() {
      vec2 p = vW.xz;
      float dist = length(vW - cameraPosition);
      float t = uTime;

      vec3 hg = height(p, t);
      float h = hg.x;
      vec2 g = hg.yz;

      // ripple strength falls off with distance so the far water settles into fine shimmer
      float calm = 1.0 - 0.75 * smoothstep(18.0, 80.0, dist);
      vec4 uv = vUv;
      uv.x += (g.y * 0.055 + g.x * 0.012) * uv.w * calm;
      uv.y += g.y * 0.012 * uv.w * calm;
      vec3 refl = texture2DProj(tDiffuse, uv).rgb;

      vec3 V = normalize(cameraPosition - vW);
      vec3 N = normalize(vec3(-g.x * 0.05, 1.0, -g.y * 0.05));
      float fres = 0.1 + 0.9 * pow(1.0 - max(dot(V, N), 0.0), 3.0);

      // body of the water: nearly black close up, silvery grey far away
      float far = smoothstep(10.0, 62.0, dist);
      vec3 base = mix(vec3(0.012, 0.007, 0.011), vec3(0.2, 0.21, 0.23), far);
      float shade = 0.5 + 0.9 * clamp((h - 0.95) * 1.5, -0.4, 0.7);
      vec3 col = base * shade;
      // glints on the wave crests
      float crest = smoothstep(0.82, 1.1, h + 0.25 * far) ;
      col += vec3(0.8, 0.85, 0.9) * crest * 0.22 * (0.25 + far);
      col += refl * (0.35 + 0.55 * fres);

      // the car's red light pooling on the water
      vec2 q = vec2(p.x / 3.4, (p.y - 0.8) / 7.0);
      float pool = exp(-dot(q, q) * 1.2);
      col += uTint * pool * (0.2 + 0.18 * uPulse) * (0.6 + 0.8 * clamp(h - 0.6, 0.0, 1.0));

      // ragged dark borders (horizontal streaks), the water dissolves into black at both sides
      float en = vnoise(vec2(p.y * 1.25, 3.0)) + 0.55 * vnoise(vec2(p.y * 5.3 + t * 0.2, 11.0)) + 0.25 * vnoise(vec2(p.y * 13.0, 5.0));
      float edgeX = uHalf * (0.78 + 0.26 * (en - 0.4));
      float mask = 1.0 - smoothstep(edgeX - 0.18 * uHalf, edgeX, abs(p.x) );
      // keep it soft near the camera, hard only far away
      col *= mask;

      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

function glowTexture() {
  const N = 256;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.12, "rgba(255,235,235,0.75)");
  grad.addColorStop(0.35, "rgba(255,150,150,0.22)");
  grad.addColorStop(1, "rgba(255,80,80,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, N, N);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const WATER_Z0 = -62; // far edge of the water (where the light bar sits)

export default function MenuScene({ model, color }: { model: number; color: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef(model);
  const colorRef = useRef(color);
  const apiRef = useRef<{ setModel: (i: number) => void; setColor: (hex: string) => void } | null>(null);

  useEffect(() => {
    modelRef.current = model;
    apiRef.current?.setModel(model);
  }, [model]);
  useEffect(() => {
    colorRef.current = color;
    apiRef.current?.setColor(color);
  }, [color]);

  useEffect(() => {
    const host = hostRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    const mobile = window.innerWidth < 768 || /Android|iPhone|iPad/i.test(navigator.userAgent);
    const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.2 : 1.5);
    let scale = dpr; // adaptive, so the menu never fights the UI for frame time
    renderer.setPixelRatio(scale);
    renderer.setClearColor(0x020308, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none";
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);

    // image based lighting → glossy reflections on the paint
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.42;

    // backdrop
    const tintU = { value: new THREE.Color("#e3162b") };
    const bg = new THREE.Mesh(
      new THREE.SphereGeometry(600, 32, 16),
      new THREE.ShaderMaterial({ vertexShader: BG_VERT, fragmentShader: BG_FRAG, uniforms: { uTint: tintU }, side: THREE.BackSide, depthWrite: false }),
    );
    bg.renderOrder = -10;
    scene.add(bg);

    // lights
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x20000a, 0.28));
    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(2.5, 7, 7);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xff6070, 1.2);
    rim.position.set(-5, 3, -4);
    scene.add(rim);
    const orbLight = new THREE.PointLight(0xffe2e2, 3, 26, 1.6);
    orbLight.position.set(0, 1.3, -6);
    scene.add(orbLight);

    // water
    const refl = new Reflector(new THREE.PlaneGeometry(220, 100), {
      // the reflection is only a soft ripple on the water: a small target is plenty (was full screen, 2nd full scene render)
      textureWidth: mobile ? 256 : 512,
      textureHeight: mobile ? 256 : 512,
      color: 0xffffff,
      clipBias: 0.003,
      shader: WATER_SHADER,
    });
    refl.rotation.x = -Math.PI / 2;
    refl.position.set(0, 0, WATER_Z0 + 50);
    scene.add(refl);
    const waterU = (refl.material as THREE.ShaderMaterial).uniforms;
    // the reflection is only a soft ripple: refresh it every 2nd frame, the water shader itself still animates every frame
    const reflBefore = refl.onBeforeRender;
    let reflTick = 0;
    refl.onBeforeRender = function (this: THREE.Object3D, ...args: Parameters<typeof reflBefore>) {
      if (reflTick++ % 2 === 0) reflBefore.apply(this, args);
    };

    // the long white light-bar at the far end of the water
    const barMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(1.8), toneMapped: false });
    const barGeo = new THREE.BoxGeometry(1, 0.1, 0.12);
    const bar = new THREE.Mesh(barGeo, barMat);
    bar.position.set(0, 0.07, WATER_Z0 + 0.1);
    scene.add(bar);

    // glowing orb floating ahead of the car + its halo
    const orbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.97, 0.97).multiplyScalar(2.6), toneMapped: false });
    const orbGeo = new THREE.SphereGeometry(0.3, 24, 16);
    const orb = new THREE.Mesh(orbGeo, orbMat);
    orb.position.set(0, 1.25, -6);
    scene.add(orb);
    const haloTex = glowTexture();
    const haloMat = new THREE.SpriteMaterial({ map: haloTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(1, 0.7, 0.7).multiplyScalar(0.55) });
    const halo = new THREE.Sprite(haloMat);
    halo.position.copy(orb.position);
    scene.add(halo);

    // post: MSAA render target + bloom for the neon-red glow
    const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: mobile ? 0 : 2 });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.45, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    // car
    const pivot = new THREE.Group();
    scene.add(pivot);
    let vehicle: Vehicle | null = null;
    let slide = 0;
    const tint = new THREE.Color();
    const tintTarget = new THREE.Color("#e3162b");
    const applyTint = (hex: string) => {
      tintTarget.set(hex);
      const hsl = { h: 0, s: 0, l: 0 };
      tintTarget.getHSL(hsl);
      if (hsl.l < 0.3 || hsl.s < 0.18) tintTarget.copy(neonFor(hex)); // keep dark / grey colours visible
    };
    const setModel = (i: number, dir = 0) => {
      if (vehicle) {
        pivot.remove(vehicle.group);
        vehicle.dispose();
      }
      vehicle = buildVehicle(i, colorRef.current);
      // Deliberately smaller showroom framing: more water around the car and no cropped details.
      vehicle.group.scale.setScalar(0.78);
      pivot.add(vehicle.group);
      applyTint(colorRef.current);
      slide = dir * 7;
    };
    let lastModel = modelRef.current;
    setModel(lastModel);
    tint.copy(tintTarget);
    apiRef.current = {
      setModel: (i) => {
        if (i === lastModel) return;
        const n = CAR_MODELS.length;
        const d = (i - lastModel + n) % n === 1 ? 1 : -1;
        lastModel = i;
        setModel(i, d);
      },
      setColor: (hex) => {
        vehicle?.setColor(hex);
        applyTint(hex);
      },
    };

    // interaction: drag to turn the car a little, it springs back behind the camera
    let drag = false;
    let lastX = 0;
    let yawOff = 0;
    let yawVel = 0;
    const down = (e: PointerEvent) => {
      drag = true;
      lastX = e.clientX;
      yawVel = 0;
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      yawOff += dx * 0.011;
      yawVel = dx * 0.011;
    };
    const up = () => (drag = false);
    renderer.domElement.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);

    let viewW = 2;
    let viewH = 2;
    const resize = () => {
      viewW = Math.max(2, host.clientWidth);
      viewH = Math.max(2, host.clientHeight);
      renderer.setPixelRatio(scale);
      renderer.setSize(viewW, viewH, false);
      composer.setSize(viewW, viewH);
      bloom.resolution.set(viewW, viewH);
      camera.aspect = viewW / viewH;
      camera.updateProjectionMatrix();
      // the far bar always spans ~65% of the screen width, whatever the aspect ratio
      const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      const half = (Math.abs(WATER_Z0) + 10) * tanH * 0.65;
      waterU.uHalf.value = half;
      bar.scale.x = half * 2;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    let raf = 0;
    let lastFrame = performance.now();
    let t = 0;
    let ftAvg = 16.7;
    let ticks = 0;
    let settleAt = 0;
    let viewKey = "";
    const camDir = new THREE.Vector3(0, 0.3, 1).normalize();
    const target = new THREE.Vector3(0, 0.15, 0);
    const MIN_INTERVAL = 13; // cap ~72 fps on 120/144 Hz screens, but never drop frames on a 60 Hz one
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) {
        lastFrame = now;
        return;
      }
      const elapsed = now - lastFrame;
      if (elapsed < MIN_INTERVAL) return; // too early: skip WITHOUT eating the time (the old limiter did)
      lastFrame = now;
      const dt = Math.min(0.05, elapsed / 1000);
      t += dt;
      // adaptive resolution: if the GPU really cannot keep ~40 fps, render fewer pixels (the look stays the same)
      if (elapsed < 120) ftAvg += (elapsed - ftAvg) * 0.08;
      if (elapsed < 120 && ++ticks > 45 && t > settleAt) {
        ticks = 0;
        if (ftAvg > 26 && scale > 0.65) {
          scale = Math.max(0.65, scale - 0.2);
          if (scale < 1.05) bloom.enabled = false; // bloom is the most expensive pass on weak GPUs
          settleAt = t + 3;
          resize();
        }
      }
      const aspect = camera.aspect;

      // framing: the car seen from behind; on narrow phones pull back so it always fits
      const portrait = aspect < 1;
      const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const dist = portrait ? Math.max(9.4, 2.3 / (tanV * aspect)) : 7.6;
      camera.position.copy(target).addScaledVector(camDir, dist);
      camera.lookAt(target);
      // lift the picture so the car clears the bottom menu sheet
      const lift = portrait ? 0.1 : 0.055;
      // the projection only depends on the view size, not on the animation — do not rebuild it every frame
      if (viewKey !== `${viewW}x${viewH}`) {
        viewKey = `${viewW}x${viewH}`;
        camera.setViewOffset(viewW, viewH, 0, Math.round(viewH * lift), viewW, viewH);
      }


      if (!drag) {
        yawOff += yawVel;
        yawVel *= Math.exp(-dt * 3);
        yawOff *= Math.exp(-dt * 1.3);
      }
      slide *= Math.exp(-dt * 7);
      pivot.rotation.y = Math.sin(t * 0.42) * 0.075 + yawOff;
      pivot.position.set(slide, 0.03 + Math.sin(t * 1.3) * 0.012, 0);

      // slow "heartbeat" so the scene breathes
      const beat = Math.pow(0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 1.05), 6);
      bloom.strength = 0.28 + 0.08 * beat;
      const s = 1 + 0.25 * beat;
      orb.scale.setScalar(s);
      halo.scale.setScalar(1.9 + 0.5 * beat);
      orbLight.intensity = 2.5 + 2.5 * beat;

      tint.lerp(tintTarget, 1 - Math.exp(-dt * 4));
      tintU.value.copy(tint);
      (waterU.uTint.value as THREE.Color).copy(tint);
      waterU.uTime.value = t;
      waterU.uPulse.value = beat;

      composer.render();
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      vehicle?.dispose();
      haloTex.dispose();
      haloMat.dispose();
      orbGeo.dispose();
      orbMat.dispose();
      barGeo.dispose();
      barMat.dispose();
      envRT.dispose();
      pmrem.dispose();
      envScene.dispose();
      refl.geometry.dispose();
      refl.dispose();
      composer.dispose();
      rt.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      apiRef.current = null;
    };
  }, []);

  return <div ref={hostRef} className="absolute inset-0" />;
}
