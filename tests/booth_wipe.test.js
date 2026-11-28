// 実況ブース（ワイプ v3: Three.js ボクセル3Dキャラ2人体制）単体・統合テスト
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  EMOTIONS,
  parseEmotion,
  fallbackEmotionForEvent,
  resolveEmotion,
  estimateDisplayMs,
  EmotionState,
  BlinkScheduler,
  MouthDriver,
} from '../public/js/booth_logic.js';
import { BoothWipe } from '../public/js/booth.js';
import { CommentaryManager, buildSystemPrompt } from '../public/js/commentary.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function createMockSubtitleEl() {
  const classes = new Set();
  return {
    textContent: '',
    dataset: {},
    classList: {
      toggle(cls, force) {
        const on = force !== undefined ? Boolean(force) : !classes.has(cls);
        if (on) classes.add(cls);
        else classes.delete(cls);
        return on;
      },
      contains(cls) {
        return classes.has(cls);
      },
    },
  };
}

describe('実況ブース(v3): emotion パースとイベント種別フォールバック', () => {
  it('parseEmotion は有効な3値のみ正規化して返し、欠落・不正値は null を返す', () => {
    assert.deepEqual(EMOTIONS, ['neutral', 'excited', 'surprised']);
    assert.equal(parseEmotion('neutral'), 'neutral');
    assert.equal(parseEmotion(' EXCITED '), 'excited');
    assert.equal(parseEmotion('Surprised'), 'surprised');
    assert.equal(parseEmotion(''), null);
    assert.equal(parseEmotion(null), null);
    assert.equal(parseEmotion(undefined), null);
    assert.equal(parseEmotion('angry'), null);
    assert.equal(parseEmotion(123), null);
  });

  it('AI応答の emotion を優先し、欠落・不正時はレースイベント種別からフォールバック決定する', () => {
    // AI が有効な emotion を返した場合はイベント種別より AI 選択を優先
    assert.deepEqual(resolveEmotion('surprised', 'periodic'), { emotion: 'surprised', source: 'ai' });
    assert.deepEqual(resolveEmotion('excited', 'lap_complete'), { emotion: 'excited', source: 'ai' });
    assert.deepEqual(resolveEmotion('neutral', 'crash'), { emotion: 'neutral', source: 'ai' });

    // 欠落・不正時はイベント種別対応表へフォールバック
    assert.deepEqual(resolveEmotion(undefined, 'race_finish'), { emotion: 'excited', source: 'fallback' });
    assert.deepEqual(resolveEmotion(null, 'final_lap'), { emotion: 'excited', source: 'fallback' });
    assert.deepEqual(resolveEmotion('invalid_emo', 'crash'), { emotion: 'surprised', source: 'fallback' });
    assert.deepEqual(resolveEmotion('', 'item_hit'), { emotion: 'surprised', source: 'fallback' });
    assert.deepEqual(resolveEmotion(undefined, 'periodic'), { emotion: 'neutral', source: 'fallback' });

    // 順位変動は追い抜き＝excited、転落＝surprised、ファイナルラップ・攻撃成功＝excited
    assert.equal(fallbackEmotionForEvent('rank_change', { fromRank: 4, toRank: 2 }), 'excited');
    assert.equal(fallbackEmotionForEvent('rank_change', { fromRank: 1, toRank: 4 }), 'surprised');
    assert.equal(fallbackEmotionForEvent('big_rank_change', { fromRank: 1, toRank: 3 }), 'surprised');
    assert.equal(fallbackEmotionForEvent('lap_complete', { lap: 2, isFinalLap: true }), 'excited');
    assert.equal(fallbackEmotionForEvent('lap_complete', { lap: 1, isFinalLap: false }), 'neutral');
    assert.equal(fallbackEmotionForEvent('item_hit', { attackerIsPlayer: true, targetIsPlayer: false }), 'excited');
    assert.equal(fallbackEmotionForEvent('item_hit', { attackerIsPlayer: false, targetIsPlayer: true }), 'surprised');
  });

  it('CommentaryManager と連携して Gemini JSON の emotion 採用／欠落時フォールバックが動作する', async () => {
    const sys = buildSystemPrompt();
    assert.ok(sys.includes('"emotion"') && sys.includes('excited') && sys.includes('surprised'), 'プロンプトに emotion 判断基準が含まれること');

    let mockPayload = { text: '二見ヶ浦でまさかのスピンたい！', excitement: 'high', emotion: 'surprised' };
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return { candidates: [{ content: { parts: [{ text: JSON.stringify(mockPayload) }] } }] };
      },
    });

    let now = 5000;
    const mgr = new CommentaryManager({
      storage: { getItem: () => 'text', setItem: () => {} },
      apiKey: 'MOCK_KEY',
      fetchImpl: mockFetch,
      nowFn: () => now,
      minCallIntervalMs: 1000,
    });
    const race = {
      state: 'RACING',
      course: { name: '糸島半島一周GP' },
      totalLaps: 3,
      raceTime: 12.0,
      racers: [{ id: 'p1', name: '糸島トゥクトゥク (YOU)', rank: 1, lap: 0, totalProgress: 400, speed: 25, x: 60, z: -1055 }],
      player: null,
    };
    race.player = race.racers[0];
    mgr.startRace(race);

    // 1. AI が emotion: 'surprised' を明示したケース
    mgr.notifyEvent('periodic', null, race);
    const e1 = await mgr.flushQueue();
    assert.equal(e1.emotion, 'surprised');
    assert.equal(e1.emotionSource, 'ai');

    // 2. AI 応答で emotion が欠落したケース（race_finish -> excited フォールバック）
    now += 2000;
    mockPayload = { text: '見事トップでチェッカーフラッグばい！', excitement: 'climax' };
    mgr.notifyEvent('race_finish', { racerName: '糸島トゥクトゥク (YOU)', rank: 1 }, race);
    const e2 = await mgr.flushQueue();
    assert.equal(e2.emotion, 'excited');
    assert.equal(e2.emotionSource, 'fallback');

    // 3. AI 応答で emotion が不正値かつ順位急落のケース（rank_change 1->4 -> surprised フォールバック）
    now += 2000;
    mockPayload = { text: 'うわーっ、一気に抜かれてしもうたばい！', excitement: 'high', emotion: 'panic_invalid' };
    mgr.notifyEvent('rank_change', { fromRank: 1, toRank: 4 }, race);
    const e3 = await mgr.flushQueue();
    assert.equal(e3.emotion, 'surprised');
    assert.equal(e3.emotionSource, 'fallback');
  });
});

