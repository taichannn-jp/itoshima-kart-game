// 九州大学・伊都キャンパス 本格再現 検証テスト
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';
import { RaceManager } from '../public/js/race.js';

console.log('=== 九州大学・伊都キャンパス本格再現 検証開始 ===');

// Canvasモック
globalThis.document = {
  createElement: (tag) => ({
    width: 256, height: 256,
    getContext: () => ({
      fillRect: () => {}, clearRect: () => {}, strokeRect: () => {},
      beginPath: () => {}, closePath: () => {}, moveTo: () => {}, lineTo: () => {},
      bezierCurveTo: () => {}, quadraticCurveTo: () => {}, arc: () => {}, ellipse: () => {},
      stroke: () => {}, fill: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }),
      fillText: () => {}, save: () => {}, restore: () => {}, translate: () => {},
      rotate: () => {}, scale: () => {}, roundRect: () => {},
    }),
    toDataURL: () => 'data:image/png;base64,mock',
  })
};

// 1. スポット登録の検証
console.log('\n--- 1. 九大伊都キャンパス＆学研都市スポットの検証 ---');
const expectedSpotIds = ['kyudai_west', 'kyudai_center', 'kyudai_east', 'kyudai_tsutaya', 'gakkentoshi_st'];
for (const id of expectedSpotIds) {
  const sp = G.SPOTS.find(s => s.id === id);
  if (!sp) throw new Error(`Spot ${id} not found in SPOTS!`);
  console.log(`✔ スポット確認: [${sp.id}] ${sp.name} (x=${sp.x}, z=${sp.z})`);
}

// 2. 伊都キャンパス道路ネットワークの検証
console.log('\n--- 2. キャンパス道路ネットワークの検証 ---');
const expectedRoadNames = ['kyudai_main', 'kyudai_west_ring', 'kyudai_north_link'];
for (const name of expectedRoadNames) {
  const rd = G.ROADS.find(r => r.name === name);
  if (!rd) throw new Error(`Road ${name} not found in ROADS!`);
  if (!rd.samples || rd.samples.length < 5) throw new Error(`Road ${name} has insufficient samples!`);
  console.log(`✔ 道路確認: [${rd.name}] サンプル数=${rd.samples.length}, 幅=${rd.w}m`);
}

// 3. 元岡丘陵の標高・地形検証
console.log('\n--- 3. 元岡丘陵（伊都キャンパス）地形の検証 ---');
G.buildHeights();
const campusH = G.terrainH(770, -35); // センターゾーン高台
const seaLevelH = G.terrainH(400, -700); // 今津湾海面付近
console.log(`キャンパス中心（元岡丘陵）標高: ${campusH.toFixed(2)} m`);
console.log(`海岸部標高: ${seaLevelH.toFixed(2)} m`);
if (campusH < 15.0) throw new Error(`Campus terrain height too low: ${campusH}`);
console.log('✔ 元岡丘陵の起伏・坂道地形確認');

// 4. ワールド構築＆キャンパス建築群・衝突判定の検証
console.log('\n--- 4. キャンパス建築群・衝突判定の検証 ---');
const scene = new THREE.Scene();
const mockRenderer = {
  capabilities: { getMaxAnisotropy: () => 8 }
};
const world = W.buildWorld(scene, mockRenderer);

// 各主要建物の衝突ボックスが存在するかテスト（コース侵入解消後の新座標）
const targetLocations = [
  { name: '椎木講堂', x: 760, z: -72, r: 23 },
  { name: '大学本部棟', x: 810, z: -55, r: 10 },
  { name: 'ウエスト1号館', x: 680, z: 15, r: 12 },
  { name: 'ウエスト3号館', x: 690, z: -52, r: 12 },
  { name: '総合研究実験棟', x: 670, z: -70, r: 10 },
  { name: '伊都図書館', x: 615, z: -20, r: 10 },
  { name: '食堂Bigどら', x: 635, z: 20, r: 10 },
  { name: '九大伊都 蔦屋書店', x: 888, z: 120, r: 12 },
  { name: 'JR九大学研都市駅', x: 972, z: 210, r: 10 },
];

for (const loc of targetLocations) {
  const hits = W.collide(loc.x, loc.z, 2.0);
  if (hits.length === 0) {
    throw new Error(`Collision not registered for ${loc.name} at (${loc.x}, ${loc.z})!`);
  }
  console.log(`✔ 建築・衝突判定確認: [${loc.name}] (x=${loc.x}, z=${loc.z}) -> hits: ${hits.length}`);
}

// 5. トゥクトゥクによるキャンパス大通り走行シミュレーション
console.log('\n--- 5. キャンパス大通りトゥクトゥク走行シミュレーション ---');
const mainRoad = G.ROADS.find(r => r.name === 'kyudai_main');
let testX = mainRoad.samples[0].x, testZ = mainRoad.samples[0].z;
let traveledDist = 0;
for (let i = 1; i < mainRoad.samples.length; i++) {
  const target = mainRoad.samples[i];
  const dist = Math.hypot(target.x - testX, target.z - testZ);
  traveledDist += dist;
  testX = target.x;
  testZ = target.z;
  const h = G.groundH(testX, testZ);
  if (isNaN(h)) throw new Error(`Invalid ground height along kyudai_main at index ${i}`);
}
console.log(`✔ キャンパス大通り（九大学研都市駅〜蔦屋書店〜キャンパス〜サーキット接続）走行距離: ${traveledDist.toFixed(1)}m 完走可能確認`);

console.log('\n=============================================');
console.log('🎉 九州大学・伊都キャンパス本格再現 検証完全合格！');
console.log('=============================================');
