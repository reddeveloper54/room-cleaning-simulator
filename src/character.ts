import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { getBuffer } from './net';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { FaceRig } from './face';
import { Physics, GROUP } from './physics';
import { clamp, damp, lerp, rand, smooth } from './util';
import type { GripProfile, HandGrip } from './grips';

/**
 * The player 2.0 — the Blender/MPFB character (public/models/player.glb).
 *
 * Animation stack, evaluated every frame:
 *  1. base layer: locomotion blend (idle/walk/run/crouch/turn/jump/fall), phase-synced to speed
 *  2. full-body overrides (pickup, land, celebrations, make bed, get up) cross-faded over the base
 *  3. upper-body layer (carry, vacuum, spray, wipe, throw, door) — separate arm & spine weights
 *  4. procedural: head look, two-bone arm IK to grip sockets, forearm twist, finger grip curls
 *  5. face: morph-target expressions, blinking and talking
 */

export type Celebration = 'flex' | 'cheer' | 'dab' | 'spin';
export interface AnimInput {
  speed: number;
  sprint: boolean;
  grounded: boolean;
  vy: number;
  crouch: boolean;
  holding: 'none' | 'item' | 'spray' | 'duster' | 'vacuum';
  using: boolean;
  scrubbing: boolean;
  charge: number; // 0..1 throw charge
  throwT: number; // >0 right after a throw
  pickupT: number;
  celebrate: Celebration | null;
  celebrateT: number;
  pitch: number;
  /** camera look direction (world) */
  aim?: THREE.Vector3;
  fp?: boolean;
  scrubBed?: boolean;
  door?: number;
}

type Side = 'r' | 'l';
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
const ARM_BONES = new Set<string>();
const SPINE_BONES = new Set(['spine_02', 'spine_03', 'neck_01', 'head']);
for (const s of ['l', 'r']) {
  for (const b of ['clavicle', 'upperarm', 'lowerarm', 'hand']) ARM_BONES.add(`${b}_${s}`);
  for (const f of FINGERS) for (let i = 1; i <= 3; i++) ARM_BONES.add(`${f}_0${i}_${s}`);
}
const BASE_CLIPS = ['idle', 'walk', 'run', 'crouch_idle', 'crouch_walk', 'jump', 'fall', 'land', 'turn_l', 'turn_r', 'pickup', 'make_bed', 'cheer', 'dance', 'flex', 'dab', 'slip', 'get_up', 'sleep', 'wake', 'sit_confused', 'bed_edge', 'bed_stand', 'look_mess'];
const UPPER_CLIPS = ['carry_small', 'carry_large', 'vacuum', 'wipe', 'spray', 'throw', 'open_door', 'facepalm'];
// metres travelled per animation cycle (stride) at 1x speed
const STRIDE = { walk: 1.6, run: 2.55, crouch: 0.95 };

interface FingerBone {
  flat: THREE.Quaternion;
  bone: THREE.Bone;
  open: THREE.Quaternion;
  fist: THREE.Quaternion;
  fi: number;
}
interface Arm {
  side: Side;
  clav: THREE.Bone;
  upper: THREE.Bone;
  lower: THREE.Bone;
  hand: THREE.Bone;
  Cinv: THREE.Quaternion; // inverse of palm basis relative to the hand bone (world rotation frame)
  palmOff: THREE.Vector3; // palm centre offset from the wrist in hand-rotation frame
  pole: THREE.Vector3; // elbow hint in character space
  bindHand: THREE.Quaternion;
  fingers: FingerBone[];
  ikW: number;
  ikTarget: number;
  lastPos: THREE.Vector3;
  lastQ: THREE.Quaternion;
  gripW: number;
  curl: number[];
}
interface Hold {
  mesh: THREE.Object3D;
  prof: GripProfile;
  t: number;
  dur: number;
  reachT: number;
  fromP: THREE.Vector3;
  fromQ: THREE.Quaternion;
  low: boolean;
  node: THREE.Object3D | null;
}
interface FullPlay {
  name: string;
  t: number;
  speed: number;
  loop: boolean;
  w: number;
  target: number;
  keep: boolean; // continuous (state driven) — stays until released
  cine?: boolean; // owned by a cutscene
  end?: number;
}

type RagName = 'hips' | 'spine' | 'head' | 'uArmL' | 'lArmL' | 'uArmR' | 'lArmR' | 'uLegL' | 'lLegL' | 'uLegR' | 'lLegR';
interface RagSeg {
  name: RagName;
  bone: THREE.Bone;
  body: CANNON.Body;
  rel: THREE.Matrix4; // body -> bone
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();

function worldPos(o: THREE.Object3D, out = new THREE.Vector3()) {
  return out.setFromMatrixPosition(o.matrixWorld);
}
function worldQuat(o: THREE.Object3D, out = new THREE.Quaternion()) {
  o.matrixWorld.decompose(_v3, out, _v2);
  return out;
}
/** rotate a bone (in world space) so that direction `from` maps to `to` */
function aimBone(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
  if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
  const r = _q1.setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
  const wq = worldQuat(bone, new THREE.Quaternion());
  const pq = worldQuat(bone.parent!, new THREE.Quaternion());
  wq.premultiply(r);
  bone.quaternion.copy(pq.invert().multiply(wq));
  bone.updateMatrixWorld(true);
}
function setWorldQuat(bone: THREE.Object3D, q: THREE.Quaternion) {
  const pq = worldQuat(bone.parent!, new THREE.Quaternion());
  bone.quaternion.copy(pq.invert().multiply(q));
  bone.updateMatrixWorld(true);
}
function rotateWorld(bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  if (Math.abs(angle) < 1e-5) return;
  const wq = worldQuat(bone, new THREE.Quaternion());
  wq.premultiply(_q2.setFromAxisAngle(axis, angle));
  setWorldQuat(bone, wq);
}
/** orthonormal basis quaternion with columns x, y, z */
function basisQuat(x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3) {
  return new THREE.Quaternion().setFromRotationMatrix(_m1.makeBasis(x, y, z));
}

export class Character {
  static gltf: GLTF | null = null;
  static async preload(url: string) {
    Character.gltf = await new GLTFLoader().parseAsync(await getBuffer(url), '');
  }

