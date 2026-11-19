// 糸島の地理モデル（純粋な数学。DOM/Three非依存）
// 座標: x=東, z=南 (北は -z)。1unit=1m。実在の位置関係を約1/10に圧縮。
// 海は西(玄界灘)、北(玄界灘)、東(今津湾/博多湾)。南は雷山・背振山地。
// 半島を一周するマリオカート風グランプリコース（全長約4.5km）を整備。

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

// ---- 海岸線（糸島半島の形：西、北、東の三方を海に囲まれたリアルな半島形状） ----
// 西海岸（サンセットロード・二見ヶ浦・芥屋）
export const coastX = z => -800 - z * 0.3 + 60 * Math.sin(z * 0.01);
// 北海岸（玄界灘・野北・桜井）
export const zN = x => -1120 + 40 * Math.sin(x * 0.008);
// 東海岸（今津湾・博多湾方面：北東部から南西に切れ込む湾、元岡・伊都キャンパスは確固たる丘陵陸地）
export const coastEastX = z => {
  if (z > -250) return 9999; // 南側・伊都キャンパス〜福岡市街地方面は広大な陸地
  // z <= -250 では今津湾の美しい入り江が展開
  const t = Math.max(0, Math.min(1, (z - (-420)) / 170));
  const bay = 620 - z * 0.16 + 45 * Math.sin(z * 0.01);
  return bay * (1 - t) + 9999 * t;
};
export const landD = (x, z) => {
  const dWest = x - coastX(z);
  const dNorth = z - zN(x);
  const dEast = coastEastX(z) - x;
  return Math.min(dWest, dNorth, dEast);
};

// ---- 山（立石山、雷山、火山、可也山など糸島の名峰群 ＋ 九州大学・伊都キャンパスの元岡丘陵） ----
const PEAKS = [
  [-750, -880, 120, 100],  // 立石山（芥屋・とったん背後）
  [480, 1060, 240, 130],   // 井原山
  [1000, 1100, 300, 150],  // 雷山
  [1260, 420, 190, 140],
  [1200, -520, 170, 150],
  [-620, -750, 135, 120],  // 火山・檜山（ひやま：芥屋と玄界灘を見下ろす名峰）
  [-330, -330, 155, 140],  // 可也山（糸島富士：秀麗な独立峰）
  [230, -330, 85, 140],
  [770, -35, 36, 175],     // 九州大学・伊都キャンパス（元岡丘陵：標高約20〜35mの緩やかな丘陵地）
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

// ---- Catmull-Rom スプライン補間 ----
export function catmull(pts, step, loop = false) {
  const out = [];
  const P = loop ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]];
  const endI = loop ? P.length - 2 : P.length - 2;
  for (let i = 1; i < endI; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  if (!loop) out.push(pts[pts.length - 1].slice());
  return out;
}

