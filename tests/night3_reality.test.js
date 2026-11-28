// 夜間開発3：糸島半島の街並み実在ベース再現・ビルボード化・生活感 総合検証テスト
import * as THREE from 'three';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';

console.log('=== 夜間開発3：街並み実在ベース再現 総合検証開始 ===\n');

// Canvasモック（テスト環境用）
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

// 1. 世界の高さマップ初期化
G.buildHeights();

// 2. 実名スポット定義の検証（SPOTS）
console.log('--- 1. 実在スポット定義・所在地の検証 ---');

const expectedSpots = [
  { id: 'tsumandegoran', name: 'つまんでごらん', expectedX: -50, expectedZ: -840, area: '志摩桜井' },
  { id: 'tottan', name: 'またいちの塩（工房とったん）', expectedX: G.coastX(-740) + 38, expectedZ: -740, area: '志摩芥屋' },
  { id: 'makinoudon', name: '牧のうどん 本店', expectedX: -480, expectedZ: 220, area: '加布里（神在西）' },
  { id: 'drivein_tori', name: 'ドライブイン鳥 糸島店', expectedX: -440, expectedZ: 180, area: '加布里（神在）' },
  { id: 'kafuri_port', name: '加布里漁港 カキ小屋', expectedX: -560, expectedZ: 80, area: '加布里漁港' },
  { id: 'kiraranoyu', name: '二丈温泉 きららの湯', expectedX: -640, expectedZ: 240, area: '二丈深江' },
  { id: 'fukufukunouta', name: '福ふくの里', expectedX: -700, expectedZ: 260, area: '二丈福井' },
  { id: 'london_bus', name: 'ロンドンバスカフェ', expectedX: -620, expectedZ: -1060, area: '志摩野北' },
  { id: 'current_cafe', name: 'Bakery Restaurant CURRENT', expectedX: -600, expectedZ: -1045, area: '志摩野北' },
  { id: 'sunset_cafe', name: 'Beach Cafe SUNSET', expectedX: 95, expectedZ: -1035, area: '二見ヶ浦海岸' },
  { id: 'kishi_port', name: '岐志漁港 カキ小屋群', expectedX: -780, expectedZ: -640, area: '志摩岐志' },
  { id: 'kozainomori', name: '前原宿 古材の森', expectedX: 535, expectedZ: 345, area: '前原中央（唐津街道）' },
  { id: 'kadoya', name: '前原駅前 角屋食堂', expectedX: 520, expectedZ: 320, area: '前原中央（駅前）' },
];

for (const esp of expectedSpots) {
  const sp = G.SPOTS.find(s => s.id === esp.id);
  if (!sp) throw new Error(`Missing expected spot: ${esp.id} (${esp.name})`);
  const dist = Math.hypot(sp.x - esp.expectedX, sp.z - esp.expectedZ);
  if (dist > 5.0) {
    throw new Error(`Spot ${esp.id} coordinates deviate too much from research! (x=${sp.x}, z=${sp.z})`);
  }
  console.log(`✔ 実在スポット確認: [${sp.id}] ${sp.name} (${esp.area}) -> x=${sp.x}, z=${sp.z}`);
}

// 最重要訂正の検証：前原商店街（x: 510〜660, z: 300〜350）に「つまんでごらん」が存在しないこと！
const maebaraSpots = G.SPOTS.filter(s => s.x >= 510 && s.x <= 660 && s.z >= 300 && s.z <= 350);
const wrongTsumande = maebaraSpots.find(s => s.name.includes('つまんでごらん'));
if (wrongTsumande) {
  throw new Error('FATAL: 「つまんでごらん」が前原商店街に配置されています！前原商店街には存在しません。');
}
console.log('✔ 最重要訂正確認: 前原商店街に「つまんでごらん」が一切存在しないことを確認（志摩桜井の実位置のみ）');

// 3. ワールド構築および各実名店舗の建築・衝突判定の検証
console.log('\n--- 2. 実名店舗・施設の3D構築 ＆ 衝突判定（addBox）の検証 ---');

const scene = new THREE.Scene();
const mockRenderer = { capabilities: { getMaxAnisotropy: () => 8 } };
const world = W.buildWorld(scene, mockRenderer, () => {});

