import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CANNON from 'cannon-es';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { Physics } from './physics';
import { GrimeSurface } from './grime';
import * as T from './textures';
import { prop, hasProp, bindPropMaterial } from './props';
import { fbm, rand, pick, clamp, v3, lerp } from './util';
import { pbr, metricUV, tex } from './pbr';
import { Debris } from './debris';

/*
 Room layout (top view). X right, Z toward the door (front).
   back wall z=-2.5 : BED (left corner), COMPUTER DESK + WINDOW (center), FURNITURE (right, tall)
   left wall x=-3.75: WINDOW next to the bed
   middle          : CHAIR in front of desk, TABLE in the middle
   left-front      : TV FURNITURE below the bed
   front wall z=2.5: DOOR, MIRROR WITH DRAWERS, STOVE (right corner)
*/
export const ROOM = { minX: -3.75, maxX: 3.75, minZ: -2.5, maxZ: 2.5, H: 2.8 };

export interface Slot {
  id: string;
  accepts: string; // item kind
  pos: THREE.Vector3;
  rotY: number;
  rotX?: number;
  filled: boolean;
  ghost?: THREE.Object3D;
  /** height of the surface the item rests on: its y is computed from its own size */
  floor?: number;
  /** snap distance on the ground plane; storage furniture is generous and ignores height */
  reach?: number;
  variant?: number;
}

export class Bed {
  blanket: THREE.Mesh;
  neat: Float32Array;
  messy: Float32Array;
  infl: Float32Array; // per vertex influence of each wrinkle (3)
  wrinkles: { pos: THREE.Vector3; progress: number; marker: THREE.Mesh; done: boolean }[] = [];
  pillowSlots: Slot[] = [];
  constructor(public center: THREE.Vector3, parent: THREE.Object3D) {
    const geo = new THREE.PlaneGeometry(1.9, 1.75, 84, 78);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const n = pos.count;
    this.neat = new Float32Array(n * 3);
    this.messy = new Float32Array(n * 3);
    this.infl = new Float32Array(n * 3);
    const wl = [v3(-0.3, 0, -0.35), v3(0.28, 0, 0.25), v3(-0.15, 0, 0.75)];
    for (let i = 0; i < n; i++) {
      const bx = pos.getX(i);
      const bz = pos.getZ(i) + 0.2; // shift toward foot
      // neat drape
      let nx = bx, ny = 0.6, nz = bz;
      const s = Math.abs(bx) - 0.76;
      if (s > 0) { nx = Math.sign(bx) * 0.775; ny = 0.6 - s; }
      const sf = bz - 1.1;
      if (sf > 0) { nz = 1.13; ny = Math.min(ny, 0.6 - sf); }
      this.neat.set([nx, ny, nz], i * 3);
      // messy crumple
      const f = fbm(bx * 2.2 + 3, bz * 2.2, 4);
      let lump = 0;
      let tot = 0;
      for (let k = 0; k < 3; k++) {
        const d2 = (bx - wl[k].x) ** 2 + (bz - wl[k].z) ** 2;
        lump += 0.22 * Math.exp(-d2 / 0.06) * (0.7 + 0.3 * Math.sin(bx * 14 + k));
        const inf = Math.exp(-d2 / 0.18);
        this.infl[i * 3 + k] = inf;
        tot += inf;
      }
      for (let k = 0; k < 3; k++) this.infl[i * 3 + k] /= tot + 1e-6;
      // ridged folds radiating through the cloth instead of a regular sine
      const rg = 1 - Math.abs(fbm(bx * 4.2 + 9, bz * 2.6 + bx * 1.8, 3) * 2 - 0.95);
      const up = 0.05 + Math.max(0, f - 0.35) * 0.4 + lump * 0.85 + Math.pow(Math.max(0, rg), 5) * 0.075;
      // even a made bed keeps faint soft creases
      if (s <= 0 && sf <= 0) this.neat[i * 3 + 1] += (fbm(bx * 5, bz * 5 + 3, 3) - 0.5) * 0.018;
      this.messy.set([(f - 0.5) * 0.18, up * (s > 0 || sf > 0 ? 0.3 : 1), (fbm(bz * 3, bx * 3) - 0.5) * 0.2], i * 3);
    }
    const mat = pbr('wool', { tile: 0.36, color: '#5b7196', side: THREE.DoubleSide, normal: 1.4, sheen: '#33425c' });
    metricUV(geo);
    this.blanket = new THREE.Mesh(geo, mat);
    this.blanket.castShadow = true;
    this.blanket.receiveShadow = true;
    this.blanket.position.copy(center);
    this.blanket.userData.blanket = true;
    parent.add(this.blanket);
    const ringGeo = new THREE.TorusGeometry(0.16, 0.018, 8, 32);
    for (let k = 0; k < 3; k++) {
      const marker = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.85 }));
      marker.rotation.x = -Math.PI / 2;
      const p = center.clone().add(v3(wl[k].x, 0.95, wl[k].z));
      marker.position.copy(p);
      parent.add(marker);
      this.wrinkles.push({ pos: center.clone().add(v3(wl[k].x, 0.7, wl[k].z)), progress: 0, marker, done: false });
    }
    this.applyShape();
  }
  applyShape() {
    const pos = this.blanket.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let w = 0;
      for (let k = 0; k < 3; k++) w += this.infl[i * 3 + k] * (1 - this.wrinkles[k].progress);
      pos.setXYZ(i, this.neat[i * 3] + this.messy[i * 3] * w, this.neat[i * 3 + 1] + this.messy[i * 3 + 1] * w, this.neat[i * 3 + 2] + this.messy[i * 3 + 2] * w);
    }
    pos.needsUpdate = true;
    this.blanket.geometry.computeVertexNormals();
    this.blanket.geometry.computeBoundingSphere();
  }
  get progress() {
    const w = this.wrinkles.reduce((a, b) => a + (b.done ? 1 : 0), 0);
    const p = this.pillowSlots.reduce((a, b) => a + (b.filled ? 1 : 0), 0);
    return (w + p) / (this.wrinkles.length + this.pillowSlots.length);
  }
}

export interface Door {
  pivot: THREE.Group;
  open: boolean;
  angle: number;
  openAngle: number;
  body: CANNON.Body;
  inWorld: boolean;
}

const _dawn = new THREE.Color(0xffb070);
export class Room {
  group = new THREE.Group();
  grimes: GrimeSurface[] = [];
  floorGrime!: GrimeSurface;
  dustGrimes: GrimeSurface[] = [];
  monitorGrimes: GrimeSurface[] = [];
  bed!: Bed;
  deskSlots: Slot[] = [];
  bookSlots: Slot[] = [];
  shoeSlots: Slot[] = [];
  chairSlot = { pos: v3(0.43, 0, -1.3), rotY: Math.PI, done: false };
  bin = { center: v3(-1.45, 0, -2.15), radius: 0.2, top: 0.5, lid: null as THREE.Object3D | null, overflow: null as THREE.Object3D | null };
  basket = { center: v3(3.32, 0, 1.2), radius: 0.27, top: 0.55, pile: null as THREE.Mesh | null, count: 0, group: null as THREE.Group | null, body: null as CANNON.Body | null };
  /** furniture you can use with E (lamp, light switch, TV, curtains, PC, basket) */
  interactables: { id: string; pos: THREE.Vector3; label: () => string; act: () => boolean }[] = [];
  lights = { ceiling: true, lamp: true, tv: true, rgbParty: true };
  ceilingParts: { spot: THREE.SpotLight; fill: THREE.PointLight; mat: THREE.MeshStandardMaterial } | null = null;
  private curtainSets: { objs: THREE.Object3D[]; open: number[]; closed: number[]; closedNow: boolean; t: number; w: number }[] = [];
  private sunBase = 5.5;
  wardrobe = {
    doors: [] as Door[],
    zoneMin: v3(3.12, 0.05, -1.44),
    zoneMax: v3(3.73, 2.05, 0.63),
    stack: [] as THREE.Vector3[],
    filled: 0,
    interactPos: v3(2.95, 1.0, -0.4),
  };
  rgbMats: THREE.MeshStandardMaterial[] = [];
  fans: THREE.Object3D[] = [];
  screens: { draw: (t: number, info: string) => void }[] = [];
  sun!: THREE.DirectionalLight;
  sunTarget = new THREE.Object3D();
  interactMeshes: THREE.Object3D[] = [];
  spawnPoints: THREE.Vector3[] = [
    v3(-1.2, 0.3, -1.0), v3(-0.9, 0.3, 1.6), v3(2.5, 0.3, 1.0), v3(1.0, 0.3, 1.7), v3(-1.7, 0.3, 0.3), v3(2.6, 0.3, -0.8),
  ];
  dustMotes!: THREE.Points;
  private screenTimer = 0;
  mirror?: Reflector;
  frameNo = 0;
  private mirrorAt = -1;
  private mergedParts: [THREE.Mesh, THREE.Matrix4][] = [];
  /** QA: pieces that were merged although some code still tries to move or hide them (must stay empty) */
  mergeMistakes() {
    return this.mergedParts.filter(([m, was]) => { m.updateMatrix(); return !m.visible || m.parent || !m.matrix.equals(was); }).map(([m]) => m.position.toArray().map((v) => v.toFixed(2)).join());
  }
  /** optional helper markers (settings → guidance) */
  guidance = false;
  debris!: Debris;

  /** component rack, tray, table rows, pegboard */
  techSlots: Slot[] = [];
  crates: Record<'cable' | 'ewaste', { center: THREE.Vector3; hx: number; hz: number; top: number; count: number }> = {
    cable: { center: v3(2.44, 0, 2.27), hx: 0.24, hz: 0.17, top: 0.3, count: 0 },
    ewaste: { center: v3(-2.62, 0, 2.27), hx: 0.24, hz: 0.17, top: 0.3, count: 0 },
  };
  caseGrimes: GrimeSurface[] = [];
  fanGrimes: GrimeSurface[] = [];