  root = new THREE.Group();
  model: THREE.Object3D;
  bones: Record<string, THREE.Bone> = {};
  j: Record<'head' | 'hips' | 'spine', THREE.Object3D>;
  /** kept for compatibility: right/left palm sockets, updated every frame */
  handR = new THREE.Object3D();
  handL = new THREE.Object3D();
  holdPoint = new THREE.Object3D();
  face = new FaceRig();
  squash = 1;
  stars: THREE.Group;
  ragdoll = false;
  ragSegs: RagSeg[] = [];
  getUpTime = 1.15;

  private meshes: THREE.SkinnedMesh[] = [];
  private mixer: THREE.AnimationMixer;
  private base: Record<string, THREE.AnimationAction> = {};
  private upperA: Record<string, THREE.AnimationAction> = {};
  private upperS: Record<string, THREE.AnimationAction> = {};
  private upW: Record<string, number> = {};
  private upSW: Record<string, number> = {};
  private upT: Record<string, number> = {};
  private dur: Record<string, number> = {};
  private arms: Record<Side, Arm>;
  private time = 0;
  private phase = 0;
  private crouchAmt = 0;
  private airAmt = 0;
  private jumpK = 0;
  private jumpT = 0;
  private turnRate = 0;
  private turnPhase = 0;
  private prevYaw = 0;
  private wasGrounded = true;
  private lastVy = 0;
  private full: FullPlay | null = null;
  private hold: Hold | null = null;
  private throwPlay = -1;
  private fp = false;
  private chestBind = new THREE.Vector3();
  private snap: { q: Map<THREE.Bone, THREE.Quaternion>; p: THREE.Vector3; t: number; d?: number } | null = null;
  private constraints: CANNON.Constraint[] = [];
  private lookPitch = 0;

