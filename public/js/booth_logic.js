// 実況ブース（ワイプ）の純粋ロジック: 感情ステートマシン・瞬きスケジューラ・口パク・emotion パース
// DOM/THREE 非依存（Node 単体テスト可能）

export const EMOTIONS = Object.freeze(['neutral', 'excited', 'surprised']);

export function parseEmotion(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return EMOTIONS.includes(v) ? v : null;
}

// Gemini が emotion を返さなかった／不正だった場合にレースイベント種別から決める対応表
export const EVENT_EMOTION_FALLBACK = Object.freeze({
  race_finish: 'excited',
  race_start: 'excited',
  final_lap: 'excited',
  big_rank_change: 'excited',
  rank_change: 'excited',
  item_hit: 'surprised',
  crash: 'surprised',
  lap_complete: 'neutral',
  item_use: 'neutral',
  periodic: 'neutral',
});

export function fallbackEmotionForEvent(type, detail = null) {
  // ファイナルラップ突入時は excited
  if (type === 'lap_complete' && detail && detail.isFinalLap) {
    return 'excited';
  }
  // プレイヤー自身の攻撃命中時は excited、被弾・その他は surprised
  if (type === 'item_hit' && detail && detail.attackerIsPlayer && !detail.targetIsPlayer) {
    return 'excited';
  }
  // 順位を落とした場合は驚き側に倒す
  if (type === 'rank_change' || type === 'big_rank_change') {
    if (
      detail &&
      Number.isFinite(detail.fromRank) &&
      Number.isFinite(detail.toRank) &&
      detail.toRank > detail.fromRank
    ) {
      return 'surprised';
    }
  }
  return EVENT_EMOTION_FALLBACK[type] || 'neutral';
}

/** AI の emotion を優先し、欠落・不正時のみイベント種別フォールバックを使う */
export function resolveEmotion(aiEmotion, eventType, detail = null) {
  const parsed = parseEmotion(aiEmotion);
  if (parsed) return { emotion: parsed, source: 'ai' };
  return { emotion: fallbackEmotionForEvent(eventType, detail), source: 'fallback' };
}

/** セリフの推定表示時間(ms)。文字数に応じて伸ばす */
export function estimateDisplayMs(text) {
  const len = String(text || '').length;
  return Math.max(3500, Math.min(12000, 1800 + len * 110));
}

/**
 * 感情ステートマシン（2人連動、滑らかに遷移）
 * trigger(emotion): 目標感情をセット（delaySec 後に反映）
 * release(afterSec): セリフ終了。afterSec 後に neutral へ戻る
 * update(dt): weights（各感情 0..1、合計≈1）を指数平滑で目標に近づける
 */
export class EmotionState {
  constructor({ rate = 5, delaySec = 0 } = {}) {
    this.rate = rate;
    this.delaySec = delaySec;
    this.target = 'neutral';
    this.weights = { neutral: 1, excited: 0, surprised: 0 };
    this._pending = null;
    this._pendingIn = 0;
    this._releaseIn = null;
  }

  trigger(emotion) {
    const e = parseEmotion(emotion);
    if (!e) return false;
    this._releaseIn = null;
    if (this.delaySec > 0) {
      this._pending = e;
      this._pendingIn = this.delaySec;
    } else {
      this.target = e;
      this._pending = null;
    }
    return true;
  }

  release(afterSec = 0.5) {
    this._releaseIn = Math.max(0, afterSec);
  }

  reset() {
    this.target = 'neutral';
    this._pending = null;
    this._releaseIn = null;
    this.weights = { neutral: 1, excited: 0, surprised: 0 };
  }

  dominant() {
    let best = 'neutral';
    let bw = -1;
    for (const e of EMOTIONS) {
      if (this.weights[e] > bw) {
        bw = this.weights[e];
        best = e;
      }
    }
    return best;
  }

