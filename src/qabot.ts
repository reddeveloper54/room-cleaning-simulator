import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import type { Game } from './game';
import type { Item } from './items';
import type { GrimeSurface } from './grime';
import { ROOM } from './room';

/**
 * Development only: an automated player. It has no shortcuts — it walks with W, looks with yaw/pitch like the mouse does,
 * presses E and holds the left button, and the game decides what happens. Used for the full 0 → 100 % playthrough.
 */
const S = 0.1, NX = Math.round((ROOM.maxX - ROOM.minX) / S), NZ = Math.round((ROOM.maxZ - ROOM.minZ) / S);
type P = { x: number; z: number };
export class Bot {
  log: string[] = [];
  frames = 0;
  running = false;
  result = '';
  private G: any;
  private grid = new Uint8Array(NX * NZ);
  private skip = new Map<unknown, number>();
  constructor(private g: Game) { this.G = g as any; }
  private note(s: string) { this.log.push(`${(this.g.time / 60) | 0}:${String(Math.floor(this.g.time % 60)).padStart(2, '0')} ${this.g.cleanliness.toFixed(0)}% ${s}`); }

  private seen = new Map<GrimeSurface, number>();
  /** is there still visible dirt at this point? (re-reads the live mask a few times per second) */
  private dirty(s: GrimeSurface, p: THREE.Vector3) {
    if (this.frames - (this.seen.get(s) ?? -99) > 15) { (s as any).snap = null; this.seen.set(s, this.frames); }
    return s.coverage(p) > 0.1;
  }
  tries: unknown[] = [];
  trail: unknown[] = [];
  trap: unknown[] | null = null;
  private last = 0;
  /** one game frame at 60 Hz */
  private async f(n = 1) {
    const g = this.g;
    for (let i = 0; i < n; i++) {
      g.noRender = true;
      this.G.frame(1 / 60);
      g.input.endFrame();
      this.frames++;
      const q = g.body.position; this.trail.push([+g.time.toFixed(2), +q.x.toFixed(2), +q.y.toFixed(2), +q.z.toFixed(2), +g.body.velocity.x.toFixed(1), +g.body.velocity.y.toFixed(1), +g.body.velocity.z.toFixed(1), g.char.ragdoll, [...g.input.keys].join('+')]);
      if (this.trail.length > 90 && !this.trap) this.trail.shift();
      if (!this.trap && q.x > 3.1 && q.z > 1.0 && q.y > 0.4 && !g.char.ragdoll) this.trap = [...this.trail];
      if (this.trail.length > 90) this.trail.shift();
      if (g.state === 'cutscene' && !this.G.victoryDone) g.input.pressed.add('Space');
      if (performance.now() - this.last > 60) { await new Promise((r) => setTimeout(r, 0)); this.last = performance.now(); }
    }
  }
  private key(k: string, on: boolean) { if (on) this.g.input.keys.add(k); else this.g.input.keys.delete(k); }
  private hit(k: string) { this.g.input.pressed.add(k); }
  private get pos(): P { return { x: this.g.body.position.x, z: this.g.body.position.z }; }
  private d(a: P, b: P = this.pos) { return Math.hypot(a.x - b.x, a.z - b.z); }
  private c(i: number): P { return { x: ROOM.minX + ((i % NX) + 0.5) * S, z: ROOM.minZ + (Math.floor(i / NX) + 0.5) * S }; }
  private idx(p: P) { return Math.max(0, Math.min(NZ - 1, Math.floor((p.z - ROOM.minZ) / S))) * NX + Math.max(0, Math.min(NX - 1, Math.floor((p.x - ROOM.minX) / S))); }

