import * as THREE from 'three';
import { makeCanvas, rand, clamp, pick } from './util';
import { tex } from './pbr';

/** surface looks: scanned dust with uneven density, spills with dried glossy bodies, greasy fingerprints */
const SHADE: Record<GrimeKind, string> = {
  floor: /* glsl */ `
    float mask = texture2D(map, vMapUv).a; vec2 muv = vMapUv * uSize;
    vec3 dA = texture2D(uDetail, muv * 1.05).rgb; vec3 dB = texture2D(uDetail, muv.yx * 0.31 + 0.37).rgb;
    float dens = dA.g * 0.5 + dA.r * 0.35 + dB.r * 0.55;
    float dust = smoothstep(0.62, 1.55, dens + mask * 0.75) * smoothstep(0.0, 0.3, mask) * 0.78;
    vec4 st = texture2D(uStain, vMapUv); float sA = st.a * smoothstep(0.04, 0.3, mask);
    vec3 dcol = mix(vec3(0.17, 0.145, 0.115), vec3(0.42, 0.385, 0.33), dA.g);
    float a = 1.0 - (1.0 - dust) * (1.0 - sA);
    diffuseColor.rgb = (st.rgb * sA * (1.0 - dust * 0.6) + dcol * dust * (1.0 - sA * (1.0 - dust * 0.6))) / max(a, 1e-3);
    diffuseColor.a = a; gWet = sA * (1.0 - dust) * 0.8;`,
  dust: /* glsl */ `
    float mask = texture2D(map, vMapUv).a; vec2 muv = vMapUv * uSize;
    vec3 dA = texture2D(uDetail, muv * 2.1).rgb; vec3 dB = texture2D(uDetail, muv.yx * 0.7 + 0.21).rgb;
    float dens = dA.r * 0.45 + dA.g * 0.3 + dB.g * 0.5;
    diffuseColor.rgb = mix(vec3(0.30, 0.28, 0.25), vec3(0.56, 0.54, 0.50), dA.r);
    diffuseColor.a = smoothstep(0.35, 1.5, dens + mask * 0.8) * smoothstep(0.0, 0.5, mask) * 0.68; gWet = 0.0;`,
  smudge: /* glsl */ `
    float mask = texture2D(map, vMapUv).a; vec2 muv = vMapUv * uSize;
    vec3 f = texture2D(uDetail, muv * 3.2).rgb; float f2 = texture2D(uDetail, muv.yx * 2.3 + 0.4).g;
    float g1 = max(f.r * 0.75, f2) * 0.7 + f.b * 0.22;
    diffuseColor.rgb = vec3(0.50, 0.47, 0.41); diffuseColor.a = (g1 * 0.62 + 0.10) * smoothstep(0.0, 0.6, mask); gWet = 0.55;`,
};

export type GrimeKind = 'floor' | 'dust' | 'smudge';
export type ToolKind = 'vacuum' | 'spray' | 'duster' | 'hand';

/**
 * A layer of dirt drawn on a canvas, laid over a surface. Cleaning erases pixels;
 * progress is measured by counting the remaining alpha.
 */
