import * as THREE from 'three';
import { makeCanvas, canvasTex, fbm, rand, shade, hash2, pick } from './util';

const cache = new Map<string, THREE.Texture>();
function cached(key: string, fn: () => THREE.Texture) {
  let t = cache.get(key);
  if (!t) {
    t = fn();
    cache.set(key, t);
  }
  return t;
}

export function woodTex(base = '#8a5a35', key = 'wood', planks = false, rep: [number, number] = [1, 1]) {
  return cached(key + base + planks, () => {
    const S = planks ? 512 : 256;
    const [c, g] = makeCanvas(S, S);
    g.fillStyle = base;
    g.fillRect(0, 0, S, S);
    const img = g.getImageData(0, 0, S, S);
    const col = new THREE.Color(base);
    const plankH = 64;
    for (let y = 0; y < S; y++) {
      const plank = Math.floor(y / plankH);
      const off = hash2(plank, 3) * 400;
      const tone = planks ? (hash2(plank, 7) - 0.5) * 0.22 : 0;
      for (let x = 0; x < S; x++) {
        const n = fbm((x + off) * 0.006, y * 0.09 + plank * 13, 4);
        const grain = Math.sin((x + off) * 0.02 + n * 9) * 0.5 + 0.5;
        let v = 0.82 + grain * 0.18 + (n - 0.5) * 0.25 + tone;
        if (planks) {
          const ly = y % plankH;
          if (ly < 2) v *= 0.55;
          const seg = Math.floor((x + hash2(plank, 1) * 512) / 256);
          if (Math.abs(((x + hash2(plank, 1) * 512) % 256)) < 2) v *= 0.6;
          v += (hash2(plank, seg) - 0.5) * 0.12;
        }
        const i = (y * S + x) * 4;
        img.data[i] = Math.min(255, col.r * 255 * v * 1.15);
        img.data[i + 1] = Math.min(255, col.g * 255 * v * 1.15);
        img.data[i + 2] = Math.min(255, col.b * 255 * v * 1.15);
      }
    }
    g.putImageData(img, 0, 0);
    return canvasTex(c, rep);
  });
}

export function wallTex() {
  return cached('wall', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#c9c2b4';
    g.fillRect(0, 0, 256, 256);
    const img = g.getImageData(0, 0, 256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const n = fbm(x * 0.05, y * 0.05, 3) * 0.08 + hash2(x, y) * 0.05;
        const i = (y * 256 + x) * 4;
        for (let k = 0; k < 3; k++) img.data[i + k] = img.data[i + k] * (0.95 + n);
      }
    g.putImageData(img, 0, 0);
    return canvasTex(c, [4, 2]);
  });
}

export function fabricTex(color: string, pattern: 'plain' | 'stripes' | 'check' | 'dots' | 'hearts' | 'denim' | 'knit' = 'plain', key = '') {
  return cached('fab' + color + pattern + key, () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = color;
    g.fillRect(0, 0, 256, 256);
    if (pattern === 'stripes') {
      g.fillStyle = shade(color, 0.45);
      for (let y = 0; y < 256; y += 32) g.fillRect(0, y, 256, 12);
    } else if (pattern === 'check') {
      g.fillStyle = 'rgba(0,0,0,0.22)';
      for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 24, 256);
      for (let y = 0; y < 256; y += 64) g.fillRect(0, y, 256, 24);
    } else if (pattern === 'dots') {
      g.fillStyle = shade(color, 0.6);
      for (let y = 16; y < 256; y += 40) for (let x = 16; x < 256; x += 40) { g.beginPath(); g.arc(x + (y % 80 ? 20 : 0), y, 7, 0, 7); g.fill(); }
    } else if (pattern === 'hearts') {
      g.fillStyle = '#ff4f7a';
      g.font = 'bold 34px sans-serif';
      for (let y = 30; y < 280; y += 52) for (let x = 0; x < 280; x += 56) g.fillText('♥', x + (y % 104 ? 28 : 0), y);
    }
    // weave noise
    const img = g.getImageData(0, 0, 256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const i = (y * 256 + x) * 4;
        let n = (hash2(x, y) - 0.5) * 0.12 + ((x + y) % 4 < 2 ? 0.03 : -0.03);
        if (pattern === 'denim') n += ((x + y * 2) % 6 < 3 ? 0.08 : -0.06) + (fbm(x * 0.03, y * 0.03) - 0.5) * 0.25;
        if (pattern === 'knit') n += Math.sin(x * 0.8) * 0.06 + ((y % 8) < 1 ? -0.08 : 0);
        for (let k = 0; k < 3; k++) img.data[i + k] = Math.max(0, Math.min(255, img.data[i + k] * (1 + n)));
      }
    g.putImageData(img, 0, 0);
    return canvasTex(c, [1, 1]);
  });
}

