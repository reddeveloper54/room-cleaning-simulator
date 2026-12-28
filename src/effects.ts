import * as THREE from 'three';
import { rand, pick } from './util';

const VERT = /* glsl */ `
attribute float size;
attribute vec4 pcolor;
varying vec4 vColor;
void main() {
  vColor = pcolor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * (420.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
varying vec4 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.15, d);
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

interface P {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  max: number;
  size: number;
  grow: number;
  color: THREE.Color;
  alpha: number;
  gravity: number;
  drag: number;
  attract?: THREE.Vector3;
}

export interface EmitOpts {
  count?: number;
  color?: string | string[];
  speed?: number;
  spread?: number;
  dir?: THREE.Vector3;
  life?: [number, number];
  size?: [number, number];
  grow?: number;
  gravity?: number;
  drag?: number;
  alpha?: number;
  attract?: THREE.Vector3;
  jitter?: number;
}

export class ParticleSystem {
  points: THREE.Points;
  private ps: P[] = [];
  private geo: THREE.BufferGeometry;
  private posA: Float32Array;
  private colA: Float32Array;
  private sizeA: Float32Array;
  constructor(scene: THREE.Scene, public max = 3000, additive = false) {
    this.geo = new THREE.BufferGeometry();
    this.posA = new Float32Array(max * 3);
    this.colA = new Float32Array(max * 4);
    this.sizeA = new Float32Array(max);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.posA, 3));
    this.geo.setAttribute('pcolor', new THREE.BufferAttribute(this.colA, 4));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.sizeA, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    for (let i = 0; i < max; i++)
      this.ps.push({ alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, size: 0.05, grow: 0, color: new THREE.Color(), alpha: 1, gravity: 0, drag: 0 });
  }
  private cursor = 0;
  emit(at: THREE.Vector3, o: EmitOpts = {}) {
    const n = o.count ?? 10;
    const colors = Array.isArray(o.color) ? o.color : [o.color ?? '#ffffff'];
    for (let k = 0; k < n; k++) {
      const p = this.ps[this.cursor];
      this.cursor = (this.cursor + 1) % this.max;
      p.alive = true;
      const j = o.jitter ?? 0.02;
      p.pos.set(at.x + rand(-j, j), at.y + rand(-j, j), at.z + rand(-j, j));
      const sp = o.speed ?? 1;
      const spread = o.spread ?? 1;
      const dir = o.dir ? o.dir.clone().normalize() : new THREE.Vector3(0, 1, 0);
      const rnd = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
      p.vel.copy(dir).multiplyScalar(1 - spread).add(rnd.multiplyScalar(spread)).normalize().multiplyScalar(sp * rand(0.4, 1));
      const [l0, l1] = o.life ?? [0.5, 1];
      p.max = p.life = rand(l0, l1);
      const [s0, s1] = o.size ?? [0.03, 0.06];
      p.size = rand(s0, s1);
      p.grow = o.grow ?? 0;
      p.color.set(pick(colors));
      p.alpha = o.alpha ?? 1;
      p.gravity = o.gravity ?? 0;
      p.drag = o.drag ?? 1;
      p.attract = o.attract;
    }
  }
  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      const p = this.ps[i];
      if (!p.alive) {
        this.sizeA[i] = 0;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        this.sizeA[i] = 0;
        continue;
      }
      if (p.attract) {
        const d = p.attract.clone().sub(p.pos);
        if (d.length() < 0.06) { p.alive = false; this.sizeA[i] = 0; continue; }
        p.vel.addScaledVector(d.normalize(), 30 * dt);
      }
      p.vel.y -= p.gravity * dt;
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.01 && p.gravity > 0) {
        p.pos.y = 0.01;
        p.vel.y *= -0.3;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
      }
      p.size += p.grow * dt;
      const t = p.life / p.max;
      this.posA.set([p.pos.x, p.pos.y, p.pos.z], i * 3);
      this.colA.set([p.color.r, p.color.g, p.color.b, p.alpha * Math.min(1, t * 2.5)], i * 4);
      this.sizeA[i] = Math.max(0, p.size);
    }
    this.geo.attributes.position.needsUpdate = true;
    (this.geo.attributes.pcolor as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Fluttering paper confetti */
export class Confetti {
  mesh: THREE.InstancedMesh;
  private data: { pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; life: number }[] = [];
  private dummy = new THREE.Object3D();
  private cursor = 0;
  constructor(scene: THREE.Scene, public max = 900) {
    const geo = new THREE.PlaneGeometry(0.035, 0.05);
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.5, metalness: 0.3 });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const cols = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff70a6', '#ffffff'];
    for (let i = 0; i < max; i++) {
      this.mesh.setColorAt(i, new THREE.Color(pick(cols)));
      this.data.push({ pos: new THREE.Vector3(0, -10, 0), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), life: 0 });
    }
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  burst(at: THREE.Vector3, n: number, dir = new THREE.Vector3(0, 1, 0), power = 5) {
    for (let k = 0; k < n; k++) {
      const d = this.data[this.cursor];
      this.cursor = (this.cursor + 1) % this.max;
      d.pos.copy(at);
      d.vel.copy(dir).normalize().multiplyScalar(power * rand(0.5, 1.1)).add(new THREE.Vector3(rand(-1.5, 1.5), rand(-0.5, 1.5), rand(-1.5, 1.5)));
      d.rot.set(rand(0, 6), rand(0, 6), rand(0, 6));
      d.spin.set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
      d.life = rand(4, 7);
    }
  }
  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      const d = this.data[i];
      if (d.life > 0) {
        d.life -= dt;
        d.vel.y -= 3.2 * dt;
        d.vel.multiplyScalar(Math.exp(-2.2 * dt));
        d.vel.x += Math.sin(d.life * 7 + i) * 0.6 * dt;
        d.pos.addScaledVector(d.vel, dt);
        if (d.pos.y < 0.01) {
          d.pos.y = 0.01;
          d.vel.set(0, 0, 0);
          d.spin.set(0, 0, 0);
          d.rot.x = -Math.PI / 2;
        }
        d.rot.x += d.spin.x * dt;
        d.rot.y += d.spin.y * dt;
        d.rot.z += d.spin.z * dt;
      }
      this.dummy.position.copy(d.life > 0 ? d.pos : new THREE.Vector3(0, -10, 0));
      this.dummy.rotation.copy(d.rot);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Effects {
  normal: ParticleSystem;
  glow: ParticleSystem;
  confetti: Confetti;
  constructor(scene: THREE.Scene) {
    this.normal = new ParticleSystem(scene, 3500, false);
    this.glow = new ParticleSystem(scene, 1500, true);
    this.confetti = new Confetti(scene, 900);
  }
  puff(at: THREE.Vector3, color = '#c9c2b0', n = 18) {
    this.normal.emit(at, { count: n, color: [color, '#a8a294', '#e0dccf'], speed: 1.6, spread: 1, life: [0.5, 1.1], size: [0.05, 0.12], grow: 0.25, drag: 3, alpha: 0.75 });
  }
  sparkle(at: THREE.Vector3, n = 24, colors: string[] = ['#fff6a8', '#ffffff', '#7dfff0']) {
    this.glow.emit(at, { count: n, color: colors, speed: 2.4, spread: 1, life: [0.4, 0.9], size: [0.03, 0.07], drag: 2.5, gravity: 1.5 });
  }
  stink(at: THREE.Vector3) {
    this.normal.emit(at, { count: 1, color: ['#8bc34a', '#9ccc65', '#7cb342'], speed: 0.35, dir: new THREE.Vector3(0, 1, 0), spread: 0.25, life: [1.2, 2], size: [0.04, 0.08], grow: 0.06, drag: 0.5, alpha: 0.45, jitter: 0.08 });
  }
  mist(at: THREE.Vector3, dir: THREE.Vector3) {
    this.normal.emit(at, { count: 4, color: ['#d6f3ff', '#ffffff'], speed: 3.2, dir, spread: 0.18, life: [0.25, 0.5], size: [0.02, 0.05], grow: 0.15, drag: 3, alpha: 0.6 });
  }
  suck(from: THREE.Vector3, to: THREE.Vector3) {
    this.normal.emit(from, { count: 2, color: ['#bdb6a5', '#8d8678'], speed: 0.3, spread: 1, life: [0.4, 0.7], size: [0.02, 0.04], drag: 2, alpha: 0.8, attract: to.clone(), jitter: 0.35 });
  }
  dust(at: THREE.Vector3, n = 4) {
    this.normal.emit(at, { count: n, color: ['#d8d0c0', '#b0a898'], speed: 0.8, spread: 1, life: [0.6, 1.2], size: [0.03, 0.07], grow: 0.1, drag: 2, alpha: 0.6, jitter: 0.1 });
  }
  hearts(at: THREE.Vector3) {
    this.glow.emit(at, { count: 10, color: ['#ff4f7a', '#ff9ec4'], speed: 1, dir: new THREE.Vector3(0, 1, 0), spread: 0.5, life: [0.6, 1.0], size: [0.05, 0.08], drag: 1.5 });
  }
  update(dt: number) {
    this.normal.update(dt);
    this.glow.update(dt);
    this.confetti.update(dt);
  }
}