export class GrimeSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  mesh: THREE.Mesh;
  initial = 1;
  remaining = 1;
  clean = 0; // 0..1 fraction cleaned
  done = false;
  private measureTimer = 0;
  private changed = true;

  constructor(
    public name: string,
    public kind: GrimeKind,
    public width: number,
    public height: number,
    pxPerMeter: number,
  ) {
    const cw = Math.max(32, Math.round(width * pxPerMeter));
    const ch = Math.max(32, Math.round(height * pxPerMeter));
    [this.canvas, this.ctx] = makeCanvas(cw, ch);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: this.tex, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uDetail = { value: tex(kind === 'smudge' ? 'grime_smudge' : 'grime_dust') };
      sh.uniforms.uStain = { value: tex('floor_stains') };
      sh.uniforms.uSize = { value: new THREE.Vector2(width, height) };
      sh.fragmentShader = 'uniform sampler2D uDetail; uniform sampler2D uStain; uniform vec2 uSize; float gWet;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', SHADE[kind])
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.28, gWet);');
    };
    mat.customProgramCacheKey = () => 'grime-' + kind;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
    this.mesh.userData.grime = this;
    this.paint();
    this.initial = this.measure();
    this.remaining = this.initial;
  }

  /** The canvas is only a coverage mask (alpha); the look comes from scanned dust/fingerprint/stain maps in the shader. */
  private paint() {
    const g = this.ctx, W = this.canvas.width, H = this.canvas.height;
    g.clearRect(0, 0, W, H);
    const blob = (x: number, y: number, r: number, a: number) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,255,255,${a})`);
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    if (this.kind === 'floor') {
      g.fillStyle = 'rgba(255,255,255,0.3)';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 150; i++) blob(rand(0, W), rand(0, H), rand(14, 60), rand(0.15, 0.5));
      // dust gathers along the walls and in the corners
      for (let i = 0; i < 160; i++) {
        const e = Math.floor(rand(0, 4)), k = Math.random();
        blob(e < 2 ? k * W : e === 2 ? 0 : W, e < 2 ? (e ? H : 0) : k * H, rand(16, 44), rand(0.25, 0.6));
      }
    } else if (this.kind === 'dust') {
      g.fillStyle = 'rgba(255,255,255,0.82)';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 26; i++) blob(rand(0, W), rand(0, H), rand(10, 50), rand(0.1, 0.4));
      if (H < 60) { this.tex.needsUpdate = true; return; }
      // a finger dragged through the dust
      g.globalCompositeOperation = 'destination-out';
      g.font = `${Math.floor(H * 0.3)}px "Segoe Print", "Comic Sans MS", cursive`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = 'rgba(0,0,0,0.8)';
      g.save();
      g.translate(W / 2, H / 2);
      g.rotate(rand(-0.09, 0.09));
      g.fillText(pick(['clean me', 'wash me', 'dust?', 'hi', 'tata was here']), 0, 0, W * 0.8);
      g.restore();
      g.globalCompositeOperation = 'source-over';
    } else {
      g.fillStyle = 'rgba(255,255,255,0.7)';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 14; i++) blob(rand(0, W), rand(0, H), rand(16, 50), rand(0.2, 0.5));
    }
    this.tex.needsUpdate = true;
  }

  /** dirt coverage 0..1 at a world point (from the initial mask; used to scatter litter) */
  coverage(p: THREE.Vector3) {
    const c = this.worldToCanvas(p);
    if (!c.inside) return 0;
    if (!this.snap) this.snap = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
    const x = clamp(Math.floor(c.x), 0, this.canvas.width - 1), y = clamp(Math.floor(c.y), 0, this.canvas.height - 1);
    return this.snap.data[(y * this.canvas.width + x) * 4 + 3] / 255;
  }
  private snap: ImageData | null = null;
  pieces: unknown[] = [];
  /** called with the cleaned spot, or null when the whole surface is done */
  onCleaned?: (at: THREE.Vector3 | null, radius: number, strength: number) => void;

  measure() {
    const d = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    let s = 0;
    for (let i = 3; i < d.length; i += 16) s += d[i];
    return s + 1;
  }

  worldToCanvas(p: THREE.Vector3) {
    this.mesh.updateWorldMatrix(true, false); // the surface may sit on an item that moves
    const local = this.mesh.worldToLocal(p.clone());
    const u = local.x / this.width + 0.5;
    const v = local.y / this.height + 0.5;
    return { x: u * this.canvas.width, y: (1 - v) * this.canvas.height, inside: u > -0.05 && u < 1.05 && v > -0.05 && v < 1.05 };
  }

  /** Erase grime around a world point. radius in meters, strength 0..1 per call */
  cleanAt(p: THREE.Vector3, radius: number, strength: number) {
    if (this.done) return false;
    const c = this.worldToCanvas(p);
    if (!c.inside) return false;
    const r = (radius / this.width) * this.canvas.width;
    const g = this.ctx;
    g.globalCompositeOperation = 'destination-out';
    const gr = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    gr.addColorStop(0, `rgba(0,0,0,${clamp(strength, 0, 1)})`);
    gr.addColorStop(0.6, `rgba(0,0,0,${clamp(strength * 0.8, 0, 1)})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(c.x, c.y, r, 0, 7);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    this.tex.needsUpdate = true;
    this.changed = true;
    this.onCleaned?.(p, radius * 0.8, strength);
    return true;
  }

  /** Remove grime from unreachable areas (under furniture) on a flat floor surface */
  maskRect(x0: number, z0: number, x1: number, z1: number) {
    const a = this.worldToCanvas(new THREE.Vector3(x0, 0, z0));
    const b = this.worldToCanvas(new THREE.Vector3(x1, 0, z1));
    this.ctx.clearRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }
  maskCircle(x: number, z: number, r: number) {
    const a = this.worldToCanvas(new THREE.Vector3(x, 0, z));
    const rp = (r / this.width) * this.canvas.width;
    this.ctx.save();
    this.ctx.globalCompositeOperation = 'destination-out';
    this.ctx.beginPath();
    this.ctx.arc(a.x, a.y, rp, 0, 7);
    this.ctx.fill();
    this.ctx.restore();
  }
  resetInitial() {
    this.initial = this.measure();
    this.remaining = this.initial;
    this.snap = null;
    this.tex.needsUpdate = true;
  }

  /** Make dirty again (used by the dust boss) */
  dirtyAt(p: THREE.Vector3, radius: number, amount: number) {
    const c = this.worldToCanvas(p);
    if (!c.inside) return;
    const r = (radius / this.width) * this.canvas.width;
    const g = this.ctx;
    const gr = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    gr.addColorStop(0, `rgba(140,135,125,${amount})`);
    gr.addColorStop(1, 'rgba(140,135,125,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(c.x, c.y, r, 0, 7);
    g.fill();
    if (this.done) this.done = false;
    this.tex.needsUpdate = true;
    this.changed = true;
  }

  /** returns true at the moment this surface becomes fully clean */
  update(dt: number) {
    this.measureTimer -= dt;
    if (this.changed && this.measureTimer <= 0) {
      this.measureTimer = 0.25;
      this.changed = false;
      this.remaining = this.measure();
      this.clean = clamp(1 - this.remaining / this.initial, 0, 1);
      if (!this.done && this.clean >= (this.kind === 'dust' ? 0.86 : 0.9)) {
        this.done = true;
        this.clean = 1;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.tex.needsUpdate = true;
        this.onCleaned?.(null, 0, 1);
        return true;
      }
    }
    return false;
  }
}
