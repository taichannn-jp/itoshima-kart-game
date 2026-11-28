// AI実況機能（public/js/commentary.js & public/js/config.js）の単体・統合テスト
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { GEMINI_API_KEY, GEMINI_MODEL } from '../public/js/config.js';
import {
  COMMENTARY_MODES,
  STORAGE_KEY_COMMENTARY_MODE,
  buildRaceSnapshot,
  buildSystemPrompt,
  buildUserPrompt,
  callGeminiJson,
  SpeechQueue,
  CommentaryManager,
  findNearestSpot,
  getSpeedBand,
} from '../public/js/commentary.js';
import { RaceManager } from '../public/js/race.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createMemoryStorage(initial = {}) {
  const map = { ...initial };
  return {
    getItem: (k) => (k in map ? map[k] : null),
    setItem: (k, v) => { map[k] = String(v); },
    removeItem: (k) => { delete map[k]; },
    _data: map,
  };
}

function createMockRace(overrides = {}) {
  const racers = [
    { id: 'ai1', name: 'いとゴン号', isAI: true, rank: 1, lap: 1, totalProgress: 2150, speed: 27, x: 65, z: -1050 },
    {
      id: 'p1',
      name: '糸島トゥクトゥク (YOU)',
      isAI: false,
      rank: 2,
      lap: 1,
      totalProgress: 2130,
      speed: 26,
      x: 60,
      z: -1055,
      boostTimer: 0,
      invincibleTimer: 0,
      giantTimer: 0,
      yamakasaTimer: 0,
      porkTimer: 0,
      spinTimer: 0,
      squashTimer: 0,
      charcoalSlowTimer: 0,
      isOffCourse: false,
      item: 'salt',
      itemRolling: false,
    },
    { id: 'ai2', name: '岐志カキ小屋号', isAI: true, rank: 3, lap: 1, totalProgress: 2110, speed: 25, x: 55, z: -1060 },
    { id: 'ai3', name: '糸島あまおう号', isAI: true, rank: 4, lap: 1, totalProgress: 2040, speed: 24, x: 20, z: -1040 },
    { id: 'ai4', name: '波多江快速号', isAI: true, rank: 5, lap: 1, totalProgress: 1990, speed: 24, x: -10, z: -1040 },
    { id: 'ai5', name: '雷山マスター号', isAI: true, rank: 6, lap: 1, totalProgress: 1920, speed: 23, x: -50, z: -1040 },
  ];
  return {
    state: 'RACING',
    currentCourseId: 'peninsula',
    course: { id: 'peninsula', name: '糸島半島一周GP' },
    totalLaps: 3,
    raceTime: 42.6,
    playerInkTimer: 0,
    isWrongWay: false,
    racers,
    player: racers[1],
    ...overrides,
  };
}

function makeOkGeminiResponse(payloadObj) {
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
      };
    },
  };
}