export function shirtTex() {
  // the hero's dark shirt: charcoal brown with subtle weave
  return cached('heroShirt', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#3a3632';
    g.fillRect(0, 0, 256, 256);
    const img = g.getImageData(0, 0, 256, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const i = (y * 256 + x) * 4;
        const n = (hash2(x, y) - 0.5) * 0.18 + (fbm(x * 0.04, y * 0.01) - 0.5) * 0.25 + ((x % 3) === 0 ? -0.05 : 0.02);
        for (let k = 0; k < 3; k++) img.data[i + k] = Math.max(0, Math.min(255, img.data[i + k] * (1 + n)));
      }
    g.putImageData(img, 0, 0);
    return canvasTex(c, [2, 2]);
  });
}

export function rugTex() {
  return cached('rug', () => {
    const [c, g] = makeCanvas(512, 512);
    g.fillStyle = '#7a2f3b';
    g.fillRect(0, 0, 512, 512);
    g.strokeStyle = '#e8c27a';
    g.lineWidth = 10;
    g.strokeRect(24, 24, 464, 464);
    g.strokeStyle = '#2d3e5c';
    g.lineWidth = 18;
    g.strokeRect(54, 54, 404, 404);
    g.fillStyle = '#e8c27a';
    for (let i = 0; i < 6; i++) {
      g.save();
      g.translate(256, 256);
      g.rotate((i * Math.PI) / 3);
      g.beginPath();
      g.ellipse(0, 70, 26, 70, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.fillStyle = '#2d3e5c';
    g.beginPath();
    g.arc(256, 256, 40, 0, 7);
    g.fill();
    const img = g.getImageData(0, 0, 512, 512);
    for (let y = 0; y < 512; y++)
      for (let x = 0; x < 512; x++) {
        const i = (y * 512 + x) * 4;
        const n = (hash2(x, y) - 0.5) * 0.25;
        for (let k = 0; k < 3; k++) img.data[i + k] = Math.max(0, Math.min(255, img.data[i + k] * (1 + n)));
      }
    g.putImageData(img, 0, 0);
    return canvasTex(c);
  });
}

export function labelTex(bg: string, fg: string, text: string, sub = '', w = 256, h = 128, font = 'Impact') {
  return cached('lbl' + bg + fg + text + sub + w + h, () => {
    const [c, g] = makeCanvas(w, h);
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `bold ${Math.floor(h * 0.42)}px ${font}, sans-serif`;
    g.fillText(text, w / 2, sub ? h * 0.42 : h / 2, w * 0.92);
    if (sub) {
      g.font = `bold ${Math.floor(h * 0.16)}px Arial, sans-serif`;
      g.fillText(sub, w / 2, h * 0.78, w * 0.92);
    }
    return canvasTex(c);
  });
}

export function pizzaTopTex(variant: number) {
  return cached('pizza' + variant, () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#e9e0cc';
    g.fillRect(0, 0, 256, 256);
    // grease stains
    for (let i = 0; i < 6; i++) {
      const gr = g.createRadialGradient(rand(30, 226), rand(30, 226), 2, rand(30, 226), rand(30, 226), rand(20, 50));
      gr.addColorStop(0, 'rgba(170,120,40,0.45)');
      gr.addColorStop(1, 'rgba(170,120,40,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 256);
    }
    g.fillStyle = '#c62828';
    g.beginPath();
    g.arc(128, 110, 58, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = 'bold 30px Impact, sans-serif';
    g.textAlign = 'center';
    g.fillText(['PIZZA', 'MAMA MIA', 'SLICE BRO'][variant % 3], 128, 122);
    g.fillStyle = '#2e7d32';
    g.font = 'bold 18px Arial';
    g.fillText('HOT & FRESH*', 128, 200);
    g.font = '11px Arial';
    g.fillStyle = '#555';
    g.fillText('*was fresh 3 weeks ago', 128, 220);
    return canvasTex(c);
  });
}

export function pizzaInsideTex() {
  return cached('pizzaIn', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#d8ccb0';
    g.fillRect(0, 0, 256, 256);
    // leftover crusts
    g.strokeStyle = '#c58b3a';
    g.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      g.lineWidth = 14;
      g.beginPath();
      const a = rand(0, 6);
      g.arc(128, 128, 90, a, a + 0.7);
      g.stroke();
    }
    g.fillStyle = 'rgba(200,60,30,0.5)';
    for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(rand(40, 216), rand(40, 216), rand(3, 9), 0, 7); g.fill(); }
    return canvasTex(c);
  });
}

