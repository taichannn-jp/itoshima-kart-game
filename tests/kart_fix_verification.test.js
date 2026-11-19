// 糸島カート修正指示（BUILD_PROMPT_KART_FIX.md）検証テスト
// (a) リボン上のサンプル点がすべて地形高さ＋許容誤差内にあること
// (b) リボン上を走るシミュレーションで逆走・コース外判定が出ないこと
// (c) AIカートがヘッドレスシミュレーションで1周を完走できること
// (d) サーバー（port 3001）で HTTP 200

import http from 'http';
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';
import { RaceManager } from '../public/js/race.js';

console.log('=== 糸島カート修正指示 総合検証テスト開始 ===\n');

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
};

const courseIds = ['peninsula', 'kyudai', 'mountain', 'maebara'];

// =========================================================================
// 検証 (a): リボン上の全頂点が地形高さ＋許容誤差（地面+0.05m）に密着していること
// 縦に立ってしまっている異常なポリゴン（白い柱状・垂直壁）が皆無であること
// =========================================================================
console.log('--- 検証 (a): コースリボンの地形密着度（浮き・柱状ポリゴン皆無）検証 ---');

for (const cid of courseIds) {
  const mesh = W.createCourseRibbonMesh(cid);
  if (!(mesh instanceof THREE.Mesh)) {
    throw new Error(`コース ${cid}: createCourseRibbonMesh が THREE.Mesh を返しませんでした`);
  }
  const pos = mesh.geometry.attributes.position;
  let maxDev = 0;
  let outlierCount = 0;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const gh = G.groundH(x, z);
    const targetY = gh + 0.05;
    const dev = Math.abs(y - targetY);

    if (dev > maxDev) maxDev = dev;
    // 許容誤差 0.02m (2cm) を超える外れ値（異常な柱状ポリゴンや浮き）の検出
    if (dev > 0.02) {
      outlierCount++;
      console.error(`[異常値検知] コース ${cid} 頂点 ${i}: x=${x.toFixed(1)}, y=${y.toFixed(2)}, groundH=${gh.toFixed(2)}, dev=${dev.toFixed(3)}m`);
    }
  }

  if (outlierCount > 0) {
    throw new Error(`コース ${cid}: 地形から浮いている、または柱状に直立した頂点が ${outlierCount} 件存在します (最大偏差=${maxDev}m)`);
  }

  console.log(`✔ コース [${cid}]: 全 ${pos.count} 頂点が地形密着 (地面+0.05m, 最大誤差=${maxDev.toFixed(6)}m, 柱状異常ポリゴン=0件)`);
}

// =========================================================================
// 検証 (b): リボン上を走るシミュレーションで逆走・コース外判定が一切出ないこと
// (帯の上にいる間は逆走警告を出さない・55%減速を掛けない。逆走判定はパスの進行方向に対してのみ行う)
// =========================================================================
console.log('\n--- 検証 (b): リボン走行シミュレーション（逆走・コース外判定ゼロ）検証 ---');

const scene = new THREE.Scene();
const offsets = [-5.0, -2.5, 0.0, 2.5, 5.0]; // 幅14mリボン内の左右位置

for (const cid of courseIds) {
  const race = new RaceManager(scene, mockAudio, cid);
  const course = G.getCourse(cid);
  const player = race.player;
  player.speed = 20.0;

  let totalSimSteps = 0;
  let offCourseDetections = 0;
  let wrongWayDetections = 0;
  let backwardDetections = 0;

  for (let i = 0; i < course.samples.length; i++) {
    const s = course.samples[i];
    const trackHeading = Math.atan2(s.tx, s.tz);

    // 1. リボン上（中心線および左右オフセット±5m）を前進走行
    for (const off of offsets) {
      totalSimSteps++;
      player.x = s.x + s.nx * off;
      player.z = s.z + s.nz * off;
      player.h = trackHeading;
      player.speed = 20.0;
      race.isWrongWay = false;

      race.updateProgressAndCheckpoints(player);

      if (player.isOffCourse) {
        offCourseDetections++;
      }
      if (race.isWrongWay) {
        wrongWayDetections++;
      }
    }

    // 2. 進行方向と真逆（180度反転）を向いた時の逆走判定確認
    player.x = s.x;
    player.z = s.z;
    player.h = trackHeading + Math.PI;
    player.speed = 10.0;
    race.isWrongWay = false;

    race.updateProgressAndCheckpoints(player);
    if (race.isWrongWay) {
      backwardDetections++;
    }
  }

  if (offCourseDetections > 0) {
    throw new Error(`コース ${cid}: リボン上走行中にコース外判定が ${offCourseDetections}/${totalSimSteps} 回発生しました`);
  }
  if (wrongWayDetections > 0) {
    throw new Error(`コース ${cid}: リボン上前進中に誤った逆走警告が ${wrongWayDetections}/${totalSimSteps} 回発生しました`);
  }

  console.log(`✔ コース [${cid}]: リボン上走行 ${totalSimSteps} ステップ中 -> コース外=0件, 逆走誤警告=0件 (反転時逆走検知率=${backwardDetections}/${course.samples.length})`);
}

// =========================================================================
// 検証 (c): AIカートがヘッドレスシミュレーションで1周を完走できること
// =========================================================================
console.log('\n--- 検証 (c): AIカート ヘッドレストラック1周完走シミュレーション ---');

for (const cid of ['maebara', 'kyudai']) {
  const race = new RaceManager(scene, mockAudio, cid);
  race.state = 'RACING';
  const aiRacer = race.racers.find(r => r.isAI);
  if (!aiRacer) throw new Error(`コース ${cid}: AIレーサーが見つかりません`);

  console.log(`  [${cid}] AIレーサー「${aiRacer.name}」走行開始 (コース全長: ${race.circuitLength.toFixed(1)}m)...`);

  const dt = 0.05;
  const maxSteps = 2000; // 最大100秒分
  let completedStep = null;

  for (let step = 0; step < maxSteps; step++) {
    race.update(dt, {}, {});

    if (aiRacer.lap >= 1) {
      completedStep = step;
      break;
    }
  }

  if (completedStep === null || aiRacer.lap < 1) {
    throw new Error(`コース ${cid}: AIレーサーが制限時間内に1周を完走できませんでした (lap=${aiRacer.lap}, s=${aiRacer.s.toFixed(1)}m, nextCp=${aiRacer.nextCp})`);
  }

  const lapTime = (completedStep * dt).toFixed(1);
  console.log(`✔ コース [${cid}]: AIレーサー「${aiRacer.name}」が1周完走成功！ タイム=${lapTime}秒 (ステップ数=${completedStep})`);
}

// =========================================================================
// 検証 (d): サーバー（port 3001）で HTTP 200 OK
// =========================================================================
console.log('\n--- 検証 (d): HTTP サーバー (port 3001) 疎通検証 ---');

await new Promise((resolve, reject) => {
  const req = http.get('http://127.0.0.1:3001/', (res) => {
    if (res.statusCode === 200) {
      console.log(`✔ サーバー port 3001: HTTP ${res.statusCode} OK 確認完了！`);
      resolve();
    } else {
      reject(new Error(`HTTP ステータスコードが 200 ではありません: ${res.statusCode}`));
    }
  });
  req.on('error', (err) => {
    reject(new Error(`サーバー (port 3001) への接続に失敗しました: ${err.message}`));
  });
});

console.log('\n=============================================');
console.log('🎉 糸島カート修正指示 総合検証 全テスト完全合格！');
console.log('=============================================');