  constructor(public scene: THREE.Scene, public physics: Physics, quality: { mirror: number; debris: number }) {
    scene.add(this.group);
    // Blender props (public/models/props.glb) use the room's procedural materials
    const M = this.mats;
    for (const k of ['woodDark', 'woodLight', 'woodWhite', 'black', 'metal', 'mattress', 'white'] as const) bindPropMaterial(k, M[k]);
    bindPropMaterial('curtain', M.curtain);
    bindPropMaterial('fabricGrey', M.headboard);
    bindPropMaterial('wicker', M.wicker);
    bindPropMaterial('doorWood', M.doorWood);
    const bind: [string, THREE.Material][] = [
      ['leatherBlack', pbr('leather', { tile: 0.45, color: '#232327', rough: 0.85 })], ['leatherRed', pbr('leather', { tile: 0.45, color: '#7e2024', rough: 0.85 })],
      ['plastic', M.plastic], ['rubber', pbr('plastic', { tile: 0.2, color: '#141415', rough: 1.5 })], ['vacGrey', pbr('plastic', { tile: 0.3, color: '#3a3c40' })],
      ['vacRed', pbr('plasticB', { tile: 0.5, color: '#9e1b1f', coat: 0.5, coatRough: 0.2 })], ['chrome', pbr('brushed', { tile: 0.3, color: '#e3e5e8', metal: 1, rough: 0.35, normal: 0.2 })],
      ['brass', pbr('brushed', { tile: 0.3, color: '#c29a55', metal: 1, rough: 0.7 })], ['binMetal', pbr('brushed', { tile: 0.5, color: '#9aa0a6', metal: 1, rough: 1.0 })],
    ];
    for (const [k, m] of bind) bindPropMaterial(k, m);
    const rgbLed = new THREE.MeshStandardMaterial({ color: '#111114', emissive: '#00e5ff', emissiveIntensity: 1.6, roughness: 0.4 });
    this.rgbMats.push(rgbLed);
    bindPropMaterial('rgb', rgbLed);
    bindPropMaterial('screen', new THREE.MeshPhysicalMaterial({ color: '#050506', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }));
    this.buildShell();
    this.buildLights();
    this.buildBed();
    this.buildDesk();
    this.buildTable();
    this.buildFurniture();
    this.buildTV();
    this.buildFrontWall(quality.mirror);
    this.buildContainers();
    this.buildDecor();
    this.buildTech();
    this.maskFloor();
    const n = quality.debris;
    this.debris = new Debris(this.group, [{ s: this.floorGrime, n: Math.round(1500 * n) }, ...this.dustGrimes.filter((g) => g.width * g.height > 0.4).map((s) => ({ s, n: Math.round(70 * n) }))]);
  }

  /** No dirt where the vacuum can never reach (under furniture) */
  private maskFloor() {
    const f = this.floorGrime;
    f.maskRect(-3.8, -2.6, -2.15, -0.2); // bed
    f.maskRect(-3.8, 0.57, -1.78, 1.13); // TV furniture
    f.maskRect(-0.86, -2.6, 1.74, -2.28); // back of the desk
    f.maskRect(1.28, -2.6, 1.52, -1.9); // PC under the desk
    f.maskRect(1.8, -2.6, 3.04, -2.04); // component rack
    f.maskRect(2.16, 2.06, 2.72, 2.6); // cable crate
    f.maskRect(-2.9, 2.06, -2.34, 2.6); // e-waste crate
    f.maskRect(3.06, -2.6, 3.8, 0.7); // bookshelf + wardrobe
    f.maskRect(2.9, 1.72, 3.8, 2.6); // stove
    f.maskRect(-0.19, 1.98, 2.1, 2.6); // dresser
    f.maskCircle(this.basket.center.x, this.basket.center.z, 0.31);
    f.maskCircle(this.bin.center.x, this.bin.center.z, 0.23);
    f.maskCircle(-3.22, 2.24, 0.18);
    f.resetInitial();
  }

