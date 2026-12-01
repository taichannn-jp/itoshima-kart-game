// 糸島トゥクトゥク カートグランプリ 実況モジュール
// - デフォルト土台: プログラム実況（PatternCommentaryEngine: 100パターン以上・API不要・切断ゼロ）
// - 4モード切替: pattern（デフォルト）／ ai ／ hybrid（パターン土台＋AI応答差し込み）／ off
// - 音声読み上げ軸（text / voice）と localStorage 既存キー互換を維持
// DOM非依存の純粋ロジック（Node単体テストおよびブラウザ双方で動作）
import { GEMINI_API_KEY, GEMINI_MODEL } from './config.js';
import { SPOTS } from './geo.js';
import { resolveEmotion, fallbackEmotionForEvent, estimateDisplayMs } from './booth_logic.js';
import { PatternCommentaryEngine, SPEAKERS } from './commentaryPatterns.js';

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

export const COMMENTARY_ENGINE_MODES = Object.freeze({
  PATTERN: 'pattern',
  AI: 'ai',
  HYBRID: 'hybrid',
  OFF: 'off',
});

export const VALID_ENGINE_MODES = Object.freeze([
  COMMENTARY_ENGINE_MODES.PATTERN,
  COMMENTARY_ENGINE_MODES.AI,
  COMMENTARY_ENGINE_MODES.HYBRID,
  COMMENTARY_ENGINE_MODES.OFF,
]);

export const STORAGE_KEY_COMMENTARY_MODE = 'itoshima_commentary_mode';
export const STORAGE_KEY_COMMENTARY_ENGINE = 'itoshima_commentary_engine';
export const STORAGE_KEY_COMMENTARY_VOICE = 'itoshima_commentary_voice';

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