// スポット（実在の位置関係に基づく名所：二見ヶ浦は北東海岸、芥屋の大門は北西端）
const cz = z => coastX(z);
export const SPOTS = [
  { id: 'futami', name: '二見ヶ浦 夫婦岩', x: 60, z: -1060, color: 0xff7aa8,
    text: '海に浮かぶ夫婦岩と白い鳥居。玄界灘の夕日の名所！' },
  { id: 'keya', name: '芥屋の大門（けやのおおと）', x: cz(-880) + 70, z: -880, color: 0xffd23f,
    text: '玄界灘に迫る日本最大級の玄武岩柱状節理と海食洞。' },
  { id: 'tottan', name: 'またいちの塩（工房とったん）', x: cz(-740) + 38, z: -740, color: 0x4fd1ff,
    text: '突端の製塩所。立体塩田と極上ミネラル塩プリン！' },
  { id: 'palm', name: 'サンセットロード ヤシ並木', x: cz(-340) + 60, z: -340, color: 0xff9a3c,
    text: '海沿いのヤシ並木。夕日に染まる絶景ドライブ道。' },
  { id: 'shiraito', name: '白糸の滝', x: 840, z: 720, color: 0x4fd1ff,
    text: '羽金山中腹に白い糸のように落ちる清涼の名瀑。' },
  { id: 'itoasai', name: '伊都菜彩（直売所）', x: 260, z: 440, color: 0x7cd957,
    text: '日本一の売上を誇る新鮮な農畜産物直売所！' },
  { id: 'station', name: '筑前前原駅前', x: 700, z: 320, color: 0xb388ff,
    text: 'JR筑肥線・福岡市地下鉄直通列車の発着する糸島の中心駅。' },
  { id: 'shopping', name: '前原中央商店街', x: 540, z: 320, color: 0xff9900,
    text: '唐津街道の歴史と九大生コミュニティが息づく商店街。' },
  { id: 'kayasan', name: '可也山（糸島富士）展望所', x: -330, z: -300, color: 0x52c41a,
    text: '秀麗な山容を誇る糸島のシンボル。つづら折り展望路！' },
  { id: 'hiyama', name: '火山・檜山（ひやま）パノラマ', x: -620, z: -720, color: 0x13c2c2,
    text: '玄界灘と芥屋を一望する絶景パノラマピーク。' },
  { id: 'kyudai_west', name: '九州大学 ウエストゾーン（理系・Bigどら）', x: 670, z: -35, color: 0x00bcd4,
    text: '理学部・工学部・農学部が集結。伊都図書館と名物食堂Bigどら！' },
  { id: 'kyudai_center', name: '九州大学 センターゾーン（椎木講堂・本部）', x: 770, z: -30, color: 0x9c27b0,
    text: '直径100mの円形シンボル椎木講堂と大学本部棟がそびえる中枢。' },
  { id: 'kyudai_east', name: '九州大学 イーストゾーン（中央図書館・寮）', x: 870, z: -20, color: 0x3f51b5,
    text: '文系研究棟と巨大円弧の中央図書館、学生が集うドミトリー群。' },
  { id: 'kyudai_tsutaya', name: '九大伊都 蔦屋書店（いとLab+）', x: 920, z: 120, color: 0xff9800,
    text: '九大新町に誕生した知の拠点。木調ルーバーとカフェが広がる複合施設。' },
  { id: 'gakkentoshi_st', name: 'JR九大学研都市駅', x: 940, z: 220, color: 0x2196f3,
    text: '伊都キャンパスの玄関口駅。福岡市地下鉄直通列車が発着！' },
  // 実在ベース新設スポット（夜間開発3）
  { id: 'tsumandegoran', name: 'つまんでごらん（にぎやかな春・ケーキ工房）', x: -50, z: -840, color: 0xf59e0b,
    text: '志摩桜井の実在店。自然放し飼い卵直売店「にぎやかな春」と洋菓子「ケーキ工房」！' },
  { id: 'makinoudon', name: '牧のうどん 本店', x: -480, z: 220, color: 0xfacc15,
    text: '加布里が本拠地！福岡ソウルフードの釜揚げうどんと名物やかんスープ。' },
  { id: 'drivein_tori', name: 'ドライブイン鳥 糸島店', x: -440, z: 180, color: 0xea580c,
    text: '加布里の昭和44年創業の鳥料理専門店。やき鳥と鳥めしが大人気！' },
  { id: 'kafuri_port', name: '加布里漁港 カキ小屋（ひろちゃん・住吉丸）', x: -560, z: 80, color: 0x0284c7,
    text: '加布里湾に面したカキ小屋。天然特大ハマグリと炭火焼き牡蠣！' },
  { id: 'kiraranoyu', name: '二丈温泉 きららの湯', x: -640, z: 240, color: 0xdc2626,
    text: '二丈深江の天然ラドン温泉。露天風呂とサウナで癒やしの湯浴み。' },
  { id: 'fukufukunouta', name: '福ふくの里（直売所・菜の花畑）', x: -700, z: 260, color: 0x16a34a,
    text: '二丈福吉の産直市場。朝獲れの新鮮魚介と一面の黄色い菜の花畑！' },
  { id: 'london_bus', name: 'ロンドンバスカフェ (LONDON BUS CAFE)', x: -620, z: -1060, color: 0xb91c1c,
    text: '野北海岸沿いに停まる実物の真っ赤な2階建てロンドンバスとジェラート！' },
  { id: 'current_cafe', name: 'Bakery Restaurant CURRENT', x: -600, z: -1045, color: 0x38bdf8,
    text: '野北の高台に佇む南欧風ベーカリーレストラン。玄界灘の絶景テラス！' },
  { id: 'sunset_cafe', name: 'Beach Cafe SUNSET', x: 95, z: -1035, color: 0xf97316,
    text: '二見ヶ浦の海辺に1990年オープンの老舗カフェ。糸島サーフ文化の発祥地。' },
  { id: 'kishi_port', name: '岐志漁港 カキ小屋群', x: -780, z: -640, color: 0x38bdf8,
    text: '糸島最大の牡蠣の拠点！カラフルなカキ小屋がずらりと並ぶ冬の風物詩。' },
  { id: 'kozainomori', name: '前原宿 古材の森（旧西原邸）', x: 535, z: 345, color: 0x78350f,
    text: '唐津街道前原宿の豪商西原家町家（明治34年築）を活用した歴史カフェ。' },
  { id: 'kadoya', name: '前原駅前 角屋食堂', x: 520, z: 320, color: 0x1d4ed8,
    text: '大正十年創業、前原の昭和レトロな老舗大衆食堂。名物ポークチャップ！' },
];
export const KEYA_ROCK = { x: SPOTS[1].x - 32, z: SPOTS[1].z - 42 };
export const FUTAMI_ROCK = { x: SPOTS[0].x - 12, z: SPOTS[0].z - 48 };

