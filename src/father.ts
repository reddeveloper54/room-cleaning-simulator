import * as THREE from 'three';
import { getBuffer } from './net';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { FaceRig } from './face';
import { pbr } from './pbr';
import { makeCanvas, smooth, clamp } from './util';

/** thickness of his slide soles: the rig stands on the sock */
const SOLE = 0.024;
/** metres per walk cycle (blender/scripts/12: 1.04 s at 1.5 m/s) */
const STRIDE = 1.56;

/** The player's father: a separate MPFB / Rigify character that only appears in the opening scene. */
export class Father {
  static gltf: GLTF | null = null;
  static async preload(url: string) {
    try { Father.gltf = await new GLTFLoader().parseAsync(await getBuffer(url), ''); } catch (e) { console.warn('father model missing — the opening scene is skipped', e); }
  }
  root = new THREE.Group();
  face = new FaceRig();
  bones: Record<string, THREE.Bone> = {};
  private mixer: THREE.AnimationMixer;
  private act: Record<string, THREE.AnimationAction> = {};
  private w: Record<string, number> = {};
  private cur = 'idle';
  private t = 0;
  private fade = 0.3;
  /** head turns towards this point (world) */
  lookAt: THREE.Vector3 | null = null;
  private lookW = 0;
  private path: { pts: THREE.Vector3[]; i: number; speed: number } | null = null;
  private onArrive: (() => void) | null = null;
  onStep: ((n: number) => void) | null = null;
  private phase = 0;

  constructor() {
    const g = Father.gltf!;
    this.root.add(g.scene);
    g.scene.position.y = SOLE;
    const morph: THREE.Mesh[] = [];
    g.scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone;
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      if (m.morphTargetDictionary) morph.push(m);
      if (/_body\.body$/.test((m.material as THREE.Material).name)) this.skin = m.material as THREE.MeshStandardMaterial;
      m.material = dress(m.material as THREE.MeshStandardMaterial, m);
    });
    this.face.bind(morph);
    this.mixer = new THREE.AnimationMixer(g.scene);
    for (const c of g.animations) {
      const a = this.mixer.clipAction(c);
      a.play(); a.timeScale = 0; a.setEffectiveWeight(c.name === 'idle' ? 1 : 0);
      this.act[c.name] = a;
      this.w[c.name] = c.name === 'idle' ? 1 : 0;
    }
  }

  private skin: THREE.MeshStandardMaterial | null = null;
  blush(k: number) { this.skin?.color.setRGB(0.88 + 0.08 * k, 0.78 - 0.2 * k, 0.73 - 0.26 * k); }
  play(name: string, from = 0, fade = 0.3) { this.cur = name; this.t = from; this.fade = fade; }
  walk(pts: THREE.Vector3[], speed: number, done?: () => void) { this.path = { pts, i: 0, speed }; this.onArrive = done ?? null; this.play('walk', 0, 0.25); }
  get walking() { return !!this.path; }
  head(out = new THREE.Vector3()) { this.bones.head.updateWorldMatrix(true, false); return out.setFromMatrixPosition(this.bones.head.matrixWorld).add(_v.set(0, 0.03, 0)); }

  update(dt: number) {
    if (this.path) {
      const p = this.path, to = p.pts[p.i], d = _v.copy(to).sub(this.root.position); d.y = 0;
      const L = d.length(), step = p.speed * dt;
      if (L > 0.02) this.turn(Math.atan2(d.x, d.z), dt, 7);
      if (L <= step) {
        this.root.position.x = to.x; this.root.position.z = to.z;
        if (++p.i >= p.pts.length) { this.path = null; this.play('idle', 0, 0.3); this.onArrive?.(); }
      } else this.root.position.addScaledVector(d, step / L);
      const before = this.phase;
      this.phase = (this.phase + step / STRIDE) % 1;
      // heels land at 0 (left) and .5 (right)
      if (this.phase < before) this.onStep?.(0); else if (before < 0.5 && this.phase >= 0.5) this.onStep?.(1);
    }
    this.t += dt;
    const k = 1 - Math.exp((-3.2 / Math.max(0.05, this.fade)) * dt);
    let sum = 0;
    for (const n in this.w) { this.w[n] += ((n === this.cur ? 1 : 0) - this.w[n]) * k; sum += this.w[n]; }
    for (const n in this.act) {
      const a = this.act[n], d = a.getClip().duration;
      a.setEffectiveWeight(this.w[n] / sum);
      if (n === this.cur) a.time = n === 'walk' ? this.phase * d : n === 'idle' ? this.t % d : Math.min(this.t, d - 1e-3);
    }
    // the mixer only rewrites bones whose animated value changed, so take last frame's head turn off first
    for (const [b, q] of this.raw) b.quaternion.copy(q);
    this.mixer.update(0);
    for (const b of [this.bones.neck_01, this.bones.head]) this.raw.set(b, (this.raw.get(b) ?? new THREE.Quaternion()).copy(b.quaternion));
    this.face.update(dt);
    this.lookW += ((this.lookAt ? 1 : 0) - this.lookW) * (1 - Math.exp(-5 * dt));
    this.root.updateMatrixWorld(true);
    if (this.lookAt) this.lastLook.copy(this.lookAt);
    if (this.lookW > 0.01) {
      const h = this.head(new THREE.Vector3()), d = this.lastLook.clone().sub(h);
      let yaw = Math.atan2(d.x, d.z) - this.root.rotation.y;
      yaw = clamp(Math.atan2(Math.sin(yaw), Math.cos(yaw)), -1.0, 1.0);
      const pitch = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.5, 0.65);
      const side = new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion);
      for (const [b, s] of [[this.bones.neck_01, 0.4], [this.bones.head, 0.6]] as const) {
        spin(b, _up, yaw * s * this.lookW * 0.8);
        spin(b, side, pitch * s * this.lookW * 0.8);
      }
    }
  }
  private raw = new Map<THREE.Bone, THREE.Quaternion>();
  private lastLook = new THREE.Vector3();
  turn(yaw: number, dt: number, rate = 5) {
    let d = yaw - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * (1 - Math.exp(-rate * dt));
  }
}

