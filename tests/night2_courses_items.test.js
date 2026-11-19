// 夜間開発2：全4コース（実在糸島地理）＆ 12種特産アイテム 総合自動テスト
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import { RaceManager } from '../public/js/race.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== 夜間開発2：コース4本 ＆ アイテム12種 総合自動テスト開始 ===\n');

// 1. DOM・Canvas・Audio モックのセットアップ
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

const mockAudio = {
  beep: () => {}, beepGo: () => {}, itemBox: () => {}, itemGet: () => {},
  throw: () => {}, cluck: () => {}, hit: () => {}, boost: () => {},
  star: () => {}, lap: () => {}, cheer: () => {},
  amaouSlip: () => {}, squidInk: () => {}, porkDash: () => {},
  charcoalSizzle: () => {}, rockThud: () => {}, vegeCrunch: () => {},
};

const scene = new THREE.Scene();

// =========================================================================
// テスト1: コース4種の設定・幾何構造・チェックポイント・道路定義の検証
// =========================================================================
console.log('--- 1. コース4種の設定・幾何構造検証 ---');
const expectedCourses = [
  { id: 'peninsula', name: '糸島半島一周GP', laps: 3, minLen: 6000, maxLen: 7000 },
  { id: 'kyudai', name: '九大キャンパスGP', laps: 3, minLen: 900, maxLen: 2000 },
  { id: 'mountain', name: '可也山・雷山 山岳GP', laps: 3, minLen: 1400, maxLen: 2500 },
  { id: 'maebara', name: '前原スプリント', laps: 4, minLen: 600, maxLen: 1200 },
];

for (const exp of expectedCourses) {
  const c = G.getCourse(exp.id);
  if (!c) throw new Error(`コース ${exp.id} が取得できません`);
  if (c.id !== exp.id) throw new Error(`コースID不一致: ${c.id} !== ${exp.id}`);
  if (c.laps !== exp.laps) throw new Error(`周回数不一致: ${c.laps} !== ${exp.laps}`);
  if (c.length < exp.minLen || c.length > exp.maxLen) {
    throw new Error(`コース全長が想定範囲外: ${c.length}m (期待: ${exp.minLen}~${exp.maxLen}m)`);
  }
  if (!c.samples || c.samples.length < 30) throw new Error(`サンプル点不足: ${c.samples?.length}`);
  if (!c.checkpoints || c.checkpoints.length < 10) throw new Error(`チェックポイント不足: ${c.checkpoints?.length}`);
  if (!c.itemZones || c.itemZones.length < 2) throw new Error(`アイテムゾーン不足: ${c.itemZones?.length}`);
  if (!c.startGrid || c.startGrid.length < 6) throw new Error(`スタートグリッド数不足: ${c.startGrid?.length}`);

  // サンプルの幾何整合性チェック（tangent, normalの正規化）
  const s0 = c.samples[0];
  const tLen = Math.hypot(s0.tx, s0.tz);
  const nLen = Math.hypot(s0.nx, s0.nz);
  if (Math.abs(tLen - 1) > 0.05 || Math.abs(nLen - 1) > 0.05) {
    throw new Error(`サンプルベクトルの正規化エラー: tLen=${tLen}, nLen=${nLen}`);
  }

  console.log(`✔ コース確認: [${c.id}] ${c.name} (${c.nameEn}) - 全長 ${(c.length / 1000).toFixed(2)}km × ${c.laps}周 (CP数: ${c.checkpoints.length}, アイテムゾーン: ${c.itemZones.length}箇所)`);
}

// 道路定義（ROAD_DEFS）に4コース分の路面が定義されているか検証
const expectedRoads = ['circuit', 'course_kyudai', 'course_mountain', 'course_maebara'];
for (const rid of expectedRoads) {
  const rd = G.ROAD_DEFS.find(r => r.name === rid);
  if (!rd) throw new Error(`道路定義に ${rid} が存在しません`);
  console.log(`✔ 3Dアスファルト道路定義確認: [${rid}] 幅=${rd.w}m`);
}

// =========================================================================
// テスト2: 12種全特産アイテムのルーレット排出 ＆ 効果動作検証
// =========================================================================
console.log('\n--- 2. 12種全特産アイテムのルーレット排出＆効果動作検証 ---');

const ALL_12_ITEMS = [
  'egg', 'oyster', 'salt', 'bream', 'milk', 'yamakasa',
  'amaou', 'squid', 'pork', 'charcoal', 'meoto', 'vege'
];

const race = new RaceManager(scene, mockAudio, 'peninsula');
race.state = 'RACING';