// JR筑肥線（地下鉄空港線直通）および踏切
export const RAIL_Z = 230;
export const FUMIKIRI = {
  x: 620,
  z: RAIL_Z,
  w: 14,
  warningDist: 140, // 電車がこの距離以内のとき警報・遮断
};
export const RAIL_PTS = [
  [60, RAIL_Z],
  [240, RAIL_Z],
  [440, RAIL_Z],
  [620, RAIL_Z], // 踏切
  [740, RAIL_Z], // 前原駅北側
  [900, RAIL_Z],
  [1100, RAIL_Z],
];

// 町のグリッド
export const TOWN = { x0: 520, x1: 880, z0: 120, z1: 480, n: 4 };
const gx = [], gz = [];
for (let i = 0; i <= TOWN.n; i++) { gx.push(TOWN.x0 + i * 90); gz.push(TOWN.z0 + i * 90); }
export const TOWN_X = gx, TOWN_Z = gz;
export const inTown = (x, z, m = 0) => x > TOWN.x0 - m && x < TOWN.x1 + m && z > TOWN.z0 - m && z < TOWN.z1 + m;

// ==========================================
// 糸島4大グランプリコース定義（COURSES）
// 1. 糸島半島一周GP
// 2. 九大キャンパスGP
// 3. 可也山・雷山 山岳GP
// 4. 前原スプリント
// ==========================================

// コース全区間・全コース統一幅（ゲーム内スケールでカート幅約7.5台分 = 14m）
export const COURSE_WIDTH = 14;

// コース外減速比率（最高速度および加速度を通常の55%に制限）
export const OFFCOURSE_SPEED_RATIO = 0.55;

// コース生成ヘルパー関数
export function buildCourseData({ id, name, subtitle, laps, desc, controlPoints, width = COURSE_WIDTH, step = 12, cpCount = 32, itemZones = [] }) {
  const rawPts = catmull(controlPoints, step, true);
  const samples = [];
  let acc = 0;
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    const prev = rawPts[(i - 1 + rawPts.length) % rawPts.length];
    const next = rawPts[(i + 1) % rawPts.length];
    if (i) acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    let tx = next[0] - prev[0], tz = next[1] - prev[1];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len; tz /= len;
    const nx = -tz, nz = tx;
    const isHill = (id === 'kyudai' || id === 'mountain');
    const h = isHill ? (baseH(p[0], p[1]) + mount(p[0], p[1])) : baseH(p[0], p[1]);
    samples.push({
      x: p[0], z: p[1], h,
      tx, tz, nx, nz, w: width, s: acc,
    });
  }
  const length = samples[samples.length - 1].s +
    Math.hypot(samples[samples.length - 1].x - samples[0].x, samples[samples.length - 1].z - samples[0].z);

  const checkpoints = [];
  for (let i = 0; i < cpCount; i++) {
    const idx = Math.floor(i * samples.length / cpCount);
    const s = samples[idx];
    checkpoints.push({
      idx: i,
      x: s.x, z: s.z, h: s.h,
      tx: s.tx, tz: s.tz, nx: s.nx, nz: s.nz,
      w: s.w, s: s.s,
    });
  }

  const startGrid = {
    x: samples[0].x,
    z: samples[0].z,
    heading: Math.atan2(samples[0].tx, samples[0].tz),
  };

  const resolvedItemZones = itemZones.map(z => ({
    s: length * z.ratio,
    count: z.count || 3,
    label: z.label || ''
  }));

  return {
    id, name, subtitle, nameEn: subtitle, laps, desc,
    controlPoints, rawPts, samples, length, checkpoints, startGrid,
    itemZones: resolvedItemZones, width
  };
}

// 1. 糸島半島一周GP（王道コース）
export const CIRCUIT_CONTROL_POINTS = [
  [60, -1040],    // 0: スタートライン（二見ヶ浦・夫婦岩前ストレート、東向き）
  [220, -980],    // 1: 北東海岸・今津湾入口
  [380, -820],    // 2: 今津湾シーサイドロード（東海岸）
  [480, -620],    // 3: 東海岸南下（ショートカット分岐点！）
  [520, -360],    // 4: 今津湾から内陸平野への進入
  [460, -100],    // 5: 田園地帯ロングストレート
  [360, 160],     // 6: 田園パッチワークストレート
  [260, 440],     // 7: 伊都菜彩前ストレート（直売所前の賑わい）
  [420, 640],     // 8: 白糸の滝・山麓アプローチ
  [640, 760],     // 9: 雷山麓ワインディング
  [820, 720],     // 10: 白糸の滝前（山あいのアップダウン・マイナスイオン）
  [760, 520],     // 11: 前原市街地へのアプローチ
  [700, 320],     // 12: 筑前前原駅前大通り
  [620, 230],     // 13: JR筑肥線 踏切交差ポイント（遮断機・警報機！）
  [540, 320],     // 14: 前原中央商店街前ストレート
  [380, 340],     // 15: 市街地脱出・西への峠道
  [180, 350],     // 16: 内陸集落の峠越え
  [-80, 300],     // 17: 可也山山麓ワインディング
  [-320, 200],    // 18: 西海岸への下り坂
  [-560, 80],     // 19: 加布里湾岸アプローチ
  [-720, -100],   // 20: サンセットロード南端
  [-760, -340],   // 21: ヤシ並木ロングストレート
  [-750, -560],   // 22: サンセットカフェ・火山/檜山山麓
  [-820, -740],   // 23: またいちの塩 工房とったんアプローチ
  [-920, -880],   // 24: 芥屋の大門（キヤノオート）シーサイドヘアピン！
  [-840, -1020],  // 25: 芥屋〜野北立ち上がり
  [-620, -1070],  // 26: 野北海岸ストレート（玄界灘の青い海）
  [-360, -1060],  // 27: 桜井海岸ワインディング
  [-140, -1050],  // 28: 二見ヶ浦アプローチコーナー
];