const _v = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion(), _p = new THREE.Quaternion();
/** rotate a bone about a world axis */
function spin(b: THREE.Bone, axis: THREE.Vector3, ang: number) {
  b.parent!.getWorldQuaternion(_p);
  _q.setFromAxisAngle(_v.copy(axis).applyQuaternion(_p.clone().invert()), ang);
  b.quaternion.premultiply(_q);
  b.updateMatrixWorld(true);
}

/** ribbed cotton: fine vertical ribs as bump + slightly yellowed white */
function rib() {
  const [c, x] = makeCanvas(64, 64);
  for (let i = 0; i < 64; i++) { const k = smooth(Math.abs(((i % 8) / 8) * 2 - 1)); x.fillStyle = `rgb(${90 + 150 * k},${90 + 150 * k},${90 + 150 * k})`; x.fillRect(i, 0, 1, 64); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(30, 1); t.anisotropy = 8; return t;
}

function dress(src: THREE.MeshStandardMaterial, mesh: THREE.Mesh): THREE.Material {
  const n = src.name.toLowerCase();
  src.metalness = 0;
  src.transparent = false; src.depthWrite = true; src.alphaTest = 0;
  if (n.includes('eyebrow') || n.includes('eyelash')) { src.transparent = true; src.depthWrite = false; src.alphaTest = 0.04; mesh.renderOrder = 2; mesh.castShadow = false; }
  else if (n.includes('short04')) { src.alphaTest = 0.25; src.alphaToCoverage = true; src.side = THREE.DoubleSide; src.roughness = 0.55; mesh.renderOrder = 1; }
  else if (n.includes('moustache')) { src.side = THREE.DoubleSide; src.roughness = 0.6; mesh.castShadow = false; }
  else if (n.includes('high-poly')) { src.alphaTest = 0.5; src.roughness = 0.12; mesh.castShadow = false; }
  else if (n.includes('teeth') || n.includes('tongue')) mesh.castShadow = false;
  else if (n.includes('maiou')) return new THREE.MeshPhysicalMaterial({ color: '#d9d3c4', roughness: 0.95, bumpMap: rib(), bumpScale: 1.1, side: THREE.DoubleSide, sheen: 0.3, sheenRoughness: 0.7, sheenColor: new THREE.Color('#ffffff') });
  else if (n.includes('slide')) return new THREE.MeshStandardMaterial({ color: '#16306e', roughness: 0.48 });
  else if (n.includes('socks')) return pbr('terry', { tile: 0.35, color: '#e9e5da', side: THREE.DoubleSide });
  else if (n.includes('pants')) {
    // the legendary three stripes (well, two) of the household tracksuit
    const m = pbr('jersey', { tile: 0.5, color: '#1a2444', side: THREE.DoubleSide, normal: 0.7 });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = 'varying vec2 vLeg;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeg = uv;');
      sh.fragmentShader = 'varying vec2 vLeg;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        float a = abs(fract(vLeg.x) - STRIPE_U); float w = fwidth(vLeg.x) + .0008; float st = smoothstep(.034 + w, .034 - w, a) - smoothstep(.013 + w, .013 - w, a);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62,.61,.57), clamp(st, 0., 1.));`.replace('STRIPE_U', '.5'));
    };
    return m;
  } else if (n.includes('body')) src.roughness = 0.56;
  src.needsUpdate = true;
  return src;
}
