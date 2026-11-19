// コース帯（道路リボン）表示 ＆ コース内外速度差（マリカ式減速） 新規テスト
import http from 'http';
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';
import { RaceManager } from '../public/js/race.js';

console.log('=== 糸島カート：コース帯（道路リボン）表示 ＆ コース外減速 総合検証開始 ===\n');

// 1. DOM・Canvas・Audio モック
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
  crossingChime: () => {}, trainHorn: () => {},
};

// =========================================================================
// テスト1: 定数 COURSE_WIDTH および OFFCOURSE_SPEED_RATIO の定義検証
// =========================================================================
console.log('--- 1. コース定数（COURSE_WIDTH / OFFCOURSE_SPEED_RATIO）の検証 ---');

if (typeof G.COURSE_WIDTH !== 'number' || G.COURSE_WIDTH <= 0) {
  throw new Error(`COURSE_WIDTH が正しく定義されていません: ${G.COURSE_WIDTH}`);
}
console.log(`✔ COURSE_WIDTH 定数確認: ${G.COURSE_WIDTH}m (カート幅の約7.5台分、全コース統一幅)`);

if (typeof G.OFFCOURSE_SPEED_RATIO !== 'number' || G.OFFCOURSE_SPEED_RATIO <= 0 || G.OFFCOURSE_SPEED_RATIO >= 1) {
  throw new Error(`OFFCOURSE_SPEED_RATIO が不正です: ${G.OFFCOURSE_SPEED_RATIO}`);
}
console.log(`✔ OFFCOURSE_SPEED_RATIO 定数確認: ${G.OFFCOURSE_SPEED_RATIO} (コース外時は通常の55%に速度・加速を制限)`);

// =========================================================================
// テスト2: 4コース全て（peninsula / kyudai / mountain / sprint）で帯メッシュ生成
// =========================================================================
console.log('\n--- 2. コース帯（リボン道路）3Dメッシュ生成検証 ---');

const testCourseIds = ['peninsula', 'kyudai', 'mountain', 'maebara', 'sprint'];

for (const cid of testCourseIds) {
  const cData = G.getCourse(cid);
  if (!cData) throw new Error(`コース ${cid} の取得に失敗しました`);

  const mesh = W.createCourseRibbonMesh(cid);
  if (!(mesh instanceof THREE.Mesh)) {
    throw new Error(`コース ${cid}: createCourseRibbonMesh が THREE.Mesh を返していません`);
  }

  const geo = mesh.geometry;
  if (!geo || !geo.attributes.position || !geo.attributes.uv || !geo.index) {
    throw new Error(`コース ${cid}: メッシュの BufferGeometry 属性が不正です`);
  }

  const vertCount = geo.attributes.position.count;
  const indexCount = geo.index.count;
  if (vertCount < 50 || indexCount < 100) {
    throw new Error(`コース ${cid}: 頂点数またはインデックス数が不足しています (verts=${vertCount}, indices=${indexCount})`);
  }

  // polygonOffset の設定確認（チラつき防止）
  const mat = mesh.material;
  if (!mat.polygonOffset || mat.polygonOffsetFactor >= 0) {
    throw new Error(`コース ${cid}: 地面チラつき防止の polygonOffset が設定されていません`);
  }

  // コーナー手前への路面矢印・シェブロン（矢羽）サインの付与確認
  const childCount = mesh.children.length;
  if (childCount === 0) {
    throw new Error(`コース ${cid}: コーナー誘導サイン（シェブロン）がリボンに追加されていません`);
  }

  console.log(`✔ コース帯メッシュ生成確認: [${cid}] (${cData.name}) - 頂点数=${vertCount}, 三角面数=${indexCount / 3}, 案内サイン群=${childCount}個, polygonOffset=${mat.polygonOffset}`);
}

// =========================================================================
// テスト3: 内外判定純関数（courseDistance & isOffCourse）の幾何学的検証
// =========================================================================
console.log('\n--- 3. コース内外判定（courseDistance & isOffCourse）の検証 ---');