describe('AI実況: 設定・セキュリティ要件', () => {
  it('config.js は文字列型のAPIキー設定とモデル名をエクスポートする（キー値は出力しない）', () => {
    assert.equal(typeof GEMINI_API_KEY, 'string');
    assert.equal(typeof GEMINI_MODEL, 'string');
    assert.ok(GEMINI_MODEL.length > 0);
  });

  it('index.html にAPIキー入力欄が存在しない', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.equal(/api[\s_-]*key/i.test(html), false, 'APIキー関連の文言や入力欄がHTMLに含まれてはいけません');
    assert.equal(/<input[^>]+type=["'](?:text|password)["']/i.test(html), false, 'テキスト/パスワード入力欄がHTMLに存在してはいけません');
  });
});

describe('AI実況: レース状態スナップショット整形', () => {
  it('順位・全走者順序・周回・速度帯・近接ライバル・実在スポット・直近アイテム・経過時間をコンパクトJSONで返す', () => {
    const race = createMockRace();
    const recentItems = [
      { racerName: '糸島トゥクトゥク (YOU)', item: 'salt', isPlayer: true },
      { racerName: 'いとゴン号', item: 'oyster', isPlayer: false },
    ];
    const snap = buildRaceSnapshot(race, { type: 'item_use', detail: 'またいちの塩を使用' }, recentItems);

    assert.equal(snap.course, '糸島半島一周GP');
    assert.equal(snap.t, 42.6);
    assert.equal(snap.lap, '2/3');
    assert.equal(snap.rank, 2);
    assert.equal(snap.totalRacers, 6);
    assert.equal(snap.standings.length, 6);
    assert.deepEqual(
      snap.standings.map((s) => s.r),
      [1, 2, 3, 4, 5, 6]
    );
    assert.equal(snap.standings[1].you, true);
    assert.ok(snap.speed.includes('km/h'));
    assert.ok(snap.speed.includes('高速'));
    assert.equal(snap.nearby.length, 2); // いとゴン号(+20m前) と 岐志カキ小屋号(-20m後)
    assert.equal(snap.nearby[0].m, 20);
    assert.equal(snap.spot, '二見ヶ浦 夫婦岩');
    assert.equal(snap.items.length, 2);
    assert.equal(snap.items[0].item, 'またいちの塩（ダッシュ）');
    assert.equal(snap.event.type, 'item_use');

    const serialized = JSON.stringify(snap);
    assert.ok(serialized.length < 900, `スナップショットJSONはコンパクトであること (${serialized.length} chars)`);
  });

  it('速度帯と最寄りスポットの判定が正しく機能する', () => {
    assert.equal(getSpeedBand(0).band, '停止');
    assert.equal(getSpeedBand(15).band, '中速');
    assert.equal(getSpeedBand(36).band, '超高速(ブースト)');
    const spot = findNearestSpot(60, -1060);
    assert.equal(spot.id, 'futami');
    assert.equal(findNearestSpot(99999, 99999), null);
  });
});

describe('AI実況: プロンプト要件（糸島弁＋レース状態＋履歴）', () => {
  it('システムプロンプトに糸島弁・自然な語尾・聞き取りやすさ・1〜2文・実在スポット・JSON形式が含まれる', () => {
    const sys = buildSystemPrompt();
    assert.ok(sys.includes('糸島弁'), '糸島弁の明記が必須');
    assert.ok(sys.includes('福岡') || sys.includes('筑前'), '福岡・筑前系方言の明記が必須');
    assert.ok(sys.includes('ばい') && sys.includes('たい') && sys.includes('やけん'), '語尾の例示が必須');
    assert.ok(sys.includes('聞き取りやすさ'), '聞き取りやすさ優先の指示が必須');
    assert.ok(sys.includes('1〜2文'), '短い1〜2文の指示が必須');
    assert.ok(sys.includes('二見ヶ浦') && sys.includes('サンセットロード'), '糸島実在スポットの言及指示が必須');
    assert.ok(sys.includes('JSON'), 'JSON形式出力の指示が必須');
  });

  it('ユーザープロンプトにレース状態スナップショットと直近実況履歴が含まれる', () => {
    const snap = buildRaceSnapshot(createMockRace(), { type: 'periodic' }, []);
    const userPrompt = buildUserPrompt(snap, [
      { text: '二見ヶ浦を快走しよるばい！' },
      { text: 'いとゴン号との差がぐんぐん縮まっとるたい！' },
    ]);
    const parsed = JSON.parse(userPrompt);
    assert.equal(parsed.state.course, '糸島半島一周GP');
    assert.equal(parsed.state.rank, 2);
    assert.equal(parsed.state.spot, '二見ヶ浦 夫婦岩');
    assert.deepEqual(parsed.recentCommentary, [
      '二見ヶ浦を快走しよるばい！',
      'いとゴン号との差がぐんぐん縮まっとるたい！',
    ]);
  });
});

describe('AI実況: モード切替・localStorage永続化・オフ時API呼び出し0回', () => {
  it('3モードを切り替え・保存・復元でき、オフ時はAPIを一切呼ばない', async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls += 1;
      return makeOkGeminiResponse({ text: 'ここは呼ばれんばい！', excitement: 'normal' });
    };

    let now = 10000;
    const mgr = new CommentaryManager({
      storage,
      apiKey: 'TEST_KEY_1234',
      fetchImpl: mockFetch,
      nowFn: () => now,
      minCallIntervalMs: 6000,
    });

    assert.equal(mgr.getMode(), COMMENTARY_MODES.TEXT);
    mgr.setMode(COMMENTARY_MODES.VOICE);
    assert.equal(storage.getItem(STORAGE_KEY_COMMENTARY_MODE), 'voice');

    // 新規インスタンスで保存モードが復元される
    const mgr2 = new CommentaryManager({ storage, apiKey: 'TEST_KEY_1234', fetchImpl: mockFetch });
    assert.equal(mgr2.getMode(), COMMENTARY_MODES.VOICE);

    // オフに切替
    mgr.setMode(COMMENTARY_MODES.OFF);
    assert.equal(storage.getItem(STORAGE_KEY_COMMENTARY_MODE), 'off');
    assert.equal(mgr.getStatusInfo().status, 'off');

    const race = createMockRace();
    mgr.startRace(race);
    mgr.notifyEvent('race_start', { rocketStart: true }, race);
    mgr.notifyEvent('item_use', { racerId: 'p1', racerName: '糸島トゥクトゥク (YOU)', isPlayer: true, item: 'salt' }, race);
    mgr.notifyEvent('race_finish', { racerId: 'p1', racerName: '糸島トゥクトゥク (YOU)', isPlayer: true, rank: 1 }, race);
    for (let i = 0; i < 12; i++) {
      now += 2000;
      mgr.update(2.0, race);
    }
    await mgr.flushQueue();

    assert.equal(fetchCalls, 0, 'オフモード時はAPI呼び出しが0回であること');
    assert.equal(mgr.getFeed().length, 0);
  });
});

