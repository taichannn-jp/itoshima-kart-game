// 糸島の地理モデル（純粋な数学。DOM/Three非依存）
// 座標: x=東, z=南 (北は -z)。1unit=1m。実在の位置関係を約1/10に圧縮。
// 海は西(玄界灘)と北。二見ヶ浦=西海岸、芥屋の大門=北西端、前原=東の市街、白糸の滝=南東の山麓。

export const SIZE = 2400, SEG = 300, X0 = -1100, Z0 = -1200, STEP = SIZE / SEG;

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function h2(x, y) {
  let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(h2(xi, yi), h2(xi + 1, yi), u), lerp(h2(xi, yi + 1), h2(xi + 1, yi + 1), u), v);
}
export function fbm(x, y, o = 3) {
  let a = 0.5, f = 1, s = 0, n = 0;
  for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

// ---- 海岸線 ----
export const coastX = z => -800 - z * 0.3 + 60 * Math.sin(z * 0.01);
export const zN = x => -1120 + 40 * Math.sin(x * 0.008);
export const landD = (x, z) => Math.min(x - coastX(z), z - zN(x));

// ---- 山 ----
const PEAKS = [
  [480, 1060, 240, 130],   // 立石山
  [1000, 1100, 300, 150],  // 雷山
  [1260, 420, 190, 140],
  [1200, -520, 170, 150],
  [-100, -1010, 115, 110], // 芥屋〜深江の丘
  [-330, -330, 70, 130],
  [230, -330, 85, 140],
];
export function mount(x, z) {
  let m = 0;
  for (const [px, pz, ph, s] of PEAKS) {
    const dx = x - px, dz = z - pz;
    m += ph * Math.exp(-(dx * dx + dz * dz) / (2 * s * s));
  }
  const rug = 0.8 + 0.4 * fbm(x * 0.008, z * 0.008);
  m += 150 * smooth(850, 1180, z) * rug;
  m += 170 * smooth(1000, 1260, x) * rug;
  return 0.7 * m * (0.85 + 0.3 * vnoise(x * 0.02, z * 0.02)) * smooth(90, 300, landD(x, z));
}
export function baseH(x, z) {
  const d = landD(x, z);
  if (d < 0) return Math.max(d * 0.07, -7);
  const und = (fbm(x * 0.004 + 10, z * 0.004) - 0.28) * 5 * smooth(40, 200, d);
  return 0.5 * smooth(0, 50, d) + und;
}

// ---- 道路 ----
function catmull(pts, step) {
  // 簡易 Catmull-Rom(センリペタル近似)で step[m] ごとにサンプリング
  const out = [];
  const P = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

// スポット（実在の位置関係に基づく）
const cz = z => coastX(z);
export const SPOTS = [
  { id: 'futami', name: '二見ヶ浦 夫婦岩', x: cz(100) + 26, z: 100, color: 0xff7aa8,
    text: '海に浮かぶ夫婦岩と白い鳥居。夕日の名所！' },
  { id: 'keya', name: '芥屋の大門', x: cz(-1030) + 70, z: -1030, color: 0xffd23f,
    text: '玄界灘に迫る日本最大級の玄武岩の柱状節理。' },
  { id: 'shiraito', name: '白糸の滝', x: 940, z: 842, color: 0x4fd1ff,
    text: '山あいに白い糸のように落ちる清涼の滝。' },
  { id: 'palm', name: 'サンセットロード ヤシ並木', x: cz(-450) + 60, z: -450, color: 0xff9a3c,
    text: '海沿いのヤシ並木。夕日に染まる絶景ドライブ道。' },
  { id: 'itoasai', name: '伊都菜彩（直売所）', x: 250, z: 536, color: 0x7cd957,
    text: '新鮮な野菜・魚介が並ぶ、糸島の食の台所。' },
  { id: 'station', name: '筑前前原駅前', x: 700, z: 300, color: 0xb388ff,
    text: '糸島の玄関口。市街地の中心です。' },
];
export const KEYA_ROCK = { x: SPOTS[1].x - 32, z: SPOTS[1].z - 42 };
export const START = { x: 560, z: 392, heading: -Math.PI / 2 }; // 町の西端から西向き

// 町のグリッド
export const TOWN = { x0: 520, x1: 880, z0: 120, z1: 480, n: 4 };
const gx = [], gz = [];
for (let i = 0; i <= TOWN.n; i++) { gx.push(TOWN.x0 + i * 90); gz.push(TOWN.z0 + i * 90); }
export const TOWN_X = gx, TOWN_Z = gz;
export const inTown = (x, z, m = 0) => x > TOWN.x0 - m && x < TOWN.x1 + m && z > TOWN.z0 - m && z < TOWN.z1 + m;

const coastPts = [];
for (let z = -1030; z <= 100; z += 100) coastPts.push([coastX(z) + 60, z]);

export const ROAD_DEFS = [
  // A: サンセットロード〜二見ヶ浦〜糸島中央〜前原
  { name: 'sunset', w: 12, pts: [...coastPts, [coastX(230) + 90, 260], [-330, 380], [-60, 450], [250, 520], [450, 440], [520, 390]] },
  // C: 山側の内陸ループ（前原〜芥屋）
  { name: 'inland', w: 11, pts: [[700, 120], [650, 0], [520, -250], [330, -520], [90, -740], [-180, -910], [SPOTS[1].x, SPOTS[1].z]] },
  // B: 白糸の滝への山側分岐
  { name: 'falls', w: 10, pts: [[880, 480], [900, 600], [925, 720], [940, 842], [945, 872]] },
  // 二見ヶ浦の浜への支線
  { name: 'beach', w: 8, pts: [[cz(100) + 60, 100], [SPOTS[0].x, SPOTS[0].z]] },
  // 伊都菜彩の駐車場
  { name: 'itoasai', w: 8, pts: [[250, 520], [250, 548]] },
];
for (let i = 0; i <= TOWN.n; i++) {
  ROAD_DEFS.push({ name: 'tx' + i, w: 9, pts: [[gx[0], gz[i]], [gx[TOWN.n], gz[i]]], lin: true });
  ROAD_DEFS.push({ name: 'tz' + i, w: 9, pts: [[gx[i], gz[0]], [gx[i], gz[TOWN.n]]], lin: true });
}

export const ROADS = ROAD_DEFS.map(d => {
  const pts = d.lin ? d.pts : catmull(d.pts, 14);
  if (d.lin) {
    const [a, b] = d.pts, L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.round(L / 14);
    pts.length = 0;
    for (let k = 0; k <= n; k++) pts.push([lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)]);
  }
  const samples = pts.map(p => ({ x: p[0], z: p[1], w: d.w, h: baseH(p[0], p[1]) }));
  let acc = 0;
  samples.forEach((s, i) => { if (i) acc += Math.hypot(s.x - samples[i - 1].x, s.z - samples[i - 1].z); s.s = acc; });
  return { name: d.name, w: d.w, samples };
});

// ---- 道路サンプル空間ハッシュ ----
const RC = 120, rhash = new Map();
for (const r of ROADS) for (const s of r.samples) {
  const k = Math.floor(s.x / RC) + ',' + Math.floor(s.z / RC);
  if (!rhash.has(k)) rhash.set(k, []);
  rhash.get(k).push(s);
}
export function nearestRoad(x, z) {
  const cx = Math.floor(x / RC), cy = Math.floor(z / RC);
  let best = null, bd = 1e9;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    const a = rhash.get((cx + i) + ',' + (cy + j));
    if (!a) continue;
    for (const s of a) {
      const d = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
      if (d < bd) { bd = d; best = s; }
    }
  }
  return best ? { d: Math.sqrt(bd), s: best } : null;
}
export const roadDist = (x, z) => { const n = nearestRoad(x, z); return n ? n.d : 999; };

