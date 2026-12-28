// Dev-only: draws the PCB / sticker artwork used by blender/scripts/40_build_electronics.py. Run from the page: (await import('/tools/label_art.js')).make(qa.save)
let seed = 11;
const R = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
const RI = (a, b) => Math.floor(R(a, b + 1));
const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };

// mode 'c' colour, 'm' (metal mask: gold pads = white)
function pcb(x, w, h, o, mode) {
  const col = (c, m) => (mode === 'c' ? c : m ? '#fff' : '#000');
  x.save(); x.beginPath(); x.rect(0, 0, w, h); x.clip();
  x.fillStyle = col(o.base); x.fillRect(0, 0, w, h);
  // copper pours under the solder mask, then bundles of traces with 45 degree bends
  for (let i = 0; i < 40; i++) { x.fillStyle = col(o.pour); x.globalAlpha = 0.5; const a = R(0, w), b = R(0, h), c = R(30, 200), d = R(30, 160); x.beginPath(); x.moveTo(a + 14, b); x.lineTo(a + c, b); x.lineTo(a + c, b + d - 14); x.lineTo(a + c - 14, b + d); x.lineTo(a, b + d); x.lineTo(a, b + 14); x.fill(); }
  x.globalAlpha = 1; x.lineCap = 'round'; x.lineJoin = 'round';
  for (let i = 0; i < (w * h) / 7000; i++) {
    const n = RI(2, 11), sp = R(3.2, 5); let px = R(0, w), py = R(0, h), dir = RI(0, 7);
    const pts = [[px, py]];
    for (let k = 0; k < RI(2, 5); k++) { const l = R(24, 150); px += Math.cos((dir * Math.PI) / 4) * l; py += Math.sin((dir * Math.PI) / 4) * l; pts.push([px, py]); dir += R() < 0.5 ? 1 : -1; }
    const d0 = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]) + Math.PI / 2;
    x.strokeStyle = col(R() < 0.75 ? o.trace : o.trace2); x.lineWidth = R(1.1, 1.8);
    for (let j = 0; j < n; j++) { const ox = Math.cos(d0) * j * sp, oy = Math.sin(d0) * j * sp; x.beginPath(); pts.forEach(([a, b], q) => (q ? x.lineTo(a + ox, b + oy) : x.moveTo(a + ox, b + oy))); x.stroke(); }
  }
  for (let i = 0; i < (w * h) / 1500; i++) { const a = R(0, w), b = R(0, h); x.fillStyle = col(o.trace2, 1); x.beginPath(); x.arc(a, b, 2.1, 0, 7); x.fill(); x.fillStyle = col('#0a0a0a'); x.beginPath(); x.arc(a, b, 0.9, 0, 7); x.fill(); }
  // SMD parts: pads + bodies + silkscreen designators
  for (let i = 0; i < (w * h) / 2100; i++) {
    const a = R(4, w - 16), b = R(4, h - 16), v = R() < 0.5, L = R(5, 9), W2 = L * 0.5; x.save(); x.translate(a, b); if (v) x.rotate(Math.PI / 2);
    x.fillStyle = col('#c9c6be', 1); x.fillRect(0, 0, L, W2); x.fillStyle = col(R() < 0.5 ? '#6b5236' : '#17171a'); x.fillRect(L * 0.24, 0, L * 0.52, W2); x.restore();
    if (R() < 0.35) { x.fillStyle = col(o.silk); x.font = '6px Arial'; x.fillText('CRQLU'[RI(0, 4)] + RI(10, 899), a + 1, b - 2); }
  }
  for (let i = 0; i < (w * h) / 42000; i++) { // ICs with legs
    const a = R(10, w - 70), b = R(10, h - 70), s = R(16, 44), t = s * R(0.7, 1); x.fillStyle = col('#c9c6be', 1); for (let k = 3; k < s - 2; k += 4) { x.fillRect(a + k, b - 4, 2, t + 8); }
    x.fillStyle = col('#101012'); x.fillRect(a, b, s, t); x.fillStyle = col('#77777a'); x.font = '5px Arial'; x.fillText('KVX' + RI(100, 999), a + 3, b + t / 2); x.strokeStyle = col(o.silk); x.lineWidth = 0.8; x.strokeRect(a - 6, b - 6, s + 12, t + 12);
  }
  x.restore();
}
function sticker(x, X, Y, w, h, bg, draw) { x.save(); x.translate(X, Y); x.beginPath(); x.rect(0, 0, w, h); x.clip(); x.fillStyle = bg; x.fillRect(0, 0, w, h); draw(x, w, h); x.restore(); }
const T = (x, s, a, b, f, c = '#fff', al = 'left') => { x.font = f; x.fillStyle = c; x.textAlign = al; x.fillText(s, a, b); };
const bars = (x, a, b, w, h) => { x.fillStyle = '#fff'; x.fillRect(a - 4, b - 3, w + 8, h + 6); x.fillStyle = '#000'; for (let k = 0; k < w; k += R(2, 6)) x.fillRect(a + k, b, R(1, 3), h); };
const qr = (x, a, b, s) => { x.fillStyle = '#fff'; x.fillRect(a, b, s, s); x.fillStyle = '#111'; const n = 21, q = s / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (R() < 0.48) x.fillRect(a + i * q, b + j * q, q + 0.3, q + 0.3); };

