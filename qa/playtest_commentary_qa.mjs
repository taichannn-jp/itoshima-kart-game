/**
 * Real-Play Headless Chrome QA for AI_COMMENTARY (糸島カート AI実況機能)
 *
 * 単一3Dワールド起動で全項目を一気通貫検証:
 *  1. デフォルト（ディスク上の空 config.js）: API呼び出し0回・定型文代用なし・小さな状態表示で静かに停止・APIキー入力欄なし
 *  2. モックGemini API（429→gemini-2.5-flash-lite フォールバック含む）:
 *     実入力スタート＆走行で糸島弁サンプル実況を受信・オーバーレイ表示・古い行フェード・プロンプト内容検証
 *  3. 3モード切替（HUDボタン＆ポーズ設定モーダル）＆ localStorage 永続化:
 *     text -> voice（日本語音声読み上げ＆最大2件キュー・古い行破棄）-> off（非表示＆API呼び出し0回）
 *  4. モバイル画面幅 (390x700) でのオーバーレイ・コントロール崩れ無し確認
 *  5. 実プレイ中フレームタイム分布 (p50/p95/p99)・FPS・DrawCall 実測、コンソールエラー0件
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
const SHOT_DIR = path.join(ROOT, 'qa', 'screenshots_commentary');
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

async function waitUntil(page, predicateFn, { timeoutMs = 45000, intervalMs = 300, label = 'condition' } = {}) {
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
  try {
    const dbg = await page.evaluate(() => {
      const c = window.__game.commentary;
      return { state: window.__game.race.state, mode: c.getMode(), active: c.active, paused: c.paused, inFlight: c.inFlight, queue: c.pendingQueue.map((e) => e.type), calls: c.callsThisRace, staleDropped: c.staleDropped, fails: c.consecutiveFailures, status: c.getStatusInfo(), apiCalls: window.__qaApiCalls.length };
    });
    console.error('[waitUntil debug]', JSON.stringify(dbg));
  } catch {}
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
    window.__qaApiCalls = [];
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

    const samples = [
      { text: 'うわーっ！二見ヶ浦の海風を切って、糸島トゥクトゥクがロケットスタート決めたばい！', excitement: 'high' },
      { text: 'またいちの塩で一気に加速たい！いとゴン号にぐんぐん迫りよるやけん、目が離せんばい！', excitement: 'high' },
      { text: 'よかよか！サンセットロードに向けてトップ争いが激しかなってきたばい！', excitement: 'normal' },
      { text: 'すごかー！華麗なコーナリングでライバルを振り切りよるたい！このまま逃げ切れるか！？', excitement: 'climax' },
    ];
    let okIdx = 0;

    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('generativelanguage.googleapis.com')) {
        const parsedBody = init?.body ? JSON.parse(init.body) : null;
        window.__qaApiCalls.push({ url, body: parsedBody });

        // 初回のみ gemini-2.5-flash で 429 を返し、モデル切替チェーン (gemini-2.5-flash-lite) を実検証
        if (okIdx === 0 && url.includes('gemini-2.5-flash:')) {
          return {
            ok: false,
            status: 429,
            async json() {
              return { error: { code: 429, message: 'Mock 429 rate limit' } };
            },
          };
        }

        const sample = samples[okIdx % samples.length];
        okIdx += 1;
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [{ content: { parts: [{ text: JSON.stringify(sample) }] } }],
            };
          },
        };
      }
      return origFetch(input, init);
    };
  });
}

const { server, port } = await startStaticServer();
const baseUrl = `http://127.0.0.1:${port}/`;
console.log(`[QA-COMMENTARY] Static server started on ${baseUrl}`);

const browser = await puppeteer.launch({
  executablePath: '/home/hatch/workspace/rec-tools/chrome-linux64/chrome',
  headless: 'new',
  args: [
    '--no-sandbox',
    '--window-size=800,450',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    '--mute-audio',
    '--lang=ja-JP',
    '--disable-features=Translate,TranslateUI',
  ],
});

const consoleErrors = [];
const report = { consoleErrors, noKeyCheck: {}, mockApiCheck: {}, mobileCheck: {}, perf: {} };

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 800, height: 450, deviceScaleFactor: 1 });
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
  // 1. デフォルト（空APIキー config.js）での安全な停止確認・APIキー入力欄なし確認
  // =========================================================================
  console.log('[QA-COMMENTARY] Step 1: Booting game & checking default empty-key behavior...');
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitUntil(page, () => Boolean(window.__game), { timeoutMs: 120000, label: 'window.__game' });
  await sleep(600);

  const hasApiKeyInput = await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('input')];
    return inputs.some((el) => /text|password/i.test(el.type) || /key/i.test(el.id + el.name + el.placeholder));
  });

  // 実キー入力（Enter）でレーススタート
  await page.keyboard.press('Enter');
  await waitUntil(page, () => document.getElementById('hud')?.style.display === 'block', { timeoutMs: 15000, label: 'HUD visible' });
  await page.keyboard.down('KeyW');
  await sleep(1200);
  await page.keyboard.up('KeyW');

  await page.screenshot({ path: path.join(SHOT_DIR, '01_no_key_silent_stop.png') });
  report.noKeyCheck = await page.evaluate(() => {
    const commBtn = document.getElementById('hud-btn-commentary').getBoundingClientRect();
    const rankBadge = document.getElementById('rank-badge').getBoundingClientRect();
    const topBar = document.getElementById('top-bar').getBoundingClientRect();
    const feedWrap = document.getElementById('commentary-feed-wrap').getBoundingClientRect();
    const rectsOverlap = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    const commBtnOverlap = rectsOverlap(commBtn, rankBadge) || rectsOverlap(commBtn, topBar) || rectsOverlap(commBtn, feedWrap);
    return {
      statusText: document.getElementById('commentary-status-text')?.textContent,
      statusAttr: document.getElementById('commentary-status-pill')?.dataset.status,
      feedLinesCount: document.querySelectorAll('#commentary-lines .comm-line').length,
      apiCallsCount: window.__qaApiCalls.length,
      raceState: window.__game?.race?.state,
      commBtnRect: { left: Math.round(commBtn.left), top: Math.round(commBtn.top), bottom: Math.round(commBtn.bottom) },
      commBtnOverlap,
    };
  });
  report.noKeyCheck.hasApiKeyInput = hasApiKeyInput;
  console.log('[QA-COMMENTARY] Step 1 done:', JSON.stringify(report.noKeyCheck));

  // =========================================================================
  // 2. モックGemini API: 糸島弁実況・フィード表示・モード切替・読み上げキュー
  // =========================================================================
  console.log('[QA-COMMENTARY] Step 2: Enabling mock key & running Itoshima-ben commentary...');
  await page.evaluate(() => {
    const c = window.__game.commentary;
    c.apiKeyOverride = 'QA_MOCK_KEY_FOR_HEADLESS_TEST';
    c.backoffMs = [0, 0, 0];
    c.minCallIntervalMs = 700;
    c.staleEventMs = 60000; // SwiftShader の低FPSでイベントが陳腐化扱いにならないよう延長
    window.__game.restartRace();
    window.__game.race.countdownTimer = 0.01;
  });

  await page.keyboard.down('KeyW');

  // 1件目（ロケットスタート＋429→gemini-2.5-flash-lite フォールバック）
  await waitUntil(
    page,
    () => document.querySelectorAll('#commentary-lines .comm-line').length >= 1,
    { timeoutMs: 30000, label: '1st commentary line' }
  );
  const firstConnectedModel = await page.evaluate(() => window.__game.commentary.getStatusInfo().model);

  // 2件目（実キー ShiftLeft を次フレームで消費されるまで押下保持してまたいちの塩アイテム使用）
  await sleep(900);
  await page.evaluate(() => {
    const r = window.__game.race;
    r.player.item = 'salt';
    r.player.itemRolling = false;
  });
  await page.keyboard.down('ShiftLeft');
  await waitUntil(page, () => window.__game.race.player.item === null, { timeoutMs: 15000, label: 'ShiftLeft consumed item' });
  await page.keyboard.up('ShiftLeft');
  await waitUntil(
    page,
    () => document.querySelectorAll('#commentary-lines .comm-line').length >= 2,
    { timeoutMs: 25000, label: '2nd commentary line' }
  );

  // 3件目（周回完了イベントで古い行のフェード表示を確認）
  await sleep(900);
  await page.evaluate(() => {
    window.__game.commentary.notifyEvent('lap_complete', {
      racerName: window.__game.race.player.name,
      isPlayer: true,
      lap: 1,
      totalLaps: 3,
      isFinalLap: false,
    }, window.__game.race);
  });
  await waitUntil(
    page,
    () => document.querySelectorAll('#commentary-lines .comm-line').length >= 3,
    { timeoutMs: 25000, label: '3rd commentary line' }
  );
  await sleep(250);
  await page.screenshot({ path: path.join(SHOT_DIR, '02_text_mode_itoshima_feed.png') });

  const textModeSnap = await page.evaluate(() => {
    const lines = [...document.querySelectorAll('#commentary-lines .comm-line')].map((el) => ({
      text: el.textContent,
      className: el.className,
    }));
    const firstCall = window.__qaApiCalls[0];
    const sysText = firstCall?.body?.systemInstruction?.parts?.[0]?.text || '';
    const userText = firstCall?.body?.contents?.[0]?.parts?.[0]?.text || '';
    return {
      mode: window.__game.commentary.getMode(),
      statusAttr: document.getElementById('commentary-status-pill')?.dataset.status,
      statusText: document.getElementById('commentary-status-text')?.textContent,
      connectedModel: window.__game.commentary.getStatusInfo().model,
      lines,
      sysHasItoshimaBen: sysText.includes('糸島弁'),
      userHasRaceState: userText.includes('standings') && userText.includes('speed'),
      spokenInTextMode: window.__qaSpeechLog.spoken.length,
    };
  });
  textModeSnap.firstConnectedModel = firstConnectedModel;

  // 実プレイ走行中のフレームタイム分布を実測
  const perfStats = await page.evaluate(async () => {
    const deltas = [];
    let prev = performance.now();
    const start = prev;
    await new Promise((resolve) => {
      function tick(now) {
        deltas.push(now - prev);
        prev = now;
        if (deltas.length >= 10 || now - start >= 3000) resolve();
        else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
    const sorted = [...deltas].sort((a, b) => a - b);
    const pct = (p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] * 10) / 10;
    const totalSec = deltas.reduce((a, b) => a + b, 0) / 1000;
    const r = window.__game.renderer;
    return {
      samples: deltas.length,
      fps: totalSec > 0 ? Math.round((deltas.length / totalSec) * 10) / 10 : 0,
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      p99Ms: pct(0.99),
      maxMs: Math.round(sorted[sorted.length - 1] * 10) / 10,
      drawCalls: r.info.render.calls,
      triangles: r.info.render.triangles,
    };
  });
  report.perf = perfStats;

  await page.keyboard.up('KeyW');

  // --- HUDボタンを実クリックして「テキスト＋音声」モードへ切替 ---
  await page.click('#hud-btn-commentary');
  await sleep(900);
  await page.evaluate(() => {
    window.__game.commentary.notifyEvent('rank_change', { fromRank: 3, toRank: 1 }, window.__game.race);
  });
  await waitUntil(page, () => window.__qaSpeechLog.spoken.length >= 1, { timeoutMs: 25000, label: 'speech spoken' });
  await sleep(200);
  await page.screenshot({ path: path.join(SHOT_DIR, '03_voice_mode_hud.png') });

  const voiceModeSnap = await page.evaluate(() => {
    // 再生中に3件連続投入してキュー最大2件・古い行破棄を検証
    const sq = window.__game.commentary.speech;
    sq.enqueue('待機1（古い行）');
    sq.enqueue('待機2（残る）');
    sq.enqueue('待機3（最新）');
    return {
      mode: window.__game.commentary.getMode(),
      savedMode: localStorage.getItem('itoshima_commentary_mode'),
      hudBtnText: document.getElementById('hud-btn-commentary')?.textContent,
      spoken: window.__qaSpeechLog.spoken,
      speechQueue: sq.getQueue(),
      droppedCount: sq.droppedCount,
    };
  });

  // --- Escapeキーでポーズ設定モーダルを開き、450px高でのスクロール＆再開ボタン到達・3択トグルを確認 ---
  await page.keyboard.press('Escape');
  await waitUntil(page, () => document.getElementById('pause-modal')?.classList.contains('open'), { timeoutMs: 15000, label: 'pause modal open' });
  await sleep(200);

  // 450px高でポーズカードを下端までスクロールし、AI実況トグルと再開ボタンがビューポート内に届くことを検証
  const pauseModalSnap = await page.evaluate(() => {
    const card = document.querySelector('#pause-modal .pause-card');
    const cs = getComputedStyle(card);
    const beforeScrollTop = card.scrollTop;
    const clientHeight = card.clientHeight;
    const scrollHeight = card.scrollHeight;
    card.scrollTop = card.scrollHeight;
    const afterScrollTop = card.scrollTop;
    const cardRect = card.getBoundingClientRect();
    const modesRect = document.getElementById('pause-comm-modes').getBoundingClientRect();
    const resumeRect = document.getElementById('pause-resume-btn').getBoundingClientRect();
    return {
      viewportHeight: window.innerHeight,
      overflowY: cs.overflowY,
      maxHeightCss: cs.maxHeight,
      clientHeight,
      scrollHeight,
      isScrollableAt450: scrollHeight > clientHeight && afterScrollTop > beforeScrollTop,
      afterScrollTop: Math.round(afterScrollTop),
      cardFitsViewport: cardRect.top >= 0 && cardRect.bottom <= window.innerHeight,
      commModesInView: modesRect.top >= cardRect.top && modesRect.bottom <= cardRect.bottom && modesRect.bottom <= window.innerHeight,
      resumeBtnInView: resumeRect.top >= cardRect.top && resumeRect.bottom <= cardRect.bottom && resumeRect.bottom <= window.innerHeight,
      resumeBtnRect: { top: Math.round(resumeRect.top), bottom: Math.round(resumeRect.bottom) },
      modeButtonsCount: document.querySelectorAll('#pause-comm-modes .comm-mode-btn').length,
      activeModeBtn: document.querySelector('#pause-comm-modes .comm-mode-btn.active')?.dataset.commMode,
      statusText: document.getElementById('pause-comm-status')?.textContent,
    };
  });
  await sleep(150);
  await page.screenshot({ path: path.join(SHOT_DIR, '04_pause_settings_modal.png') });

  // --- ポーズ設定から「オフ」を実クリックし、スクロール到達した再開ボタンを実クリックして復帰 ---
  await page.click('#pause-comm-modes .comm-mode-btn[data-comm-mode="off"]');
  await sleep(150);
  await page.click('#pause-resume-btn');
  await waitUntil(page, () => !document.getElementById('pause-modal')?.classList.contains('open'), { timeoutMs: 10000, label: 'pause modal closed via resume btn' });
  await sleep(200);

  const apiCallsBeforeOff = await page.evaluate(() => window.__qaApiCalls.length);
  await page.evaluate(() => {
    window.__game.commentary.notifyEvent('item_use', { racerName: '糸島トゥクトゥク (YOU)', isPlayer: true, item: 'milk' }, window.__game.race);
    window.__game.commentary.notifyEvent('race_finish', { racerName: '糸島トゥクトゥク (YOU)', isPlayer: true, rank: 1 }, window.__game.race);
  });
  await sleep(1100);
  await page.screenshot({ path: path.join(SHOT_DIR, '05_off_mode_hidden.png') });

  const offModeSnap = await page.evaluate((beforeCount) => ({
    mode: window.__game.commentary.getMode(),
    savedMode: localStorage.getItem('itoshima_commentary_mode'),
    feedHidden: document.getElementById('commentary-feed-wrap')?.classList.contains('comm-hidden'),
    apiCallsAfterOff: window.__qaApiCalls.length,
    additionalCallsWhileOff: window.__qaApiCalls.length - beforeCount,
    speechCancelled: window.__qaSpeechLog.cancelled,
  }), apiCallsBeforeOff);

  report.mockApiCheck = { textModeSnap, voiceModeSnap, pauseModalSnap, offModeSnap };

  // =========================================================================
  // 3. モバイル画面幅 (390x700) での実況HUDレイアウト検証（isMobile切替リロードを避け実レース継続のまま幅変更）
  // =========================================================================
  console.log('[QA-COMMENTARY] Step 3: Checking mobile viewport layout (390x700)...');
  await page.setViewport({ width: 390, height: 700, deviceScaleFactor: 1 });
  await sleep(200);
  await page.click('#hud-btn-commentary'); // off -> text へ実クリック復帰
  await sleep(400);
  await page.screenshot({ path: path.join(SHOT_DIR, '06_mobile_commentary_hud.png') });

  report.mobileCheck = await page.evaluate(() => {
    const feedRect = document.getElementById('commentary-feed-wrap').getBoundingClientRect();
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      feedRight: Math.round(feedRect.right),
      feedWidth: Math.round(feedRect.width),
      feedLines: document.querySelectorAll('#commentary-lines .comm-line').length,
    };
  });
  await page.close();

  // =========================================================================
  // 厳格アサーション
  // =========================================================================
  if (consoleErrors.length > 0) {
    throw new Error(`Console errors detected: ${JSON.stringify(consoleErrors)}`);
  }
  if (report.noKeyCheck.hasApiKeyInput) {
    throw new Error('API key input field must NOT exist in the game!');
  }
  if (report.noKeyCheck.commBtnOverlap) {
    throw new Error(`Commentary HUD button overlap detected: ${JSON.stringify(report.noKeyCheck)}`);
  }
  if (report.noKeyCheck.apiCallsCount !== 0 || report.noKeyCheck.feedLinesCount !== 0 || report.noKeyCheck.statusAttr !== 'no_key') {
    throw new Error(`Empty-key silent stop check failed: ${JSON.stringify(report.noKeyCheck)}`);
  }
  if (!textModeSnap.sysHasItoshimaBen || !textModeSnap.userHasRaceState) {
    throw new Error(`Prompt content check failed: ${JSON.stringify(textModeSnap)}`);
  }
  if (textModeSnap.firstConnectedModel !== 'gemini-2.5-flash-lite' || textModeSnap.lines.length < 3) {
    throw new Error(`Text mode feed / fallback check failed: ${JSON.stringify(textModeSnap)}`);
  }
  if (textModeSnap.spokenInTextMode !== 0) {
    throw new Error('Text-only mode must NOT call speechSynthesis');
  }
  if (voiceModeSnap.mode !== 'voice' || voiceModeSnap.savedMode !== 'voice' || voiceModeSnap.spoken.length < 1) {
    throw new Error(`Voice mode check failed: ${JSON.stringify(voiceModeSnap)}`);
  }
  if (voiceModeSnap.spoken[0].lang !== 'ja-JP' || voiceModeSnap.speechQueue.length !== 2 || voiceModeSnap.droppedCount < 1) {
    throw new Error(`Speech queue max-2 / ja-JP check failed: ${JSON.stringify(voiceModeSnap)}`);
  }
  if (
    pauseModalSnap.modeButtonsCount !== 3 ||
    pauseModalSnap.activeModeBtn !== 'voice' ||
    pauseModalSnap.overflowY !== 'auto' ||
    !pauseModalSnap.isScrollableAt450 ||
    !pauseModalSnap.cardFitsViewport ||
    !pauseModalSnap.commModesInView ||
    !pauseModalSnap.resumeBtnInView
  ) {
    throw new Error(`Pause modal 450px scroll / resume check failed: ${JSON.stringify(pauseModalSnap)}`);
  }
  if (!offModeSnap.feedHidden || offModeSnap.additionalCallsWhileOff !== 0 || offModeSnap.savedMode !== 'off') {
    throw new Error(`Off mode check failed: ${JSON.stringify(offModeSnap)}`);
  }
  if (report.mobileCheck.scrollWidth > 390 || report.mobileCheck.feedRight > 390) {
    throw new Error(`Mobile layout overflow detected: ${JSON.stringify(report.mobileCheck)}`);
  }

  fs.writeFileSync(path.join(SHOT_DIR, 'qa_commentary_report.json'), JSON.stringify(report, null, 2));
  console.log('[QA-COMMENTARY] ALL CHECKS PASSED!');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.close();
}
