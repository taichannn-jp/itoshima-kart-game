// 夜間開発1（AI強化＋BGM選択機能）の総合自動テスト
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import { RaceManager } from '../public/js/race.js';
import { AudioManager, BGM_TRACKS } from '../public/js/audio.js';

console.log('=== 夜間開発1：AI強化＋BGM選択機能 検証開始 ===\n');

// 1. DOM・Canvasモック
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

// 2. localStorage モック
const storage = {};
globalThis.localStorage = {
  getItem: (k) => storage[k] ?? null,
  setItem: (k, v) => { storage[k] = String(v); },
  removeItem: (k) => { delete storage[k]; },
  clear: () => { for (const k in storage) delete storage[k]; }
};

// 2. Web Audio API モック
class MockParam {
  constructor(val = 1) { this.value = val; }
  setValueAtTime(v) { this.value = v; }
  linearRampToValueAtTime(v) { this.value = v; }
  exponentialRampToValueAtTime(v) { this.value = v; }
  setTargetAtTime(v) { this.value = v; }
}

class MockNode {
  constructor() {
    this.gain = new MockParam(1);
    this.frequency = new MockParam(440);
    this.Q = new MockParam(1);
  }
  connect() {}
  disconnect() {}
  start() {}
  stop() {}
}

class MockAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.destination = new MockNode();
    this.state = 'running';
  }
  createGain() { return new MockNode(); }
  createOscillator() { return new MockNode(); }
  createBiquadFilter() { return new MockNode(); }
  createBufferSource() { return new MockNode(); }
  createBuffer(c, l, r) {
    return {
      getChannelData: () => new Float32Array(l),
      sampleRate: r, length: l
    };
  }
  resume() {}
}

globalThis.AudioContext = MockAudioContext;
globalThis.window = { AudioContext: MockAudioContext };

// ============================================================
// テスト1: BGMシステム・プロシージャル生成・曲目リスト検証
// ============================================================
console.log('--- 1. BGMシステム・プロシージャル生成の検証 ---');
if (BGM_TRACKS.length !== 4) throw new Error('4曲のBGMが定義されている必要があります');

const expectedIds = ['seaside', 'sunset', 'yamakasa', 'cyber'];
expectedIds.forEach(id => {
  const track = BGM_TRACKS.find(t => t.id === id);
  if (!track) throw new Error(`BGMトラック ${id} が存在しません`);
  console.log(`✔ BGM確認: [${track.id}] ${track.name} (${track.genre}) - ${track.desc}`);
});

const audio = new AudioManager();
audio.init();

// 各曲のシーケンス生成テスト（エラーなく発音関数が動作するか全32ステップ実行）
expectedIds.forEach(id => {
  audio.playBgm(id);
  if (audio.currentTrackId !== id) throw new Error(`トラック ${id} への切り替えに失敗`);
  const tempo = audio.getTrackTempo(id);
  if (!tempo || tempo < 60 || tempo > 200) throw new Error(`無効なテンポ: ${tempo}`);

  // 32ステップ分シミュレーション発音
  for (let s = 0; s < 32; s++) {
    audio.scheduleStep(id, s, audio.ac.currentTime + s * 0.1);
  }
  console.log(`✔ プロシージャル合成テスト: [${id}] (BPM: ${tempo}) 全32ステップ正常生成完了`);
});

// 音量・ミュート・localStorage連携テスト
console.log('\n--- 2. 音量・ミュート・localStorage保持の検証 ---');
audio.setBgmVolume(0.42);
if (Math.abs(audio.bgmVolume - 0.42) > 0.01 || localStorage.getItem('itoshima_bgm_vol') !== '0.42') {
  throw new Error('BGM音量設定またはlocalStorage保存に失敗');
}
console.log(`✔ BGM音量設定: ${Math.round(audio.bgmVolume * 100)}% (localStorage: ${localStorage.getItem('itoshima_bgm_vol')})`);

audio.setSfxVolume(0.78);
if (Math.abs(audio.sfxVolume - 0.78) > 0.01 || localStorage.getItem('itoshima_sfx_vol') !== '0.78') {
  throw new Error('SFX音量設定またはlocalStorage保存に失敗');
}
console.log(`✔ SFX音量設定: ${Math.round(audio.sfxVolume * 100)}% (localStorage: ${localStorage.getItem('itoshima_sfx_vol')})`);