// 2-1. ルーレット排出検証（各順位1〜6位で全12種が出現しうること）
const rolledItems = new Set();
for (let rank = 1; rank <= 6; rank++) {
  race.player.rank = rank;
  for (let trial = 0; trial < 150; trial++) {
    race.player.itemRolling = false;
    race.player.item = null;
    race.startItemRoulette(race.player);
    // ルーレットを即完了状態まで進める
    race.updateItemsAndProjectiles(2.5);
    if (race.player.item) rolledItems.add(race.player.item);
  }
}

for (const item of ALL_12_ITEMS) {
  if (!rolledItems.has(item)) throw new Error(`アイテム ${item} がルーレットから排出されませんでした`);
}
console.log(`✔ 全12種アイテムの排出確認: [${Array.from(rolledItems).join(', ')}]`);

// 2-2. 🍓 糸島あまおう（苺スリップ罠）
race.player.item = 'amaou';
race.player.itemRolling = false;
race.useItem(race.player, false);
const amaouTrap = race.activeTraps.find(t => t.type === 'amaou_trap');
if (!amaouTrap) throw new Error('amaou_trap が生成されませんでした');
console.log(`✔ 糸島あまおう設置確認: life=${amaouTrap.life}s`);

// ライバルAIがあまおうを踏む -> スピン発生＆速度激減（0.2倍）
const aiRival1 = race.racers[1];
aiRival1.x = amaouTrap.x; aiRival1.z = amaouTrap.z; aiRival1.speed = 25.0;
race.updateItemsAndProjectiles(0.05);
if (aiRival1.spinTimer <= 0 || aiRival1.speed > 6.0) {
  throw new Error(`あまおうトラップ接触時のスピン判定失敗: spinTimer=${aiRival1.spinTimer}, speed=${aiRival1.speed}`);
}
console.log(`✔ 糸島あまおう接触テスト: ライバルがスピン（${aiRival1.spinTimer.toFixed(1)}s）し減速 (${aiRival1.speed.toFixed(1)}m/s)！`);

// 2-3. 🦑 玄界灘のイカ（イカ墨視界妨害）
aiRival1.spinTimer = 0;
// AIがイカを使用 -> 前方を走るプレイヤー画面の playerInkTimer が 5.0s にセット
race.player.totalProgress = 100;
aiRival1.totalProgress = 50;
race.playerInkTimer = 0;
aiRival1.item = 'squid';
aiRival1.itemRolling = false;
race.useItem(aiRival1, false);
if (race.playerInkTimer <= 0) throw new Error('AIイカ使用時に playerInkTimer が設定されませんでした');
console.log(`✔ 玄界灘のイカ（AI使用）: プレイヤー画面へのイカ墨タイマー設定確認 (${race.playerInkTimer.toFixed(1)}s)`);

// プレイヤーがイカを使用 -> 全AIの aiSquidBlindTimer が 5.0s にセット
race.racers.forEach(r => { if (r.isAI) r.aiSquidBlindTimer = 0; });
race.player.item = 'squid';
race.player.itemRolling = false;
race.useItem(race.player, false);
const allAIsBlinded = race.racers.filter(r => r.isAI).every(r => r.aiSquidBlindTimer > 4.0);
if (!allAIsBlinded) throw new Error('プレイヤーイカ使用時に全AIが視界不良になっていません');
console.log(`✔ 玄界灘のイカ（プレイヤー使用）: 全AIの視界妨害タイマー設定確認`);

// 2-4. 🐷 糸島豚（突進タックル）
race.player.item = 'pork';
race.player.itemRolling = false;
race.player.speed = 10.0;
race.useItem(race.player, false);
if (race.player.porkTimer <= 0 || race.player.boostTimer <= 0) {
  throw new Error(`糸島豚の突進発動失敗: porkTimer=${race.player.porkTimer}, boostTimer=${race.player.boostTimer}`);
}
console.log(`✔ 糸島豚ダッシュ発動確認: porkTimer=${race.player.porkTimer.toFixed(1)}s, boostTimer=${race.player.boostTimer.toFixed(1)}s`);

// 突進中にライバルと接触 -> ライバルを弾き飛ばしてスピン
aiRival1.x = race.player.x + 1.0; aiRival1.z = race.player.z + 1.0;
aiRival1.spinTimer = 0;
race.resolveRacerCollision(race.player, aiRival1);
if (aiRival1.spinTimer <= 0) throw new Error('糸島豚突進のライバル弾き飛ばし判定失敗');
console.log(`✔ 糸島豚タックル衝突確認: ライバルを激しく跳ね飛ばしスピン（${aiRival1.spinTimer.toFixed(1)}s）`);
race.player.porkTimer = 0;