  private scan() {
    this.grid.fill(0);
    const R = 0.3;
    for (const b of (this.G.physics.world as CANNON.World).bodies) {
      if (b === this.g.body) continue;
      b.updateAABB();
      const lo = b.aabb.lowerBound, hi = b.aabb.upperBound;
      if (!isFinite(lo.x) || hi.x - lo.x > 6 || hi.y < 0.12 || lo.y > 1.35) continue;
      const still = b.type === CANNON.Body.STATIC;
      if (!still && hi.y - lo.y < 0.18) continue;
      const v = still ? 255 : 6, r = still ? R : 0.22;
      for (let i = 0; i < NX * NZ; i++) {
        const q = this.c(i), dx = Math.max(lo.x - q.x, 0, q.x - hi.x), dz = Math.max(lo.z - q.z, 0, q.z - hi.z);
        if (dx * dx + dz * dz < r * r) this.grid[i] = Math.max(this.grid[i], v);
      }
    }
    for (let i = 0; i < NX * NZ; i++) { const q = this.c(i); if (q.x < ROOM.minX + R || q.x > ROOM.maxX - R || q.z < ROOM.minZ + R || q.z > ROOM.maxZ - R) this.grid[i] = 255; }
  }
  /** Dijkstra from the player: distance and parent of every reachable cell */
  private flood() {
    this.scan();
    const D = new Float64Array(NX * NZ).fill(1e9), par = new Int32Array(NX * NZ).fill(-1), start = this.idx(this.pos);
    D[start] = 0;
    const open: [number, number][] = [[0, start]];
    while (open.length) {
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (open[k][0] < open[bi][0]) bi = k;
      const [d, i] = open.splice(bi, 1)[0];
      if (d > D[i]) continue;
      const x = i % NX, z = (i / NX) | 0;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const X = x + dx, Z = z + dz;
        if (X < 0 || Z < 0 || X >= NX || Z >= NZ) continue;
        const j = Z * NX + X, v = this.grid[j];
        if (v === 255 && this.grid[i] !== 255) continue; // may leave a blocked cell, never enter one
        const nd = d + Math.hypot(dx, dz) * (1 + (v === 255 ? 20 : v));
        if (nd < D[j]) { D[j] = nd; par[j] = i; open.push([nd, j]); }
      }
    }
    return { D, par };
  }
  private face(yaw: number) { this.g.yaw = yaw; }
  private async walk(cell: number, par: Int32Array, sprint = true): Promise<boolean> {
    const path: P[] = [];
    for (let i = cell; i >= 0; i = par[i]) path.push(this.c(i));
    path.reverse();
    let k = 0, stuck = 0, best = 1e9;
    for (let n = 0; n < 900 && k < path.length; n++) {
      const st = this.g.state as string;
      if (st === 'victory' || this.G.victoryDone) return true;
      while (k < path.length - 1 && this.d(path[k]) < 0.16) { k++; best = 1e9; }
      const q = path[k], me = this.pos, dist = this.d(q);
      if (k === path.length - 1 && dist < 0.1) break;
      this.face(Math.atan2(q.x - me.x, q.z - me.z));
      this.key('KeyW', true); this.key('ShiftLeft', sprint && path.length - k > 8);
      if (dist < best - 0.01) { best = dist; stuck = 0; } else if (++stuck > 40) {
        this.hit('Space'); stuck = 0; best = 1e9;
        if (n > 300) { this.key('KeyW', false); return false; }
      }
      await this.f();
    }
    this.key('KeyW', false); this.key('ShiftLeft', false);
    await this.f(4);
    return this.d(this.c(cell)) < 0.35;
  }
  /** walk to the cheapest free cell whose distance to `t` is close to `want` */
  private async approach(t: P, want: number, tol = 0.15, ok?: (p: P) => boolean) {
    await this.upright();
    const { D, par } = this.flood();
    let bi = -1, bs = 1e9;
    for (let i = 0; i < D.length; i++) {
      if (D[i] > 1e8) continue;
      const p = this.c(i), e = Math.abs(this.d(p, t) - want);
      if (ok && !ok(p)) continue;
      const s = Math.max(0, e - tol) * 40 + e * 3 + D[i] * 0.35;
      if (s < bs) { bs = s; bi = i; }
    }
    if (bi < 0) return false;
    return this.walk(bi, par);
  }
  private async upright() { for (let n = 0; n < 900 && (this.g.char.ragdoll || (this.g.state as string) === 'cutscene' || this.G.controlLock > 0); n++) await this.f(); }
  /** turn the view until the crosshair is on a world point */
  private async aim(p: THREE.Vector3, frames = 10) {
    const g = this.g;
    for (let i = 0; i < frames; i++) {
      const v = p.clone().sub(g.camera.position);
      g.yaw = Math.atan2(v.x, v.z);
      g.pitch = Math.max(-1.4, Math.min(1.4, -Math.atan2(v.y, Math.hypot(v.x, v.z))));
      await this.f();
    }
  }
  private async fps(on: boolean) { if (this.g.fps !== on) { this.hit('KeyV'); await this.f(2); } }

  private asideN = 0;
  /** something was in the way: carry it to a free spot in the middle of the room and put it down there */
  private async setAside() {
    const spots = [{ x: -1.3, z: 0.4 }, { x: -0.6, z: 1.5 }, { x: -1.4, z: 1.1 }, { x: 2.6, z: 0.6 }];
    await this.approach(spots[this.asideN++ % spots.length], 0, 0.1);
    if (this.g.held) { this.hit('KeyE'); await this.f(30); }
  }
  async take(it: Item): Promise<boolean> {
    for (const want of [0.75, 0.55, 1.0, 1.3]) {
      if (it.done) return true;
      if (this.g.held) { this.hit('KeyE'); await this.f(30); }
      const at = () => new THREE.Vector3(it.body.position.x, it.body.position.y, it.body.position.z);
      const high = at().y > 0.4;
      await this.approach(at(), high ? want + 0.15 : want);
      await this.aim(at(), 12);
      const prompt = document.querySelector('#prompt')?.textContent ?? '';
      this.hit('KeyE');
      await this.f(32);
      if (this.g.held !== it) this.tries.push([+this.g.time.toFixed(0), it.name, want, +this.d(at()).toFixed(2), +at().y.toFixed(2), prompt.trim().slice(0, 50), (this.g.held as Item | null)?.name ?? '-', this.pos.x.toFixed(2) + ',' + this.pos.z.toFixed(2)]);
      if (this.g.held === it) return true;
      const other = this.g.held as Item | null;
      if (other && this.dest(other) && (this.skip.get(other) ?? 0) < 2) return true; // took something else that also has to go somewhere
      if (other) await this.setAside();
      if (it.done) return true;
    }
    return false;
  }
  private dest(it: Item): { p: P; wants: number[]; kind: string } | null {
    const r = this.g.room;
    if (it.category === 'garbage') return { p: r.bin.center, wants: [0.62, 0.5, 0.72, 0.8], kind: 'bin' };
    if (it.category === 'dirty') return { p: r.basket.center, wants: [0.7, 0.6, 0.85, 0.95], kind: 'basket' };
    if (it.category === 'clean') { const w = r.wardrobe; return { p: { x: (w.zoneMin.x + w.zoneMax.x) / 2, z: (w.zoneMin.z + w.zoneMax.z) / 2 }, wants: [0.75, 0.65, 0.9], kind: 'wardrobe' }; }
    if (it.category === 'cable' || it.category === 'ewaste') return { p: r.crates[it.category].center, wants: [0.6, 0.5, 0.7, 0.8], kind: 'crate' };
    if (it.kind === 'pccase' && it.grimes.some((q) => q.clean < 0.93)) return null;
    const all = [...r.techSlots, ...r.deskSlots, ...r.bookSlots, ...r.shoeSlots, ...r.bed.pillowSlots].filter((s) => !s.filled && s.accepts === it.kind);
    if (!all.length) return null;
    all.sort((a, b) => Number((a.variant ?? 0) !== it.variant) - Number((b.variant ?? 0) !== it.variant));
    return { p: all[0].pos, wants: [0.6, 0.45, 0.8, 0.95], kind: 'slot' };
  }
  async deliver(): Promise<boolean> {
    const g = this.g, it = g.held;
    if (!it) return false;
    const to = this.dest(it);
    if (!to) return false;
    if (to.kind === 'wardrobe' && !g.room.wardrobe.doors[0].open) return false;
    for (const w of to.wants) {
      if (g.held !== it) { if (it.done) return true; if (!(await this.take(it)) || g.held !== it) return it.done; }
      await this.approach(to.p, w, 0.06);
      await this.aim(new THREE.Vector3(to.p.x, 0.75, to.p.z), 14);
      if (it.done) return true;
      if (g.held !== it) continue;
      const from = this.pos;
      this.hit('KeyE');
      await this.f(75);
      if (it.done) return true;
      this.tries.push([+g.time.toFixed(0), 'DROP ' + it.name, to.kind, w, +this.d(to.p, from).toFixed(2), 'fell at ' + it.body.position.toArray().map((x) => x.toFixed(2))]);
    }
    this.note(`could not deliver ${it.name} to ${to.kind}`);
    return false;
  }
  private async openWardrobe() {
    const g = this.g, w = g.room.wardrobe;
    for (let i = 0; i < 6 && !w.doors[0].open; i++) {
      if (g.held) { this.hit('KeyE'); await this.f(20); }
      const p = w.interactPos;
      await this.approach(p, 0.15 + i * 0.12, 0.05);
      await this.aim(new THREE.Vector3(w.zoneMax.x, 1.2, p.z + (i % 2 ? 0.3 : -0.3)), 10);
      this.hit('KeyE');
      await this.f(60);
    }
    this.note('wardrobe open: ' + w.doors[0].open);
  }
  private tool(kind: string) { return this.g.items.find((i) => i.kind === kind)!; }
  /** scrub one surface with whatever is in his hand */
  async scrub(s: GrimeSurface) {
    const g = this.g, m = s.mesh;
    m.updateWorldMatrix(true, false);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(m.matrixWorld), mid = m.getWorldPosition(new THREE.Vector3());
    for (let tries = 0; tries < 7 && s.clean < 0.94; tries++) {
      const ang = Math.atan2(n.x, n.z), flat = Math.abs(n.y) > 0.8;
      await this.approach(mid, 0.8 + (tries % 4) * 0.22, 0.08, (p) => flat || Math.cos(Math.atan2(p.x - mid.x, p.z - mid.z) - ang) > 0.45 - tries * 0.05);
      const cols = Math.max(2, Math.ceil(s.width / 0.11)), rows = Math.max(2, Math.ceil(s.height / 0.11));
      for (let pass = 0; pass < 2 && s.clean < 0.94; pass++) {
        g.input.mouse.left = true;
        for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
          const u = ((j % 2 ? cols - 1 - i : i) + 0.5) / cols - 0.5, v = (j + 0.5) / rows - 0.5;
          const p = m.localToWorld(new THREE.Vector3(u * s.width, v * s.height, 0));
          if (!this.dirty(s, p)) continue;
          if (p.distanceTo(g.camera.position) > 2.65) continue;
          await this.aim(p, 6);
          if (this.g.char.ragdoll || (g.state as string) !== 'playing') { g.input.mouse.left = false; await this.upright(); g.input.mouse.left = true; }
          if (g.held === null) { g.input.mouse.left = false; return; }
        }
        g.input.mouse.left = false;
      }
    }
    await this.f(3);
    const own = g.items.find((i) => i.grimes.includes(s));
    if (s.clean < 0.93 && own && own.kind === 'pccase' && !own.done) await this.upend(own);
    if (s.clean < 0.93) this.note(`surface left at ${(s.clean * 100) | 0}%: ${s.name}`);
  }
  /** a case that fell over or slid under the desk: carry it into the open and put it down upright */
  private async upend(it: Item) {
    if (this.g.held) { this.hit('KeyE'); await this.f(25); }
    if (!(await this.take(it)) || this.g.held !== it) return;
    await this.approach({ x: -1.2, z: 0.1 }, 0.1);
    this.face(0); this.g.pitch = 0.3; await this.f(20);
    this.hit('KeyE'); await this.f(60);
    this.note('moved ' + it.name + ' into the open');
  }
  private async withTool(kind: string, list: () => GrimeSurface[]) {
    for (let round = 0; round < 3; round++) {
      const l = list().filter((s) => s.clean < 0.93);
      if (!l.length) break;
      while (l.length) {
        if (this.g.held?.kind !== kind && !(await this.take(this.tool(kind)))) { this.note('cannot take ' + kind); return; }
        if (this.g.held?.kind !== kind) { this.hit('KeyE'); await this.f(30); if (this.g.held) return; continue; }
        const v = new THREE.Vector3();
        l.sort((a, b) => this.d(a.mesh.getWorldPosition(v).clone()) - this.d(b.mesh.getWorldPosition(v).clone()));
        await this.scrub(l.shift()!);
      }
    }
    if (this.g.held) { await this.approach({ x: 0.2, z: 1.0 }, 0.1); this.hit('KeyE'); await this.f(20); }
    this.note(kind + ' finished');
  }
  private async tidy(cats: string[]) {
    for (let guard = 0; guard < 220; guard++) {
      const l = this.g.items.filter((i) => cats.includes(i.category) && this.dest(i) && !i.done && !i.held && i.inWorld && (this.skip.get(i) ?? 0) < 3);
      if (this.g.held && !this.dest(this.g.held)) { this.hit('KeyE'); await this.f(25); }
      if (!this.g.held) {
        if (!l.length) break;
        l.sort((a, b) => this.d(a.body.position) - this.d(b.body.position) + ((this.skip.get(a) ?? 0) - (this.skip.get(b) ?? 0)) * 4);
        const it = l[0];
        if (!(await this.take(it))) { this.skip.set(it, (this.skip.get(it) ?? 0) + 1); this.note('cannot reach ' + it.name + ' at ' + it.body.position.toString()); continue; }
      }
      const h = this.g.held;
      if (h && !(await this.deliver())) { this.skip.set(h, (this.skip.get(h) ?? 0) + 1); if (this.g.held) { this.hit('KeyE'); await this.f(25); } }
    }
    this.note('tidied ' + cats.join(', '));
  }
  private async boss() {
    const g = this.g;
    if (!this.G.boss.alive) return;
    this.note('boss fight');
    if (g.held?.kind !== 'vacuum' && !(await this.take(this.tool('vacuum')))) return;
    for (let n = 0; n < 6000 && this.G.boss.alive; n++) {
      if (g.char.ragdoll || (g.state as string) !== 'playing') { this.key('KeyS', false); await this.f(); continue; }
      if (g.held?.kind !== 'vacuum') { this.key('KeyW', false); this.key('KeyS', false); g.input.mouse.left = false; await this.take(this.tool('vacuum')); continue; }
      const b = this.G.boss.position as THREE.Vector3, me = this.pos;
      this.face(Math.atan2(b.x - me.x, b.z - me.z));
      if (g.body.position.y > 0.6) this.key('Space', false);
      g.input.mouse.left = true;
      this.key('KeyW', this.d(b) > 1.0); this.key('KeyS', this.d(b) < 0.75);
      await this.f();
    }
    this.key('KeyW', false); this.key('KeyS', false); g.input.mouse.left = false;
    this.note('boss defeated: ' + this.G.boss.defeated);
  }
  private async vacuum() {
    const g = this.g, fg = g.room.floorGrime;
    for (let n = 0; n < 260 && fg.clean < 0.935; n++) {
      if (this.G.boss.alive) await this.boss();
      if (g.held?.kind !== 'vacuum' && !(await this.take(this.tool('vacuum')))) return this.note('cannot take vacuum');
      await this.upright();
      const { D, par } = this.flood();
      let bi = -1, bs = 1e9;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < D.length; i += 1) {
        const p = this.c(i);
        if (((i % NX) + ((i / NX) | 0)) % 2 || !this.dirty(fg, new THREE.Vector3(p.x, 0, p.z)) || (this.skip.get('v' + i) ?? 0) > 1) continue;
        pts.push(new THREE.Vector3(p.x, i, p.z));
      }
      // stand cell from which the nozzle (0.55 m ahead) reaches the nearest dirty spot
      let tgt: THREE.Vector3 | null = null;
      for (const t of pts) {
        const i = this.idx(t);
        for (const [a, r] of [[0, 0], [0, 0.5], [1.05, 0.5], [2.1, 0.5], [3.14, 0.5], [4.2, 0.5], [5.2, 0.5], [0, 0.8], [1.57, 0.8], [3.14, 0.8], [4.71, 0.8]]) {
          const q = { x: t.x + Math.sin(a) * r, z: t.z + Math.cos(a) * r };
          if (q.x < ROOM.minX || q.x > ROOM.maxX || q.z < ROOM.minZ || q.z > ROOM.maxZ) continue;
          const j = this.idx(q), s = D[j] + r * 0.4;
          if (s < bs) { bs = s; bi = j; tgt = t; }
        }
        void i;
      }
      if (bi < 0 || !tgt) break;
      g.input.mouse.left = true;
      await this.walk(bi, par, false);
      const me = this.pos;
      g.pitch = 0.4;
      if (this.d(tgt) > 0.05) this.face(Math.atan2(tgt.x - me.x, tgt.z - me.z));
      await this.f(18);
      if (this.dirty(fg, new THREE.Vector3(tgt.x, 0, tgt.z))) this.skip.set('v' + tgt.y, (this.skip.get('v' + tgt.y) ?? 0) + 1);
    }
    g.input.mouse.left = false;
    this.note(`floor ${(fg.clean * 100).toFixed(1)}%`);
    if (g.held) { this.hit('KeyE'); await this.f(20); }
  }
  private async bed() {
    const g = this.g;
    for (let k = 0; k < 4; k++) for (const w of g.room.bed.wrinkles) {
      if (w.done) continue;
      if (g.held) { this.hit('KeyE'); await this.f(20); }
      await this.approach(w.pos, 0.95 + k * 0.2);
      const p = w.pos.clone(); p.y = Math.max(p.y, 0.62);
      await this.aim(p, 8);
      g.input.mouse.left = true;
      for (let i = 0; i < 20 && !w.done; i++) await this.aim(p, 6);
      g.input.mouse.left = false;
    }
    this.note(`blanket ${g.room.bed.wrinkles.filter((w) => w.done).length}/${g.room.bed.wrinkles.length}`);
  }
  private async pushChair() {
    const g = this.g, cs = g.room.chairSlot;
    for (let n = 0; n < 30 && !cs.done; n++) {
      if (g.held) { this.hit('KeyE'); await this.f(20); }
      if (n % 3 === 2) {
        // cannot get behind it: walk up and spin it with E
        const p = this.G.chair.body.position;
        await this.approach({ x: p.x, z: p.z }, 0.8, 0.1);
        for (let i = 0; i < 4 && !cs.done; i++) { await this.aim(new THREE.Vector3(p.x, 0.7, p.z), 8); this.hit('KeyE'); await this.f(45); }
        if (cs.done) break;
      }
      const c = this.G.chair.body.position, a = Math.atan2(cs.pos.x - c.x, cs.pos.z - c.z);
      await this.approach({ x: c.x - Math.sin(a) * 0.7, z: c.z - Math.cos(a) * 0.7 }, 0, 0.05);
      const me = this.pos;
      this.face(Math.atan2(c.x - me.x, c.z - me.z));
      this.key('KeyW', true);
      for (let i = 0; i < 70 && !cs.done; i++) { const m = this.pos; this.face(Math.atan2(c.x - m.x, c.z - m.z)); await this.f(); }
      this.key('KeyW', false);
      await this.f(10);
    }
    this.note('chair tucked in: ' + cs.done);
  }
  /** short report: status, notes and a count of what went wrong */
  brief(from = 0) {
    const c: Record<string, number> = {};
    for (const t of this.tries as any[][]) { const k = String(t[1]) + ' <' + String(t[5]).slice(0, 34) + '>'; c[k] = (c[k] ?? 0) + 1; }
    return JSON.stringify(this.status()) + '\n' + this.log.slice(from).join('\n') + '\n' + Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => v + '× ' + k).join('\n') + '\nresult: ' + this.result;
  }
  status() {
    const g = this.g;
    return { state: g.state, t: +(g.time / 60).toFixed(1), clean: +g.cleanliness.toFixed(1), open: this.G.objectives.filter((o: any) => o.progress < 0.999).map((o: any) => o.name + ' ' + o.label), frames: this.frames, running: this.running, held: g.held?.name };
  }
  async play(diff: 'easy' | 'normal' | 'hard' = 'normal') {
    const g = this.g;
    if (this.running) return;
    this.running = true; this.log = []; this.skip.clear(); this.frames = 0;
    const was = g.audio.useTTS;
    g.audio.useTTS = false;
    g.buildWorld();
    g.startGame(diff, false, true);
    g.frozen = true;
    const t0 = performance.now();
    try {
      await this.f(60);
      await this.fps(true);
      const r = g.room;
      const isFan = (s: GrimeSurface) => r.fanGrimes.includes(s) || r.caseGrimes.includes(s);
      await this.tidy(['garbage']);
      await this.withTool('duster', () => [...r.caseGrimes, ...r.fanGrimes]);
      await this.boss();
      await this.withTool('duster', () => r.dustGrimes.filter((s) => !isFan(s)));
      await this.boss();
      await this.withTool('spray', () => r.monitorGrimes);
      await this.tidy(['dirty']);
      await this.openWardrobe();
      await this.tidy(['clean']);
      await this.tidy(['pc', 'gpu', 'mobo', 'chips', 'part']);
      await this.tidy(['laptop', 'screen', 'cable', 'handtool', 'ewaste']);
      await this.tidy(['desk', 'book', 'shoe', 'pillow']);
      await this.bed();
      await this.pushChair();
      await this.vacuum();
      this.skip.clear();
      for (let k = 0; k < 4 && !this.G.victoryDone; k++) {
        await this.boss();
        await this.tidy(['garbage', 'dirty', 'clean', 'pc', 'gpu', 'mobo', 'chips', 'part', 'laptop', 'screen', 'cable', 'handtool', 'ewaste', 'desk', 'book', 'shoe', 'pillow']);
        await this.withTool('duster', () => [...r.caseGrimes, ...r.fanGrimes, ...r.dustGrimes]);
        await this.withTool('spray', () => r.monitorGrimes);
        await this.bed(); await this.pushChair(); await this.vacuum();
        this.skip.clear();
      }
      for (let i = 0; i < 1600 && (g.state as string) !== 'victory'; i++) await this.f();
      this.result = `state ${g.state}, ${g.cleanliness.toFixed(1)}% after ${(g.time / 60).toFixed(1)} min of play`;
    } catch (e) { this.result = 'bot error: ' + ((e as Error).stack ?? e); }
    this.note(this.result + ` (${((performance.now() - t0) / 1000).toFixed(0)} s real)`);
    g.audio.useTTS = was;
    this.running = false;
  }
}