// 2. 九大キャンパスGP（九大学研都市駅前→キャンパス内の坂道と校舎群を抜ける）
export const KYUDAI_CONTROL_POINTS = [
  [940, 205],   // 0: スタートライン（JR九大学研都市駅前広場、北向き）
  [928, 145],   // 1: 学研都市アクセス大通り
  [920, 110],   // 2: 九大伊都 蔦屋書店（いとLab+）前
  [895, 50],    // 3: 九大新町ゲート（キャンパス東エントランス）
  [870, -15],   // 4: イーストゾーン（中央図書館・ドミトリー前）
  [810, -30],   // 5: センターゾーン東・大学本部棟前
  [760, -30],   // 6: 椎木講堂前ロータリー
  [700, -25],   // 7: ウエストゾーン東（工学部・理学部アプローチ）
  [645, -35],   // 8: 伊都図書館前
  [635, -80],   // 9: 食堂Bigどら・総合研究実験棟前
  [670, -115],  // 10: ウエストゾーン北（水素エネルギー研究センター）
  [730, -145],  // 11: 元岡丘陵北側ワインディング
  [820, -125],  // 12: 元岡丘陵サミット（標高35mのパノラマ稜線）
  [890, -75],   // 13: イーストゾーン北・学生宿舎前ヘアピン
  [915, 10],    // 14: キャンパス東外周路
  [935, 110],   // 15: いとLab+南側連絡路
  [945, 170],   // 16: 九大学研都市駅北交差点（最終ストレート）
];

// 3. 可也山・雷山 山岳GP（つづら折りの山道コース）
export const MOUNTAIN_CONTROL_POINTS = [
  [820, 720],   // 0: スタートライン（白糸の滝前・マイナスイオンストレート）
  [880, 770],   // 1: 雷山登山道アプローチ
  [950, 830],   // 2: 第1つづら折り（急登坂）
  [1020, 880],  // 3: 雷山山腹ヘアピン（標高100m突破！）
  [1000, 960],  // 4: 高山林道ロングカーブ
  [920, 950],   // 5: 羽金山・雷山パノラマビュー（玄界灘遠望）
  [810, 910],   // 6: 尾根筋ワインディングロード
  [700, 850],   // 7: 森林ダウンヒル区間
  [580, 790],   // 8: 渓流沿い高速S字コーナー
  [460, 710],   // 9: 可也山麓連絡峠道
  [360, 600],   // 10: 山麓農道テクニカルクランク
  [410, 520],   // 11: 南部展望ヘアピン
  [520, 560],   // 12: 杉林ダウンヒル
  [640, 620],   // 13: 白糸アプローチロード（上り勾配）
  [740, 670],   // 14: 滝見橋ストレート（フィニッシュラインへ）
];

// 4. 前原スプリント（商店街と市街地を抜ける短距離コース）
export const MAEBARA_CONTROL_POINTS = [
  [700, 320],   // 0: スタートライン（筑前前原駅前大通り、北西向き）
  [670, 275],   // 1: 踏切アプローチストレート
  [620, 230],   // 2: JR筑肥線 踏切交差ポイント（遮断機・警報機！）
  [570, 230],   // 3: 線路沿い北側ストレート
  [540, 250],   // 4: 北西直角コーナー
  [540, 310],   // 5: 前原中央商店街前ストレート
  [540, 370],   // 6: 唐津街道歴史ゾーン
  [540, 430],   // 7: 南西商店街クランク
  [600, 440],   // 8: 南側バイパス通り
  [670, 440],   // 9: 南東交差点（90度左ターン）
  [730, 430],   // 10: 駅南アプローチ
  [750, 380],   // 11: 駅前広場ロータリー前コーナー
  [725, 335],   // 12: 筑前前原駅前フィニッシュストレート
];