  update(dt) {
    if (this._pending) {
      this._pendingIn -= dt;
      if (this._pendingIn <= 0) {
        this.target = this._pending;
        this._pending = null;
      }
    }
    if (this._releaseIn !== null) {
      this._releaseIn -= dt;
      if (this._releaseIn <= 0) {
        this._releaseIn = null;
        this._pending = null;
        this.target = 'neutral';
      }
    }
    const k = 1 - Math.exp(-this.rate * Math.max(0, dt));
    for (const e of EMOTIONS) {
      const goal = e === this.target ? 1 : 0;
      this.weights[e] += (goal - this.weights[e]) * k;
    }
    return this.weights;
  }
}

/**
 * 瞬きスケジューラ: 2.4〜4.5秒のランダム間隔、まぶた閉じ ≈ 120ms
 * update(dt) はまぶたの閉じ具合 0..1 を返す
 */
export class BlinkScheduler {
  constructor({
    rng = Math.random,
    minInterval = 2.4,
    maxInterval = 4.5,
    blinkDuration = 0.12,
    initialOffset = 0,
  } = {}) {
    this.rng = rng;
    this.minInterval = minInterval;
    this.maxInterval = maxInterval;
    this.blinkDuration = blinkDuration;
    this.blinkCount = 0;
    this.intervals = [];
    this._blinkT = -1; // <0: 開いている
    const first = this._rollInterval();
    this.intervals.push(first);
    this._wait = first + initialOffset;
  }

  _rollInterval() {
    return this.minInterval + this.rng() * (this.maxInterval - this.minInterval);
  }

  isBlinking() {
    return this._blinkT >= 0;
  }

  _closureAt(t) {
    return Math.min(1, Math.sin((t / this.blinkDuration) * Math.PI) * 1.35);
  }

  update(dt) {
    if (this._blinkT >= 0) {
      this._blinkT += dt;
      if (this._blinkT >= this.blinkDuration) {
        this._blinkT = -1;
        this._wait = this._rollInterval();
        this.intervals.push(this._wait);
        return 0;
      }
      // 0→1→0 の山形（約120ms）。中央付近で完全に閉じる
      return this._closureAt(this._blinkT);
    }
    this._wait -= dt;
    if (this._wait <= 0) {
      this._blinkT = Math.min(this.blinkDuration * 0.45, Math.max(0.015, -this._wait));
      this.blinkCount += 1;
      return this._closureAt(this._blinkT);
    }
    return 0;
  }
}

/**
 * 口パク: 音節っぽいランダムなリズムで開閉。speaking=false では閉じる
 */
export class MouthDriver {
  constructor({ rng = Math.random } = {}) {
    this.rng = rng;
    this.open = 0;
    this._target = 0;
    this._left = 0;
    this._isOpenPhase = false;
    this.syllables = 0;
  }

  update(dt, speaking, baseOpen = 0) {
    if (speaking) {
      this._left -= dt;
      if (this._left <= 0) {
        this._isOpenPhase = !this._isOpenPhase;
        if (this._isOpenPhase) {
          this._target = 0.35 + this.rng() * 0.65;
          this._left = 0.065 + this.rng() * 0.085;
          this.syllables += 1;
        } else {
          this._target = this.rng() < 0.25 ? 0.15 : 0;
          this._left = 0.03 + this.rng() * 0.055;
        }
      }
    } else {
      this._target = 0;
      this._left = 0;
      this._isOpenPhase = false;
    }
    const k = 1 - Math.exp(-28 * dt);
    this.open += (this._target - this.open) * k;
    return Math.max(this.open, baseOpen);
  }
}

/** 視線ターゲット選択: camera(正面) / race(レース方向=右上) / partner(相方) */
export function pickGazeTarget(rng = Math.random, hasPartner = true) {
  const r = rng();
  if (r < 0.4) return 'camera';
  if (r < 0.8) return 'race';
  return hasPartner ? 'partner' : 'camera';
}
