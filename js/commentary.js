// 糸島トゥクトゥク カートグランプリ AI実況モジュール（糸島弁・Gemini JSON・3モード切替）
// DOM非依存の純粋ロジック（Node単体テストおよびブラウザ双方で動作）
import { GEMINI_API_KEY, GEMINI_MODEL } from './config.js';
import { SPOTS } from './geo.js';
import { resolveEmotion, fallbackEmotionForEvent } from './booth_logic.js';

export const COMMENTARY_MODES = Object.freeze({
  TEXT: 'text',
  VOICE: 'voice',
  OFF: 'off',
});

export const VALID_MODES = Object.freeze([
  COMMENTARY_MODES.TEXT,
  COMMENTARY_MODES.VOICE,
  COMMENTARY_MODES.OFF,
]);

export const STORAGE_KEY_COMMENTARY_MODE = 'itoshima_commentary_mode';

export const DEFAULT_GEMINI_MODEL = GEMINI_MODEL || 'gemini-3.5-flash';
export const DEFAULT_MODEL_CHAIN = [
  'gemini-3.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];
export const DEFAULT_RETRY_BACKOFF_MS = 1000;
export const DEFAULT_SWITCH_BACKOFF_MS = 2000;

export const DEFAULT_SNAPSHOT_INTERVAL_SEC = 5.0;
export const DEFAULT_MIN_CALL_INTERVAL_MS = 7000;
export const DEFAULT_MAX_CALLS_PER_RACE = 24;
export const DEFAULT_DUPLICATE_SUPPRESS_MS = 15000;
export const DEFAULT_MAX_CONSECUTIVE_FAILURES = 2;
export const DEFAULT_MAX_SPEECH_QUEUE = 2;
export const DEFAULT_MAX_FEED_ITEMS = 6;

export const ITEM_LABELS_JA = Object.freeze({
  egg: 'つまんでごらんの卵',
  oyster: '糸島牡蠣の殻',
  salt: 'またいちの塩（ダッシュ）',
  bream: '糸島天然真鯛（無敵）',
  milk: '糸島物語の牛乳（巨大化）',
  yamakasa: '前原の山笠（神輿突進）',
  amaou: '糸島あまおう（苺スリップ）',
  squid: '玄界灘のイカ（イカ墨）',
  pork: '糸島豚（突進タックル）',
  charcoal: '牡蠣小屋の炭火',
  meoto: '夫婦岩ブロック',
  vege: '伊都菜彩の野菜（回復加速）',
});

export const EVENT_PRIORITIES = Object.freeze({
  race_finish: 100,
  crash: 88,
  final_lap: 86,
  item_hit: 85,
  big_rank_change: 84,
  lap_complete: 76,
  rank_change: 70,
  item_use: 62,
  race_start: 58,
  periodic: 20,
});

export const COMMENTARY_RESPONSE_SCHEMA = Object.freeze({
  type: 'OBJECT',
  properties: {
    text: { type: 'STRING' },
    excitement: { type: 'STRING', enum: ['normal', 'high', 'climax'] },
    emotion: { type: 'STRING', enum: ['neutral', 'excited', 'surprised'] },
  },
  required: ['text'],
});

let lastSuccessfulModel = '';

export function getLastUsedModel() {
  return lastSuccessfulModel;
}

export function getAiConfig() {
  const apiKey = String(GEMINI_API_KEY || '').trim();
  const model = String(GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  return {
    apiKey,
    model,
    hasKey: apiKey.length > 0,
  };
}

export function redactSecret(text, secret) {
  const str = String(text || '');
  if (!secret || secret.length < 4) return str;
  return str.split(secret).join('[REDACTED]');
}

export function extractJsonText(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function buildAttemptPlan(primaryModel, modelChain) {
  const orderedModels = [];
  const sourceList =
    Array.isArray(modelChain) && modelChain.length > 0
      ? modelChain
      : [primaryModel, ...DEFAULT_MODEL_CHAIN];

  for (const m of sourceList) {
    const clean = String(m || '').trim();
    if (clean && !orderedModels.includes(clean)) {
      orderedModels.push(clean);
    }
  }
  if (orderedModels.length === 0) {
    orderedModels.push(DEFAULT_GEMINI_MODEL);
  }

  // First model: initial + 1 retry. Fallback models: 1 attempt each.
  return [orderedModels[0], orderedModels[0], ...orderedModels.slice(1)];
}

function resolveWaitMs(attemptIndex, currentModel, nextModel, backoffMs) {
  if (Array.isArray(backoffMs)) {
    if (backoffMs.length === 0) return 0;
    const raw =
      attemptIndex < backoffMs.length ? backoffMs[attemptIndex] : backoffMs[backoffMs.length - 1];
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }
  return currentModel === nextModel ? DEFAULT_RETRY_BACKOFF_MS : DEFAULT_SWITCH_BACKOFF_MS;
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Gemini JSON クライアント（ピクセル市長で実績のあるリトライ＋モデル切替チェーン方式）
 * - thinkingBudget: 0 で低遅延応答
 * - responseMimeType: 'application/json'
 * - 429 / 5xx / ネットワーク障害時は自動リトライ＆モデルフォールバック
 */
export async function callGeminiJson({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  responseSchema = null,
  temperature = 0.75,
  fetchImpl = null,
  timeoutMs = 12000,
  backoffMs = null,
  modelChain = null,
  onModelUsed = null,
}) {
  const resolvedCfg = getAiConfig();
  const key = String(apiKey !== undefined ? apiKey : resolvedCfg.apiKey || '').trim();
  const mdl = String(model || resolvedCfg.model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;

  if (!key) {
    const err = new Error('NO_API_KEY');
    err.code = 'NO_API_KEY';
    err.retryable = false;
    throw err;
  }

  const fetcher = fetchImpl || globalThis.fetch;
  if (typeof fetcher !== 'function') {
    const err = new Error('fetch is not available in this runtime');
    err.retryable = false;
    throw err;
  }

  const attempts = buildAttemptPlan(mdl, modelChain);
  let lastError = null;

  for (let i = 0; i < attempts.length; i++) {
    const attemptModel = attempts[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(attemptModel)}:generateContent`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    const generationConfig = {
      responseMimeType: 'application/json',
      temperature,
      maxOutputTokens: 180,
    };
    if (!/^gemini-2\.0\b/i.test(attemptModel)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }
    if (responseSchema) {
      generationConfig.responseSchema = responseSchema;
    }

    try {
      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig,
        }),
        signal: controller ? controller.signal : undefined,
      });

      if (!response.ok) {
        const httpErr = new Error(`Gemini API HTTP ${response.status}`);
        httpErr.httpStatus = response.status;
        httpErr.retryable =
          response.status === 429 || (response.status >= 500 && response.status < 600);
        throw httpErr;
      }

      let parsed;
      try {
        const data = await response.json();
        const parts = data?.candidates?.[0]?.content?.parts;
        const text = Array.isArray(parts) ? parts.map((p) => p?.text || '').join('') : '';
        if (!text.trim()) {
          throw new Error('Empty response from Gemini API');
        }
        parsed = JSON.parse(extractJsonText(text));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Gemini API did not return a JSON object');
        }
      } catch (parseErr) {
        if (parseErr && typeof parseErr === 'object') {
          parseErr.retryable = false;
        }
        throw parseErr;
      }

      lastSuccessfulModel = attemptModel;
      if (typeof onModelUsed === 'function') {
        onModelUsed(attemptModel);
      }
      return parsed;
    } catch (err) {
      lastError = err;
      const isRetryable = typeof err?.retryable === 'boolean' ? err.retryable : true;
      const hasMoreAttempts = i < attempts.length - 1;

      if (!isRetryable || !hasMoreAttempts) {
        const msg = redactSecret(err?.message || String(err), key);
        const safeErr = new Error(msg);
        safeErr.cause = err;
        if (err?.httpStatus) safeErr.httpStatus = err.httpStatus;
        if (err?.code) safeErr.code = err.code;
        throw safeErr;
      }

      const waitMs = resolveWaitMs(i, attemptModel, attempts[i + 1], backoffMs);
      if (waitMs > 0) {
        await sleepMs(waitMs);
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const msg = redactSecret(lastError?.message || 'Gemini API error', key);
  const safeErr = new Error(msg);
  safeErr.cause = lastError;
  throw safeErr;
}

/**
 * 速度(m/s)を時速(km/h)と速度帯ラベルへ変換
 */
export function getSpeedBand(speedMs) {
  const kmh = Math.round(Math.abs(Number(speedMs) || 0) * 3.6);
  let band = '停止';
  if (kmh >= 120) band = '超高速(ブースト)';
  else if (kmh >= 85) band = '高速';
  else if (kmh >= 45) band = '中速';
  else if (kmh >= 8) band = '低速';
  return { kmh, band };
}

/**
 * プレイヤー座標から最寄りの糸島実在スポットを検出
 */
export function findNearestSpot(x, z, spots = SPOTS, maxDist = 240) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Array.isArray(spots) || spots.length === 0) {
    return null;
  }
  let best = null;
  let bestDist = maxDist;
  for (const spot of spots) {
    const d = Math.hypot((spot.x || 0) - x, (spot.z || 0) - z);
    if (d < bestDist) {
      bestDist = d;
      best = { id: spot.id, name: spot.name, distM: Math.round(d) };
    }
  }
  return best;
}

/**
 * レース状態をトークン節約向けのコンパクトJSONスナップショットに整形
 */
export function buildRaceSnapshot(race, event = null, recentItems = [], spots = SPOTS) {
  if (!race || !race.player || !Array.isArray(race.racers)) {
    return null;
  }

  const player = race.player;
  const totalLaps = Number(race.totalLaps) || 3;
  const currentLap = Math.min(totalLaps, (Number(player.lap) || 0) + 1);
  const elapsedSec = Math.round((Number(race.raceTime) || 0) * 10) / 10;

  const sorted = [...race.racers].sort((a, b) => (a.rank || 99) - (b.rank || 99));
  const leaderProg = sorted[0]?.totalProgress ?? 0;

  const standings = sorted.map((r) => ({
    r: r.rank,
    name: r.name,
    lap: Math.min(totalLaps, (r.lap || 0) + 1),
    gapM: Math.max(0, Math.round(leaderProg - (r.totalProgress || 0))),
    ...(r === player ? { you: true } : {}),
  }));

  const nearbyRivals = [];
  for (const r of sorted) {
    if (r === player) continue;
    const diffM = Math.round((r.totalProgress || 0) - (player.totalProgress || 0));
    if (Math.abs(diffM) <= 65) {
      nearbyRivals.push({
        name: r.name,
        r: r.rank,
        pos: diffM >= 0 ? '前' : '後',
        m: Math.abs(diffM),
      });
    }
  }
  nearbyRivals.sort((a, b) => a.m - b.m);

  const speed = getSpeedBand(player.speed);
  const spot = findNearestSpot(player.x, player.z, spots, 240);

  const flags = [];
  if (player.yamakasaTimer > 0) flags.push('山笠神輿突進中');
  else if (player.giantTimer > 0) flags.push('牛乳巨大化中');
  else if (player.invincibleTimer > 0) flags.push('天然真鯛無敵中');
  else if (player.porkTimer > 0) flags.push('糸島豚タックル中');
  else if (player.boostTimer > 0) flags.push('ブースト中');
  if (player.spinTimer > 0) flags.push('スピン中');
  if (player.squashTimer > 0) flags.push('ペシャンコ中');
  if (player.charcoalSlowTimer > 0) flags.push('炭火減速中');
  if (race.playerInkTimer > 0) flags.push('イカ墨視界不良');
  if (player.isOffCourse) flags.push('コース外');
  if (race.isWrongWay) flags.push('逆走中');

  const compactItems = Array.isArray(recentItems)
    ? recentItems.slice(-4).map((it) => ({
        by: it.racerName,
        item: ITEM_LABELS_JA[it.item] || it.item,
        ...(it.isPlayer ? { you: true } : {}),
      }))
    : [];

  const snapshot = {
    course: race.course?.name || race.currentCourseId || '糸島半島一周GP',
    t: elapsedSec,
    lap: `${currentLap}/${totalLaps}`,
    rank: player.rank,
    totalRacers: race.racers.length,
    speed: `${speed.kmh}km/h(${speed.band})`,
    standings,
    nearby: nearbyRivals.slice(0, 3),
    spot: spot ? spot.name : null,
    items: compactItems,
    event: event
      ? {
          type: event.type,
          ...(event.detail ? { detail: event.detail } : {}),
        }
      : { type: 'periodic' },
  };

  if (flags.length > 0) {
    snapshot.state = flags;
  }
  if (player.item && !player.itemRolling) {
    snapshot.holding = ITEM_LABELS_JA[player.item] || player.item;
  }

  return snapshot;
}

/**
 * 糸島弁・熱血レース実況アナウンサー用システムプロンプト
 */
export function buildSystemPrompt() {
  return [
    'あなたは「糸島トゥクトゥク カートグランプリ」の熱血レース実況アナウンサーです。',
    '人格と言葉遣い：糸島弁（福岡・筑前系の方言）で勢いよく実況してください。',
    '語尾の「〜ばい」「〜たい」「〜やけん」や、自然な感嘆・相づち（「うわーっ！」「よかよか！」「すごかー！」「きつかー！」「きたばい！」など）を織り交ぜます。',
    'ただしレース実況としての聞き取りやすさとテンポを最優先し、方言は味付け程度で濃くしすぎないでください（誰が聞いても意味がすぐ分かる自然な糸島弁）。',
    '実在の糸島の地名・スポット（二見ヶ浦、サンセットロード、芥屋の大門、工房とったん、白糸の滝、伊都菜彩、前原商店街、JR筑肥線踏切、九州大学伊都キャンパス、椎木講堂、可也山、雷山、牧のうどん、つまんでごらん等）が状況データ（spot や course）に含まれていれば軽く触れて臨場感を出してください。',
    '出力ルール：',
    '- 1回の実況は短い1〜2文（目安40〜90文字）。テンポ重視で冗長にしない。',
    '- プレイヤーは「糸島トゥクトゥク (YOU)」です。プレイヤーの活躍・ピンチを中心に、近いライバルや順位争いも拾う。',
    '- イベント優先度：ゴール、大きな順位変動・追い抜き、アイテムの命中やクラッシュ、ファイナルラップなど派手な出来事を、定常の状況説明より最優先で実況する。',
    '- recentCommentary（直近の実況履歴）と同じ表現・同じ話題の繰り返しを避け、毎回新鮮な切り口にする。',
    '- 実況ブースの2人（司会＝あなた、隣の解説のおじさん）のリアクションを決めるため、emotion を自分で選ぶ。判断基準：',
    '  - \"excited\"：ゴール、1位浮上・追い抜き、ファイナルラップ、ロケットスタート、アイテムでの攻撃成功など、盛り上がる／嬉しい出来事。',
    '  - \"surprised\"：クラッシュ、電車との衝突、被弾・スピン、順位の急落、思わぬ番狂わせなど、驚き・ハプニング。',
    '  - \"neutral\"：通常の状況説明、淡々とした展開。',
    '- 必ず {\"text\": \"実況文\", \"excitement\": \"normal\"|\"high\"|\"climax\", \"emotion\": \"neutral\"|\"excited\"|\"surprised\"} のJSONオブジェクトのみを返すこと。余計な説明やマークダウンは付けない。',
  ].join('\n');
}

/**
 * レース状態＋直近実況履歴からユーザープロンプトを組み立てる
 */
export function buildUserPrompt(snapshot, recentCommentary = []) {
  const payload = {
    state: snapshot,
    recentCommentary: Array.isArray(recentCommentary)
      ? recentCommentary.slice(-4).map((c) => (typeof c === 'string' ? c : c.text))
      : [],
  };
  return JSON.stringify(payload);
}

/**
 * ブラウザ音声合成（speechSynthesis）読み上げキュー管理
 * - 日本語ボイス優先
 * - 最大2件まで保持し、溢れたら古い行を捨てる
 * - ユーザー操作起点のアンロック対応
 */
export class SpeechQueue {
  constructor({
    synth = typeof globalThis !== 'undefined' && globalThis.speechSynthesis
      ? globalThis.speechSynthesis
      : null,
    UtteranceCtor = typeof globalThis !== 'undefined' && globalThis.SpeechSynthesisUtterance
      ? globalThis.SpeechSynthesisUtterance
      : null,
    maxQueue = DEFAULT_MAX_SPEECH_QUEUE,
  } = {}) {
    this.synth = synth;
    this.UtteranceCtor = UtteranceCtor;
    this.maxQueue = Math.max(1, maxQueue);
    this.queue = [];
    this.speaking = false;
    this.unlocked = false;
    this.spokenCount = 0;
    this.droppedCount = 0;
  }

  isSupported() {
    return Boolean(this.synth && typeof this.synth.speak === 'function' && this.UtteranceCtor);
  }

  unlock() {
    this.unlocked = true;
    if (!this.isSupported()) return false;
    try {
      if (typeof this.synth.getVoices === 'function') {
        this.synth.getVoices();
      }
      if (typeof this.synth.resume === 'function') {
        this.synth.resume();
      }
    } catch {
      // ignore autoplay restriction errors gracefully
    }
    return true;
  }

  pickJapaneseVoice() {
    if (!this.synth || typeof this.synth.getVoices !== 'function') return null;
    const voices = this.synth.getVoices() || [];
    if (!voices.length) return null;
    return (
      voices.find((v) => /^ja[-_]JP$/i.test(v?.lang || '')) ||
      voices.find((v) => /^ja\b/i.test(v?.lang || '')) ||
      null
    );
  }

  enqueue(text) {
    const clean = String(text || '').trim();
    if (!clean || !this.isSupported() || !this.unlocked) return false;

    this.queue.push(clean);
    while (this.queue.length > this.maxQueue) {
      this.queue.shift();
      this.droppedCount += 1;
    }

    if (!this.speaking) {
      this._speakNext();
    }
    return true;
  }

  _speakNext() {
    if (!this.isSupported() || this.queue.length === 0) {
      this.speaking = false;
      return;
    }

    const nextText = this.queue.shift();
    this.speaking = true;

    try {
      const utter = new this.UtteranceCtor(nextText);
      utter.lang = 'ja-JP';
      utter.rate = 1.15;
      utter.pitch = 1.05;
      const jaVoice = this.pickJapaneseVoice();
      if (jaVoice) utter.voice = jaVoice;

      const finish = () => {
        this.speaking = false;
        this._speakNext();
      };
      utter.onend = finish;
      utter.onerror = finish;

      this.spokenCount += 1;
      this.synth.speak(utter);
    } catch {
      this.speaking = false;
    }
  }

  clear() {
    this.queue = [];
    this.speaking = false;
    if (this.synth && typeof this.synth.cancel === 'function') {
      try {
        this.synth.cancel();
      } catch {
        // ignore
      }
    }
  }

  getQueue() {
    return [...this.queue];
  }
}

/**
 * 糸島AI実況マネージャー
 * - 3モード（text / voice / off）の切替と localStorage 永続化
 * - 定期スナップショット（約5秒）＋イベント優先キュー
 * - レート制御（最小間隔・1レース上限・類似状況重複抑制）
 * - 接続失敗時は静かに停止（定型文による代用は一切行わない）
 */
export class CommentaryManager {
  constructor(options = {}) {
    this.storage = options.storage !== undefined
      ? options.storage
      : (typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null);
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.fetchImpl = options.fetchImpl || null;
    this.apiKeyOverride = options.apiKey;
    this.modelOverride = options.model;
    this.modelChain = options.modelChain || null;
    this.backoffMs = options.backoffMs || null;
    this.timeoutMs = options.timeoutMs ?? 12000;
    this.spots = options.spots || SPOTS;

    this.snapshotIntervalSec = options.snapshotIntervalSec ?? DEFAULT_SNAPSHOT_INTERVAL_SEC;
    this.minCallIntervalMs = options.minCallIntervalMs ?? DEFAULT_MIN_CALL_INTERVAL_MS;
    this.maxCallsPerRace = options.maxCallsPerRace ?? DEFAULT_MAX_CALLS_PER_RACE;
    this.duplicateSuppressMs = options.duplicateSuppressMs ?? DEFAULT_DUPLICATE_SUPPRESS_MS;
    this.maxConsecutiveFailures = options.maxConsecutiveFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES;
    this.maxFeedItems = options.maxFeedItems ?? DEFAULT_MAX_FEED_ITEMS;

    this.onCommentary = typeof options.onCommentary === 'function' ? options.onCommentary : null;
    this.onStatusChange = typeof options.onStatusChange === 'function' ? options.onStatusChange : null;

    this.speech = options.speechQueue || new SpeechQueue({ maxQueue: DEFAULT_MAX_SPEECH_QUEUE });

    this.mode = this._loadSavedMode(options.defaultMode || COMMENTARY_MODES.TEXT);
    this.raceRef = null;
    this.active = false;
    this.paused = false;

    // 状態・キュー・レート制御
    this.snapshotAccSec = 0;
    this.lastCallAt = 0;
    this.callsThisRace = 0;
    this.staleEventMs = options.staleEventMs ?? 10000;
    this.inFlight = false;
    this.pendingQueue = [];
    this.recentItems = [];
    this.feed = [];
    this.lastPeriodicSig = '';
    this.lastPeriodicSentAt = 0;
    this.lastObservedRank = null;
    this.rankDebounceTimer = 0;
    this.pendingRankChange = null;
    this.raceEpoch = 0;

    // 接続ステータス
    this.status = 'idle'; // 'off' | 'no_key' | 'idle' | 'connecting' | 'connected' | 'disconnected' | 'limit_reached'
    this.connectedModel = '';
    this.lastError = '';
    this.consecutiveFailures = 0;

    this._refreshBaselineStatus({ silent: true });
  }

  _loadSavedMode(fallback) {
    try {
      const saved = this.storage ? this.storage.getItem(STORAGE_KEY_COMMENTARY_MODE) : null;
      if (saved && VALID_MODES.includes(saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return VALID_MODES.includes(fallback) ? fallback : COMMENTARY_MODES.TEXT;
  }

  _saveMode(mode) {
    try {
      if (this.storage) {
        this.storage.setItem(STORAGE_KEY_COMMENTARY_MODE, mode);
      }
    } catch {
      // ignore storage errors
    }
  }

  _resolveApiConfig() {
    const cfg = getAiConfig();
    const apiKey = String(this.apiKeyOverride !== undefined ? this.apiKeyOverride : cfg.apiKey).trim();
    const model = String(this.modelOverride || cfg.model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
    return { apiKey, model, hasKey: apiKey.length > 0 };
  }

  _setStatus(status, lastError = '', { silent = false } = {}) {
    const changed = this.status !== status || this.lastError !== lastError;
    this.status = status;
    this.lastError = lastError;
    if (!silent && changed && this.onStatusChange) {
      this.onStatusChange(this.getStatusInfo());
    }
  }

  _refreshBaselineStatus({ silent = false } = {}) {
    if (this.mode === COMMENTARY_MODES.OFF) {
      this._setStatus('off', '', { silent });
      return;
    }
    const { hasKey } = this._resolveApiConfig();
    if (!hasKey) {
      this._setStatus('no_key', 'APIキー未設定', { silent });
      return;
    }
    if (this.status === 'off' || this.status === 'no_key') {
      this._setStatus('idle', '', { silent });
    }
  }

  getMode() {
    return this.mode;
  }

  setMode(nextMode, { fromUserGesture = false } = {}) {
    if (!VALID_MODES.includes(nextMode)) return this.mode;
    const prevMode = this.mode;
    this.mode = nextMode;
    this._saveMode(nextMode);

    if (fromUserGesture && nextMode === COMMENTARY_MODES.VOICE) {
      this.speech.unlock();
    }

    if (nextMode === COMMENTARY_MODES.OFF) {
      this.pendingQueue = [];
      this.speech.clear();
      this._setStatus('off', '');
    } else {
      if (nextMode === COMMENTARY_MODES.TEXT) {
        this.speech.clear();
      }
      if (prevMode === COMMENTARY_MODES.OFF) {
        this.consecutiveFailures = 0;
        this._refreshBaselineStatus();
      } else {
        this._refreshBaselineStatus();
        if (this.onStatusChange) this.onStatusChange(this.getStatusInfo());
      }
    }

    return this.mode;
  }

  cycleMode(options = { fromUserGesture: true }) {
    const idx = VALID_MODES.indexOf(this.mode);
    const next = VALID_MODES[(idx + 1) % VALID_MODES.length];
    return this.setMode(next, options);
  }

  unlockSpeech() {
    return this.speech.unlock();
  }

  getStatusInfo() {
    const labelMap = {
      off: '実況オフ',
      no_key: 'API未設定（停止）',
      idle: '待機中',
      connecting: '実況生成中…',
      connected: this.connectedModel ? `AI実況 接続中 (${this.connectedModel})` : 'AI実況 接続中',
      disconnected: 'AI未接続（停止）',
      limit_reached: '今レース上限到達',
    };
    return {
      mode: this.mode,
      status: this.status,
      label: labelMap[this.status] || this.status,
      model: this.connectedModel,
      lastError: this.lastError,
      callsThisRace: this.callsThisRace,
      maxCallsPerRace: this.maxCallsPerRace,
      consecutiveFailures: this.consecutiveFailures,
      feedCount: this.feed.length,
    };
  }

  getFeed() {
    return [...this.feed];
  }

  /**
   * 新規レース開始／リトライ時のリセット
   */
  startRace(race, { fromUserGesture = false } = {}) {
    this.raceRef = race || null;
    this.raceEpoch += 1;
    this.active = Boolean(race);
    this.paused = false;
    this.snapshotAccSec = 0;
    this.lastCallAt = 0;
    this.callsThisRace = 0;
    this.inFlight = false;
    this.pendingQueue = [];
    this.recentItems = [];
    this.feed = [];
    this.lastPeriodicSig = '';
    this.lastPeriodicSentAt = 0;
    this.lastObservedRank = race?.player?.rank ?? null;
    this.rankDebounceTimer = 0;
    this.pendingRankChange = null;
    this.consecutiveFailures = 0;
    this.speech.clear();

    if (fromUserGesture && this.mode === COMMENTARY_MODES.VOICE) {
      this.speech.unlock();
    }

    this._refreshBaselineStatus();
    if (this.status === 'disconnected' || this.status === 'limit_reached') {
      this._setStatus('idle', '');
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.speech.clear();
    }
  }

  /**
   * レースイベントの通知（RaceManager からフック、またはテストから直接呼び出し）
   */
  notifyEvent(type, detail = null, race = this.raceRef) {
    if (race) this.raceRef = race;
    if (this.mode === COMMENTARY_MODES.OFF) return false;
    if (!this.raceRef) return false;

    const now = this.nowFn();

    if (type === 'item_use' && detail) {
      this.recentItems.push({
        racerId: detail.racerId,
        racerName: detail.racerName,
        item: detail.item,
        isPlayer: Boolean(detail.isPlayer),
        at: now,
      });
      if (this.recentItems.length > 8) {
        this.recentItems.shift();
      }
    }

    let priority = EVENT_PRIORITIES[type] ?? EVENT_PRIORITIES.periodic;
    let summary = '';

    if (type === 'race_start') {
      summary = detail?.rocketStart ? 'ロケットスタート成功！レース開幕' : 'レーススタート！';
    } else if (type === 'item_use') {
      const itemJa = ITEM_LABELS_JA[detail?.item] || detail?.item || 'アイテム';
      summary = `${detail?.racerName || 'レーサー'}が「${itemJa}」を使用`;
      if (detail?.isPlayer) priority += 6;
    } else if (type === 'item_hit') {
      const srcJa = ITEM_LABELS_JA[detail?.source] || detail?.source || 'アイテム';
      if (detail?.attackerName) {
        summary = `${detail.attackerName}の${srcJa}で${detail?.targetName || '相手'}を吹き飛ばした！`;
      } else {
        summary = `${detail?.targetName || 'レーサー'}が${srcJa}に被弾してスピン！`;
      }
      if (detail?.targetIsPlayer || detail?.attackerIsPlayer) priority += 5;
    } else if (type === 'crash') {
      summary =
        detail?.source === 'train'
          ? `${detail?.targetName || 'レーサー'}がJR筑肥線の電車と大クラッシュ！`
          : `${detail?.targetName || 'レーサー'}が障害物に激突！`;
      if (detail?.targetIsPlayer) priority += 6;
    } else if (type === 'lap_complete') {
      if (detail?.isFinalLap) {
        priority = EVENT_PRIORITIES.final_lap;
        summary = `${detail?.racerName || 'プレイヤー'}、ファイナルラップ突入！`;
      } else {
        summary = `${detail?.racerName || 'プレイヤー'}が${detail?.lap || ''}周目完了`;
      }
    } else if (type === 'rank_change') {
      const fromR = detail?.fromRank;
      const toR = detail?.toRank;
      const diff = (fromR || 0) - (toR || 0);
      if (toR === 1 || fromR === 1 || Math.abs(diff) >= 2) {
        priority = EVENT_PRIORITIES.big_rank_change;
      }
      if (diff > 0) {
        summary = `プレイヤーが${fromR}位から${toR}位へ追い抜き浮上！`;
      } else {
        summary = `プレイヤーが${fromR}位から${toR}位へ後退`;
      }
    } else if (type === 'race_finish') {
      summary = `${detail?.racerName || 'プレイヤー'}が${detail?.rank || ''}位でゴール！`;
    } else if (type === 'periodic') {
      summary = '定期状況スナップショット';
    }

    this._enqueueEvent({
      type,
      detail: summary,
      priority,
      createdAt: now,
      emotionFallback: fallbackEmotionForEvent(type, detail),
    });

    return true;
  }

  _enqueueEvent(evt) {
    // 同じ種別の古い待機イベントがあれば最新で置き換える（キュー肥大化防止）
    const existingIdx = this.pendingQueue.findIndex((e) => e.type === evt.type);
    if (existingIdx >= 0) {
      if (evt.priority >= this.pendingQueue[existingIdx].priority) {
        this.pendingQueue[existingIdx] = evt;
      }
    } else {
      this.pendingQueue.push(evt);
    }

    // 優先度降順、同優先度は新しいものを優先
    this.pendingQueue.sort((a, b) => b.priority - a.priority || b.createdAt - a.createdAt);
    if (this.pendingQueue.length > 6) {
      this.pendingQueue.length = 6;
    }
  }

  /**
   * 毎フレーム呼ばれる軽量更新（レースループを一切ブロックしない）
   */
  update(dt, race = this.raceRef) {
    if (race) this.raceRef = race;
    if (this.mode === COMMENTARY_MODES.OFF) return;
    if (!this.active || this.paused || !this.raceRef) return;

    const r = this.raceRef;
    const isRacing = r.state === 'RACING';
    const isFinished = r.state === 'FINISHED';

    if (isRacing) {
      // 順位変動検知（短時間の揺らぎを0.45秒デバウンス）
      const curRank = r.player?.rank;
      if (typeof curRank === 'number') {
        if (this.lastObservedRank === null) {
          this.lastObservedRank = curRank;
        } else if (curRank !== this.lastObservedRank) {
          this.pendingRankChange = { fromRank: this.lastObservedRank, toRank: curRank };
          this.rankDebounceTimer = 0.45;
          this.lastObservedRank = curRank;
        }
      }

      if (this.pendingRankChange) {
        this.rankDebounceTimer -= dt;
        if (this.rankDebounceTimer <= 0) {
          const rc = this.pendingRankChange;
          this.pendingRankChange = null;
          this.notifyEvent('rank_change', rc, r);
        }
      }

      // 定期スナップショット（約5秒間隔）
      this.snapshotAccSec += dt;
      if (this.snapshotAccSec >= this.snapshotIntervalSec) {
        this.snapshotAccSec = 0;
        this.notifyEvent('periodic', null, r);
      }
    }

    if (isRacing || isFinished) {
      void this.flushQueue();
    }
  }

  _computePeriodicSignature(snapshot) {
    if (!snapshot) return '';
    const lastItem = snapshot.items?.[snapshot.items.length - 1]?.item || '';
    const nearName = snapshot.nearby?.[0]?.name || '';
    return [
      snapshot.lap,
      snapshot.rank,
      snapshot.spot || '',
      nearName,
      lastItem,
      (snapshot.state || []).join(','),
    ].join('|');
  }

  /**
   * 優先キューからレート制御・上限・重複抑制を通過したイベントを1件送信する
   */
  async flushQueue() {
    if (this.mode === COMMENTARY_MODES.OFF) return null;
    if (!this.raceRef || this.paused || this.inFlight) return null;
    if (this.pendingQueue.length === 0) return null;

    const { apiKey, model, hasKey } = this._resolveApiConfig();
    if (!hasKey) {
      this._setStatus('no_key', 'APIキー未設定');
      this.pendingQueue = [];
      return null;
    }

    if (this.consecutiveFailures >= this.maxConsecutiveFailures) {
      this._setStatus('disconnected', this.lastError || '接続失敗のため停止');
      this.pendingQueue = [];
      return null;
    }

    if (this.callsThisRace >= this.maxCallsPerRace) {
      this._setStatus('limit_reached', `上限(${this.maxCallsPerRace}回)到達`);
      this.pendingQueue = [];
      return null;
    }

    const now = this.nowFn();
    // 10秒以上古くなった非ゴールイベントを破棄
    const beforeLen = this.pendingQueue.length;
    this.pendingQueue = this.pendingQueue.filter(
      (e) => e.type === 'race_finish' || now - e.createdAt <= this.staleEventMs
    );
    this.staleDropped = (this.staleDropped || 0) + (beforeLen - this.pendingQueue.length);
    if (this.pendingQueue.length === 0) return null;

    // 最小呼び出し間隔のチェック（初回呼び出しは即実行可）
    if (this.lastCallAt > 0 && now - this.lastCallAt < this.minCallIntervalMs) {
      return null;
    }

    const nextEvent = this.pendingQueue.shift();
    const snapshot = buildRaceSnapshot(this.raceRef, nextEvent, this.recentItems, this.spots);
    if (!snapshot) return null;

    // 定期スナップショットの似た状況重複抑制
    if (nextEvent.type === 'periodic') {
      const sig = this._computePeriodicSignature(snapshot);
      if (sig === this.lastPeriodicSig && now - this.lastPeriodicSentAt < this.duplicateSuppressMs) {
        return null;
      }
      this.lastPeriodicSig = sig;
      this.lastPeriodicSentAt = now;
    }

    const epoch = this.raceEpoch;
    this.inFlight = true;
    this.lastCallAt = now;
    this.callsThisRace += 1;
    this._setStatus('connecting', '');

    try {
      const systemPrompt = buildSystemPrompt();
      const userPrompt = buildUserPrompt(snapshot, this.feed);
      let usedModel = model;

      const res = await callGeminiJson({
        apiKey,
        model,
        systemPrompt,
        userPrompt,
        responseSchema: COMMENTARY_RESPONSE_SCHEMA,
        temperature: 0.75,
        fetchImpl: this.fetchImpl,
        timeoutMs: this.timeoutMs,
        backoffMs: this.backoffMs,
        modelChain: this.modelChain,
        onModelUsed: (m) => {
          usedModel = m;
        },
      });

      // リトライやオフ切替後に返ってきた古い応答は破棄
      if (epoch !== this.raceEpoch || this.mode === COMMENTARY_MODES.OFF) {
        return null;
      }

      const text = String(res?.text || '').trim();
      if (!text) {
        throw new Error('空の実況応答');
      }

      const excitement = ['normal', 'high', 'climax'].includes(res?.excitement)
        ? res.excitement
        : 'normal';

      // emotion は AI 自身の選択を優先。欠落・不正時のみイベント種別から決定
      const emo = resolveEmotion(res?.emotion, nextEvent.type, null);
      if (emo.source === 'fallback' && nextEvent.emotionFallback) emo.emotion = nextEvent.emotionFallback;

      this.consecutiveFailures = 0;
      this.connectedModel = usedModel;
      this._setStatus('connected', '');

      const entry = {
        id: `${epoch}-${this.callsThisRace}`,
        text,
        excitement,
        eventType: nextEvent.type,
        emotion: emo.emotion,
        emotionSource: emo.source,
        elapsedSec: snapshot.t,
        createdAt: this.nowFn(),
      };

      this.feed.push(entry);
      if (this.feed.length > this.maxFeedItems) {
        this.feed.shift();
      }

      if (this.onCommentary) {
        this.onCommentary(entry, this.getFeed());
      }

      if (this.mode === COMMENTARY_MODES.VOICE && !this.paused) {
        this.speech.enqueue(text);
      }

      return entry;
    } catch (err) {
      // 失敗時は静かに停止（定型文の代替実況は絶対に生成しない）
      const safeMsg = redactSecret(err?.message || 'API接続失敗', apiKey);
      this.consecutiveFailures += 1;
      const isAuthOrKeyError =
        err?.code === 'NO_API_KEY' || err?.httpStatus === 401 || err?.httpStatus === 403;
      if (isAuthOrKeyError) {
        this.consecutiveFailures = this.maxConsecutiveFailures;
      }
      if (epoch === this.raceEpoch && this.mode !== COMMENTARY_MODES.OFF) {
        this._setStatus('disconnected', safeMsg);
      }
      return null;
    } finally {
      this.inFlight = false;
    }
  }
}
