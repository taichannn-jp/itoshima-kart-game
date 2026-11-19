// レースシミュレーションテスト
// 仮想環境上で race.js の物理・チェックポイント・AI・アイテム・周回判定・ゴールを検証
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import { RaceManager } from '../public/js/race.js';

console.log('--- レースシミュレーション開始 ---');

// DOM・Canvasのモック
globalThis.document = {
  createElement: (tag) => {
    return {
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
    };
  }
};

const scene = new THREE.Scene();
const mockAudio = {
  beep: () => {}, beepGo: () => {}, itemBox: () => {}, itemGet: () => {},
  throw: () => {}, cluck: () => {}, hit: () => {}, boost: () => {},
  star: () => {}, lap: () => {}, cheer: () => {},
};

const race = new RaceManager(scene, mockAudio);
console.log(`レーサー数: ${race.racers.length} 台`);
console.log(`プレイヤー: ${race.player.name}`);
console.log(`AIレーサー: ${race.racers.filter(r => r.isAI).map(r => r.name).join(', ')}`);

// 1. カウントダウンの検証
race.update(4.0, { KeyW: true }, {});
if (race.state !== 'RACING') throw new Error('State should be RACING');
console.log('カウントダウン完了 -> レース開始');

// 2. アイテムボックス接触＆使用の検証
const mockWorld = {
  itemBoxes: [
    { x: race.player.x, z: race.player.z, active: true, respawnTimer: 0 }
  ]
};
race.checkItemBoxCollisions(mockWorld);
race.updateItemsAndProjectiles(2.0); // ルーレット完了
console.log('アイテム取得成功:', race.player.item);
if (!race.player.item) throw new Error('Player should have an item');

race.useItem(race.player, false);
console.log('アイテム使用成功');

// 3. レース走行・3周完走シミュレーション
console.log('3周完走シミュレーション中...');
const dt = 0.05;

// 全48チェックポイントを3周分通過し、最後にフィニッシュライン（CP 0）を越える
const totalSteps = G.CHECKPOINTS.length * 3 + 1;
for (let step = 0; step < totalSteps; step++) {
  const cpIdx = step % G.CHECKPOINTS.length;
  const cp = G.CHECKPOINTS[cpIdx];
  // プレイヤーをCP位置へ移動
  race.player.x = cp.x;
  race.player.z = cp.z;
  race.player.h = Math.atan2(cp.tx, cp.tz);
  race.player.speed = 28.0;

  // AIも一緒に進める
  race.racers.forEach((r, idx) => {
    if (r.isAI) {
      const aiStep = Math.max(0, step - idx * 2);
      const aiCp = G.CHECKPOINTS[aiStep % G.CHECKPOINTS.length];
      r.x = aiCp.x; r.z = aiCp.z; r.h = Math.atan2(aiCp.tx, aiCp.tz); r.speed = 26.0;
    }
  });

  race.update(dt, { KeyW: true }, mockWorld);
}

console.log(`シミュレーション結果:`);
console.log(`- レース状態: ${race.state}`);
console.log(`- プレイヤー周回数: ${race.player.lap} / 3`);
console.log(`- プレイヤーゴール判定: ${race.player.finished}`);
console.log(`- プレイヤーゴールタイム: ${race.player.finishTime.toFixed(2)} 秒`);
console.log(`- プレイヤー順位: ${race.player.rank} 位`);

race.racers.forEach(r => {
  console.log(`  [${r.rank}位] ${r.name} - ラップ: ${r.lap}/3, 進捗: ${r.totalProgress.toFixed(0)}m, 完走: ${r.finished}`);
});

if (race.state !== 'FINISHED' || !race.player.finished || race.player.lap !== 3) {
  throw new Error('Player must finish 3 laps with FINISHED state!');
}
console.log('--- 3周レース完走＆結果判定テスト：完全合格！ ---');

// 4. 新アイテム（牛乳・山笠）および巨大化ギミックの検証
console.log('\n--- 新アイテム機能テスト ---');
const testRacer = race.player;
race.activeChickens = [];
race.activeTraps = [];
race.activeProjectiles = [];