export function keyboardTex() {
  return cached('kb', () => {
    const [c, g] = makeCanvas(512, 160);
    g.fillStyle = '#121216';
    g.fillRect(0, 0, 512, 160);
    const rows = 5;
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < 15; k++) {
        const x = 8 + k * 33, y = 8 + r * 30;
        const hue = (k * 18 + r * 30) % 360;
        g.fillStyle = `hsl(${hue},90%,55%)`;
        g.fillRect(x - 1, y - 1, 30, 26);
        g.fillStyle = '#22222a';
        g.fillRect(x + 1, y + 1, 26, 22);
      }
    }
    g.fillStyle = '#22222a';
    g.fillRect(140, 128, 220, 24);
    return canvasTex(c);
  });
}

export function screenTex(kind: 'game' | 'chat' | 'tv') {
  const [c, g] = makeCanvas(512, 288);
  const t = canvasTex(c);
  const draw = (time: number, info: string) => {
    if (kind === 'game') {
      const sky = g.createLinearGradient(0, 0, 0, 288);
      sky.addColorStop(0, '#1b1f4a');
      sky.addColorStop(1, '#e0567b');
      g.fillStyle = sky;
      g.fillRect(0, 0, 512, 288);
      g.fillStyle = '#ffd166';
      g.beginPath();
      g.arc(380, 120, 46, 0, 7);
      g.fill();
      g.fillStyle = '#2a1b3d';
      for (let i = 0; i < 12; i++) {
        const x = ((i * 70 - time * 30) % 840) - 60;
        g.fillRect(x, 190 - (i % 3) * 30, 50, 200);
      }
      g.fillStyle = '#ff3b6b';
      g.font = 'bold 44px Impact';
      g.textAlign = 'center';
      g.fillText('DUST SOULS III', 256, 60);
      g.font = 'bold 18px Arial';
      g.fillStyle = '#fff';
      g.fillText(Math.floor(time) % 2 ? 'PRESS ANY KEY (NOT CLEANING)' : '', 256, 260);
    } else if (kind === 'chat') {
      g.fillStyle = '#1e1f24';
      g.fillRect(0, 0, 512, 288);
      g.fillStyle = '#2b2d33';
      g.fillRect(0, 0, 120, 288);
      g.font = 'bold 16px Arial';
      g.textAlign = 'left';
      const msgs = [
        ['MOM', 'CLEAN. YOUR. ROOM.'],
        ['MOM', 'I can smell it from the kitchen'],
        ['xX_Gamer_Xx', 'bro u coming online?'],
        ['YOU', 'cleaning rn. send help'],
        ['ROOM.exe', info],
      ];
      msgs.forEach(([who, m], i) => {
        g.fillStyle = who === 'MOM' ? '#ff6b6b' : who === 'YOU' ? '#6bc5ff' : who === 'ROOM.exe' ? '#7dff8a' : '#ffd36b';
        g.fillText(who, 135, 40 + i * 52);
        g.fillStyle = '#ddd';
        g.fillText(m, 135, 62 + i * 52);
      });
      g.fillStyle = '#5865f2';
      for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(60, 40 + i * 50, 18, 0, 7); g.fill(); }
    } else {
      g.fillStyle = '#0a3d62';
      g.fillRect(0, 0, 512, 288);
      g.fillStyle = '#fff';
      g.font = 'bold 30px Impact';
      g.textAlign = 'center';
      g.fillText('BREAKING NEWS', 256, 60);
      g.font = 'bold 22px Arial';
      g.fillText('LOCAL MAN ATTEMPTS TO CLEAN ROOM', 256, 140);
      g.fillText(info, 256, 180);
      g.fillStyle = '#c0392b';
      g.fillRect(0, 230, 512, 58);
      g.fillStyle = '#fff';
      g.font = 'bold 20px Arial';
      const s = 'EXPERTS: "WE DID NOT THINK THIS DAY WOULD COME"  •  SOCK POPULATION DECLINING  •  ';
      const x = 512 - ((time * 90) % 1400);
      g.textAlign = 'left';
      g.fillText(s + s, x, 266);
    }
    t.needsUpdate = true;
  };
  draw(0, '');
  return { tex: t, draw };
}

