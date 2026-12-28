import * as THREE from 'three';
import type { GrimeSurface } from './grime';
import { rand, pick, hash2 } from './util';

/**
 * Real 3D litter lying in the dirt (crumbs, fluff, hair, paper scraps, wire offcuts, screws…).
 * Instanced per type. Pieces belong to a grime surface and disappear with it: the vacuum pulls floor pieces
 * into its nozzle, the duster flicks surface crumbs away.
 */
type Piece = { type: number; idx: number; s: GrimeSurface; p: THREE.Vector3; q: THREE.Quaternion; k: number; state: 0 | 1 | 2; v: THREE.Vector3; t: number };

function lump(r: number, detail: number, amp: number, seed: number, flat = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + (hash2(Math.round(x * 900) + seed, Math.round((y + z * 2) * 900)) - 0.5) * amp;
    p.setXYZ(i, x * n, y * n * flat, z * n);
  }
  g.computeVertexNormals();
  return g;
}
function strand(len: number, r: number, curl: number, seed: number) {
  const pts: THREE.Vector3[] = [];
  let a = seed;
  let x = 0, z = 0;
  for (let i = 0; i < 6; i++) { pts.push(new THREE.Vector3(x, r, z)); a += (hash2(i, seed) - 0.5) * curl; x += (Math.cos(a) * len) / 5; z += (Math.sin(a) * len) / 5; }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, r, 4);
}
function fluff() {
  // dust bunny: a loose tangle of fibres
  const gs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 16; i++) {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < 5; k++) {
      const v = new THREE.Vector3(hash2(i, k) - 0.5, hash2(i + 9, k) - 0.5, hash2(i + 21, k) - 0.5).normalize().multiplyScalar(0.012 + hash2(k, i + 3) * 0.011);
      v.y = v.y * 0.55 + 0.011;
      pts.push(v);
    }
    gs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.0007, 3));
  }
  let n = 0;
  gs.forEach((g) => (n += g.index!.count));
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of gs) for (let i = 0; i < g.index!.count; i++, o++) {
    const j = g.index!.getX(i);
    pos.set([g.attributes.position.getX(j), g.attributes.position.getY(j), g.attributes.position.getZ(j)], o * 3);
    nor.set([g.attributes.normal.getX(j), g.attributes.normal.getY(j), g.attributes.normal.getZ(j)], o * 3);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
function screw() {
  const pts = [[0, 0.012], [0.0028, 0.012], [0.0032, 0.0105], [0.0015, 0.0095], [0.0013, 0.001], [0, 0]].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 8);
  g.rotateZ(Math.PI / 2);
  g.translate(0.006, 0.003, 0);
  return g;
}

const TYPES: { geo: () => THREE.BufferGeometry; cols: string[]; rough: number; metal?: number; share: number; shadow?: boolean; surface?: boolean }[] = [
  { geo: () => lump(0.0034, 1, 0.9, 1), cols: ['#a9824f', '#c4a06a', '#8a6236', '#d8bf92'], rough: 1, share: 0.4, surface: true }, // bread / biscuit crumbs
  { geo: () => lump(0.0075, 1, 0.8, 5, 0.35), cols: ['#c98f2e', '#d9a647', '#b57a22'], rough: 0.8, share: 0.1, shadow: true, surface: true }, // chip shards
  { geo: fluff, cols: ['#77726b', '#8c867d', '#5f5b56'], rough: 1, share: 0.13, shadow: true }, // dust bunnies
  { geo: () => strand(0.055, 0.00035, 2.6, 3), cols: ['#1d1510', '#2b2018', '#3a2c20'], rough: 0.6, share: 0.14 }, // hair
  { geo: () => { const g = new THREE.PlaneGeometry(0.02, 0.014, 4, 3); g.rotateX(-Math.PI / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, 0.001 + hash2(i, 4) * 0.004); g.computeVertexNormals(); return g; }, cols: ['#e4dfd2', '#d8d4c8', '#cfd6da'], rough: 1, share: 0.09, shadow: true }, // paper scraps
  { geo: () => strand(0.03, 0.0011, 1.8, 11), cols: ['#8f2a22', '#1f1f22', '#27457a', '#b08a2a', '#2f6b3a'], rough: 0.45, share: 0.07, shadow: true, surface: true }, // wire offcuts
  { geo: screw, cols: ['#8d9094', '#6d7075', '#3a3b3e'], rough: 0.35, metal: 1, share: 0.07, shadow: true, surface: true }, // PC screws
];