// 優先度: イベント系(58..100) ＞ 掛け合い(35) ＞ 定期状況読み(20)
export const EVENT_PRIORITIES = Object.freeze({
  race_finish: 100,
  banter_reply: 95,
  crash: 88,
  final_lap: 86,
  item_hit: 85,
  best_lap: 85,
  big_rank_change: 84,
  lead_change: 84,
  spin: 80,
  lap_complete: 76,
  off_course: 72,
  rank_change: 70,
  item_use: 62,
  item_miss: 60,
  race_start: 58,
  spot_enter: 45,
  banter: 35,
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
 * Gemini JSON クライアント（リトライ＋モデル切替チェーン方式）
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
    '  - "excited"：ゴール、1位浮上・追い抜き、ファイナルラップ、ロケットスタート、アイテムでの攻撃成功など、盛り上がる／嬉しい出来事。',
    '  - "surprised"：クラッシュ、電車との衝突、被弾・スピン、順位の急落、思わぬ番狂わせなど、驚き・ハプニング。',
    '  - "neutral"：通常の状況説明、淡々とした展開。',
    '- 必ず {"text": "実況文", "excitement": "normal"|"high"|"climax", "emotion": "neutral"|"excited"|"surprised"} のJSONオブジェクトのみを返すこと。余計な説明やマークダウンは付けない。',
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
 * - 話者（announcer / commentator）で声の高さを少し変える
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

  enqueue(text, { speaker = SPEAKERS.ANNOUNCER } = {}) {
    const clean = String(text || '').trim();
    if (!clean || !this.isSupported() || !this.unlocked) return false;

    this.queue.push({ text: clean, speaker });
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

    const nextItem = this.queue.shift();
    const nextText = typeof nextItem === 'string' ? nextItem : nextItem.text;
    const speaker = typeof nextItem === 'object' && nextItem ? nextItem.speaker : SPEAKERS.ANNOUNCER;
    this.speaking = true;

    try {
      const utter = new this.UtteranceCtor(nextText);
      utter.lang = 'ja-JP';
      if (speaker === SPEAKERS.COMMENTATOR) {
        utter.rate = 1.04;
        utter.pitch = 0.86;
      } else {
        utter.rate = 1.15;
        utter.pitch = 1.05;
      }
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
    return this.queue.map((item) => (typeof item === 'string' ? item : item.text));
  }
}

/**
 * 糸島実況マネージャー（パターン実況デフォルト＋AI実況＋ハイブリッド＋オフ）
 */
export class CommentaryManager {
  constructor(options = {}) {
    this.storage =
      options.storage !== undefined
        ? options.storage
        : typeof globalThis !== 'undefined' && globalThis.localStorage
          ? globalThis.localStorage
          : null;
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.rng = typeof options.rng === 'function' ? options.rng : Math.random;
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
    this.maxConsecutiveFailures =
      options.maxConsecutiveFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES;
    this.maxFeedItems = options.maxFeedItems ?? DEFAULT_MAX_FEED_ITEMS;
    this.speakDurationMs = options.speakDurationMs ?? null;

    this.onCommentary = typeof options.onCommentary === 'function' ? options.onCommentary : null;
    this.onStatusChange =
      typeof options.onStatusChange === 'function' ? options.onStatusChange : null;

    this.speech = options.speechQueue || new SpeechQueue({ maxQueue: DEFAULT_MAX_SPEECH_QUEUE });
    this.patternEngine =
      options.patternEngine ||
      new PatternCommentaryEngine({
        idCooldownMs: options.idCooldownMs,
        categoryCooldownMs: options.categoryCooldownMs,
        historySize: options.historySize,
        rng: this.rng,
        spots: this.spots,
      });

    this._initModeState(options);

    this.raceRef = null;
    this.active = false;
    this.paused = false;

    // 状態・キュー・レート制御
    this.snapshotAccSec = 0;
    this.nextPeriodicIntervalSec = this.patternEngine.rollNextPeriodicSec();
    this.banterAccSec = 0;
    this.nextBanterIntervalSec = 16 + this.rng() * 6;
    this.lastCallAt = 0;
    this.callsThisRace = 0;
    this.staleEventMs = options.staleEventMs ?? 10000;
    this.inFlight = false;
    this.aiInFlight = false;
    this.readyAiEntry = null;
    this.speakingUntilMs = 0;
    this.emittedCountThisRace = 0;
    this.pendingQueue = [];
    this.recentItems = [];
    this.itemHistory = [];
    this.feed = [];
    this.lastPeriodicSig = '';
    this.lastPeriodicSentAt = 0;
    this.lastObservedRank = null;
    this.lastLeaderName = null;
    this.rankDebounceTimer = 0;
    this.pendingRankChange = null;
    this.lastVisitedSpotId = null;
    this.lastSpotEventAt = -Infinity;
    this.offCourseHoldSec = 0;
    this.lastOffCourseEventAt = -Infinity;
    this.wasSpinning = false;
    this.lastSpinEventAt = -Infinity;
    this.raceEpoch = 0;

    // 接続ステータス
    this.status = 'idle';
    this.connectedModel = '';
    this.lastError = '';
    this.consecutiveFailures = 0;

    this._refreshBaselineStatus({ silent: true });
  }

  _readStorage(key) {
    try {
      return this.storage && typeof this.storage.getItem === 'function'
        ? this.storage.getItem(key)
        : null;
    } catch {
      return null;
    }
  }

  _writeStorage(key, value) {
    try {
      if (this.storage && typeof this.storage.setItem === 'function') {
        this.storage.setItem(key, String(value));
      }
    } catch {
      // ignore storage errors
    }
  }

  _initModeState(options) {
    const savedLegacy = this._readStorage(STORAGE_KEY_COMMENTARY_MODE);
    const savedEngine = this._readStorage(STORAGE_KEY_COMMENTARY_ENGINE);
    const savedVoice = this._readStorage(STORAGE_KEY_COMMENTARY_VOICE);

    // 1. 音声ON/OFF軸（既存 text / voice と互換）
    if (typeof options.voiceEnabled === 'boolean') {
      this.voiceEnabled = options.voiceEnabled;
    } else if (savedVoice === '1' || savedVoice === '0') {
      this.voiceEnabled = savedVoice === '1';
    } else if (savedLegacy === COMMENTARY_MODES.VOICE) {
      this.voiceEnabled = true;
    } else if (options.defaultMode === COMMENTARY_MODES.VOICE) {
      this.voiceEnabled = true;
    } else {
      this.voiceEnabled = false;
    }

    // 2. 実況エンジンモード（pattern[デフォルト] / ai / hybrid / off）
    let resolvedEngine = null;
    if (options.engineMode && VALID_ENGINE_MODES.includes(options.engineMode)) {
      resolvedEngine = options.engineMode;
    } else if (savedLegacy === COMMENTARY_MODES.OFF) {
      resolvedEngine = COMMENTARY_ENGINE_MODES.OFF;
    } else if (savedEngine && VALID_ENGINE_MODES.includes(savedEngine)) {
      if (
        savedEngine === COMMENTARY_ENGINE_MODES.OFF &&
        (savedLegacy === COMMENTARY_MODES.TEXT || savedLegacy === COMMENTARY_MODES.VOICE)
      ) {
        resolvedEngine = COMMENTARY_ENGINE_MODES.PATTERN;
      } else {
        resolvedEngine = savedEngine;
      }
    } else if (savedLegacy && VALID_ENGINE_MODES.includes(savedLegacy)) {
      resolvedEngine = savedLegacy;
    } else if (options.defaultMode === COMMENTARY_MODES.OFF) {
      resolvedEngine = COMMENTARY_ENGINE_MODES.OFF;
    } else if (options.apiKey !== undefined && typeof options.fetchImpl === 'function') {
      // 既存 AI 単体テスト（apiKey + fetchImpl を直接注入して AI クライアントを検証するケース）との完全互換
      resolvedEngine = COMMENTARY_ENGINE_MODES.AI;
    } else {
      // ゲーム本編および通常起動のデフォルトはパターン実況（API不要）
      resolvedEngine = COMMENTARY_ENGINE_MODES.PATTERN;
    }

    this.engineMode = resolvedEngine;
    this.lastActiveEngineMode =
      resolvedEngine !== COMMENTARY_ENGINE_MODES.OFF
        ? resolvedEngine
        : COMMENTARY_ENGINE_MODES.PATTERN;
    this.mode =
      this.engineMode === COMMENTARY_ENGINE_MODES.OFF
        ? COMMENTARY_MODES.OFF
        : this.voiceEnabled
          ? COMMENTARY_MODES.VOICE
          : COMMENTARY_MODES.TEXT;
  }

  _persistModes() {
    this._writeStorage(STORAGE_KEY_COMMENTARY_MODE, this.mode);
    this._writeStorage(STORAGE_KEY_COMMENTARY_ENGINE, this.engineMode);
    this._writeStorage(STORAGE_KEY_COMMENTARY_VOICE, this.voiceEnabled ? '1' : '0');
  }

  _resolveApiConfig() {
    const cfg = getAiConfig();
    const apiKey = String(
      this.apiKeyOverride !== undefined ? this.apiKeyOverride : cfg.apiKey
    ).trim();
    const model =
      String(this.modelOverride || cfg.model || DEFAULT_GEMINI_MODEL).trim() ||
      DEFAULT_GEMINI_MODEL;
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
    if (this.mode === COMMENTARY_MODES.OFF || this.engineMode === COMMENTARY_ENGINE_MODES.OFF) {
      this._setStatus('off', '', { silent });
      return;
    }
    if (this.engineMode === COMMENTARY_ENGINE_MODES.PATTERN) {
      this._setStatus('pattern', '', { silent });
      return;
    }
    if (this.engineMode === COMMENTARY_ENGINE_MODES.HYBRID) {
      const { hasKey } = this._resolveApiConfig();
      if (hasKey && this.connectedModel && this.consecutiveFailures < this.maxConsecutiveFailures) {
        this._setStatus('hybrid_ai', '', { silent });
      } else {
        this._setStatus('hybrid_pattern', '', { silent });
      }
      return;
    }

    // engineMode === 'ai'
    const { hasKey } = this._resolveApiConfig();
    if (!hasKey) {
      this._setStatus('no_key', 'APIキー未設定', { silent });
      return;
    }
    if (
      this.status === 'off' ||
      this.status === 'no_key' ||
      this.status === 'pattern' ||
      this.status === 'hybrid_pattern' ||
      this.status === 'hybrid_ai'
    ) {
      this._setStatus('idle', '', { silent });
    }
  }

  getMode() {
    return this.mode;
  }

  getEngineMode() {
    return this.engineMode;
  }

  isVoiceEnabled() {
    return Boolean(this.voiceEnabled);
  }

  setVoiceEnabled(on, { fromUserGesture = false } = {}) {
    this.voiceEnabled = Boolean(on);
    if (this.engineMode !== COMMENTARY_ENGINE_MODES.OFF) {
      this.mode = this.voiceEnabled ? COMMENTARY_MODES.VOICE : COMMENTARY_MODES.TEXT;
    }
    this._persistModes();

    if (this.voiceEnabled && fromUserGesture) {
      this.speech.unlock();
    } else if (!this.voiceEnabled) {
      this.speech.clear();
    }

    if (this.onStatusChange) {
      this.onStatusChange(this.getStatusInfo());
    }
    return this.voiceEnabled;
  }

  toggleVoice(options = { fromUserGesture: true }) {
    return this.setVoiceEnabled(!this.voiceEnabled, options);
  }

  /**
   * 4つの実況モード（pattern / ai / hybrid / off）を切り替える
   */
  setEngineMode(nextEngine, { fromUserGesture = false } = {}) {
    if (!VALID_ENGINE_MODES.includes(nextEngine)) return this.engineMode;
    const prevEngine = this.engineMode;
    this.engineMode = nextEngine;

    if (nextEngine !== COMMENTARY_ENGINE_MODES.OFF) {
      this.lastActiveEngineMode = nextEngine;
      this.mode = this.voiceEnabled ? COMMENTARY_MODES.VOICE : COMMENTARY_MODES.TEXT;
    } else {
      this.mode = COMMENTARY_MODES.OFF;
    }
    this._persistModes();

    if (fromUserGesture && this.voiceEnabled && nextEngine !== COMMENTARY_ENGINE_MODES.OFF) {
      this.speech.unlock();
    }

    if (nextEngine === COMMENTARY_ENGINE_MODES.OFF) {
      this.pendingQueue = [];
      this.readyAiEntry = null;
      this.speakingUntilMs = 0;
      this.speech.clear();
      this._setStatus('off', '');
    } else {
      if (prevEngine === COMMENTARY_ENGINE_MODES.OFF || nextEngine !== prevEngine) {
        this.consecutiveFailures = 0;
      }
      this._refreshBaselineStatus({ silent: true });
      if (this.onStatusChange) {
        this.onStatusChange(this.getStatusInfo());
      }
    }

    return this.engineMode;
  }

  cycleEngineMode(options = { fromUserGesture: true }) {
    const idx = VALID_ENGINE_MODES.indexOf(this.engineMode);
    const next = VALID_ENGINE_MODES[(idx + 1) % VALID_ENGINE_MODES.length];
    return this.setEngineMode(next, options);
  }

  /**
   * 既存の text / voice / off 切替API（互換維持＋新モード文字列も受け付ける）
   */
  setMode(nextMode, { fromUserGesture = false } = {}) {
    if (
      VALID_ENGINE_MODES.includes(nextMode) &&
      nextMode !== COMMENTARY_ENGINE_MODES.OFF
    ) {
      this.setEngineMode(nextMode, { fromUserGesture });
      return this.mode;
    }
    if (!VALID_MODES.includes(nextMode)) return this.mode;

    const prevMode = this.mode;
    this.mode = nextMode;

    if (nextMode === COMMENTARY_MODES.OFF) {
      this.engineMode = COMMENTARY_ENGINE_MODES.OFF;
      this._writeStorage(STORAGE_KEY_COMMENTARY_MODE, COMMENTARY_MODES.OFF);
      this._writeStorage(STORAGE_KEY_COMMENTARY_ENGINE, COMMENTARY_ENGINE_MODES.OFF);
      this.pendingQueue = [];
      this.readyAiEntry = null;
      this.speakingUntilMs = 0;
      this.speech.clear();
      this._setStatus('off', '');
      return this.mode;
    }

    this.voiceEnabled = nextMode === COMMENTARY_MODES.VOICE;
    if (this.engineMode === COMMENTARY_ENGINE_MODES.OFF) {
      this.engineMode = this.lastActiveEngineMode || COMMENTARY_ENGINE_MODES.PATTERN;
    }
    this._persistModes();

    if (fromUserGesture && nextMode === COMMENTARY_MODES.VOICE) {
      this.speech.unlock();
    }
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

  getItemHistory() {
    if (this.raceRef && typeof this.raceRef.getItemHistory === 'function') {
      const raceHist = this.raceRef.getItemHistory();
      if (raceHist.length > 0) return raceHist;
    }
    return [...this.itemHistory];
  }

  getStatusInfo() {
    const labelMap = {
      off: '実況オフ',
      pattern: 'パターン実況 稼働中',
      hybrid_pattern: 'ハイブリッド (パターン稼働中)',
      hybrid_ai: this.connectedModel
        ? `ハイブリッド (AI: ${this.connectedModel})`
        : 'ハイブリッド (AI＋パターン)',
      no_key: 'API未設定（停止）',
      idle: '待機中',
      connecting: '実況生成中…',
      connected: this.connectedModel ? `AI実況 接続中 (${this.connectedModel})` : 'AI実況 接続中',
      disconnected: 'AI未接続（停止）',
      limit_reached: '今レース上限到達',
    };
    return {
      mode: this.mode,
      engineMode: this.engineMode,
      voiceEnabled: this.voiceEnabled,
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
    this.patternEngine.reset();
    this.nextPeriodicIntervalSec = this.patternEngine.rollNextPeriodicSec();
    this.banterAccSec = 0;
    this.nextBanterIntervalSec = 16 + this.rng() * 6;
    this.lastCallAt = 0;
    this.callsThisRace = 0;
    this.inFlight = false;
    this.aiInFlight = false;
    this.readyAiEntry = null;
    this.speakingUntilMs = 0;
    this.emittedCountThisRace = 0;
    this.pendingQueue = [];
    this.recentItems = [];
    this.itemHistory = [];
    this.feed = [];
    this.lastPeriodicSig = '';
    this.lastPeriodicSentAt = 0;
    this.lastObservedRank = race?.player?.rank ?? null;
    const sorted = Array.isArray(race?.racers)
      ? [...race.racers].sort((a, b) => (a.rank || 99) - (b.rank || 99))
      : [];
    this.lastLeaderName = sorted[0]?.name || null;
    this.rankDebounceTimer = 0;
    this.pendingRankChange = null;
    const initialSpot = race?.player
      ? findNearestSpot(race.player.x, race.player.z, this.spots, 200)
      : null;
    this.lastVisitedSpotId = initialSpot?.id || null;
    this.lastSpotEventAt = -Infinity;
    this.offCourseHoldSec = 0;
    this.lastOffCourseEventAt = -Infinity;
    this.wasSpinning = false;
    this.lastSpinEventAt = -Infinity;
    this.consecutiveFailures = 0;
    this.speech.clear();

    if (fromUserGesture && this.voiceEnabled && this.engineMode !== COMMENTARY_ENGINE_MODES.OFF) {
      this.speech.unlock();
    }

    this._refreshBaselineStatus();
    if (
      this.engineMode === COMMENTARY_ENGINE_MODES.AI &&
      (this.status === 'disconnected' || this.status === 'limit_reached')
    ) {
      this._setStatus('idle', '');
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.speech.clear();
    }
  }

  isCurrentlySpeaking(now = this.nowFn()) {
    if (now < this.speakingUntilMs) return true;
    if (
      this.voiceEnabled &&
      this.speech.isSupported() &&
      this.speech.unlocked &&
      this.speech.speaking
    ) {
      return true;
    }
    return false;
  }

  _recordLocalItemHistory(kind, detail, now) {
    const item = detail?.item || detail?.source || null;
    if (!item || item === 'train') return;
    this.itemHistory.push({
      kind,
      item,
      racerId: detail?.racerId || detail?.attackerId || null,
      racerName: detail?.racerName || detail?.attackerName || null,
      targetName: detail?.targetName || null,
      isPlayer: Boolean(detail?.isPlayer || detail?.attackerIsPlayer || detail?.targetIsPlayer),
      atMs: now,
      at: Math.round((Number(this.raceRef?.raceTime) || 0) * 100) / 100,
    });
    if (this.itemHistory.length > 24) {
      this.itemHistory.shift();
    }
  }

  /**
   * レースイベントの通知（RaceManager からフック、またはテストから直接呼び出し）
   */
  notifyEvent(type, detail = null, race = this.raceRef) {
    if (race) this.raceRef = race;
    if (this.mode === COMMENTARY_MODES.OFF || this.engineMode === COMMENTARY_ENGINE_MODES.OFF) {
      return false;
    }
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
      this._recordLocalItemHistory('use', detail, now);
    } else if (type === 'item_hit' && detail) {
      this._recordLocalItemHistory('hit', detail, now);
    } else if (type === 'item_miss' && detail) {
      this._recordLocalItemHistory('miss', detail, now);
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
      this.lastSpinEventAt = now;
    } else if (type === 'item_miss') {
      const itemJa = ITEM_LABELS_JA[detail?.item] || detail?.item || 'アイテム';
      summary = `${detail?.racerName || 'レーサー'}の「${itemJa}」が空振り`;
    } else if (type === 'crash') {
      summary =
        detail?.source === 'train'
          ? `${detail?.targetName || 'レーサー'}がJR筑肥線の電車と大クラッシュ！`
          : `${detail?.targetName || 'レーサー'}が障害物に激突！`;
      if (detail?.targetIsPlayer) priority += 6;
      this.lastSpinEventAt = now;
    } else if (type === 'spin') {
      summary = `${detail?.targetName || 'プレイヤー'}がスピン！`;
    } else if (type === 'off_course') {
      summary = `${detail?.targetName || 'プレイヤー'}がコース外へ膨らんだ！`;
    } else if (type === 'lap_complete') {
      if (detail?.isFinalLap) {
        priority = EVENT_PRIORITIES.final_lap;
        summary = `${detail?.racerName || 'プレイヤー'}、ファイナルラップ突入！`;
      } else if (detail?.isBestLap) {
        priority = EVENT_PRIORITIES.best_lap;
        summary = `${detail?.racerName || 'プレイヤー'}が自己ベスト更新！`;
      } else {
        summary = `${detail?.racerName || 'プレイヤー'}が${detail?.lap || ''}周目完了`;
      }
    } else if (type === 'rank_change' || type === 'lead_change') {
      const fromR = detail?.fromRank;
      const toR = detail?.toRank;
      const diff = (fromR || 0) - (toR || 0);
      if (type === 'lead_change' || toR === 1 || fromR === 1 || Math.abs(diff) >= 2) {
        priority = EVENT_PRIORITIES.big_rank_change;
      }
      if (type === 'lead_change' && !fromR) {
        summary = `${detail?.leaderName || '先頭車'}が首位浮上！`;
      } else if (diff > 0) {
        summary = `プレイヤーが${fromR}位から${toR}位へ追い抜き浮上！`;
      } else {
        summary = `プレイヤーが${fromR}位から${toR}位へ後退`;
      }
    } else if (type === 'spot_enter') {
      summary = `名所「${detail?.spotName || ''}」区間へ進入`;
    } else if (type === 'banter') {
      summary = 'ブース掛け合い';
    } else if (type === 'race_finish') {
      summary = `${detail?.racerName || 'プレイヤー'}が${detail?.rank || ''}位でゴール！`;
    } else if (type === 'periodic') {
      summary = '定期状況スナップショット';
    }

    this._enqueueEvent({
      type,
      detail: summary,
      rawDetail: detail ? { ...detail } : null,
      priority,
      createdAt: now,
      emotionFallback: fallbackEmotionForEvent(type, detail),
    });

    return true;
  }

  _enqueueEvent(evt) {
    const existingIdx = this.pendingQueue.findIndex((e) => e.type === evt.type);
    if (existingIdx >= 0) {
      if (evt.priority >= this.pendingQueue[existingIdx].priority) {
        this.pendingQueue[existingIdx] = evt;
      }
    } else {
      this.pendingQueue.push(evt);
    }

    this.pendingQueue.sort((a, b) => b.priority - a.priority || b.createdAt - a.createdAt);
    if (this.pendingQueue.length > 8) {
      this.pendingQueue.length = 8;
    }
  }

  /**
   * 毎フレーム呼ばれる軽量更新（レースループを一切ブロックしない）
   */
  update(dt, race = this.raceRef) {
    if (race) this.raceRef = race;
    if (this.mode === COMMENTARY_MODES.OFF || this.engineMode === COMMENTARY_ENGINE_MODES.OFF) {
      return;
    }
    if (!this.active || this.paused || !this.raceRef) return;

    const r = this.raceRef;
    const isRacing = r.state === 'RACING';
    const isFinished = r.state === 'FINISHED';
    const usePatternLoop =
      this.engineMode === COMMENTARY_ENGINE_MODES.PATTERN ||
      this.engineMode === COMMENTARY_ENGINE_MODES.HYBRID;

    if (isRacing) {
      // 1. 順位変動検知（短時間の揺らぎを0.45秒デバウンス）
      const curRank = r.player?.rank;
      if (typeof curRank === 'number') {
        if (this.lastObservedRank === null) {
          this.lastObservedRank = curRank;
        } else if (curRank !== this.lastObservedRank) {
          // 入れ替わった相手レーサー名を取得
          const prevRank = this.lastObservedRank;
          const swappedRival = Array.isArray(r.racers)
            ? r.racers.find((x) => x !== r.player && x.rank === prevRank)
            : null;
          this.pendingRankChange = {
            fromRank: prevRank,
            toRank: curRank,
            rivalName: swappedRival?.name || null,
            leadChanged: curRank === 1 || prevRank === 1,
          };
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

      // 2. パターン／ハイブリッド時の追加挙動・地点検知（AI単独モードの既存挙動は変えない）
      if (usePatternLoop) {
        const now = this.nowFn();
        const p = r.player;

        // 先頭交代（AI同士含む）
        if (Array.isArray(r.racers) && r.racers.length >= 2) {
          const leader = [...r.racers].sort((a, b) => (a.rank || 99) - (b.rank || 99))[0];
          if (leader?.name) {
            if (
              this.lastLeaderName &&
              leader.name !== this.lastLeaderName &&
              !this.pendingRankChange &&
              p?.rank !== 1
            ) {
              this.notifyEvent('lead_change', { leaderName: leader.name, leadChanged: true }, r);
            }
            this.lastLeaderName = leader.name;
          }
        }

        // コース外継続検知（1.4秒以上オフロード走行、クールダウン18秒）
        if (p?.isOffCourse && Math.abs(Number(p.speed) || 0) > 3.0) {
          this.offCourseHoldSec += dt;
          if (this.offCourseHoldSec >= 1.4 && now - this.lastOffCourseEventAt >= 18000) {
            this.lastOffCourseEventAt = now;
            this.offCourseHoldSec = 0;
            this.notifyEvent(
              'off_course',
              { targetName: p.name, targetIsPlayer: true, kind: 'off_course' },
              r
            );
          }
        } else {
          this.offCourseHoldSec = Math.max(0, this.offCourseHoldSec - dt * 2);
        }

        // スピン検知（被弾・クラッシュ直後と重複しない単独スピン）
        const spinningNow = (Number(p?.spinTimer) || 0) > 0.4;
        if (spinningNow && !this.wasSpinning && now - this.lastSpinEventAt >= 6000) {
          this.lastSpinEventAt = now;
          this.notifyEvent('spin', { targetName: p?.name, targetIsPlayer: true, kind: 'spin' }, r);
        }
        this.wasSpinning = spinningNow;

        // 実在名所区間への進入検知
        if ((Number(r.raceTime) || 0) > 4.0 && p) {
          const spot = findNearestSpot(p.x, p.z, this.spots, 195);
          if (spot && spot.id !== this.lastVisitedSpotId) {
            this.lastVisitedSpotId = spot.id;
            if (now - this.lastSpotEventAt >= 16000) {
              this.lastSpotEventAt = now;
              this.notifyEvent('spot_enter', { spotId: spot.id, spotName: spot.name }, r);
            }
          }
        }

        // ブース掛け合い定期評価（約16〜22秒おきに優先度35で投入、イベント系より低く定期より高い）
        this.banterAccSec += dt;
        if (this.banterAccSec >= this.nextBanterIntervalSec) {
          this.banterAccSec = 0;
          this.nextBanterIntervalSec = 18 + this.rng() * 7;
          this.notifyEvent('banter', null, r);
        }

        // 定期評価（7.5秒 ± 2.5秒 = 5.0〜10.0秒おき）
        this.snapshotAccSec += dt;
        if (this.snapshotAccSec >= this.nextPeriodicIntervalSec) {
          this.snapshotAccSec = 0;
          this.nextPeriodicIntervalSec = this.patternEngine.rollNextPeriodicSec();
          this.notifyEvent('periodic', null, r);
        }
      } else {
        // AI単独モード: 従来どおり約5秒間隔
        this.snapshotAccSec += dt;
        if (this.snapshotAccSec >= this.snapshotIntervalSec) {
          this.snapshotAccSec = 0;
          this.notifyEvent('periodic', null, r);
        }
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

  _emitCommentaryEntry(entry, now = this.nowFn()) {
    this.emittedCountThisRace += 1;
    const speakMs = this.speakDurationMs !== null ? this.speakDurationMs : estimateDisplayMs(entry.text);
    this.speakingUntilMs = now + Math.max(0, speakMs);

    this.feed.push(entry);
    if (this.feed.length > this.maxFeedItems) {
      this.feed.shift();
    }

    if (this.onCommentary) {
      this.onCommentary(entry, this.getFeed());
    }

    if (this.voiceEnabled && !this.paused) {
      this.speech.enqueue(entry.text, { speaker: entry.speaker || SPEAKERS.ANNOUNCER });
    }

    return entry;
  }

  /**
   * ハイブリッド用: バックグラウンドで AI 実況をリクエストし、返った時だけ差し込み枠へ置く
   * 失敗してもパターン実況を絶対に止めない
   */
  _maybeTriggerHybridAi(snapshot, nextEvent, now) {
    if (this.engineMode !== COMMENTARY_ENGINE_MODES.HYBRID) return;
    if (this.aiInFlight || this.readyAiEntry) return;
    const { apiKey, model, hasKey } = this._resolveApiConfig();
    if (!hasKey) return;
    if (this.consecutiveFailures >= this.maxConsecutiveFailures) return;
    if (this.callsThisRace >= this.maxCallsPerRace) return;
    if (this.lastCallAt > 0 && now - this.lastCallAt < this.minCallIntervalMs) return;

    const epoch = this.raceEpoch;
    this.aiInFlight = true;
    this.lastCallAt = now;
    this.callsThisRace += 1;

    const systemPrompt = buildSystemPrompt();
    const userPrompt = buildUserPrompt(snapshot, this.feed);
    let usedModel = model;

    callGeminiJson({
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
    })
      .then((res) => {
        if (
          epoch !== this.raceEpoch ||
          this.engineMode !== COMMENTARY_ENGINE_MODES.HYBRID ||
          this.mode === COMMENTARY_MODES.OFF
        ) {
          return;
        }
        const text = String(res?.text || '').trim();
        if (!text) return;

        const excitement = ['normal', 'high', 'climax'].includes(res?.excitement)
          ? res.excitement
          : 'normal';
        const emo = resolveEmotion(res?.emotion, nextEvent.type, nextEvent.rawDetail);
        if (emo.source === 'fallback' && nextEvent.emotionFallback) {
          emo.emotion = nextEvent.emotionFallback;
        }

        this.consecutiveFailures = 0;
        this.connectedModel = usedModel;
        this._setStatus('hybrid_ai', '');

        this.readyAiEntry = {
          id: `${epoch}-ai-${this.callsThisRace}`,
          text,
          excitement,
          eventType: nextEvent.type,
          emotion: emo.emotion,
          emotionSource: emo.source,
          speaker: SPEAKERS.ANNOUNCER,
          source: 'ai',
          elapsedSec: snapshot.t,
          createdAt: this.nowFn(),
        };
      })
      .catch(() => {
        this.consecutiveFailures += 1;
        if (epoch === this.raceEpoch && this.engineMode === COMMENTARY_ENGINE_MODES.HYBRID) {
          this._setStatus('hybrid_pattern', '');
        }
      })
      .finally(() => {
        this.aiInFlight = false;
      });
  }

  /**
   * パターン／ハイブリッド時のキュー処理（API待ちゼロ・発話中は割り込まない）
   */
  _flushPatternOrHybridQueue() {
    const now = this.nowFn();

    // 喋っている間は割り込まない（既存キュー仕様踏襲）
    if (this.isCurrentlySpeaking(now)) {
      return null;
    }

    // ハイブリッドでAI応答が到着済みなら、ゴール確定イベントより優先度が高い場合を除きAI文を差し込む
    const topPending = this.pendingQueue[0];
    if (
      this.engineMode === COMMENTARY_ENGINE_MODES.HYBRID &&
      this.readyAiEntry &&
      topPending?.type !== 'race_finish' &&
      topPending?.type !== 'banter_reply'
    ) {
      const aiEntry = this.readyAiEntry;
      this.readyAiEntry = null;
      return this._emitCommentaryEntry(aiEntry, now);
    }

    // 古くなった待機イベントを整理（ゴールと掛け合い返答は保持）
    const beforeLen = this.pendingQueue.length;
    this.pendingQueue = this.pendingQueue.filter(
      (e) =>
        e.type === 'race_finish' ||
        e.type === 'banter_reply' ||
        now - e.createdAt <= this.staleEventMs
    );
    this.staleDropped = (this.staleDropped || 0) + (beforeLen - this.pendingQueue.length);
    if (this.pendingQueue.length === 0) return null;

    const nextEvent = this.pendingQueue.shift();
    const snapshot = buildRaceSnapshot(this.raceRef, nextEvent, this.recentItems, this.spots);
    if (!snapshot) return null;

    // ハイブリッドモード時は裏でAI生成も試行（失敗しても下のパターン選出が即座に走る）
    if (this.engineMode === COMMENTARY_ENGINE_MODES.HYBRID && nextEvent.type !== 'banter_reply') {
      this._maybeTriggerHybridAi(snapshot, nextEvent, now);
    }

    const hist = this.getItemHistory();
    const selected = this.patternEngine.selectForEvent({
      event: nextEvent,
      snapshot,
      race: this.raceRef,
      recentItems: hist.length > 0 ? hist : this.recentItems,
      nowMs: now,
    });
    if (!selected) return null;

    // 掛け合い（アナウンサーの問いかけ -> コメンテーターの返答）が組になっている場合、次ターンとして予約
    if (selected.followUpId) {
      this._enqueueEvent({
        type: 'banter_reply',
        detail: '掛け合い返答',
        rawDetail: { ...(nextEvent.rawDetail || {}), replyId: selected.followUpId },
        priority: EVENT_PRIORITIES.banter_reply,
        createdAt: now,
        emotionFallback: 'neutral',
      });
    }

    if (this.engineMode === COMMENTARY_ENGINE_MODES.PATTERN) {
      this._setStatus('pattern', '');
    } else if (this.status !== 'hybrid_ai') {
      this._setStatus('hybrid_pattern', '');
    }

    const entry = {
      id: `${this.raceEpoch}-pat-${this.emittedCountThisRace + 1}`,
      patternId: selected.patternId,
      category: selected.category,
      subCategory: selected.subCategory,
      text: selected.text,
      excitement: selected.excitement,
      eventType: nextEvent.type,
      emotion: selected.emotion,
      emotionSource: 'pattern',
      speaker: selected.speaker,
      source: 'pattern',
      elapsedSec: snapshot.t,
      createdAt: now,
    };

    return this._emitCommentaryEntry(entry, now);
  }

  /**
   * 優先キューから1件処理する
   */
  async flushQueue() {
    if (this.mode === COMMENTARY_MODES.OFF || this.engineMode === COMMENTARY_ENGINE_MODES.OFF) {
      return null;
    }
    if (!this.raceRef || this.paused) return null;

    // パターン実況 ＆ ハイブリッド実況（API不要／切断ゼロ）
    if (
      this.engineMode === COMMENTARY_ENGINE_MODES.PATTERN ||
      this.engineMode === COMMENTARY_ENGINE_MODES.HYBRID
    ) {
      return this._flushPatternOrHybridQueue();
    }

    // 以下は AI単独モード（既存仕様を100%維持）
    if (this.inFlight) return null;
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
    const beforeLen = this.pendingQueue.length;
    this.pendingQueue = this.pendingQueue.filter(
      (e) => e.type === 'race_finish' || now - e.createdAt <= this.staleEventMs
    );
    this.staleDropped = (this.staleDropped || 0) + (beforeLen - this.pendingQueue.length);
    if (this.pendingQueue.length === 0) return null;

    if (this.lastCallAt > 0 && now - this.lastCallAt < this.minCallIntervalMs) {
      return null;
    }

    const nextEvent = this.pendingQueue.shift();
    const snapshot = buildRaceSnapshot(this.raceRef, nextEvent, this.recentItems, this.spots);
    if (!snapshot) return null;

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

      if (
        epoch !== this.raceEpoch ||
        this.mode === COMMENTARY_MODES.OFF ||
        this.engineMode === COMMENTARY_ENGINE_MODES.OFF
      ) {
        return null;
      }

      const text = String(res?.text || '').trim();
      if (!text) {
        throw new Error('空の実況応答');
      }

      const excitement = ['normal', 'high', 'climax'].includes(res?.excitement)
        ? res.excitement
        : 'normal';

      const emo = resolveEmotion(res?.emotion, nextEvent.type, null);
      if (emo.source === 'fallback' && nextEvent.emotionFallback) {
        emo.emotion = nextEvent.emotionFallback;
      }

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
        speaker: SPEAKERS.ANNOUNCER,
        source: 'ai',
        elapsedSec: snapshot.t,
        createdAt: this.nowFn(),
      };

      return this._emitCommentaryEntry(entry, this.nowFn());
    } catch (err) {
      const safeMsg = redactSecret(err?.message || 'API接続失敗', apiKey);
      this.consecutiveFailures += 1;
      const isAuthOrKeyError =
        err?.code === 'NO_API_KEY' || err?.httpStatus === 401 || err?.httpStatus === 403;
      if (isAuthOrKeyError) {
        this.consecutiveFailures = this.maxConsecutiveFailures;
      }
      if (
        epoch === this.raceEpoch &&
        this.mode !== COMMENTARY_MODES.OFF &&
        this.engineMode === COMMENTARY_ENGINE_MODES.AI
      ) {
        this._setStatus('disconnected', safeMsg);
      }
      return null;
    } finally {
      this.inFlight = false;
    }
  }
}