// 2-5. 🔥 牡蠣小屋の炭火（火の粉減速エリア）
race.player.item = 'charcoal';
race.player.itemRolling = false;
race.useItem(race.player, false);
const charcoalTrap = race.activeTraps.find(t => t.type === 'charcoal_zone');
if (!charcoalTrap) throw new Error('charcoal_zone が生成されませんでした');
console.log(`✔ 牡蠣小屋の炭火設置確認: 半径=${charcoalTrap.radius}m, 継続=${charcoalTrap.life}s`);

// ライバルが火の粉エリアを通過 -> charcoalSlowTimer が 3.0s 付与され、最高速度が 13.5m/s に制限される
aiRival1.x = charcoalTrap.x; aiRival1.z = charcoalTrap.z;
aiRival1.charcoalSlowTimer = 0;
aiRival1.spinTimer = 0;
race.updateItemsAndProjectiles(0.05);
if (aiRival1.charcoalSlowTimer <= 0) throw new Error('炭火エリア通過時の減速タイマー付与失敗');

aiRival1.inputThr = true;
aiRival1.inputBrk = false;
aiRival1.inputStr = 0;
aiRival1.vx = Math.sin(aiRival1.h) * 12.0;
aiRival1.vz = Math.cos(aiRival1.h) * 12.0;
// updateRacerPhysics を実行して速度制限がかかることを確認
race.updateRacerPhysics(aiRival1, 0.05);
if (aiRival1.speed > 14.5 || isNaN(aiRival1.speed)) throw new Error(`炭火減速制限が効いていません: speed=${aiRival1.speed}`);
console.log(`✔ 牡蠣小屋の炭火減速確認: 速度制限発動 (${aiRival1.speed.toFixed(1)}m/s <= 13.5m/s)`);

// 2-6. 🪨 夫婦岩（ミニ障害物ブロック壁）
race.player.item = 'meoto';
race.player.itemRolling = false;
race.useItem(race.player, false);
const meotoTrap = race.activeTraps.find(t => t.type === 'meoto_rock');
if (!meotoTrap) throw new Error('meoto_rock が生成されませんでした');
console.log(`✔ 夫婦岩ブロック設置確認: 半径=${meotoTrap.radius}m`);

// 通常マシンが激突 -> 完全停止（speed=0）
aiRival1.x = meotoTrap.x; aiRival1.z = meotoTrap.z; aiRival1.speed = 22.0;
aiRival1.giantTimer = 0; aiRival1.yamakasaTimer = 0;
race.updateItemsAndProjectiles(0.05);
if (aiRival1.speed !== 0) throw new Error(`夫婦岩激突時の完全停止判定失敗: speed=${aiRival1.speed}`);
console.log(`✔ 夫婦岩ブロック衝突確認: 一般マシンが壁に激突し完全停止！`);

// 巨大化マシン（牛乳使用）が激突 -> 夫婦岩を粉砕！
const aiRival2 = race.racers[2];
aiRival2.giantTimer = 5.0;
aiRival2.x = meotoTrap.x; aiRival2.z = meotoTrap.z; aiRival2.speed = 25.0;
race.updateItemsAndProjectiles(0.05);
if (meotoTrap.life !== 0) throw new Error('巨大化マシンによる夫婦岩粉砕判定失敗');
console.log(`✔ 夫婦岩ブロック粉砕確認: 巨大化マシンが岩を粉砕！`);

// 2-7. 🥬 伊都菜彩 野菜（状態異常全回復 ＆ ミニブースト）
race.player.spinTimer = 1.5;
race.player.squashTimer = 2.0;
race.player.charcoalSlowTimer = 3.0;
race.player.speed = 0;
race.player.item = 'vege';
race.player.itemRolling = false;
race.useItem(race.player, false);

if (race.player.spinTimer !== 0 || race.player.squashTimer !== 0 || race.player.charcoalSlowTimer !== 0) {
  throw new Error('伊都菜彩野菜による状態異常回復失敗');
}
if (race.player.boostTimer <= 0 || race.player.speed < 20.0) {
  throw new Error('伊都菜彩野菜によるミニブースト発動失敗');
}
console.log(`✔ 伊都菜彩 野菜使用確認: スピン・ペチャンコ・炭火熱を即座全回復 ＆ ミニ加速 (${race.player.speed.toFixed(1)}m/s)！`);

// =========================================================================
// テスト3: 実在4コース 全走完走シミュレーション検証
// =========================================================================
console.log('\n--- 3. 実在4コース 全走完走シミュレーション検証 ---');