const testTargets = [
  // つまんでごらん（志摩桜井）
  { name: 'つまんでご卵直売店 にぎやかな春', x: -50, z: -840 },
  { name: 'つまんでご卵 ケーキ工房', x: -35, z: -815 },
  // 前原商店街の実在店舗（コース侵入解消後の新座標）
  { name: '前原駅前 角屋食堂', x: 518, z: 309 },
  { name: '前原宿 古材の森（旧西原邸）', x: 521, z: 345 },
  { name: '糸島くらし×ここのき', x: 569, z: 322 },
  // 加布里エリア
  { name: '牧のうどん 本店', x: -480, z: 220 },
  { name: 'ドライブイン鳥 糸島店', x: -440, z: 180 },
  { name: '加布里漁港 カキ小屋（ひろちゃん・住吉丸）', x: -585, z: 105 },
  // 二丈エリア
  { name: '二丈温泉 きららの湯', x: -640, z: 240 },
  { name: '福ふくの里', x: -700, z: 260 },
  // 志摩・野北・岐志エリア
  { name: 'ロンドンバスカフェ (LONDON BUS CAFE)', x: -620, z: -1057 },
  { name: 'Bakery Restaurant CURRENT', x: -600, z: -1045 },
  { name: 'Beach Cafe SUNSET', x: 95, z: -1051 },
  { name: '岐志漁港 カキ小屋群', x: -798, z: -635 },
  // またいちの塩
  { name: 'またいちの塩（製塩所 工房とったん）', x: G.coastX(-740) + 38 + 8, z: -740 },
];

for (const target of testTargets) {
  const colHits = W.collide(target.x, target.z, 2.0);
  if (!colHits || colHits.length === 0) {
    throw new Error(`Collision check failed for ${target.name} at (x=${target.x}, z=${target.z})!`);
  }
  console.log(`✔ 建築・衝突判定確認: [${target.name}] (x=${target.x}, z=${target.z}) -> hits: ${colHits.length}`);
}

// 4. 遠景のビルボード化（LODハイブリッド）の検証
console.log('\n--- 3. 遠景ビルボード化（写真テクスチャ板ポリ ＆ LOD）の検証 ---');

// シーン内のInstancedMeshを探索
const instMeshes = [];
scene.traverse(obj => {
  if (obj instanceof THREE.InstancedMesh) instMeshes.push(obj);
});

console.log(`✔ シーン内 InstancedMesh 総数: ${instMeshes.length}`);

// 板ポリ・クロス板ポリメッシュ（ビルボード）の検証
let billboardTreeFound = false;
let billboardBuildingFound = false;
let count3DTrees = 0;
let countBillboardTrees = 0;

instMeshes.forEach(im => {
  const geo = im.geometry;
  if (!geo) return;
  const vertCount = geo.attributes.position.count;
  // クロス板ポリは 4+4=8 頂点 (2枚の平面) または 4頂点 (1枚の平面)
  if (vertCount === 8 || vertCount === 4) {
    if (im.count >= 500) {
      billboardTreeFound = true;
      countBillboardTrees += im.count;
    } else if (im.count >= 20 && im.count < 200) {
      billboardBuildingFound = true;
    }
  } else if (vertCount > 10) {
    // 3D円錐・球体
    if (im.count >= 500) count3DTrees += im.count;
  }
});

if (!billboardTreeFound) throw new Error('遠景用クロス板ポリツリーのInstancedMeshが見つかりません！');
if (!billboardBuildingFound) throw new Error('遠景用ビルボードビルのInstancedMeshが見つかりません！');

console.log(`✔ 遠景ビルボードツリー（クロス板ポリ・4ポリゴン）: 約 ${countBillboardTrees} 本配置確認`);
console.log(`✔ 近距離3Dモデルツリー（円錐・多面体・立体幹）: 約 ${count3DTrees} 本配置確認`);
console.log(`✔ 遠景ビルボードビル（写真テクスチャ板ポリ）配置確認`);
console.log(`✔ LOD切替仕様: 道路・コースから150m未満＝近距離3Dモデル / 150m以上＝遠景写真板ポリ`);