describe('AI実況: レート制御・イベント優先キュー・上限・重複抑制', () => {
  it('最小間隔(7秒)を守り、待機中は高優先度イベントを先に送信し、1レース上限を超えない', async () => {
    const sentEvents = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const userObj = JSON.parse(body.contents[0].parts[0].text);
      sentEvents.push(userObj.state.event.type);
      return makeOkGeminiResponse({
        text: `イベント ${userObj.state.event.type} が熱いばい！`,
        excitement: 'high',
      });
    };

    let now = 10000;
    const mgr = new CommentaryManager({
      storage: createMemoryStorage(),
      apiKey: 'TEST_KEY_1234',
      fetchImpl: mockFetch,
      nowFn: () => now,
      minCallIntervalMs: 7000,
      maxCallsPerRace: 3,
      duplicateSuppressMs: 15000,
    });

    const race = createMockRace();
    mgr.startRace(race);

    // 1回目: race_start は初回なので即送信
    mgr.notifyEvent('race_start', { rocketStart: false }, race);
    const e1 = await mgr.flushQueue();
    assert.ok(e1);
    assert.deepEqual(sentEvents, ['race_start']);

    // 3秒後（最小間隔7秒未満）に低優先(periodic)と高優先(item_hit)を積んでも呼ばれない
    now += 3000;
    mgr.notifyEvent('periodic', null, race);
    mgr.notifyEvent('item_hit', { targetId: 'p1', targetName: '糸島トゥクトゥク (YOU)', targetIsPlayer: true, source: 'oyster' }, race);
    const blocked = await mgr.flushQueue();
    assert.equal(blocked, null, '最小間隔未満ではAPIを呼ばない');
    assert.equal(sentEvents.length, 1);

    // さらに4.5秒後（前回から7.5秒経過）: periodic ではなく優先度の高い item_hit が選ばれる！
    now += 4500;
    const e2 = await mgr.flushQueue();
    assert.ok(e2);
    assert.deepEqual(sentEvents, ['race_start', 'item_hit']);

    // さらに7.5秒後: race_finish を積むと periodic より先に選ばれ、上限3回に到達
    now += 7500;
    mgr.notifyEvent('race_finish', { racerName: '糸島トゥクトゥク (YOU)', rank: 1 }, race);
    const e3 = await mgr.flushQueue();
    assert.ok(e3);
    assert.deepEqual(sentEvents, ['race_start', 'item_hit', 'race_finish']);

    // さらに10秒後にイベントを積んでも 1レース上限(3回)で止まる
    now += 10000;
    mgr.notifyEvent('item_use', { racerName: 'いとゴン号', item: 'salt', isPlayer: false }, race);
    const overLimit = await mgr.flushQueue();
    assert.equal(overLimit, null);
    assert.equal(sentEvents.length, 3);
    assert.equal(mgr.getStatusInfo().status, 'limit_reached');
  });

  it('似た状況の定期スナップショットを重複抑制する', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      return makeOkGeminiResponse({ text: `快走中ばい(${calls})`, excitement: 'normal' });
    };

    let now = 20000;
    const mgr = new CommentaryManager({
      storage: createMemoryStorage(),
      apiKey: 'TEST_KEY_1234',
      fetchImpl: mockFetch,
      nowFn: () => now,
      minCallIntervalMs: 6000,
      duplicateSuppressMs: 18000,
    });

    const race = createMockRace();
    mgr.startRace(race);

    mgr.notifyEvent('periodic', null, race);
    assert.ok(await mgr.flushQueue());
    assert.equal(calls, 1);

    // 7秒後（最小間隔は経過）でも同じ状況の periodic は重複抑制される
    now += 7000;
    mgr.notifyEvent('periodic', null, race);
    assert.equal(await mgr.flushQueue(), null);
    assert.equal(calls, 1);

    // 順位が変われば別状況として通る
    now += 7000;
    race.player.rank = 1;
    mgr.notifyEvent('periodic', null, race);
    assert.ok(await mgr.flushQueue());
    assert.equal(calls, 2);
  });
});