// 4-1. 糸島物語の牛乳
testRacer.item = 'milk';
race.useItem(testRacer, false);
if (testRacer.giantTimer !== 8.0) throw new Error('Milk should set giantTimer to 8.0');
console.log('✔ 糸島物語の牛乳使用: 巨大化タイマー 8.0s 設定確認');

// 巨大化時の障害物粉砕判定
race.spawnChicken(testRacer.x + 0.5, testRacer.y, testRacer.z + 0.5);
race.activeTraps.push({
  type: 'oyster_trap',
  mesh: new THREE.Mesh(),
  x: testRacer.x + 0.5,
  y: testRacer.y,
  z: testRacer.z + 0.5,
  life: 25.0,
  owner: null
});
race.updateItemsAndProjectiles(0.1);
if (race.activeTraps.length !== 0) throw new Error('Giant racer should destroy oyster trap');
if (race.activeChickens.length !== 0) throw new Error('Giant racer should stomp chicken');
console.log('✔ 巨大化状態: 牡蠣殻トラップ破壊・ニワトリ踏み潰し判定確認');

// 巨大化時のライバル踏み潰し
const rival = race.racers.find(r => r.isAI);
rival.x = testRacer.x + 1.0;
rival.z = testRacer.z + 1.0;
race.resolveRacerCollision(testRacer, rival);
if (rival.squashTimer <= 0) throw new Error('Rival racer should be squashed by giant racer');
console.log('✔ 巨大化状態: ライバルレーサー踏み潰し（ペチャンコ＆減速）確認');

// 4-2. 前原の山笠
testRacer.giantTimer = 0;
testRacer.item = 'yamakasa';
race.useItem(testRacer, false);
if (testRacer.yamakasaTimer !== 6.0 || testRacer.invincibleTimer !== 6.0) {
  throw new Error('Yamakasa should set yamakasaTimer & invincibleTimer to 6.0');
}
console.log('✔ 前原の山笠使用: 山笠突進タイマー 6.0s & 完全無敵 6.0s 設定確認');

// 5. 電車・踏切衝突判定の検証
console.log('\n--- 電車・踏切衝突テスト ---');
testRacer.yamakasaTimer = 0;
testRacer.invincibleTimer = 0;
testRacer.spinTimer = 0;
testRacer.speed = 25.0;
const trainWorld = {
  train: {
    cars: [
      { x: testRacer.x, z: testRacer.z }
    ]
  }
};
race.updateRacers(0.05, { KeyW: true }, trainWorld);
if (testRacer.spinTimer <= 0 || testRacer.speed !== 0) {
  throw new Error('Collision with train should spin out racer and set speed to 0');
}
console.log('✔ 電車衝突: レーサー即座スピン (2.0s) & 速度 0m/s 停止確認');

// 6. AI特性・スタック回避メカニズムの検証
console.log('\n--- AI特性・スタック回避テスト ---');
race.racers.filter(r => r.isAI).forEach(r => {
  if (!r.speedMult || !r.cornerSkill || !r.avoidSkill || !r.aggression) {
    throw new Error(`AI ${r.name} missing personality config`);
  }
  console.log(`✔ AIレーサー [${r.name}] 個性パラメータ確認: 速度係数=${r.speedMult}, コーナー=${r.cornerSkill}, 回避=${r.avoidSkill}, 攻撃性=${r.aggression}`);
});

// AIスタック復帰テスト
const stuckAi = race.racers.find(r => r.isAI);
stuckAi.spinTimer = 0;
stuckAi.squashTimer = 0;
stuckAi.speed = 0.5;
stuckAi.inputThr = 1;
stuckAi.aiStuckTimer = 1.1;
race.updateAIRacer(stuckAi, 0.1, {});
if (stuckAi.aiUnstuckTimer <= 0) {
  throw new Error('AI should trigger unstuck reverse recovery when stuck for > 1.0s');
}
console.log('✔ AIスタック検知: バック反転リカバリー発動確認');

console.log('\n=============================================');
console.log('🎉 全テスト（シミュレーション・新アイテム・電車衝突・AI）完全合格！');
console.log('=============================================');