// ショートカット（田んぼを突っ切るあぜ道・農道）
export const SHORTCUT_CONTROL_POINTS = [
  [480, -620],    // 分岐
  [400, -340],
  [330, -80],
  [280, 180],
  [260, 440],     // 伊都菜彩前へ合流！
];

// 4コースのデータ一括生成（全コースCOURSE_WIDTH=14mの統一幅）
export const COURSES = {
  peninsula: buildCourseData({
    id: 'peninsula',
    name: '糸島半島一周GP',
    subtitle: '全域 6.4km • 3周',
    laps: 3,
    desc: '二見ヶ浦から今津湾・前原・サンセットロードを巡る王道一周コース',
    controlPoints: CIRCUIT_CONTROL_POINTS,
    width: COURSE_WIDTH,
    step: 12,
    cpCount: 48,
    itemZones: [
      { ratio: 0.12, count: 3, label: '今津湾シーサイド' },
      { ratio: 0.38, count: 3, label: '伊都菜彩前' },
      { ratio: 0.58, count: 3, label: '前原商店街・踏切' },
      { ratio: 0.82, count: 3, label: 'サンセットロード' },
    ]
  }),
  kyudai: buildCourseData({
    id: 'kyudai',
    name: '九大キャンパスGP',
    subtitle: '学研都市〜元岡丘陵 2.5km • 3周',
    laps: 3,
    desc: '九大学研都市駅前から椎木講堂・研究棟群・元岡丘陵の坂道を疾走',
    controlPoints: KYUDAI_CONTROL_POINTS,
    width: COURSE_WIDTH,
    step: 10,
    cpCount: 32,
    itemZones: [
      { ratio: 0.10, count: 3, label: '蔦屋書店・いとLab+' },
      { ratio: 0.38, count: 3, label: '椎木講堂・Bigどら前' },
      { ratio: 0.65, count: 3, label: '元岡丘陵パノラマ稜線' },
      { ratio: 0.88, count: 3, label: '学研都市駅前ストレート' },
    ]
  }),
  mountain: buildCourseData({
    id: 'mountain',
    name: '可也山・雷山 山岳GP',
    subtitle: '急勾配つづら折り 3.0km • 3周',
    laps: 3,
    desc: '白糸の滝から雷山・可也山山麓のつづら折りと急勾配を攻めるテクニカル峠道',
    controlPoints: MOUNTAIN_CONTROL_POINTS,
    width: COURSE_WIDTH,
    step: 10,
    cpCount: 32,
    itemZones: [
      { ratio: 0.15, count: 3, label: '雷山ヘアピン入口' },
      { ratio: 0.42, count: 3, label: '羽金山・雷山パノラマ' },
      { ratio: 0.70, count: 3, label: '山麓農道クランク' },
      { ratio: 0.92, count: 3, label: '滝見橋ストレート' },
    ]
  }),
  maebara: buildCourseData({
    id: 'maebara',
    name: '前原スプリント',
    subtitle: '市街地＆踏切 1.2km • 4周',
    laps: 4,
    desc: '前原駅前・商店街・JR踏切を周回する超過激なハイスピード市街地レース',
    controlPoints: MAEBARA_CONTROL_POINTS,
    width: COURSE_WIDTH,
    step: 8,
    cpCount: 26,
    itemZones: [
      { ratio: 0.12, count: 3, label: '踏切手前アプローチ' },
      { ratio: 0.40, count: 3, label: '商店街中央' },
      { ratio: 0.70, count: 3, label: '南側バイパス通り' },
      { ratio: 0.90, count: 3, label: '駅前ロータリー入口' },
    ]
  })
};

// sprint (前原スプリント) エイリアス
COURSES.sprint = COURSES.maebara;

export const COURSE_LIST = [
  COURSES.peninsula,
  COURSES.kyudai,
  COURSES.mountain,
  COURSES.maebara,
];

export function getCourse(id) {
  if (id === 'sprint') return COURSES.maebara;
  return COURSES[id] || COURSES.peninsula;
}