describe('AI実況: Geminiモデル切替チェーン＆失敗時に定型文で代用しない', () => {
  it('429時にリトライ＋モデル切替チェーンでフォールバック成功する', async () => {
    const calledUrls = [];
    const mockFetch = async (url, init) => {
      calledUrls.push({ url, body: JSON.parse(init.body) });
      if (url.includes('gemini-3.5-flash:')) {
        return { ok: false, status: 429, async json() { return { error: { code: 429 } }; } };
      }
      return makeOkGeminiResponse({ text: '二見ヶ浦を抜けてトップ浮上ばい！', excitement: 'high' });
    };

    let usedModel = '';
    const res = await callGeminiJson({
      apiKey: 'TEST_KEY_1234',
      model: 'gemini-3.5-flash',
      systemPrompt: buildSystemPrompt(),
      userPrompt: '{"test":true}',
      fetchImpl: mockFetch,
      backoffMs: [0, 0, 0],
      onModelUsed: (m) => { usedModel = m; },
    });

    assert.equal(res.text, '二見ヶ浦を抜けてトップ浮上ばい！');
    assert.equal(usedModel, 'gemini-2.5-flash-lite');
    // gemini-3.5-flash が2回（初回+リトライ）、続いて gemini-2.5-flash-lite で成功
    assert.equal(calledUrls.length, 3);
    assert.equal(calledUrls[0].body.generationConfig.thinkingConfig.thinkingBudget, 0);
  });

  it('APIキー未設定・接続失敗時は静かに停止し、定型文で代用しない', async () => {
    // 1. キー未設定
    const noKeyMgr = new CommentaryManager({
      storage: createMemoryStorage(),
      apiKey: '',
      fetchImpl: async () => { throw new Error('should not call fetch'); },
    });
    const race = createMockRace();
    noKeyMgr.startRace(race);
    noKeyMgr.notifyEvent('race_start', {}, race);
    const r1 = await noKeyMgr.flushQueue();
    assert.equal(r1, null);
    assert.equal(noKeyMgr.getFeed().length, 0, 'キー未設定時に定型文を追加してはいけない');
    assert.equal(noKeyMgr.getStatusInfo().status, 'no_key');

    // 2. サーバーエラーで接続不能
    const failMgr = new CommentaryManager({
      storage: createMemoryStorage(),
      apiKey: 'TEST_KEY_SECRET',
      fetchImpl: async () => ({ ok: false, status: 503, async json() { return {}; } }),
      backoffMs: [0, 0, 0],
      maxConsecutiveFailures: 1,
    });
    failMgr.startRace(race);
    failMgr.notifyEvent('race_start', {}, race);
    const r2 = await failMgr.flushQueue();
    assert.equal(r2, null);
    assert.equal(failMgr.getFeed().length, 0, '接続失敗時に定型文で代用してはいけない');
    assert.equal(failMgr.getStatusInfo().status, 'disconnected');
    assert.equal(failMgr.getStatusInfo().lastError.includes('TEST_KEY_SECRET'), false, 'エラー表示にAPIキーを含めない');
  });
});

