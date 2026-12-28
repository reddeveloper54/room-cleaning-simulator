import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const ROOT = import.meta.dirname, PUB = path.join(ROOT, 'public');
const LIMIT = 25 * 1024 * 1024; // Cloudflare Pages: 25 MiB per file

/**
 * The only files that may leave this computer. Nothing is copied wholesale: a photo, a backup or a render dropped into
 * public/ by accident is not published, and an unexpected file there stops the build.
 */
const ALLOWED = [/^models\/(player|tata|props|electronics|clutter)\.glb$/, /^tex\/\w+\.webp$/, /^audio\/(\w+\.wav|visemes\.json)$/,
  /^(favicon\.svg|favicon\.ico|icon-180\.png|icon-512\.png|cover\.webp|compat\.js|404\.html|_headers|THIRD_PARTY_LICENSES\.txt|site\.webmanifest)$/];
const LOCAL_ONLY = /^models\/\w+_clips\.json$/; // written by the Blender exporter, not needed at runtime
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(PUB, path.join(d, e.name)).replaceAll('\\', '/')]));

function collect(release: boolean) {
  const files = new Map<string, Buffer | null>(), sizes: Record<string, number> = {}, hash = crypto.createHash('sha256');
  for (const f of walk(PUB).sort()) {
    if (LOCAL_ONLY.test(f)) continue;
    if (!ALLOWED.some((r) => r.test(f))) { if (release) throw new Error(`public/${f} is not on the release list (vite.config.ts)`); continue; }
    if (!release) { sizes[f] = fs.statSync(path.join(PUB, f)).size; continue; }
    let name = f, data = fs.readFileSync(path.join(PUB, f));
    if (f.endsWith('.glb')) { name += 'z'; data = zlib.gzipSync(data, { level: 9 }); } // lossless, about half the size
    files.set(name, data);
    hash.update(name).update(data);
    if (/^(models|tex|audio)\//.test(name)) sizes[name] = data.length;
  }
  return { files, sizes, build: hash.digest('hex').slice(0, 10) };
}

const release = (files: Map<string, Buffer | null>) => ({
  name: 'release-files',
  apply: 'build' as const,
  generateBundle(this: { emitFile: (f: object) => void }) { for (const [fileName, source] of files) this.emitFile({ type: 'asset', fileName, source: source! }); },
  writeBundle(o: { dir?: string }, bundle: Record<string, unknown>) {
    for (const f of Object.keys(bundle)) { const n = fs.statSync(path.join(o.dir!, f)).size; if (n > LIMIT) throw new Error(`${f} is ${(n / 1048576).toFixed(1)} MiB, over the 25 MiB limit`); }
  },
});

/** Development only (never part of the build): lets the game page write QA renders and bake exports into fixed folders. */
const devSave = {
  name: 'dev-save',
  apply: 'serve' as const,
  configureServer(server: any) {
    server.middlewares.use('/__save', (req: any, res: any) => {
      const m = /^\/(qa|bake)\/([\w-]+\.(?:jpg|png|webp|glb|json))$/.exec(req.url || '');
      const local = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(req.headers.host || '') && (!req.headers.origin || req.headers.origin === 'http://' + req.headers.host);
      if (req.method !== 'POST' || !m || !local) { res.statusCode = 400; return res.end('no'); }
      const dir = path.join(server.config.root, m[1] === 'qa' ? 'qa' : 'blender/bake');
      const parts: Buffer[] = [];
      req.on('data', (d: Buffer) => parts.push(d)).on('end', () => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, m[2]), Buffer.concat(parts));
        res.end('ok');
      });
    });
  },
};

export default defineConfig(({ command }) => {
  const c = collect(command === 'build');
  return {
    base: './', // relative URLs: works on *.pages.dev, a custom domain or a sub-folder
    define: { __SIZES__: JSON.stringify(c.sizes), __BUILD__: JSON.stringify(c.build) },
    plugins: [devSave, release(c.files)],
    server: { port: 5173, host: 'localhost', watch: { ignored: ['**/qa/**', '**/blender/**', '**/assets_src/**', '**/backup*/**', '**/PUBLIC_RELEASE/**'] } },
    build: { outDir: 'PUBLIC_RELEASE', emptyOutDir: true, copyPublicDir: false, sourcemap: false, chunkSizeWarningLimit: 2000, target: 'es2022' },
  };
});