export function posterTex(kind: number) {
  return cached('poster' + kind, () => {
    const [c, g] = makeCanvas(256, 360);
    g.textAlign = 'center';
    if (kind === 0) {
      const gr = g.createLinearGradient(0, 0, 0, 360);
      gr.addColorStop(0, '#0f0c29');
      gr.addColorStop(1, '#ff4e50');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 360);
      g.fillStyle = '#ffe66d';
      g.font = 'bold 48px Impact';
      g.fillText('DUST', 128, 80);
      g.fillText('SOULS', 128, 130);
      g.fillStyle = '#fff';
      g.font = 'bold 16px Arial';
      g.fillText('PREPARE TO VACUUM', 128, 330);
      g.fillStyle = '#888';
      g.beginPath();
      g.arc(128, 220, 60, 0, 7);
      g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(108, 210, 14, 0, 7); g.arc(148, 210, 14, 0, 7); g.fill();
      g.fillStyle = '#000';
      g.beginPath(); g.arc(110, 212, 6, 0, 7); g.arc(146, 212, 6, 0, 7); g.fill();
    } else if (kind === 1) {
      g.fillStyle = '#111';
      g.fillRect(0, 0, 256, 360);
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.strokeRect(14, 14, 228, 332);
      g.fillStyle = '#4d9de0';
      g.fillRect(30, 30, 196, 200);
      g.fillStyle = '#fff';
      g.font = 'bold 36px Georgia';
      g.fillText('MOTIVATION', 128, 280);
      g.font = 'italic 14px Georgia';
      g.fillText('The floor is lava. So I put', 128, 308);
      g.fillText('clothes on it. For safety.', 128, 326);
      g.font = '70px serif';
      g.fillText('🧦', 128, 160);
    } else {
      g.fillStyle = '#ffde59';
      g.fillRect(0, 0, 256, 360);
      g.fillStyle = '#1a1a1a';
      g.font = 'bold 40px Impact';
      g.fillText('KEEP CALM', 128, 90);
      g.font = 'bold 26px Impact';
      g.fillText('AND', 128, 150);
      g.font = 'bold 40px Impact';
      g.fillText('IGNORE', 128, 210);
      g.fillText('THE MESS', 128, 260);
    }
    return canvasTex(c);
  });
}

export function bookSpineTex(color: string, title: string) {
  return cached('book' + color + title, () => {
    const [c, g] = makeCanvas(64, 256);
    g.fillStyle = color;
    g.fillRect(0, 0, 64, 256);
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillRect(0, 20, 64, 6);
    g.fillRect(0, 230, 64, 6);
    g.save();
    g.translate(32, 128);
    g.rotate(-Math.PI / 2);
    g.fillStyle = '#fff';
    g.font = 'bold 18px Georgia';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(title, 0, 0, 190);
    g.restore();
    return canvasTex(c);
  });
}

export function silhouetteTex(kind: 'shirt' | 'pants' | 'boxers', color: string, print: string) {
  return cached('sil' + kind + color + print, () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = color;
    g.beginPath();
    if (kind === 'shirt') {
      g.moveTo(80, 20); g.lineTo(176, 20); g.lineTo(250, 70); g.lineTo(220, 115); g.lineTo(190, 95);
      g.lineTo(190, 245); g.lineTo(66, 245); g.lineTo(66, 95); g.lineTo(36, 115); g.lineTo(6, 70); g.closePath();
    } else if (kind === 'pants') {
      g.moveTo(70, 6); g.lineTo(186, 6); g.lineTo(200, 250); g.lineTo(140, 250); g.lineTo(128, 90);
      g.lineTo(116, 250); g.lineTo(56, 250); g.closePath();
    } else {
      g.moveTo(40, 50); g.lineTo(216, 50); g.lineTo(230, 200); g.lineTo(150, 200); g.lineTo(128, 150);
      g.lineTo(106, 200); g.lineTo(26, 200); g.closePath();
    }
    g.fill();
    g.save();
    g.clip();
    const img = g.getImageData(0, 0, 256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      if (img.data[i + 3] > 0) {
        const n = (Math.random() - 0.5) * 0.15;
        for (let k = 0; k < 3; k++) img.data[i + k] = Math.max(0, Math.min(255, img.data[i + k] * (1 + n)));
      }
    }
    g.putImageData(img, 0, 0);
    if (kind === 'boxers') {
      g.fillStyle = '#ff4f7a';
      g.font = 'bold 30px sans-serif';
      for (let y = 70; y < 220; y += 40) for (let x = 30; x < 240; x += 40) g.fillText('♥', x, y);
    }
    if (kind === 'pants') {
      g.strokeStyle = 'rgba(255,200,120,0.6)';
      g.lineWidth = 2;
      g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(90, 30); g.lineTo(80, 240); g.moveTo(166, 30); g.lineTo(176, 240); g.stroke();
    }
    // stains
    for (let i = 0; i < 3; i++) {
      g.fillStyle = `rgba(${pick(['120,90,40', '80,60,30', '150,40,40'])},0.35)`;
      g.beginPath();
      g.ellipse(rand(70, 180), rand(60, 200), rand(8, 20), rand(6, 14), rand(0, 3), 0, 7);
      g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = 'bold 24px Impact';
    g.textAlign = 'center';
    if (print) g.fillText(print, 128, 120);
    g.restore();
    return canvasTex(c);
  });
}