describe('実況ブース(v3): 感情ステートマシン遷移・遅延連動・neutral復帰', () => {
  it('neutral -> excited -> surprised -> release後 neutral へ滑らかに遷移し、コメンテーターは遅れて追従する', () => {
    const annEmo = new EmotionState({ rate: 6.5, delaySec: 0 });
    const comEmo = new EmotionState({ rate: 4.5, delaySec: 0.35 });

    assert.equal(annEmo.dominant(), 'neutral');
    assert.equal(comEmo.dominant(), 'neutral');

    annEmo.trigger('excited');
    comEmo.trigger('excited');

    // 0.2秒時点: アナウンサーは既に excited 優勢、コメンテーターはまだ delay 中で neutral 優勢
    for (let i = 0; i < 4; i++) {
      annEmo.update(0.05);
      comEmo.update(0.05);
    }
    assert.equal(annEmo.dominant(), 'excited');
    assert.equal(comEmo.dominant(), 'neutral', 'コメンテーターは delaySec の間まだ反応前の neutral を維持する');

    // さらに 0.8秒経過: 2人とも excited に収束し、重み合計は ≈ 1
    for (let i = 0; i < 16; i++) {
      annEmo.update(0.05);
      comEmo.update(0.05);
    }
    assert.equal(annEmo.dominant(), 'excited');
    assert.equal(comEmo.dominant(), 'excited');
    assert.ok(annEmo.weights.excited > 0.95);
    assert.ok(comEmo.weights.excited > 0.85);
    const sumWeights = annEmo.weights.neutral + annEmo.weights.excited + annEmo.weights.surprised;
    assert.ok(Math.abs(sumWeights - 1) < 1e-6);

    // surprised へ遷移
    annEmo.trigger('surprised');
    comEmo.trigger('surprised');
    for (let i = 0; i < 24; i++) {
      annEmo.update(0.05);
      comEmo.update(0.05);
    }
    assert.equal(annEmo.dominant(), 'surprised');
    assert.equal(comEmo.dominant(), 'surprised');

    // セリフ終了 release 後は neutral に戻る
    annEmo.release(0.3);
    comEmo.release(0.6);
    for (let i = 0; i < 36; i++) {
      annEmo.update(0.05);
      comEmo.update(0.05);
    }
    assert.equal(annEmo.dominant(), 'neutral');
    assert.equal(comEmo.dominant(), 'neutral');
    assert.ok(annEmo.weights.neutral > 0.95);
    assert.ok(comEmo.weights.neutral > 0.9);
  });
});

