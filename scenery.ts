import * as THREE from "three";

/**
 * Roadside scenery that follows the biome the player is driving through.
 * A fixed ring of slots is recycled as the road scrolls by, so the cost is constant.
 *
 *   type 0  sea spires      (neon ocean)
 *   type 1  sand rocks      (sunset dunes)
 *   type 2  ice crystals    (aurora fields)
 *   type 3  lit towers      (night city)   — three heights
 *   type 4  canyon mesas    (crimson canyon)
 */
export const SCN_SP = 24;

export interface ScnPick {
  type: number;
  dens: number;
}
export interface ScnMood {
  kick: number;
  bass: number;
  snare: number;
  hat: number;
  beat: number;
  c1: THREE.Color;
  c2: THREE.Color;
  c3: THREE.Color;
  sunBot: THREE.Color;
  fog: THREE.Color;
}

interface Slot {
  obj: THREE.Group;
  kids: THREE.Object3D[];
  k: number;
  s: number;
  x: number;
  dy: number;
  active: boolean;
  kid: number;
  bob: number;
}

const kindOfType = (type: number, r: number) => (type === 3 ? 3 + Math.min(2, Math.floor(r * 3)) : type === 4 ? 6 : type);

function windowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      if (Math.random() < 0.52) {
        const v = 150 + Math.floor(Math.random() * 105);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(x * 8 + 1, y * 8 + 1, 5, 6);
      }
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

export class Scenery {
  private slots: Slot[][] = [[], []];
  private N: number;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private tex: THREE.Texture;
  private body: THREE.MeshBasicMaterial[] = [];
  private edge: THREE.LineBasicMaterial[] = [];
  private tower: THREE.MeshBasicMaterial;
  private tmp = new THREE.Color();
  private root = new THREE.Group();