// 走行中、カート位置から最寄りコースパスへの正確な射影（距離・進行度・接線ベクトル・法線ベクトル）を計算する純関数
// racerHeading が指定された場合、並走路やヘアピン折り返し区間で進行方向が一致する車線を優先判定
export function getCoursePathProjection(x, z, course = 'peninsula', racerHeading = null) {
  let c = course;
  if (typeof c === 'string') {
    c = getCourse(c);
  }
  if (!c) c = COURSES.peninsula;
  const samples = c.samples || (Array.isArray(c) ? c : COURSES.peninsula.samples);
  if (!samples || samples.length === 0) {
    return { dist: 9999, s: 0, tx: 0, tz: 1, nx: -1, nz: 0, projX: x, projZ: z, index: 0 };
  }

  const hasHeading = typeof racerHeading === 'number' && !isNaN(racerHeading);
  const hx = hasHeading ? Math.sin(racerHeading) : 0;
  const hz = hasHeading ? Math.cos(racerHeading) : 0;

  const count = samples.length;
  let bestScore = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < count; i++) {
    const s = samples[i];
    const dx = s.x - x, dz = s.z - z;
    const dSq = dx * dx + dz * dz;
    let score = dSq;
    if (hasHeading) {
      const align = s.tx * hx + s.tz * hz;
      if (align < -0.1) {
        score += 250.0 * (1.0 - align); // 逆向き並走車線より同方向車線を優先
      }
    }
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  let minSegmentDist = Infinity;
  let bestProjScore = Infinity;
  let bestProjX = samples[bestIdx].x;
  let bestProjZ = samples[bestIdx].z;
  let bestS = samples[bestIdx].s;
  let bestTx = samples[bestIdx].tx;
  let bestTz = samples[bestIdx].tz;
  let bestNx = samples[bestIdx].nx;
  let bestNz = samples[bestIdx].nz;
  let bestSegIdx = bestIdx;

  const window = 4;
  for (let k = -window; k <= window; k++) {
    const i0 = (bestIdx + k + count) % count;
    const i1 = (i0 + 1) % count;
    const p0 = samples[i0];
    const p1 = samples[i1];

    const segX = p1.x - p0.x;
    const segZ = p1.z - p0.z;
    const segLenSq = segX * segX + segZ * segZ;
    if (segLenSq > 1e-6) {
      const segLen = Math.sqrt(segLenSq);
      const t = Math.max(0, Math.min(1, ((x - p0.x) * segX + (z - p0.z) * segZ) / segLenSq));
      const projX = p0.x + t * segX;
      const projZ = p0.z + t * segZ;
      const d = Math.hypot(x - projX, z - projZ);
      const curTx = segX / segLen;
      const curTz = segZ / segLen;
      let score = d;
      if (hasHeading) {
        const align = curTx * hx + curTz * hz;
        if (align < -0.1) {
          score += 20.0 * (1.0 - align);
        }
      }
      if (score < bestProjScore) {
        bestProjScore = score;
        minSegmentDist = d;
        bestProjX = projX;
        bestProjZ = projZ;
        bestS = p0.s + t * segLen;
        bestTx = curTx;
        bestTz = curTz;
        bestNx = -bestTz;
        bestNz = bestTx;
        bestSegIdx = i0;
      }
    }
  }

  if (minSegmentDist === Infinity) {
    minSegmentDist = Math.hypot(samples[bestIdx].x - x, samples[bestIdx].z - z);
  }

  return {
    dist: minSegmentDist,
    s: bestS,
    tx: bestTx,
    tz: bestTz,
    nx: bestNx,
    nz: bestNz,
    projX: bestProjX,
    projZ: bestProjZ,
    index: bestSegIdx,
  };
}

// 走行中、カート位置から最寄り中心線への横距離を計算する純関数
export function courseDistance(x, z, course = 'peninsula') {
  return getCoursePathProjection(x, z, course).dist;
}

// コース外判定（横距離が COURSE_WIDTH/2 + 許容マージン より外側か）
// 描画されているコースリボン（帯道路）の上にいる間は確実にコース内（false）と判定
export function isOffCourse(x, z, course = 'peninsula', courseWidth = COURSE_WIDTH) {
  return courseDistance(x, z, course) > (courseWidth / 2 + 0.35);
}

// 既存コード・テストとの完全な互換性維持のためのエイリアス
export const CIRCUIT_SAMPLES = COURSES.peninsula.samples;
export const CIRCUIT_LENGTH = COURSES.peninsula.length;
export const CHECKPOINTS = COURSES.peninsula.checkpoints;
export const ITEM_BOX_ZONES = COURSES.peninsula.itemZones;
export const START_GRID = COURSES.peninsula.startGrid;
export const START = START_GRID;