for (const cid of ['peninsula', 'kyudai', 'mountain', 'maebara']) {
  const cData = G.getCourse(cid);
  const s0 = cData.samples[0];
  const sMid = cData.samples[Math.floor(cData.samples.length / 2)];

  // 1. 中心線上：距離は0（または極小）、コース上と判定されること
  const distCenter = G.courseDistance(s0.x, s0.z, cid);
  const isOffCenter = G.isOffCourse(s0.x, s0.z, cid);
  if (distCenter > 0.1 || isOffCenter !== false) {
    throw new Error(`コース ${cid}: 中心線上 (s0) がコース外と判定されました (dist=${distCenter})`);
  }

  const distMid = G.courseDistance(sMid.x, sMid.z, cid);
  const isOffMid = G.isOffCourse(sMid.x, sMid.z, cid);
  if (distMid > 0.1 || isOffMid !== false) {
    throw new Error(`コース ${cid}: 中心線上 (sMid) がコース外と判定されました (dist=${distMid})`);
  }

  // 2. コース幅の半分以内（コース内）：コース上と判定されること
  const inDist = G.COURSE_WIDTH / 2 - 0.5; // 端から0.5m内側
  const inPtX = sMid.x + sMid.nx * inDist, inPtZ = sMid.z + sMid.nz * inDist;
  const distIn = G.courseDistance(inPtX, inPtZ, cid);
  const isOffIn = G.isOffCourse(inPtX, inPtZ, cid);
  if (distIn > G.COURSE_WIDTH / 2 || isOffIn !== false) {
    throw new Error(`コース ${cid}: コース内点 (${inDist}m) がコース外と判定されました (dist=${distIn}, isOff=${isOffIn})`);
  }

  // 3. 中心線から幅の2倍離れた点：コース外と判定されること（最重要要件）
  const offDist2x = G.COURSE_WIDTH * 2; // 幅の2倍 (28m)
  const offPtX = sMid.x + sMid.nx * offDist2x, offPtZ = sMid.z + sMid.nz * offDist2x;
  const distOff = G.courseDistance(offPtX, offPtZ, cid);
  const isOff2x = G.isOffCourse(offPtX, offPtZ, cid);
  if (distOff <= G.COURSE_WIDTH / 2 || isOff2x !== true) {
    throw new Error(`コース ${cid}: 中心線から幅の2倍離れた点 (${offDist2x}m) がコース外と判定されませんでした (dist=${distOff}, isOff=${isOff2x})`);
  }

  // 逆方向の2倍離れた点も同様にコース外判定
  const offPtNegX = sMid.x - sMid.nx * offDist2x, offPtNegZ = sMid.z - sMid.nz * offDist2x;
  const distOffNeg = G.courseDistance(offPtNegX, offPtNegZ, cid);
  const isOffNeg2x = G.isOffCourse(offPtNegX, offPtNegZ, cid);
  if (distOffNeg <= G.COURSE_WIDTH / 2 || isOffNeg2x !== true) {
    throw new Error(`コース ${cid}: 逆側幅の2倍離れた点がコース外と判定されませんでした (dist=${distOffNeg}, isOff=${isOffNeg2x})`);
  }

  console.log(`✔ コース幾何判定 [${cid}]: 中心線距離=${distCenter.toFixed(2)}m (コース内: ${!isOffCenter}), 端から0.5m内側=${distIn.toFixed(2)}m (コース内: ${!isOffIn}), 幅の2倍離れた点=${distOff.toFixed(2)}m (コース外: ${isOff2x})`);
}

// 前原中央商店街区間（幅が狭められたり途切れたりしていないこと）の検証
console.log('\n--- 前原中央商店街 区間での幅維持検証 ---');
const cPen = G.COURSES.peninsula;
// 前原商店街サンプル（x約540, z約320付近）
const shotengaiSamples = cPen.samples.filter(s => s.x >= 520 && s.x <= 640 && s.z >= 220 && s.z <= 350);
if (shotengaiSamples.length < 5) throw new Error('前原商店街のサンプルが見つかりません');