export class Debris {
  private meshes: THREE.InstancedMesh[] = [];
  private pieces: Piece[] = [];
  private active: Piece[] = [];
  private m = new THREE.Matrix4();
  private s = new THREE.Vector3();
  constructor(parent: THREE.Object3D, surfaces: { s: GrimeSurface; n: number }[]) {
    const plan: { type: number; s: GrimeSurface }[] = [];
    for (const { s, n } of surfaces) {
      const pool = TYPES.map((t, i) => ({ i, w: s.kind === 'floor' || t.surface ? t.share : 0 }));
      const tot = pool.reduce((a, b) => a + b.w, 0);
      for (const { i, w } of pool) for (let k = 0; k < Math.round((n * w) / tot); k++) plan.push({ type: i, s });
    }
    const counts = TYPES.map((_, i) => plan.filter((p) => p.type === i).length);
    TYPES.forEach((t, i) => {
      const im = new THREE.InstancedMesh(t.geo(), new THREE.MeshStandardMaterial({ roughness: t.rough, metalness: t.metal ?? 0, side: THREE.DoubleSide }), Math.max(1, counts[i]));
      im.count = counts[i];
      im.castShadow = !!t.shadow;
      im.receiveShadow = true;
      im.frustumCulled = false;
      im.name = 'debris';
      this.meshes.push(im);
      parent.add(im);
    });
    const next = TYPES.map(() => 0);
    // litter collects in clumps, not evenly
    const clumps = new Map<GrimeSurface, THREE.Vector2[]>();
    for (const { type, s } of plan) {
      if (!clumps.has(s)) clumps.set(s, Array.from({ length: s.kind === 'floor' ? 34 : 4 }, () => new THREE.Vector2(rand(-0.5, 0.5), rand(-0.5, 0.5))));
      const p = new THREE.Vector3();
      for (let tries = 0; tries < 12; tries++) {
        const c = pick(clumps.get(s)!);
        const near = Math.random() < 0.65, r = 0.32 * Math.sqrt(Math.random()) * Math.random(), a = rand(0, 6.28);
        const lx = near ? c.x * s.width + Math.cos(a) * r : rand(-0.5, 0.5) * s.width;
        const ly = near ? c.y * s.height + Math.sin(a) * r : rand(-0.5, 0.5) * s.height;
        if (Math.abs(lx) > s.width / 2 - 0.02 || Math.abs(ly) > s.height / 2 - 0.02) continue;
        p.set(lx, ly, 0);
        s.mesh.localToWorld(p);
        if (s.coverage(p) > 0.12) break;
        p.y = -5;
      }
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(type === 1 || type === 0 ? rand(-0.5, 0.5) : 0, rand(0, 6.28), 0));
      const piece: Piece = { type, idx: next[type]++, s, p, q, k: rand(0.65, 1.5), state: 0, v: new THREE.Vector3(), t: 0 };
      this.meshes[type].setColorAt(piece.idx, new THREE.Color(pick(TYPES[type].cols)).multiplyScalar(rand(0.75, 1.15)));
      this.write(piece);
      this.pieces.push(piece);
      s.pieces.push(piece);
    }
    for (const { s } of surfaces) s.onCleaned = (p, r, str) => this.cleaned(s, p, r, str);
  }
  private write(p: Piece, k = p.k) {
    this.s.setScalar(p.state === 2 ? 0 : k);
    this.m.compose(p.p, p.q, this.s);
    const im = this.meshes[p.type];
    im.setMatrixAt(p.idx, this.m);
    im.instanceMatrix.needsUpdate = true;
  }
  private cleaned(s: GrimeSurface, at: THREE.Vector3 | null, r: number, str: number) {
    for (const p of s.pieces as Piece[]) {
      if (p.state) continue;
      if (at) {
        const d = Math.hypot(p.p.x - at.x, p.p.z - at.z);
        if (d > r || Math.random() > Math.max(0.12, str * 1.5)) continue;
      }
      p.state = 1;
      p.t = 0;
      if (s.kind === 'floor' && at) p.v.set(at.x, at.y + 0.02, at.z);
      else p.v.set(p.p.x + rand(-0.25, 0.25), p.p.y + rand(0.05, 0.16), p.p.z + rand(-0.25, 0.25));
      this.active.push(p);
    }
  }
  update(dt: number) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.t += dt * (p.s.kind === 'floor' ? 5 : 3);
      p.p.lerp(p.v, Math.min(1, p.t * p.t * 0.6));
      if (p.t >= 1) { p.state = 2; this.active.splice(i, 1); }
      this.write(p, p.k * (1 - p.t * 0.6));
    }
  }
}