export function wickerTex() {
  return cached('wicker', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#a07a45';
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16)
      for (let x = 0; x < 256; x += 16) {
        const odd = ((x + y) / 16) % 2;
        g.fillStyle = odd ? '#c69c5d' : '#8a6535';
        g.fillRect(x + 1, y + 1, 14, 14);
        g.fillStyle = 'rgba(0,0,0,0.2)';
        if (odd) g.fillRect(x + 1, y + 12, 14, 3); else g.fillRect(x + 12, y + 1, 3, 14);
      }
    return canvasTex(c, [3, 1]);
  });
}

export function tileTex() {
  return cached('tiles', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#e8e0d0';
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) {
        const px = x * 64, py = y * 64;
        const gr = g.createRadialGradient(px + 32, py + 32, 4, px + 32, py + 32, 40);
        gr.addColorStop(0, '#f6efe0');
        gr.addColorStop(1, '#c9b48e');
        g.fillStyle = gr;
        g.fillRect(px + 3, py + 3, 58, 58);
        g.strokeStyle = '#7a4b2a';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(px + 32, py + 32, 14, 0, 7);
        g.stroke();
        g.fillStyle = '#2f5d8a';
        for (let k = 0; k < 4; k++) {
          g.beginPath();
          g.arc(px + 32 + Math.cos(k * 1.57) * 22, py + 32 + Math.sin(k * 1.57) * 22, 4, 0, 7);
          g.fill();
        }
      }
    return canvasTex(c, [2, 4]);
  });
}

export function skylineTex() {
  return cached('sky', () => {
    const [c, g] = makeCanvas(1024, 512);
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, '#5aa0e6');
    gr.addColorStop(0.6, '#bfe0ff');
    gr.addColorStop(1, '#fff4d6');
    g.fillStyle = gr;
    g.fillRect(0, 0, 1024, 512);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 8; i++) {
      const x = rand(0, 1024), y = rand(30, 200);
      for (let k = 0; k < 5; k++) { g.beginPath(); g.arc(x + k * 26, y + Math.sin(k) * 8, rand(18, 34), 0, 7); g.fill(); }
    }
    g.fillStyle = '#7d93a8';
    for (let x = 0; x < 1024; x += 40) {
      const h = rand(80, 220);
      g.fillRect(x, 512 - h, 36, h);
    }
    g.fillStyle = '#4f7a46';
    for (let x = -20; x < 1044; x += 30) { g.beginPath(); g.arc(x, 500, rand(30, 60), 0, 7); g.fill(); }
    return canvasTex(c);
  });
}

export function carbonTex() {
  return cached('carbon', () => {
    const [c, g] = makeCanvas(128, 128);
    for (let y = 0; y < 128; y += 8)
      for (let x = 0; x < 128; x += 8) {
        g.fillStyle = (x + y) % 16 ? '#1b1b20' : '#26262c';
        g.fillRect(x, y, 8, 8);
      }
    return canvasTex(c, [6, 3]);
  });
}

export function stripeTex(a: string, b: string, n = 6) {
  return cached('str' + a + b + n, () => {
    const [c, g] = makeCanvas(64, 256);
    for (let i = 0; i < n; i++) {
      g.fillStyle = i % 2 ? b : a;
      g.fillRect(0, (i * 256) / n, 64, 256 / n + 1);
    }
    return canvasTex(c);
  });
}