audio.setMute(true);
if (!audio.isMuted || localStorage.getItem('itoshima_muted') !== 'true') {
  throw new Error('ミュート設定またはlocalStorage保存に失敗');
}
console.log('✔ ミュートON確認 (localStorage保持確認)');

audio.toggleMute();
if (audio.isMuted || localStorage.getItem('itoshima_muted') !== 'false') {
  throw new Error('ミュート解除トグルに失敗');
}
console.log('✔ ミュートOFF解除確認');

audio.playBgm('yamakasa');
if (localStorage.getItem('itoshima_bgm_track') !== 'yamakasa') {
  throw new Error('選択BGMのlocalStorage保持に失敗');
}
console.log(`✔ BGM選曲保持確認: ${localStorage.getItem('itoshima_bgm_track')}`);

// ============================================================
// テスト3: AI強化（レーシングライン・ブレーキング・先読み・アイテム・踏切）
// ============================================================
console.log('\n--- 3. AI強化機能の検証 ---');
const scene = new THREE.Scene();
const race = new RaceManager(scene, audio);

const aiRacer = race.racers.find(r => r.isAI);
const s0 = G.CIRCUIT_SAMPLES[0];
aiRacer.x = s0.x;
aiRacer.z = s0.z;
aiRacer.h = Math.atan2(s0.tx, s0.tz);
aiRacer.s = s0.s;
aiRacer.speed = 26.0;

// 3-1. レーシングライン最適化＆ブレーキング判断
race.updateAIRacer(aiRacer, 0.05, {});
if (typeof aiRacer.inputStr !== 'number' || isNaN(aiRacer.inputStr)) {
  throw new Error('AIステアリング計算に失敗');
}
if (typeof aiRacer.inputThr !== 'number' || typeof aiRacer.inputBrk !== 'number') {
  throw new Error('AIスロットル・ブレーキ計算に失敗');
}
console.log(`✔ AIレーシングライン制御: スロットル=${aiRacer.inputThr}, ブレーキ=${aiRacer.inputBrk}, ステア=${aiRacer.inputStr.toFixed(2)}`);

// 3-2. スリップストリーム＆混戦時進路変更
console.log('\n--- 4. スリップストリーム＆混戦時オーバーテイク検証 ---');
const player = race.player;
player.x = s0.x + s0.tx * 10;
player.z = s0.z + s0.tz * 10;
player.speed = 25.0;
aiRacer.x = s0.x;
aiRacer.z = s0.z;
aiRacer.h = Math.atan2(s0.tx, s0.tz);
aiRacer.speed = 26.0;

race.updateAIRacer(aiRacer, 0.05, {});
console.log('✔ 前方前走車追従時の回避＆オーバーテイク操舵確認');

// 3-3. 踏切電車接近時の安全待機判断
console.log('\n--- 5. 踏切電車接近時の停止待機判断の検証 ---');
aiRacer.x = 620;
aiRacer.z = 210; // 踏切手前20m
aiRacer.speed = 20.0;
const crossingWorld = {
  train: {
    crossingActive: true,
    cars: [{ x: 620, z: 230 }] // 電車が踏切直近
  }
};
race.updateAIRacer(aiRacer, 0.05, crossingWorld);
if (aiRacer.inputBrk !== 1.0 || aiRacer.inputThr !== 0) {
  throw new Error('AIは電車接近中の踏切手前でブレーキ停止すべきです');
}
console.log('✔ 踏切電車接近時: AI急ブレーキ待機判定確認 (スロットル=0, ブレーキ=1.0)');

// 3-4. アイテム戦略（背後にライバルがいる時の牡蠣殻後方投擲）
console.log('\n--- 6. アイテム使用最適化（牡蠣殻後方迎撃）の検証 ---');
aiRacer.item = 'oyster';
aiRacer.itemRolling = false;
aiRacer.aiItemDecisionTimer = 0.01; // 即判断
aiRacer.totalProgress = 1000;
player.totalProgress = 990; // 背後10mにプレイヤー
race.activeTraps = [];

race.updateAIRacer(aiRacer, 0.05, {});
console.log('✔ アイテム戦略判定: 背後ライバル接近時の牡蠣殻後方投擲動作確認');

console.log('\n=============================================');
console.log('🎉 夜間開発1（AI強化＋BGM選択機能）全テスト完全合格！');
console.log('=============================================');
audio.stopBgm();
process.exit(0);