for (const ss of shotengaiSamples) {
  if (ss.w !== G.COURSE_WIDTH) {
    throw new Error(`前原商店街内でコース幅が維持されていません: ss.w=${ss.w} !== ${G.COURSE_WIDTH}`);
  }
  const dCenter = G.courseDistance(ss.x, ss.z, 'peninsula');
  if (dCenter > 0.1 || G.isOffCourse(ss.x, ss.z, 'peninsula')) {
    throw new Error(`前原商店街中心線がコース外と判定されました (x=${ss.x}, z=${ss.z})`);
  }
}
console.log(`✔ 前原中央商店街 区間 (全${shotengaiSamples.length}サンプル): コース幅 ${G.COURSE_WIDTH}m を完全維持（途切れ・狭小化なし）確認`);

// =========================================================================
// テスト4: 車両物理挙動・コース内外の速度差 ＆ 減速検証
// =========================================================================
console.log('\n--- 4. レース走行物理・コース内外速度差（マリカ式減速）検証 ---');

const scene = new THREE.Scene();
const race = new RaceManager(scene, mockAudio, 'peninsula');
race.state = 'RACING';
const player = race.player;
const s0 = race.circuitSamples[0];

// 4-1. コース上での全開加速テスト（最高速27.0m/sに到達）
player.x = s0.x;
player.z = s0.z;
player.h = Math.atan2(s0.tx, s0.tz);
player.vx = player.vz = player.speed = 0;
player.steer = player.inputStr = 0;
player.boostTimer = player.giantTimer = player.yamakasaTimer = player.porkTimer = player.invincibleTimer = 0;

for (let step = 0; step < 70; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  const s = race.circuitSamples[Math.floor(step / 3) % race.circuitSamples.length];
  player.x = s.x; player.z = s.z;
  player.h = Math.atan2(s.tx, s.tz);
  player.vx = s.tx * player.speed; player.vz = s.tz * player.speed;
  race.updateRacerPhysics(player, 0.05);
}

if (player.isOffCourse) throw new Error('コース中心線上なのに isOffCourse が true になっています');
const onCourseTopSpeed = player.speed;
console.log(`✔ コース上走行時: 最高速 ${onCourseTopSpeed.toFixed(2)} m/s (約 ${(onCourseTopSpeed * 3.6).toFixed(0)} km/h) に到達 (通常100%性能)`);
if (onCourseTopSpeed < 26.0 || onCourseTopSpeed > 27.5) {
  throw new Error(`コース上の最高速が通常値 (約27.0m/s) と乖離しています: ${onCourseTopSpeed}`);
}

// 4-2. コース外（中心線から幅の2倍離れた地点）での走行テスト（最高速が55%に制限）
player.vx = player.vz = player.speed = 0;
player.steer = player.inputStr = 0;
player.boostTimer = player.giantTimer = player.yamakasaTimer = player.porkTimer = player.invincibleTimer = 0;

for (let step = 0; step < 70; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  const s = race.circuitSamples[Math.floor(step / 3) % race.circuitSamples.length];
  player.x = s.x + s.nx * (G.COURSE_WIDTH * 2);
  player.z = s.z + s.nz * (G.COURSE_WIDTH * 2);
  player.h = Math.atan2(s.tx, s.tz);
  player.vx = s.tx * player.speed; player.vz = s.tz * player.speed;
  race.updateRacerPhysics(player, 0.05);
}

if (!player.isOffCourse) throw new Error('コース外 (28m地点) なのに isOffCourse が false です');
const offCourseTopSpeed = player.speed;
const expectedOffSpeed = 27.0 * G.OFFCOURSE_SPEED_RATIO;
console.log(`✔ コース外走行時: 最高速 ${offCourseTopSpeed.toFixed(2)} m/s (約 ${(offCourseTopSpeed * 3.6).toFixed(0)} km/h) に制限 (通常比 ${(offCourseTopSpeed / onCourseTopSpeed * 100).toFixed(1)}%, 理論値=${expectedOffSpeed.toFixed(2)}m/s)`);
if (Math.abs(offCourseTopSpeed - expectedOffSpeed) > 1.2) {
  throw new Error(`コース外最高速が制限値 (${expectedOffSpeed}m/s) と一致しません: ${offCourseTopSpeed}`);
}

