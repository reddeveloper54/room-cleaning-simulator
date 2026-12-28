/**
 * Everything the game downloads goes through here: relative URLs (works on any domain or sub-folder), byte progress for the
 * loading screen, retries for flaky connections, and transparent gunzip (models ship compressed as .glbz in the release).
 */
declare const __SIZES__: Record<string, number>;
declare const __BUILD__: string;

const RELEASE = import.meta.env.PROD;
const expected = new Map<string, number>(), got = new Map<string, number>();
let listener: ((fraction: number, loaded: number, total: number) => void) | null = null;
export const onProgress = (f: typeof listener) => { listener = f; };
const real = (path: string) => (RELEASE ? path.replace(/\.glb$/, '.glbz') : path);
const url = (path: string) => `${import.meta.env.BASE_URL}${real(path)}${RELEASE ? '?v=' + __BUILD__ : ''}`;

/**
 * Voice clips are optional: some are not part of the public repository (see ASSETS.md). Only clips that were present when the
 * game was built are requested; the scene plays silently, with subtitles, where one is missing.
 */
export const has = (clips: string[]) => clips.filter((n) => `audio/${n}.wav` in __SIZES__);
/** announce files before loading them, so the percentage never jumps back */
export function expect(paths: string[]) { for (const p of paths) if (!expected.has(p)) expected.set(p, __SIZES__[real(p)] ?? 100_000); }
function report() {
  let a = 0, b = 0;
  for (const [p, n] of expected) { b += n; a += Math.min(n, got.get(p) ?? 0); }
  listener?.(b ? a / b : 0, a, b);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function once(path: string): Promise<ArrayBuffer> {
  const r = await fetch(url(path));
  if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`${path}: HTTP ${r.status}`);
  if (!r.body) return r.arrayBuffer();
  const reader = r.body.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got.set(path, (n += value.length));
    report();
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}

const early = new Map<string, Promise<ArrayBuffer>>();
async function load(path: string): Promise<ArrayBuffer> {
  expect([path]);
  let buf: ArrayBuffer | null = null;
  for (let i = 0; !buf; i++) {
    try { buf = await once(path); } catch (e) { if (i >= 3) throw e; await wait(600 * 2 ** i); }
  }
  got.set(path, expected.get(path)!);
  report();
  const h = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  return h[0] === 0x1f && h[1] === 0x8b ? new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : buf;
}
/** download now, use later (the audio system can only decode after the first click) */
export function prefetch(paths: string[]) {
  expect(paths);
  return Promise.all(paths.map((p) => { const j = load(p); early.set(p, j); return j.catch(() => undefined); }));
}
export function getBuffer(path: string): Promise<ArrayBuffer> {
  const e = early.get(path);
  if (!e) return load(path);
  early.delete(path);
  return e;
}