// ---- 田んぼ・畑のパッチワーク ----
export function fieldAt(x, z) {
  const d = landD(x, z);
  if (d < 110 || inTown(x, z, 70)) return -1;
  if (fbm(x * 0.0032 + 3, z * 0.0032 + 7, 2) < 0.4) return -1;
  const cw = 64, ch = 52;
  const ix = Math.floor(x / cw), iz = Math.floor(z / ch);
  const u = (x - ix * cw), v = (z - iz * ch);
  if (u < 3 || v < 3 || u > cw - 1 || v > ch - 1) return -2; // あぜ道
  const hh = h2(ix * 7 + 3, iz * 13 + 1);
  if (hh < 0.18) return -1;
  return Math.floor(h2(ix + 99, iz + 17) * 5) + (h2(ix, iz) > 0.5 ? 10 : 0); // type + 向き(10+)
}

// ---- 地形グリッド ----
export const H = new Float32Array((SEG + 1) * (SEG + 1));
export const hAtGrid = (i, j) => H[j * (SEG + 1) + i];
export function buildHeights() {
  for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
    const x = X0 + i * STEP, z = Z0 + j * STEP;
    const nr = nearestRoad(x, z);
    const roadMask = nr ? smooth(40, 180, nr.d) : 1;
    let nat = baseH(x, z) + mount(x, z) * roadMask;
    if (nr) {
      const s = smooth(nr.s.w / 2 + 6, nr.s.w / 2 + 45, nr.d);
      nat = lerp(nr.s.h, nat, s);
    }
    H[j * (SEG + 1) + i] = nat;
  }
}
// 速度バンプ（町の道路に設置）
export const HUMPS = [
  { x: 610, z: 165, dir: 'x', len: 9 }, { x: 790, z: 255, dir: 'x', len: 9 }, { x: 700, z: 435, dir: 'x', len: 9 },
  { x: 565, z: 210, dir: 'z', len: 9 }, { x: 745, z: 390, dir: 'z', len: 9 }, { x: 835, z: 120, dir: 'z', len: 9 },
];
const HR = 6, HH = 0.28, HC = Math.sqrt(HR * HR - (HR - HH) * (HR - HH));
export function humpH(x, z) {
  let h = 0;
  for (const p of HUMPS) {
    const along = p.dir === 'x' ? x - p.x : z - p.z;
    const perp = p.dir === 'x' ? z - p.z : x - p.x;
    if (Math.abs(along) < p.len / 2 + 1 && Math.abs(perp) < HC) h = Math.max(h, Math.sqrt(HR * HR - perp * perp) - (HR - HH));
  }
  return h;
}
export const HUMP_R = HR, HUMP_H = HH;
export function terrainH(x, z) {
  const fx = (x - X0) / STEP, fz = (z - Z0) / STEP;
  if (fx < 0 || fz < 0 || fx >= SEG || fz >= SEG) return -7;
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, W = SEG + 1;
  const a = H[j * W + i], b = H[j * W + i + 1], c = H[(j + 1) * W + i], d = H[(j + 1) * W + i + 1];
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
export const groundH = (x, z) => terrainH(x, z) + humpH(x, z);
