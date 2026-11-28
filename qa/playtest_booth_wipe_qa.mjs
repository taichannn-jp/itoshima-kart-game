/**
 * Real-Play Headless Chrome QA for COMMENTARY_WIPE_PROMPT.md (v3)
 * Three.js ボクセル3Dキャラ2人体制「実況ブース」ワイプ検証ハーネス
 *
 * 検証項目:
 *  1. 待機状態（neutral）: 左下角丸ワイプ常時表示、大柄お兄さんアナウンサー＋眼鏡おじさんコメンテーター描画、瞬き（開眼→閉眼）確認
 *  2. excited 状態: 実キー操作でモックGemini応答(emotion:"excited")受信、口パク開閉・両腕振り上げ・前のめり・字幕バー表示確認
 *  3. surprised 状態: emotion 欠落モック応答＋被弾イベントからのフォールバック決定、身を引き目を見開くリアクション・字幕確認
 *  4. 見つけやすさ＆オフ切替: HUD「実況」ボタン巡回クリック（テキスト→音声→オフ）、ポーズメニュー同期、オフ時ワイプ非表示＆描画0＆API呼び出し0
 *  5. モバイル幅 (390x700): 横長比率維持で2人収まり、スピードメーター・ミニマップ・順位・アイテム枠と重なりゼロ
 *  6. 性能実測: 実プレイ走行中（KeyW + AI稼働）のワイプ表示時 vs 非表示時の FPS・フレームタイム分布(p50/p95/p99/max)・DrawCalls 実測
 *  7. コンソールエラー 0 件、APIキー入力欄なし、config.js キー値の変更・出力なし
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/home/hatch/workspace/rec-tools/node_modules/puppeteer');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');
const SHOT_DIR = path.join(ROOT, 'qa', 'screenshots_booth_wipe');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(page, predicateFn, { timeoutMs = 45000, intervalMs = 250, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await page.evaluate(predicateFn);
      if (ok) return true;
    } catch {
      // ignore transient eval error
    }
    await sleep(intervalMs);
  }
  throw new Error(`waitUntil timed out after ${timeoutMs}ms waiting for: ${label}`);
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlObj = new URL(req.url, 'http://127.0.0.1');
      let p = decodeURIComponent(urlObj.pathname);
      if (p === '/') p = '/index.html';
      let root = PUB;
      let rel = p;
      if (p.startsWith('/three/')) {
        root = THREE_DIR;
        rel = p.slice(6);
      }
      const file = path.normalize(path.join(root, rel));
      if (!file.startsWith(root)) {
        res.writeHead(403);
        return res.end('forbidden');
      }
      fs.readFile(file, (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end('not found');
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function installBrowserMocks(page) {
  await page.evaluateOnNewDocument(() => {
    // 初回起動時のモードを text に統一
    try {
      localStorage.setItem('itoshima_commentary_mode', 'text');
    } catch {}

    window.__qaApiCalls = [];
    window.__qaNextResponses = [];
    window.__qaSpeechLog = {
      spoken: [],
      cancelled: 0,
      pendingUtterances: [],
    };

    class MockUtterance {
      constructor(text) {
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
        this.voice = null;
        this.onend = null;
        this.onerror = null;
      }
    }
    window.SpeechSynthesisUtterance = MockUtterance;

    const mockSynth = {
      getVoices: () => [
        { name: 'English US', lang: 'en-US' },
        { name: 'Kyoko Japanese', lang: 'ja-JP' },
      ],
      resume: () => {},
      cancel: () => {
        window.__qaSpeechLog.cancelled += 1;
        window.__qaSpeechLog.pendingUtterances = [];
      },
      speak: (utter) => {
        window.__qaSpeechLog.spoken.push({
          text: utter.text,
          lang: utter.lang,
          voiceLang: utter.voice ? utter.voice.lang : null,
        });
        window.__qaSpeechLog.pendingUtterances.push(utter);
      },
    };
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: mockSynth,
    });

    const fallbackSamples = [
      {
        text: 'きたばい！二見ヶ浦の海風を切って糸島トゥクトゥクが華麗にロケットスタート決めたばい！',
        excitement: 'climax',
        emotion: 'excited',
      },
      {
        text: 'よかよか！サンセットロードへ向けていとゴン号とのトップ争いが熱かなってきたたい！',
        excitement: 'high',
        emotion: 'excited',
      },
    ];
    let sampleIdx = 0;

    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('generativelanguage.googleapis.com')) {
        // 注意: APIキーヘッダは一切記録・出力しない
        const parsedBody = init?.body ? JSON.parse(init.body) : null;
        window.__qaApiCalls.push({ url, hasSystemInstruction: Boolean(parsedBody?.systemInstruction) });

        const payload =
          window.__qaNextResponses.length > 0
            ? window.__qaNextResponses.shift()
            : fallbackSamples[sampleIdx++ % fallbackSamples.length];

        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
            };
          },
        };
      }
      return origFetch(input, init);
    };
  });
}

async function checkHudOverlaps(page) {
  return page.evaluate(() => {
    const rectOf = (id) => {
      const el = document.getElementById(id);
      if (!el) return null;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return {
        id,
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    };
    const overlap = (a, b) => {
      if (!a || !b) return false;
      return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    };

    const feedWrap = rectOf('commentary-feed-wrap');
    const boothFrame = rectOf('booth-frame');
    const boothSub = rectOf('booth-subtitle');
    const hudBtn = rectOf('hud-btn-commentary');
    const rank = rectOf('rank-badge');
    const topBar = rectOf('top-bar');
    const topCtrls = rectOf('hud-top-ctrls');
    const itemSlot = rectOf('item-slot-wrap');
    const minimap = rectOf('minimap-wrap');
    const spd = rectOf('spdwrap');
    const help = rectOf('help');

    const conflicts = [];
    for (const other of [rank, topBar, topCtrls, itemSlot, minimap, spd, help, hudBtn]) {
      if (overlap(feedWrap, other)) conflicts.push(`feedWrap<->${other.id}`);
      if (overlap(boothFrame, other)) conflicts.push(`boothFrame<->${other.id}`);
      if (overlap(boothSub, other)) conflicts.push(`boothSub<->${other.id}`);
    }
    for (const other of [rank, topBar, topCtrls, itemSlot, minimap, spd, help]) {
      if (overlap(hudBtn, other)) conflicts.push(`hudBtn<->${other.id}`);
    }

    return {
      viewport: { w: window.innerWidth, h: window.innerHeight, scrollW: document.documentElement.scrollWidth },
      rects: { feedWrap, boothFrame, boothSub, hudBtn, rank, itemSlot, minimap, spd, help },
      conflicts,
    };
  });
}

async function measureFrameDistribution(page, targetFrames = 14, maxWaitMs = 25000) {
  return page.evaluate(
    async ({ targetFrames, maxWaitMs }) => {
      // ウォームアップ 3 フレーム
      await new Promise((resolve) => {
        let w = 0;
        function warm() {
          w += 1;
          if (w >= 3) resolve();
          else requestAnimationFrame(warm);
        }
        requestAnimationFrame(warm);
      });

      const b = window.__game.booth;
      const boothFramesBefore = b.renderedFrames;
      const deltas = [];
      let prev = performance.now();
      const start = prev;

      await new Promise((resolve) => {
        function tick(now) {
          deltas.push(now - prev);
          prev = now;
          if (deltas.length >= targetFrames || now - start >= maxWaitMs) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });

      const sorted = [...deltas].sort((a, b) => a - b);
      const pct = (p) =>
        Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] * 10) / 10;
      const totalMs = deltas.reduce((a, c) => a + c, 0);
      const meanMs = deltas.length > 0 ? Math.round((totalMs / deltas.length) * 10) / 10 : 0;
      const fps = totalMs > 0 ? Math.round(((deltas.length * 1000) / totalMs) * 100) / 100 : 0;

      const mainInfo = window.__game.renderer.info.render;
      const boothInfo = b.renderer ? b.renderer.info.render : { calls: 0, triangles: 0 };

      return {
        samples: deltas.length,
        fps,
        meanMs,
        p50Ms: pct(0.5),
        p95Ms: pct(0.95),
        p99Ms: pct(0.99),
        maxMs: Math.round(sorted[sorted.length - 1] * 10) / 10,
        mainDrawCalls: mainInfo.calls,
        mainTriangles: mainInfo.triangles,
        boothDrawCalls: b.enabled ? boothInfo.calls : 0,
        boothTriangles: b.enabled ? boothInfo.triangles : 0,
        boothRenderedDelta: b.renderedFrames - boothFramesBefore,
      };
    },
    { targetFrames, maxWaitMs }
  );
}

const { server, port } = await startStaticServer();
const baseUrl = `http://127.0.0.1:${port}/`;
console.log(`[QA-BOOTH-WIPE] Static server started on ${baseUrl}`);

const browser = await puppeteer.launch({
  executablePath: '/home/hatch/workspace/rec-tools/chrome-linux64/chrome',
  headless: 'new',
  args: [
    '--no-sandbox',
    '--window-size=960,540',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    '--mute-audio',
    '--lang=ja-JP',
    '--disable-features=Translate,TranslateUI',
  ],
});

const consoleErrors = [];
const report = {
  consoleErrors,
  idleState: {},
  blinkState: {},
  excitedState: {},
  surprisedState: {},
  modeAndPauseSync: {},
  mobileLayout: {},
  fpsComparison: {},
};

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
  await installBrowserMocks(page);

  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon')) {
      console.error('[console.error]', m.text());
      consoleErrors.push(m.text());
    }
  });
  page.on('pageerror', (err) => {
    console.error('[pageerror]', String(err));
    consoleErrors.push(`[pageerror] ${String(err)}`);
  });

  // =========================================================================
  // Step 1: 起動・実キー入力レース開始・待機状態（neutral）と瞬き描画の確認
  // =========================================================================
  console.log('[QA-BOOTH-WIPE] Step 1: Booting game & entering race...');
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitUntil(page, () => Boolean(window.__game), { timeoutMs: 120000, label: 'window.__game ready' });
  await sleep(500);

  const hasApiKeyInput = await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('input')];
    return inputs.some((el) => /text|password/i.test(el.type) || /key/i.test(el.id + el.name + el.placeholder));
  });

  // 最初は待機状態（セリフ未発生の neutral 呼吸・瞬き）を撮影するため apiKeyOverride='' で開始
  await page.evaluate(() => {
    window.__game.commentary.apiKeyOverride = '';
  });

  // 実キー入力 Enter でレース開始
  await page.keyboard.press('Enter');
  await waitUntil(page, () => document.getElementById('hud')?.style.display === 'block', {
    timeoutMs: 15000,
    label: 'HUD visible',
  });
  await page.keyboard.down('KeyW');
  await waitUntil(page, () => window.__game.booth.renderedFrames >= 2, {
    timeoutMs: 20000,
    label: 'Booth initial frames rendered',
  });

  // 開眼状態の待機（neutral）を確実に撮影
  await page.evaluate(() => {
    const b = window.__game.booth;
    // 両者開眼の瞬間に揃えて1フレーム描画
    b.A.blink._blinkT = -1;
    b.A.blink._wait = 2.6;
    b.C.blink._blinkT = -1;
    b.C.blink._wait = 3.4;
    b._poseNow();
    b.renderNow();
  });
  await sleep(120);
  await page.screenshot({ path: path.join(SHOT_DIR, '01_idle_neutral_hud.png') });
  const boothEl = await page.$('#commentary-feed-wrap');
  await boothEl.screenshot({ path: path.join(SHOT_DIR, '01_wipe_closeup_idle_open.png') });

  const desktopOverlapIdle = await checkHudOverlaps(page);
  report.idleState = await page.evaluate((ov) => {
    const b = window.__game.booth;
    const frameCs = getComputedStyle(document.getElementById('booth-frame'));
    return {
      boothDebug: b.getDebugState(),
      borderRadius: frameCs.borderRadius,
      hudBtnText: document.getElementById('hud-btn-commentary')?.textContent,
      subtitleVisible: document.getElementById('booth-subtitle')?.classList.contains('on'),
      overlaps: ov,
    };
  }, desktopOverlapIdle);
  report.idleState.hasApiKeyInput = hasApiKeyInput;

  // 待機中のプロシージャル瞬き（まぶた閉鎖 ≈ 120ms のピーク）を進める＆撮影
  report.blinkState = await page.evaluate(() => {
    const b = window.__game.booth;
    let stepped = 0;
    let hitBlink = false;
    while (stepped < 120) {
      b.update(0.04);
      stepped += 1;
      if (b.A.blink.isBlinking() && b.A.person.eyes[0].lid.scale.y > 0.85) {
        hitBlink = true;
        break;
      }
    }
    b.renderNow();
    return {
      steppedFrames: stepped,
      hitBlink,
      lidScaleA: Math.round(b.A.person.eyes[0].lid.scale.y * 1000) / 1000,
      lashVisibleA: b.A.person.eyes[0].lash.visible,
      blinksA: b.A.blink.blinkCount,
      blinkingC: b.C.blink.isBlinking(),
    };
  });
  await sleep(100);
  await boothEl.screenshot({ path: path.join(SHOT_DIR, '02_wipe_closeup_idle_blink.png') });
  console.log('[QA-BOOTH-WIPE] Step 1 (Idle + Blink) done:', JSON.stringify(report.blinkState));

  // =========================================================================
  // Step 2: excited 状態（モックAPI応答 emotion:"excited" + 口パク + 両腕振り上げ + 字幕）
  // =========================================================================
  console.log('[QA-BOOTH-WIPE] Step 2: Triggering excited commentary & mouth-flap...');
  await page.evaluate(() => {
    const c = window.__game.commentary;
    c.apiKeyOverride = 'QA_MOCK_KEY_WIPE';
    c.backoffMs = [0, 0, 0];
    c.minCallIntervalMs = 500;
    c.staleEventMs = 60000;
    window.__qaNextResponses.push({
      text: 'きたばい！またいちの塩ダッシュで糸島トゥクトゥクが一気にトップ争いへ躍り出たたい！',
      excitement: 'climax',
      emotion: 'excited',
    });
    window.__game.restartRace();
    window.__game.race.countdownTimer = 0.01;
    window.__game.race.player.item = 'salt';
    window.__game.race.player.itemRolling = false;
  });

  // 実キー ShiftLeft でアイテム使用 -> excited 実況発火
  await page.keyboard.down('ShiftLeft');
  await waitUntil(
    page,
    () =>
      document.getElementById('booth-subtitle')?.classList.contains('on') &&
      window.__game.booth.lastEmotion === 'excited',
    { timeoutMs: 25000, label: 'excited subtitle & emotion active' }
  );
  await page.keyboard.up('ShiftLeft');

  // 感情遷移完了＋口パク開口フェーズで撮影
  report.excitedState = await page.evaluate(() => {
    const b = window.__game.booth;
    b.A.blink._blinkT = -1;
    b.A.blink._wait = 3.0;
    b.C.blink._blinkT = -1;
    b.C.blink._wait = 3.5;
    for (let i = 0; i < 18; i++) b.update(0.04);
    // 音節リズムで口が大きく開いた瞬間まで最大15ステップ進める
    for (let i = 0; i < 15 && b.A.mouth.open < 0.5; i++) b.update(0.03);
    b.renderNow();
    return {
      subtitleText: document.getElementById('booth-subtitle')?.textContent,
      subtitleEmotion: document.getElementById('booth-subtitle')?.dataset.emotion,
      emotionSource: b.lastEmotionSource,
      announcerMouthOpen: Math.round(b.A.mouth.open * 1000) / 1000,
      announcerSyllables: b.A.mouth.syllables,
      announcerArmShoulderX: Math.round(b.announcer.arms[0].sh.rotation.x * 100) / 100,
      announcerLean: Math.round(b.announcer.body.rotation.x * 1000) / 1000,
      commentatorLean: Math.round(b.commentator.body.rotation.x * 1000) / 1000,
      weightsA: b.A.emo.weights,
      weightsC: b.C.emo.weights,
    };
  });
  const desktopOverlapExcited = await checkHudOverlaps(page);
  report.excitedState.overlaps = desktopOverlapExcited;
  await sleep(120);
  await page.screenshot({ path: path.join(SHOT_DIR, '03_excited_speaking_hud.png') });
  await boothEl.screenshot({ path: path.join(SHOT_DIR, '03_wipe_closeup_excited_open_mouth.png') });

  // 口パクの閉口フェーズも撮影（音節リズムで開閉している視覚証拠）
  report.excitedState.mouthClosedPhase = await page.evaluate(() => {
    const b = window.__game.booth;
    for (let i = 0; i < 20 && b.A.mouth.open > 0.18; i++) b.update(0.025);
    b.renderNow();
    return { announcerMouthOpen: Math.round(b.A.mouth.open * 1000) / 1000 };
  });
  await sleep(80);
  await boothEl.screenshot({ path: path.join(SHOT_DIR, '03b_wipe_closeup_excited_closed_mouth.png') });

  // =========================================================================
  // Step 3: surprised 状態（emotion 欠落時のイベントフォールバック検証）
  // =========================================================================
  console.log('[QA-BOOTH-WIPE] Step 3: Triggering crash/hit with missing emotion -> surprised fallback...');
  await sleep(650);
  await page.evaluate(() => {
    // AI応答からあえて emotion フィールドを欠落させ、crash イベントからの surprised フォールバックを実地検証
    window.__qaNextResponses.push({
      text: 'うわーっ！二見ヶ浦の夫婦岩ブロックに激突してまさかの大スピンばい！きつかー！',
      excitement: 'high',
    });
    window.__game.race.emitEvent('crash', {
      targetId: window.__game.race.player.id,
      targetName: window.__game.race.player.name,
      targetIsPlayer: true,
      source: 'meoto',
    });
  });

  await waitUntil(
    page,
    () =>
      window.__game.booth.lastEmotion === 'surprised' &&
      document.getElementById('booth-subtitle')?.dataset.emotion === 'surprised',
    { timeoutMs: 25000, label: 'surprised fallback emotion active' }
  );

  report.surprisedState = await page.evaluate(() => {
    const b = window.__game.booth;
    b.A.blink._blinkT = -1;
    b.A.blink._wait = 3.0;
    b.C.blink._blinkT = -1;
    b.C.blink._wait = 3.5;
    for (let i = 0; i < 20; i++) b.update(0.04);
    b.renderNow();
    return {
      subtitleText: document.getElementById('booth-subtitle')?.textContent,
      subtitleEmotion: document.getElementById('booth-subtitle')?.dataset.emotion,
      emotionSource: b.lastEmotionSource,
      announcerLean: Math.round(b.announcer.body.rotation.x * 1000) / 1000,
      commentatorLean: Math.round(b.commentator.body.rotation.x * 1000) / 1000,
      commentatorEyeScale: Math.round(b.C.eyeScale * 1000) / 1000,
      announcerMouthScaleY: Math.round(b.announcer.mouth.scale.y * 100) / 100,
      weightsA: b.A.emo.weights,
      weightsC: b.C.emo.weights,
    };
  });
  await sleep(120);
  await page.screenshot({ path: path.join(SHOT_DIR, '04_surprised_reaction_hud.png') });
  await boothEl.screenshot({ path: path.join(SHOT_DIR, '04_wipe_closeup_surprised.png') });

  // =========================================================================
  // Step 4: FPS 比較実測（実プレイ走行中: ワイプ表示時 vs ワイプ非表示時）
  // =========================================================================
  console.log('[QA-BOOTH-WIPE] Step 4: Measuring real-play FPS & frame-time (Wipe ON vs Wipe OFF)...');
  const perfWipeOn = await measureFrameDistribution(page, 14, 25000);

  // HUD ボタンを2回実クリックして text -> voice -> off へ切り替えながら同期＆音声確認
  await page.keyboard.up('KeyW');
  await page.click('#hud-btn-commentary'); // text -> voice
  await sleep(600);
  await page.evaluate(() => {
    window.__qaNextResponses.push({
      text: 'ここからは音声モードでも糸島弁で熱く実況していくばい！',
      excitement: 'high',
      emotion: 'excited',
    });
    window.__game.commentary.notifyEvent('rank_change', { fromRank: 3, toRank: 1 }, window.__game.race);
  });
  await waitUntil(page, () => window.__qaSpeechLog.spoken.length >= 1, {
    timeoutMs: 20000,
    label: 'voice mode speech triggered',
  });

  // ポーズメニューを開いて HUD トグルとの同期を確認
  await page.keyboard.press('Escape');
  await waitUntil(page, () => document.getElementById('pause-modal')?.classList.contains('open'), {
    timeoutMs: 10000,
    label: 'pause modal open',
  });
  const pauseSyncedMode = await page.evaluate(
    () => document.querySelector('#pause-comm-modes .comm-mode-btn.active')?.dataset.commMode
  );
  await page.evaluate(() => {
    const card = document.querySelector('#pause-modal .pause-card');
    card.scrollTop = card.scrollHeight;
  });
  await sleep(120);
  await page.click('#pause-resume-btn');
  await waitUntil(page, () => !document.getElementById('pause-modal')?.classList.contains('open'), {
    timeoutMs: 10000,
    label: 'pause modal closed',
  });

  // HUD ボタンをもう1回実クリックして voice -> off へ切替
  await page.click('#hud-btn-commentary'); // voice -> off
  await sleep(200);
  const apiBeforeOff = await page.evaluate(() => window.__qaApiCalls.length);
  const boothFramesBeforeOff = await page.evaluate(() => window.__game.booth.renderedFrames);

  // 同じく KeyW で実プレイ走行しながらワイプ非表示時の FPS・フレームタイム分布を実測
  await page.keyboard.down('KeyW');
  await page.evaluate(() => {
    window.__game.commentary.notifyEvent('race_finish', { racerName: '糸島トゥクトゥク (YOU)', rank: 1 }, window.__game.race);
  });
  const perfWipeOff = await measureFrameDistribution(page, 14, 25000);
  await page.keyboard.up('KeyW');

  await page.screenshot({ path: path.join(SHOT_DIR, '05_off_mode_no_wipe.png') });
  report.modeAndPauseSync = await page.evaluate(
    ({ apiBeforeOff, boothFramesBeforeOff, pauseSyncedMode }) => {
      const frame = document.getElementById('booth-frame');
      const wrap = document.getElementById('commentary-feed-wrap');
      return {
        pauseSyncedModeAfterHudClick: pauseSyncedMode,
        hudBtnTextInOff: document.getElementById('hud-btn-commentary')?.textContent,
        modeInOff: window.__game.commentary.getMode(),
        boothEnabledInOff: window.__game.booth.enabled,
        boothDisplayCss: frame?.style.display,
        wrapHiddenClass: wrap?.classList.contains('comm-hidden'),
        additionalApiCallsInOff: window.__qaApiCalls.length - apiBeforeOff,
        additionalBoothRendersInOff: window.__game.booth.renderedFrames - boothFramesBeforeOff,
        spokenCountInVoice: window.__qaSpeechLog.spoken.length,
      };
    },
    { apiBeforeOff, boothFramesBeforeOff, pauseSyncedMode }
  );

  report.fpsComparison = {
    wipeOn: perfWipeOn,
    wipeOff: perfWipeOff,
    fpsDelta: Math.round((perfWipeOn.fps - perfWipeOff.fps) * 100) / 100,
    p50DeltaMs: Math.round((perfWipeOn.p50Ms - perfWipeOff.p50Ms) * 10) / 10,
  };
  console.log('[QA-BOOTH-WIPE] Step 4 (FPS + Off Mode) done:', JSON.stringify(report.fpsComparison));

  // =========================================================================
  // Step 5: モバイル幅 390px でのワイプ縮小・横長比率・重なりゼロ検証
  // =========================================================================
  console.log('[QA-BOOTH-WIPE] Step 5: Checking mobile viewport 390x700...');
  await page.setViewport({ width: 390, height: 700, deviceScaleFactor: 1 });
  await sleep(250);
  // HUD ボタン実クリックで off -> text へ復帰
  await page.click('#hud-btn-commentary');
  await sleep(600);
  await page.evaluate(() => {
    window.__qaNextResponses.push({
      text: 'スマホ画面でも実況ブースの2人がバッチリ応援しよるばい！',
      excitement: 'high',
      emotion: 'excited',
    });
    window.__game.commentary.notifyEvent('lap_complete', {
      racerName: window.__game.race.player.name,
      isPlayer: true,
      lap: 2,
      totalLaps: 3,
      isFinalLap: true,
    }, window.__game.race);
  });
  await waitUntil(
    page,
    () =>
      document.getElementById('booth-subtitle')?.classList.contains('on') &&
      window.__game.booth.lastW > 0 &&
      window.__game.booth.lastW < 220,
    { timeoutMs: 25000, label: 'mobile booth resized & subtitle shown' }
  );
  await page.evaluate(() => {
    const b = window.__game.booth;
    for (let i = 0; i < 12; i++) b.update(0.04);
    b.renderNow();
  });
  await sleep(150);
  await page.screenshot({ path: path.join(SHOT_DIR, '06_mobile_390_wipe_hud.png') });
  const mobileBoothEl = await page.$('#commentary-feed-wrap');
  await mobileBoothEl.screenshot({ path: path.join(SHOT_DIR, '06_wipe_closeup_mobile.png') });

  const mobileOverlaps = await checkHudOverlaps(page);
  report.mobileLayout = {
    overlaps: mobileOverlaps,
    aspectRatio:
      mobileOverlaps.rects.boothFrame
        ? Math.round((mobileOverlaps.rects.boothFrame.width / mobileOverlaps.rects.boothFrame.height) * 100) / 100
        : 0,
    hudBtnText: await page.evaluate(() => document.getElementById('hud-btn-commentary')?.textContent),
  };

  await page.close();

  // =========================================================================
  // 厳格アサーション
  // =========================================================================
  if (consoleErrors.length > 0) {
    throw new Error(`Console errors detected: ${JSON.stringify(consoleErrors)}`);
  }
  if (report.idleState.hasApiKeyInput) {
    throw new Error('API key input field must NOT exist!');
  }
  if (!report.idleState.boothDebug.ok || report.idleState.boothDebug.renderedFrames < 2) {
    throw new Error(`Booth WebGL wipe failed to render: ${JSON.stringify(report.idleState)}`);
  }
  if (report.idleState.overlaps.conflicts.length > 0) {
    throw new Error(`Desktop idle HUD overlap: ${JSON.stringify(report.idleState.overlaps)}`);
  }
  if (!report.blinkState.hitBlink || !report.blinkState.lashVisibleA) {
    throw new Error(`Blink verification failed: ${JSON.stringify(report.blinkState)}`);
  }
  if (
    report.excitedState.subtitleEmotion !== 'excited' ||
    report.excitedState.emotionSource !== 'ai' ||
    report.excitedState.announcerMouthOpen < 0.35 ||
    report.excitedState.announcerArmShoulderX > -1.8 ||
    report.excitedState.overlaps.conflicts.length > 0
  ) {
    throw new Error(`Excited state verification failed: ${JSON.stringify(report.excitedState)}`);
  }
  if (
    report.surprisedState.subtitleEmotion !== 'surprised' ||
    report.surprisedState.emotionSource !== 'fallback' ||
    report.surprisedState.commentatorEyeScale < 1.35 ||
    report.surprisedState.announcerLean >= 0
  ) {
    throw new Error(`Surprised fallback verification failed: ${JSON.stringify(report.surprisedState)}`);
  }
  if (
    report.modeAndPauseSync.pauseSyncedModeAfterHudClick !== 'voice' ||
    report.modeAndPauseSync.modeInOff !== 'off' ||
    report.modeAndPauseSync.boothEnabledInOff !== false ||
    !report.modeAndPauseSync.wrapHiddenClass ||
    report.modeAndPauseSync.additionalApiCallsInOff !== 0 ||
    report.modeAndPauseSync.additionalBoothRendersInOff !== 0
  ) {
    throw new Error(`Off mode / sync verification failed: ${JSON.stringify(report.modeAndPauseSync)}`);
  }
  if (
    report.mobileLayout.overlaps.viewport.scrollW > 390 ||
    report.mobileLayout.overlaps.conflicts.length > 0 ||
    report.mobileLayout.aspectRatio < 1.5
  ) {
    throw new Error(`Mobile 390px layout verification failed: ${JSON.stringify(report.mobileLayout)}`);
  }

  fs.writeFileSync(path.join(SHOT_DIR, 'qa_booth_wipe_report.json'), JSON.stringify(report, null, 2));
  console.log('[QA-BOOTH-WIPE] ALL CHECKS PASSED!');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.close();
}