describe('実況ブース(v3): 瞬きスケジューラ＆口パク＆字幕表示時間', () => {
  it('瞬き間隔が 2.4〜4.5 秒の範囲に入り、まぶたが約 120ms 閉じ、2人のタイミングがずれる', () => {
    const rngA = makeSeededRng(101);
    const rngC = makeSeededRng(202);
    const blinkA = new BlinkScheduler({ rng: rngA, initialOffset: 0 });
    const blinkC = new BlinkScheduler({ rng: rngC, initialOffset: 1.4 });

    let simultaneousClosedFrames = 0;
    let totalFrames = 0;
    let currentCloseFramesA = 0;
    const measuredDurationsA = [];

    const dt = 0.02; // 20ms刻み（120ms = 約6フレーム）
    for (let step = 0; step < 1500; step++) {
      const cA = blinkA.update(dt);
      const cC = blinkC.update(dt);
      totalFrames += 1;

      if (cA > 0) {
        currentCloseFramesA += 1;
      } else if (currentCloseFramesA > 0) {
        measuredDurationsA.push(currentCloseFramesA * dt);
        currentCloseFramesA = 0;
      }

      if (cA > 0.5 && cC > 0.5) {
        simultaneousClosedFrames += 1;
      }
    }

    assert.ok(blinkA.blinkCount >= 6, `30秒間で複数回瞬きすること (actual=${blinkA.blinkCount})`);
    assert.ok(blinkC.blinkCount >= 6, `コメンテーターも複数回瞬きすること (actual=${blinkC.blinkCount})`);
    for (const iv of blinkA.intervals) {
      assert.ok(iv >= 2.4 && iv <= 4.5, `瞬き間隔が2.4〜4.5秒内であること: ${iv}`);
    }
    for (const dur of measuredDurationsA) {
      assert.ok(dur >= 0.08 && dur <= 0.16, `まぶた閉鎖時間が約120msであること: ${dur}s`);
    }
    assert.ok(simultaneousClosedFrames < totalFrames * 0.01, '2人の瞬きが常時同期しないこと');
  });

  it('口パクはセリフ再生中に音節リズムで開閉し、終了後は閉じ、字幕時間は文字数に応じて伸びる', () => {
    const mouth = new MouthDriver({ rng: makeSeededRng(7) });
    const samples = [];
    for (let i = 0; i < 60; i++) {
      samples.push(mouth.update(0.03, true, 0));
    }
    const maxOpen = Math.max(...samples);
    const minOpen = Math.min(...samples.slice(5));
    assert.ok(mouth.syllables >= 4, '複数音節で開閉すること');
    assert.ok(maxOpen > 0.45 && minOpen < 0.35, '開きっぱなしではなく音節リズムで上下すること');

    for (let i = 0; i < 20; i++) {
      mouth.update(0.03, false, 0);
    }
    assert.ok(mouth.open < 0.01, '発話終了後は口が閉じること');

    const shortMs = estimateDisplayMs('短い実況ばい！');
    const longMs = estimateDisplayMs('うわーっ！二見ヶ浦の海風を切って糸島トゥクトゥクが一気にトップへ躍り出たばい！このまま逃げ切れるか！？');
    assert.ok(longMs > shortMs, `長文ほど表示時間が伸びること (${shortMs}ms < ${longMs}ms)`);
  });
});