export async function make(save) {
  const out = async (c, n) => save('bake', n, await new Promise((r) => c.toBlob(r, 'image/png')));
  for (const mode of ['c', 'm']) {
    seed = 11;
    const [c, x] = cv(2048, 2048); x.fillStyle = '#000'; x.fillRect(0, 0, 2048, 2048);
    const at = (a, b, f) => { x.save(); x.translate(a, b); f(); x.restore(); };
    const K = { base: '#0d0e11', pour: '#14161b', trace: '#1c2027', trace2: '#2a2f38', silk: '#c9ccd2' }, G = { base: '#0c4526', pour: '#0f5a31', trace: '#17693c', trace2: '#7fa06a', silk: '#e4ecd9' }, B = { base: '#0b2350', pour: '#0f2f69', trace: '#1a4186', trace2: '#8896b8', silk: '#dfe6f5' };
    at(0, 0, () => { pcb(x, 960, 1200, K, mode); if (mode === 'c') { T(x, 'KORVAX', 40, 1130, 'italic 900 64px Arial', '#dfe3ea'); T(x, 'X790 BERSERK WIFI', 42, 1165, 'bold 26px Arial', '#8b919c'); } });
    at(960, 0, () => { pcb(x, 960, 960, G, mode); if (mode === 'c') T(x, 'PENTATRON P5-133  REV 2.1', 40, 930, 'bold 26px Arial', '#e4ecd9'); });
    at(960, 960, () => pcb(x, 1088, 420, B, mode));
    at(0, 1200, () => pcb(x, 960, 300, G, mode));
    // gold edge connector strip 0,1500 960x40  and LGA pad field 960,1380 300x300
    x.fillStyle = mode === 'c' ? '#0d3a22' : '#000'; x.fillRect(0, 1500, 960, 48); for (let i = 0; i < 80; i++) { x.fillStyle = mode === 'c' ? '#d3a63f' : '#fff'; x.fillRect(i * 12 + 1.5, 1500, 9, 48); }
    x.fillStyle = mode === 'c' ? '#164b2e' : '#000'; x.fillRect(960, 1380, 300, 300); for (let i = 0; i < 34; i++) for (let j = 0; j < 34; j++) if (!(i > 11 && i < 22 && j > 11 && j < 22)) { x.fillStyle = mode === 'c' ? '#d8b04a' : '#fff'; x.beginPath(); x.arc(966 + i * 8.7, 1386 + j * 8.7, 3.1, 0, 7); x.fill(); }
    await out(c, `pcb_${mode}.png`);
  }
  seed = 5; const [c, x] = cv(2048, 2048); x.fillStyle = '#222'; x.fillRect(0, 0, 2048, 2048);
  sticker(x, 0, 0, 640, 440, '#101114', (x, w, h) => { // PSU
    x.fillStyle = '#d9a400'; x.fillRect(0, 0, w, 74); T(x, 'THUNDERBRICK 850W', 20, 52, 'italic 900 44px Arial', '#111'); T(x, '80+ GOLD-ISH', w - 16, 104, 'bold 20px Arial', '#d9a400', 'right');
    const rows = [['AC INPUT', '230V~ 10A 50Hz'], ['+3.3V', '20A'], ['+5V', '20A'], ['+12V', '70.8A'], ['-12V', '0.3A'], ['+5Vsb', '3A']]; rows.forEach((r, i) => { x.strokeStyle = '#777'; x.strokeRect(20, 124 + i * 38, 400, 38); T(x, r[0], 32, 151 + i * 38, 'bold 21px Arial'); T(x, r[1], 230, 151 + i * 38, '21px Arial'); });
    bars(x, 450, 130, 165, 60); T(x, 'S/N 0847-SOCK', 450, 220, '15px Arial', '#ccc'); T(x, '⚠ NU DESCHIDE!', 450, 270, 'bold 20px Arial', '#ffcc00'); T(x, 'Tata știe.', 450, 300, 'italic 17px Arial', '#bbb'); T(x, 'CE  FCC  RoHS', 450, 344, 'bold 20px Arial', '#bbb'); });
  sticker(x, 640, 0, 420, 560, '#e9eaec', (x, w) => { // HDD
    x.fillStyle = '#12579c'; x.fillRect(0, 0, w, 90); T(x, 'SPINMASTER', 20, 62, 'italic 900 50px Arial'); T(x, '2.0 TB', 24, 170, '900 60px Arial', '#111'); T(x, 'SATA 6Gb/s · 7200 RPM', 24, 206, '21px Arial', '#333'); bars(x, 26, 240, 360, 50); T(x, 'MDL: SM2000-HOMEWORK', 24, 326, '19px Arial', '#222'); T(x, 'DATE: 03/2014   REV A', 24, 352, '19px Arial', '#222'); qr(x, 280, 390, 120); T(x, 'Do not cover this hole', 24, 420, '15px Arial', '#444'); T(x, '5V 0.75A  12V 0.55A', 24, 446, '15px Arial', '#444'); });
  sticker(x, 1060, 0, 480, 330, '#0e0f12', (x, w, h) => { const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#7b0f2b'); g.addColorStop(1, '#1a1026'); x.fillStyle = g; x.beginPath(); x.moveTo(0, h); x.lineTo(w * 0.55, 0); x.lineTo(w, 0); x.lineTo(w, h); x.fill(); T(x, 'NEBULA', 26, 80, 'italic 900 62px Arial'); T(x, 'EVO SSD', 28, 130, '700 34px Arial', '#ddd'); T(x, '1TB', w - 26, h - 30, '900 84px Arial', '#fff', 'right'); });
  sticker(x, 1540, 0, 508, 508, '#0c0c0f', (x, w) => { // fan hub / round logos
    for (const [cx, cy, a, t, s] of [[127, 127, '#c4122f', 'VOLTIX', 'RTZ'], [381, 127, '#0e7c86', 'KORVAX', 'AIR'], [127, 381, '#b8bcc4', 'SILENT', '120mm'], [381, 381, '#d9a400', 'THUNDER', '850W']]) { x.fillStyle = '#17181c'; x.beginPath(); x.arc(cx, cy, 124, 0, 7); x.fill(); x.lineWidth = 10; x.strokeStyle = a; x.beginPath(); x.arc(cx, cy, 108, 0.4, 5.2); x.stroke(); T(x, t, cx, cy + 8, 'italic 900 42px Arial', '#fff', 'center'); T(x, s, cx, cy + 46, 'bold 26px Arial', a, 'center'); } });
  sticker(x, 0, 440, 640, 200, '#17181c', (x, w, h) => { T(x, 'VOLTIX', 24, 92, 'italic 900 84px Arial'); T(x, 'RTZ 5080 TITAN SLAYER', 26, 134, '700 33px Arial', '#c4122f'); T(x, 'GRAPHICS CARD', 26, 172, '600 24px Arial', '#777'); x.fillStyle = '#c4122f'; x.fillRect(w - 90, 0, 18, h); x.fillRect(w - 60, 0, 8, h); });
  sticker(x, 0, 640, 700, 520, '#141219', (x, w, h) => { // retail box front
    const g = x.createRadialGradient(w * 0.68, h * 0.5, 10, w * 0.68, h * 0.5, 360); g.addColorStop(0, '#d1224a'); g.addColorStop(0.5, '#4b1236'); g.addColorStop(1, '#141219'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = 'rgba(255,255,255,.16)'; for (let i = 0; i < 22; i++) { x.beginPath(); x.arc(w * 0.72, h * 0.5, 40 + i * 14, i, i + 2.2); x.lineWidth = 5; x.stroke(); }
    T(x, 'VOLTIX', 30, 96, 'italic 900 84px Arial'); T(x, 'RTZ 5080', 32, 160, '900 52px Arial', '#ff5571'); T(x, 'TITAN SLAYER · 16GB', 34, 200, '700 27px Arial', '#eee'); T(x, 'Mai scump decât mașina.', 34, h - 30, 'italic 22px Arial', '#ccc'); x.fillStyle = '#e9e9ea'; x.fillRect(w - 180, h - 70, 160, 50); T(x, '4K·RAY', w - 100, h - 34, '900 30px Arial', '#111', 'center'); });
  sticker(x, 700, 640, 420, 300, '#c3c6ca', (x, w) => { T(x, 'KORVAX®', w / 2, 74, '700 46px Arial', '#5d6066', 'center'); T(x, 'CORE™ K9-14900KVX', w / 2, 122, '600 30px Arial', '#5d6066', 'center'); T(x, 'SRMN7 3.20GHZ', w / 2, 164, '600 28px Arial', '#5d6066', 'center'); T(x, 'X349L847 ⓔ4', w / 2, 204, '600 28px Arial', '#5d6066', 'center'); x.fillStyle = '#5d6066'; x.fillRect(30, 236, 46, 40); });
  sticker(x, 1120, 510, 560, 150, '#f0f0ee', (x, w) => { T(x, 'HYPERSTICK 16GB 2Rx8 PC5-6000', 14, 40, 'bold 25px Arial', '#111'); bars(x, 16, 62, 300, 34); T(x, 'KVX-DDR5-RGB   1.35V', 14, 130, '19px Arial', '#333'); qr(x, w - 104, 30, 90); });
  sticker(x, 1120, 660, 700, 440, '#d8d2c0', (x, w) => { T(x, 'OfficePro 2003', 30, 74, 'bold 54px Georgia', '#33405f'); T(x, 'PENTATRON 4 INSIDE', 32, 122, 'bold 28px Arial', '#8b2a2a'); x.fillStyle = '#2f5fa8'; x.fillRect(470, 150, 200, 200); T(x, 'pencil', 570, 235, 'italic 900 44px Arial', '#fff', 'center'); T(x, 'inside™', 570, 275, 'italic 700 30px Arial', '#fff', 'center'); T(x, 'Proprietate privată', 32, 200, '27px "Segoe Print", cursive', '#222'); T(x, 'NU ATINGE !!!', 32, 250, 'bold 32px "Segoe Print", cursive', '#a11'); });
  sticker(x, 0, 1160, 1000, 420, '#0a0a0c', (x, w, h) => { // desktop wallpaper for laptops
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#102a4c'); g.addColorStop(0.55, '#274b74'); g.addColorStop(1, '#a8655a'); x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#0c1a2c'; x.beginPath(); x.moveTo(0, h); for (let i = 0; i <= 20; i++) x.lineTo((i * w) / 20, h - 70 - Math.abs(Math.sin(i * 1.3)) * 110); x.lineTo(w, h); x.fill();
    x.fillStyle = 'rgba(15,17,22,.93)'; x.fillRect(150, 40, 560, 290); x.fillStyle = '#2a2d35'; x.fillRect(150, 40, 560, 26); T(x, 'cum_repar_un_pc.txt — Editor', 164, 59, '15px Arial', '#ccc'); ['1. Desfă tot.', '2. Uită unde merg șuruburile.', '3. Rămâi cu 7 șuruburi în plus.', '4. Merge? Nu atinge.', '5. Nu merge? E de la cablu.', '6. Curăță camera (mâine).'].forEach((s, i) => T(x, s, 176, 104 + i * 36, '22px Consolas', i === 5 ? '#ff8f8f' : '#b9e6c2'));
    x.fillStyle = 'rgba(10,12,18,.8)'; x.fillRect(0, h - 34, w, 34); for (let i = 0; i < 9; i++) { x.fillStyle = ['#4c8bf5', '#e8a33d', '#48b36b', '#c84b4b', '#8b63d9'][i % 5]; x.fillRect(360 + i * 32, h - 28, 22, 22); } });
  sticker(x, 1000, 1100, 600, 300, '#1b5e20', (x, w) => { T(x, 'E-WASTE', w / 2, 130, '900 110px Arial', '#fff', 'center'); T(x, '♻ stricate / broken / RIP', w / 2, 200, '700 36px Arial', '#d9f2d9', 'center'); });
  sticker(x, 1000, 1400, 600, 200, '#efe9d8', (x, w) => { T(x, 'CABLURI', w / 2, 96, '900 90px "Segoe Print", cursive', '#1b2c5e', 'center'); T(x, '(o să-mi trebuiască odată)', w / 2, 156, '32px "Segoe Print", cursive', '#444', 'center'); });
  sticker(x, 1600, 1100, 448, 300, '#efe9d8', (x, w) => { T(x, 'PIESE PC', w / 2, 100, '900 66px "Segoe Print", cursive', '#222', 'center'); T(x, 'fragile!!', w / 2, 170, '900 56px "Segoe Print", cursive', '#a11', 'center'); });
  sticker(x, 1600, 1400, 448, 200, '#0b0b0d', (x, w) => { x.fillStyle = '#16171b'; x.fillRect(0, 0, w, 200); x.strokeStyle = 'rgba(230,235,240,.85)'; for (let i = 0; i < 26; i++) { const a = R(0, 6.28); let r = 0, px = 150, py = 90; x.lineWidth = R(0.6, 2); x.beginPath(); x.moveTo(px, py); while (r < 400) { const s = R(14, 60); r += s; px = 150 + Math.cos(a + R(-0.12, 0.12)) * r; py = 90 + Math.sin(a + R(-0.12, 0.12)) * r; x.lineTo(px, py); } x.stroke(); } for (let k = 1; k < 5; k++) { x.lineWidth = 1; x.beginPath(); for (let i = 0; i <= 20; i++) { const q = (i / 20) * 6.28, r = k * 22 + R(-6, 6); x.lineTo(150 + Math.cos(q) * r, 90 + Math.sin(q) * r); } x.stroke(); } });
  // keycap legends sheet 0,1580 .. 1000x468: black keys with light legends (16 x 6 grid)
  sticker(x, 0, 1580, 1000, 468, '#1b1b1e', (x, w, h) => { const rows = ['Esc,F1,F2,F3,F4,F5,F6,F7,F8,F9,F10,F11,F12,Prt,Scr,Pse', '`,1,2,3,4,5,6,7,8,9,0,-,=,⌫,Ins,Hom', '⇥,Q,W,E,R,T,Y,U,I,O,P,Ă,Î,Â,Del,End', '⇪,A,S,D,F,G,H,J,K,L,Ș,Ț,↵,,PgU,PgD', '⇧,\\,Z,X,C,V,B,N,M,;,.,/,⇧,,↑,', 'Ctl,Win,Alt,,,,,,,Alt,Fn,☰,Ctl,←,↓,→']; rows.forEach((r, j) => r.split(',').forEach((k, i) => { x.fillStyle = '#232327'; x.fillRect(i * 62.5 + 3, j * 78 + 3, 56, 72); T(x, k, i * 62.5 + 31, j * 78 + 44, `600 ${k.length > 1 ? 17 : 27}px Arial`, '#d8dade', 'center'); })); });
  sticker(x, 1000, 1600, 600, 448, '#1e1f22', (x, w) => { x.fillStyle = '#b01828'; x.fillRect(0, 0, w, 80); T(x, 'KORVAX', 24, 60, 'italic 900 56px Arial'); T(x, 'HX-9 HEADSET · DRIVER 50mm', 24, 130, '26px Arial', '#ccc'); bars(x, 26, 170, 260, 60); T(x, 'EAN 5 94847 000847', 26, 270, '22px Arial', '#ccc'); });
  await out(c, 'labels.png');
  return 'ok';
}