describe('AI実況: 音声読み上げキュー（最大2件・古い行破棄・日本語ボイス）', () => {
  it('アンロック後に読み上げ、最大2件を超えると古い待機行を捨てる', () => {
    const spoken = [];
    const fakeSynth = {
      cancelled: 0,
      getVoices: () => [
        { name: 'English', lang: 'en-US' },
        { name: 'Japanese', lang: 'ja-JP' },
      ],
      speak(u) { spoken.push(u); },
      cancel() { this.cancelled += 1; },
      resume() {},
    };
    class FakeUtterance {
      constructor(text) { this.text = text; }
    }

    const sq = new SpeechQueue({ synth: fakeSynth, UtteranceCtor: FakeUtterance, maxQueue: 2 });

    // アンロック前は読み上げない（自動再生ポリシー対策）
    assert.equal(sq.enqueue('アンロック前'), false);
    assert.equal(spoken.length, 0);

    // ユーザー操作起点でアンロック
    sq.unlock();
    assert.equal(sq.enqueue('1件目の実況ばい'), true);
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].lang, 'ja-JP');
    assert.equal(spoken[0].voice.lang, 'ja-JP');

    // 再生中に3件追加 -> キュー上限2件なので最も古い待機行('2件目')が捨てられ、'3件目','4件目'が残る
    sq.enqueue('2件目の実況たい');
    sq.enqueue('3件目の実況ばい');
    sq.enqueue('4件目の実況やけん');
    assert.deepEqual(sq.getQueue(), ['3件目の実況ばい', '4件目の実況やけん']);
    assert.equal(sq.droppedCount, 1);

    // 1件目終了で3件目→4件目の順に再生される
    spoken[0].onend();
    assert.equal(spoken[1].text, '3件目の実況ばい');
    spoken[1].onend();
    assert.equal(spoken[2].text, '4件目の実況やけん');
  });
});

describe('AI実況: RaceManager イベント連携', () => {
  it('RaceManager のスタート・アイテム使用・被弾・周回イベントが通知される', () => {
    // 簡易Canvasモック（RaceManager初期化用）
    if (!globalThis.document) {
      globalThis.document = {
        createElement: () => ({
          width: 256,
          height: 256,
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
        }),
      };
    }

    const scene = new THREE.Scene();
    const race = new RaceManager(scene, null, 'peninsula');
    const received = [];
    race.onRaceEvent = (type, detail) => received.push({ type, detail });

    // カウントダウン終了 -> race_start
    race.countdownTimer = 0.01;
    race.updateCountdown(0.05, { KeyW: true });
    assert.ok(received.some((e) => e.type === 'race_start' && e.detail.rocketStart === true));

    // アイテム使用 -> item_use
    race.player.item = 'salt';
    race.player.itemRolling = false;
    race.useItem(race.player, false);
    assert.ok(received.some((e) => e.type === 'item_use' && e.detail.item === 'salt'));

    // 被弾 -> item_hit
    race.player.invincibleTimer = 0;
    race.player.yamakasaTimer = 0;
    race.player.giantTimer = 0;
    race.hitRacer(race.player, 'oyster', race.racers[1]);
    assert.ok(received.some((e) => e.type === 'item_hit' && e.detail.source === 'oyster'));
  });
});