// 既存道路＋レースコース＋ショートカット＋山岳コース
export const ROAD_DEFS = [
  // レースコース1：糸島半島一周GP本線
  { name: 'circuit', w: 14, pts: COURSES.peninsula.rawPts, loop: true },
  // レースコース2：九大キャンパスGP本線
  { name: 'course_kyudai', w: 12, pts: COURSES.kyudai.rawPts, loop: true },
  // レースコース3：可也山・雷山 山岳GP本線
  { name: 'course_mountain', w: 11, pts: COURSES.mountain.rawPts, loop: true },
  // レースコース4：前原スプリント本線
  { name: 'course_maebara', w: 12, pts: COURSES.maebara.rawPts, loop: true },
  // ショートカット農道
  { name: 'shortcut', w: 7, pts: catmull(SHORTCUT_CONTROL_POINTS, 14, false), isMud: true },
  // 白糸の滝奥・雷山への観光支線
  { name: 'falls_trail', w: 9, pts: [[820, 720], [880, 780], [940, 840], [1000, 920], [1040, 980]] },
  // 芥屋の大門岩場支線
  { name: 'keya_beach', w: 8, pts: [[-920, -880], [KEYA_ROCK.x + 30, KEYA_ROCK.z + 10]] },
  // 可也山（糸島富士）つづら折り山道コース
  { name: 'kayasan_pass', w: 8, pts: catmull([
    [-80, 300], [-160, 220], [-260, 120], [-340, 20], [-380, -120], [-340, -240], [-300, -310], [-330, -340]
  ], 12, false) },
  // 火山・檜山（ひやま）パノラマ山道コース
  { name: 'hiyama_trail', w: 8, pts: catmull([
    [-750, -560], [-700, -640], [-630, -680], [-590, -720], [-620, -750]
  ], 12, false) },
  // 九州大学・伊都キャンパス大通り（九大学研都市駅〜蔦屋書店〜イースト〜センター〜ウエスト〜周回サーキット接続）
  { name: 'kyudai_main', w: 12, pts: catmull([
    [940, 205],    // 九大学研都市駅前広場
    [930, 160],    // 学研都市アクセス大通り
    [920, 120],    // 九大伊都 蔦屋書店（いとLab+）前
    [895, 60],     // 九大新町ゲート（キャンパス東エントランス）
    [870, -15],    // イーストゾーン（中央図書館・ドミトリー前）
    [810, -30],    // センターゾーン東・本部棟前
    [760, -30],    // 椎木講堂前ロータリー
    [710, -25],    // ウエストゾーン東
    [650, -25],    // ウエストステーション前
    [580, -50],    // キャンパス西口ゲート・坂道下り
    [500, -85],    // 田園アプローチ
    [460, -100],   // レースサーキット合流（CP 5 付近）
  ], 12, false) },
  // ウエストゾーン周回・研究棟・Bigどらアクセス道路
  { name: 'kyudai_west_ring', w: 9, pts: catmull([
    [650, -25],    // ウエストステーション
    [640, -65],    // 伊都図書館・Bigどら前
    [675, -95],    // 総合研究実験棟前
    [715, -90],    // ウエスト5号館北
    [755, -60],    // センターゾーン北連絡路
    [760, -30],    // 椎木講堂前合流
  ], 12, false) },
  // 今津湾〜元岡・キャンパス北口連絡路
  { name: 'kyudai_north_link', w: 8, pts: catmull([
    [520, -360],   // 今津湾サーキット（CP 4）
    [620, -260],   // 元岡北口・丘陵アプローチ
    [700, -160],   // 元岡丘陵ワインディング
    [755, -60],    // センターゾーン北合流
  ], 12, false) },
  // 志摩桜井〜つまんでごらん連絡路（県道567号線）
  { name: 'sakurai_tsumande_link', w: 8, pts: catmull([
    [-140, -1050],  // 二見ヶ浦アプローチ（CP 28）
    [-100, -960],   // 桜井北
    [-50, -840],    // つまんでごらん（にぎやかな春・ケーキ工房）
    [10, -870],     // 桜井神社前
    [140, -800],    // 内陸田園接続
    [320, -680],    // 東海岸連絡
  ], 12, false) },
];
// 市街地グリッド
for (let i = 0; i <= TOWN.n; i++) {
  ROAD_DEFS.push({ name: 'tx' + i, w: 9, pts: [[gx[0], gz[i]], [gx[TOWN.n], gz[i]]], lin: true });
  ROAD_DEFS.push({ name: 'tz' + i, w: 9, pts: [[gx[i], gz[0]], [gx[i], gz[TOWN.n]]], lin: true });
}

