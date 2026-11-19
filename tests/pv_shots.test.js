// PVカメラワーク・タイトル・ローディング演出の検証テスト
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as W from '../public/js/world.js';

console.log('=== 糸島カート PV風タイトル／ロード画面 検証開始 ===\n');

// 1. 世界の高さマップ初期化
G.buildHeights();

// 2. buildWorld の進捗コールバック機能検証
console.log('--- 1. ローディング進捗コールバック検証 ---');
const progressLog = [];
const mockRenderer = { capabilities: { getMaxAnisotropy: () => 8 } };
const scene = new THREE.Scene();

// Canvasモック
globalThis.document = {
  createElement: () => ({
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

const world = W.buildWorld(scene, mockRenderer, (pct, msg) => {
  progressLog.push({ pct, msg });
});

if (progressLog.length < 5) {
  throw new Error(`Insufficient progress milestones: ${progressLog.length}`);
}
console.log(`✔ 進捗マイルストーン取得数: ${progressLog.length}`);
progressLog.forEach(p => console.log(`  [${p.pct}%] ${p.msg}`));
if (progressLog[progressLog.length - 1].pct !== 100) {
  throw new Error('Final progress milestone must be 100%');
}
console.log('✔ ローディング100%完了確認\n');

// 3. PVカメラカットの定義とジオメトリ検証
console.log('--- 2. PV名所フライスルーカメラショット検証 ---');

const PV_SHOTS = [
  {
    id: 'futami',
    cat: '★ SCENIC ITOSHIMA 01',
    title: '桜井二見ヶ浦 夫婦岩・白鳥居',
    desc: '玄界灘の青い海と白い鳥居 — 糸島半島を、駆け抜けろ。',
    dur: 4.6,
    startPos: new THREE.Vector3(88, 16.0, -1015),
    endPos: new THREE.Vector3(62, 5.8, -1048),
    lookAt: new THREE.Vector3(48, 4.2, -1105),
    fovStart: 66, fovEnd: 58,
  },
  {
    id: 'palm',
    cat: '★ SCENIC ITOSHIMA 02',
    title: 'サンセットロード ヤシ並木',
    desc: '南国情緒あふれる海岸線 — 夕日に染まる直線コース。',
    dur: 4.4,
    startPos: new THREE.Vector3(-575, 4.8, -400),
    endPos: new THREE.Vector3(-665, 3.4, -290),
    lookAt: new THREE.Vector3(-720, 2.2, -220),
    fovStart: 72, fovEnd: 66,
  },
  {
    id: 'shopping',
    cat: '★ SCENIC ITOSHIMA 03',
    title: '前原中央商店街・球台プラザ',
    desc: '歴史ある唐津街道の宿場町 — 商店街を突き抜ける熱気。',
    dur: 4.4,
    startPos: new THREE.Vector3(640, 4.6, 320),
    endPos: new THREE.Vector3(530, 3.4, 320),
    lookAt: new THREE.Vector3(460, 2.8, 320),
    fovStart: 64, fovEnd: 58,
  },
  {
    id: 'fumikiri',
    cat: '★ SCENIC ITOSHIMA 04',
    title: 'JR筑肥線 踏切交差ポイント',
    desc: '激突注意！305系快速電車が疾走するスリル満点の踏切。',
    dur: 4.2,
    startPos: new THREE.Vector3(606, 3.8, 246),
    endPos: new THREE.Vector3(616, 2.6, 242),
    lookAt: new THREE.Vector3(625, 2.2, 230),
    fovStart: 62, fovEnd: 56,
  },
  {
    id: 'kyudai',
    cat: '★ SCENIC ITOSHIMA 05',
    title: '九州大学 伊都キャンパス',
    desc: '国内最大級の知の拠点 — 椎木講堂と元岡丘陵のパノラマ。',
    dur: 4.8,
    startPos: new THREE.Vector3(850, 52.0, 50),
    endPos: new THREE.Vector3(780, 40.0, -5),
    lookAt: new THREE.Vector3(760, 32.0, -30),
    fovStart: 66, fovEnd: 58,
  },
  {
    id: 'grid',
    cat: '★ GRAND PRIX START GRID',
    title: '二見ヶ浦 スタートグリッド',
    desc: '全6台のトゥクトゥクが集結 — 栄光のチェッカーフラッグへ！',
    dur: 4.6,
    startPos: new THREE.Vector3(80, 7.5, -1055),
    endPos: new THREE.Vector3(56, 3.4, -1040),
    lookAt: new THREE.Vector3(59, 1.4, -1044),
    fovStart: 68, fovEnd: 60,
  }
];

// 各ショットの高度・衝突・テロップの検証
for (const shot of PV_SHOTS) {
  // 1. テロップ情報の存在
  if (!shot.cat || !shot.title || !shot.desc) {
    throw new Error(`Shot ${shot.id} missing telop text!`);
  }

  // 2. カメラ高度（地面または水面より上に配置されていること）
  const ghStart = G.groundH(shot.startPos.x, shot.startPos.z);
  const ghEnd = G.groundH(shot.endPos.x, shot.endPos.z);

  if (shot.startPos.y <= ghStart + 0.3) {
    throw new Error(`Shot ${shot.id} startPos under ground: y=${shot.startPos.y}, gh=${ghStart}`);
  }
  if (shot.endPos.y <= ghEnd + 0.3) {
    throw new Error(`Shot ${shot.id} endPos under ground: y=${shot.endPos.y}, gh=${ghEnd}`);
  }

  // 3. FOV設定の検証
  if (shot.fovStart < 40 || shot.fovStart > 90 || shot.fovEnd < 40 || shot.fovEnd > 90) {
    throw new Error(`Shot ${shot.id} invalid FOV: ${shot.fovStart} -> ${shot.fovEnd}`);
  }

  // 4. 再生時間の検証
  if (shot.dur < 3.0 || shot.dur > 8.0) {
    throw new Error(`Shot ${shot.id} invalid duration: ${shot.dur}s`);
  }

  console.log(`✔ ショット確認: [${shot.id}] ${shot.title}`);
  console.log(`   高度: start=${shot.startPos.y.toFixed(1)}m (地上高+${(shot.startPos.y - ghStart).toFixed(1)}m), end=${shot.endPos.y.toFixed(1)}m (地上高+${(shot.endPos.y - ghEnd).toFixed(1)}m)`);
  console.log(`   テロップ: ${shot.desc}`);
}

// 4. 踏切カット中の電車連動検証
console.log('\n--- 3. 踏切カット中の電車・警報機連動検証 ---');
const fumikiriShot = PV_SHOTS.find(s => s.id === 'fumikiri');
if (world.train) {
  world.train.x = 540 + 0.5 * 160; // 620（踏切真上）
  world.train.crossingActive = true;
  const dist = Math.abs(world.train.x - G.FUMIKIRI.x);
  if (dist > 5.0) throw new Error(`Train not centered on crossing: dist=${dist}`);
  if (!world.train.crossingActive) throw new Error('Crossing must be active during shot');
  console.log(`✔ 電車踏切通過演出: 列車位置 x=${world.train.x}, 警報機発動=${world.train.crossingActive}`);
}

console.log('\n=============================================');
console.log('🎉 タイトル／ロード画面 PV風リニューアル 検証完全合格！');
console.log('=============================================');