// ------------------------------------------------------------------ 3.0: prints for the Blender clothes and garbage
/** glTF convention: v runs down the image */
const toTex = (c: HTMLCanvasElement, rx = 1, ry = 1, wrap = false) => {
  const t = canvasTex(c);
  t.flipY = false;
  t.anisotropy = 8;
  if (wrap) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); }
  return t;
};
const grain = (g: CanvasRenderingContext2D, w: number, h: number, amt: number) => {
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = 1 + (Math.random() - 0.5) * amt;
    d[i] *= n; d[i + 1] *= n; d[i + 2] *= n;
  }
  g.putImageData(img, 0, 0);
};
const blot = (g: CanvasRenderingContext2D, x: number, y: number, r: number, rgb: string, a: number) => {
  for (let k = 0; k < 7; k++) {
    const q = rand(0, 7), e = rand(0, r * 0.5), s = r * rand(0.4, 0.9);
    const gr = g.createRadialGradient(x + Math.cos(q) * e, y + Math.sin(q) * e, 0, x + Math.cos(q) * e, y + Math.sin(q) * e, s);
    gr.addColorStop(0, `rgba(${rgb},${a * 0.35})`); gr.addColorStop(0.8, `rgba(${rgb},${a * 0.3})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  }
};
/** garment pattern: UV 0..1 = the flat cut (v up = collar) */
export function garmentTex(kind: 'tshirt' | 'pants' | 'boxers', color: string, print: string) {
  return cached('garm' + kind + color + print, () => {
    const [c, g] = makeCanvas(512, 512);
    g.fillStyle = color; g.fillRect(0, 0, 512, 512);
    // washed-out zones and worn seams
    for (let i = 0; i < 26; i++) blot(g, rand(0, 512), rand(0, 512), rand(40, 110), i % 2 ? '255,255,255' : '0,0,0', 0.05);
    if (kind === 'tshirt') {
      g.strokeStyle = 'rgba(0,0,0,.28)'; g.lineWidth = 3;
      g.beginPath(); g.ellipse(256, 6, 78, 46, 0, 0, Math.PI); g.stroke();
      g.beginPath(); g.moveTo(0, 494); g.lineTo(512, 494); g.stroke();
      if (print) {
        g.font = `900 ${print.length > 7 ? 46 : 62}px Impact, sans-serif`; g.textAlign = 'center';
        g.fillStyle = color === '#d8d5cc' ? '#8e2f2b' : 'rgba(238,232,218,.93)';
        g.fillText(print, 256, 220);
        g.globalCompositeOperation = 'destination-out'; // cracked screen print
        g.globalCompositeOperation = 'source-over';
        g.strokeStyle = color; g.lineWidth = 1.1;
        for (let i = 0; i < 90; i++) { const x = rand(130, 380), y = rand(165, 228); g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand(-14, 14), y + rand(-9, 9)); g.stroke(); }
      }
    } else if (kind === 'pants') {
      const fade = (x: number) => { const gr = g.createLinearGradient(x - 70, 0, x + 70, 0); gr.addColorStop(0, 'rgba(190,205,225,0)'); gr.addColorStop(0.5, 'rgba(190,205,225,.30)'); gr.addColorStop(1, 'rgba(190,205,225,0)'); g.fillStyle = gr; g.fillRect(x - 70, 90, 140, 330); };
      fade(120); fade(392);
      g.strokeStyle = 'rgba(196,140,70,.85)'; g.lineWidth = 2; g.setLineDash([6, 4]);
      for (const x of [252, 260]) { g.beginPath(); g.moveTo(x, 34); g.lineTo(x, 150); g.stroke(); }
      for (const y of [30, 38]) { g.beginPath(); g.moveTo(40, y); g.lineTo(472, y); g.stroke(); }
      for (const s of [-1, 1]) { g.beginPath(); g.moveTo(256 + s * 60, 40); g.quadraticCurveTo(256 + s * 80, 110, 256 + s * 200, 118); g.stroke(); g.beginPath(); g.moveTo(256 + s * 60, 506); g.lineTo(256 + s * 250, 506); g.stroke(); }
      g.setLineDash([]);
    } else {
      g.fillStyle = '#b3485c'; g.font = '26px serif'; g.textAlign = 'center';
      for (let y = 70; y < 520; y += 46) for (let x = (y / 46) % 2 < 1 ? 20 : 44; x < 512; x += 52) g.fillText('♥', x, y);
      g.fillStyle = 'rgba(60,60,70,.85)'; g.fillRect(0, 0, 512, 34);
    }
    // real life: ketchup, coffee, sweat
    blot(g, rand(150, 360), rand(200, 400), 38, '92,52,22', 0.4);
    blot(g, rand(120, 390), rand(120, 440), 20, '120,30,16', 0.45);
    grain(g, 512, 512, 0.1);
    return toTex(c);
  });
}
export function sockTex(a: string, b: string) {
  return cached('sock' + a + b, () => {
    const [c, g] = makeCanvas(256, 512);
    g.fillStyle = a; g.fillRect(0, 0, 256, 512);
    const y = (v: number) => 512 * (1 - v);
    g.fillStyle = b;
    for (const v of [0.09, 0.14]) g.fillRect(0, y(v + 0.026), 256, 512 * 0.026);
    g.fillRect(0, y(0.6), 256, 512 * 0.15); g.fillRect(0, y(1), 256, 512 * 0.13); // heel, toe
    g.globalAlpha = 0.14; g.fillStyle = '#000';
    for (let x = 0; x < 256; x += 6) g.fillRect(x, y(0.17), 2.4, 512 * 0.17); // ribbing
    g.globalAlpha = 1;
    blot(g, 128, y(0.85), 80, '70,62,50', 0.4); blot(g, 60, y(0.5), 60, '70,62,50', 0.32); blot(g, 200, y(0.7), 60, '70,62,50', 0.3);
    grain(g, 256, 512, 0.16);
    return toTex(c);
  });
}
export function paperTex() {
  return cached('paper3', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(70,95,140,.35)';
    for (let y = 8; y < 256; y += 14) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
    g.strokeStyle = 'rgba(25,30,60,.7)'; g.lineWidth = 1.4;
    for (let y = 20; y < 200; y += 28) { g.beginPath(); g.moveTo(10, y); for (let x = 10; x < rand(120, 240); x += 5) g.lineTo(x, y + rand(-4, 4)); g.stroke(); }
    return toTex(c, 1, 1, true);
  });
}
export function canTex(bg: string, name: string) {
  return cached('can3' + bg + name, () => {
    const [c, g] = makeCanvas(1024, 512);
    const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, bg); gr.addColorStop(1, shade(bg, 0.55)); g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
    for (const ox of [0, 512]) {
      g.save(); g.translate(ox + 256, 256); g.rotate(-0.3);
      g.fillStyle = 'rgba(235,235,235,.9)'; g.beginPath(); g.ellipse(0, 40, 260, 34, 0.12, 0, 7); g.fill();
      g.font = '900 104px Impact'; g.textAlign = 'center'; g.lineWidth = 12; g.strokeStyle = shade(bg, 0.4); g.strokeText(name, 0, 20); g.fillStyle = '#f2f0ea'; g.fillText(name, 0, 20); g.restore();
    }
    g.fillStyle = 'rgba(240,240,240,.85)'; g.font = '15px Arial'; g.textAlign = 'left';
    ['INGREDIENTS: water, sugar, more', 'sugar, colour 9000, regret.', '330 ml e', 'Shake well. Do not shake.'].forEach((s, i) => g.fillText(s, 402, 330 + i * 20));
    for (let i = 0; i < 26; i++) { g.fillStyle = i % 3 ? '#111' : '#eee'; g.fillRect(420 + i * 4, 430, 3, 44); }
    return toTex(c);
  });
}
export function wrapLabelTex(bg: string, name: string) {
  return cached('wrap3' + bg + name, () => {
    const [c, g] = makeCanvas(1024, 320);
    const gr = g.createLinearGradient(0, 0, 0, 320); gr.addColorStop(0, shade(bg, 1.25)); gr.addColorStop(0.5, bg); gr.addColorStop(1, shade(bg, 0.6)); g.fillStyle = gr; g.fillRect(0, 0, 1024, 320);
    g.fillStyle = 'rgba(255,255,255,.16)';
    for (let i = 0; i < 60; i++) { g.beginPath(); g.arc(rand(0, 1024), rand(0, 320), rand(3, 17), 0, 7); g.fill(); }
    g.textAlign = 'center';
    for (const x of [230, 742]) { g.font = 'italic 900 128px Impact'; g.lineWidth = 14; g.strokeStyle = shade(bg, 0.42); g.strokeText(name, x, 196); g.fillStyle = '#f5efe2'; g.fillText(name, x, 196); g.font = 'bold 24px Arial'; g.fillText('zero regrets*', x, 250); }
    g.fillStyle = 'rgba(245,240,230,.92)'; g.fillRect(440, 30, 120, 250); g.fillStyle = '#222'; g.font = '11px Arial'; g.textAlign = 'left';
    ['NUTRITION', 'Energy: yes', 'Sugar: also yes', 'Salt: 0.1 g', 'Vitamins: no', '*some regrets'].forEach((s, i) => g.fillText(s, 450, 52 + i * 17));
    for (let i = 0; i < 24; i++) if (i % 3 !== 1) g.fillRect(450 + i * 4, 170, i % 2 ? 2 : 3, 60);
    return toTex(c);
  });
}
export function chipsTex(k: number) {
  return cached('chips3' + k, () => {
    const [c, g] = makeCanvas(512, 768);
    if (k === 2) { g.fillStyle = '#a9adb0'; g.fillRect(0, 0, 512, 768); grain(g, 512, 768, 0.06); g.fillStyle = '#333'; g.font = '14px Arial'; ['CHIPZ — 98% air, 2% hope.', 'Best before: yesterday.'].forEach((s, i) => g.fillText(s, 40, 660 + i * 20)); return toTex(c); }
    const bg = k ? '#1f5a3c' : '#a8261c';
    const gr = g.createLinearGradient(0, 0, 0, 768); gr.addColorStop(0, shade(bg, 1.3)); gr.addColorStop(0.55, bg); gr.addColorStop(1, shade(bg, 0.55)); g.fillStyle = gr; g.fillRect(0, 0, 512, 768);
    g.fillStyle = '#e8b32a'; g.beginPath(); g.ellipse(256, 270, 215, 112, -0.12, 0, 7); g.fill(); g.strokeStyle = '#f7ecd0'; g.lineWidth = 8; g.stroke();
    g.save(); g.translate(256, 312); g.rotate(-0.12); g.font = '900 142px Impact'; g.textAlign = 'center'; g.lineWidth = 16; g.strokeStyle = shade(bg, 0.35); g.strokeText('CHIPZ', 0, 0); g.fillStyle = '#f8f1df'; g.fillText('CHIPZ', 0, 0); g.restore();
    g.textAlign = 'center'; g.font = 'bold 34px Arial'; g.fillStyle = '#f8f1df'; g.fillText(k ? 'SOUR CREAM & CRUNCH' : 'SPICY PAPRIKA', 256, 432);
    for (let i = 0; i < 9; i++) { const x = rand(90, 420), y = rand(510, 680); g.save(); g.translate(x, y); g.rotate(rand(0, 6)); const q = g.createRadialGradient(-10, -8, 4, 0, 0, 56); q.addColorStop(0, '#f6d885'); q.addColorStop(1, '#c98d2c'); g.fillStyle = q; g.beginPath(); g.ellipse(0, 0, 54, 36, 0, 0, 7); g.fill(); g.restore(); }
    for (const y of [0, 742]) { g.fillStyle = '#b9bcbf'; g.fillRect(0, y, 512, 26); g.fillStyle = 'rgba(0,0,0,.22)'; for (let x = 0; x < 512; x += 7) g.fillRect(x, y, 3, 26); }
    return toTex(c);
  });
}
export function pagesTex() {
  return cached('pages3', () => {
    const [c, g] = makeCanvas(128, 16);
    g.fillStyle = '#d9cfb6'; g.fillRect(0, 0, 128, 16);
    for (let x = 0; x < 128; x++) { g.fillStyle = `rgba(90,70,40,${rand(0, 0.32)})`; g.fillRect(x, 0, 1, 16); }
    return toTex(c, 24, 1, true);
  });
}
export function pizzaLidTex(v: number) {
  return cached('pzl' + (v % 2), () => {
    const [c, g] = makeCanvas(768, 768);
    g.fillStyle = v % 2 ? '#cfc6b2' : '#b98f61'; g.fillRect(0, 0, 768, 768); grain(g, 768, 768, 0.09);
    g.translate(384, 384); g.strokeStyle = '#9b231a'; g.fillStyle = '#9b231a'; g.lineWidth = 10;
    g.beginPath(); g.arc(0, 0, 250, 0, 7); g.stroke(); g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 232, 0, 7); g.stroke();
    g.font = '900 92px Impact'; g.textAlign = 'center'; g.fillText(v % 2 ? 'MAMA MIA' : 'SLICE BRO', 0, -10); g.font = 'italic 34px Georgia'; g.fillText('hot & fresh (last week)', 0, 50); g.font = '26px Arial'; g.fillText('★ ★ ★ ☆ ☆', 0, 110);
    g.setTransform(1, 0, 0, 1, 0, 0);
    blot(g, 540, 560, 120, '80,45,12', 0.42); blot(g, 180, 250, 70, '80,45,12', 0.32); // grease
    return toTex(c);
  });
}
export function pizzaSliceTex() {
  return cached('pzslice', () => {
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#d9a23f'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 60; i++) blot(g, rand(0, 256), rand(40, 256), rand(8, 26), i % 3 ? '245,214,130' : '150,50,16', 0.45);
    const gr = g.createLinearGradient(0, 0, 0, 46); gr.addColorStop(0, '#9c6630'); gr.addColorStop(0.75, '#c08a48'); gr.addColorStop(1, 'rgba(160,60,20,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 46);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(35,70,20,.8)`; g.fillRect(rand(20, 236), rand(60, 250), rand(2, 5), rand(1, 3)); }
    grain(g, 256, 256, 0.12);
    return toTex(c);
  });
}
