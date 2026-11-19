// Canvasプロシージャルで「写真風」テクスチャを生成（外部アセット0、総容量を最小化）
import * as THREE from 'three';
import { rng, vnoise, lerp, clamp } from './geo.js';

const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function T(c, { rep = null, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); }
  t.anisotropy = aniso;
  return t;
}
const rgb = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

// 周期的バリューノイズ(タイル可能)
function pnoise(x, y, P) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const hh = (a, b) => { a = ((a % P) + P) % P; b = ((b % P) + P) % P; let n = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967295; };
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hh(xi, yi), hh(xi + 1, yi), u), lerp(hh(xi, yi + 1), hh(xi + 1, yi + 1), u), v);
}
function tileField(N, cell, oct = 3) {
  const f = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let a = 0.5, fr = 1, s = 0, n = 0;
    for (let o = 0; o < oct; o++) { const P = (N / cell) * fr; s += a * pnoise(x / cell * fr, y / cell * fr, Math.round(P)); n += a; a *= 0.5; fr *= 2; }
    f[y * N + x] = s / n;
  }
  return f;
}

// 地面ディテール（グレー乗算用、平均0.5）
export function detailTex() {
  const N = 256, c = cv(N, N), x = c.getContext('2d'), im = x.createImageData(N, N);
  const f = tileField(N, 16, 4), r = rng(5);
  for (let i = 0; i < N * N; i++) {
    const v = 128 + (f[i] - 0.5) * 120 + (r() - 0.5) * 36;
    im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = clamp(v, 0, 255); im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return T(c, { rep: [1, 1] });
}

export function asphaltTex() {
  const W = 256, H = 512, c = cv(W, H), x = c.getContext('2d'), r = rng(11);
  x.fillStyle = '#3d3e41'; x.fillRect(0, 0, W, H);
  const im = x.getImageData(0, 0, W, H);
  const f = tileField(256, 8, 3);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = (j * W + i) * 4, n = (r() - 0.5) * 26 + (f[(j % 256) * 256 + i] - 0.5) * 30;
    im.data[k] += n; im.data[k + 1] += n; im.data[k + 2] += n * 1.05;
  }
  x.putImageData(im, 0, 0);
  // わだち
  for (const cx of [78, 178]) { const g = x.createLinearGradient(cx - 28, 0, cx + 28, 0); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.5, 'rgba(0,0,0,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(cx - 28, 0, 56, H); }
  // ひび
  x.strokeStyle = 'rgba(15,15,15,0.5)'; x.lineWidth = 1;
  for (let k = 0; k < 14; k++) { let px = r() * W, py = r() * H; x.beginPath(); x.moveTo(px, py); for (let s = 0; s < 6; s++) { px += (r() - 0.5) * 18; py += r() * 14; x.lineTo(px, py); } x.stroke(); }
  // 白線（外側線）と破線（中央線）
  x.fillStyle = 'rgba(235,235,225,0.92)';
  x.fillRect(16, 0, 4, H); x.fillRect(W - 20, 0, 4, H);
  x.fillStyle = 'rgba(240,240,230,0.9)';
  x.fillRect(126, 0, 4, 128); x.fillRect(126, 256, 4, 128);
  // 擦れ
  const im2 = x.getImageData(0, 0, W, H);
  for (let k = 0; k < im2.data.length; k += 4) if (im2.data[k] > 150 && r() < 0.3) { im2.data[k] -= 40; im2.data[k + 1] -= 40; im2.data[k + 2] -= 40; }
  x.putImageData(im2, 0, 0);
  const t = T(c, { rep: [1, 1] }); return t;
}

export function seaNormalTex() {
  const N = 256, c = cv(N, N), x = c.getContext('2d'), im = x.createImageData(N, N);
  const f = tileField(N, 24, 4);
  const g = (i, j) => f[((j + N) % N) * N + ((i + N) % N)];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const dx = (g(i + 1, j) - g(i - 1, j)) * 9, dy = (g(i, j + 1) - g(i, j - 1)) * 9, l = Math.hypot(dx, dy, 1);
    const k = (j * N + i) * 4;
    im.data[k] = (-dx / l * 0.5 + 0.5) * 255; im.data[k + 1] = (-dy / l * 0.5 + 0.5) * 255; im.data[k + 2] = (1 / l * 0.5 + 0.5) * 255; im.data[k + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return T(c, { rep: [1, 1], srgb: false });
}

export function barkTex() {
  const c = cv(64, 256), x = c.getContext('2d'), r = rng(3);
  x.fillStyle = '#7a6044'; x.fillRect(0, 0, 64, 256);
  for (let j = 0; j < 256; j += 16) { x.fillStyle = r() < 0.5 ? 'rgba(40,28,18,0.45)' : 'rgba(170,140,100,0.3)'; x.beginPath(); x.ellipse(32, j + 8, 36, 6, 0, 0, 7); x.fill(); }
  for (let k = 0; k < 260; k++) { x.fillStyle = rgb(60 + r() * 60, 45 + r() * 40, 30 + r() * 25, 0.5); x.fillRect(r() * 64, r() * 256, 2, 4); }
  return T(c);
}

export function frondTex() {
  const W = 256, H = 64, c = cv(W, H), x = c.getContext('2d'), r = rng(8);
  x.clearRect(0, 0, W, H);
  x.strokeStyle = '#5a7a2a'; x.lineWidth = 2; x.beginPath(); x.moveTo(0, H / 2); x.lineTo(W, H / 2); x.stroke();
  for (let i = 4; i < W - 6; i += 3) {
    const L = (H / 2 - 2) * (1 - Math.pow(i / W, 2.2) * 0.8);
    const g = 70 + r() * 50;
    for (const s of [-1, 1]) {
      x.strokeStyle = rgb(40 + r() * 25, g + 40, 25 + r() * 20, 0.95); x.lineWidth = 2.1;
      x.beginPath(); x.moveTo(i, H / 2); x.lineTo(i + 10, H / 2 + s * L); x.stroke();
    }
  }
  return T(c);
}

export function foliageTex() {
  const c = cv(128, 128), x = c.getContext('2d'), r = rng(21);
  x.fillStyle = '#2f5a27'; x.fillRect(0, 0, 128, 128);
  for (let k = 0; k < 900; k++) {
    const g = 60 + r() * 90; x.fillStyle = rgb(g * 0.55, g, g * 0.35, 0.55);
    x.beginPath(); x.ellipse(r() * 128, r() * 128, 2 + r() * 5, 1.5 + r() * 3, r() * 3, 0, 7); x.fill();
  }
  for (let k = 0; k < 250; k++) { x.fillStyle = `rgba(10,30,10,${0.3 + r() * 0.3})`; x.fillRect(r() * 128, r() * 128, 4, 3); }
  return T(c, { rep: [1, 1] });
}

export function rockTex(seed = 4, tone = [128, 120, 110]) {
  const N = 256, c = cv(N, N), x = c.getContext('2d'), im = x.createImageData(N, N), r = rng(seed);
  const f = tileField(N, 32, 5);
  for (let i = 0; i < N * N; i++) {
    const v = 0.55 + (f[i] - 0.5) * 1.1 + (r() - 0.5) * 0.12;
    im.data[i * 4] = tone[0] * v; im.data[i * 4 + 1] = tone[1] * v; im.data[i * 4 + 2] = tone[2] * v; im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  x.strokeStyle = 'rgba(20,18,15,0.4)'; x.lineWidth = 1.3;
  for (let k = 0; k < 40; k++) { let px = r() * N, py = r() * N; x.beginPath(); x.moveTo(px, py); for (let s = 0; s < 5; s++) { px += (r() - 0.5) * 30; py += (r() - 0.3) * 24; x.lineTo(px, py); } x.stroke(); }
  return T(c, { rep: [2, 2] });
}

export function basaltTex() {
  const W = 256, H = 256, c = cv(W, H), x = c.getContext('2d'), r = rng(31);
  for (let i = 0; i < 6; i++) {
    const t = 0.7 + r() * 0.35; x.fillStyle = rgb(70 * t, 66 * t, 62 * t); x.fillRect(i * W / 6, 0, W / 6, H);
    x.fillStyle = 'rgba(0,0,0,0.5)'; x.fillRect(i * W / 6, 0, 2, H);
  }
  for (let k = 0; k < 800; k++) { x.fillStyle = r() < 0.5 ? 'rgba(20,20,20,0.3)' : 'rgba(150,140,125,0.2)'; x.fillRect(r() * W, r() * H, 1 + r() * 3, 3 + r() * 14); }
  for (let k = 0; k < 120; k++) { x.fillStyle = `rgba(${90 + r() * 40},${120 + r() * 40},60,0.28)`; x.fillRect(r() * W, r() * H, 6 + r() * 12, 3); } // 苔
  for (let j = 0; j < 8; j++) { x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, r() * H, W, 1.5); }
  return T(c);
}

export function plasterTex(tone = [236, 230, 218], seed = 2) {
  const N = 256, c = cv(N, N), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = rgb(...tone); x.fillRect(0, 0, N, N);
  for (let k = 0; k < 1500; k++) { const v = (r() - 0.5) * 40; x.fillStyle = rgb(tone[0] + v, tone[1] + v, tone[2] + v, 0.4); x.fillRect(r() * N, r() * N, 2, 2); }
  // 窓
  for (const wx of [30, 150]) {
    x.fillStyle = '#e6e2d6'; x.fillRect(wx - 5, 85, 78, 82);
    const g = x.createLinearGradient(0, 90, 0, 162); g.addColorStop(0, '#9ec3df'); g.addColorStop(1, '#e8a974');
    x.fillStyle = g; x.fillRect(wx, 90, 68, 72);
    x.fillStyle = '#d5d0c4'; x.fillRect(wx + 32, 90, 4, 72); x.fillRect(wx, 124, 68, 3);
  }
  const grd = x.createLinearGradient(0, 0, 0, N); grd.addColorStop(0.75, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(60,50,30,0.35)'); x.fillStyle = grd; x.fillRect(0, 0, N, N);
  return T(c);
}

export function roofTex(tone = [70, 76, 90], seed = 6) {
  const N = 128, c = cv(N, N), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = rgb(...tone); x.fillRect(0, 0, N, N);
  for (let j = 0; j < N; j += 8) {
    for (let i = 0; i < N; i += 16) { const v = (r() - 0.5) * 24; x.fillStyle = rgb(tone[0] + v, tone[1] + v, tone[2] + v); x.fillRect(i + (j / 8 % 2) * 8, j, 15, 7); }
    x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(0, j + 7, N, 1);
  }
  return T(c, { rep: [3, 3] });
}

// ビル・店舗ファサード
export function facadeTex(floors, style, seed) {
  const W = 256, FH = 72, H = floors * FH, c = cv(W, H), x = c.getContext('2d'), r = rng(seed);
  const walls = [[222, 214, 196], [240, 240, 236], [200, 178, 150], [150, 160, 172], [226, 196, 180], [190, 205, 190]];
  const wc = walls[style % walls.length];
  x.fillStyle = rgb(...wc); x.fillRect(0, 0, W, H);
  for (let k = 0; k < 2200; k++) { const v = (r() - 0.5) * 36; x.fillStyle = rgb(wc[0] + v, wc[1] + v, wc[2] + v, 0.35); x.fillRect(r() * W, r() * H, 2, 2); }
  const glassGrad = (y0, h) => { const g = x.createLinearGradient(0, y0, 0, y0 + h); g.addColorStop(0, '#7fa6c8'); g.addColorStop(0.55, '#c7d3dc'); g.addColorStop(1, '#f0b27a'); return g; };
  const cols = style % 3 === 2 ? 4 : 5, cw = W / cols;
  for (let f = 1; f < floors; f++) {
    const y0 = H - (f + 1) * FH;
    for (let i = 0; i < cols; i++) {
      const wx = i * cw + cw * 0.17, ww = cw * 0.66, wy = y0 + 16, wh = 40;
      x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      const lit = r() < 0.25;
      x.fillStyle = lit ? '#ffd88a' : glassGrad(wy, wh); x.fillRect(wx, wy, ww, wh);
      if (!lit) { x.fillStyle = 'rgba(255,255,255,0.18)'; x.beginPath(); x.moveTo(wx, wy + wh); x.lineTo(wx + ww * 0.5, wy); x.lineTo(wx + ww * 0.75, wy); x.lineTo(wx + ww * 0.25, wy + wh); x.fill(); }
      x.fillStyle = 'rgba(60,60,60,0.8)'; x.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      if (style % 2 === 1) { x.fillStyle = 'rgba(80,80,80,0.85)'; x.fillRect(wx - 6, wy + wh - 4, ww + 12, 7); for (let b = 0; b < 8; b++) x.fillRect(wx - 6 + b * (ww + 12) / 7, wy + wh - 18, 2, 14); }
    }
    x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(0, y0 + FH - 2, W, 2);
  }
  // 1階店舗
  const y1 = H - FH;
  x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, y1, W, 3);
  const shopCols = [['#d33', '#fff'], ['#2a7', '#fff'], ['#e90', '#222'], ['#36b', '#fff'], ['#b4a', '#fff']];
  const sc = shopCols[Math.floor(r() * shopCols.length)];
  x.fillStyle = sc[0]; x.fillRect(8, y1 + 6, W - 16, 18);
  x.fillStyle = sc[1]; x.font = 'bold 14px sans-serif'; x.textBaseline = 'middle';
  const names = ['ベーカリー', '薬局', '居酒屋', 'ラーメン', '不動産', 'カフェ', '美容室', '糸島市農協', 'コンビニ', '食堂'];
  x.fillText(names[Math.floor(r() * names.length)], 16, y1 + 15);
  x.fillStyle = 'rgba(30,40,50,0.9)'; x.fillRect(10, y1 + 28, W - 20, 38);
  const g = x.createLinearGradient(0, y1 + 28, 0, y1 + 66); g.addColorStop(0, '#506a80'); g.addColorStop(1, '#d9a070'); x.fillStyle = g; x.fillRect(14, y1 + 31, W - 28, 32);
  x.fillStyle = 'rgba(255,230,160,0.55)'; x.fillRect(W * 0.35, y1 + 31, 36, 32);
  for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? sc[0] : '#fff'; x.fillRect(8 + i * (W - 16) / 6, y1 + 24, (W - 16) / 6, 6); }
  // 汚れ
  const gd = x.createLinearGradient(0, 0, 0, H); gd.addColorStop(0, 'rgba(60,50,40,0.15)'); gd.addColorStop(0.2, 'rgba(0,0,0,0)'); gd.addColorStop(1, 'rgba(0,0,0,0.12)'); x.fillStyle = gd; x.fillRect(0, 0, W, H);
  return T(c);
}

export function signTex(kind) {
  const c = cv(256, 256), x = c.getContext('2d'); x.textAlign = 'center'; x.textBaseline = 'middle';
  if (kind === 'speed') {
    x.fillStyle = '#f4f4f0'; x.fillRect(0, 0, 256, 256); x.fillStyle = '#d02020'; x.beginPath(); x.arc(128, 128, 120, 0, 7); x.fill();
    x.fillStyle = '#fff'; x.beginPath(); x.arc(128, 128, 88, 0, 7); x.fill();
    x.fillStyle = '#111'; x.font = 'bold 96px sans-serif'; x.fillText('40', 128, 134);
  } else if (kind === 'tour') {
    x.fillStyle = '#0d5da8'; x.fillRect(0, 0, 256, 256); x.strokeStyle = '#fff'; x.lineWidth = 6; x.strokeRect(10, 10, 236, 236);
    x.fillStyle = '#fff'; x.font = 'bold 54px sans-serif'; x.fillText('糸島', 128, 90); x.font = 'bold 28px sans-serif'; x.fillText('夫婦岩 ←', 128, 150); x.fillText('白糸の滝 →', 128, 195);
  } else {
    x.fillStyle = '#ffd400'; x.beginPath(); x.moveTo(128, 8); x.lineTo(250, 128); x.lineTo(128, 248); x.lineTo(6, 128); x.closePath(); x.fill();
    x.strokeStyle = '#111'; x.lineWidth = 8; x.stroke(); x.fillStyle = '#111'; x.font = 'bold 120px sans-serif'; x.fillText('⤴', 128, 130);
  }
  return T(c);
}

export function labelTex(text, sub, bg = '#17202a', fg = '#fff', w = 512, h = 128) {
  const c = cv(w, h), x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h); x.strokeStyle = fg; x.lineWidth = 5; x.strokeRect(6, 6, w - 12, h - 12);
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `bold ${sub ? h * 0.44 : h * 0.5}px sans-serif`; x.fillText(text, w / 2, sub ? h * 0.38 : h / 2);
  if (sub) { x.font = `${h * 0.22}px sans-serif`; x.fillText(sub, w / 2, h * 0.76); }
  return T(c);
}

