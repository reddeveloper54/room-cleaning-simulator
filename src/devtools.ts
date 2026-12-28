import * as THREE from 'three';
import type { Game } from './game';
import { Bot } from './qabot';
import { PRESETS, type Preset } from './quality';

/** QA helpers, loaded only by the dev server (window.qa). */
export function installDevtools(g: Game) {
  const save = (dir: string, name: string, body: BodyInit) => fetch(`/__save/${dir}/${name}`, { method: 'POST', body });
  const qa = {
    g,
    bot: new Bot(g),
    save,
    /** start a mode without the intro, frozen for inspection */
    async start(sandbox = true) {
      g.buildWorld();
      g.startGame('normal', sandbox, true);
      g.debugStep(90);
      g.noRender = true;
      g.frozen = true;
    },
    /** render from a fixed camera at an exact size and store it in qa/<name>.jpg */
    async shot(name: string, p: number[] | null, t?: number[], fov = 62, w = 1280, h = 720) {
      const r = g.renderer, pr = r.getPixelRatio();
      const cam = g.camera, old = [cam.fov, cam.aspect];
      r.setPixelRatio(1); r.setSize(w, h, false); g.composer.setPixelRatio(1); g.composer.setSize(w, h);
      cam.fov = fov; cam.aspect = w / h; cam.updateProjectionMatrix();
      if (p) { cam.position.fromArray(p); cam.lookAt(new THREE.Vector3().fromArray(t!)); }
      cam.updateMatrixWorld();
      (g.room.frameNo += 2, g.composer.render(0.016));
      const blob: Blob = await new Promise((res) => r.domElement.toBlob((b) => res(b!), 'image/jpeg', 0.9));
      await save('qa', name + '.jpg', blob);
      cam.fov = old[0]; cam.aspect = old[1]; cam.updateProjectionMatrix();
      r.setPixelRatio(pr); r.setSize(innerWidth, innerHeight); g.composer.setPixelRatio(pr); g.composer.setSize(innerWidth, innerHeight);
      return blob.size;
    },
    /** many renders on one sheet: [position, target, fov?][] (or functions called before each shot) */
    async sheet(name: string, shots: (() => [number[] | null, number[]?, number?])[], cols = 3, w = 640, h = 400) {
      const c = document.createElement('canvas'), x = c.getContext('2d')!;
      c.width = cols * w; c.height = Math.ceil(shots.length / cols) * h;
      const r = g.renderer, pr = r.getPixelRatio(), cam = g.camera, old = [cam.fov, cam.aspect];
      r.setPixelRatio(1); r.setSize(w, h, false); g.composer.setPixelRatio(1); g.composer.setSize(w, h);
      for (let i = 0; i < shots.length; i++) {
        const [p, t, fov = 55] = shots[i]();
        cam.fov = fov; cam.aspect = w / h; cam.updateProjectionMatrix();
        if (p) { cam.position.fromArray(p); cam.lookAt(new THREE.Vector3().fromArray(t!)); }
        cam.updateMatrixWorld();
        (g.room.frameNo += 2, g.composer.render(0.016));
        x.drawImage(r.domElement, (i % cols) * w, Math.floor(i / cols) * h);
      }
      cam.fov = old[0]; cam.aspect = old[1]; cam.updateProjectionMatrix();
      r.setPixelRatio(pr); r.setSize(innerWidth, innerHeight); g.composer.setPixelRatio(pr); g.composer.setSize(innerWidth, innerHeight);
      const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.88));
      await save('qa', name + '.jpg', blob);
      return blob.size;
    },
    /**
     * Measured cost of complete frames (game logic + every render pass), waiting for the GPU after each one with a
     * 1-pixel readback. Independent of the screen refresh; 1000 / ms = the frame rate this machine could reach.
     */
    async bench(presets: string[], sizes: [number, number][] = [[1920, 1080], [2560, 1440]], n = 90) {
      const r = g.renderer, gl = r.getContext(), px = new Uint8Array(4), out: string[] = [];
      const G = g as any, cam = g.camera;
      for (const p of presets) {
        g.hud.settings.preset = p as never;
        g.hud.settings.bloom = PRESETS[p as Preset].bloom; g.hud.settings.ao = PRESETS[p as Preset].ao; // same as choosing it in the menu
        G.applyPreset(p);
        await new Promise((res) => setTimeout(res, 2500)); // textures
        g.buildWorld(); g.startGame('normal', false, true); g.frozen = true;
        r.info.autoReset = false;
        const pr = Math.min(devicePixelRatio, (G.Q as { pixelRatio: number }).pixelRatio);
        for (const [w, h] of sizes) {
          r.setPixelRatio(pr); r.setSize(w, h, false); g.composer.setPixelRatio(pr); g.composer.setSize(w, h);
          cam.aspect = w / h; cam.updateProjectionMatrix();
          const T: number[] = [], C: number[] = [];
          g.noRender = false;
          for (let i = -25; i < n; i++) {
            g.yaw = (i / n) * Math.PI * 2; // one full look around the room
            r.info.reset();
            const t0 = performance.now();
            G.frame(1 / 60);
            const t1 = performance.now();
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            if (i >= 0) { T.push(performance.now() - t0); C.push(t1 - t0); }
          }
          g.noRender = true;
          T.sort((a, b) => a - b); C.sort((a, b) => a - b);
          const avg = T.reduce((a, b) => a + b, 0) / n;
          out.push(`${p} ${w}x${h}@${pr}: avg ${avg.toFixed(1)} ms (${(1000 / avg).toFixed(0)} fps), slowest 5% ${T[Math.floor(n * 0.95)].toFixed(1)} ms, script ${C[n >> 1].toFixed(1)} ms, calls ${r.info.render.calls}, triangles ${(r.info.render.triangles / 1e6).toFixed(1)}M`);
          await new Promise((res) => setTimeout(res, 0));
        }
      }
      r.info.autoReset = true;
      return out;
    },
    /** run the opening scene on a fixed clock and collect frames at the given times (seconds) */
    async intro(name: string, times: number[], cols = 4, w = 480, h = 270, step = 1 / 30) {
      g.frozen = true; g.noRender = true;
      if (!g.intro || g.intro.t > times[0]) {
        g.audio.init();
        (g.hud as unknown as { onStart: (d: string, s: boolean) => void }).onStart('normal', true);
        for (let i = 0; i < 200 && !g.intro; i++) await new Promise((r) => setTimeout(r, 50));
      }
      const c = document.createElement('canvas'), x = c.getContext('2d')!;
      c.width = cols * w; c.height = Math.ceil(times.length / cols) * h;
      const r = g.renderer, pr = r.getPixelRatio(), cam = g.camera;
      r.setPixelRatio(1); r.setSize(w, h, false); g.composer.setPixelRatio(1); g.composer.setSize(w, h);
      const G = g as unknown as { frame(dt: number): void; probeDirty: number };
      let i = 0;
      for (const T of times) {
        while (g.intro && g.intro.t < T) { g.noRender = true; G.frame(step); }
        cam.aspect = w / h; cam.updateProjectionMatrix();
        (g.room.frameNo += 2, g.composer.render(0.016));
        const X = (i % cols) * w, Y = Math.floor(i / cols) * h;
        x.drawImage(r.domElement, X, Y);
        x.fillStyle = '#ff0'; x.font = '16px sans-serif'; x.fillText(T.toFixed(1) + '  ' + (document.querySelector('#caption.show')?.textContent ?? ''), X + 6, Y + 18);
        i++;
      }
      cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
      r.setPixelRatio(pr); r.setSize(innerWidth, innerHeight); g.composer.setPixelRatio(pr); g.composer.setSize(innerWidth, innerHeight);
      const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.88));
      await save('qa', name + '.jpg', blob);
      return { size: blob.size, t: g.intro?.t, state: g.state };
    },
    /** touch every tech item, drop it in front of its storage and let the game sort it */
    storeAll(clean = true) {
      const G = g as unknown as { trySnap(i: unknown, r: number): boolean; updateZones(dt: number): void; storeInCrate(i: unknown, k: string): void };
      const left: string[] = [];
      for (const it of g.items) {
        if (it.done || !['gpu', 'mobo', 'chips', 'part', 'pc', 'laptop', 'screen', 'cable', 'handtool', 'ewaste'].includes(it.category)) continue;
        it.touched = true;
        if (clean) for (const q of it.grimes) { for (let k = 0; k < 40 && q.clean < 0.99; k++) for (let a = 0; a < 25; a++) { const p = q.mesh.localToWorld(new THREE.Vector3(((a % 5) / 4 - 0.5) * q.width, (Math.floor(a / 5) / 4 - 0.5) * q.height, 0)); q.cleanAt(p, 0.14, 1); q.update(0.2); } }
        if (it.category === 'cable' || it.category === 'ewaste') { G.storeInCrate(it, it.category); continue; }
        const slot = g.room.techSlots.find((s) => !s.filled && s.accepts === it.kind && (s.variant ?? it.variant) === it.variant) ?? g.room.techSlots.find((s) => !s.filled && s.accepts === it.kind);
        if (!slot) { left.push(it.name + ': no slot'); continue; }
        it.body.position.set(slot.pos.x, slot.pos.y, slot.pos.z + (slot.pos.z < 0 ? 0.4 : -0.4));
        it.mesh.position.copy(it.body.position as unknown as THREE.Vector3);
        if (!G.trySnap(it, 0.65)) left.push(it.name + ' refused');
      }
      g.debugStep(60);
      return left;
    },
    /** The player picks up the first item matching kind/variant and we look at him from the front-right */
    hold(kind: string, variant = 0, side = 0.55): [number[], number[], number] {
      const G = g as unknown as { body: { position: { set(x: number, y: number, z: number): void } }; pickUp(i: unknown): void; release(i: unknown, v: THREE.Vector3): void };
      if (g.held) { const h = g.held; G.release(h, new THREE.Vector3()); h.body.position.set(2.5, 1, -0.9 + Math.random()); }
      G.body.position.set(-1.35, 0.3, 0.9);
      g.facing = g.yaw = 0.0;
      const it = g.items.find((i) => i.kind === kind && i.variant === variant && !i.done);
      if (!it) throw new Error('no ' + kind);
      G.pickUp(it);
      g.debugStep(45);
      return [[-1.35 + Math.sin(side) * 1.55, 1.3, 0.9 + Math.cos(side) * 1.55], [-1.35, 1.12, 1.0], 48];
    },
    async room() {
      await qa.shot('r1', [3.0, 1.75, 1.6], [-1.6, 0.55, -1.2]);
      await qa.shot('r2', [-3.2, 1.7, 2.1], [1.6, 0.7, -1.4]);
      await qa.shot('r3', [-1.0, 1.6, -1.9], [1.4, 0.7, 1.8]);
      return 'ok';
    },
  };
  (window as unknown as { qa: typeof qa }).qa = qa;
}