  constructor(
    private scene: THREE.Scene,
    private view: number,
    private sample: (s: number, r: number) => ScnPick,
  ) {
    this.N = Math.ceil((view + 40) / SCN_SP) + 1;
    this.tex = windowTexture();

    const keep = <T extends THREE.BufferGeometry>(g: T) => (this.geos.push(g), g);
    const based = <T extends THREE.BufferGeometry>(g: T) => (g.translate(0, 0.5, 0), g);
    const mkBody = () => {
      const m = new THREE.MeshBasicMaterial({ color: 0x111122, fog: true });
      this.mats.push(m);
      this.body.push(m);
      return m;
    };
    const mkEdge = () => {
      const m = new THREE.LineBasicMaterial({ color: 0xffffff, fog: true });
      this.mats.push(m);
      this.edge.push(m);
      return m;
    };
    // order matches `type`: 0 spire · 1 rock · 2 crystal · 3 tower · 4 mesa
    for (let i = 0; i < 5; i++) {
      mkBody();
      mkEdge();
    }
    this.tower = new THREE.MeshBasicMaterial({ color: 0xffffff, map: this.tex, fog: true });
    this.mats.push(this.tower);

    const spire = keep(based(new THREE.CylinderGeometry(0.28, 1, 1, 5, 1)));
    const rock = keep(based(new THREE.ConeGeometry(1, 1, 5, 1)));
    const crystal = keep(based(new THREE.OctahedronGeometry(1, 0).scale(0.55, 1.7, 0.55)));
    crystal.translate(0, 1.7, 0);
    const mesa = keep(based(new THREE.CylinderGeometry(0.72, 1, 1, 6, 1)));
    const spireE = keep(new THREE.EdgesGeometry(spire));
    const rockE = keep(new THREE.EdgesGeometry(rock));
    const crystalE = keep(new THREE.EdgesGeometry(crystal));
    const mesaE = keep(new THREE.EdgesGeometry(mesa));
    const towers = [15, 25, 38].map((h) => {
      const g = keep(based(new THREE.BoxGeometry(5, h, 5)));
      g.translate(0, h / 2 - 0.5, 0); // `based` lifted it by 0.5; a box needs h/2 so its foot sits on y = 0
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (5 / 10.4), uv.getY(i) * (h / 15.2));
      return { g, e: keep(new THREE.EdgesGeometry(g)) };
    });

    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => new THREE.Mesh(geo, mat);
    const lines = (geo: THREE.BufferGeometry, mat: THREE.LineBasicMaterial) => new THREE.LineSegments(geo, mat);

    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < this.N; i++) {
        const obj = new THREE.Group();
        const kids: THREE.Object3D[] = [];
        const add = (...c: THREE.Object3D[]) => {
          const g = new THREE.Group();
          g.add(...c);
          g.visible = false;
          obj.add(g);
          kids.push(g);
        };
        add(mesh(spire, this.body[0]), lines(spireE, this.edge[0]));
        {
          const a = [mesh(rock, this.body[1]), lines(rockE, this.edge[1])];
          const b = [mesh(rock, this.body[1]), lines(rockE, this.edge[1])];
          b.forEach((o) => {
            o.position.set(0.95, 0, 0.5);
            o.scale.set(0.45, 0.55, 0.45);
          });
          add(...a, ...b);
        }
        {
          const parts: THREE.Object3D[] = [];
          const cfg: [number, number, number, number][] = [
            [0, 1, 0, 0],
            [0.9, 0.6, 0.35, 0.5],
            [-0.8, 0.45, -0.4, -0.3],
          ];
          for (const [x, sc, rz, z] of cfg) {
            const m = mesh(crystal, this.body[2]);
            const l = lines(crystalE, this.edge[2]);
            for (const o of [m, l]) {
              o.position.set(x, 0, z);
              o.scale.setScalar(sc);
              o.rotation.z = rz;
            }
            parts.push(m, l);
          }
          add(...parts);
        }
        for (const t of towers) add(mesh(t.g, this.tower), lines(t.e, this.edge[3]));
        add(mesh(mesa, this.body[4]), lines(mesaE, this.edge[4]));
        obj.visible = false;
        this.root.add(obj);
        this.slots[side].push({ obj, kids, k: -1e9, s: 0, x: 0, dy: 0, active: false, kid: 0, bob: 0 });
      }
    }
    this.scene.add(this.root);
  }

  private setup(slot: Slot, kk: number, side: number) {
    const h = (n: number) => {
      const x = Math.sin(kk * 13.37 + side * 91.7 + n * 7.13) * 43758.5453;
      return x - Math.floor(x);
    };
    slot.k = kk;
    slot.s = kk * SCN_SP + h(1) * SCN_SP * 0.8;
    const pick = this.sample(slot.s, h(2));
    slot.active = h(3) < pick.dens;
    slot.kids[slot.kid].visible = false;
    slot.kid = kindOfType(pick.type, h(7));
    const far = h(5) > 0.8;
    slot.x = (side ? 1 : -1) * (far ? 32 + h(6) * 22 : 13.5 + h(4) * 13);
    slot.dy = far ? -2.5 : -0.4;
    slot.bob = h(9) * 6.28;
    const k = slot.kids[slot.kid];
    k.visible = true;
    k.rotation.y = h(8) * 6.28;
    switch (pick.type) {
      case 0: {
        const w = 1.1 + h(10);
        k.scale.set(w, 16 + h(11) * 22, w);
        break;
      }
      case 1: {
        const w = 3 + h(10) * 4;
        k.scale.set(w, 2.5 + h(11) * 4.5, w * 0.9);
        break;
      }
      case 2:
        k.scale.setScalar(1.1 + h(10) * 1.3);
        break;
      case 3: {
        const w = 0.8 + h(10) * 0.5;
        k.scale.set(w, 1, 0.8 + h(11) * 0.5);
        k.rotation.y = 0;
        break;
      }
      default: {
        const w = 5 + h(10) * 5;
        k.scale.set(w, 9 + h(11) * 17, w);
      }
    }
  }

  update(D0: number, warp: (d: number) => { x: number; y: number; p: number }, m: ScnMood, t: number) {
    // palette-driven colours (shared by all slots)
    const T = this.tmp;
    this.body[0].color.copy(m.sunBot).multiplyScalar(0.3);
    this.body[1].color.copy(m.sunBot).multiplyScalar(0.34).lerp(m.fog, 0.06);
    this.body[2].color.copy(m.c3).multiplyScalar(0.22);
    this.body[4].color.copy(m.sunBot).multiplyScalar(0.4).lerp(m.c3, 0.1);
    const hatK = 0.25 * m.hat;
    this.edge[0].color.copy(m.c3).multiplyScalar(0.9 + 1.1 * m.kick + hatK);
    this.edge[1].color.copy(m.c1).multiplyScalar(0.45 + 0.95 * m.kick + hatK);
    this.edge[2].color.copy(m.c2).multiplyScalar(1.0 + 0.9 * m.bass + 0.5 * m.kick + hatK);
    this.edge[3].color.copy(m.c1).multiplyScalar(0.55 + 0.95 * m.kick + hatK);
    this.edge[4].color.copy(m.c3).multiplyScalar(0.6 + 0.95 * m.kick + hatK);
    for (const i of [0, 1, 2, 4]) this.body[i].color.multiplyScalar(1 + 0.9 * m.kick + 0.3 * m.snare);
    T.copy(m.c2).lerp(m.c1, 0.35).multiplyScalar(0.8 + 0.9 * m.bass + 0.6 * m.kick + 0.3 * m.snare);
    this.tower.color.copy(T);

    const N = this.N;
    const kmin = Math.floor((D0 - 24) / SCN_SP);
    for (let side = 0; side < 2; side++) {
      const arr = this.slots[side];
      for (let kk = kmin; kk < kmin + N; kk++) {
        const slot = arr[((kk % N) + N) % N];
        if (slot.k !== kk) this.setup(slot, kk, side);
        const d = slot.s - D0;
        const appear = d > this.view ? 0 : d > this.view - 80 ? (this.view - d) / 80 : 1;
        if (!slot.active || appear <= 0.01 || d < -28) {
          slot.obj.visible = false;
          continue;
        }
        const w = warp(d);
        slot.obj.visible = true;
        // the beat ripple lifts the surroundings (more the farther from the road), exactly like the terrain under them
        const ex = Math.min(1, Math.max(0, (Math.abs(slot.x) - 11) / 35));
        const edge = ex * ex * (3 - 2 * ex);
        slot.obj.position.set(slot.x + w.x, w.y + w.p * edge * edge + slot.dy - (1 - appear) * 6, -d);
        // every object throbs on the beat — neighbours alternate between the kick and the beat grid so the roadside feels busy
        const hit = slot.k % 2 === 0 ? m.kick : Math.max(m.beat * 0.85, m.kick * 0.6);
        const breathe = 1 + 0.22 * hit + 0.14 * m.bass + 0.05 * Math.sin(t * 3 + slot.bob) + 0.06 * m.snare * (slot.k % 3 === 0 ? 1 : 0);
        const girth = 1 + 0.12 * hit + 0.05 * m.bass;
        slot.obj.position.y += 0.5 * hit * (0.5 + edge);
        slot.obj.scale.set(girth, (0.02 + 0.98 * appear) * breathe * (slot.kid === 2 ? 1.1 : 1), girth);
      }
    }
  }

  dispose() {
    this.scene.remove(this.root);
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.tex.dispose();
  }
}