export const ROADS = ROAD_DEFS.map(d => {
  let pts;
  if (d.pts) pts = d.pts;
  else pts = [];
  const samples = pts.map(p => {
    const isHillRoad = d.name.startsWith('kyudai') || d.name.includes('trail') || d.name.includes('pass') || d.name.includes('beach');
    const h = isHillRoad ? (baseH(p[0], p[1]) + mount(p[0], p[1])) : baseH(p[0], p[1]);
    return { x: p[0], z: p[1], w: d.w, h, isMud: !!d.isMud };
  });
  let acc = 0;
  samples.forEach((s, i) => { if (i) acc += Math.hypot(s.x - samples[i - 1].x, s.z - samples[i - 1].z); s.s = acc; });
  return { name: d.name, w: d.w, samples, isMud: !!d.isMud, loop: !!d.loop };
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

// 九大伊都キャンパスおよび学研都市エリア判定
export const inKyudai = (x, z, m = 0) => x > 580 - m && x < 980 + m && z > -150 - m && z < 240 + m;

// ---- 田んぼ・畑のパッチワーク ----
export function fieldAt(x, z) {
  const d = landD(x, z);
  if (d < 90 || inTown(x, z, 70) || inKyudai(x, z, 30)) return -1;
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

  // 地形グリッド生成後に、全コースのサンプル点・チェックポイントの高さを実地形高さに合わせて正確に同期
  if (typeof COURSE_LIST !== 'undefined' && Array.isArray(COURSE_LIST)) {
    for (const c of COURSE_LIST) {
      if (c.samples) {
        for (const s of c.samples) {
          s.h = groundH(s.x, s.z);
        }
      }
      if (c.checkpoints) {
        for (const cp of c.checkpoints) {
          cp.h = groundH(cp.x, cp.z);
        }
      }
    }
  }
}

// ====================================================================
// コースリボン（走行帯）と障害物・建物の幾何判定（侵入防止・重なり判定）
// ====================================================================

// 点 (px, pz) から線分 (ax, az)-(bx, bz) への最短距離
export function distPointToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const projX = ax + t * dx, projZ = az + t * dz;
  return Math.hypot(px - projX, pz - projZ);
}

// 点 (px, pz) からコースリボンまでの距離判定
export function pointRibbonDist(px, pz, course) {
  const samples = course.samples || (Array.isArray(course) ? course : COURSES.peninsula.samples);
  const count = samples.length;
  let minCenterlineDist = Infinity;
  let bestSeg = null;

  for (let i = 0; i < count; i++) {
    const nextIdx = (i + 1) % count;
    const p0 = samples[i];
    const p1 = samples[nextIdx];
    const d = distPointToSegment(px, pz, p0.x, p0.z, p1.x, p1.z);
    if (d < minCenterlineDist) {
      minCenterlineDist = d;
      bestSeg = { p0, p1, i };
    }
  }

  const hw = (course.width || COURSE_WIDTH) / 2; // 7.0m
  return {
    centerlineDist: minCenterlineDist,
    edgeDist: minCenterlineDist - hw, // negative = inside ribbon!
    bestSeg
  };
}

// 円障害物（x, z, r）とコースリボンの重なり判定
export function checkCircleOverlap(circle, course) {
  const { x, z, r } = circle;
  const cDist = pointRibbonDist(x, z, course);
  return {
    minEdgeDist: cDist.edgeDist - r,
    minCenterlineDist: cDist.centerlineDist - r
  };
}

// 回転直方体（x, z, hw, hd, rot）とコースリボンのフットプリント重なり判定
export function checkBoxOverlap(box, course) {
  const { x, z, hw, hd, rot = 0 } = box;
  const cos = Math.cos(rot), sin = Math.sin(rot);

  // 4 corners
  const localCorners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd]
  ];
  const corners = localCorners.map(([lx, lz]) => ({
    x: x + (lx * cos - lz * sin),
    z: z + (lx * sin + lz * cos)
  }));

  // Test points: center, corners, and along edges
  const testPoints = [{ x, z }];
  for (let i = 0; i < 4; i++) {
    const c1 = corners[i], c2 = corners[(i + 1) % 4];
    testPoints.push(c1);
    const edgeLen = Math.hypot(c2.x - c1.x, c2.z - c1.z);
    const steps = Math.ceil(edgeLen / 2.0);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      testPoints.push({
        x: c1.x + t * (c2.x - c1.x),
        z: c1.z + t * (c2.z - c1.z)
      });
    }
  }

  let minEdgeDist = Infinity;
  let minCenterlineDist = Infinity;

  for (const pt of testPoints) {
    const r = pointRibbonDist(pt.x, pt.z, course);
    if (r.edgeDist < minEdgeDist) {
      minEdgeDist = r.edgeDist;
      minCenterlineDist = r.centerlineDist;
    }
  }

  // Also check if course centerline passes through the box!
  const samples = course.samples || (Array.isArray(course) ? course : COURSES.peninsula.samples);
  const courseWidth = course.width || COURSE_WIDTH;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = s.x - x, dz = s.z - z;
    const lx = dx * cos + dz * sin;
    const lz = -dx * sin + dz * cos;
    if (Math.abs(lx) <= hw && Math.abs(lz) <= hd) {
      minEdgeDist = Math.min(minEdgeDist, -courseWidth / 2);
    }
  }

  return {
    minEdgeDist,
    minCenterlineDist
  };
}

// 全コースに対する包括的重なり判定（マージン指定可能、デフォルト1.0m）
export function checkAnyCourseOverlap(obj, margin = 1.0) {
  const courseList = COURSE_LIST || [COURSES.peninsula, COURSES.kyudai, COURSES.mountain, COURSES.maebara];
  let worstEdgeDist = Infinity;
  let worstCourse = null;

  for (const c of courseList) {
    const res = obj.t === 0 ? checkCircleOverlap(obj, c) : checkBoxOverlap(obj, c);
    if (res.minEdgeDist < worstEdgeDist) {
      worstEdgeDist = res.minEdgeDist;
      worstCourse = c;
    }
  }

  return {
    overlap: worstEdgeDist < margin,
    minEdgeDist: worstEdgeDist,
    course: worstCourse
  };
}

