import * as G from '../public/js/geo.js';
import { evalOverlap, findShift } from './calc_shifts.js';

G.buildHeights();

const targets = [
  // 九大キャンパス
  { name: '九大学研都市駅', t: 1, x: 940, z: 210, hw: 18, hd: 7, rot: 0 },
  { name: '九大学研都市駅ホーム', t: 1, x: 940, z: 226, hw: 35, hd: 2.8, rot: 0 },
  { name: '九大伊都 蔦屋書店', t: 1, x: 920, z: 120, hw: 19, hd: 12, rot: 0 },
  { name: '九大中央図書館', t: 0, x: 865, z: -45, r: 20 },
  { name: 'イースト1・2号館', t: 1, x: 880, z: 15, hw: 24, hd: 9, rot: 0 },
  { name: 'ドミトリー1 (dz=-65)', t: 1, x: 925, z: -65, hw: 13, hd: 6.5, rot: 0 },
  { name: 'ドミトリー2 (dz=-35)', t: 1, x: 925, z: -35, hw: 13, hd: 6.5, rot: 0 },
  { name: 'ドミトリー3 (dz=-5)', t: 1, x: 925, z: -5, hw: 13, hd: 6.5, rot: 0 },
  { name: '椎木講堂', t: 0, x: 760, z: -30, r: 23.5 },
  { name: '大学本部棟', t: 1, x: 810, z: -30, hw: 19, hd: 9, rot: 0 },
  { name: 'センター1・2号館', t: 1, x: 770, z: 20, hw: 22, hd: 8, rot: 0 },
  { name: 'ビッグさんど', t: 1, x: 730, z: 20, hw: 13, hd: 8, rot: 0 },
  { name: 'ウエスト1号館', t: 1, x: 680, z: 15, hw: 26, hd: 10, rot: 0 },
  { name: 'ウエスト3・4号館', t: 1, x: 690, z: -40, hw: 24, hd: 10, rot: 0 },
  { name: 'ウエスト5号館', t: 1, x: 710, z: -85, hw: 21, hd: 9, rot: 0 },
  { name: '総合研究実験棟', t: 1, x: 645, z: -90, hw: 18, hd: 11, rot: 0 },
  { name: '伊都図書館', t: 1, x: 645, z: -35, hw: 16, hd: 11, rot: 0 },
  { name: 'Bigどら', t: 1, x: 635, z: 20, hw: 16, hd: 9, rot: 0 },
  { name: 'ウエストステーション', t: 1, x: 610, z: -15, hw: 18, hd: 2.8, rot: 0 },

  // 前原商店街
  { name: '角屋食堂', t: 1, x: 520, z: 320, hw: 7, hd: 5, rot: 0 },
  { name: '角屋自販機', t: 1, x: 526.2, z: 316.2, hw: 0.8, hd: 0.7, rot: 0 },
  { name: '古材の森', t: 1, x: 535, z: 345, hw: 8, hd: 5.5, rot: 0 },
  { name: '糸島くらし×ここのき', t: 1, x: 555, z: 305, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (535, 302)', t: 1, x: 535, z: 302, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (575, 302)', t: 1, x: 575, z: 302, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (610, 302)', t: 1, x: 610, z: 302, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (635, 302)', t: 1, x: 635, z: 302, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (660, 302)', t: 1, x: 660, z: 302, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (575, 340)', t: 1, x: 575, z: 340, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (610, 340)', t: 1, x: 610, z: 340, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (635, 340)', t: 1, x: 635, z: 340, hw: 7, hd: 5, rot: 0 },
  { name: '一般商店 (660, 340)', t: 1, x: 660, z: 340, hw: 7, hd: 5, rot: 0 },

  // 実在店舗・スポット・海沿い
  { name: '浜の食堂', t: 1, x: -739.6, z: -200, hw: 6, hd: 3.5, rot: Math.PI / 2 },
  { name: '白糸の滝の崖', t: 1, x: 840, z: 770, hw: 23, hd: 7, rot: 0 },
  { name: '伊都菜彩', t: 1, x: 260, z: 468, hw: 23, hd: 7, rot: 0 },
  { name: '加布里カキ小屋1 (kz=71)', t: 1, x: -560, z: 71, hw: 10, hd: 5, rot: 0 },
  { name: '加布里カキ小屋2 (kz=89)', t: 1, x: -560, z: 89, hw: 10, hd: 5, rot: 0 },
  { name: '加布里カキ小屋全体', t: 1, x: -560, z: 80, hw: 11, hd: 14, rot: 0 },
  { name: 'ロンドンバスカフェ', t: 1, x: -620, z: -1060, hw: 4.6, hd: 2.8, rot: 0.2 },
  { name: 'Beach Cafe SUNSET', t: 1, x: 95, z: -1035, hw: 7, hd: 5, rot: 0 },
  { name: '岐志漁港カキ小屋', t: 1, x: -780, z: -640, hw: 12, hd: 6, rot: 0 },
  { name: '牧のうどん 本店', t: 1, x: -480, z: 220, hw: 14, hd: 8, rot: 0 },
  { name: 'ドライブイン鳥 糸島店', t: 1, x: -440, z: 180, hw: 11, hd: 6.5, rot: 0 },
  { name: '二丈温泉 きららの湯', t: 1, x: -640, z: 240, hw: 12, hd: 7.5, rot: 0 },
  { name: '福ふくの里', t: 1, x: -700, z: 260, hw: 11, hd: 6, rot: 0 },
  { name: 'またいちの塩 櫓', t: 1, x: -840 - 12, z: -740, hw: 4, hd: 4, rot: 0 },
  { name: 'またいちの塩 小屋', t: 1, x: -840 + 8, z: -740, hw: 5.5, hd: 4, rot: 0 },
  { name: 'つまんでごらん 春', t: 1, x: -50, z: -840, hw: 11, hd: 7, rot: 0 },
  { name: 'つまんでごらん ケーキ', t: 1, x: -35, z: -815, hw: 9, hd: 6, rot: 0 },

  // 小物・固定障害物
  { name: '踏切警報柱L', t: 0, x: 610.5, z: 222.5, r: 0.6 },
  { name: '踏切警報柱R', t: 0, x: 629.5, z: 237.5, r: 0.6 },
  { name: '案内青看板 (前原駅)', t: 1, x: 740, z: 400, hw: 2.8, hd: 0.5, rot: 0 },
  { name: 'カーブミラー (前原)', t: 0, x: 535, z: 325, r: 0.4 },
  { name: '誘導看板 (idx 5)', t: 0, x: 365.9, z: 606.8, r: 0.6 },
  { name: 'ヤシ並木 (idx 895)', t: 0, x: -737.4, z: -180, r: 0.6 },
  { name: 'スタートゲート柱L', t: 0, x: 58.5, z: -1031.9, r: 1.2 },
  { name: 'スタートゲート柱R', t: 0, x: 61.5, z: -1048.1, r: 1.2 },
];

for (const tgt of targets) {
  const cur = evalOverlap(tgt);
  if (cur.minEdgeDist < 1.0) {
    const shift = findShift(tgt);
    console.log(`[OVERLAP] ${tgt.name.padEnd(24)}: edgeDist=${cur.minEdgeDist.toFixed(2)}m (${cur.worstCourse.id}) -> Shift: dx=${shift.dx.toFixed(1)}, dz=${shift.dz.toFixed(1)} (dist=${shift.dist.toFixed(1)}m) => newPos=(${shift.newObj.x.toFixed(1)}, ${shift.newObj.z.toFixed(1)})`);
  } else {
    console.log(`[OK]      ${tgt.name.padEnd(24)}: edgeDist=${cur.minEdgeDist.toFixed(2)}m (clear)`);
  }
}
