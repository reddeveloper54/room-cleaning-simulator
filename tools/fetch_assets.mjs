// Downloads the CC0 source assets (Poly Haven, ambientCG) into assets_src/. Safe to re-run: existing files are skipped.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const UA = { 'User-Agent': 'cc0-texture-fetch/1.0' };
const OUT = 'assets_src';
const TEX = { // id: resolution
  wood_floor_worn: '4k', painted_plaster_wall: '2k', beige_wall_001: '2k', wood_table_001: '2k', oak_veneer_01: '2k',
  white_maple_veneer: '2k', american_walnut_veneer: '2k', velour_velvet: '1k', rough_linen: '1k', cotton_jersey: '1k',
  waffle_pique_cotton: '1k', knitted_fleece: '1k', caban: '1k', jersey_melange: '1k', denim_fabric_03: '1k',
  poly_wool_herringbone: '1k', quatrefoil_jacquard_fabric: '1k', dirty_carpet: '2k', fabric_leather_02: '1k', long_white_tiles: '2k', terry_cloth: '1k',
};
const MODELS = ['television_02', 'classic_laptop', 'gaming_console', 'cardboard_box_01', 'desk_lamp_arm_01', 'screwdriver', 'flathead_screwdriver',
  'pliers', 'circuit_board', 'retro_multimeter', 'metal_tool_chest', 'metal_toolbox', 'steel_frame_shelves_01', 'plastic_crate_02', 'plastic_crate_03', 'trashbag',
  'rubber_duck_toy', 'wall_clock', 'boombox', 'adjustable_wrench', 'stationery_supplies'];
const ACG = ['Metal009_1K-JPG', 'Metal048A_1K-JPG', 'Plastic013A_1K-JPG', 'Plastic010_1K-JPG', 'Cardboard004_1K-JPG', 'Fingerprints002_1K-JPG', 'Fingerprints009_1K-JPG',
  'Smear002_1K-JPG', 'Smear006_1K-JPG', 'SurfaceImperfections014_1K-JPG', 'SurfaceImperfections015_1K-JPG', 'SurfaceImperfections003_1K-JPG', 'Scratches003_1K-JPG', 'DayEnvironmentHDRI046_4K'];
const manifest = [];
const ok = (p) => fs.existsSync(p) && fs.statSync(p).size > 0;
async function get(url, file, md5) {
  if (!/^https:\/\/(dl\.polyhaven\.org|ambientcg\.com)\//.test(url)) throw new Error('unexpected host ' + url);
  if (ok(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(r.status + ' ' + url);
  const b = Buffer.from(await r.arrayBuffer());
  if (md5 && crypto.createHash('md5').update(b).digest('hex') !== md5) throw new Error('checksum ' + url);
  fs.writeFileSync(file, b);
}
const inside = (dir, rel) => { const p = path.resolve(dir, rel); if (!p.startsWith(path.resolve(dir) + path.sep)) throw new Error('bad path ' + rel); return p; };
const files = async (id) => (await fetch('https://api.polyhaven.com/files/' + id, { headers: UA })).json();
const jobs = [];
for (const [id, res] of Object.entries(TEX)) jobs.push(async () => {
  const f = await files(id), dir = path.join(OUT, 'textures', id);
  for (const [out, keys] of [['diff', ['Diffuse', 'diff', 'col_01', 'col_1']], ['nor', ['nor_gl']], ['arm', ['arm']]]) {
    const k = keys.find((x) => f[x]);
    if (!k) { console.log('  missing', id, out, Object.keys(f).join(',')); continue; }
    const e = (f[k][out === 'diff' ? res : res === '4k' ? '2k' : res]).jpg;
    await get(e.url, path.join(dir, out + '.jpg'), e.md5);
  }
  manifest.push({ id, type: 'texture', license: 'CC0', source: 'https://polyhaven.com/a/' + id });
});
for (const id of MODELS) jobs.push(async () => {
  const f = await files(id), g = f.gltf['1k'].gltf, dir = path.join(OUT, 'models', id);
  await get(g.url, path.join(dir, id + '.gltf'), g.md5);
  for (const [rel, e] of Object.entries(g.include)) await get(e.url, inside(dir, rel), e.md5);
  manifest.push({ id, type: 'model', license: 'CC0', source: 'https://polyhaven.com/a/' + id });
});
for (const n of ACG) jobs.push(async () => {
  await get(`https://ambientcg.com/get?file=${n}.zip`, path.join(OUT, 'ambientcg', n + '.zip'));
  manifest.push({ id: n, type: 'ambientcg', license: 'CC0', source: 'https://ambientcg.com/a/' + n.split('_')[0] });
});
let i = 0, bad = 0;
await Promise.all(Array.from({ length: 5 }, async () => { while (i < jobs.length) { const n = i++; try { await jobs[n](); } catch (e) { bad++; console.log('FAIL', e.message); } } }));
manifest.sort((a, b) => (a.type + a.id).localeCompare(b.type + b.id));
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log('done', manifest.length, 'failed', bad);