// 店舗ファサード（カフェ等）
export function cafeTex(name, main, seed) {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = main; x.fillRect(0, 0, W, H);
  for (let k = 0; k < 2500; k++) { x.fillStyle = `rgba(${r() < .5 ? 0 : 255},${r() < .5 ? 0 : 255},${r() < .5 ? 0 : 255},0.05)`; x.fillRect(r() * W, r() * H, 3, 3); }
  x.fillStyle = '#fff7e8'; x.fillRect(20, 14, W - 40, 56);
  x.fillStyle = '#243040'; x.font = 'bold 36px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(name, W / 2, 43);
  for (let i = 0; i < 12; i++) { x.fillStyle = i % 2 ? '#e8473a' : '#fff'; x.fillRect(14 + i * (W - 28) / 12, 76, (W - 28) / 12, 30); }
  const g = x.createLinearGradient(0, 112, 0, 232); g.addColorStop(0, '#6f93b3'); g.addColorStop(1, '#f1b27b');
  for (const wx of [30, 270]) { x.fillStyle = '#3a2a1c'; x.fillRect(wx - 5, 112, 220, 124); x.fillStyle = g; x.fillRect(wx, 117, 210, 114); x.fillStyle = '#3a2a1c'; x.fillRect(wx + 103, 117, 5, 114); }
  x.fillStyle = 'rgba(255,255,255,0.2)'; x.fillRect(40, 120, 30, 110);
  return T(c);
}