// 4-3. コース上からコース外への脱輪減速テスト（高速から速やかにコース外速度へ低下）
player.speed = 27.0;
player.steer = player.inputStr = 0;
player.x = s0.x + s0.nx * (G.COURSE_WIDTH * 2);
player.z = s0.z + s0.nz * (G.COURSE_WIDTH * 2);
player.h = Math.atan2(s0.tx, s0.tz);
player.vx = s0.tx * 27.0; player.vz = s0.tz * 27.0;

// 脱輪後数フレームでの急減速検証
for (let step = 0; step < 25; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  player.x = s0.x + s0.nx * (G.COURSE_WIDTH * 2);
  player.z = s0.z + s0.nz * (G.COURSE_WIDTH * 2);
  player.h = Math.atan2(s0.tx, s0.tz);
  race.updateRacerPhysics(player, 0.05);
}
console.log(`✔ 脱輪時急減速テスト: 27.0 m/s から 1.25秒後 -> ${player.speed.toFixed(2)} m/s (速やかにコース外速度へ減速確認)`);
if (player.speed > expectedOffSpeed + 1.0) {
  throw new Error(`脱輪後の減速が不十分です: speed=${player.speed}`);
}

// =========================================================================
// テスト5: アイテム効果中（牛乳・山笠・豚・ブースト・無敵）のコース外減速無効化検証
// =========================================================================
console.log('\n--- 5. アイテム効果中のコース外減速無効化（例外規定）検証 ---');

const offX = s0.x + s0.nx * (G.COURSE_WIDTH * 2);
const offZ = s0.z + s0.nz * (G.COURSE_WIDTH * 2);

// 5-1. 糸島物語の牛乳（巨大化中）
player.x = offX; player.z = offZ; player.speed = 20.0;
player.vx = s0.tx * 20.0; player.vz = s0.tz * 20.0;
player.steer = player.inputStr = 0;
player.giantTimer = 5.0; player.boostTimer = player.yamakasaTimer = player.porkTimer = player.invincibleTimer = 0;
for (let step = 0; step < 30; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  player.x = offX; player.z = offZ; player.h = Math.atan2(s0.tx, s0.tz);
  race.updateRacerPhysics(player, 0.05);
}
console.log(`✔ 糸島物語の牛乳（巨大化）中: コース外でも速度 ${player.speed.toFixed(2)} m/s (減速無効化＆巨大化トップスピード 32.5m/s に到達)`);
if (player.speed < 30.0) throw new Error(`巨大化中のコース外減速無効化が機能していません: speed=${player.speed}`);

// 5-2. 前原の山笠（神輿突進中）
player.x = offX; player.z = offZ; player.speed = 10.0;
player.steer = player.inputStr = 0;
player.yamakasaTimer = 5.0; player.giantTimer = player.boostTimer = player.porkTimer = player.invincibleTimer = 0;
race.updateRacerPhysics(player, 0.05);
console.log(`✔ 前原の山笠（神輿突進）中: コース外でも速度 ${player.speed.toFixed(2)} m/s (減速無効化＆猛烈突進 46.0m/s を維持)`);
if (player.speed !== 46.0) throw new Error(`山笠突進中のコース外減速無効化が機能していません: speed=${player.speed}`);

// 5-3. 糸島豚タックル（突進ダッシュ中）
player.x = offX; player.z = offZ; player.speed = 20.0;
player.vx = s0.tx * 20.0; player.vz = s0.tz * 20.0;
player.steer = player.inputStr = 0;
player.porkTimer = 4.0; player.yamakasaTimer = player.giantTimer = player.boostTimer = player.invincibleTimer = 0;
for (let step = 0; step < 30; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  player.x = offX; player.z = offZ; player.h = Math.atan2(s0.tx, s0.tz);
  race.updateRacerPhysics(player, 0.05);
}
console.log(`✔ 糸島豚タックル（ダッシュ）中: コース外でも速度 ${player.speed.toFixed(2)} m/s (減速無効化＆ダッシュ最高速 41.0m/s に到達)`);
if (player.speed < 38.0) throw new Error(`豚ダッシュ中のコース外減速無効化が機能していません: speed=${player.speed}`);