const courseSimList = ['peninsula', 'kyudai', 'mountain', 'maebara'];

for (const cid of courseSimList) {
  const cData = G.getCourse(cid);
  race.loadCourse(cid, null);

  if (race.totalLaps !== cData.laps) throw new Error(`周回数ロード不一致: ${race.totalLaps} !== ${cData.laps}`);
  if (race.circuitSamples !== cData.samples) throw new Error(`サンプルロード不一致`);

  // カウントダウン完了
  race.update(4.0, { KeyW: true }, {});
  if (race.state !== 'RACING') throw new Error(`レース開始失敗: state=${race.state}`);

  const dt = 0.05;
  const cps = cData.checkpoints;
  const targetLaps = cData.laps;
  const totalSteps = cps.length * targetLaps + 1;

  for (let step = 0; step < totalSteps; step++) {
    const cpIdx = step % cps.length;
    const cp = cps[cpIdx];

    // プレイヤー進行
    race.player.x = cp.x;
    race.player.z = cp.z;
    race.player.h = Math.atan2(cp.tx, cp.tz);
    race.player.speed = 30.0;

    // AI進行
    race.racers.forEach((r, idx) => {
      if (r.isAI) {
        const aiStep = Math.max(0, step - (idx + 1) * 2);
        const aiCp = cps[aiStep % cps.length];
        r.x = aiCp.x; r.z = aiCp.z;
        r.h = Math.atan2(aiCp.tx, aiCp.tz);
        r.speed = 27.0;
      }
    });

    race.update(dt, { KeyW: true }, {});
  }

  if (race.state !== 'FINISHED') throw new Error(`コース ${cid} 完走失敗: state=${race.state}`);
  if (race.player.lap !== targetLaps) throw new Error(`コース ${cid} ラップ数不一致: ${race.player.lap} !== ${targetLaps}`);
  if (!race.player.finished) throw new Error(`コース ${cid} ゴールフラグ未設定`);

  console.log(`✔ [${cid}] ${cData.name} (${(cData.length / 1000).toFixed(1)}km × ${targetLaps}周): 完走成功！ タイム=${race.player.finishTime.toFixed(1)}s, 順位=${race.player.rank}位`);
}

// =========================================================================
// テスト4: HTTP サーバー起動 ＆ 全アセット・UI要素疎通検証
// =========================================================================
console.log('\n--- 4. HTTP サーバー起動 ＆ 全アセット・UI疎通検証 ---');

const TEST_PORT = 3388;
const PUB = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    });
    res.end(data);
  });
});

await new Promise((resolve) => server.listen(TEST_PORT, resolve));
console.log(`✔ テスト用静的サーバー起動: http://127.0.0.1:${TEST_PORT}`);

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${TEST_PORT}${urlPath}`, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
    }).on('error', reject);
  });
}

// 4-1. 各アセットの HTTP 200 検証
const testPaths = [
  '/',
  '/js/game.js',
  '/js/geo.js',
  '/js/race.js',
  '/js/tex.js',
  '/js/world.js',
  '/js/audio.js',
];

for (const p of testPaths) {
  const res = await httpGet(p);
  if (res.statusCode !== 200) throw new Error(`HTTPステータス異常: ${p} -> ${res.statusCode}`);
  console.log(`✔ HTTP 200 OK: ${p} (${res.body.length} bytes)`);
}

// 4-2. HTML内のコースセレクター、イカ墨オーバーレイ、全12アイテムガイドの存在検証
const indexRes = await httpGet('/');
const html = indexRes.body;

const expectedHtmlStrings = [
  'data-course="peninsula"',
  'data-course="kyudai"',
  'data-course="mountain"',
  'data-course="maebara"',
  'id="course-summary"',
  'id="ink-overlay"',
  'id="cur-lap"',
  'id="total-laps"',
  '糸島あまおう',
  '玄界灘のイカ',
  '糸島豚',
  '牡蠣小屋の炭火',
  '夫婦岩',
  '伊都菜彩 野菜',
];

for (const str of expectedHtmlStrings) {
  if (!html.includes(str)) throw new Error(`HTMLに必要な要素が含まれていません: "${str}"`);
}
console.log(`✔ index.html 必須UI要素（コース4種選択・イカ墨SVG・全12種アイテム解説）確認完了！`);

server.close();
console.log('✔ テスト用サーバー正常終了');

console.log('\n=============================================');
console.log('🎉 夜間開発2（4コース＋12種アイテム）全テスト完全合格！');
console.log('=============================================');