  constructor(private physics: Physics) {
    const g = Character.gltf;
    if (!g) throw new Error('Character.preload() must run first');
    this.model = g.scene;
    this.root.add(this.model);
    const morphMeshes: THREE.Mesh[] = [];
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone;
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        if (m.isSkinnedMesh) this.meshes.push(m);
        if (m.morphTargetDictionary) morphMeshes.push(m);
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats as THREE.MeshStandardMaterial[]) this.fixMaterial(mat, m);
      }
    });
    this.face.bind(morphMeshes);
    this.j = { head: this.bones.head, hips: this.bones.pelvis, spine: this.bones.spine_02 };

    // ---- animation setup
    this.mixer = new THREE.AnimationMixer(this.model);
    const clips: Record<string, THREE.AnimationClip> = {};
    for (const c of g.animations) {
      clips[c.name] = c;
      this.dur[c.name] = c.duration;
    }
    for (const n of BASE_CLIPS) {
      if (!clips[n]) continue;
      const a = this.mixer.clipAction(clips[n]);
      a.play();
      a.timeScale = 0;
      a.setEffectiveWeight(0);
      this.base[n] = a;
    }
    const filtered = (c: THREE.AnimationClip, set: Set<string>, tag: string) =>
      new THREE.AnimationClip(`${c.name}_${tag}`, c.duration, c.tracks.filter((t) => set.has(t.name.split('.')[0]) && !t.name.endsWith('.scale')));
    for (const n of UPPER_CLIPS) {
      if (!clips[n]) continue;
      const a = this.mixer.clipAction(filtered(clips[n], ARM_BONES, 'arms'));
      const s = this.mixer.clipAction(filtered(clips[n], SPINE_BONES, 'spine'));
      for (const x of [a, s]) {
        x.play();
        x.timeScale = 0;
        x.setEffectiveWeight(0);
      }
      this.upperA[n] = a;
      this.upperS[n] = s;
      this.upW[n] = 0;
      this.upSW[n] = 0;
      this.upT[n] = 0;
    }

    // ---- bind-pose measurements (model at origin, identity)
    this.root.updateMatrixWorld(true);
    worldPos(this.bones.spine_03, this.chestBind);
    const fistClip = clips.fist;
    const fistQ = (name: string) => {
      const tr = fistClip?.tracks.find((t) => t.name === `${name}.quaternion`);
      return tr ? new THREE.Quaternion().fromArray(tr.values as unknown as number[], 0) : this.bones[name].quaternion.clone();
    };
    const mkArm = (side: Side): Arm => {
      const B = (n: string) => this.bones[`${n}_${side}`];
      const hand = B('hand');
      const wrist = worldPos(hand);
      const mid = worldPos(B('middle_01'));
      const idx = worldPos(B('index_01'));
      const pk = worldPos(B('pinky_01'));
      const y = mid.clone().sub(wrist).normalize();
      const across = idx.clone().sub(pk);
      let z = new THREE.Vector3().crossVectors(across, y).normalize();
      const fingers: FingerBone[] = [];
      FINGERS.forEach((f, fi) => {
        for (let i = 1; i <= 3; i++) {
          const bone = B(`${f}_0${i}`);
          const open = bone.quaternion.clone(), fist = fistQ(bone.name);
          // the relaxed pose is already ~22% curled: extrapolate the same hinge backwards for a truly flat hand
          const rel = open.clone().invert().multiply(fist);
          if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
          const ang = 2 * Math.acos(Math.min(1, rel.w)), sn = Math.sqrt(Math.max(1e-9, 1 - rel.w * rel.w));
          const flat = open.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(rel.x / sn, rel.y / sn, rel.z / sn), -ang * 0.28));
          fingers.push({ bone, open, fist, flat, fi });
        }
      });
      // the thumb always sits on the palm side (fingertips of a full fist fold past the palm plane, so they can't tell)
      if (worldPos(B('thumb_03')).sub(wrist).dot(z) < 0) z.negate();
      z = z.sub(y.clone().multiplyScalar(z.dot(y))).normalize();
      const x = new THREE.Vector3().crossVectors(y, z).normalize();
      const Mp = basisQuat(x, y, z);
      const Qh = worldQuat(hand);
      const palm = wrist.clone().addScaledVector(mid.clone().sub(wrist), 0.55).addScaledVector(z, 0.016);
      const C = Qh.clone().invert().multiply(Mp);
      const sx = side === 'r' ? -1 : 1;
      return {
        side,
        clav: B('clavicle'),
        upper: B('upperarm'),
        lower: B('lowerarm'),
        hand,
        Cinv: C.invert(),
        palmOff: palm.sub(wrist).applyQuaternion(Qh.clone().invert()),
        pole: new THREE.Vector3(sx * 0.5, -0.55, -0.65).normalize(),
        bindHand: hand.quaternion.clone(),
        fingers,
        ikW: 0,
        ikTarget: 0,
        lastPos: new THREE.Vector3(),
        lastQ: new THREE.Quaternion(),
        gripW: 0,
        curl: [0.3, 0.3, 0.3, 0.3, 0.3],
      };
    };
    this.arms = { r: mkArm('r'), l: mkArm('l') };

    // dizzy stars
    this.stars = new THREE.Group();
    const starMat = new THREE.MeshBasicMaterial({ color: '#ffe066' });
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.035), starMat);
      const a = (i / 5) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2);
      this.stars.add(s);
    }
    this.stars.visible = false;
    this.root.add(this.holdPoint);
  }

  private fixMaterial(mat: THREE.MeshStandardMaterial, mesh: THREE.Mesh) {
    const n = (mat.name || mesh.name).toLowerCase();
    mat.transparent = false;
    mat.depthWrite = true;
    mat.alphaTest = 0;
    if (n.includes('eyebrow') || n.includes('eyelash')) {
      mat.transparent = true;
      mat.depthWrite = false;
      mat.alphaTest = 0.04;
      mesh.renderOrder = 2;
      mesh.castShadow = false;
    } else if (n.includes('short01') || n.includes('hair')) {
      mat.alphaTest = 0.25;
      mat.alphaToCoverage = true; // soft hairline with MSAA
      mat.side = THREE.DoubleSide;
      mat.roughness = 0.62;
      mesh.renderOrder = 1;
    } else if (n.includes('high-poly') || n.includes('eye')) {
      mat.alphaTest = 0.5;
      mat.roughness = 0.12;
      mesh.castShadow = false;
    } else if (n.includes('teeth') || n.includes('tongue')) {
      mesh.castShadow = false;
    } else if (n.includes('shirt') || n.includes('casualsuit')) {
      mat.roughness = Math.max(0.88, mat.roughness);
      mat.metalness = 0;
      mat.normalScale.set(0.6, 0.6);
    } else if (n.includes('body')) {
      mat.roughness = 0.58;
    }
    mat.needsUpdate = true;
  }

  setFirstPerson(fp: boolean) {
    this.fp = fp;
  }

  get headWorld() {
    return worldPos(this.bones.head).add(new THREE.Vector3(0, 0.1, 0));
  }

  // ------------------------------------------------------------------ public actions
  playFull(name: string, o: { speed?: number; from?: number; loop?: boolean; keep?: boolean; end?: number } = {}) {
    if (!this.base[name]) return;
    const w = this.full ? this.full.w : 0;
    this.full = { name, t: o.from ?? 0, speed: o.speed ?? 1, loop: !!o.loop, w, target: 1, keep: !!o.keep, end: o.end };
  }

  /** Cutscene clip: owns the whole body until stopCine(); starts from whatever pose he is in. */
  playCine(name: string, o: { loop?: boolean; speed?: number; blend?: number } = {}) {
    if (!this.base[name]) return;
    const d = o.blend ?? 0.3;
    if (d > 0) {
      const q = new Map<THREE.Bone, THREE.Quaternion>();
      for (const n in this.bones) q.set(this.bones[n], this.bones[n].quaternion.clone());
      this.snap = { q, p: this.bones.pelvis.position.clone(), t: d, d };
    }
    this.full = { name, t: 0, speed: o.speed ?? 1, loop: !!o.loop, w: 1, target: 1, keep: true, cine: true };
  }
  stopCine() {
    if (this.full?.cine) { this.full.cine = false; this.full.target = 0; }
  }

  /** Start holding an item (mesh must be in world space, e.g. a direct child of the scene). */
  grab(mesh: THREE.Object3D, prof: GripProfile) {
    mesh.updateMatrixWorld(true);
    const fromP = mesh.position.clone();
    const fromQ = mesh.quaternion.clone();
    const g = prof.right ?? prof.left!;
    const gp = fromQ.clone();
    const gw = g.pos.clone().applyQuaternion(gp).add(fromP);
    const low = gw.y < this.root.position.y + 0.72 && prof.mode !== 'vacuum';
    this.hold = {
      mesh,
      prof,
      t: 0,
      dur: low ? 0.62 : 0.42,
      reachT: low ? 0.26 : 0.12,
      fromP,
      fromQ,
      low,
      node: prof.mode === 'vacuum' ? (mesh.userData.upright as THREE.Object3D) : null,
    };
    if (low) this.playFull('pickup', { from: 0.12, speed: 0.88 / 0.62 });
    this.face.extra = { 'mouth-compression': 0.3 };
    setTimeout(() => (this.face.extra = {}), 500);
  }

  /** Stop holding — the hands relax back into the animation. */
  letGo() {
    this.hold = null;
  }

  get holding() {
    return this.hold?.mesh ?? null;
  }

  // ------------------------------------------------------------------ update
  update(dt: number, a: AnimInput) {
    this.time += dt;
    this.face.update(dt);
    if (this.ragdoll) {
      this.updateRagdoll();
      return;
    }
    this.root.scale.set(1, 1, 1);
    let dy = this.root.rotation.y - this.prevYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.prevYaw = this.root.rotation.y;
    this.turnRate = damp(this.turnRate, dt > 0 ? dy / dt : 0, 8, dt);

    const fw = this.updateBase(dt, a);
    this.updateUpper(dt, a, fw);
    this.mixer.update(0);
    // blend out of the ragdoll pose when getting up
    if (this.snap) {
      this.snap.t -= dt;
      const k = smooth(clamp(1 - this.snap.t / (this.snap.d ?? 0.45), 0, 1));
      for (const [b, q] of this.snap.q) b.quaternion.copy(q.clone().slerp(b.quaternion, k));
      this.bones.pelvis.position.lerpVectors(this.snap.p, this.bones.pelvis.position, k);
      if (this.snap.t <= 0) this.snap = null;
    }
    this.bones.head.scale.setScalar(this.fp ? 0.001 : 1);
    this.root.updateMatrixWorld(true);
    this.updateLook(dt, a, fw);
    this.updateHold(dt, a);
    this.updateHands(dt);
    // squash & stretch (only when the hands are free, so held items never detach)
    this.squash = damp(this.squash, 1, 8, dt);
    const sq = this.hold ? 1 : 1 + (this.squash - 1) * 0.6;
    this.model.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
    this.root.updateMatrixWorld(true);
    worldPos(this.arms.r.hand, this.handR.position);
    worldPos(this.arms.l.hand, this.handL.position);
  }

  private setW(name: string, w: number, t: number) {
    const a = this.base[name];
    if (!a) return;
    a.setEffectiveWeight(w);
    const d = this.dur[name];
    a.time = clamp(t, 0, d - 1e-4);
  }

  private updateBase(dt: number, a: AnimInput) {
    const s = a.speed;
    this.crouchAmt = damp(this.crouchAmt, a.crouch ? 1 : 0, 9, dt);
    this.airAmt = damp(this.airAmt, a.grounded ? 0 : 1, a.grounded ? 16 : 7, dt);
    if (!a.grounded) {
      this.jumpT += dt;
      this.jumpK = damp(this.jumpK, a.vy > 0.8 ? 1 : 0, 6, dt);
    } else {
      this.jumpT = 0;
      this.jumpK = 1;
    }
    if (a.grounded && !this.wasGrounded && this.lastVy < -3.2 && !this.full) this.playFull('land', { speed: 1.1 });
    this.wasGrounded = a.grounded;
    this.lastVy = a.vy;

    const m = clamp(s / 0.9, 0, 1);
    const r = clamp((s - 2.9) / 1.6, 0, 1);
    const c = this.crouchAmt;
    const stride = lerp(lerp(STRIDE.walk, STRIDE.run, r), STRIDE.crouch, c);
    this.phase = (this.phase + (dt * Math.max(s, 0.4 * m)) / stride) % 1;
    const tr = clamp((Math.abs(this.turnRate) - 1.0) / 2.0, 0, 1) * (1 - m) * (1 - c);
    this.turnPhase = (this.turnPhase + dt * clamp(Math.abs(this.turnRate) / 3, 0.7, 1.6)) % this.dur.turn_l;

    const ground = 1 - this.airAmt;
    const W: Record<string, number> = {
      idle: (1 - m) * (1 - c) * (1 - tr) * ground,
      walk: m * (1 - r) * (1 - c) * ground,
      run: m * r * (1 - c) * ground,
      crouch_idle: (1 - m) * c * ground,
      crouch_walk: m * c * ground,
      turn_l: this.turnRate > 0 ? (1 - m) * (1 - c) * tr * ground : 0,
      turn_r: this.turnRate <= 0 ? (1 - m) * (1 - c) * tr * ground : 0,
      jump: this.airAmt * this.jumpK,
      fall: this.airAmt * (1 - this.jumpK),
    };

    // state-driven full-body clips
    const cel = a.celebrate ? ({ flex: 'flex', cheer: 'cheer', dab: 'dab', spin: 'dance' } as const)[a.celebrate] : null;
    const want = cel ?? (a.scrubBed ? 'make_bed' : null);
    if (want) {
      if (!this.full || this.full.name !== want) this.playFull(want, { loop: want !== 'dab', keep: true });
      this.full!.target = 1;
    } else if (this.full?.keep && !this.full.cine) this.full.target = 0;

    let fw = 0;
    if (this.full) {
      const f = this.full;
      const d = this.dur[f.name];
      f.t += dt * f.speed;
      if (f.loop) f.t %= d;
      else if (f.t >= (f.end ?? d)) {
        f.t = Math.min(f.t, d - 1e-4);
        if (!f.keep) f.target = 0;
      }
      f.w = damp(f.w, f.target, f.target > 0 ? 14 : 7, dt);
      fw = f.w;
      if (f.target === 0 && f.w < 0.02) this.full = null;
    }
    const times: Record<string, number> = {
      idle: this.time % this.dur.idle,
      walk: this.phase * this.dur.walk,
      run: this.phase * this.dur.run,
      crouch_idle: this.time % this.dur.crouch_idle,
      crouch_walk: this.phase * this.dur.crouch_walk,
      turn_l: this.turnPhase,
      turn_r: this.turnPhase,
      jump: 0.2 + this.jumpT * 1.2,
      fall: this.time % this.dur.fall,
    };
    let sum = 0;
    for (const k in W) sum += W[k];
    for (const n of BASE_CLIPS) {
      let w = (W[n] ?? 0) / Math.max(1e-4, sum) * (1 - fw);
      let t = times[n] ?? 0;
      if (this.full && this.full.name === n) {
        w += fw;
        t = this.full.t;
      }
      this.setW(n, w, t);
    }
    return fw;
  }

  private updateUpper(dt: number, a: AnimInput, fw: number) {
    const prof = this.hold?.prof;
    let want: string | null = null;
    let ka = 0.9;
    let ks = 0.3;
    if (a.throwT > 0 || this.throwPlay >= 0) {
      if (this.throwPlay < 0) this.throwPlay = 0.38;
      this.throwPlay += dt;
      want = 'throw';
      ks = 0.85;
      if (this.throwPlay >= this.dur.throw - 0.02) this.throwPlay = -1;
      this.upT.throw = Math.max(0, this.throwPlay);
    } else if (a.charge > 0) {
      want = 'throw';
      ks = 0.8;
      this.upT.throw = 0.06 + a.charge * 0.24;
    } else if (a.holding === 'vacuum') {
      want = 'vacuum';
      ks = 0.75;
      if (a.using) this.upT.vacuum = (this.upT.vacuum + dt * 1.2) % this.dur.vacuum;
    } else if (a.holding === 'spray' && a.using) {
      want = 'spray';
      ks = 0.6;
      this.upT.spray = (this.upT.spray + dt) % this.dur.spray;
    } else if (a.holding === 'duster' && a.using) {
      want = 'wipe';
      ks = 0.6;
      this.upT.wipe = (this.upT.wipe + dt * 1.6) % this.dur.wipe;
    } else if (prof) {
      want = prof.anim;
      ks = prof.mode === 'two' ? 0.35 + prof.heavy : 0.15;
      // one-handed: the right arm is IK-driven, so let the free arm keep its walk swing
      if (prof.mode === 'one') ka = 0.2;
      this.upT[want] = (this.upT[want] + dt) % this.dur[want];
    } else if (a.scrubbing && !a.scrubBed) {
      want = 'wipe';
      ks = 0.65;
      this.upT.wipe = (this.upT.wipe + dt * 1.4) % this.dur.wipe;
    } else if ((a.door ?? 0) > 0) {
      want = 'open_door';
      this.upT.open_door = clamp(this.dur.open_door * (1 - (a.door ?? 0)), 0, this.dur.open_door - 1e-3);
    }
    const sup = 1 - fw * (this.hold ? 0.2 : 0.95);
    let sa = 0;
    let ss = 0;
    for (const n of UPPER_CLIPS) {
      if (!this.upperA[n]) continue;
      this.upW[n] = damp(this.upW[n], n === want ? ka * sup : 0, 10, dt);
      this.upSW[n] = damp(this.upSW[n], n === want ? ks * sup : 0, 8, dt);
      sa += this.upW[n];
      ss += this.upSW[n];
    }
    const na = Math.min(0.97, sa);
    const ns = Math.min(0.97, ss);
    for (const n of UPPER_CLIPS) {
      const A = this.upperA[n];
      if (!A) continue;
      const fa = sa > 0 ? (this.upW[n] / sa) * na : 0;
      const fs = ss > 0 ? (this.upSW[n] / ss) * ns : 0;
      A.setEffectiveWeight(fa / (1 - na));
      this.upperS[n].setEffectiveWeight(fs / (1 - ns));
      const t = clamp(this.upT[n], 0, this.dur[n] - 1e-4);
      A.time = t;
      this.upperS[n].time = t;
    }
  }

  private updateLook(dt: number, a: AnimInput, fw: number) {
    // head follows the camera pitch a little (not during big full-body moves)
    const target = this.fp ? 0 : clamp(a.pitch * 0.45, -0.35, 0.5) * (1 - fw);
    this.lookPitch = damp(this.lookPitch, target, 8, dt);
    const left = _v1.set(1, 0, 0).applyQuaternion(this.root.quaternion);
    rotateWorld(this.bones.neck_01, left, this.lookPitch * 0.4);
    rotateWorld(this.bones.head, left, this.lookPitch * 0.6);
  }

  // ------------------------------------------------------------------ holding
  private chestOffset() {
    const now = worldPos(this.bones.spine_03, new THREE.Vector3());
    const bind = this.chestBind.clone().applyQuaternion(this.root.quaternion).add(this.root.position);
    return now.sub(bind).multiplyScalar(0.85);
  }

  private gripFrame(g: HandGrip, itemP: THREE.Vector3, itemQ: THREE.Quaternion, node: THREE.Object3D | null) {
    let P: THREE.Vector3;
    let Qn: THREE.Quaternion;
    if (node) {
      node.updateMatrixWorld(true);
      P = g.pos.clone().applyMatrix4(node.matrixWorld);
      Qn = worldQuat(node, new THREE.Quaternion());
    } else {
      P = g.pos.clone().applyQuaternion(itemQ).add(itemP);
      Qn = itemQ;
    }
    const z = g.n.clone().normalize();
    const y = g.f.clone().sub(z.clone().multiplyScalar(g.f.dot(z))).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const Q = Qn.clone().multiply(basisQuat(x, y, z));
    return { P, Q };
  }

  /** palm frame (world) of an arm after IK — used to place one-handed items exactly in the hand */
  private palmFrame(arm: Arm) {
    const Qh = worldQuat(arm.hand, new THREE.Quaternion());
    const P = worldPos(arm.hand, new THREE.Vector3()).add(arm.palmOff.clone().applyQuaternion(Qh));
    const Q = Qh.multiply(arm.Cinv.clone().invert());
    return { P, Q };
  }

  private updateHold(dt: number, a: AnimInput) {
    const h = this.hold;
    for (const s of ['r', 'l'] as Side[]) this.arms[s].ikTarget = 0;
    if (!h) {
      for (const s of ['r', 'l'] as Side[]) this.solveArm(this.arms[s], null, null, dt);
      return;
    }
    h.t += dt;
    const prof = h.prof;
    const reach = smooth(clamp(h.t / Math.max(0.08, h.reachT * 0.8), 0, 1));
    const lift = smooth(clamp((h.t - h.reachT) / (h.dur - h.reachT), 0, 1));
    const rq = this.root.quaternion;
    const rp = this.root.position;
    const chest = this.chestOffset();
    const aim = a.aim?.clone().normalize() ?? new THREE.Vector3(0, 0, 1).applyQuaternion(rq);
    const toWorld = (v: THREE.Vector3) => v.clone().applyQuaternion(rq).add(rp).add(chest);

    if (prof.mode === 'two') {
      let hold = prof.hold.clone();
      if (a.fp) hold.add(new THREE.Vector3(0, 0.22, 0.1));
      if (a.charge > 0) hold.lerp(new THREE.Vector3(0, 1.74, 0.08), smooth(a.charge));
      let P = toWorld(hold);
      const Q = rq.clone().multiply(prof.rot);
      if (a.charge > 0) Q.multiply(_q1.setFromAxisAngle(_v1.set(1, 0, 0), -0.5 * a.charge));
      // keep both palms within reach of the shoulders
      for (let it = 0; it < 3; it++) {
        let worst = 0;
        const fix = new THREE.Vector3();
        for (const s of ['r', 'l'] as Side[]) {
          const g = prof[s === 'r' ? 'right' : 'left'];
          if (!g) continue;
          const fr = this.gripFrame(g, P, Q, null);
          const sh = worldPos(this.arms[s].upper, new THREE.Vector3());
          const d = fr.P.distanceTo(sh);
          const ex = d - 0.56;
          if (ex > worst) {
            worst = ex;
            fix.copy(sh).sub(fr.P).normalize().multiplyScalar(ex);
          }
        }
        if (worst <= 0) break;
        P = P.add(fix);
      }
      const ip = h.fromP.clone().lerp(P, lift);
      const iq = h.fromQ.clone().slerp(Q, lift);
      h.mesh.position.copy(ip);
      h.mesh.quaternion.copy(iq);
      h.mesh.updateMatrixWorld(true);
      for (const s of ['r', 'l'] as Side[]) {
        const g = prof[s === 'r' ? 'right' : 'left'];
        if (!g) continue;
        const fr = this.gripFrame(g, ip, iq, null);
        this.arms[s].ikTarget = reach;
        this.arms[s].curl = g.curl;
        this.solveArm(this.arms[s], fr.P, fr.Q, dt);
      }
      return;
    }

    const g = prof.right!;
    const arm = this.arms.r;
    arm.curl = g.curl;
    if (prof.mode === 'vacuum') {
      const fwd = _v1.set(0, 0, 1).applyQuaternion(rq).clone();
      const push = a.using ? Math.sin(this.time * 9) * 0.1 : 0;
      const P = rp.clone().addScaledVector(fwd, 0.72 + push);
      P.y = rp.y;
      const ip = h.fromP.clone().lerp(P, lift);
      const iq = h.fromQ.clone().slerp(rq, lift);
      h.mesh.position.copy(ip);
      h.mesh.quaternion.copy(iq);
      if (h.node) h.node.rotation.x = lerp(0, -0.42 + (a.using ? Math.sin(this.time * 9) * 0.05 : 0), lift);
      h.mesh.updateMatrixWorld(true);
      const fr = this.gripFrame(g, ip, iq, h.node);
      arm.ikTarget = reach;
      this.solveArm(arm, fr.P, fr.Q, dt);
      this.solveArm(this.arms.l, null, null, dt);
      return;
    }

    // ---- one-handed: IK the hand to the carry pose, then place the item from the actual palm
    let palmP: THREE.Vector3;
    let itemQ: THREE.Quaternion;
    const shoulder = worldPos(arm.upper, new THREE.Vector3());
    if (a.using && a.holding === 'spray') {
      palmP = shoulder.clone().addScaledVector(aim, 0.44).add(_v2.set(0, -0.06, 0));
      const z = aim.clone();
      const x = new THREE.Vector3(0, 1, 0).cross(z).normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      itemQ = basisQuat(x, y, z);
    } else if (a.using && a.holding === 'duster') {
      const up = new THREE.Vector3(0, 1, 0);
      const side = new THREE.Vector3().crossVectors(up, aim).normalize();
      const ph = this.time * 8;
      palmP = shoulder.clone().addScaledVector(aim, 0.38).addScaledVector(side, Math.sin(ph) * 0.1).addScaledVector(up, Math.cos(ph) * 0.07 - 0.04);
      itemQ = new THREE.Quaternion().setFromUnitVectors(up, aim.clone().add(_v2.set(0, 0.6, 0)).normalize());
    } else {
      const hold = prof.hold.clone();
      if (a.fp) hold.set(-0.2, 1.36, 0.38);
      if (a.charge > 0) hold.lerp(new THREE.Vector3(-0.3, 1.56, -0.12), smooth(a.charge));
      palmP = toWorld(hold);
      itemQ = rq.clone().multiply(prof.rot);
      if (a.charge > 0) itemQ.premultiply(_q1.setFromAxisAngle(_v1.set(1, 0, 0).applyQuaternion(rq), -1.1 * a.charge));
    }
    const target = this.gripFrame(g, new THREE.Vector3(), itemQ, null);
    const palmQ = target.Q;
    // grip frame of the item where it currently lies
    const start = this.gripFrame(g, h.fromP, h.fromQ, null);
    const tp = start.P.clone().lerp(palmP, lift);
    const tq = start.Q.clone().slerp(palmQ, lift);
    arm.ikTarget = reach;
    this.solveArm(arm, tp, tq, dt);
    this.solveArm(this.arms.l, null, null, dt);
    // item from the palm: itemWorld = palm * grip^-1
    const pf = this.palmFrame(arm);
    const gl = this.gripFrame(g, new THREE.Vector3(), new THREE.Quaternion(), null); // grip in item space
    const iq = pf.Q.clone().multiply(gl.Q.clone().invert());
    const ip = pf.P.clone().sub(gl.P.clone().applyQuaternion(iq));
    const follow = smooth(clamp(lift * 3 + (h.t > h.dur ? 1 : 0), 0, 1));
    h.mesh.position.copy(h.fromP).lerp(ip, follow);
    h.mesh.quaternion.copy(h.fromQ).slerp(iq, follow);
    h.mesh.updateMatrixWorld(true);
  }

  /** Two-bone IK + hand orientation; target null = keep the last target while blending out. */
  private solveArm(arm: Arm, P: THREE.Vector3 | null, Q: THREE.Quaternion | null, dt: number) {
    arm.ikW = damp(arm.ikW, arm.ikTarget, arm.ikTarget > arm.ikW ? 30 : 9, dt);
    const rq = this.root.quaternion;
    if (P && Q) {
      // remembered in character space so a fading hand doesn't reach back to where we were
      arm.lastPos.copy(P).sub(this.root.position).applyQuaternion(rq.clone().invert());
      arm.lastQ.copy(rq).invert().multiply(Q);
    }
    arm.gripW = damp(arm.gripW, arm.ikTarget > 0 ? 1 : 0, 12, dt);
    const w = arm.ikW;
    if (w < 0.002) return;
    const Pt = P ?? arm.lastPos.clone().applyQuaternion(rq).add(this.root.position);
    const Qt = Q ?? rq.clone().multiply(arm.lastQ);
    const Qh = Qt.clone().multiply(arm.Cinv);
    const wristT = Pt.clone().sub(arm.palmOff.clone().applyQuaternion(Qh));
    const S = worldPos(arm.upper, new THREE.Vector3());
    const E0 = worldPos(arm.lower, new THREE.Vector3());
    const W0 = worldPos(arm.hand, new THREE.Vector3());
    const T = W0.clone().lerp(wristT, w);
    const la = E0.distanceTo(S);
    const lb = W0.distanceTo(E0);
    const toT = T.clone().sub(S);
    const d = clamp(toT.length(), Math.abs(la - lb) + 1e-3, la + lb - 1e-3);
    const dir = toT.normalize();
    // elbow pole: character-space hint blended with the animated bend
    const hint = arm.pole.clone().applyQuaternion(this.root.quaternion);
    const cur = E0.clone().sub(S);
    cur.sub(dir.clone().multiplyScalar(cur.dot(dir)));
    hint.sub(dir.clone().multiplyScalar(hint.dot(dir))).normalize();
    const pole = cur.lengthSq() > 1e-6 ? hint.multiplyScalar(0.7).add(cur.normalize().multiplyScalar(0.3)).normalize() : hint;
    const cosA = clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
    const E = S.clone().addScaledVector(dir, la * cosA).addScaledVector(pole, la * Math.sqrt(1 - cosA * cosA));
    aimBone(arm.upper, E0.clone().sub(S), E.clone().sub(S));
    const E1 = worldPos(arm.lower, new THREE.Vector3());
    const W1 = worldPos(arm.hand, new THREE.Vector3());
    const Tc = S.clone().addScaledVector(dir, d);
    aimBone(arm.lower, W1.clone().sub(E1), Tc.clone().sub(E1));
    // hand orientation (blend), part of the twist goes into the forearm (pronation)
    const cq = worldQuat(arm.hand, new THREE.Quaternion());
    const tgt = cq.clone().slerp(Qh, w);
    const lq = worldQuat(arm.lower, new THREE.Quaternion());
    const local = lq.clone().invert().multiply(tgt);
    const delta = local.clone().multiply(arm.bindHand.clone().invert());
    const axis = arm.hand.position.clone().normalize();
    const p = axis.dot(_v2.set(delta.x, delta.y, delta.z));
    const twist = new THREE.Quaternion(axis.x * p, axis.y * p, axis.z * p, delta.w).normalize();
    const tk = new THREE.Quaternion().slerp(twist, 0.55);
    arm.lower.quaternion.multiply(tk);
    arm.lower.updateMatrixWorld(true);
    setWorldQuat(arm.hand, tgt);
  }

  private updateHands(dt: number) {
    void dt;
    for (const s of ['r', 'l'] as Side[]) {
      const arm = this.arms[s];
      if (arm.gripW < 0.01) continue;
      for (const fb of arm.fingers) {
        const c = arm.curl[fb.fi] ?? 0.3;
        _q1.copy(fb.open).slerp(c < 0 ? fb.flat : fb.fist, Math.abs(c)); // negative curl = straighter than relaxed
        fb.bone.quaternion.slerp(_q1, arm.gripW);
      }
      arm.hand.updateMatrixWorld(true);
    }
  }

  // ------------------------- RAGDOLL -------------------------
  startRagdoll(vel: THREE.Vector3, kick: THREE.Vector3, slip = false) {
    if (this.ragdoll) return;
    this.ragdoll = true;
    this.hold = null;
    this.model.scale.set(1, 1, 1);
    this.root.updateMatrixWorld(true);
    const b = this.bones;
    const P = (n: string) => worldPos(b[n], new THREE.Vector3());
    const mid = (x: THREE.Vector3, y: THREE.Vector3) => x.clone().add(y).multiplyScalar(0.5);
    const specs: [RagName, string, THREE.Vector3, THREE.Vector3, number, number, number][] = [
      // name, bone, from, to, half-width, half-depth, mass
      ['hips', 'pelvis', mid(P('thigh_l'), P('thigh_r')).add(_v1.set(0, -0.03, 0)), P('spine_02'), 0.16, 0.11, 10],
      ['spine', 'spine_02', P('spine_02'), P('neck_01'), 0.17, 0.11, 18],
      ['head', 'head', P('head'), P('head').add(_v1.set(0, 0.22, 0)), 0.1, 0.11, 5],
      ['uArmL', 'upperarm_l', P('upperarm_l'), P('lowerarm_l'), 0.05, 0.05, 2.5],
      ['lArmL', 'lowerarm_l', P('lowerarm_l'), P('hand_l').lerp(P('middle_01_l'), 0.8), 0.045, 0.045, 2],
      ['uArmR', 'upperarm_r', P('upperarm_r'), P('lowerarm_r'), 0.05, 0.05, 2.5],
      ['lArmR', 'lowerarm_r', P('lowerarm_r'), P('hand_r').lerp(P('middle_01_r'), 0.8), 0.045, 0.045, 2],
      ['uLegL', 'thigh_l', P('thigh_l'), P('calf_l'), 0.075, 0.075, 7],
      ['lLegL', 'calf_l', P('calf_l'), P('ball_l'), 0.06, 0.07, 5],
      ['uLegR', 'thigh_r', P('thigh_r'), P('calf_r'), 0.075, 0.075, 7],
      ['lLegR', 'calf_r', P('calf_r'), P('ball_r'), 0.06, 0.07, 5],
    ];
    this.ragSegs = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (const [name, bone, from, to, hw, hd, mass] of specs) {
      const dir = to.clone().sub(from);
      const len = Math.max(0.05, dir.length());
      dir.normalize();
      const shape = name === 'head' ? new CANNON.Sphere(0.115) : new CANNON.Box(new CANNON.Vec3(hw, len / 2, hd));
      const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
      // keep the box's depth axis aligned with the character's facing
      const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion);
      const zNow = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const fProj = facing.clone().sub(dir.clone().multiplyScalar(facing.dot(dir)));
      if (fProj.lengthSq() > 1e-4) {
        fProj.normalize();
        let ang = zNow.angleTo(fProj);
        if (new THREE.Vector3().crossVectors(zNow, fProj).dot(dir) < 0) ang = -ang;
        q.premultiply(new THREE.Quaternion().setFromAxisAngle(dir, ang));
      }
      const center = from.clone().add(to).multiplyScalar(0.5);
      const body = new CANNON.Body({
        mass,
        shape,
        material: this.physics.defaultMat,
        linearDamping: 0.05,
        angularDamping: 0.35,
        collisionFilterGroup: GROUP.RAGDOLL,
        collisionFilterMask: GROUP.STATIC | GROUP.ITEM | GROUP.BOSS,
      });
      body.position.set(center.x, center.y, center.z);
      body.quaternion.set(q.x, q.y, q.z, q.w);
      body.velocity.set(vel.x + rand(-0.3, 0.3), vel.y + rand(-0.2, 0.2), vel.z + rand(-0.3, 0.3));
      this.physics.world.addBody(body);
      const bm = new THREE.Matrix4().compose(center, q, new THREE.Vector3(1, 1, 1));
      const rel = bm.invert().multiply(b[bone].matrixWorld);
      this.ragSegs.push({ name, bone: b[bone], body, rel });
    }
    const seg = (n: RagName) => this.ragSegs.find((s) => s.name === n)!.body;
    const joint = (a: RagName, c: RagName, at: THREE.Vector3, angle: number, twist: number) => {
      const A = seg(a);
      const Bd = seg(c);
      const p = new CANNON.Vec3(at.x, at.y, at.z);
      const axisW = Bd.quaternion.vmult(new CANNON.Vec3(0, 1, 0));
      const c2 = new CANNON.ConeTwistConstraint(A, Bd, {
        pivotA: A.pointToLocalFrame(p),
        pivotB: Bd.pointToLocalFrame(p),
        axisA: A.vectorToLocalFrame(axisW),
        axisB: new CANNON.Vec3(0, 1, 0),
        angle,
        twistAngle: twist,
        collideConnected: false,
      });
      this.physics.world.addConstraint(c2);
      this.constraints.push(c2);
    };
    joint('hips', 'spine', P('spine_02'), Math.PI / 5, Math.PI / 8);
    joint('spine', 'head', P('head'), Math.PI / 4, Math.PI / 4);
    joint('spine', 'uArmL', P('upperarm_l'), Math.PI / 1.6, Math.PI / 3);
    joint('spine', 'uArmR', P('upperarm_r'), Math.PI / 1.6, Math.PI / 3);
    joint('uArmL', 'lArmL', P('lowerarm_l'), Math.PI / 2.5, Math.PI / 8);
    joint('uArmR', 'lArmR', P('lowerarm_r'), Math.PI / 2.5, Math.PI / 8);
    joint('hips', 'uLegL', P('thigh_l'), Math.PI / 3.5, Math.PI / 8);
    joint('hips', 'uLegR', P('thigh_r'), Math.PI / 3.5, Math.PI / 8);
    joint('uLegL', 'lLegL', P('calf_l'), Math.PI / 3, Math.PI / 10);
    joint('uLegR', 'lLegR', P('calf_r'), Math.PI / 3, Math.PI / 10);
    const V = (x: number, y: number, z: number) => new CANNON.Vec3(x, y, z);
    if (slip) {
      seg('lLegL').velocity.vadd(V(kick.x * 1.6, 5.5, kick.z * 1.6), seg('lLegL').velocity);
      seg('lLegR').velocity.vadd(V(kick.x * 1.6, 5.0, kick.z * 1.6), seg('lLegR').velocity);
      seg('uLegL').velocity.vadd(V(kick.x, 3, kick.z), seg('uLegL').velocity);
      seg('uLegR').velocity.vadd(V(kick.x, 3, kick.z), seg('uLegR').velocity);
      seg('spine').velocity.vadd(V(-kick.x * 0.6, 1.0, -kick.z * 0.6), seg('spine').velocity);
      seg('head').velocity.vadd(V(-kick.x, 0.5, -kick.z), seg('head').velocity);
    } else {
      for (const r of this.ragSegs) r.body.velocity.vadd(V(kick.x, kick.y, kick.z), r.body.velocity);
      seg('spine').angularVelocity.set(rand(-6, 6), rand(-6, 6), rand(-6, 6));
    }
    this.face.set('scream', 1.2);
    this.full = null;
  }

  private updateRagdoll() {
    const hb = this.ragSegs[0].body;
    this.root.position.set(hb.position.x, 0, hb.position.z);
    this.root.updateMatrixWorld(true);
    const bm = new THREE.Matrix4();
    const pq = new THREE.Quaternion();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (const seg of this.ragSegs) {
      const B = seg.body;
      bm.compose(_v1.set(B.position.x, B.position.y, B.position.z), _q1.set(B.quaternion.x, B.quaternion.y, B.quaternion.z, B.quaternion.w), _v2.set(1, 1, 1));
      bm.multiply(seg.rel);
      bm.decompose(p, q, s);
      const parent = seg.bone.parent!;
      parent.updateMatrixWorld(true);
      worldQuat(parent, pq);
      seg.bone.quaternion.copy(pq.invert().multiply(q));
      if (seg.name === 'hips') seg.bone.position.copy(parent.worldToLocal(p.clone()));
      seg.bone.updateMatrixWorld(true);
    }
  }

  get ragdollSpeed() {
    if (!this.ragdoll) return 0;
    return this.ragSegs[1].body.velocity.length();
  }
  get ragdollHips() {
    const b = this.ragSegs[0].body.position;
    return new THREE.Vector3(b.x, b.y, b.z);
  }
  get ragdollHead() {
    const b = this.ragSegs[2].body.position;
    return new THREE.Vector3(b.x, b.y, b.z);
  }

  endRagdoll() {
    if (!this.ragdoll) return;
    const hips = this.ragdollHips;
    const sp = this.ragSegs[1].body.position;
    // the get-up clip starts on the back with the head behind: face away from the head
    const yaw = Math.atan2(hips.x - sp.x, hips.z - sp.z);
    // snapshot in the new root frame
    this.root.position.set(hips.x, 0, hips.z);
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
    this.updateRagdoll();
    const snapQ = new Map<THREE.Bone, THREE.Quaternion>();
    for (const sg of this.ragSegs) snapQ.set(sg.bone, sg.bone.quaternion.clone());
    this.snap = { q: snapQ, p: this.bones.pelvis.position.clone(), t: 0.45 };
    for (const c of this.constraints) this.physics.world.removeConstraint(c);
    for (const sg of this.ragSegs) this.physics.world.removeBody(sg.body);
    this.constraints = [];
    this.ragSegs = [];
    this.ragdoll = false;
    this.prevYaw = yaw;
    this.playFull('get_up', { speed: this.dur.get_up / this.getUpTime });
    return yaw;
  }
}