// 5-4. ブースト（キノコダッシュ中）
player.x = offX; player.z = offZ; player.speed = 20.0;
player.vx = s0.tx * 20.0; player.vz = s0.tz * 20.0;
player.steer = player.inputStr = 0;
player.boostTimer = 3.0; player.porkTimer = player.yamakasaTimer = player.giantTimer = player.invincibleTimer = 0;
for (let step = 0; step < 30; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  player.x = offX; player.z = offZ; player.h = Math.atan2(s0.tx, s0.tz);
  race.updateRacerPhysics(player, 0.05);
}
console.log(`✔ ブースト中: コース外でも速度 ${player.speed.toFixed(2)} m/s (減速無効化＆ブースト最高速 39.0m/s に到達)`);
if (player.speed < 37.0) throw new Error(`ブースト中のコース外減速無効化が機能していません: speed=${player.speed}`);

// 5-5. 無敵スター（夫婦岩・二見ヶ浦の奇跡中）
player.x = offX; player.z = offZ; player.speed = 20.0;
player.vx = s0.tx * 20.0; player.vz = s0.tz * 20.0;
player.steer = player.inputStr = 0;
player.invincibleTimer = 4.0; player.boostTimer = player.porkTimer = player.yamakasaTimer = player.giantTimer = 0;
for (let step = 0; step < 30; step++) {
  player.inputThr = 1; player.inputBrk = 0; player.inputStr = 0;
  player.x = offX; player.z = offZ; player.h = Math.atan2(s0.tx, s0.tz);
  race.updateRacerPhysics(player, 0.05);
}
console.log(`✔ 無敵（スター）中: コース外でも速度 ${player.speed.toFixed(2)} m/s (減速無効化＆無敵最高速 34.0m/s に到達)`);
if (player.speed < 32.0) throw new Error(`無敵中のコース外減速無効化が機能していません: speed=${player.speed}`);

// =========================================================================
// テスト6: AIカートへの同等ルール適用検証
// =========================================================================
console.log('\n--- 6. AIカートへの同等減速ルール適用検証 ---');

const aiRacer = race.racers.find(r => r.isAI);
aiRacer.x = offX; aiRacer.z = offZ; aiRacer.speed = 0;
aiRacer.vx = aiRacer.vz = 0;
aiRacer.boostTimer = aiRacer.giantTimer = aiRacer.yamakasaTimer = aiRacer.porkTimer = aiRacer.invincibleTimer = 0;

for (let step = 0; step < 80; step++) {
  race.updateAIRacer(aiRacer, 0.05, {});
  race.updateRacerPhysics(aiRacer, 0.05);
  aiRacer.x += s0.tx * aiRacer.speed * 0.05;
  aiRacer.z += s0.tz * aiRacer.speed * 0.05;
}

if (!aiRacer.isOffCourse) throw new Error('AIがコース外にいるのに isOffCourse が false です');
console.log(`✔ AIカート [${aiRacer.name}] コース外時: 最高速 ${aiRacer.speed.toFixed(2)} m/s (プレイヤー同様に55%減速適用確認)`);
if (aiRacer.speed > expectedOffSpeed + 1.5) {
  throw new Error(`AIカートのコース外速度が制限値を超えています: ${aiRacer.speed}`);
}

// =========================================================================
// テスト7: HTTP サーバー port 3001 疎通テスト
// =========================================================================
console.log('\n--- 7. HTTP サーバー (port 3001) 疎通検証 ---');

await new Promise((resolve, reject) => {
  const req = http.get('http://localhost:3001/', (res) => {
    if (res.statusCode === 200) {
      console.log(`✔ サーバー port 3001: HTTP ${res.statusCode} OK 確認完了！`);
      resolve();
    } else {
      reject(new Error(`サーバーがステータス ${res.statusCode} を返しました`));
    }
  });
  req.on('error', (err) => {
    reject(new Error(`port 3001 へのリクエスト失敗: ${err.message}`));
  });
  req.setTimeout(3000, () => {
    req.destroy();
    reject(new Error('port 3001 接続タイムアウト'));
  });
});

console.log('\n=============================================');
console.log('🎉 コース帯（道路リボン）表示 ＆ コース外減速 全テスト完全合格！');
console.log('=============================================');