export function bodyTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#12b5a8'; x.fillRect(0, 0, W, H);
  const cols = ['#ff4f8b', '#ffd23f', '#ffffff', '#ff8a3c'];
  for (let i = 0; i < 8; i++) { x.fillStyle = cols[i % 4]; x.fillRect(0, 160 + i * 0, W, 0); }
  x.fillStyle = '#ff4f8b'; x.fillRect(0, 150, W, 26); x.fillStyle = '#ffd23f'; x.fillRect(0, 182, W, 14); x.fillStyle = '#fff'; x.fillRect(0, 202, W, 6);
  for (let i = 0; i < 9; i++) { // 花柄
    const px = 28 + i * 58, py = 70 + (i % 2) * 24;
    x.fillStyle = '#ffd23f'; for (let a = 0; a < 6; a++) { x.beginPath(); x.ellipse(px + Math.cos(a * 1.047) * 13, py + Math.sin(a * 1.047) * 13, 9, 6, a * 1.047, 0, 7); x.fill(); }
    x.fillStyle = '#ff4f8b'; x.beginPath(); x.arc(px, py, 7, 0, 7); x.fill();
  }
  x.strokeStyle = 'rgba(255,255,255,0.8)'; x.lineWidth = 3; x.beginPath(); for (let i = 0; i <= W; i += 8) x.lineTo(i, 130 + Math.sin(i * 0.12) * 6); x.stroke();
  for (let k = 0; k < 1500; k++) { x.fillStyle = `rgba(255,255,255,${Math.random() * 0.06})`; x.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
  x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(0, 232, W, 24);
  return T(c);
}
export function canopyTex() {
  const c = cv(256, 256), x = c.getContext('2d');
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#ffd23f' : '#ff4f8b'; x.fillRect(i * 32, 0, 32, 256); }
  for (let k = 0; k < 800; k++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.06})`; x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
  return T(c);
}
export function tireTex() {
  const c = cv(128, 64), x = c.getContext('2d');
  x.fillStyle = '#1b1b1d'; x.fillRect(0, 0, 128, 64);
  x.fillStyle = '#2c2c2f'; for (let i = 0; i < 128; i += 8) x.fillRect(i, 0, 4, 64);
  return T(c);
}

export function fallsTex() {
  const W = 128, H = 256, c = cv(W, H), x = c.getContext('2d'), r = rng(9);
  const g = x.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#cfe8f2'); g.addColorStop(0.5, '#ffffff'); g.addColorStop(1, '#bcdbe8');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  for (let k = 0; k < 90; k++) {
    const px = r() * W, py = r() * H, L = 30 + r() * 90, a = 0.2 + r() * 0.5;
    for (const oy of [0, -H, H]) { x.strokeStyle = r() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(130,180,205,${a})`; x.lineWidth = 1 + r() * 3; x.beginPath(); x.moveTo(px, py + oy); x.lineTo(px + (r() - 0.5) * 4, py + L + oy); x.stroke(); }
  }
  return T(c, { rep: [1, 1] });
}
export function glowTex() {
  const c = cv(128, 128), x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.7)'); g.addColorStop(0.5, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); return T(c);
}
export function umbrellaTex() {
  const c = cv(64, 64), x = c.getContext('2d'), cols = ['#ff4f6d', '#fff', '#2d9cdb', '#fff'];
  for (let i = 0; i < 8; i++) { x.fillStyle = cols[i % 4]; x.fillRect(i * 8, 0, 8, 64); }
  return T(c);
}
export function stripeTex(a, b, n = 8) {
  const c = cv(128, 64), x = c.getContext('2d');
  for (let i = 0; i < n; i++) { x.fillStyle = i % 2 ? a : b; x.fillRect(i * 128 / n, 0, 128 / n, 64); }
  return T(c);
}
export function itoasaiTex() {
  const W = 1024, H = 256, c = cv(W, H), x = c.getContext('2d'), r = rng(77);
  x.fillStyle = '#f6f1e4'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#2e8b3e'; x.fillRect(0, 0, W, 78);
  x.fillStyle = '#fff'; x.font = 'bold 54px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('JA糸島産直市場  伊都菜彩', W / 2, 40);
  x.fillStyle = '#ffd23f'; x.font = 'bold 20px sans-serif'; x.fillText('とれたて・新鮮・糸島の恵み', W / 2, 66);
  const cols = ['#e63946', '#f4a261', '#2a9d8f', '#e9c46a', '#8ac926', '#9b5de5', '#ff7b00'];
  for (let i = 0; i < 18; i++) { // 野菜の山
    const px = 30 + i * 56, py = 150 + (i % 2) * 8; x.fillStyle = cols[i % cols.length];
    for (let k = 0; k < 7; k++) { x.beginPath(); x.arc(px + (r() - 0.5) * 32, py + r() * 36, 10 + r() * 6, 0, 7); x.fill(); }
  }
  x.fillStyle = 'rgba(40,30,20,0.55)'; x.fillRect(0, 205, W, 51);
  x.fillStyle = 'rgba(255,255,255,0.12)'; for (let i = 0; i < 6; i++) x.fillRect(i * 170 + 20, 90, 120, 110);
  return T(c);
}
export function stationTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#e9e6dc'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#1d4e89'; x.fillRect(0, 0, W, 70); x.fillStyle = '#fff'; x.font = 'bold 44px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('筑前前原駅', W / 2, 36);
  x.font = '18px sans-serif'; x.fillText('Chikuzen-Maebaru Sta.', W / 2, 60);
  const g = x.createLinearGradient(0, 90, 0, 220); g.addColorStop(0, '#6c92b2'); g.addColorStop(1, '#f0b17c');
  for (let i = 0; i < 4; i++) { x.fillStyle = '#42505f'; x.fillRect(22 + i * 122, 90, 106, 140); x.fillStyle = g; x.fillRect(27 + i * 122, 95, 96, 130); x.fillStyle = '#42505f'; x.fillRect(73 + i * 122, 95, 4, 130); }
  x.fillStyle = '#fff'; x.beginPath(); x.arc(W / 2, 100, 0, 0, 7); x.fill();
  return T(c);
}