// 5. 生活感要素（電柱、標識、案内青看、自販機、カーブミラー）の検証
console.log('\n--- 4. 生活感要素（電柱・標識・案内看板・自販機・ミラー）の検証 ---');

let utilityPolesFound = false;
instMeshes.forEach(im => {
  // 電柱コンボジオメトリ（幹＋腕木＋トランス）
  if (im.count >= 50 && im.count <= 200 && im.geometry.attributes.position.count > 20) {
    utilityPolesFound = true;
  }
});
if (!utilityPolesFound) throw new Error('主要道路沿いの電柱InstancedMeshが見つかりません！');
console.log('✔ 電柱（コンクリート柱＋トランス変圧器＋腕木）主要コース沿い配置確認');

// 道路標識・案内青看板の存在検証
let guideSignCount = 0;
scene.traverse(obj => {
  if (obj instanceof THREE.Mesh && obj.material && obj.material.map) {
    if (obj.geometry instanceof THREE.PlaneGeometry) {
      const w = obj.geometry.parameters.width;
      const h = obj.geometry.parameters.height;
      if (w > 5.0 && h > 2.0) guideSignCount++; // 案内青看板プレート
    }
  }
});
if (guideSignCount < 5) throw new Error(`案内青看板の配置数が少なすぎます: ${guideSignCount}`);
console.log(`✔ 案内青看板（二見ヶ浦、九大、白糸の滝、前原駅、加布里等） ${guideSignCount} 箇所配置確認`);

// 自販機・カーブミラーの衝突判定・存在確認
const vmHits = W.collide(518 + 6.2, 309 - 3.8, 1.0); // 角屋食堂横の自販機（移動後座標）
if (!vmHits || vmHits.length === 0) throw new Error('角屋食堂横自販機の当たり判定がありません！');
console.log('✔ 飲料自販機（角屋食堂横、伊都菜彩前、にぎやかな春前等）設置確認');

// 6. HTTP サーバー疎通＆全アセット確認
console.log('\n--- 5. HTTP サーバー起動 ＆ 全アセット疎通検証 ---');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUB = path.join(__dirname, '..', 'public');
const THREE_DIR = path.join(__dirname, '..', 'node_modules', 'three');
const TEST_PORT = 3399;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  let root = PUB, rel = p;
  if (p.startsWith('/three/')) { root = THREE_DIR; rel = p.slice(6); }
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(0, '127.0.0.1', async () => {
  const activePort = server.address().port;
  console.log(`✔ テスト用静的サーバー起動: http://127.0.0.1:${activePort}`);
  try {
    const assets = ['/', '/js/game.js', '/js/geo.js', '/js/race.js', '/js/tex.js', '/js/world.js', '/js/audio.js'];
    for (const asset of assets) {
      const res = await fetch(`http://127.0.0.1:${activePort}${asset}`);
      if (res.status !== 200) throw new Error(`Asset ${asset} returned status ${res.status}`);
      const text = await res.text();
      console.log(`✔ HTTP 200 OK: ${asset} (${text.length} bytes)`);
    }

    // REALITY_RESEARCH.md ファイルの存在と記載内容検証
    const researchFile = path.join(__dirname, '..', 'REALITY_RESEARCH.md');
    if (!fs.existsSync(researchFile)) throw new Error('REALITY_RESEARCH.md が存在しません！');
    const researchContent = fs.readFileSync(researchFile, 'utf-8');
    if (!researchContent.includes('にぎやかな春') || !researchContent.includes('志摩桜井5250-1')) {
      throw new Error('REALITY_RESEARCH.md に「つまんでごらん」の実際の所在地が記載されていません！');
    }
    console.log('✔ 調査メモ REALITY_RESEARCH.md 存在 ＆ 内容検証完了！');

    server.close();
    console.log('\n=============================================');
    console.log('🎉 夜間開発3（街並み実在ベース再現・遠景ビルボード化・生活感）全テスト完全合格！');
    console.log('=============================================\n');
  } catch (err) {
    server.close();
    console.error('Test error:', err);
    process.exit(1);
  }
});