  // ---------- helpers ----------
  private m(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.group, cast = true, receive = true) {
    if (mat.userData.metric) metricUV(geo, parent === this.group ? v3(x, y, z) : undefined);
    const me = new THREE.Mesh(geo, mat);
    me.position.set(x, y, z);
    me.castShadow = cast;
    me.receiveShadow = receive;
    parent.add(me);
    return me;
  }
  private rb(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, r = 0.015, parent: THREE.Object3D = this.group) {
    return this.m(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)), mat, x, y, z, parent);
  }
  /** Solid box: mesh + static collider */
  private solid(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, r = 0.015) {
    const me = this.rb(w, h, d, mat, x, y, z, r);
    this.physics.staticBox(x, y, z, w / 2, h / 2, d / 2);
    return me;
  }
  private grime(name: string, kind: 'floor' | 'dust' | 'smudge', w: number, h: number, ppm: number, pos: THREE.Vector3, rot: THREE.Euler) {
    const g = new GrimeSurface(name, kind, w, h, ppm);
    g.mesh.position.copy(pos);
    g.mesh.rotation.copy(rot);
    this.group.add(g.mesh);
    g.mesh.updateMatrixWorld(true);
    this.grimes.push(g);
    if (kind === 'dust') this.dustGrimes.push(g);
    if (kind === 'smudge') this.monitorGrimes.push(g);
    return g;
  }
  private caseGrime(name: string, w: number, h: number, pos: THREE.Vector3, rot: THREE.Euler) {
    const g = this.grime(name, 'dust', w, h, 200, pos, rot);
    this.dustGrimes.splice(this.dustGrimes.indexOf(g), 1);
    this.caseGrimes.push(g);
    return g;
  }
  private fanGrime(name: string, w: number, h: number, pos: THREE.Vector3, rot: THREE.Euler) {
    const g = this.caseGrime(name, w, h, pos, rot);
    this.caseGrimes.splice(this.caseGrimes.indexOf(g), 1);
    this.fanGrimes.push(g);
    return g;
  }
  /** Dirt that is glued to a movable item and counts for the tech objectives. */
  addItemGrime(owner: THREE.Object3D, name: string, group: 'case' | 'fan' | 'screen', w: number, h: number, pos: THREE.Vector3, rot: THREE.Euler) {
    const g = new GrimeSurface(name, group === 'screen' ? 'smudge' : 'dust', w, h, 200);
    g.mesh.position.copy(pos);
    g.mesh.rotation.copy(rot);
    owner.add(g.mesh);
    this.grimes.push(g);
    (group === 'case' ? this.caseGrimes : group === 'fan' ? this.fanGrimes : this.monitorGrimes).push(g);
    return g;
  }

  /** Storage for all the electronics: component rack, tray, crates, pegboard */
  private buildTech() {
    const RX = 2.42, RZ = -2.272, W = 1.16, H = 1.92, D = 0.44, S = [0.1, 0.62, 1.0, 1.4, 1.86];
    this.pp('comp_rack', RX, 0, RZ);
    this.physics.staticBox(RX, H / 2, RZ, W / 2, H / 2, D / 2);
    const slot = (accepts: string, x: number, floor: number, z: number, o: Partial<Slot> = {}) =>
      this.techSlots.push({ id: `${accepts}${this.techSlots.length}`, accepts, pos: v3(x, floor, z), rotY: 0, filled: false, floor, reach: 1.05, ...o });
    const rk = (k: string, x: number, shelf: number, dz: number, o: Partial<Slot> = {}) => slot(k, RX + x, S[shelf] + 0.001, RZ + dz, o);
    // bottom: PC cases · parts · motherboards · graphics cards and fans
    [-0.37, 0, 0.37].forEach((x, i) => rk('pccase', x, 0, 0.0, { variant: i }));
    rk('partsbox', -0.27, 1, 0);
    rk('psu', 0.105, 1, 0.02);
    rk('cooler', 0.255, 1, 0.05, { variant: 0 });
    rk('cooler', 0.375, 1, 0.08, { variant: 1 });
    rk('hdd', 0.495, 1, 0.08);
    const lean = Math.PI / 2 - 0.2;
    [-0.43, -0.165, 0.1].forEach((x, i) => rk('mobo', x, 2, -0.13, { rotX: lean, variant: i }));
    [-0.39, -0.055].forEach((x, i) => rk('gpu', x, 3, -0.02, { rotX: lean, variant: i }));
    rk('gpu', 0.25, 3, -0.02, { rotX: lean, variant: 2 });
    rk('fan', 0.47, 3, 0.02, { rotX: lean + 0.1, variant: 0 });
    slot('fan', RX + 0.47, S[3] + 0.125, RZ - 0.01, { rotX: lean + 0.1, variant: 1 });
    // tray: RAM on the foam, processors and SSD in the cells
    const tx = RX + 0.392, tz = RZ + 0.08;
    this.pp('parts_tray', tx, S[2], tz);
    for (let i = 0; i < 3; i++) slot('ram', tx - 0.074, S[2] + 0.012, tz - 0.06 + i * 0.055, { variant: i });
    for (let i = 0; i < 2; i++) slot('cpu', tx + 0.094, S[2] + 0.012, tz - 0.07 + i * 0.072);
    slot('ssd', tx + 0.094, S[2] + 0.012, tz + 0.07);
    // top shelf decoration: empty retail boxes, an old carton
    this.pp('retail_box', RX - 0.36, S[4] + 0.056, RZ, 0.12);
    this.pp('retail_box', RX - 0.33, S[4] + 0.167, RZ - 0.01, -0.08);
    const ct = this.pp('carton', RX + 0.22, S[4] + 0.1375, RZ, 0.3);
    if (ct) ct.scale.setScalar(0.8);
    // table: screens in the back row, laptops in front
    const TY = 0.7415, any = { reach: 0.8 };
    slot('tv', 0.24, TY, -0.02, { ...any, reach: 1.1 });
    slot('monitor', 1.05, TY, 0.0, any);
    slot('crt', 1.62, TY, 0.0, any);
    [0.2, 0.84, 1.48].forEach((x, i) => slot('laptop', x, TY, 0.66, { ...any, variant: i }));
    // pegboard with hooks
    const PX = 2.52, PY = 1.42, back = ROOM.maxZ;
    this.pp('pegboard', PX, PY, back, Math.PI);
    ['screwdriver', 'screwdriver', 'screwdriver', 'pliers', 'wrench'].forEach((k, i) =>
      this.techSlots.push({ id: 'peg' + i, accepts: k, pos: v3(PX + 0.36 - i * 0.12, PY + 0.02, back - 0.034), rotX: k === 'screwdriver' ? Math.PI : 0, rotY: Math.PI, filled: false, reach: 0.95, variant: k === 'screwdriver' ? i : 0 }));
    this.techSlots.push({ id: 'peg5', accepts: 'multimeter', pos: v3(PX - 0.26, PY + 0.0, back - 0.06), rotY: Math.PI, filled: false, reach: 0.95 });
    // crates
    for (const [k, p] of [['cable', 'crate_cables'], ['ewaste', 'crate_ewaste']] as const) {
      const c = this.crates[k];
      this.pp(p, c.center.x, 0, c.center.z, Math.PI);
      for (const s of [-1, 1]) {
        this.physics.staticBox(c.center.x + s * 0.25, 0.15, c.center.z, 0.012, 0.15, 0.19);
        this.physics.staticBox(c.center.x, 0.15, c.center.z + s * 0.18, 0.25, 0.15, 0.012);
      }
    }
    // a few loose bits of workshop character
    this.pp('boombox', 3.42, 2.335, 0.25, -Math.PI / 2 + 0.1);
    this.pp('stationery', -0.35, 0.842, -2.35, 0.4);
  }

  private flat = new THREE.Euler(-Math.PI / 2, 0, 0);
  private addInteract(id: string, objs: THREE.Object3D[], pos: THREE.Vector3, label: () => string, act: () => boolean) {
    for (const obj of objs) {
      obj.traverse((o) => (o.userData.interact = id));
      this.interactMeshes.push(obj);
    }
    this.interactables.push({ id, pos, label, act });
  }
  interactable(id: string) {
    return this.interactables.find((i) => i.id === id);
  }

  // ---------- materials ----------
  mats = {
    wall: pbr('wall', { tile: 2.2, color: '#d6d0c3', normal: 1.3 }),
    ceil: pbr('ceil', { tile: 3, color: '#efece5', normal: 0.6 }),
    white: pbr('plasticB', { tile: 1, color: '#eeeae1', rough: 0.95 }),
    woodDark: pbr('woodDark', { tile: 1.3, color: '#c9b8a6', rough: 1.1 }),
    woodLight: pbr('woodLight', { tile: 1.5, color: '#cdb79a' }),
    woodWhite: pbr('woodWhite', { tile: 1.1, color: '#e4dbcb', rot: Math.PI / 2 }),
    black: pbr('plastic', { tile: 0.35, color: '#1c1c1f', rough: 1.05, normal: 0.6 }),
    plastic: pbr('plastic', { tile: 0.3, color: '#303035', normal: 0.7 }),
    metal: pbr('brushed', { tile: 0.4, color: '#c9ccd1', metal: 1, rough: 0.9 }),
    carbon: pbr('walnut', { tile: 1, color: '#8a7565', rough: 0.95 }),
    mattress: pbr('waffle', { tile: 0.3, color: '#e9e6df', normal: 1 }),
    curtain: pbr('linen', { tile: 0.3, color: '#7c6a63', side: THREE.DoubleSide, normal: 1.2, sheen: '#6b5a52' }),
    headboard: pbr('caban', { tile: 0.28, color: '#6a6f79', normal: 1.2, sheen: '#565b66' }),
    wicker: new THREE.MeshStandardMaterial({ map: T.wickerTex(), bumpMap: T.wickerTex(), bumpScale: 3, color: '#c9b79c', roughness: 0.85 }),
    doorWood: pbr('doorWood', { tile: 1.2, rot: Math.PI / 2 }),
  };

  /** place a Blender prop; returns null when props.glb is unavailable (caller then builds primitives) */
  private pp(name: string, x: number, y: number, z: number, ry = 0, parent: THREE.Object3D = this.group) {
    const o = prop(name);
    if (!o) return null;
    o.position.set(x, y, z);
    o.rotation.y = ry;
    parent.add(o);
    return o;
  }

  private buildShell() {
    const { minX, maxX, minZ, maxZ, H } = ROOM;
    const W = maxX - minX, D = maxZ - minZ;
    // floor
const floor = this.m(new THREE.PlaneGeometry(W, D), pbr('floor', { tile: 2, rough: 0.92, coat: 0.18, coatRough: 0.32 }), 0, 0, 0, this.group, false, true);
    floor.rotation.x = -Math.PI / 2;
    this.physics.staticBox(0, -0.25, 0, W / 2 + 1, 0.25, D / 2 + 1);
    // ceiling
    const ceil = this.m(new THREE.PlaneGeometry(W, D), this.mats.ceil, 0, H, 0, this.group, false, true);
    ceil.rotation.x = Math.PI / 2;
    this.physics.staticBox(0, H + 0.25, 0, W / 2 + 1, 0.25, D / 2 + 1);
    const t = 0.3;
    const wallBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
      const w = x1 - x0, h = y1 - y0, d = z1 - z0;
      if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
      const me = this.m(new THREE.BoxGeometry(w, h, d), this.mats.wall, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      me.castShadow = true;
      this.physics.staticBox((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, w / 2, h / 2, d / 2);
    };
    // back wall with window above desk (x -0.55..1.45, y 1.1..2.3)
    const bw = { a: -0.55, b: 1.45, y0: 1.1, y1: 2.3 };
    wallBox(minX - t, bw.a, 0, H, minZ - t, minZ);
    wallBox(bw.b, maxX + t, 0, H, minZ - t, minZ);
    wallBox(bw.a, bw.b, 0, bw.y0, minZ - t, minZ);
    wallBox(bw.a, bw.b, bw.y1, H, minZ - t, minZ);
    // front wall (door is a mesh in front of it)
    // …with a real opening behind the door, so it can swing open onto the hallway
    const dw = { a: -1.65 - 0.485, b: -1.65 + 0.485, h: 2.1 };
    wallBox(minX - t, dw.a, 0, H, maxZ, maxZ + t);
    wallBox(dw.b, maxX + t, 0, H, maxZ, maxZ + t);
    wallBox(dw.a, dw.b, dw.h, H, maxZ, maxZ + t);
    this.physics.staticBox(-1.65, dw.h / 2, maxZ + t / 2, 0.5, dw.h / 2, t / 2);
    // right wall
    wallBox(maxX, maxX + t, 0, H, minZ, maxZ);
    // left wall with window next to the bed (z -0.9..0.4, y 0.95..2.25)
    const lw = { a: -0.9, b: 0.4, y0: 0.95, y1: 2.25 };
    wallBox(minX - t, minX, 0, H, minZ, lw.a);
    wallBox(minX - t, minX, 0, H, lw.b, maxZ);
    wallBox(minX - t, minX, 0, lw.y0, lw.a, lw.b);
    wallBox(minX - t, minX, lw.y1, H, lw.a, lw.b);

    this.buildWindow('back', bw.a, bw.b, bw.y0, bw.y1);
    this.buildWindow('left', lw.a, lw.b, lw.y0, lw.y1);

    // skirting boards
    const sk = this.mats.white;
    this.m(new THREE.BoxGeometry(W, 0.09, 0.02), sk, 0, 0.045, minZ + 0.01);
    for (const [a, b] of [[minX, dw.a - 0.07], [dw.b + 0.07, maxX]]) this.m(new THREE.BoxGeometry(b - a, 0.09, 0.02), sk, (a + b) / 2, 0.045, maxZ - 0.01);
    this.m(new THREE.BoxGeometry(0.02, 0.09, D), sk, minX + 0.01, 0.045, 0);
    this.m(new THREE.BoxGeometry(0.02, 0.09, D), sk, maxX - 0.01, 0.045, 0);
    // crown molding
    this.m(new THREE.BoxGeometry(W, 0.06, 0.04), sk, 0, H - 0.03, minZ + 0.02, this.group, false);
    this.m(new THREE.BoxGeometry(W, 0.06, 0.04), sk, 0, H - 0.03, maxZ - 0.02, this.group, false);

    // rug
    const rug = this.m(new THREE.PlaneGeometry(1.5, 2.3), this.rugMat(), -1.25, 0.006, 0.15, this.group, false, true);
    rug.rotation.x = -Math.PI / 2;

    // floor dirt (covers whole floor, above the rug)
    this.floorGrime = this.grime('Floor', 'floor', W - 0.02, D - 0.02, 64, v3(0, 0.012, 0), this.flat);
  }

  /** woven rug: scanned carpet pile under the printed pattern */
  private rugMat() {
    const m = pbr('carpet', { tile: 0.6, normal: 1.6 });
    const pat = T.rugTex();
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPat = { value: pat };
      sh.fragmentShader = 'uniform sampler2D uPat;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
        vec4 pile = texture2D(map, vMapUv);
        vec2 r = vMapUv * 0.6; vec4 pt = texture2D(uPat, vec2(r.x / 1.5, r.y / 2.3) + 0.5);
        float g = dot(pt.rgb, vec3(0.3, 0.59, 0.11));
        diffuseColor.rgb *= mix(vec3(g), pt.rgb, 0.55) * (0.35 + 1.5 * dot(pile.rgb, vec3(0.333)));`);
    };
    return m;
  }

  private buildWindow(side: 'back' | 'left', a: number, b: number, y0: number, y1: number) {
    const g = new THREE.Group();
    const w = b - a, h = y1 - y0;
    const frame = this.mats.white;
    // build in local space: window plane is XY, interior faces +z
    const fw = 0.06;
    this.m(new THREE.BoxGeometry(w + 0.1, fw, 0.12), frame, 0, h / 2 + fw / 2, 0, g);
    this.m(new THREE.BoxGeometry(w + 0.1, fw, 0.12), frame, 0, -h / 2 - fw / 2, 0, g);
    this.m(new THREE.BoxGeometry(fw, h, 0.12), frame, -w / 2 - fw / 2, 0, 0, g);
    this.m(new THREE.BoxGeometry(fw, h, 0.12), frame, w / 2 + fw / 2, 0, 0, g);
    this.m(new THREE.BoxGeometry(0.04, h, 0.06), frame, 0, 0, 0, g);
    this.m(new THREE.BoxGeometry(w, 0.04, 0.06), frame, 0, h * 0.1, 0, g);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshPhysicalMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.12, roughness: 0.05, metalness: 0, depthWrite: false }));
    glass.position.z = -0.02;
    g.add(glass);
    // sill
    this.m(new THREE.BoxGeometry(w + 0.25, 0.04, 0.26), frame, 0, -h / 2 - fw - 0.02, 0.1, g);
    // curtains
    const curtMat = this.mats.curtain;
    const set = { objs: [] as THREE.Object3D[], open: [] as number[], closed: [] as number[], closedNow: false, t: 0, w };
    for (const sgn of [-1, 1]) {
      // window group sits 0.15 m behind the wall face; the folds are ±0.055 deep
      const cp = this.pp('curtain', sgn * (w / 2 + 0.22), 0.1 + (h + 0.45) / 2, 0.215, 0, g);
      if (cp) {
        cp.scale.y = h + 0.45;
        if (sgn > 0) cp.scale.x = -1;
        set.objs.push(cp);
        set.open.push(sgn * (w / 2 + 0.22));
        set.closed.push(sgn * (w / 4 + 0.01));
        continue;
      }
      const cg = new THREE.PlaneGeometry(0.55, h + 0.45, 24, 6);
      const p = cg.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 28) * 0.035 + 0.04);
      cg.computeVertexNormals();
      const c = this.m(cg, curtMat, sgn * (w / 2 + 0.22), 0.1, 0.12, g);
      c.castShadow = true;
    }
    this.m(new THREE.CylinderGeometry(0.015, 0.015, w + 1.2, 8), this.mats.metal, 0, h / 2 + 0.3, hasProp('curtain') ? 0.215 : 0.14, g).rotation.z = Math.PI / 2;
    // place group
    if (side === 'back') {
      g.position.set((a + b) / 2, (y0 + y1) / 2, ROOM.minZ - 0.15);
      this.physics.staticBox((a + b) / 2, y0 - 0.08, ROOM.minZ - 0.03, w / 2 + 0.12, 0.03, 0.13);
      this.grime('Back windowsill', 'dust', w + 0.2, 0.2, 140, v3((a + b) / 2, y0 - 0.034, ROOM.minZ + 0.015), this.flat);
    } else {
      g.position.set(ROOM.minX - 0.15, (y0 + y1) / 2, (a + b) / 2);
      g.rotation.y = Math.PI / 2;
      this.physics.staticBox(ROOM.minX - 0.03, y0 - 0.08, (a + b) / 2, 0.13, 0.03, w / 2 + 0.12);
      this.grime('Side windowsill', 'dust', w + 0.2, 0.2, 140, v3(ROOM.minX + 0.015, y0 - 0.034, (a + b) / 2), new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2));
    }
    this.group.add(g);
    if (set.objs.length) {
      this.curtainSets.push(set);
      const wc = side === 'back' ? v3((a + b) / 2, 1.0, ROOM.minZ + 0.4) : v3(ROOM.minX + 0.4, 1.0, (a + b) / 2);
      this.addInteract('curtains_' + side, set.objs, wc, () => (set.closedNow ? 'Open curtains' : 'Close curtains'), () => {
        set.closedNow = !set.closedNow;
        return set.closedNow;
      });
    }
    // the real world outside: photographed 360° panorama, slightly over-exposed like a camera set for the interior
    if (side === 'back') {
      const out = new THREE.Mesh(new THREE.SphereGeometry(28, 48, 32), new THREE.MeshBasicMaterial({ map: tex('outside_4k'), side: THREE.BackSide, color: new THREE.Color(2.1, 2.12, 2.2), fog: false }));
      out.position.set(0, -4, 0); // the flat is on the second floor: roofs and sky, not gravel
      out.scale.x = -1;
      out.rotation.y = -0.06;
      out.name = 'outside';
      this.group.add(out);
    }
  }

  // ------------------------------------------------------------------ front door & hallway (opening scene)
  /** hinge of the door leaf: rotation.y > 0 swings it into the room */
  frontDoor = new THREE.Group();
  hall = new THREE.Group();
  hallLamp: THREE.SpotLight | null = null;
  showHall(on: boolean) {
    this.hall.visible = on;
    if (this.hallLamp) this.hallLamp.intensity = on ? 16 : 0;
  }
  private rocker: THREE.Object3D | null = null;
  private hemi!: THREE.HemisphereLight;
  private morning = 0;

  setCeiling(on: boolean) {
    const c = this.ceilingParts!;
    this.lights.ceiling = on;
    c.spot.intensity = on ? 7 : 0;
    c.fill.intensity = on ? 1.2 : 0;
    c.mat.emissiveIntensity = on ? 1.4 : 0;
    if (this.rocker) this.rocker.rotation.x = on ? -0.18 : 0.18;
  }
  /** 1 = first light of the morning (dim, bluish room with a low golden sun), 0 = normal day */
  setMorning(k: number) {
    this.morning = k;
    this.hemi.intensity = 0.16 * (1 + 1.6 * k);
    this.scene.environmentIntensity = 0.85 * (1 - 0.3 * k);
    this.sun?.color.set(0xffe6c4).lerp(_dawn, k);
  }

  /** split the Blender door into frame (stays) and leaf (swings) by material, and build the hallway behind it */
  private hangDoor(prop: THREE.Object3D | null, sign: THREE.Object3D, dx: number, z: number) {
    const hx = dx - 0.475;
    this.frontDoor.position.set(hx, 0, z);
    this.group.add(this.frontDoor);
    this.group.updateMatrixWorld(true);
    if (prop) {
      const leaf: THREE.Object3D[] = [];
      prop.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && (m.material as THREE.Material) !== this.mats.white) leaf.push(m);
      });
      for (const m of leaf) this.frontDoor.attach(m);
    }
    this.frontDoor.attach(sign);
    const h = this.hall, wall = pbr('wall', { tile: 1.6, color: '#d8c39a' }), fl = this.mats.woodLight;
    const zc = ROOM.maxZ + 0.3 + 0.75, W = 3.4;
    const add = (w: number, hh: number, d: number, m: THREE.Material, x: number, y: number, zz: number) => { const b = this.m(new THREE.BoxGeometry(w, hh, d), m, x, y, zz, h); return b; };
    add(W, 0.05, 1.86, fl, dx, -0.025, zc - 0.15);
    add(W, 0.05, 1.5, wall, dx, 2.55, zc);
    add(W, 2.6, 0.05, wall, dx, 1.3, zc + 0.77);
    add(0.05, 2.6, 1.5, wall, dx - W / 2, 1.3, zc);
    add(0.05, 2.6, 1.5, wall, dx + W / 2, 1.3, zc);
    add(W, 0.09, 0.02, this.mats.white, dx, 0.045, zc + 0.74);
    // every hallway needs an old framed picture and a coat rack
    add(0.62, 0.46, 0.03, this.mats.woodDark, dx + 0.15, 1.62, zc + 0.735);
    const pic = this.m(new THREE.PlaneGeometry(0.52, 0.36), new THREE.MeshStandardMaterial({ map: T.posterTex(1), roughness: 0.4 }), dx + 0.15, 1.62, zc + 0.718, h, false);
    pic.rotation.y = Math.PI;
    const lamp = new THREE.SpotLight(0xffd29a, 16, 9, 1.05, 0.7, 1.4);
    lamp.position.set(dx + 0.1, 2.45, zc + 0.35);
    lamp.target.position.set(dx, 0.2, ROOM.maxZ - 1.2);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.bias = -0.0006;
    lamp.shadow.normalBias = 0.02;
    // The lamp itself always stays in the scene (dark while the hallway is closed): a changing number of lights would make the
    // graphics driver rebuild every shader, which freezes the first cutscene frame for many seconds.
    this.scene.add(lamp, lamp.target);
    this.hallLamp = lamp;
    this.showHall(false);
    this.group.add(h);
  }

  private buildLights() {
    const hemi = (this.hemi = new THREE.HemisphereLight(0xe6ecf5, 0x6b5a48, 0.16));
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffe6c4, 4.4);
    sun.position.set(-6.5, 5.2, -5.5);
    this.sunTarget.position.set(0.2, 0, 0.4);
    this.scene.add(this.sunTarget);
    sun.target = this.sunTarget;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -7; sc.right = 7; sc.top = 7; sc.bottom = -7; sc.near = 1; sc.far = 25;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun);
    this.sun = sun;

    // ceiling lamp
    const lampG = new THREE.Group();
    this.m(new THREE.CylinderGeometry(0.34, 0.3, 0.08, 32), this.mats.white, 0, -0.04, 0, lampG, false);
    const lampMat = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff3d6', emissiveIntensity: 1.4 });
    this.m(new THREE.CylinderGeometry(0.3, 0.3, 0.01, 32), lampMat, 0, -0.085, 0, lampG, false);
    lampG.position.set(0.3, ROOM.H, 0);
    this.group.add(lampG);
    const spot = new THREE.SpotLight(0xffe7c4, 7, 0, 1.25, 0.8, 1.6);
    spot.position.set(0.3, ROOM.H - 0.1, 0);
    spot.target.position.set(0.3, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0005;
    spot.shadow.normalBias = 0.02;
    this.scene.add(spot, spot.target);
    const fill = new THREE.PointLight(0xffe7c4, 1.2, 9, 1.5);
    fill.position.set(0.3, ROOM.H - 0.4, 0.8);
    this.scene.add(fill);
    this.ceilingParts = { spot, fill, mat: lampMat };

    // purple gamer LED strip along the back wall top
    const ledMat = new THREE.MeshStandardMaterial({ color: '#b04dff', emissive: '#b04dff', emissiveIntensity: 1.6 });
    this.rgbMats.push(ledMat);
    this.m(new THREE.BoxGeometry(7.4, 0.02, 0.02), ledMat, 0, ROOM.H - 0.08, ROOM.minZ + 0.05, this.group, false, false);
    const led = new THREE.PointLight(0xb04dff, 0.9, 4, 1.8);
    led.position.set(0.4, 2.55, -2.2);
    this.scene.add(led);

    this.buildDaylight();
    // dust motes floating in the sun
    const n = 400;
    const g = new THREE.BufferGeometry();
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([rand(-3.5, 1.5), rand(0.2, 2.5), rand(-2.4, 1.5)], i * 3);
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    // soft round sprite so the motes read as dust in the sunbeam rather than square pixels
    const dc = document.createElement('canvas');
    dc.width = dc.height = 32;
    const dctx = dc.getContext('2d')!;
    const grad = dctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    dctx.fillStyle = grad;
    dctx.fillRect(0, 0, 32, 32);
    const dtex = new THREE.CanvasTexture(dc);
    this.dustMotes = new THREE.Points(g, new THREE.PointsMaterial({ color: '#fff4d0', map: dtex, size: 0.014, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.group.add(this.dustMotes);
  }

  /** soft skylight entering through each window */
  private buildDaylight() {
    for (const [x, y, z, ry, w, h] of [[0.45, 1.7, ROOM.minZ + 0.02, 0, 2, 1.2], [ROOM.minX + 0.02, 1.6, -0.25, Math.PI / 2, 1.3, 1.3]] as const) {
      const l = new THREE.RectAreaLight(0xdbe8ff, 3.2, w, h);
      l.position.set(x, y, z);
      l.rotation.y = ry + Math.PI; // RectAreaLight shines along its local -Z
      this.scene.add(l);
      this.skyLights.push(l);
    }
  }
  skyLights: THREE.RectAreaLight[] = [];

  private buildBed() {
    const cx = -2.97, cz = -1.37; // 1.5 x 2.2 bed in the back-left corner
    const wd = this.mats.woodDark;
    if (this.pp('bed', cx, 0, cz)) {
      this.physics.staticBox(cx, 0.575, -2.44, 0.8, 0.575, 0.035);
      this.physics.staticBox(cx, 0.25, -0.24, 0.8, 0.25, 0.03);
    } else {
      // frame
      this.rb(1.56, 0.2, 2.24, wd, cx, 0.3, cz, 0.02);
      for (const [dx, dz] of [[-0.72, -1.05], [0.72, -1.05], [-0.72, 1.05], [0.72, 1.05]]) this.rb(0.08, 0.2, 0.08, wd, cx + dx, 0.1, cz + dz, 0.01);
      this.rb(1.48, 0.2, 2.14, this.mats.mattress, cx, 0.48, cz, 0.06);
      // headboard & footboard
      this.solid(1.6, 1.15, 0.07, wd, cx, 0.575, -2.44, 0.02);
      this.solid(1.6, 0.5, 0.06, wd, cx, 0.25, -0.24, 0.02);
      for (let i = 0; i < 4; i++) this.rb(0.3, 0.5, 0.02, this.mats.woodLight, cx - 0.54 + i * 0.36, 0.78, -2.4, 0.01);
    }
    this.physics.staticBox(cx, 0.39, cz, 0.78, 0.19, 1.12);
    this.bed = new Bed(v3(cx, 0, cz - 0.05), this.group);
    // pillow slots at the head of the bed
    this.bed.pillowSlots.push({ id: 'pillow1', accepts: 'pillow', pos: v3(cx - 0.36, 0.67, -2.15), rotY: 0, filled: false });
    this.bed.pillowSlots.push({ id: 'pillow2', accepts: 'pillow', pos: v3(cx + 0.36, 0.67, -2.15), rotY: 0, filled: false });
    // poster above bed
    const p = this.m(new THREE.PlaneGeometry(0.6, 0.84), new THREE.MeshStandardMaterial({ map: T.posterTex(0), roughness: 0.6 }), cx, 1.75, -2.49, this.group, false);
    p.position.z = ROOM.minZ + 0.005;
  }

  private buildDesk() {
    const cx = 0.43, cz = -2.1, W = 2.5, D = 0.8, H = 0.76;
    // top
    this.solid(W, 0.04, D, this.mats.carbon, cx, H - 0.02, cz, 0.01);
    // RGB edge
    const rgb = new THREE.MeshStandardMaterial({ color: '#00e5ff', emissive: '#00e5ff', emissiveIntensity: 2.5 });
    this.rgbMats.push(rgb);
    this.m(new THREE.BoxGeometry(W - 0.02, 0.008, 0.008), rgb, cx, H - 0.035, cz + D / 2 + 0.002, this.group, false, false);
    // legs (side frames)
    const frame = this.pp('desk_frame', cx, 0, cz);
    for (const sx of [-1, 1]) {
      if (frame) this.physics.staticBox(cx + sx * (W / 2 - 0.08), (H - 0.04) / 2, cz, 0.03, (H - 0.04) / 2, (D - 0.1) / 2);
      else this.solid(0.06, H - 0.04, D - 0.1, this.mats.black, cx + sx * (W / 2 - 0.08), (H - 0.04) / 2, cz, 0.01);
    }
    if (!frame) this.rb(W - 0.2, 0.18, 0.03, this.mats.black, cx, 0.55, cz - D / 2 + 0.06, 0.01);
    // monitors
    const screens: ['game' | 'chat', number, number][] = [['game', cx - 0.36, 0.18], ['chat', cx + 0.36, -0.18]];
    for (const [kind, x, ry] of screens) {
      const g = new THREE.Group();
      g.position.set(x, H, cz - 0.18);
      g.rotation.y = ry;
      this.group.add(g);
      if (!this.pp('monitor', 0, 0, 0, 0, g)) {
        this.rb(0.24, 0.015, 0.18, this.mats.black, 0, 0.008, 0, 0.006, g);
        this.rb(0.05, 0.3, 0.03, this.mats.black, 0, 0.16, -0.05, 0.01, g);
        this.rb(0.66, 0.4, 0.035, this.mats.black, 0, 0.38, 0, 0.01, g);
      }
      const sc = T.screenTex(kind);
      this.screens.push(sc);
      const scr = this.m(new THREE.PlaneGeometry(0.62, 0.35), new THREE.MeshStandardMaterial({ map: sc.tex, emissive: '#ffffff', emissiveMap: sc.tex, emissiveIntensity: 1.1, roughness: 0.2 }), 0, 0.385, 0.0185, g, false, false);
      g.updateMatrixWorld(true);
      const wp = scr.getWorldPosition(new THREE.Vector3());
      const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
      const sm = this.grime(kind === 'game' ? 'Left monitor' : 'Right monitor', 'smudge', 0.62, 0.35, 300, wp.add(nrm.multiplyScalar(0.003)), new THREE.Euler(0, ry, 0));
      void sm;
      this.physics.staticBox(x, H + 0.38, cz - 0.18, 0.33, 0.2, 0.03, ry);
    }
    // speakers
    for (const sx of [-0.55, 1.42]) {
      const s = this.rb(0.14, 0.24, 0.14, this.mats.black, sx, H + 0.12, cz - 0.25, 0.02);
      const cone = this.m(new THREE.CylinderGeometry(0.045, 0.045, 0.01, 20), this.mats.plastic, 0, 0.03, 0.071, s, false);
      cone.rotation.x = Math.PI / 2;
    }
    // desk lamp
    const lg = new THREE.Group();
    lg.position.set(1.6, H, -2.38);
    this.group.add(lg);
    this.m(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 20), this.mats.black, 0, 0.01, 0, lg);
    const arm = this.m(new THREE.CylinderGeometry(0.01, 0.01, 0.42, 8), this.mats.metal, 0, 0.21, 0, lg);
    arm.rotation.z = 0.25;
    const head = this.m(new THREE.ConeGeometry(0.07, 0.12, 20, 1, true), this.mats.black, -0.08, 0.42, 0.06, lg);
    head.rotation.x = 0.6;
    const bulbMat = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffc070', emissiveIntensity: 2 });
    this.m(new THREE.SphereGeometry(0.025, 12, 8), bulbMat, -0.08, 0.39, 0.075, lg, false, false);
    const dl = new THREE.PointLight(0xffc070, 2.5, 2.5, 1.5);
    dl.position.set(1.52, H + 0.35, -2.3);
    this.scene.add(dl);
    this.addInteract('lamp', [lg], v3(1.6, H + 0.2, -2.25), () => (this.lights.lamp ? 'Turn off desk lamp' : 'Turn on desk lamp'), () => {
      this.lights.lamp = !this.lights.lamp;
      dl.intensity = this.lights.lamp ? 2.5 : 0;
      bulbMat.emissiveIntensity = this.lights.lamp ? 2 : 0;
      return this.lights.lamp;
    });
    // monitor glow
    const glow = new THREE.PointLight(0x6aa8ff, 3, 3.5, 1.5);
    glow.position.set(cx, H + 0.4, cz + 0.2);
    this.scene.add(glow);
    // headset stand (left side)
    this.m(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 20), this.mats.black, -0.62, H + 0.01, -1.92);
    this.m(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 8), this.mats.black, -0.62, H + 0.15, -1.92);
    this.physics.staticBox(-0.62, H + 0.15, -1.92, 0.02, 0.14, 0.02);
    // desk slots
    this.deskSlots.push({ id: 'keyboard', accepts: 'keyboard', pos: v3(cx, H + 0.02, -1.92), rotY: 0, filled: false });
    this.deskSlots.push({ id: 'mouse', accepts: 'mouse', pos: v3(cx + 0.55, H + 0.02, -1.9), rotY: 0, filled: false });
    this.deskSlots.push({ id: 'headset', accepts: 'headset', pos: v3(-0.62, H + 0.33, -1.92), rotY: Math.PI / 2, filled: false });
    this.deskSlots.push({ id: 'controller', accepts: 'controller', pos: v3(1.25, H + 0.025, -1.92), rotY: 0, filled: false });
    // dust on the desk
    this.grime('Desk', 'dust', W - 0.04, D - 0.04, 70, v3(cx, H + 0.002, cz), this.flat);

    // gaming PC tower next to the desk
    const pc = new THREE.Group();
    pc.position.set(1.4, 0, -2.16);
    this.group.add(pc);
    const tower = this.pp('pc_gaming', 0, 0.2315, 0, 0, pc);
    if (!tower) this.rb(0.21, 0.46, 0.45, this.mats.black, 0, 0.23, 0, 0.01, pc);
    this.physics.staticBox(1.4, 0.23, -2.16, 0.11, 0.23, 0.24);
    this.addInteract('pc', [pc], v3(1.4, 0.5, -1.75), () => (this.lights.rgbParty ? 'Set RGB to calm mode' : 'Set RGB to PARTY mode'), () => {
      this.lights.rgbParty = !this.lights.rgbParty;
      return this.lights.rgbParty;
    });
    this.caseGrime('Desk PC glass', 0.42, 0.42, v3(1.4 - 0.1135, 0.235, -2.16), new THREE.Euler(0, -Math.PI / 2, 0));
    this.fanGrime('Desk PC fans', 0.17, 0.4, v3(1.4, 0.235, -1.9), new THREE.Euler());
    const pcl = new THREE.PointLight(0xff00aa, 0.35, 1.4, 1.6);
    pcl.position.set(1.15, 0.4, -2.05);
    this.scene.add(pcl);
  }

  private buildTable() {
    const cx = 0.89, cz = 0.36, W = 2.4, D = 1.25, H = 0.74;
    if (this.pp('table', cx, 0, cz)) {
      this.physics.staticBox(cx, H - 0.025, cz, W / 2, 0.025, D / 2);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.physics.staticBox(cx + sx * (W / 2 - 0.1), (H - 0.05) / 2, cz + sz * (D / 2 - 0.1), 0.035, (H - 0.05) / 2, 0.035);
    } else {
      this.solid(W, 0.05, D, this.mats.woodLight, cx, H - 0.025, cz, 0.015);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        this.solid(0.07, H - 0.05, 0.07, this.mats.woodDark, cx + sx * (W / 2 - 0.1), (H - 0.05) / 2, cz + sz * (D / 2 - 0.1), 0.01);
      }
      this.rb(W - 0.3, 0.08, 0.03, this.mats.woodDark, cx, H - 0.09, cz - D / 2 + 0.1, 0.01);
      this.rb(W - 0.3, 0.08, 0.03, this.mats.woodDark, cx, H - 0.09, cz + D / 2 - 0.1, 0.01);
    }
    this.grime('Table', 'dust', W - 0.06, D - 0.06, 60, v3(cx, H + 0.002, cz), this.flat);
  }

  private buildFurniture() {
    // Tall furniture along the right wall: bookshelf section + wardrobe section
    const x0 = 3.1, x1 = ROOM.maxX, Hh = 2.1;
    const wood = this.mats.woodWhite;
    const xc = (x0 + x1) / 2, dep = x1 - x0;
    // --- bookshelf: z -2.48..-1.48
    const bz0 = -2.48, bz1 = -1.48, bzc = (bz0 + bz1) / 2;
    this.solid(dep, Hh, 0.03, wood, xc, Hh / 2, bz0 + 0.015, 0.005);
    this.solid(dep, Hh, 0.03, wood, xc, Hh / 2, bz1 - 0.015, 0.005);
    this.solid(0.02, Hh, bz1 - bz0, wood, x1 - 0.01, Hh / 2, bzc, 0.003);
    const shelfYs = [0.05, 0.47, 0.9, 1.35, 1.8, 2.09];
    for (const y of shelfYs) this.solid(dep - 0.02, 0.03, bz1 - bz0 - 0.05, wood, xc, y, bzc, 0.004);
    // decor books
    const colors = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#f39c12', '#16a085', '#d35400', '#34495e'];
    const titles = ['HOW TO CLEAN', 'SOCKS: A HISTORY', 'DUST & YOU', 'GAMING 101', 'LORE', 'MATH?', 'PIZZA BIBLE', 'MANGA'];
    const decor = (y: number, za: number, zb: number) => {
      let z = za;
      while (z < zb) {
        const th = rand(0.03, 0.055), hh = rand(0.2, 0.3);
        const c = pick(colors);
        const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
        const spine = new THREE.MeshStandardMaterial({ map: T.bookSpineTex(c, pick(titles)), roughness: 0.7 });
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, hh, th), [mat, spine, mat, mat, mat, mat]);
        b.position.set(xc - 0.05, y + 0.015 + hh / 2, z + th / 2);
        b.rotation.x = rand(-0.03, 0.03);
        b.castShadow = true;
        b.receiveShadow = true;
        this.group.add(b);
        z += th + 0.004;
      }
    };
    decor(0.47, bz0 + 0.04, bz1 - 0.06);
    decor(0.9, -1.85, bz1 - 0.06);
    decor(0.05, bz0 + 0.04, -1.9);
    decor(1.8, bz0 + 0.04, -2.0);
    // figurine & plant on lower shelf
    this.m(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshStandardMaterial({ color: '#ffcc00', metalness: 0.8, roughness: 0.2 }), xc - 0.05, 0.13, -1.7);
    // book slots on the 3rd shelf (y = 0.9)
    for (let i = 0; i < 4; i++) this.bookSlots.push({ id: 'book' + i, accepts: 'book', pos: v3(xc - 0.06, 0.915 + 0.14, -2.36 + i * 0.12), rotY: 0, rotX: 0, filled: false });
    // dust on the 4th shelf (eye level)
    this.grime('Bookshelf', 'dust', bz1 - bz0 - 0.06, dep - 0.04, 150, v3(xc, 1.367, bzc), new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2));

    // --- wardrobe: z -1.46..0.65
    const wz0 = -1.46, wz1 = 0.65, wzc = (wz0 + wz1) / 2, wl = wz1 - wz0;
    this.solid(dep, Hh, 0.03, wood, xc, Hh / 2, wz0 + 0.015, 0.005);
    this.solid(dep, Hh, 0.03, wood, xc, Hh / 2, wz1 - 0.015, 0.005);
    this.solid(0.02, Hh, wl, wood, x1 - 0.01, Hh / 2, wzc, 0.003);
    this.solid(dep, 0.03, wl, wood, xc, Hh - 0.015, wzc, 0.005);
    this.solid(dep, 0.04, wl, wood, xc, 0.04, wzc, 0.005);
    this.solid(dep - 0.02, Hh - 0.1, 0.02, wood, xc, Hh / 2, -0.41, 0.003);
    for (const y of [0.52, 1.02, 1.52]) this.solid(dep - 0.03, 0.025, 1.0, wood, xc, y, (wz0 + -0.41) / 2, 0.004);
    // hanging rod with shirts
    const rod = this.m(new THREE.CylinderGeometry(0.012, 0.012, 1.0, 8), this.mats.metal, xc, 1.8, (-0.41 + wz1) / 2);
    rod.rotation.x = Math.PI / 2;
    for (let i = 0; i < 6; i++) {
      const sh = this.m(new THREE.PlaneGeometry(0.42, 0.7), new THREE.MeshStandardMaterial({ map: T.silhouetteTex('shirt', pick(['#2c3e50', '#7f8c8d', '#c0392b', '#ecf0f1', '#16a085']), ''), alphaTest: 0.5, side: THREE.DoubleSide }), xc, 1.42, -0.3 + i * 0.15);
      sh.rotation.y = Math.PI / 2 + rand(-0.15, 0.15);
    }
    // stack positions for folded clean clothes (left part shelves)
    for (const y of [0.535, 1.035, 1.535]) for (const z of [-1.2, -0.7]) this.wardrobe.stack.push(v3(xc - 0.03, y + 0.045, z));
    // doors
    const doorMat = this.mats.woodWhite;
    const mkDoor = (hingeZ: number, dir: 1 | -1) => {
      const pivot = new THREE.Group();
      pivot.position.set(x0 - 0.015, 0, hingeZ);
      this.group.add(pivot);
      const dw = wl / 2 - 0.005;
      const dp = this.pp('wardrobe_door', 0, 0, 0, 0, pivot);
      if (dp) {
        if (dir < 0) dp.scale.z = -1;
        dp.traverse((o) => (o.userData.wardrobe = true));
        this.interactMeshes.push(dp);
      } else {
        const door = this.rb(0.03, Hh - 0.08, dw, doorMat, 0, Hh / 2, dir * dw / 2, 0.008, pivot);
        this.rb(0.015, Hh - 0.4, dw - 0.16, doorMat, -0.018, 0, 0, 0.005, door);
        this.m(new THREE.CylinderGeometry(0.01, 0.01, 0.22, 8), this.mats.metal, -0.04, 0.05, dir * (dw / 2 - 0.08), door);
        door.userData.wardrobe = true;
        this.interactMeshes.push(door);
      }
      const body = this.physics.staticBox(x0 - 0.015, Hh / 2, hingeZ + (dir * dw) / 2, 0.015, Hh / 2, dw / 2);
      this.wardrobe.doors.push({ pivot, open: false, angle: 0, openAngle: dir === 1 ? -1.9 : 1.9, body, inWorld: true });
    };
    mkDoor(wz0, 1);
    mkDoor(wz1, -1);
    // boxes on top
    this.rb(0.5, 0.3, 0.5, pbr('cardboard', { tile: 0.6 }), xc, Hh + 0.15, -0.9, 0.01);
    this.rb(0.45, 0.2, 0.4, pbr('cardboard', { tile: 0.6, color: '#d8c6b0' }), xc, Hh + 0.1, 0.1, 0.01);
  }

  private buildTV() {
    // TV furniture at the foot of the bed, along the left wall
    const cx = -2.77, cz = 0.85, W = 1.9, D = 0.48, H = 0.52;
    const cabinet = this.pp('tv_cabinet', cx, 0, cz);
    if (cabinet) this.physics.staticBox(cx, H / 2, cz, W / 2, H / 2, D / 2);
    else {
      this.solid(W, H, D, this.mats.woodDark, cx, H / 2, cz, 0.015);
      const front = new THREE.MeshStandardMaterial({ color: '#2b2b2f', roughness: 0.4 });
      for (let i = 0; i < 3; i++) {
        this.rb(0.58, 0.38, 0.02, front, cx - 0.62 + i * 0.62, 0.27, cz + D / 2 + 0.005, 0.006);
        this.rb(0.12, 0.012, 0.02, this.mats.metal, cx - 0.62 + i * 0.62, 0.4, cz + D / 2 + 0.02, 0.004);
      }
    }
    // TV facing the bed (-Z)
    const tv = new THREE.Group();
    tv.position.set(cx, H, cz);
    tv.rotation.y = Math.PI;
    this.group.add(tv);
    const tvp = this.pp('tv', 0, 0, 0, 0, tv);
    if (!tvp) {
      this.rb(0.4, 0.02, 0.2, this.mats.black, 0, 0.01, 0, 0.005, tv);
      this.rb(0.06, 0.14, 0.04, this.mats.black, 0, 0.08, 0, 0.01, tv);
      this.rb(1.24, 0.73, 0.05, this.mats.black, 0, 0.52, 0, 0.012, tv);
    }
    const sc = T.screenTex('tv');
    this.screens.push(sc);
    const tvMat = new THREE.MeshStandardMaterial({ map: sc.tex, emissive: '#fff', emissiveMap: sc.tex, emissiveIntensity: 0.9 });
    this.m(new THREE.PlaneGeometry(1.18, 0.67), tvMat, 0, 0.52, tvp ? 0.0165 : 0.026, tv, false, false);
    this.physics.staticBox(cx, H + 0.52, cz, 0.62, 0.37, 0.03);
    // console
    this.rb(0.3, 0.06, 0.22, new THREE.MeshStandardMaterial({ color: '#a9abad', roughness: 0.5 }), cx + 0.7, H + 0.03, cz, 0.01);
    this.grime('TV stand', 'dust', W - 0.04, D - 0.04, 90, v3(cx, H + 0.002, cz), this.flat);
    const tvl = new THREE.PointLight(0x5aa0ff, 1.6, 2.5, 1.5);
    tvl.position.set(cx, H + 0.5, cz - 0.4);
    this.scene.add(tvl);
    this.addInteract('tv', [tv], v3(cx, 0.9, cz - 0.45), () => (this.lights.tv ? 'Turn off TV' : 'Turn on TV'), () => {
      this.lights.tv = !this.lights.tv;
      tvMat.emissiveIntensity = this.lights.tv ? 0.9 : 0;
      tvMat.color.set(this.lights.tv ? '#ffffff' : '#060608');
      tvl.intensity = this.lights.tv ? 1.6 : 0;
      return this.lights.tv;
    });
    // poster above the TV on the left wall
    const p = this.m(new THREE.PlaneGeometry(0.55, 0.77), new THREE.MeshStandardMaterial({ map: T.posterTex(1), roughness: 0.6 }), ROOM.minX + 0.005, 1.85, 1.55, this.group, false);
    p.rotation.y = Math.PI / 2;
  }

  private buildFrontWall(mirrorOn: number) {
    const z = ROOM.maxZ;
    // door
    const dx = -1.65;
    const doorMat = this.mats.doorWood;
    const doorProp = this.pp('front_door', dx, 0, z - 0.03);
    if (!doorProp) {
      this.rb(0.95, 2.1, 0.05, doorMat, dx, 1.05, z - 0.03, 0.01);
      for (const y of [0.55, 1.5]) this.rb(0.7, 0.7, 0.015, doorMat, dx, y, z - 0.06, 0.008);
      this.m(new THREE.BoxGeometry(1.1, 0.07, 0.07), this.mats.white, dx, 2.13, z - 0.03);
      this.m(new THREE.BoxGeometry(0.07, 2.15, 0.07), this.mats.white, dx - 0.52, 1.07, z - 0.03);
      this.m(new THREE.BoxGeometry(0.07, 2.15, 0.07), this.mats.white, dx + 0.52, 1.07, z - 0.03);
      this.m(new THREE.SphereGeometry(0.035, 16, 12), this.mats.metal, dx + 0.36, 1.0, z - 0.09);
    }
    const sign = this.m(new THREE.PlaneGeometry(0.4, 0.2), new THREE.MeshStandardMaterial({ map: T.labelTex('#fff', '#c0392b', 'KEEP OUT', 'BOSS FIGHT IN PROGRESS'), roughness: 0.6 }), dx, 1.55, z - 0.07, this.group, false);
    sign.rotation.y = Math.PI;
    this.hangDoor(doorProp, sign, dx, z - 0.03);
    // light switch next to the door
    const swg = new THREE.Group();
    swg.position.set(dx + 0.72, 1.15, z - 0.008);
    this.group.add(swg);
    this.rb(0.085, 0.085, 0.012, this.mats.white, 0, 0, 0, 0.006, swg);
    const rocker = this.rb(0.03, 0.045, 0.012, new THREE.MeshStandardMaterial({ color: '#f6f3ec', roughness: 0.4 }), 0, 0, -0.008, 0.004, swg);
    rocker.rotation.x = -0.18;
    this.addInteract('switch', [swg], v3(dx + 0.72, 1.15, z - 0.4), () => (this.lights.ceiling ? 'Turn off the ceiling light' : 'Turn on the ceiling light'), () => {
      this.setCeiling(!this.lights.ceiling);
      return this.lights.ceiling;
    });
    this.rocker = rocker;
    // shoe mat
    const mat = this.m(new THREE.PlaneGeometry(0.9, 0.5), new THREE.MeshStandardMaterial({ map: T.labelTex('#5a4632', '#d8c7a5', 'SHOES', 'go here (allegedly)', 256, 140), roughness: 1 }), dx, 0.008, 2.1, this.group, false, true);
    mat.rotation.x = -Math.PI / 2;
    mat.rotation.z = Math.PI;
    this.shoeSlots.push({ id: 'shoe0', accepts: 'shoe', pos: v3(dx - 0.18, 0.05, 2.1), rotY: 0, filled: false });
    this.shoeSlots.push({ id: 'shoe1', accepts: 'shoe', pos: v3(dx + 0.18, 0.05, 2.1), rotY: 0, filled: false });

    // mirror with drawers (dresser)
    const cx = 0.95, cz = 2.25, W = 2.2, D = 0.48, H = 0.85;
    if (this.pp('dresser', cx, 0, cz)) this.physics.staticBox(cx, H / 2, cz, W / 2, H / 2, D / 2);
    else {
      this.solid(W, H, D, this.mats.woodWhite, cx, H / 2, cz, 0.015);
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 2; c++) {
          this.rb(1.04, 0.24, 0.02, this.mats.woodWhite, cx - 0.54 + c * 1.08, 0.16 + r * 0.27, cz - D / 2 - 0.005, 0.006);
          this.rb(0.18, 0.015, 0.025, this.mats.metal, cx - 0.54 + c * 1.08, 0.2 + r * 0.27, cz - D / 2 - 0.02, 0.005);
        }
    }
    this.grime('Dresser', 'dust', W - 0.04, D - 0.04, 70, v3(cx, H + 0.002, cz), this.flat);
    // mirror frame + reflector
    if (!this.pp('mirror_frame', cx, 1.55, z - 0.035)) this.rb(1.1, 1.0, 0.04, new THREE.MeshStandardMaterial({ color: '#c9a45c', metalness: 0.7, roughness: 0.3 }), cx, 1.55, z - 0.025, 0.02);
    if (mirrorOn) {
      const mirror = new Reflector(new THREE.PlaneGeometry(1.0, 0.9), { textureWidth: mirrorOn, textureHeight: Math.round(mirrorOn * 0.9), color: 0xdfe3e6, multisample: 4 });
      mirror.position.set(cx, 1.55, z - 0.05);
      mirror.rotation.y = Math.PI;
      // one reflection every second frame is plenty (the extra passes of a frame reuse it)
      const draw = mirror.onBeforeRender;
      mirror.onBeforeRender = (...a: Parameters<typeof draw>) => {
        if (this.frameNo - this.mirrorAt < 2) return;
        this.mirrorAt = this.frameNo;
        draw.apply(mirror, a);
      };
      this.group.add(mirror);
      this.mirror = mirror;
    } else {
      const glass = this.m(new THREE.PlaneGeometry(1.0, 0.9), new THREE.MeshStandardMaterial({ color: '#cfd8e0', metalness: 1, roughness: 0.05 }), cx, 1.55, z - 0.05, this.group, false);
      glass.rotation.y = Math.PI;
    }
    // stove (tiled heating stove) in the front-right corner
    const sx = 3.35, sz = 2.12, sw = 0.78, sd = 0.74, sh = 2.15;
    const tileMat = pbr('tiles', { tile: 1.1, rough: 0.8 });
    this.solid(sw, sh, sd, tileMat, sx, sh / 2, sz, 0.02);
    this.rb(sw + 0.08, 0.1, sd + 0.08, this.mats.woodDark, sx, 0.05, sz, 0.02);
    this.rb(sw + 0.1, 0.12, sd + 0.1, this.mats.woodDark, sx, sh, sz, 0.02);
    const doorS = this.rb(0.03, 0.26, 0.3, new THREE.MeshStandardMaterial({ color: '#222', metalness: 0.8, roughness: 0.4 }), sx - sw / 2 - 0.01, 0.55, sz, 0.01);
    void doorS;
    // poster above stove side
    const p = this.m(new THREE.PlaneGeometry(0.5, 0.7), new THREE.MeshStandardMaterial({ map: T.posterTex(2), roughness: 0.6 }), -3.0, 1.6, z - 0.005, this.group, false);
    p.rotation.y = Math.PI;
    // clock above door
    const clk = this.m(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 32), new THREE.MeshStandardMaterial({ map: T.labelTex('#fff', '#222', '🕒', "it's cleaning o'clock", 256, 256), roughness: 0.5 }), dx, 2.45, z - 0.02, this.group, false);
    clk.rotation.x = Math.PI / 2;
    clk.rotation.y = Math.PI;
  }

  private buildContainers() {
    // trash bin (overflowing)
    const b = this.bin;
    const binMat = new THREE.MeshStandardMaterial({ color: '#7d8a96', metalness: 0.75, roughness: 0.35, side: THREE.DoubleSide });
    const bg = new THREE.Group();
    bg.position.copy(b.center);
    this.group.add(bg);
    if (!this.pp('trash_bin', 0, 0, 0, 0, bg)) {
      this.m(new THREE.CylinderGeometry(b.radius, b.radius * 0.85, b.top, 28, 1, true), binMat, 0, b.top / 2, 0, bg);
      this.m(new THREE.CylinderGeometry(b.radius * 0.85, b.radius * 0.85, 0.01, 28), binMat, 0, 0.005, 0, bg);
      this.m(new THREE.TorusGeometry(b.radius, 0.012, 8, 32), binMat, 0, b.top, 0, bg).rotation.x = Math.PI / 2;
    }
    const bag = new THREE.MeshStandardMaterial({ color: '#1d1d1f', roughness: 0.4 });
    const over = new THREE.Group();
    over.position.y = b.top;
    for (let i = 0; i < 7; i++) {
      const s = this.m(new THREE.IcosahedronGeometry(rand(0.05, 0.09), 1), pick([bag, new THREE.MeshStandardMaterial({ color: '#e8e2d0' }), new THREE.MeshStandardMaterial({ color: '#c0392b' })]), rand(-0.12, 0.12), rand(0.0, 0.1), rand(-0.12, 0.12), over);
      s.scale.y = 0.7;
    }
    const peel = this.m(new THREE.TorusGeometry(0.06, 0.02, 6, 12, Math.PI), new THREE.MeshStandardMaterial({ color: '#f4d03f' }), 0.08, 0.14, 0, over);
    peel.rotation.z = 0.7;
    bg.add(over);
    b.overflow = over;
    b.lid = bg;
    this.physics.hollowCylinder(b.center.x, b.center.z, b.radius, b.top, 12);
    const lbl = this.m(new THREE.PlaneGeometry(0.16, 0.08), new THREE.MeshStandardMaterial({ map: T.labelTex('#2e7d32', '#fff', 'TRASH', 'feed me'), roughness: 0.6 }), 0, 0.3, b.radius * 0.93 + 0.002, bg, false);
    void lbl;

    // laundry basket
    const k = this.basket;
    const kg = new THREE.Group();
    kg.position.copy(k.center);
    this.group.add(kg);
    const wick = new THREE.MeshStandardMaterial({ map: T.wickerTex(), roughness: 0.9, side: THREE.DoubleSide });
    if (this.pp('laundry_basket', 0, 0, 0, 0, kg)) {
      // inner liner so the woven slats read as a basket, not a cage
      this.m(new THREE.CylinderGeometry(k.radius * 0.95, k.radius * 0.84, k.top * 0.94, 28, 1, true), pbr('linen', { tile: 0.3, color: '#c9bda3', side: THREE.DoubleSide }), 0, k.top * 0.48, 0, kg);
    } else {
      this.m(new THREE.CylinderGeometry(k.radius, k.radius * 0.88, k.top, 24, 1, true), wick, 0, k.top / 2, 0, kg);
      this.m(new THREE.CylinderGeometry(k.radius * 0.88, k.radius * 0.88, 0.01, 24), wick, 0, 0.005, 0, kg);
      this.m(new THREE.TorusGeometry(k.radius, 0.018, 8, 32), new THREE.MeshStandardMaterial({ color: '#8a6535' }), 0, k.top, 0, kg).rotation.x = Math.PI / 2;
    }
    const pile = this.m(new THREE.SphereGeometry(k.radius * 0.85, 16, 10), pbr('melange', { tile: 0.3, color: '#6d7a88' }), 0, 0.05, 0, kg);
    pile.scale.set(1, 0.05, 1);
    k.pile = pile;
    k.body = this.physics.hollowCylinder(k.center.x, k.center.z, k.radius, k.top, 12);
    k.group = kg;
    this.addInteract('basket', [kg], k.center, () => 'Pick up <b>Laundry Basket</b>', () => false);
    const lbl2 = this.m(new THREE.PlaneGeometry(0.2, 0.09), new THREE.MeshStandardMaterial({ map: T.labelTex('#1565c0', '#fff', 'LAUNDRY', 'smelly stuff only'), roughness: 0.6 }), -k.radius * 0.95 - 0.003, 0.32, 0, kg, false);
    lbl2.rotation.y = -Math.PI / 2;
    // poster above laundry basket
    const p = this.m(new THREE.PlaneGeometry(0.5, 0.7), new THREE.MeshStandardMaterial({ map: T.labelTex('#111', '#7dff8a', 'LAUNDRY', '→ basket. not floor. BASKET.', 256, 360), roughness: 0.6 }), ROOM.maxX - 0.005, 1.6, 1.2, this.group, false);
    p.rotation.y = -Math.PI / 2;

    // cleaning bucket near the door corner
    const bucket = new THREE.Group();
    bucket.position.set(-3.22, 0, 2.24);
    this.group.add(bucket);
    const bm = new THREE.MeshStandardMaterial({ color: '#f1c40f', roughness: 0.4, side: THREE.DoubleSide });
    this.m(new THREE.CylinderGeometry(0.15, 0.12, 0.26, 20, 1, true), bm, 0, 0.13, 0, bucket);
    this.m(new THREE.CylinderGeometry(0.12, 0.12, 0.01, 20), bm, 0, 0.005, 0, bucket);
    this.m(new THREE.CylinderGeometry(0.135, 0.135, 0.005, 20), new THREE.MeshStandardMaterial({ color: '#6fb3d9', transparent: true, opacity: 0.8, roughness: 0.05 }), 0, 0.18, 0, bucket);
    const handle = this.m(new THREE.TorusGeometry(0.15, 0.006, 6, 20, Math.PI), this.mats.metal, 0, 0.26, 0, bucket);
    void handle;
    this.physics.hollowCylinder(-3.22, 2.24, 0.15, 0.26, 8);
    const sponge = this.m(new THREE.BoxGeometry(0.1, 0.04, 0.07), new THREE.MeshStandardMaterial({ color: '#f39c12', roughness: 1 }), -0.24, 0.02, -0.05, bucket);
    void sponge;
  }

  private buildDecor() {
    // poster on back wall right of the window
    const p = this.m(new THREE.PlaneGeometry(0.5, 0.7), new THREE.MeshStandardMaterial({ map: T.posterTex(1), roughness: 0.6 }), -1.35, 1.72, ROOM.minZ + 0.005, this.group, false);
    void p;
    // plant (dead) on dresser
    const pot = this.m(new THREE.CylinderGeometry(0.07, 0.05, 0.12, 16), new THREE.MeshStandardMaterial({ color: '#b5651d' }), 1.85, 0.91, 2.3);
    void pot;
    for (let i = 0; i < 5; i++) {
      const l = this.m(new THREE.ConeGeometry(0.012, 0.22, 5), new THREE.MeshStandardMaterial({ color: '#7a6a3a' }), 1.85 + rand(-0.03, 0.03), 1.06, 2.3 + rand(-0.03, 0.03));
      l.rotation.set(rand(-0.9, 0.9), 0, rand(-0.9, 0.9));
    }
    // perfume bottles
    for (let i = 0; i < 3; i++) this.m(new THREE.CylinderGeometry(0.025, 0.03, 0.12, 12), new THREE.MeshPhysicalMaterial({ color: pick(['#9b59b6', '#3498db', '#1abc9c']), transparent: true, opacity: 0.7, roughness: 0.05 }), 0.15 + i * 0.08, 0.91, 2.32);
    // photo frame on dresser
    const fr = this.rb(0.18, 0.22, 0.02, new THREE.MeshStandardMaterial({ color: '#222' }), 1.5, 0.96, 2.4, 0.005);
    fr.rotation.x = -0.2;
  }

  // ---------- runtime ----------
  toggleWardrobe() {
    const open = !this.wardrobe.doors[0].open;
    for (const d of this.wardrobe.doors) d.open = open;
    return open;
  }

  /**
   * Draw-call diet: loose pieces of the room that never move and share a material become one mesh.
   * Anything the room (or an interaction) keeps a reference to is left alone. Returns [before, after].
   */
  mergeStatics(): [number, number] {
    const keep = new Set<THREE.Object3D>();
    const scan = (v: unknown, depth: number) => {
      if (!v || typeof v !== 'object' || depth > 5) return;
      if ((v as THREE.Object3D).isObject3D) { keep.add(v as THREE.Object3D); return; }
      if ((v as THREE.Material).isMaterial || (v as THREE.Texture).isTexture || (v as THREE.BufferGeometry).isBufferGeometry || v instanceof CANNON.Body || ArrayBuffer.isView(v)) return;
      for (const x of Array.isArray(v) ? v : Object.values(v)) scan(x, depth + 1);
    };
    for (const [k, v] of Object.entries(this)) if (!['group', 'scene', 'physics', 'mats'].includes(k)) scan(v, 0);
    const sets = new Map<string, THREE.Mesh[]>();
    let before = 0;
    for (const o of this.group.children) {
      const m = o as THREE.Mesh, mat = m.material as THREE.Material;
      if (!m.isMesh) continue;
      before++;
      if (m.children.length || keep.has(m) || !m.visible || Array.isArray(m.material) || mat.transparent || (mat as THREE.ShaderMaterial).isShaderMaterial || m.renderOrder ||
        (m as unknown as THREE.InstancedMesh).isInstancedMesh || (m as unknown as THREE.SkinnedMesh).isSkinnedMesh || Object.keys(m.userData).length || Object.keys(m.geometry.morphAttributes).length || m.scale.x * m.scale.y * m.scale.z <= 0) continue;
      const key = [mat.uuid, m.castShadow, m.receiveShadow, Object.keys(m.geometry.attributes).sort().join()].join('|');
      sets.set(key, [...(sets.get(key) ?? []), m]);
    }
    let after = before;
    for (const l of sets.values()) {
      if (l.length < 2) continue;
      const geos = l.map((m) => { m.updateMatrix(); const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); return g.applyMatrix4(m.matrix); });
      const g = mergeGeometries(geos, false);
      if (!g) continue;
      const me = new THREE.Mesh(g, l[0].material);
      me.castShadow = l[0].castShadow; me.receiveShadow = l[0].receiveShadow;
      me.name = 'merged';
      this.group.add(me);
      for (const m of l) { this.group.remove(m); this.mergedParts.push([m, m.matrix.clone()]); }
      after -= l.length - 1;
    }
    return [before, after];
  }

  update(dt: number, time: number, info: string) {
    this.debris.update(dt);
    const party = this.lights.rgbParty;
    const hue = (time * (party ? 0.08 : 0.01)) % 1;
    this.rgbMats.forEach((m, i) => {
      const c = party ? new THREE.Color().setHSL((hue + i * 0.13) % 1, 1, 0.5) : new THREE.Color().setHSL(0.5 + Math.sin(time * 0.4 + i) * 0.03, 0.55, 0.42);
      m.color.copy(c);
      m.emissive.copy(c);
    });
    for (const f of this.fans) f.rotation.x += dt * (party ? 14 : 5);
    // curtains slide along the rod; closed curtains dim the sunlight
    let shade = 0;
    for (const s of this.curtainSets) {
      s.t = clamp(s.t + (s.closedNow ? dt : -dt) * 1.6, 0, 1);
      const e = s.t * s.t * (3 - 2 * s.t);
      s.objs.forEach((o, i) => {
        const sgn = i === 0 ? -1 : 1;
        o.position.x = lerp(s.open[i], s.closed[i], e);
        const sx = lerp(1, (s.w / 2 + 0.08) / 0.55, e);
        o.scale.x = sgn > 0 ? -sx : sx;
      });
      shade += e / this.curtainSets.length;
    }
    if (this.sun) this.sun.intensity = this.sunBase * (1 - 0.8 * shade) * (1 - 0.45 * this.morning);
    for (const l of this.skyLights) l.intensity = 3.2 * (1 - 0.85 * shade) * (1 - 0.35 * this.morning);
    for (const d of this.wardrobe.doors) {
      const target = d.open ? d.openAngle : 0;
      d.angle += (target - d.angle) * (1 - Math.exp(-6 * dt));
      d.pivot.rotation.y = d.angle;
      const shouldCollide = Math.abs(d.angle) < 0.05 && !d.open;
      if (shouldCollide && !d.inWorld) { this.physics.world.addBody(d.body); d.inWorld = true; }
      if (!shouldCollide && d.inWorld) { this.physics.world.removeBody(d.body); d.inWorld = false; }
    }
    for (const w of this.bed.wrinkles) {
      w.marker.visible = !w.done && this.guidance;
      const s = 1 + Math.sin(time * 4) * 0.12;
      w.marker.scale.setScalar(s);
      (w.marker.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(time * 4) * 0.3;
    }
    this.screenTimer -= dt;
    if (this.screenTimer <= 0) {
      this.screenTimer = 0.15;
      for (const s of this.screens) s.draw(time, info);
    }
    // dust motes drift
    const pos = this.dustMotes.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) + Math.sin(time * 0.5 + i) * 0.0008 + 0.0004;
      if (y > 2.6) y = 0.2;
      pos.setY(i, y);
      pos.setX(i, pos.getX(i) + Math.cos(time * 0.3 + i * 1.7) * 0.0006);
    }
    pos.needsUpdate = true;
    const basket = this.basket;
    if (basket.pile) {
      const target = clamp(0.05 + basket.count * 0.09, 0.05, 1.0);
      basket.pile.scale.y = lerp(basket.pile.scale.y, target, 1 - Math.exp(-5 * dt));
      basket.pile.position.y = basket.pile.scale.y * 0.22;
    }
  }

  get bounds() {
    return ROOM;
  }
}
