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

// レース専用コースリボン（帯道路）テクスチャ：濃いグレーアスファルト＋両端白縁線＋赤白縁石＋センター破線
export function courseRibbonTex() {
  const W = 256, H = 512, c = cv(W, H), x = c.getContext('2d'), r = rng(42);
  // 一般道路(#3d3e41)よりも引き締まったレーシング濃グレー(#222327)
  x.fillStyle = '#222327';
  x.fillRect(0, 0, W, H);
  const im = x.getImageData(0, 0, W, H);
  const f = tileField(256, 8, 3);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = (j * W + i) * 4;
      const n = (r() - 0.5) * 20 + (f[(j % 256) * 256 + i] - 0.5) * 24;
      im.data[k] = clamp(im.data[k] + n, 0, 255);
      im.data[k + 1] = clamp(im.data[k + 1] + n, 0, 255);
      im.data[k + 2] = clamp(im.data[k + 2] + n * 1.08, 0, 255);
    }
  }
  x.putImageData(im, 0, 0);

  // レーシングライン（タイヤ摩擦痕）
  for (const cx of [80, 176]) {
    const g = x.createLinearGradient(cx - 28, 0, cx + 28, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(10,10,14,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(cx - 28, 0, 56, H);
  }

  // 両端の鮮明な白縁線（コース境界が既存道路上でも一目で判別できる）
  x.fillStyle = '#ffffff';
  x.fillRect(4, 0, 18, H);
  x.fillRect(W - 22, 0, 18, H);

  // 外側赤白縁石（マリオカート調レーシングエッジ）
  const kerbH = 32;
  for (let j = 0; j < H; j += kerbH) {
    const isRed = (Math.floor(j / kerbH) % 2 === 0);
    x.fillStyle = isRed ? '#e53935' : '#ffffff';
    x.fillRect(0, j, 4, kerbH);
    x.fillRect(W - 4, j, 4, kerbH);
  }

  // センターガイド破線
  x.fillStyle = 'rgba(255,255,255,0.75)';
  const dashH = 48, totalH = 80;
  for (let j = 0; j < H; j += totalH) {
    x.fillRect(W / 2 - 2, j, 4, dashH);
  }

  const t = T(c, { rep: [1, 1] });
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

// コーナー手前 路面シェブロン（矢羽）サイン
export function roadChevronTex() {
  const W = 128, H = 128, c = cv(W, H), x = c.getContext('2d');
  x.clearRect(0, 0, W, H);
  x.fillStyle = '#ffea00';
  x.strokeStyle = '#222222';
  x.lineWidth = 3;

  const drawChevron = (y) => {
    x.beginPath();
    x.moveTo(W / 2, y);
    x.lineTo(W - 16, y + 34);
    x.lineTo(W - 28, y + 42);
    x.lineTo(W / 2, y + 16);
    x.lineTo(28, y + 42);
    x.lineTo(16, y + 34);
    x.closePath();
    x.fill();
    x.stroke();
  };

  drawChevron(16);
  drawChevron(62);

  return T(c);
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

// ==========================================
// レース・アイテム用テクスチャ（プロシージャルCanvas生成）
// ==========================================

// AI/プレイヤーごとのトゥクトゥク車体テクスチャ
export function bodyCustomTex({
  primary = '#12b5a8',
  stripe1 = '#ff4f8b',
  stripe2 = '#ffd23f',
  accent = '#ffffff',
  num = '1',
  name = 'ITOSHIMA',
} = {}) {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = primary; x.fillRect(0, 0, W, H);
  // レーシングストライプ
  x.fillStyle = stripe1; x.fillRect(0, 145, W, 28);
  x.fillStyle = stripe2; x.fillRect(0, 178, W, 16);
  x.fillStyle = accent; x.fillRect(0, 198, W, 8);
  // ゼッケンナンバーサークル
  for (const cx of [120, 392]) {
    x.fillStyle = '#ffffff'; x.beginPath(); x.arc(cx, 80, 42, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#222222'; x.lineWidth = 4; x.stroke();
    x.fillStyle = '#111111'; x.font = '900 52px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(num, cx, 83);
  }
  // チーム名 / スポンサーロゴ
  x.fillStyle = accent; x.font = 'bold 26px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(name, W / 2, 38);
  // レーシングチェッカー帯
  const cw = 16, ch = 8;
  for (let i = 0; i < W; i += cw) {
    x.fillStyle = (Math.floor(i / cw) % 2 === 0) ? '#ffffff' : '#111111';
    x.fillRect(i, 212, cw, ch);
  }
  // 汚し・微細ノイズ
  for (let k = 0; k < 1200; k++) {
    x.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`;
    x.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  return T(c);
}

// アイテムボックス（？マークキューブ）
export function itemBoxTex() {
  const S = 256, c = cv(S, S), x = c.getContext('2d');
  // 輝くグラデーション背景
  const g = x.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S / 2);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.3, '#ffd644');
  g.addColorStop(0.7, '#ff8a24');
  g.addColorStop(1, '#ff3b30');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  // 枠線
  x.strokeStyle = '#ffffff'; x.lineWidth = 14; x.strokeRect(7, 7, S - 14, S - 14);
  x.strokeStyle = '#ffdd33'; x.lineWidth = 6; x.strokeRect(17, 17, S - 34, S - 34);
  // 疑問符「？」
  x.fillStyle = '#ffffff'; x.font = '900 170px "Impact", sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = 16; x.shadowOffsetX = 4; x.shadowOffsetY = 6;
  x.fillText('?', S / 2, S / 2 - 6);
  x.shadowColor = 'transparent';
  return T(c);
}

// アイテムHUDアイコン：つまんでごらんの卵
export function eggIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 背景サークル
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#fffbe6'); bg.addColorStop(1, '#ffe58f');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#fa8c16'; x.lineWidth = 4; x.stroke();
  // 卵の殻（ふっくらとした美しい卵）
  x.save();
  x.translate(64, 66);
  x.fillStyle = '#fffdf7';
  x.beginPath();
  x.moveTo(0, -42);
  x.bezierCurveTo(32, -42, 34, 30, 0, 36);
  x.bezierCurveTo(-34, 30, -32, -42, 0, -42);
  x.fill();
  x.strokeStyle = '#e8d8be'; x.lineWidth = 3; x.stroke();
  // 濃厚な黄身（「つまんでごらん」のトレードマーク）
  const yg = x.createRadialGradient(-2, -6, 2, 0, 0, 20);
  yg.addColorStop(0, '#ffa940'); yg.addColorStop(0.7, '#fa541c'); yg.addColorStop(1, '#d4380d');
  x.fillStyle = yg; x.beginPath(); x.arc(0, 2, 17, 0, Math.PI * 2); x.fill();
  // つまむ指のシルエット
  x.fillStyle = '#fce7d2'; x.strokeStyle = '#d48872'; x.lineWidth = 2;
  x.beginPath(); x.roundRect(-8, -26, 16, 20, 6); x.fill(); x.stroke();
  x.restore();
  // ラベル文字
  x.fillStyle = '#871400'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('つまんでごらん', 64, 116);
  return T(c);
}

// アイテムHUDアイコン：糸島牡蠣の殻
export function oysterIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#f0f5ff'); bg.addColorStop(1, '#adc6ff');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#2f54eb'; x.lineWidth = 4; x.stroke();
  // 牡蠣の殻（層状のごつごつ殻）
  x.save();
  x.translate(64, 60);
  x.fillStyle = '#595959';
  x.beginPath();
  x.ellipse(0, 0, 42, 28, -0.2, 0, Math.PI * 2);
  x.fill(); x.strokeStyle = '#262626'; x.lineWidth = 3; x.stroke();
  // 殻の内側の真珠層
  x.fillStyle = '#e6f7ff';
  x.beginPath();
  x.ellipse(4, 2, 32, 20, -0.2, 0, Math.PI * 2);
  x.fill();
  // ぷりぷりの身
  const mg = x.createRadialGradient(8, 2, 2, 6, 2, 16);
  mg.addColorStop(0, '#ffffff'); mg.addColorStop(0.7, '#fff1b8'); mg.addColorStop(1, '#876800');
  x.fillStyle = mg;
  x.beginPath();
  x.ellipse(6, 2, 18, 12, -0.2, 0, Math.PI * 2);
  x.fill();
  x.restore();
  // ラベル文字
  x.fillStyle = '#061178'; x.font = 'bold 15px sans-serif'; x.textAlign = 'center';
  x.fillText('糸島カキの殻', 64, 116);
  return T(c);
}

// アイテムHUDアイコン：またいちの塩（ダッシュキノコ相当）
export function saltIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 海とダッシュの青グラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#e6fffb'); bg.addColorStop(0.6, '#5cdbd3'); bg.addColorStop(1, '#006d75');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#08979c'; x.lineWidth = 4; x.stroke();
  // ブーストの炎
  x.save();
  x.translate(64, 54);
  const fg = x.createRadialGradient(0, 16, 2, 0, 0, 36);
  fg.addColorStop(0, '#ffffff'); fg.addColorStop(0.4, '#40a9ff'); fg.addColorStop(1, 'rgba(9,109,217,0)');
  x.fillStyle = fg;
  x.beginPath();
  x.arc(0, 0, 36, 0, Math.PI * 2);
  x.fill();
  // 塩の結晶（正八面体 / ひし形）
  x.fillStyle = '#ffffff';
  x.beginPath();
  x.moveTo(0, -32); x.lineTo(24, -4); x.lineTo(0, 24); x.lineTo(-24, -4); x.closePath();
  x.fill();
  x.strokeStyle = '#87e8de'; x.lineWidth = 2.5; x.stroke();
  // 結晶のきらめき
  x.fillStyle = '#08979c'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('塩', 0, 2);
  x.restore();
  x.fillStyle = '#ffffff'; x.font = 'bold 14px sans-serif'; x.textAlign = 'center';
  x.fillText('またいちの塩', 64, 114);
  return T(c);
}

// アイテムHUDアイコン：糸島天然真鯛（無敵スター相当）
export function seaBreamIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 黄金・無敵のレインボーグラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#fffbe6'); bg.addColorStop(0.4, '#ffd666'); bg.addColorStop(0.8, '#fa8c16'); bg.addColorStop(1, '#eb2f96');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#ffd666'; x.lineWidth = 5; x.stroke();
  // 輝く真鯛の魚体（めでたい紅赤と金）
  x.save();
  x.translate(64, 56);
  // 鯛の体
  const tg = x.createLinearGradient(-30, -18, 30, 18);
  tg.addColorStop(0, '#ff7875'); tg.addColorStop(0.5, '#f5222d'); tg.addColorStop(1, '#820014');
  x.fillStyle = tg;
  x.beginPath();
  x.moveTo(-32, 0);
  x.quadraticCurveTo(-14, -26, 18, -12);
  x.lineTo(34, -22); x.lineTo(26, 0); x.lineTo(34, 22);
  x.lineTo(18, 12);
  x.quadraticCurveTo(-14, 26, -32, 0);
  x.fill();
  x.strokeStyle = '#fff1b8'; x.lineWidth = 2; x.stroke();
  // 背びれ（金）
  x.fillStyle = '#ffd666';
  x.beginPath();
  x.moveTo(-10, -22); x.lineTo(0, -32); x.lineTo(10, -24); x.lineTo(16, -14);
  x.fill();
  // つぶらな目（金と黒）
  x.fillStyle = '#ffffff'; x.beginPath(); x.arc(-20, -4, 5, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#111111'; x.beginPath(); x.arc(-21, -4, 3, 0, Math.PI * 2); x.fill();
  x.restore();
  x.fillStyle = '#fff'; x.font = 'bold 14px sans-serif'; x.textAlign = 'center';
  x.fillText('糸島天然真鯛', 64, 114);
  return T(c);
}

// ニワトリの3Dモデル用テクスチャ（つまんでごらん）
export function chickenTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.fillStyle = '#fafafa'; x.fillRect(0, 0, S, S);
  // 羽毛のディテール
  x.fillStyle = '#eeeeee';
  for (let i = 0; i < 200; i++) x.fillRect(Math.random() * S, Math.random() * S, 3, 2);
  // 赤いトサカ領域
  x.fillStyle = '#d9363e'; x.fillRect(0, 0, 48, 48);
  // 黄色いくちばし領域
  x.fillStyle = '#fadb14'; x.fillRect(48, 0, 32, 32);
  // 目
  x.fillStyle = '#111111'; x.beginPath(); x.arc(96, 20, 6, 0, Math.PI * 2); x.fill();
  return T(c);
}

// 牡蠣殻の3Dモデル用テクスチャ
export function oysterShell3DTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.fillStyle = '#8c8c8c'; x.fillRect(0, 0, S, S);
  // 縞模様（層状の石灰質）
  for (let j = 0; j < S; j += 6) {
    x.fillStyle = j % 12 ? '#595959' : '#bfbfbf';
    x.fillRect(0, j, S, 4);
  }
  // 泥や海藻の汚れ
  for (let k = 0; k < 600; k++) {
    x.fillStyle = `rgba(38,48,32,${Math.random() * 0.4})`;
    x.fillRect(Math.random() * S, Math.random() * S, 4, 3);
  }
  return T(c);
}

// スタート/フィニッシュライン（チェッカーフラッグ）
export function checkerTex() {
  const W = 256, H = 64, c = cv(W, H), x = c.getContext('2d');
  const sz = 16;
  for (let i = 0; i < W; i += sz) {
    for (let j = 0; j < H; j += sz) {
      x.fillStyle = ((i / sz + j / sz) % 2 === 0) ? '#ffffff' : '#141414';
      x.fillRect(i, j, sz, sz);
    }
  }
  return T(c);
}

// コース縁石（赤白ゼブラ）
export function kerbTex() {
  const W = 256, H = 64, c = cv(W, H), x = c.getContext('2d');
  const sz = 32;
  for (let i = 0; i < W; i += sz) {
    x.fillStyle = (Math.floor(i / sz) % 2 === 0) ? '#d9363e' : '#f5f5f5';
    x.fillRect(i, 0, sz, H);
  }
  return T(c, { rep: [1, 1] });
}

// コーナー誘導看板（イエローにブラックの「>>>」）
export function arrowSignTex() {
  const W = 256, H = 128, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#ffd666'; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#111111'; x.lineWidth = 8; x.strokeRect(4, 4, W - 8, H - 8);
  x.fillStyle = '#111111'; x.font = '900 84px sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('▶▶▶', W / 2, H / 2);
  return T(c);
}

// 「製塩所 工房とったん」看板
export function tottanSignTex() {
  const W = 512, H = 128, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#f0f5ff'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#096dd9'; x.fillRect(0, 0, W, 42);
  x.fillStyle = '#ffffff'; x.font = 'bold 26px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('製塩所 工房とったん', W / 2, 21);
  x.fillStyle = '#1f1f1f'; x.font = 'bold 38px serif';
  x.fillText('またいちの塩', W / 2, 82);
  return T(c);
}

// アイテムHUDアイコン：糸島物語の牛乳（巨大化・メガキノコ相当）
export function milkIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // フレッシュな牧場グリーンとミルクホワイトのグラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#ffffff'); bg.addColorStop(0.5, '#b7eb8f'); bg.addColorStop(1, '#389e0d');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#52c41a'; x.lineWidth = 4; x.stroke();

  // 巨大化パワーの放射スター
  x.save();
  x.translate(64, 50);
  x.strokeStyle = 'rgba(255,255,255,0.7)'; x.lineWidth = 2;
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
    x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(a) * 34, Math.sin(a) * 34); x.stroke();
  }
  // 牛乳瓶のシルエット
  x.fillStyle = '#ffffff';
  x.beginPath();
  x.roundRect(-16, -26, 32, 10, 3); // 瓶の口
  x.roundRect(-20, -16, 40, 48, 8); // 瓶の胴体
  x.fill();
  x.strokeStyle = '#237804'; x.lineWidth = 2.5;
  x.beginPath();
  x.roundRect(-16, -26, 32, 10, 3);
  x.roundRect(-20, -16, 40, 48, 8);
  x.stroke();

  // ボトルラベル（赤と緑）
  x.fillStyle = '#ff4d4f'; x.fillRect(-18, -4, 36, 16);
  x.fillStyle = '#ffffff'; x.font = 'bold 10px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('糸島牛乳', 0, 4);

  // 巨大化アイコンマーク「BIG!」
  x.fillStyle = '#ffd666'; x.font = '900 13px sans-serif';
  x.strokeStyle = '#111'; x.lineWidth = 3;
  x.strokeText('MEGA', 0, 24);
  x.fillText('MEGA', 0, 24);
  x.restore();

  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('糸島物語の牛乳', 64, 114);
  return T(c);
}

// アイテムHUDアイコン：前原の山笠（高速自動突進・キラー相当）
export function yamakasaIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 祭り・情熱の深紅と炎ゴールドのグラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#fff1b8'); bg.addColorStop(0.4, '#ff7875'); bg.addColorStop(0.8, '#d4380d'); bg.addColorStop(1, '#5c0011');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#ffd666'; x.lineWidth = 4.5; x.stroke();

  // 突進スピードライン
  x.save();
  x.translate(64, 52);
  x.strokeStyle = 'rgba(255,235,160,0.6)'; x.lineWidth = 2.5;
  for (let i = -2; i <= 2; i++) {
    x.beginPath(); x.moveTo(-38, i * 12); x.lineTo(38, i * 12); x.stroke();
  }

  // 山笠神輿の唐破風屋根
  x.fillStyle = '#111111';
  x.beginPath();
  x.moveTo(-28, -8); x.quadraticCurveTo(0, -26, 28, -8);
  x.lineTo(24, -4); x.quadraticCurveTo(0, -18, -24, -4); x.closePath();
  x.fill();
  x.strokeStyle = '#ffd666'; x.lineWidth = 2; x.stroke();

  // 頂点の金鳳凰飾り
  x.fillStyle = '#ffd666';
  x.beginPath(); x.arc(0, -22, 5, 0, Math.PI * 2); x.fill();

  // 提灯（赤と白）
  const mkLantern = (lx, ly, txt) => {
    x.fillStyle = '#ffffff'; x.beginPath(); x.roundRect(lx - 7, ly - 9, 14, 18, 4); x.fill();
    x.strokeStyle = '#cf1322'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#cf1322'; x.font = 'bold 9px serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(txt, lx, ly);
  };
  mkLantern(-14, 6, '前');
  mkLantern(14, 6, '原');

  // 山笠台舁き縄飾り
  x.fillStyle = '#faad14';
  x.fillRect(-22, 16, 44, 7);
  x.restore();

  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('前原の山笠', 64, 114);
  return T(c);
}

// 7. アイテムHUDアイコン：糸島あまおう（苺・バナナ相当スリッパートラップ）
export function amaouIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // スイートなピンク・レッドのグラデーション背景
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#fff0f6'); bg.addColorStop(0.5, '#ffadd2'); bg.addColorStop(1, '#eb2f96');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#c41d7f'; x.lineWidth = 4; x.stroke();

  // あまおう苺本体（大粒で真っ赤・ツヤツヤ）
  x.save();
  x.translate(64, 58);

  // 苺の果実
  const berryGrad = x.createRadialGradient(-6, -6, 4, 0, 8, 38);
  berryGrad.addColorStop(0, '#ff7875');
  berryGrad.addColorStop(0.3, '#ff4d4f');
  berryGrad.addColorStop(0.8, '#d9363e');
  berryGrad.addColorStop(1, '#820014');
  x.fillStyle = berryGrad;
  x.beginPath();
  x.moveTo(0, 34);
  x.bezierCurveTo(28, 22, 34, -14, 18, -26);
  x.bezierCurveTo(8, -32, -8, -32, -18, -26);
  x.bezierCurveTo(-34, -14, -28, 22, 0, 34);
  x.fill();
  x.strokeStyle = '#5c0011'; x.lineWidth = 2; x.stroke();

  // つぶつぶ種（金色の小粒）
  x.fillStyle = '#fffb8f';
  const seeds = [
    [-12, -14], [0, -16], [12, -14],
    [-18, -4], [-6, -4], [6, -4], [18, -4],
    [-12, 8], [0, 8], [12, 8],
    [-6, 18], [6, 18], [0, 26]
  ];
  for (const [sx, sy] of seeds) {
    x.beginPath(); x.ellipse(sx, sy, 1.4, 2.2, 0.15, 0, Math.PI * 2); x.fill();
  }

  // 果実のハイライト（光沢）
  x.fillStyle = 'rgba(255, 255, 255, 0.45)';
  x.beginPath();
  x.ellipse(-12, -12, 8, 16, -0.4, 0, Math.PI * 2);
  x.fill();

  // ヘタ・緑の葉
  x.fillStyle = '#52c41a';
  x.strokeStyle = '#237804'; x.lineWidth = 1.5;
  for (const angle of [-0.9, -0.4, 0, 0.4, 0.9]) {
    x.save();
    x.translate(0, -28);
    x.rotate(angle);
    x.beginPath();
    x.moveTo(0, 0); x.quadraticCurveTo(5, -14, 0, -18); x.quadraticCurveTo(-5, -14, 0, 0);
    x.fill(); x.stroke();
    x.restore();
  }
  // 茎
  x.fillStyle = '#237804';
  x.fillRect(-2, -36, 4, 10);
  x.restore();

  // ラベル
  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('糸島あまおう', 64, 114);
  return T(c);
}

// 8. アイテムHUDアイコン：玄界灘のイカ（イカ墨・視界ブラー妨害）
export function squidIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 玄界灘の深海・群青グラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#002766'); bg.addColorStop(0.6, '#001529'); bg.addColorStop(1, '#000000');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#1890ff'; x.lineWidth = 4; x.stroke();

  x.save();
  x.translate(64, 54);

  // イカ墨スプラッシュ背景
  x.fillStyle = '#141414';
  x.beginPath();
  x.arc(0, 10, 30, 0, Math.PI * 2);
  x.fill();
  // 墨の飛び散り
  for (const [bx, by, br] of [[-28, -12, 6], [24, -18, 5], [-24, 26, 7], [26, 22, 6], [0, 34, 5]]) {
    x.beginPath(); x.arc(bx, by, br, 0, Math.PI * 2); x.fill();
  }

  // イカの胴体（呼鈴型・透き通る白とピンク）
  const sqGrad = x.createLinearGradient(0, -32, 0, 10);
  sqGrad.addColorStop(0, '#ffffff'); sqGrad.addColorStop(0.7, '#e6f7ff'); sqGrad.addColorStop(1, '#ffadd2');
  x.fillStyle = sqGrad;
  x.beginPath();
  x.moveTo(0, -34);
  x.lineTo(16, -10); x.lineTo(26, -4); x.lineTo(14, 4);
  x.lineTo(10, 16); x.lineTo(-10, 16);
  x.lineTo(-14, 4); x.lineTo(-26, -4); x.lineTo(-16, -10);
  x.closePath();
  x.fill();
  x.strokeStyle = '#91d5ff'; x.lineWidth = 2; x.stroke();

  // イカの目（黒と金）
  x.fillStyle = '#ffd666';
  x.beginPath(); x.arc(-5, 12, 3, 0, Math.PI * 2); x.arc(5, 12, 3, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#111111';
  x.beginPath(); x.arc(-5, 12, 1.8, 0, Math.PI * 2); x.arc(5, 12, 1.8, 0, Math.PI * 2); x.fill();

  // 触手・ゲソ（下へ伸びる）
  x.strokeStyle = '#ffffff'; x.lineWidth = 2.5; x.lineCap = 'round';
  for (const tx of [-7, -3, 3, 7]) {
    x.beginPath(); x.moveTo(tx, 16); x.quadraticCurveTo(tx * 1.6, 26, tx * 1.2, 36); x.stroke();
  }
  x.restore();

  // ラベル
  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('玄界灘のイカ', 64, 114);
  return T(c);
}

// 9. アイテムHUDアイコン：糸島豚（突進ダッシュ＋弾き飛ばしタックル）
export function porkIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 熱血・突進のレッドオレンジグラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#fff7e6'); bg.addColorStop(0.5, '#ffa940'); bg.addColorStop(1, '#d4380d');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#fa541c'; x.lineWidth = 4; x.stroke();

  x.save();
  x.translate(64, 52);

  // 突進スピードライン
  x.strokeStyle = 'rgba(255,255,255,0.7)'; x.lineWidth = 2.5;
  for (const sy of [-18, -6, 6, 18]) {
    x.beginPath(); x.moveTo(-36, sy); x.lineTo(-24, sy); x.stroke();
    x.beginPath(); x.moveTo(24, sy); x.lineTo(36, sy); x.stroke();
  }

  // 豚の顔輪郭（元気なピンク）
  x.fillStyle = '#ffadd2';
  x.beginPath(); x.arc(0, 0, 25, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#c41d7f'; x.lineWidth = 2.5; x.stroke();

  // 豚の耳（左右の三角耳）
  x.fillStyle = '#ff85c0';
  x.beginPath(); x.moveTo(-16, -18); x.lineTo(-24, -32); x.lineTo(-8, -24); x.closePath(); x.fill(); x.stroke();
  x.beginPath(); x.moveTo(16, -18); x.lineTo(24, -32); x.lineTo(8, -24); x.closePath(); x.fill(); x.stroke();

  // 豚の鼻（楕円と2つの鼻の穴）
  x.fillStyle = '#ff85c0';
  x.beginPath(); x.ellipse(0, 4, 13, 9, 0, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#c41d7f'; x.lineWidth = 2; x.stroke();
  x.fillStyle = '#5c0011';
  x.beginPath(); x.arc(-5, 4, 3, 0, Math.PI * 2); x.arc(5, 4, 3, 0, Math.PI * 2); x.fill();

  // 勇ましい目
  x.fillStyle = '#111111';
  x.beginPath(); x.arc(-10, -7, 3, 0, Math.PI * 2); x.arc(10, -7, 3, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ffffff';
  x.beginPath(); x.arc(-11, -8, 1.2, 0, Math.PI * 2); x.arc(9, -8, 1.2, 0, Math.PI * 2); x.fill();

  // タックル炎エフェクト
  x.fillStyle = '#faad14'; x.font = '900 12px sans-serif'; x.textAlign = 'center';
  x.strokeStyle = '#111'; x.lineWidth = 2.5;
  x.strokeText('DASH!', 0, 28); x.fillText('DASH!', 0, 28);
  x.restore();

  // ラベル
  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('糸島豚 (突進)', 64, 114);
  return T(c);
}

// 10. アイテムHUDアイコン：牡蠣小屋の炭火（火の粉エリア・減速トラップ）
export function charcoalIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 炭火の暗闇と燃え盛る紅蓮グラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#261400'); bg.addColorStop(0.6, '#140800'); bg.addColorStop(1, '#050200');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#fa8c16'; x.lineWidth = 4; x.stroke();

  x.save();
  x.translate(64, 54);

  // 炭の塊（黒炭と割れ目の発光）
  x.fillStyle = '#1f1f1f';
  // 木炭ブロック1
  x.beginPath(); x.roundRect(-24, -8, 30, 22, 4); x.fill();
  // 木炭ブロック2
  x.beginPath(); x.roundRect(-4, -18, 28, 24, 4); x.fill();
  // 木炭ブロック3
  x.beginPath(); x.roundRect(-14, 6, 32, 16, 4); x.fill();

  // 炭火の赤熱クラック（割れ目から漏れる赤熱・黄光）
  x.strokeStyle = '#ff4d4f'; x.lineWidth = 3.5;
  x.beginPath(); x.moveTo(-18, 4); x.lineTo(-2, 2); x.lineTo(14, 10); x.stroke();
  x.beginPath(); x.moveTo(-2, -10); x.lineTo(10, 2); x.stroke();
  x.strokeStyle = '#ffd666'; x.lineWidth = 1.8;
  x.beginPath(); x.moveTo(-18, 4); x.lineTo(-2, 2); x.lineTo(14, 10); x.stroke();

  // 舞い上がる火の粉（パチパチ爆ぜる火花パーティクル）
  const sparks = [
    [-18, -26, 2.5, '#ffd666'], [-6, -32, 3, '#ffa940'], [8, -28, 2, '#ff4d4f'],
    [18, -20, 2.5, '#ffd666'], [-26, -14, 1.8, '#ffa940'], [22, -4, 2, '#ffd666']
  ];
  for (const [sx, sy, sr, scol] of sparks) {
    x.fillStyle = scol;
    x.beginPath(); x.arc(sx, sy, sr, 0, Math.PI * 2); x.fill();
  }
  x.restore();

  // ラベル
  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif'; x.textAlign = 'center';
  x.fillText('カキ小屋炭火', 64, 114);
  return T(c);
}

// 11. アイテムHUDアイコン：二見ヶ浦の夫婦岩（ミニ）（障害物ブロック・壁）
export function meotoIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 海と夕焼けの絶景グラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#e6f7ff'); bg.addColorStop(0.5, '#91d5ff'); bg.addColorStop(1, '#096dd9');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#ffd666'; x.lineWidth = 4; x.stroke();

  x.save();
  x.translate(64, 56);

  // 海の波
  x.fillStyle = '#003a8c';
  x.beginPath();
  x.arc(0, 16, 32, 0, Math.PI);
  x.fill();

  // 男岩（左・大岩）
  const rGrad1 = x.createLinearGradient(-26, -26, -4, 16);
  rGrad1.addColorStop(0, '#8c8c8c'); rGrad1.addColorStop(1, '#434343');
  x.fillStyle = rGrad1;
  x.beginPath();
  x.moveTo(-28, 16); x.lineTo(-24, -14); x.lineTo(-14, -26); x.lineTo(-4, -12); x.lineTo(-2, 16);
  x.closePath();
  x.fill();
  x.strokeStyle = '#262626'; x.lineWidth = 2; x.stroke();

  // 女岩（右・小岩）
  const rGrad2 = x.createLinearGradient(4, -16, 24, 16);
  rGrad2.addColorStop(0, '#8c8c8c'); rGrad2.addColorStop(1, '#434343');
  x.fillStyle = rGrad2;
  x.beginPath();
  x.moveTo(4, 16); x.lineTo(8, -8); x.lineTo(16, -16); x.lineTo(24, -4); x.lineTo(26, 16);
  x.closePath();
  x.fill();
  x.strokeStyle = '#262626'; x.lineWidth = 2; x.stroke();

  // 夫婦岩を結ぶ大注連縄（しめ縄）
  x.strokeStyle = '#fff1b8'; x.lineWidth = 3.5;
  x.beginPath();
  x.moveTo(-14, -10); x.quadraticCurveTo(2, -2, 16, -6);
  x.stroke();
  x.strokeStyle = '#d48806'; x.lineWidth = 1.5;
  x.stroke();

  // 鳥居のミニシルエット
  x.fillStyle = '#ffffff';
  x.fillRect(-16, -28, 2, 8); x.fillRect(-12, -28, 2, 8); x.fillRect(-18, -28, 8, 2);
  x.restore();

  // ラベル
  x.fillStyle = '#ffffff'; x.font = 'bold 12px sans-serif'; x.textAlign = 'center';
  x.fillText('夫婦岩(ミニ)', 64, 114);
  return T(c);
}

// 12. アイテムHUDアイコン：伊都菜彩の野菜セット（回復＋即時スピン復帰＋小ダッシュ）
export function vegeIconTex() {
  const S = 128, c = cv(S, S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  // 新鮮な大地のグリーン＆ゴールドグラデーション
  const bg = x.createRadialGradient(64, 64, 10, 64, 64, 60);
  bg.addColorStop(0, '#f6ffed'); bg.addColorStop(0.5, '#b7eb8f'); bg.addColorStop(1, '#389e0d');
  x.fillStyle = bg; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#52c41a'; x.lineWidth = 4; x.stroke();

  x.save();
  x.translate(64, 52);

  // 野菜カゴ（木編みバスケット）
  x.fillStyle = '#d48806';
  x.beginPath();
  x.moveTo(-24, 2); x.lineTo(-20, 22); x.lineTo(20, 22); x.lineTo(24, 2);
  x.closePath();
  x.fill();
  x.strokeStyle = '#874d00'; x.lineWidth = 2; x.stroke();
  // カゴの編み目
  x.strokeStyle = 'rgba(135, 77, 0, 0.4)'; x.lineWidth = 1.5;
  for (let k = -14; k <= 14; k += 7) {
    x.beginPath(); x.moveTo(k, 2); x.lineTo(k * 0.8, 22); x.stroke();
  }

  // 新鮮トマト（真っ赤）
  x.fillStyle = '#ff4d4f';
  x.beginPath(); x.arc(-10, -2, 11, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#52c41a'; // トマトのヘタ
  x.beginPath(); x.arc(-10, -12, 3, 0, Math.PI * 2); x.fill();

  // キャベツ・白菜（みずみずしい緑）
  x.fillStyle = '#73d13d';
  x.beginPath(); x.arc(8, -4, 13, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#95de64'; x.lineWidth = 1.5;
  x.beginPath(); x.arc(8, -4, 9, 0, Math.PI); x.stroke();

  // スイートコーン（黄色）
  x.fillStyle = '#ffd666';
  x.beginPath();
  x.ellipse(0, -14, 5, 12, 0.3, 0, Math.PI * 2);
  x.fill();
  x.strokeStyle = '#d48806'; x.lineWidth = 1; x.stroke();

  // 回復のきらめきスター
  x.fillStyle = '#ffffff'; x.font = '900 12px sans-serif'; x.textAlign = 'center';
  x.strokeStyle = '#111'; x.lineWidth = 2.5;
  x.strokeText('HEAL!', 0, 29); x.fillText('HEAL!', 0, 29);
  x.restore();

  // ラベル
  x.fillStyle = '#ffffff'; x.font = 'bold 12px sans-serif'; x.textAlign = 'center';
  x.fillText('伊都菜彩 野菜', 64, 114);
  return T(c);
}

// JR筑肥線 305系/地下鉄直通 電車側面テクスチャ
export function trainSideTex() {
  const W = 512, H = 128, c = cv(W, H), x = c.getContext('2d');
  // ステンレスシルバー車体
  const bg = x.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#f0f2f5'); bg.addColorStop(0.3, '#d9d9d9'); bg.addColorStop(0.7, '#bfbfbf'); bg.addColorStop(1, '#8c8c8c');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);

  // 筑肥線・福岡市地下鉄直通のライン（赤とスカイブルー）
  x.fillStyle = '#e60012'; x.fillRect(0, 78, W, 7);
  x.fillStyle = '#1890ff'; x.fillRect(0, 86, W, 7);

  // 窓（ブラックサッシ＋青空反射）
  for (let i = 0; i < 4; i++) {
    const wx = 32 + i * 115;
    x.fillStyle = '#141414'; x.fillRect(wx - 2, 28, 74, 38);
    const wg = x.createLinearGradient(wx, 30, wx + 70, 64);
    wg.addColorStop(0, '#1f3a5f'); wg.addColorStop(0.6, '#46729e'); wg.addColorStop(1, '#8fc8f5');
    x.fillStyle = wg; x.fillRect(wx, 30, 70, 34);
    // 窓のピラー
    x.fillStyle = '#141414'; x.fillRect(wx + 34, 30, 2, 34);
  }

  // 乗降ドア（4箇所）
  for (let i = 0; i < 4; i++) {
    const dx = 10 + i * 125;
    x.strokeStyle = '#595959'; x.lineWidth = 2;
    x.strokeRect(dx, 18, 22, 88);
  }

  // 車体ロゴ・行先表示
  x.fillStyle = '#141414'; x.font = 'bold 12px sans-serif'; x.textAlign = 'left';
  x.fillText('JR 筑肥線 直通', 36, 20);
  x.font = 'bold 10px monospace';
  x.fillText('305-101', 36, 110);
  return T(c);
}

// JR筑肥線 電車前面テクスチャ（スマートなホワイトフェイス＋ブラックマスク）
export function trainFrontTex() {
  const W = 256, H = 256, c = cv(W, H), x = c.getContext('2d');
  // ホワイトフェイス
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
  // ブラックマスク（運転台窓周り）
  x.fillStyle = '#141414';
  x.beginPath();
  x.roundRect(24, 40, W - 48, 100, 16);
  x.fill();

  // 運転台フロントガラス（青空反射）
  const wg = x.createLinearGradient(32, 48, W - 32, 130);
  wg.addColorStop(0, '#112233'); wg.addColorStop(0.5, '#29486b'); wg.addColorStop(1, '#6ea0d1');
  x.fillStyle = wg;
  x.beginPath();
  x.roundRect(32, 48, W - 64, 84, 10);
  x.fill();

  // LED行先表示機「筑前前原 / 福岡空港」
  x.fillStyle = '#000000'; x.fillRect(70, 20, W - 140, 20);
  x.fillStyle = '#ff9900'; x.font = 'bold 12px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('筑前前原 / 空港', W / 2, 30);

  // 前照灯（高輝度LEDヘッドライト）
  x.fillStyle = '#fffbe6';
  x.beginPath(); x.arc(55, 175, 14, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(W - 55, 175, 14, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ffffb8';
  x.beginPath(); x.arc(55, 175, 9, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(W - 55, 175, 9, 0, Math.PI * 2); x.fill();

  // 赤色帯ライン
  x.fillStyle = '#e60012'; x.fillRect(0, 198, W, 10);
  x.fillStyle = '#1890ff'; x.fillRect(0, 208, W, 8);

  // JRマーク
  x.fillStyle = '#e60012'; x.font = 'bold 16px sans-serif'; x.textAlign = 'center';
  x.fillText('JR 筑肥線', W / 2, 235);
  return T(c);
}

// レール・バラスト（線路敷）テクスチャ
export function railTex() {
  const W = 256, H = 256, c = cv(W, H), x = c.getContext('2d'), r = rng(77);
  // バラスト砂利
  x.fillStyle = '#4a4441'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 800; i++) {
    x.fillStyle = rgb(50 + r() * 50, 45 + r() * 45, 40 + r() * 40, 0.7);
    x.fillRect(r() * W, r() * H, 4, 3);
  }
  // 枕木（木製・コンクリート）
  for (let j = 8; j < H; j += 32) {
    x.fillStyle = '#302621'; x.fillRect(20, j, W - 40, 16);
    x.fillStyle = '#221a16'; x.fillRect(20, j + 13, W - 40, 3);
    // ボルト・留め具
    x.fillStyle = '#8c8c8c';
    x.fillRect(52, j + 4, 6, 8); x.fillRect(W - 58, j + 4, 6, 8);
  }
  // 2本のスチールレール（光沢のある金属線）
  for (const rx of [54, W - 56]) {
    x.fillStyle = '#bfbfbf'; x.fillRect(rx - 4, 0, 8, H);
    x.fillStyle = '#ffffff'; x.fillRect(rx - 1, 0, 2, H); // レール上面の光沢
    x.fillStyle = '#595959'; x.fillRect(rx - 5, 0, 2, H); x.fillRect(rx + 3, 0, 2, H);
  }
  return T(c, { rep: [1, 8] });
}

// 踏切警報標識＆遮断桿（黄黒のトラ縞模様）
export function crossingSignTex() {
  const W = 256, H = 64, c = cv(W, H), x = c.getContext('2d');
  const stripe = 24;
  for (let i = -H; i < W + H; i += stripe * 2) {
    x.fillStyle = '#ffd666';
    x.beginPath(); x.moveTo(i, 0); x.lineTo(i + stripe, 0); x.lineTo(i + stripe + H, H); x.lineTo(i + H, H); x.fill();
    x.fillStyle = '#141414';
    x.beginPath(); x.moveTo(i + stripe, 0); x.lineTo(i + stripe * 2, 0); x.lineTo(i + stripe * 2 + H, H); x.lineTo(i + stripe + H, H); x.fill();
  }
  return T(c, { rep: [1, 1] });
}

// 前原中央商店街のアーチ看板テクスチャ
export function shoppingGateTex() {
  const W = 512, H = 128, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#1f1f1f'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#faad14'; x.fillRect(8, 8, W - 16, H - 16);
  x.fillStyle = '#cf1322'; x.fillRect(16, 16, W - 32, H - 32);

  x.fillStyle = '#ffffff'; x.font = 'bold 36px serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('前 原 中 央 商 店 街', W / 2, 52);
  x.font = 'bold 18px sans-serif'; x.fillStyle = '#fffbe6';
  x.fillText('— 唐津街道 前原宿・九大生との共創ストリート —', W / 2, 92);
  return T(c);
}


// 前原の山笠 3Dモデル用装飾テクスチャ
export function yamakasaMeshTex() {
  const W = 256, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#8c0000'; x.fillRect(0, 0, W, H); // 朱色の神輿幕
  // 金の組紐と巴紋
  x.strokeStyle = '#ffd700'; x.lineWidth = 6;
  x.strokeRect(10, 10, W - 20, H - 20);
  x.strokeRect(24, 24, W - 48, H - 48);

  x.fillStyle = '#ffd700'; x.beginPath(); x.arc(W / 2, H / 2, 40, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#8c0000'; x.font = 'bold 36px serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('前原', W / 2, H / 2);
  return T(c);
}

// =================================================================
// 九州大学・伊都キャンパス 本格再現用 建築写真風プロシージャルテクスチャ群
// =================================================================

// 1. 大学本部棟（センターゾーン）ファサード
export function kyudaiHonbuTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // スタイリッシュなダークグレー＆シルバー躯体
  x.fillStyle = '#2b2f33'; x.fillRect(0, 0, W, H);

  // 上部ロゴ帯
  x.fillStyle = '#1c1f22'; x.fillRect(0, 0, W, 42);
  x.fillStyle = '#ffd700'; x.beginPath(); x.arc(40, 21, 12, 0, Math.PI * 2); x.fill(); // 大学章モチーフ
  x.fillStyle = '#ffffff'; x.font = 'bold 18px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'left';
  x.fillText('九州大学 本部棟', 62, 26);
  x.fillStyle = '#8fa3b5'; x.font = '12px sans-serif';
  x.fillText('KYUSHU UNIVERSITY ADMINISTRATIVE HEADQUARTERS', 230, 26);

  // 6フロアの横長ガラスカーテンウォールとホワイト水平サンシェード
  const floors = 5;
  const startY = 48, floorH = 34;
  for (let f = 0; f < floors; f++) {
    const y = startY + f * floorH;
    // 水平ルーバー（庇）
    x.fillStyle = '#e8ecf0'; x.fillRect(12, y, W - 24, 4);
    // スモークガラス窓
    for (let col = 0; col < 14; col++) {
      const wx = 16 + col * 34;
      const g = x.createLinearGradient(wx, y + 4, wx, y + 28);
      g.addColorStop(0, '#36536b');
      g.addColorStop(0.5, '#1e2f3d');
      g.addColorStop(1, '#0e1822');
      x.fillStyle = g;
      x.fillRect(wx, y + 4, 30, 24);
      // サッシ枠
      x.strokeStyle = '#4a5b6d'; x.lineWidth = 1; x.strokeRect(wx, y + 4, 30, 24);
      // ブラインド・室内の微かな反射
      if ((f + col) % 3 === 0) {
        x.fillStyle = 'rgba(255,255,255,0.15)';
        x.fillRect(wx + 2, y + 6, 26, 4);
      }
    }
  }

  // 1階エントランス（ピロティ・ガラスドア・キャノピー）
  const y1 = startY + floors * floorH;
  x.fillStyle = '#12161a'; x.fillRect(12, y1, W - 24, H - y1 - 4);
  x.fillStyle = '#4fa3d1'; x.fillRect(W / 2 - 60, y1 + 4, 120, H - y1 - 8);
  x.fillStyle = '#ffffff'; x.font = 'bold 12px sans-serif'; x.textAlign = 'center';
  x.fillText('MAIN ENTRANCE / 総合案内', W / 2, y1 + 20);

  return T(c);
}

// 2. 椎木講堂（センターゾーン・シンボル円形大講堂）円筒外壁
export function shiikiHallSideTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 打ち放しコンクリートの質感
  x.fillStyle = '#9e9e9e'; x.fillRect(0, 0, W, H);
  const r = rng(77);
  for (let i = 0; i < 400; i++) {
    x.fillStyle = r() < 0.5 ? 'rgba(60,60,60,0.15)' : 'rgba(240,240,240,0.18)';
    x.fillRect(r() * W, r() * H, 4 + r() * 10, 2);
  }

  // 等間隔の垂直柱（コロネード・リブトラス支柱）
  const cols = 16;
  const colW = W / cols;
  for (let i = 0; i < cols; i++) {
    const cx = i * colW;
    // 柱の陰影
    x.fillStyle = '#757575'; x.fillRect(cx, 0, 4, H);
    x.fillStyle = '#c2c2c2'; x.fillRect(cx + 4, 0, 6, H);
    // セパレーター穴
    for (let y = 20; y < H; y += 40) {
      x.fillStyle = '#555555'; x.beginPath(); x.arc(cx + colW / 2, y, 2.5, 0, Math.PI * 2); x.fill();
    }
  }

  // 下部ガラスガレリア（開放的な半屋外回廊）
  x.fillStyle = '#1f2d3d'; x.fillRect(0, 160, W, 96);
  for (let i = 0; i < cols; i++) {
    const cx = i * colW;
    x.strokeStyle = '#5a738e'; x.lineWidth = 2;
    x.strokeRect(cx + 4, 164, colW - 8, 88);
    // ガラス反射
    const g = x.createLinearGradient(cx, 164, cx + colW, 252);
    g.addColorStop(0, 'rgba(100,160,220,0.3)');
    g.addColorStop(0.5, 'rgba(50,100,160,0.1)');
    g.addColorStop(1, 'rgba(150,200,255,0.25)');
    x.fillStyle = g;
    x.fillRect(cx + 4, 164, colW - 8, 88);
  }

  // 銘板「椎木講堂 SHIIKI HALL」
  x.fillStyle = '#3e2723'; x.fillRect(W / 2 - 90, 90, 180, 44);
  x.strokeStyle = '#d4af37'; x.lineWidth = 2; x.strokeRect(W / 2 - 90, 90, 180, 44);
  x.fillStyle = '#ffd700'; x.font = 'bold 18px serif'; x.textAlign = 'center';
  x.fillText('椎 木 講 堂', W / 2, 110);
  x.font = 'bold 11px sans-serif';
  x.fillText('SHIIKI HALL - KYUSHU UNIV.', W / 2, 126);

  return T(c, { rep: [2, 1] });
}

// 3. 椎木講堂のトラスドーム屋根
export function shiikiHallRoofTex() {
  const W = 256, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 金属屋根葺き
  x.fillStyle = '#4a5560'; x.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2;
  // 同心円状のトラスリブ
  for (let rad = 20; rad < 125; rad += 18) {
    x.strokeStyle = '#2d3748'; x.lineWidth = 2.5;
    x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.stroke();
    x.strokeStyle = '#718096'; x.lineWidth = 1;
    x.beginPath(); x.arc(cx, cy, rad + 1, 0, Math.PI * 2); x.stroke();
  }
  // 放射状のトラスビーム
  const spokes = 24;
  for (let s = 0; s < spokes; s++) {
    const ang = (s / spokes) * Math.PI * 2;
    x.strokeStyle = '#1a202c'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(ang) * 125, cy + Math.sin(ang) * 125); x.stroke();
  }
  // 中心トップライト
  x.fillStyle = '#63b3ed'; x.beginPath(); x.arc(cx, cy, 16, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#e2e8f0'; x.lineWidth = 2; x.stroke();

  return T(c);
}

// 4. ウエストゾーン校舎群（ウエスト1〜5号館）ファサード
export function westBldgTex(num = 1) {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 清潔感あるオフホワイト＆ライトグレー外壁
  x.fillStyle = '#e8ecf1'; x.fillRect(0, 0, W, H);

  // 棟番号・ゾーン看板（コーナー部）
  x.fillStyle = '#0d47a1'; x.fillRect(8, 8, 110, 42);
  x.fillStyle = '#ffffff'; x.font = 'bold 20px sans-serif'; x.textAlign = 'center';
  x.fillText(`West ${num}`, 63, 28);
  x.font = '9px sans-serif';
  x.fillText('WEST ZONE CAMPUS', 63, 42);

  // 研究科名プレート
  const depts = {
    1: '理学部・理学府 / FACULTY OF SCIENCE',
    2: '工学部・機械航空 / FACULTY OF ENG.',
    3: '工学部・物質化学 / CHEM & MATERIALS',
    4: '工学部・電気電子情報 / ELEC & INFO',
    5: '農学部・生物資源環境 / FACULTY OF AGRI.',
  };
  x.fillStyle = '#1e3a8a'; x.font = 'bold 12px sans-serif'; x.textAlign = 'left';
  x.fillText(depts[num] || 'FACULTY OF ENGINEERING', 130, 28);

  // 整然と並ぶグリッド窓（研究室・講義室）
  const rows = 4, cols = 12;
  const startX = 16, startY = 56;
  const cellW = (W - 32) / cols, cellH = (H - startY - 16) / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const wx = startX + col * cellW + 3;
      const wy = startY + r * cellH + 3;
      const ww = cellW - 6, wh = cellH - 7;

      // 窓庇（サンルーバー）
      x.fillStyle = '#cfd8dc'; x.fillRect(wx - 1, wy - 2, ww + 2, 3);

      // 青みがかった窓ガラス
      const g = x.createLinearGradient(wx, wy, wx, wy + wh);
      g.addColorStop(0, '#4a6572');
      g.addColorStop(0.5, '#232f34');
      g.addColorStop(1, '#1a2327');
      x.fillStyle = g;
      x.fillRect(wx, wy, ww, wh);
      x.strokeStyle = '#78909c'; x.lineWidth = 1; x.strokeRect(wx, wy, ww, wh);

      // 窓枠の十字グリッド
      x.strokeStyle = 'rgba(255,255,255,0.4)';
      x.beginPath(); x.moveTo(wx + ww / 2, wy); x.lineTo(wx + ww / 2, wy + wh); x.stroke();
    }
  }
  return T(c);
}

// 5. 総合研究実験棟ファサード
export function labBldgTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // メタリックシルバー＆クリーンルームのソリッドな外壁
  x.fillStyle = '#b0bec5'; x.fillRect(0, 0, W, H);

  // パネルスリット目地
  x.strokeStyle = '#78909c'; x.lineWidth = 1.5;
  for (let y = 0; y < H; y += 32) { x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); }
  for (let xx = 0; xx < W; xx += 64) { x.beginPath(); x.moveTo(xx, 0); x.lineTo(xx, H); x.stroke(); }

  // 上部看板
  x.fillStyle = '#263238'; x.fillRect(20, 14, 280, 40);
  x.fillStyle = '#4fc3f7'; x.font = 'bold 15px sans-serif'; x.textAlign = 'left';
  x.fillText('総合研究実験棟', 32, 32);
  x.fillStyle = '#cfd8dc'; x.font = '9px sans-serif';
  x.fillText('ADVANCED INTEGRATED RESEARCH & LABS', 32, 46);

  // 大型換気ルーバー群（給排気・クリーンエアシステム）
  for (let i = 0; i < 4; i++) {
    const lx = 320 + i * 44;
    x.fillStyle = '#37474f'; x.fillRect(lx, 14, 38, 40);
    x.strokeStyle = '#90a4ae'; x.lineWidth = 1;
    for (let ly = 18; ly < 50; ly += 5) {
      x.beginPath(); x.moveTo(lx + 2, ly); x.lineTo(lx + 36, ly); x.stroke();
    }
  }

  // 実験室の気密窓
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 8; c++) {
      const wx = 24 + c * 58, wy = 70 + r * 54;
      x.fillStyle = '#1c2833'; x.fillRect(wx, wy, 48, 38);
      x.fillStyle = '#2e4053'; x.fillRect(wx + 3, wy + 3, 42, 32);
      x.strokeStyle = '#5d6d7e'; x.strokeRect(wx, wy, 48, 38);
    }
  }
  return T(c);
}

// 6. 伊都図書館（理系図書館）ファサード
export function itoLibraryTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // スタイリッシュなホワイトコンクリート
  x.fillStyle = '#f5f7fa'; x.fillRect(0, 0, W, H);

  // 図書館エントランス上部サイン
  x.fillStyle = '#0f2b48'; x.fillRect(0, 0, W, 48);
  x.fillStyle = '#ffffff'; x.font = 'bold 20px "Hiragino Mincho ProN", serif'; x.textAlign = 'left';
  x.fillText('九 州 大 学  伊 都 図 書 館', 24, 28);
  x.fillStyle = '#64b5f6'; x.font = 'bold 12px sans-serif';
  x.fillText('ITO LIBRARY - SCIENCE & TECHNOLOGY COLLECTION', 24, 42);

  // 吹き抜けの大型アトリウムガラス
  const atriumX = 24, atriumY = 60, atriumW = W - 48, atriumH = H - 80;
  const g = x.createLinearGradient(atriumX, atriumY, atriumX, atriumY + atriumH);
  g.addColorStop(0, '#2b4c6f');
  g.addColorStop(0.4, '#1b3047');
  g.addColorStop(1, '#0b1622');
  x.fillStyle = g;
  x.fillRect(atriumX, atriumY, atriumW, atriumH);

  // 書架とリーディングスペースの温かい照明シルエット
  for (let shelf = 0; shelf < 6; shelf++) {
    const sx = atriumX + 16 + shelf * 74;
    // 書棚
    x.fillStyle = '#d4a373'; x.fillRect(sx, atriumY + 30, 56, atriumH - 40);
    // 書籍の背表紙
    for (let fl = 0; fl < 5; fl++) {
      const fy = atriumY + 35 + fl * 26;
      x.fillStyle = '#faedcd'; x.fillRect(sx + 4, fy, 48, 2);
      x.fillStyle = 'rgba(255,255,255,0.4)'; x.fillRect(sx + 4, fy + 4, 48, 16);
    }
  }

  // ガラス枠とマリオン
  x.strokeStyle = '#90caf9'; x.lineWidth = 1.5;
  for (let gx = atriumX; gx <= atriumX + atriumW; gx += 38) {
    x.beginPath(); x.moveTo(gx, atriumY); x.lineTo(gx, atriumY + atriumH); x.stroke();
  }
  for (let gy = atriumY; gy <= atriumY + atriumH; gy += 38) {
    x.beginPath(); x.moveTo(atriumX, gy); x.lineTo(atriumX + atriumW, gy); x.stroke();
  }

  return T(c);
}

// 7. 食堂「Bigどら」（生活支援施設ウエストⅡ）ファサード
export function bigDoraTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 温かみのあるテラコッタ＆ウッド外観
  x.fillStyle = '#f8f4eb'; x.fillRect(0, 0, W, H);

  // 名物「Bigどら」グリーン看板
  x.fillStyle = '#2e7d32'; x.fillRect(16, 12, 180, 52);
  x.strokeStyle = '#81c784'; x.lineWidth = 3; x.strokeRect(16, 12, 180, 52);
  x.fillStyle = '#ffffff'; x.font = 'bold 24px sans-serif'; x.textAlign = 'center';
  x.fillText('Big ど ら', 106, 38);
  x.font = '10px sans-serif'; x.fillStyle = '#e8f5e9';
  x.fillText('生活支援施設ウエストⅡ / 食堂・購買', 106, 54);

  // 食堂メニュー＆ベーカリーサイン
  x.fillStyle = '#d84315'; x.fillRect(210, 18, 140, 42);
  x.fillStyle = '#ffffff'; x.font = 'bold 12px sans-serif';
  x.fillText('九大生協 食堂・Bakery', 280, 36);
  x.font = '9px sans-serif';
  x.fillText('HALAL & VEGETARIAN', 280, 50);

  // ATM案内
  x.fillStyle = '#1565c0'; x.fillRect(360, 18, 130, 42);
  x.fillStyle = '#ffffff'; x.font = 'bold 12px sans-serif';
  x.fillText('ATM 福岡銀行・ゆうちょ', 425, 36);
  x.font = '9px sans-serif';
  x.fillText('BOOKSTORE & CAFE', 425, 50);

  // 1階・2階の大きな食堂窓（ガラス張りカフェテリア）
  for (let fl = 0; fl < 2; fl++) {
    const wy = 78 + fl * 82;
    for (let col = 0; col < 6; col++) {
      const wx = 20 + col * 78;
      // 窓
      x.fillStyle = '#263238'; x.fillRect(wx, wy, 70, 70);
      x.fillStyle = '#37474f'; x.fillRect(wx + 3, wy + 3, 64, 64);
      // カフェテリア席の温かい明かり
      x.fillStyle = 'rgba(255,224,178,0.7)'; x.fillRect(wx + 6, wy + 20, 58, 42);
      // テーブルと椅子のシルエット
      x.fillStyle = '#5d4037';
      x.fillRect(wx + 22, wy + 42, 26, 6);
      x.fillRect(wx + 14, wy + 38, 6, 18);
      x.fillRect(wx + 50, wy + 38, 6, 18);
      // 窓枠
      x.strokeStyle = '#b0bec5'; x.lineWidth = 1.5; x.strokeRect(wx, wy, 70, 70);
    }
  }
  return T(c);
}

// 8. ウエストステーション（バスターミナル）標識・上屋
export function westStationTex() {
  const W = 512, H = 128, c = cv(W, H), x = c.getContext('2d');
  // スカイブルー＆ネイビーの交通結節点サイン
  x.fillStyle = '#0a2540'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#0070f3'; x.fillRect(8, 8, W - 16, H - 16);

  // バスアイコンとステーション名
  x.fillStyle = '#ffffff'; x.font = 'bold 32px sans-serif'; x.textAlign = 'left';
  x.fillText('🚏 九大ウエストステーション', 24, 52);
  x.font = 'bold 16px sans-serif'; x.fillStyle = '#e6f7ff';
  x.fillText('KYUSHU UNIV. WEST BUS TERMINAL', 28, 82);

  // 行先案内（九大学研都市駅・天神・博多）
  x.fillStyle = '#ffd591'; x.font = 'bold 14px sans-serif'; x.textAlign = 'right';
  x.fillText('▶ JR九大学研都市駅方面 / 前原方面 / 都市高速経由 天神・博多', W - 28, 52);
  x.fillStyle = '#ffffff'; x.font = '12px sans-serif';
  x.fillText('西鉄バス・昭和バス のりば', W - 28, 80);

  return T(c);
}

// 9. ドミトリー群（ドミトリーⅠ・Ⅱ・Ⅲ）ファサード
export function dormitoryTex(num = 1) {
  const W = 256, H = 512, c = cv(W, H), x = c.getContext('2d');
  // 高層レジデンス風のホワイト＆チャコールタイル
  x.fillStyle = '#edf2f7'; x.fillRect(0, 0, W, H);

  // ドミトリー棟看板
  x.fillStyle = '#2d3748'; x.fillRect(16, 16, W - 32, 42);
  x.fillStyle = '#63b3ed'; x.font = 'bold 18px sans-serif'; x.textAlign = 'center';
  x.fillText(`九大ドミトリー ${'ⅠⅡⅢ'[num - 1] || 'Ⅰ'}`, W / 2, 38);
  x.font = '9px sans-serif'; x.fillStyle = '#e2e8f0';
  x.fillText(`STUDENT DORMITORY ${num}`, W / 2, 50);

  // 8フロアのバルコニー・個室サッシ
  const floors = 8;
  const startY = 70, flH = 50;
  for (let f = 0; f < floors; f++) {
    const y = startY + f * flH;
    // 2室並び
    for (const rx of [24, 136]) {
      // ベランダ手すり
      x.fillStyle = '#a0aec0'; x.fillRect(rx, y + 26, 96, 18);
      // 窓
      x.fillStyle = '#1a202c'; x.fillRect(rx + 6, y + 4, 84, 22);
      x.fillStyle = '#2d3748'; x.fillRect(rx + 8, y + 6, 80, 18);
      // カーテン
      if ((f + rx) % 3 === 0) {
        x.fillStyle = 'rgba(254,235,226,0.5)'; x.fillRect(rx + 10, y + 6, 24, 18);
      }
      x.strokeStyle = '#cbd5e0'; x.lineWidth = 1; x.strokeRect(rx, y, 96, 44);
    }
  }
  return T(c);
}

// 10. 九大伊都 蔦屋書店（いとLab+）ファサード
export function tsutayaTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // シックなダークウッド＆ブラック外壁
  x.fillStyle = '#1a1816'; x.fillRect(0, 0, W, H);

  // 縦木調ルーバー（ウッドスラット）
  const slatW = 6, gap = 8;
  for (let lx = 12; lx < W - 12; lx += slatW + gap) {
    x.fillStyle = '#784d2d'; x.fillRect(lx, 8, slatW, H - 16);
    x.fillStyle = '#a06b3e'; x.fillRect(lx + 1, 8, 2, H - 16);
  }

  // 中央大型サインボード「TSUTAYA BOOKSTORE / いとLab+」
  x.fillStyle = '#0f0e0d'; x.fillRect(50, 24, W - 100, 68);
  x.strokeStyle = '#d4af37'; x.lineWidth = 2; x.strokeRect(50, 24, W - 100, 68);
  x.fillStyle = '#ffffff'; x.font = 'bold 26px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('九 大 伊 都  蔦 屋 書 店', W / 2, 54);
  x.font = 'bold 12px sans-serif'; x.fillStyle = '#e8d8b8';
  x.fillText('TSUTAYA BOOKSTORE  |  い と L a b ＋', W / 2, 76);

  // ワイドなピクチャーウィンドウ（本棚とブックカフェの暖かみ）
  const wy = 110, wh = 126;
  x.fillStyle = '#111111'; x.fillRect(30, wy, W - 60, wh);
  x.strokeStyle = '#333333'; x.lineWidth = 4; x.strokeRect(30, wy, W - 60, wh);

  // 内部のブックウォール（巨大本棚）とカフェ席
  for (let i = 0; i < 7; i++) {
    const bx = 45 + i * 62;
    // 温かい間接照明
    const g = x.createRadialGradient(bx + 25, wy + 40, 5, bx + 25, wy + 40, 45);
    g.addColorStop(0, 'rgba(255,214,140,0.85)');
    g.addColorStop(1, 'rgba(210,140,60,0.2)');
    x.fillStyle = g;
    x.fillRect(bx, wy + 4, 54, wh - 8);

    // 本棚の棚板と本
    x.fillStyle = '#5c3a21'; x.fillRect(bx, wy + 30, 54, 4); x.fillRect(bx, wy + 65, 54, 4); x.fillRect(bx, wy + 95, 54, 4);
    x.fillStyle = '#fff8e7';
    for (let book = 4; book < 50; book += 5) {
      x.fillRect(bx + book, wy + 12, 3, 18);
      x.fillRect(bx + book, wy + 40, 3, 24);
      x.fillRect(bx + book, wy + 72, 3, 22);
    }
  }

  // カフェテラス席のロゴ
  x.fillStyle = '#ffd54f'; x.font = 'bold 13px sans-serif'; x.textAlign = 'right';
  x.fillText('☕ STARBUCKS COFFEE / BOOK & CAFÉ', W - 45, H - 22);

  return T(c);
}

// 11. JR九大学研都市駅 ファサード・駅名標
export function gakkentoshiStationTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 近代的なシルバーメタリック＆ホワイト駅舎
  x.fillStyle = '#f0f4f8'; x.fillRect(0, 0, W, H);

  // JR九州コーポレートカラーのレッドライン
  x.fillStyle = '#e60012'; x.fillRect(0, 0, W, 10);

  // 正面大型駅名標（JR九州標準サイン）
  x.fillStyle = '#ffffff'; x.fillRect(40, 24, W - 80, 68);
  x.strokeStyle = '#cfd8dc'; x.lineWidth = 2; x.strokeRect(40, 24, W - 80, 68);
  x.fillStyle = '#e60012'; x.fillRect(40, 24, 14, 68); // JR赤バー
  x.fillStyle = '#111111'; x.font = 'bold 28px sans-serif'; x.textAlign = 'center';
  x.fillText('九大学研都市駅', W / 2, 54);
  x.font = 'bold 13px sans-serif'; x.fillStyle = '#555555';
  x.fillText('きゅうだいがっけんとし  /  Kyūdai-Gakkentoshi', W / 2, 76);

  // 2階ガラスカーテンウォール（高架自由通路・改札階）
  const wy = 104, wh = 80;
  x.fillStyle = '#1e293b'; x.fillRect(24, wy, W - 48, wh);
  for (let c = 0; c < 10; c++) {
    const wx = 30 + c * 45;
    const g = x.createLinearGradient(wx, wy, wx, wy + wh);
    g.addColorStop(0, '#38bdf8'); g.addColorStop(0.5, '#0284c7'); g.addColorStop(1, '#0369a1');
    x.fillStyle = g; x.fillRect(wx, wy + 4, 38, wh - 8);
    x.strokeStyle = '#e2e8f0'; x.lineWidth = 1; x.strokeRect(wx, wy + 4, 38, wh - 8);
  }

  // 1階エントランス・バスロータリー口
  x.fillStyle = '#0f172a'; x.fillRect(0, 196, W, 60);
  x.fillStyle = '#38bdf8'; x.font = 'bold 14px sans-serif'; x.textAlign = 'center';
  x.fillText('南口・北口 九大伊都キャンパス行バスのりば 方面', W / 2, 228);

  return T(c);
}

// 12. イーストゾーン校舎（イースト1・2号館）ファサード
export function eastBldgTex(num = 1) {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // アースカラー・落ち着いたブラウンタイルの文系講義研究棟
  x.fillStyle = '#d7ccc8'; x.fillRect(0, 0, W, H);

  // 棟看板
  x.fillStyle = '#4e342e'; x.fillRect(16, 12, 120, 42);
  x.fillStyle = '#ffffff'; x.font = 'bold 20px sans-serif'; x.textAlign = 'center';
  x.fillText(`East ${num}`, 76, 32);
  x.font = '9px sans-serif';
  x.fillText('HUMANITIES & SOCIAL', 76, 46);

  x.fillStyle = '#3e2723'; x.font = 'bold 13px sans-serif'; x.textAlign = 'left';
  x.fillText('文学部・教育学部・法学部・経済学部', 150, 32);

  // 講義室・研究室の縦長窓グリッド
  for (let r = 0; r < 4; r++) {
    const wy = 64 + r * 45;
    for (let c = 0; c < 10; c++) {
      const wx = 20 + c * 47;
      x.fillStyle = '#263238'; x.fillRect(wx, wy, 38, 32);
      x.fillStyle = '#37474f'; x.fillRect(wx + 2, wy + 2, 34, 28);
      x.strokeStyle = '#8d6e63'; x.lineWidth = 1; x.strokeRect(wx, wy, 38, 32);
    }
  }
  return T(c);
}

// 13. 中央図書館（イーストゾーン・国内最大級の円弧図書館）
export function eastCentralLibraryTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // モダンな白とダークガラスの円弧ファサード
  x.fillStyle = '#f8fafc'; x.fillRect(0, 0, W, H);

  // 看板
  x.fillStyle = '#0f172a'; x.fillRect(0, 0, W, 44);
  x.fillStyle = '#38bdf8'; x.font = 'bold 18px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('九 州 大 学  中 央 図 書 館', W / 2, 24);
  x.font = '11px sans-serif'; x.fillStyle = '#cbd5e1';
  x.fillText('CENTRAL LIBRARY - KYUSHU UNIVERSITY', W / 2, 38);

  // すり鉢・円弧を描く連続ガラススクリーン
  for (let i = 0; i < 14; i++) {
    const wx = 18 + i * 34;
    const g = x.createLinearGradient(wx, 50, wx, H - 20);
    g.addColorStop(0, '#0369a1');
    g.addColorStop(0.5, '#0f172a');
    g.addColorStop(1, '#0284c7');
    x.fillStyle = g;
    x.fillRect(wx, 52, 28, H - 70);
    x.strokeStyle = '#94a3b8'; x.lineWidth = 1.5;
    x.strokeRect(wx, 52, 28, H - 70);

    // テラススリット
    x.fillStyle = '#e2e8f0';
    x.fillRect(wx - 2, 120, 32, 4);
    x.fillRect(wx - 2, 175, 32, 4);
  }
  return T(c);
}

// ====================================================================
// 夜間開発3：実在ベースの街並み・店舗・生活感・遠景ビルボード テクスチャ群
// ====================================================================

// 1. つまんでごらん直売所「にぎやかな春」（志摩桜井）
export function tsumandegoranHaruTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 杉板張りの温かみある木造外壁
  x.fillStyle = '#946638'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#7a4e24';
  for (let y = 0; y < H; y += 14) x.fillRect(0, y, W, 2);

  // 大看板（上部）
  x.fillStyle = '#b91c1c'; x.fillRect(16, 12, W - 32, 58);
  x.strokeStyle = '#fef08a'; x.lineWidth = 3; x.strokeRect(16, 12, W - 32, 58);
  x.fillStyle = '#ffffff'; x.font = 'bold 24px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('つまんでご卵 直売店  にぎやかな春', W / 2, 44);
  x.font = '12px sans-serif'; x.fillStyle = '#fef08a';
  x.fillText('自然放し飼い卵 • 新鮮野菜 • たまごかけご飯 食堂', W / 2, 62);

  // 入口暖簾＆のぼり
  x.fillStyle = '#ffffff'; x.fillRect(40, 85, 120, 32);
  x.fillStyle = '#dc2626'; x.font = 'bold 15px sans-serif';
  x.fillText('名物 卵かけご飯', 100, 107);

  // 黄身を持ち上げているイラストマーク
  x.beginPath(); x.arc(W - 80, 140, 36, 0, Math.PI * 2);
  x.fillStyle = '#f59e0b'; x.fill();
  x.strokeStyle = '#d97706'; x.lineWidth = 4; x.stroke();
  x.fillStyle = '#ffffff'; x.font = 'bold 13px sans-serif';
  x.fillText('指でつまめる', W - 80, 136);
  x.fillText('濃厚黄身', W - 80, 154);

  // 1階ガラス窓＆木枠
  for (let i = 0; i < 4; i++) {
    const wx = 36 + i * 90;
    x.fillStyle = '#1e293b'; x.fillRect(wx, 130, 75, 110);
    x.strokeStyle = '#d4a373'; x.lineWidth = 4; x.strokeRect(wx, 130, 75, 110);
    // 店内の明かり
    x.fillStyle = '#fef3c7'; x.fillRect(wx + 4, 135, 67, 100);
  }
  return T(c);
}

// 2. つまんでごらんケーキ工房（志摩桜井）
export function tsumandegoranCakeTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 明るいクリーム色の洋風漆喰外壁
  x.fillStyle = '#fef9c3'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#fef08a';
  for (let y = 0; y < H; y += 18) x.fillRect(0, y, W, 2);

  // 看板（クラシカルなダークブラウン）
  x.fillStyle = '#451a03'; x.fillRect(20, 12, W - 40, 56);
  x.strokeStyle = '#d97706'; x.lineWidth = 3; x.strokeRect(20, 12, W - 40, 56);
  x.fillStyle = '#fef3c7'; x.font = 'bold 22px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('つまんでご卵  ケーキ工房', W / 2, 42);
  x.font = '11px sans-serif'; x.fillStyle = '#fed7aa';
  x.fillText('CAKE FACTORY  SINCE 2004 • 糸島ロール & 特製なめらかプリン', W / 2, 60);

  // ロールケーキ＆プリンのイラスト
  x.fillStyle = '#f59e0b';
  x.beginPath(); x.ellipse(75, 140, 32, 24, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ffffff';
  x.beginPath(); x.ellipse(75, 140, 20, 14, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#b45309'; x.font = 'bold 12px sans-serif';
  x.fillText('糸島ロール', 75, 180);

  // カフェテラス・アーチ窓
  for (let i = 0; i < 3; i++) {
    const wx = 145 + i * 110;
    x.fillStyle = '#0f172a';
    x.beginPath();
    x.arc(wx + 42, 130, 42, Math.PI, 0, false);
    x.lineTo(wx + 84, 240);
    x.lineTo(wx, 240);
    x.closePath();
    x.fill();
    x.strokeStyle = '#78350f'; x.lineWidth = 4; x.stroke();
    // ガラス反射
    x.fillStyle = '#93c5fd'; x.fillRect(wx + 6, 135, 72, 100);
  }
  return T(c);
}

// 3. 前原宿 古材の森（旧西原邸・歴史町家）
export function kozainomoriTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 白漆喰と黒褐色の焼杉板
  x.fillStyle = '#f8fafc'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#1c1917'; x.fillRect(0, H - 70, W, 70); // 腰板（焼杉）

  // 重厚な木造梁・柱
  x.fillStyle = '#292524';
  x.fillRect(0, 0, W, 12);
  x.fillRect(0, 90, W, 14);
  for (let vx = 0; vx <= W; vx += 85) x.fillRect(vx, 0, 10, H);

  // 2階千本格子（出格子）
  for (let vx = 10; vx < W - 10; vx += 85) {
    x.fillStyle = '#44403c'; x.fillRect(vx + 4, 18, 70, 68);
    x.fillStyle = '#1c1917';
    for (let lx = vx + 8; lx < vx + 70; lx += 8) x.fillRect(lx, 18, 3, 68);
  }

  // 藍染暖簾「古材の森」
  x.fillStyle = '#1e3a8a'; x.fillRect(180, 105, 150, 45);
  x.fillStyle = '#ffffff'; x.font = 'bold 18px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('古 材 の 森', 255, 135);
  x.font = '10px sans-serif'; x.fillText('旧唐津街道 前原宿 西原邸', 255, 165);
  return T(c);
}

// 4. 前原駅前 角屋食堂（大正10年創業・老舗食堂）
export function kadoyaShokudoTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 昭和レトロなタイル壁
  x.fillStyle = '#fef3c7'; x.fillRect(0, 0, W, H);

  // 青い布テント庇（角屋名物）
  x.fillStyle = '#1d4ed8'; x.fillRect(0, 15, W, 60);
  x.fillStyle = '#ffffff';
  for (let tx = 0; tx < W; tx += 40) x.fillRect(tx, 15, 20, 60);

  // メイン看板
  x.fillStyle = '#ffffff'; x.fillRect(30, 85, W - 60, 48);
  x.strokeStyle = '#b91c1c'; x.lineWidth = 3; x.strokeRect(30, 85, W - 60, 48);
  x.fillStyle = '#b91c1c'; x.font = 'bold 24px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('角 屋 食 堂', W / 2, 118);

  // 暖簾とお品書き
  x.fillStyle = '#1e293b'; x.font = '12px sans-serif';
  x.fillText('大正十年創業 • 定食 • 丼物 • ちゃんぽん • 名物ポークチャップ', W / 2, 150);

  // 1階入口引き戸と食品サンプルショーケース
  x.fillStyle = '#64748b'; x.fillRect(40, 165, 110, 80);
  x.strokeStyle = '#334155'; x.lineWidth = 2; x.strokeRect(40, 165, 110, 80);
  x.fillStyle = '#ffffff'; x.font = 'bold 11px sans-serif';
  x.fillText('お品書き サンプル', 95, 205);

  x.fillStyle = '#334155'; x.fillRect(190, 165, 130, 85);
  x.fillStyle = '#f8fafc';
  x.fillRect(200, 175, 50, 70); x.fillRect(260, 175, 50, 70);
  return T(c);
}

// 5. 糸島くらし×ここのき（クラフト＆生活道具）
export function kokonokiTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#f1f5f9'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#334155'; x.fillRect(0, 0, W, 10);

  // 木製切り文字看板「糸島くらし×ここのき」
  x.fillStyle = '#854d0e'; x.fillRect(40, 25, W - 80, 52);
  x.strokeStyle = '#ca8a04'; x.lineWidth = 2; x.strokeRect(40, 25, W - 80, 52);
  x.fillStyle = '#fef08a'; x.font = 'bold 20px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('糸 島 く ら し × こ こ の き', W / 2, 58);
  x.font = '10px sans-serif'; x.fillStyle = '#ffffff';
  x.fillText('糸島のつくり手による木工・陶器・クラフト生活道具', W / 2, 72);

  // 洗練された大きなガラスウィンドウ（作品展示）
  for (let i = 0; i < 3; i++) {
    const wx = 50 + i * 140;
    x.fillStyle = '#0f172a'; x.fillRect(wx, 100, 120, 140);
    x.strokeStyle = '#a16207'; x.lineWidth = 3; x.strokeRect(wx, 100, 120, 140);
    x.fillStyle = '#fef9c3'; x.fillRect(wx + 6, 106, 108, 128);
    x.fillStyle = '#713f12'; x.font = 'bold 11px sans-serif';
    x.fillText(i === 0 ? '木の器' : (i === 1 ? '糸島焼' : '天然染織'), wx + 60, 170);
  }
  return T(c);
}

// 6. イリスロード伊都（前原中央商店街フラッグバナー）
export function irisRoadBannerTex() {
  const W = 128, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 鮮やかなレインボー＆スカイブルーのペナント
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0284c7');
  g.addColorStop(0.5, '#38bdf8');
  g.addColorStop(1, '#0369a1');
  x.fillStyle = g; x.fillRect(0, 0, W, H);

  x.fillStyle = '#ffffff'; x.font = 'bold 18px sans-serif'; x.textAlign = 'center';
  x.fillText('IRIS', W / 2, 45);
  x.fillText('ROAD', W / 2, 70);
  x.fillText('ITO', W / 2, 95);
  x.font = 'bold 14px "Hiragino Kaku Gothic ProN", sans-serif';
  x.fillText('前 原', W / 2, 145);
  x.fillText('中 央', W / 2, 175);
  x.fillText('商 店 街', W / 2, 205);
  return T(c);
}

// 7. 牧のうどん 本店（加布里）
export function makinoudonTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 白壁の大型ロードサイド平屋店舗
  x.fillStyle = '#f8fafc'; x.fillRect(0, 0, W, H);

  // 黄色と赤の超ド派手な「牧のうどん」看板塔
  x.fillStyle = '#facc15'; x.fillRect(16, 12, W - 32, 65);
  x.strokeStyle = '#b91c1c'; x.lineWidth = 4; x.strokeRect(16, 12, W - 32, 65);
  x.fillStyle = '#b91c1c'; x.font = '900 32px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('釜揚げ  牧 の う ど ん  本 店', W / 2, 54);
  x.font = 'bold 12px sans-serif'; x.fillStyle = '#1e293b';
  x.fillText('福岡・糸島のソウルフード • 麺の硬さ選べます (軟・中・硬) • スープ足しヤカン常備', W / 2, 72);

  // 名物やかんのイラスト
  x.fillStyle = '#ca8a04';
  x.beginPath(); x.arc(70, 150, 30, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#78350f'; x.fillRect(50, 115, 40, 8);
  x.font = 'bold 11px sans-serif'; x.fillStyle = '#ffffff';
  x.fillText('スープ', 70, 145); x.fillText('やかん', 70, 160);

  // ガラス張りの広大な店内席
  for (let i = 0; i < 4; i++) {
    const wx = 125 + i * 90;
    x.fillStyle = '#1e293b'; x.fillRect(wx, 110, 78, 125);
    x.strokeStyle = '#facc15'; x.lineWidth = 3; x.strokeRect(wx, 110, 78, 125);
    x.fillStyle = '#fef08a'; x.fillRect(wx + 4, 115, 70, 115);
  }
  return T(c);
}

// 8. ドライブイン鳥 糸島店（加布里）
export function driveinToriTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);

  // オレンジの特大看板
  x.fillStyle = '#ea580c'; x.fillRect(16, 12, W - 32, 60);
  x.strokeStyle = '#ffffff'; x.lineWidth = 3; x.strokeRect(16, 12, W - 32, 60);
  x.fillStyle = '#ffffff'; x.font = '900 28px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('やき鳥  ドライブイン鳥  糸島店', W / 2, 50);
  x.font = 'bold 12px sans-serif'; x.fillStyle = '#fef08a';
  x.fillText('名物鳥めし • 若鶏網焼き • 創業昭和四十四年', W / 2, 68);

  // コック帽の鳥マスコット
  x.beginPath(); x.arc(80, 150, 32, 0, Math.PI * 2);
  x.fillStyle = '#fef08a'; x.fill();
  x.fillStyle = '#ea580c'; x.font = 'bold 13px sans-serif';
  x.fillText('鳥めし', 80, 155);

  // 赤ちょうちんとガラス窓
  for (let i = 0; i < 3; i++) {
    const cx = 160 + i * 110;
    // 赤ちょうちん
    x.fillStyle = '#dc2626'; x.beginPath(); x.ellipse(cx, 110, 18, 24, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#ffffff'; x.font = 'bold 12px sans-serif'; x.fillText('鳥', cx, 115);
    // 窓
    x.fillStyle = '#334155'; x.fillRect(cx - 35, 140, 70, 95);
    x.fillStyle = '#ffedd5'; x.fillRect(cx - 30, 145, 60, 85);
  }
  return T(c);
}

// 9. 加布里漁港 カキ小屋（ひろちゃん・住吉丸）
export function kafuriOysterTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // カキ小屋特有の大型ビニールハウス壁
  x.fillStyle = '#e2e8f0'; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#94a3b8'; x.lineWidth = 2;
  for (let xPos = 0; xPos < W; xPos += 20) { x.beginPath(); x.moveTo(xPos, 0); x.lineTo(xPos, H); x.stroke(); }

  // 大看板
  x.fillStyle = '#0284c7'; x.fillRect(20, 16, W - 40, 56);
  x.fillStyle = '#ffffff'; x.font = 'bold 22px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('加布里漁港  カキ小屋（ひろちゃん・住吉丸）', W / 2, 45);
  x.font = 'bold 12px sans-serif'; x.fillStyle = '#fef08a';
  x.fillText('糸島本場 焼き牡蠣 • 加布里特産 天然ハマグリ • 炭火焼き', W / 2, 64);

  // 大漁旗
  const flagX = 35, flagY = 90;
  x.fillStyle = '#dc2626'; x.fillRect(flagX, flagY, 90, 55);
  x.fillStyle = '#facc15'; x.beginPath(); x.arc(flagX + 45, flagY + 28, 20, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ffffff'; x.font = '900 16px serif'; x.fillText('大漁', flagX + 45, flagY + 34);

  // 炭火コーナー
  x.fillStyle = '#1e293b'; x.fillRect(150, 100, W - 180, 130);
  x.fillStyle = '#f97316'; x.font = 'bold 15px sans-serif';
  x.fillText('🔥 炭火焼き立て！ 特大ハマグリ & 牡蠣一盛 1,000円', (W + 150) / 2, 140);
  x.fillStyle = '#f8fafc'; x.font = '12px sans-serif';
  x.fillText('ジャンパー貸出無料 • 炭代一網込み • 持ち込みOK', (W + 150) / 2, 175);
  return T(c);
}

// 10. 二丈温泉 きららの湯（二丈深江）
export function kiraranoyuTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 和風温泉旅館の格子と木肌
  x.fillStyle = '#78350f'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#fef3c7'; x.fillRect(10, 10, W - 20, H - 20);

  // 看板
  x.fillStyle = '#1c1917'; x.fillRect(30, 20, W - 60, 52);
  x.fillStyle = '#fef08a'; x.font = 'bold 24px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('二 丈 温 泉  き ら ら の 湯', W / 2, 54);
  x.font = '11px sans-serif'; x.fillStyle = '#ffffff';
  x.fillText('天然ラドン温泉 • 露天風呂 • サウナ • 糸島深江の癒やし湯', W / 2, 70);

  // 温泉マーク♨
  x.fillStyle = '#dc2626'; x.font = 'bold 44px sans-serif';
  x.fillText('♨', 80, 155);

  // 和風格子窓
  for (let i = 0; i < 3; i++) {
    const wx = 140 + i * 115;
    x.fillStyle = '#451a03'; x.fillRect(wx, 100, 95, 120);
    x.fillStyle = '#fef3c7';
    for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) {
      x.fillRect(wx + 8 + col * 28, 108 + r * 35, 22, 28);
    }
  }
  return T(c);
}

// 11. 福ふくの里（二丈福井）
export function fukufukunoutaTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.fillStyle = '#f8fafc'; x.fillRect(0, 0, W, H);

  // 菜の花イエローの大看板
  x.fillStyle = '#facc15'; x.fillRect(16, 12, W - 32, 58);
  x.strokeStyle = '#15803d'; x.lineWidth = 3; x.strokeRect(16, 12, W - 32, 58);
  x.fillStyle = '#15803d'; x.font = '900 26px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('福 ふ く の 里', W / 2, 48);
  x.font = 'bold 12px sans-serif'; x.fillStyle = '#1e293b';
  x.fillText('福吉漁港直送の新鮮鮮魚 • 二丈の旬野菜 • 一面の菜の花畑', W / 2, 66);

  // 魚と野菜のイラスト
  x.fillStyle = '#0284c7'; x.font = 'bold 16px sans-serif';
  x.fillText('🐟 朝獲れ天然真鯛', 120, 120);
  x.fillStyle = '#16a34a';
  x.fillText('🥬 二丈特産野菜', 120, 150);
  x.fillStyle = '#eab308';
  x.fillText('🌼 菜の花まつり', 120, 180);

  // 直売所エントランス
  x.fillStyle = '#334155'; x.fillRect(260, 95, 220, 140);
  x.fillStyle = '#93c5fd'; x.fillRect(270, 105, 200, 120);
  return T(c);
}

// 12. ロンドンバスカフェ（志摩野北・実物2階建てバス外観）
export function londonBusTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 鮮烈なロンドンレッド
  x.fillStyle = '#b91c1c'; x.fillRect(0, 0, W, H);

  // ホワイト帯＆ロゴ
  x.fillStyle = '#ffffff'; x.fillRect(0, 100, W, 22);
  x.fillStyle = '#0f172a'; x.font = '900 15px sans-serif'; x.textAlign = 'center';
  x.fillText('LONDON BUS CAFE  •  ROUTE 15 ITOSHIMA', W / 2, 117);

  // 行先表示板（2階前頭部）
  x.fillStyle = '#18181b'; x.fillRect(20, 12, 180, 28);
  x.fillStyle = '#facc15'; x.font = 'bold 14px monospace';
  x.fillText('ROUTE 15 NOKITA', 110, 31);

  // 2階窓列
  for (let i = 0; i < 6; i++) {
    const wx = 20 + i * 78;
    x.fillStyle = '#0f172a'; x.fillRect(wx, 45, 68, 48);
    x.strokeStyle = '#e2e8f0'; x.lineWidth = 2; x.strokeRect(wx, 45, 68, 48);
    x.fillStyle = '#38bdf8'; x.fillRect(wx + 4, 49, 60, 40);
  }

  // 1階窓列
  for (let i = 0; i < 5; i++) {
    const wx = 100 + i * 78;
    x.fillStyle = '#0f172a'; x.fillRect(wx, 130, 68, 55);
    x.strokeStyle = '#e2e8f0'; x.lineWidth = 2; x.strokeRect(wx, 130, 68, 55);
    x.fillStyle = '#38bdf8'; x.fillRect(wx + 4, 134, 60, 47);
  }

  // 乗降口（左端後部ステップ）
  x.fillStyle = '#18181b'; x.fillRect(20, 130, 65, 110);
  x.fillStyle = '#fef08a'; x.font = 'bold 12px sans-serif';
  x.fillText('ENTRANCE', 52, 185);

  // ジェラートスタンドサイン
  x.fillStyle = '#fef08a'; x.font = 'bold 13px sans-serif';
  x.fillText('🍦 ITALIAN GELATO & COFFEE', W / 2, 215);

  // タイヤハウス
  x.fillStyle = '#18181b';
  x.beginPath(); x.arc(95, 256, 32, Math.PI, 0, false); x.fill();
  x.beginPath(); x.arc(415, 256, 32, Math.PI, 0, false); x.fill();
  return T(c);
}

// 13. Bakery Restaurant CURRENT（志摩野北）
export function currentCafeTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 地中海リゾート風白壁
  x.fillStyle = '#f8fafc'; x.fillRect(0, 0, W, H);

  // ウッドサイン「CURRENT」
  x.fillStyle = '#3b2514'; x.fillRect(30, 16, W - 60, 52);
  x.fillStyle = '#fef3c7'; x.font = 'bold 26px "Hiragino Mincho ProN", serif'; x.textAlign = 'center';
  x.fillText('C U R R E N T', W / 2, 48);
  x.font = '10px sans-serif'; x.fillStyle = '#cbd5e1';
  x.fillText('BAKERY RESTAURANT  SINCE 2007 • 玄界灘を望む高台のテラス', W / 2, 64);

  // テラコッタレンガのアクセント
  x.fillStyle = '#c2410c'; x.fillRect(0, H - 24, W, 24);

  // アーチガラス窓とベーカリーテラス
  for (let i = 0; i < 3; i++) {
    const wx = 50 + i * 145;
    x.fillStyle = '#0f172a'; x.beginPath();
    x.arc(wx + 55, 110, 55, Math.PI, 0, false);
    x.lineTo(wx + 110, 220);
    x.lineTo(wx, 220);
    x.closePath();
    x.fill();
    x.strokeStyle = '#78350f'; x.lineWidth = 4; x.stroke();
    x.fillStyle = '#bae6fd'; x.fillRect(wx + 6, 115, 98, 100);
  }
  return T(c);
}

// 14. Beach Cafe SUNSET（二見ヶ浦）
export function sunsetCafeTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 流木・ウッドプランク外壁
  x.fillStyle = '#6c4a2a'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#52341b';
  for (let y = 0; y < H; y += 15) x.fillRect(0, y, W, 2);

  // サーフボード型看板
  x.fillStyle = '#f97316';
  x.beginPath(); x.ellipse(W / 2, 45, 180, 28, 0, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#ffffff'; x.lineWidth = 3; x.stroke();
  x.fillStyle = '#ffffff'; x.font = '900 22px "Trebuchet MS", sans-serif'; x.textAlign = 'center';
  x.fillText('Beach Cafe  SUNSET', W / 2, 50);
  x.font = 'bold 10px sans-serif'; x.fillStyle = '#fef08a';
  x.fillText('SINCE 1990  FUTAMIGAURA • 糸島サーフ＆カフェ文化の発祥地', W / 2, 66);

  // ウッドデッキとオープンウィンドウ
  for (let i = 0; i < 3; i++) {
    const wx = 55 + i * 140;
    x.fillStyle = '#1e293b'; x.fillRect(wx, 95, 110, 130);
    x.strokeStyle = '#f59e0b'; x.lineWidth = 3; x.strokeRect(wx, 95, 110, 130);
    x.fillStyle = '#fed7aa'; x.fillRect(wx + 6, 100, 98, 120);
  }
  return T(c);
}

// 15. 岐志漁港 カキ小屋群（志摩岐志）
export function kishiOysterTex() {
  const W = 512, H = 256, c = cv(W, H), x = c.getContext('2d');
  // カラフルなカキ小屋テント（岐志名物）
  x.fillStyle = '#0284c7'; x.fillRect(0, 0, W, H);

  // 大看板
  x.fillStyle = '#facc15'; x.fillRect(20, 14, W - 40, 56);
  x.fillStyle = '#1e293b'; x.font = '900 22px "Hiragino Kaku Gothic ProN", sans-serif'; x.textAlign = 'center';
  x.fillText('岐志漁港  糸島カキ街道（10軒連なるカキ小屋群）', W / 2, 45);
  x.font = 'bold 12px sans-serif'; x.fillStyle = '#b91c1c';
  x.fillText('のぶりん • 日進丸 • 大黒丸 • 冨士丸 • 徳栄丸 • 豊久丸', W / 2, 63);

  // 炭火煙と網焼き牡蠣
  x.fillStyle = '#1e293b'; x.fillRect(40, 90, W - 80, 140);
  x.fillStyle = '#ffffff'; x.font = 'bold 16px sans-serif';
  x.fillText('🦪 糸島最大の牡蠣の聖地！ 獲れたてミルキー真牡蠣', W / 2, 130);
  x.fillStyle = '#f97316'; x.font = 'bold 14px sans-serif';
  x.fillText('名物 牡蠣めし • カキフライ • ホタテ • サザエつぼ焼き', W / 2, 165);
  x.fillStyle = '#38bdf8'; x.font = '12px sans-serif';
  x.fillText('港の潮風を感じながらアツアツを堪能！', W / 2, 195);
  return T(c);
}

// 16. 遠景ビルボード用ツリーテクスチャ（松・杉・照葉樹の写真風）
export function treeBillboardTex(type = 0) {
  const W = 128, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.clearRect(0, 0, W, H);

  if (type === 0) {
    // 針葉樹（杉・ヒノキ・松：雷山・可也山山腹）
    // 幹
    x.fillStyle = '#3e2723'; x.fillRect(W / 2 - 4, 160, 8, 90);
    // 幾重にも重なる三角の針葉樹レイヤー（自然なグラデーションと陰影）
    const layers = [
      { y: 30, w: 28, h: 45, col: '#4d7c0f' },
      { y: 65, w: 44, h: 55, col: '#3f6212' },
      { y: 105, w: 58, h: 65, col: '#365314' },
      { y: 145, w: 68, h: 75, col: '#1a2e05' },
    ];
    layers.forEach(l => {
      x.fillStyle = l.col;
      x.beginPath();
      x.moveTo(W / 2, l.y - l.h * 0.5);
      x.lineTo(W / 2 + l.w, l.y + l.h * 0.5);
      x.lineTo(W / 2 - l.w, l.y + l.h * 0.5);
      x.closePath(); x.fill();

      // ハイライト（光側）
      x.fillStyle = 'rgba(255, 255, 255, 0.12)';
      x.beginPath();
      x.moveTo(W / 2, l.y - l.h * 0.5);
      x.lineTo(W / 2 + l.w * 0.5, l.y + l.h * 0.5);
      x.lineTo(W / 2, l.y + l.h * 0.5);
      x.closePath(); x.fill();
    });
  } else {
    // 広葉樹・照葉樹（クスノキ・シイ・ヤマザクラ：平野・丘陵）
    x.fillStyle = '#4e342e'; x.fillRect(W / 2 - 5, 140, 10, 110);
    // 丸みを帯びた豊かな樹冠クラスター
    const foliage = [
      { x: W / 2, y: 70, r: 42, col: '#65a30d' },
      { x: W / 2 - 25, y: 100, r: 35, col: '#4d7c0f' },
      { x: W / 2 + 25, y: 100, r: 35, col: '#3f6212' },
      { x: W / 2, y: 120, r: 44, col: '#365314' },
    ];
    foliage.forEach(f => {
      x.beginPath(); x.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      x.fillStyle = f.col; x.fill();
      x.beginPath(); x.arc(f.x - 8, f.y - 8, f.r * 0.6, 0, Math.PI * 2);
      x.fillStyle = 'rgba(255, 255, 255, 0.1)'; x.fill();
    });
  }
  return T(c);
}

// 17. 遠景ビルボード用ビルテクスチャ（市街地遠景）
export function buildingBillboardTex(floors = 4, variant = 0) {
  const W = 128, H = 256, c = cv(W, H), x = c.getContext('2d');
  x.clearRect(0, 0, W, H);

  // ビル外郭
  const bH = Math.min(240, floors * 45);
  const topY = H - bH;
  x.fillStyle = variant === 0 ? '#cbd5e1' : (variant === 1 ? '#e2e8f0' : '#94a3b8');
  x.fillRect(10, topY, W - 20, bH);

  // 屋上塔屋
  x.fillStyle = '#475569';
  x.fillRect(W / 2 - 16, topY - 14, 32, 14);

  // 窓グリッド
  const winRows = Math.floor(bH / 30);
  for (let r = 0; r < winRows; r++) {
    const wy = topY + 10 + r * 28;
    for (let col = 0; col < 4; col++) {
      const wx = 18 + col * 24;
      x.fillStyle = '#1e293b'; x.fillRect(wx, wy, 16, 18);
      x.fillStyle = '#38bdf8'; x.fillRect(wx + 2, wy + 2, 12, 14);
    }
  }
  return T(c);
}

// 18. 電柱トランス・アーム（ユーティリティポール）
export function utilityPoleTex() {
  const W = 128, H = 128, c = cv(W, H), x = c.getContext('2d');
  // 変圧器（円筒トランス・グレー）
  x.fillStyle = '#64748b'; x.fillRect(20, 20, 88, 88);
  x.strokeStyle = '#334155'; x.lineWidth = 3; x.strokeRect(20, 20, 88, 88);
  x.fillStyle = '#facc15'; x.font = 'bold 12px monospace'; x.textAlign = 'center';
  x.fillText('⚡ 6600V', W / 2, 68);
  return T(c);
}

// 19. 道路標識（速度・カーブ・横断歩道・踏切）
export function trafficSignTex(kind = 'speed40') {
  const W = 128, H = 128, c = cv(W, H), x = c.getContext('2d');
  x.clearRect(0, 0, W, H);
  x.textAlign = 'center';

  if (kind === 'speed40' || kind === 'speed30') {
    // 制限速度標識（白地に赤丸、青文字）
    x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2);
    x.fillStyle = '#ffffff'; x.fill();
    x.strokeStyle = '#dc2626'; x.lineWidth = 14; x.stroke();
    x.fillStyle = '#1d4ed8'; x.font = '900 48px "Arial Black", sans-serif';
    x.fillText(kind === 'speed40' ? '40' : '30', 64, 80);
  } else if (kind === 'crossing') {
    // 横断歩道（青い五角形、歩行者シルエット）
    x.beginPath();
    x.moveTo(64, 8); x.lineTo(120, 52); x.lineTo(100, 120); x.lineTo(28, 120); x.lineTo(8, 52);
    x.closePath();
    x.fillStyle = '#2563eb'; x.fill();
    x.strokeStyle = '#ffffff'; x.lineWidth = 4; x.stroke();
    x.fillStyle = '#ffffff'; x.font = 'bold 42px sans-serif';
    x.fillText('🚶', 64, 84);
  } else if (kind === 'curve') {
    // 急カーブ注意（黄色い菱形、黒矢印）
    x.save();
    x.translate(64, 64); x.rotate(Math.PI / 4);
    x.fillStyle = '#facc15'; x.fillRect(-44, -44, 88, 88);
    x.strokeStyle = '#18181b'; x.lineWidth = 5; x.strokeRect(-44, -44, 88, 88);
    x.restore();
    x.fillStyle = '#18181b'; x.font = '900 44px sans-serif';
    x.fillText('⚡', 64, 80);
  }
  return T(c);
}

// 20. 案内青看板（ロードガイドサイン）
export function guideSignTex(mainText, subText, arrow = 'straight') {
  const W = 256, H = 128, c = cv(W, H), x = c.getContext('2d');
  // 国土交通省規格の案内標識ブルー
  x.fillStyle = '#0369a1'; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#ffffff'; x.lineWidth = 4; x.strokeRect(3, 3, W - 6, H - 6);

  x.fillStyle = '#ffffff'; x.textAlign = 'center';
  x.font = 'bold 24px "Hiragino Kaku Gothic ProN", sans-serif';
  x.fillText(mainText, W / 2 + 18, 52);
  x.font = '12px sans-serif'; x.fillStyle = '#bae6fd';
  x.fillText(subText, W / 2 + 18, 76);

  // 矢印マーク
  x.fillStyle = '#ffffff'; x.font = '900 36px sans-serif';
  const arrowChar = arrow === 'left' ? '←' : (arrow === 'right' ? '→' : '↑');
  x.fillText(arrowChar, 42, 68);

  x.font = 'bold 11px sans-serif'; x.fillStyle = '#fef08a';
  x.fillText('県道 567 / 54 号線', W / 2 + 18, 104);
  return T(c);
}

// 21. 自動販売機（自販機・赤/青）
export function vendingMachineTex(brand = 'red') {
  const W = 128, H = 256, c = cv(W, H), x = c.getContext('2d');
  // 赤（コカコーラ系）または青（アクエリアス/ポカリ系）
  const mainCol = brand === 'red' ? '#dc2626' : '#0284c7';
  x.fillStyle = mainCol; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#1e293b'; x.lineWidth = 3; x.strokeRect(0, 0, W, H);

  // 上部電照パネル
  x.fillStyle = '#ffffff'; x.fillRect(10, 10, W - 20, 24);
  x.fillStyle = mainCol; x.font = '900 13px sans-serif'; x.textAlign = 'center';
  x.fillText(brand === 'red' ? 'COLD & HOT' : 'DRINK STAND', W / 2, 27);

  // 缶・ペットボトル陳列ディスプレイ（3段）
  for (let r = 0; r < 3; r++) {
    const dy = 42 + r * 38;
    x.fillStyle = '#0f172a'; x.fillRect(10, dy, W - 20, 32);
    for (let c = 0; c < 5; c++) {
      const cx = 16 + c * 20;
      x.fillStyle = (r + c) % 2 ? '#f87171' : '#38bdf8';
      x.fillRect(cx, dy + 4, 14, 20);
      // 価格ボタン
      x.fillStyle = '#22c55e'; x.fillRect(cx, dy + 25, 14, 4);
    }
  }

  // お札・小銭投入口＆返却レバー
  x.fillStyle = '#1e293b'; x.fillRect(75, 160, 40, 28);
  x.fillStyle = '#22c55e'; x.fillRect(85, 166, 20, 4); // 紙幣口

  // 取り出し口（プッシュフラップ）
  x.fillStyle = '#0f172a'; x.fillRect(16, 200, W - 32, 40);
  x.strokeStyle = '#64748b'; x.lineWidth = 2; x.strokeRect(16, 200, W - 32, 40);
  x.fillStyle = '#94a3b8'; x.font = 'bold 11px sans-serif';
  x.fillText('PUSH', W / 2, 225);
  return T(c);
}

// 22. カーブミラー（丸型凸面鏡）
export function curveMirrorTex() {
  const W = 128, H = 128, c = cv(W, H), x = c.getContext('2d');
  // オレンジの外枠
  x.beginPath(); x.arc(64, 64, 60, 0, Math.PI * 2);
  x.fillStyle = '#ea580c'; x.fill();

  // 鏡面（魚眼凸面鏡の光沢と景色反射）
  x.beginPath(); x.arc(64, 64, 50, 0, Math.PI * 2);
  const g = x.createRadialGradient(50, 50, 10, 64, 64, 50);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.3, '#bae6fd');
  g.addColorStop(0.8, '#0369a1');
  g.addColorStop(1, '#0f172a');
  x.fillStyle = g; x.fill();
  x.strokeStyle = '#ffffff'; x.lineWidth = 3; x.stroke();
  return T(c);
}