describe('実況ブース(v3): Three.js ボクセル3D人型2人体制とプロシージャル動作', () => {
  it('静止画・動画素材を参照せず、BoxGeometry と肩・肘 Group 階層の2人（大柄お兄さん＋眼鏡おじさん）を構築して動かす', () => {
    // 禁止事項チェック: 生成済み静止画・動画クリップを参照していないこと
    const boothSrc = fs.readFileSync(path.join(__dirname, '../public/js/booth.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.equal(/commentator-.*\.(?:webp|png|mp4|webm)|media-generation-/i.test(boothSrc + htmlSrc), false);

    const subtitleEl = createMockSubtitleEl();
    const booth = new BoothWipe({ subtitleEl, rng: makeSeededRng(99) });
    booth.setEnabled(true);

    // 2人のボクセル人型構造の検証
    assert.ok(booth.announcer && booth.commentator);
    assert.ok(booth.announcer.root.scale.x > booth.commentator.root.scale.x, 'アナウンサーは大柄な体格であること');
    assert.ok(booth.announcer.extras.boom instanceof THREE.Group, 'アナウンサーにヘッドセットのマイクブームがあること');
    assert.ok(booth.pen instanceof THREE.Group, 'コメンテーターにペンがあること');

    for (const p of [booth.announcer, booth.commentator]) {
      assert.ok(p.head instanceof THREE.Group);
      assert.ok(p.torso instanceof THREE.Group);
      assert.equal(p.arms.length, 2, '両腕を持つこと');
      for (const arm of p.arms) {
        assert.ok(arm.sh instanceof THREE.Group, '肩関節が Group であること');
        assert.ok(arm.el instanceof THREE.Group, '肘関節が Group であること');
        assert.equal(arm.el.parent, arm.sh, '肩 -> 肘の Group 階層であること');
      }
      assert.equal(p.eyes.length, 2, '両目とまぶたを持つこと');
      let boxCount = 0;
      p.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.geometry instanceof THREE.BoxGeometry) boxCount += 1;
      });
      assert.ok(boxCount >= 18, `BoxGeometry を積んだボクセル人型であること (${boxCount} boxes)`);
    }

    // 1. 待機状態（呼吸・瞬き）
    const ySamples = [];
    for (let i = 0; i < 100; i++) {
      booth.update(0.05);
      ySamples.push(booth.announcer.torso.position.y);
    }
    assert.ok(Math.max(...ySamples) > 0.01 && Math.min(...ySamples) < -0.01, '待機中に約0.25Hzの呼吸で胴体が上下すること');
    assert.ok(booth.getDebugState().announcer.blinks >= 1, '待機中に瞬きが発生すること');

    // 2. excited セリフ再生（字幕表示・口パク・両腕振り上げ・前のめり）
    const excitedLine = 'きたばい！二見ヶ浦を抜けて糸島トゥクトゥクが堂々のトップ浮上たい！';
    booth.onCommentary({ text: excitedLine, emotion: 'excited', eventType: 'rank_change', emotionSource: 'ai' });
    assert.equal(subtitleEl.textContent, excitedLine);
    assert.equal(subtitleEl.classList.contains('on'), true);

    for (let i = 0; i < 20; i++) booth.update(0.05);
    const dbgEx = booth.getDebugState();
    assert.equal(dbgEx.speaking, true);
    assert.ok(dbgEx.announcer.syllables >= 3, 'アナウンサーが口パクしていること');
    assert.ok(booth.announcer.body.rotation.x > 0.1, 'excited でアナウンサーが前のめりになること');
    assert.ok(booth.announcer.arms[0].sh.rotation.x < -2.0, 'excited でアナウンサーが両腕を振り上げること');
    assert.ok(booth.commentator.body.rotation.x > 0.05, 'excited でコメンテーターも身を乗り出すこと');

    // 3. surprised 状態（身を引く・コメンテーター眼鏡の奥で目を見開く＋頭を振る）
    booth.forceEmotion('surprised');
    booth.speech.until = -1; // 非発話の驚き表情も確認
    const headYaws = [];
    for (let i = 0; i < 20; i++) {
      booth.update(0.05);
      headYaws.push(booth.commentator.head.rotation.y);
    }
    assert.ok(booth.announcer.body.rotation.x < -0.05, 'surprised でアナウンサーが身を引くこと');
    assert.ok(booth.commentator.body.rotation.x < -0.05, 'surprised でコメンテーターも身を引くこと');
    assert.ok(booth.announcer.mouth.scale.y > 3.5, 'surprised でアナウンサーが口を大きく開けること');
    assert.ok(booth.C.eyeScale > 1.35, `surprised でコメンテーターが目を見開くこと (eyeScale=${booth.C.eyeScale})`);
    assert.ok(Math.max(...headYaws) - Math.min(...headYaws) > 0.15, 'surprised でコメンテーターが頭を振ること');

    // 4. オフ切替時はワイプ非表示＆更新停止、HTML上の「実況」ボタン・ワイプ要素の存在確認
    const frameEl = { style: { display: '' } };
    booth.frameEl = frameEl;
    booth.setEnabled(false);
    assert.equal(booth.enabled, false);
    assert.equal(frameEl.style.display, 'none', 'オフ時はワイプ枠自体を非表示にすること');
    assert.equal(subtitleEl.classList.contains('on'), false, 'オフ時は字幕も消去すること');
    const tBefore = booth.t;
    booth.update(1.0);
    assert.equal(booth.t, tBefore, 'オフ時はアニメーション更新も停止すること');

    assert.ok(htmlSrc.includes('id="hud-btn-commentary"') && htmlSrc.includes('実況'), 'HUDに「実況」ラベル付きボタンが存在すること');
    assert.ok(htmlSrc.includes('id="booth-frame"') && htmlSrc.includes('id="booth-canvas"') && htmlSrc.includes('id="booth-subtitle"'));
  });
});
