// 実況ブース（ワイプ）: ボクセル人型 2 人（若いお兄さんアナウンサー＋おじさんコメンテーター）を
// Three.js の BoxGeometry でコード構築し、プロシージャルにアニメーションさせる。
// 専用シーン＋専用カメラ＋小さな第2 canvas/renderer（CSS で角丸クリップ）。本編 renderer には触れない。
import * as THREE from 'three';
import {
  EmotionState,
  BlinkScheduler,
  MouthDriver,
  pickGazeTarget,
  resolveEmotion,
  estimateDisplayMs,
} from './booth_logic.js';

const SKIN = 0xf4c49c;
const SKIN_OLD = 0xe5b28e;

const matCache = new Map();
function mat(color) {
  if (!matCache.has(color)) {
    matCache.set(color, new THREE.MeshLambertMaterial({ color, vertexColors: true }));
  }
  return matCache.get(color);
}

/**
 * 面ごとの固定陰影付き BoxGeometry（ボクセルが「単色の箱の塊」に見えないよう面ごとに明暗差を付与）
 * BoxGeometry の面順: +X, -X, +Y(上面), -Y(底面), +Z(正面), -Z(背面)
 */
const FACE_SHADE = [0.87, 0.85, 1.07, 0.68, 1.0, 0.78];
function voxelGeo(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let f = 0; f < 6; f++) {
    const s = FACE_SHADE[f];
    for (let v = 0; v < 4; v++) {
      const idx = (f * 4 + v) * 3;
      cols[idx] = s;
      cols[idx + 1] = s;
      cols[idx + 2] = s;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** 原点が中心のボクセル箱を作る */
function box(w, h, d, color, x = 0, y = 0, z = 0, parent = null) {
  const m = new THREE.Mesh(voxelGeo(w, h, d), mat(color));
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}

function group(x = 0, y = 0, z = 0, parent = null) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  if (parent) parent.add(g);
  return g;
}

/**
 * ボクセル人型（頭・胴体・両腕[肩/肘の関節 Group 階層]・目[まぶた＋閉じまつ毛]・口）
 */
function buildPerson(cfg) {
  const root = group(cfg.x, 0, 0);
  const body = group(0, 0, 0, root); // 腰を軸に前後傾（lean）
  root.scale.setScalar(cfg.scale);

  // 胴体
  const torso = group(0, 0, 0, body);
  const chest = box(cfg.torsoW, 1.16, cfg.torsoD, cfg.jacket, 0, 0.58, 0, torso);
  if (cfg.shirt) {
    box(cfg.torsoW * 0.34, 0.98, 0.03, cfg.shirt, 0, 0.64, cfg.torsoD / 2 + 0.012, torso);
  }
  if (cfg.lapel) {
    for (const s of [-1, 1]) {
      const lp = box(0.11, 0.48, 0.035, cfg.lapel, s * (cfg.torsoW * 0.19), 0.86, cfg.torsoD / 2 + 0.016, torso);
      lp.rotation.z = s * -0.14;
    }
  }
  if (cfg.tie) {
    box(0.1, 0.54, 0.03, cfg.tie, 0, 0.78, cfg.torsoD / 2 + 0.028, torso);
    box(0.13, 0.1, 0.035, cfg.tie, 0, 1.04, cfg.torsoD / 2 + 0.03, torso);
  }
  if (cfg.vest) {
    box(cfg.torsoW * 0.96, 0.74, cfg.torsoD * 1.02, cfg.vest, 0, 0.46, 0, torso);
    box(0.055, 0.68, 0.025, 0xdec78b, 0, 0.46, cfg.torsoD * 0.51 + 0.016, torso); // ベストのボタンライン
  }
  // 首
  box(0.28, 0.18, 0.28, cfg.skin, 0, 1.2, 0, torso);

  // 頭
  const head = group(0, 1.22, 0, torso);
  box(0.82, 0.84, 0.78, cfg.skin, 0, 0.45, 0, head);
  // 髪
  box(0.88, 0.22, 0.84, cfg.hair, 0, 0.91, -0.02, head);
  box(0.88, 0.54, 0.22, cfg.hair, 0, 0.62, -0.32, head);
  if (cfg.hairStyle === 'young') {
    // 若いお兄さん：元気な立ち上がり前髪＋サイド
    box(0.54, 0.16, 0.24, cfg.hair, -0.08, 1.04, 0.28, head);
    box(0.28, 0.14, 0.2, cfg.hair, 0.18, 1.02, 0.3, head);
    box(0.13, 0.28, 0.34, cfg.hair, 0.41, 0.74, 0.02, head);
    box(0.13, 0.28, 0.34, cfg.hair, -0.41, 0.74, 0.02, head);
  } else {
    // おじさん：サイドに白髪混じり、頭頂は落ち着いた薄め
    box(0.13, 0.32, 0.52, cfg.hair, 0.41, 0.68, -0.04, head);
    box(0.13, 0.32, 0.52, cfg.hair, -0.41, 0.68, -0.04, head);
    box(0.62, 0.07, 0.5, cfg.skin, 0, 0.95, 0.1, head);
  }
  // 耳
  box(0.09, 0.22, 0.15, cfg.skin, 0.45, 0.43, 0, head);
  box(0.09, 0.22, 0.15, cfg.skin, -0.45, 0.43, 0, head);

  // 眉
  const brows = [];
  for (const side of [-1, 1]) {
    const b = box(0.25, 0.055, 0.035, cfg.browColor || cfg.hair, side * 0.2, 0.69, 0.405, head);
    brows.push(b);
  }

  // 目（白目＋瞳＋まぶた＋閉眼ライン）
  const eyes = [];
  for (const side of [-1, 1]) {
    const eyeG = group(side * 0.2, 0.5, 0.4, head);
    box(0.21, 0.17, 0.02, 0xffffff, 0, 0, 0, eyeG);
    const pupil = box(0.1, 0.12, 0.026, 0x161822, 0, 0, 0.012, eyeG);
    box(0.035, 0.035, 0.028, 0xffffff, 0.025, 0.03, 0.02, eyeG); // ハイライト
    const lid = box(0.23, 0.19, 0.042, cfg.skin, 0, 0.085, 0.028, eyeG); // 上端固定で下りるまぶた
    lid.scale.y = 0.001;
    const lash = box(0.24, 0.032, 0.046, 0x2a1b14, 0, -0.01, 0.03, eyeG); // 瞬き時の閉じ目ライン
    lash.visible = false;
    eyes.push({ g: eyeG, pupil, lid, lash, side });
  }

  // 口（開閉用グループ：暗い口内＋舌アクセント）
  const mouth = group(0, 0.21, 0.405, head);
  box(0.27, 0.055, 0.032, 0x4e141a, 0, 0, 0, mouth);
  const tongue = box(0.17, 0.024, 0.036, 0xd95b66, 0, -0.012, 0.004, mouth);
  tongue.visible = false;

  // 鼻
  box(0.11, 0.13, 0.09, cfg.skin === SKIN ? 0xe6af86 : 0xd19c78, 0, 0.36, 0.425, head);

  const extras = {};
  if (cfg.headset) {
    // ヘッドセット（ヘッドホン＋マイクブーム）
    const hp = 0x262a36;
    box(0.15, 0.36, 0.36, hp, 0.51, 0.45, 0, head);
    box(0.15, 0.36, 0.36, hp, -0.51, 0.45, 0, head);
    box(0.09, 0.14, 0.14, 0xff4d4f, 0.57, 0.45, 0, head);
    box(0.09, 0.14, 0.14, 0xff4d4f, -0.57, 0.45, 0, head);
    box(0.94, 0.085, 0.11, hp, 0, 1.06, -0.02, head);
    box(0.085, 0.26, 0.085, hp, 0.51, 0.98, 0, head);
    box(0.085, 0.26, 0.085, hp, -0.51, 0.98, 0, head);
    const boom = group(-0.51, 0.35, 0.12, head);
    box(0.055, 0.055, 0.44, hp, 0.06, -0.05, 0.2, boom).rotation.y = 0.25;
    box(0.15, 0.12, 0.15, 0x38bdf8, 0.22, -0.12, 0.39, boom); // マイク風防スポンジ
    extras.boom = boom;
  }
  if (cfg.glasses) {
    // 眼鏡（驚いた時に奥の目が見開くのがはっきり見える大きめフレーム）
    const fr = 0x1e2028;
    for (const side of [-1, 1]) {
      const gx = side * 0.2;
      box(0.34, 0.036, 0.032, fr, gx, 0.635, 0.455, head);
      box(0.34, 0.036, 0.032, fr, gx, 0.365, 0.455, head);
      box(0.036, 0.29, 0.032, fr, gx - 0.16, 0.5, 0.455, head);
      box(0.036, 0.29, 0.032, fr, gx + 0.16, 0.5, 0.455, head);
      box(0.042, 0.042, 0.42, fr, side * 0.41, 0.53, 0.22, head); // つる
    }
    box(0.1, 0.038, 0.032, fr, 0, 0.55, 0.455, head); // ブリッジ
    // 口ひげ（おじさんらしさ）
    box(0.34, 0.065, 0.048, 0x8a8d96, 0, 0.295, 0.425, head);
  }

  // 両腕（肩 Group → 上腕 → 肘 Group → 前腕 → 手）
  const armUpper = 0.5;
  const armLower = 0.48;
  const arms = [];
  for (const side of [-1, 1]) {
    const sh = group(side * (cfg.torsoW / 2 + 0.13), 1.03, 0.02, torso);
    box(0.31, 0.28, 0.32, cfg.jacket, 0, 0.0, 0, sh);
    box(0.26, armUpper, 0.26, cfg.jacket, 0, -armUpper / 2, 0, sh);
    const el = group(0, -armUpper, 0, sh);
    box(0.23, armLower, 0.23, cfg.sleeve || cfg.jacket, 0, -armLower / 2, 0, el);
    const hand = box(0.23, 0.2, 0.23, cfg.skin, 0, -armLower - 0.06, 0, el);
    arms.push({ sh, el, hand, side });
  }

  return { root, body, torso, chest, head, brows, eyes, mouth, tongue, arms, extras, cfg };
}

function makeSignTexture(text, bg, fg) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = typeof c.getContext === 'function' ? c.getContext('2d') : null;
  if (!g) return null;
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 64);
  g.strokeStyle = fg;
  g.lineWidth = 4;
  g.strokeRect(3, 3, 250, 58);
  g.fillStyle = fg;
  g.font = 'bold 34px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const GAZE = {
  camera: { yaw: 0, pitch: 0 },
  race: { yaw: 0.26, pitch: -0.2 },
};

export class BoothWipe {
  constructor({ canvas, frameEl = null, subtitleEl = null, commentary = null, rng = Math.random } = {}) {
    this.canvas = canvas;
    this.frameEl = frameEl;
    this.subtitleEl = subtitleEl;
    this.commentary = commentary;
    this.rng = rng;
    this.ok = false;
    this.enabled = false;
    this.t = 0;
    this.renderAcc = 1;
    this.renderedFrames = 0;
    this.lastW = 0;
    this.lastH = 0;
    this.sizeCheckAcc = 1;

    this.speech = { startAt: -99, until: -99, wasSpeaking: false, text: '', speaker: 'announcer' };
    this.subtitleUntil = -1;
    this.idleGestureWait = 3.5;
    this.lastEmotionSource = null;
    this.lastEmotion = 'neutral';
    this.lastSpeaker = 'announcer';

    this._buildScene();

    try {
      if (!canvas) throw new Error('no canvas element');
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'low-power',
      });
      this.renderer.setClearColor(0x1b2948, 1);
      const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
      this.renderer.setPixelRatio(Math.min(dpr, 2));
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // ignore shader pre-warm failure in non-WebGL test mocks
      }
      this.ok = true;
    } catch (err) {
      if (canvas) {
        console.warn('[booth] WebGL wipe unavailable, subtitle only:', err && err.message);
      }
      this.ok = false;
    }

    this.A = this._makeActor('announcer', this.announcer, { rate: 6.5, delay: 0, blinkOffset: 0 });
    this.C = this._makeActor('commentator', this.commentator, { rate: 4.5, delay: 0.35, blinkOffset: 1.4 });
    this.gaze = {
      A: { target: 'camera', until: 1.5, yaw: 0, pitch: 0 },
      C: { target: 'camera', until: 2.4, yaw: 0, pitch: 0 },
    };
    this.gesture = { name: null, t: 0, dur: 0 };
    this.annGesture = { t: -1, dur: 1.3 };

    if (typeof window !== 'undefined') {
      this._onWindowResize = () => {
        this.sizeCheckAcc = 99;
        this.renderAcc = 99;
      };
      window.addEventListener('resize', this._onWindowResize);
    }
  }

  _makeActor(name, person, { rate, delay, blinkOffset }) {
    return {
      name,
      person,
      emo: new EmotionState({ rate, delaySec: delay }),
      blink: new BlinkScheduler({ rng: this.rng, initialOffset: blinkOffset }),
      mouth: new MouthDriver({ rng: this.rng }),
      eyeScale: 1,
      lean: 0,
    };
  }

  _buildScene() {
    const scene = new THREE.Scene();
    this.scene = scene;
    scene.background = new THREE.Color(0x1b2948);

    // 2人の上半身が大きく見やすく収まるワイプ画角
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 50);
    this.camera.position.set(0, 1.56, 4.85);
    this.camera.lookAt(0, 1.38, 0);

    // ライト構成は起動時固定（増減・visible切替をしない）
    scene.add(new THREE.HemisphereLight(0xfff8ee, 0x6a7ea8, 1.55));
    const key = new THREE.DirectionalLight(0xfff0d8, 2.5);
    key.position.set(-2.4, 4.2, 5.2);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x7cc4ff, 0.95);
    rim.position.set(2.8, 3.0, -2.5);
    scene.add(rim);

    // 背景（ボクセル風放送ブースセット）
    box(8.0, 4.6, 0.2, 0x1b2948, 0, 1.8, -1.45, scene);
    box(8.0, 0.6, 0.22, 0x293f6e, 0, 0.55, -1.42, scene);
    for (let i = -3; i <= 3; i++) {
      box(0.2, 3.4, 0.1, i % 2 ? 0x264078 : 0x1f3460, i * 0.95, 2.0, -1.35, scene);
    }
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.36),
      new THREE.MeshBasicMaterial({ map: makeSignTexture('糸島GP 実況席', '#7a1f2b', '#ffe9a8') })
    );
    sign.position.set(0, 2.48, -1.24);
    scene.add(sign);

    // ON AIR ランプ（visible切替ではなくマテリアル発光色で点滅）
    box(0.5, 0.22, 0.08, 0x222630, 1.65, 2.48, -1.26, scene);
    this.onAirMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
    this.onAir = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.06), this.onAirMat);
    this.onAir.position.set(1.65, 2.48, -1.21);
    scene.add(this.onAir);

    // 実況デスク（画面下端までしっかり覆い隙間を作らず、手元・ペンが天板上に乗る高さ）
    box(5.4, 0.12, 1.0, 0xc88d50, 0, 0.68, 0.95, scene); // 天板 (上面 y=0.74)
    box(5.4, 1.35, 0.14, 0x1f8a7c, 0, -0.02, 1.38, scene); // フロントパネル
    box(5.4, 0.1, 0.16, 0xffd23f, 0, 0.68, 1.4, scene); // 金ライン
    // 卓上機材（アナウンサー側）＋メモ帳・湯呑み（コメンテーター側）
    box(0.46, 0.18, 0.3, 0x2b2f3a, -1.78, 0.82, 0.92, scene);
    box(0.09, 0.05, 0.02, 0x52c41a, -1.68, 0.86, 1.08, scene);
    box(0.055, 0.26, 0.055, 0x30343e, -0.32, 0.86, 0.88, scene); // 卓上マイク
    box(0.14, 0.15, 0.14, 0x9aa3b5, -0.32, 1.02, 0.88, scene);
    box(0.52, 0.035, 0.62, 0xfaf8f2, 1.28, 0.76, 0.98, scene); // メモ帳
    box(0.52, 0.04, 0.06, 0x3a6fd8, 1.28, 0.77, 0.7, scene);
    box(0.15, 0.2, 0.15, 0x4e8c6f, 0.42, 0.84, 0.96, scene); // 湯呑み

    // 1. 司会／アナウンサー：大きな体格の若いお兄さん、明るいオレンジジャケット＋ヘッドセット
    this.announcer = buildPerson({
      x: -1.04,
      scale: 1.13,
      torsoW: 1.24,
      torsoD: 0.66,
      jacket: 0xff7b29,
      lapel: 0xe06014,
      shirt: 0xffffff,
      tie: 0x24469c,
      skin: SKIN,
      hair: 0x2a1b12,
      hairStyle: 'young',
      headset: true,
    });

    // 2. コメンテーター：落ち着いたおじさん、眼鏡＋ベスト＋ジャケット
    this.commentator = buildPerson({
      x: 1.06,
      scale: 0.98,
      torsoW: 1.04,
      torsoD: 0.72,
      jacket: 0x556074,
      sleeve: 0x556074,
      shirt: 0xf4f1ea,
      vest: 0x704c30,
      skin: SKIN_OLD,
      hair: 0xc6c8d0,
      browColor: 0x7c7f88,
      hairStyle: 'old',
      glasses: true,
    });
    scene.add(this.announcer.root, this.commentator.root);

    // コメンテーターのペン（画面右側の手 side=+1 に持つ）
    const penArm = this.commentator.arms.find((a) => a.side === 1);
    this.pen = group(0, -0.56, 0.05, penArm.el);
    box(0.04, 0.04, 0.3, 0x1a1a24, 0, 0, 0.1, this.pen);
    box(0.046, 0.046, 0.06, 0xd9342b, 0, 0, 0.27, this.pen);
    this.pen.rotation.x = -0.35;
  }

  setEnabled(on) {
    const next = Boolean(on);
    const becameOn = !this.enabled && next;
    this.enabled = next;
    if (this.frameEl) this.frameEl.style.display = this.enabled ? '' : 'none';
    if (!this.enabled) {
      this.reset();
    } else if (becameOn) {
      this.sizeCheckAcc = 99;
      this.renderAcc = 99;
      this._poseNow();
      this.renderNow();
    }
  }

  reset() {
    this.speech = { startAt: -99, until: -99, wasSpeaking: false, text: '', speaker: 'announcer' };
    this.subtitleUntil = -1;
    this.gesture = { name: null, t: 0, dur: 0 };
    this.annGesture.t = -1;
    this.lastSpeaker = 'announcer';
    for (const a of [this.A, this.C]) a.emo.reset();
    this._renderSubtitle('', 'neutral', 'announcer');
  }

  /** 実況セリフ受信（CommentaryManager.onCommentary から） */
  onCommentary(entry) {
    if (!entry || !entry.text) return;
    const res = resolveEmotion(entry.emotion, entry.eventType);
    const speaker = entry.speaker === 'commentator' ? 'commentator' : 'announcer';
    this.lastEmotionSource = entry.emotionSource || res.source;
    this.lastEmotion = res.emotion;
    this.lastSpeaker = speaker;
    this.say(entry.text, res.emotion, speaker);
  }

  say(text, emotion = 'neutral', speaker = 'announcer') {
    const normSpeaker = speaker === 'commentator' ? 'commentator' : 'announcer';
    const dur = estimateDisplayMs(text) / 1000;
    this.speech = {
      startAt: this.t,
      until: this.t + dur,
      wasSpeaking: true,
      text,
      speaker: normSpeaker,
    };
    this.lastSpeaker = normSpeaker;
    this.subtitleUntil = this.t + dur + 0.4;
    this.A.emo.trigger(emotion);
    this.C.emo.trigger(emotion);
    if (normSpeaker === 'commentator') {
      // 掛け合いでコメンテーターが話す時：アナウンサーは相方を見て頷き、コメンテーターは正面へ話す
      this.gaze.A.target = 'partner';
      this.gaze.A.until = Math.min(dur, 2.8);
      this.gaze.C.target = 'camera';
      this.gaze.C.until = Math.min(dur, 2.4);
      this.gesture = { name: 'pen', t: 0, dur: Math.min(dur, 1.45) };
    } else {
      this.annGesture.t = 0;
    }
    this.renderAcc = 99;
    this._renderSubtitle(text, emotion, normSpeaker);
  }

  /** QA/デバッグ用: セリフなしで感情だけ強制（release しない） */
  forceEmotion(emotion) {
    const okA = this.A.emo.trigger(emotion);
    const okC = this.C.emo.trigger(emotion);
    if (!okA && !okC) return false;
    this.speech = { startAt: -99, until: -99, wasSpeaking: false, text: '', speaker: 'announcer' };
    this.lastEmotion = emotion;
    this.renderAcc = 99;
    return true;
  }

  _renderSubtitle(text, emotion, speaker = 'announcer') {
    const el = this.subtitleEl;
    if (!el) return;
    el.textContent = text || '';
    el.dataset.emotion = emotion || 'neutral';
    el.dataset.speaker = text ? (speaker || 'announcer') : '';
    el.classList.toggle('on', Boolean(text));
  }

  _isSpeaking() {
    const sp = this.speech;
    if (this.t < sp.startAt) return false;
    const textWindow = this.t < sp.until;
    const speech = this.commentary && this.commentary.speech;
    const voiceMode =
      this.commentary &&
      ((this.commentary.isVoiceEnabled && this.commentary.isVoiceEnabled()) ||
        (this.commentary.getMode && this.commentary.getMode() === 'voice'));
    if (voiceMode && speech && speech.isSupported() && speech.unlocked && sp.until > 0) {
      const busy = speech.speaking || speech.queue.length > 0 || this.t < sp.startAt + 0.6;
      return busy && this.t < sp.startAt + (sp.until - sp.startAt) * 1.6;
    }
    return textWindow;
  }

  _updateGaze(g, dt, partnerSign) {
    g.until -= dt;
    if (g.until <= 0) {
      g.target = pickGazeTarget(this.rng, true);
      g.until = 1.4 + this.rng() * 3.0;
    }
    const tgt = g.target === 'partner' ? { yaw: 0.36 * partnerSign, pitch: 0.02 } : GAZE[g.target];
    const k = 1 - Math.exp(-4.5 * dt);
    g.yaw += (tgt.yaw - g.yaw) * k;
    g.pitch += (tgt.pitch - g.pitch) * k;
  }

  _poseNow() {
    if (!this.announcer) return;
    const speaking = this._isSpeaking();
    this._poseAnnouncer(this.A.emo.weights, speaking, 0.016);
    this._poseCommentator(this.C.emo.weights, speaking, 0.016);
  }

  renderNow() {
    if (!this.ok || !this.enabled) return false;
    this._resize();
    if (!this.lastW || !this.lastH) return false;
    this.renderer.render(this.scene, this.camera);
    this.renderedFrames += 1;
    this.renderAcc = 0;
    return true;
  }

  update(dt) {
    if (!this.enabled) return;
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.t += dt;

    const speaking = this._isSpeaking();
    if (this.speech.wasSpeaking && !speaking) {
      // セリフ終了 → neutral へ滑らかに戻し、コメンテーターは小さな仕草を入れる
      this.speech.wasSpeaking = false;
      this.A.emo.release(0.35);
      this.C.emo.release(0.75);
      if (this.rng() < 0.8) {
        this.gesture = { name: this.rng() < 0.5 ? 'pen' : 'glasses', t: 0, dur: 1.3 + this.rng() * 0.45 };
      }
    } else if (!speaking && !this.gesture.name) {
      // 待機中も時々ペンや眼鏡の小さな仕草を入れる
      this.idleGestureWait -= dt;
      if (this.idleGestureWait <= 0) {
        this.idleGestureWait = 5.0 + this.rng() * 5.0;
        this.gesture = { name: this.rng() < 0.5 ? 'pen' : 'glasses', t: 0, dur: 1.25 + this.rng() * 0.4 };
      }
    }

    if (this.subtitleUntil > 0 && this.t > this.subtitleUntil && !speaking) {
      this.subtitleUntil = -1;
      this._renderSubtitle('', 'neutral', 'announcer');
    }

    const wa = this.A.emo.update(dt);
    const wc = this.C.emo.update(dt);

    this._updateGaze(this.gaze.A, dt, +1);
    this._updateGaze(this.gaze.C, dt, -1);

    if (!this.announcer) return; // WebGL不可: 字幕のみ
    this._poseAnnouncer(wa, speaking, dt);
    this._poseCommentator(wc, speaking, dt);

    if (this.onAirMat) {
      const lit = speaking || Math.floor(this.t * 1.2) % 2 === 0;
      this.onAirMat.color.setHex(lit ? 0xff3b3b : 0x52181c);
    }

    if (!this.ok) return;

    this.sizeCheckAcc += dt;
    if (!this.lastW || this.sizeCheckAcc > 0.4) {
      this.sizeCheckAcc = 0;
      if (this._resize()) {
        this.renderAcc = 99;
      }
    }
    if (!this.lastW) return; // 非表示（サイズ0）の間は描画しない

    // ワイプは 30fps 上限で描画（初回・リサイズ直後は即時描画）
    this.renderAcc += dt;
    if (this.renderedFrames === 0 || this.renderAcc >= 1 / 30 - 0.002) {
      this.renderAcc = 0;
      this.renderer.render(this.scene, this.camera);
      this.renderedFrames += 1;
    }
  }

  _resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) {
      this.lastW = 0;
      this.lastH = 0;
      return false;
    }
    if (w === this.lastW && h === this.lastH) return false;
    this.lastW = w;
    this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    return true;
  }

  _applyFace(actor, w, dt, gaze) {
    const p = actor.person;
    const closure = actor.blink.update(dt);
    const eyeScaleTarget = 1 + w.surprised * (p.cfg.glasses ? 0.58 : 0.48) + w.excited * 0.1;
    actor.eyeScale += (eyeScaleTarget - actor.eyeScale) * (1 - Math.exp(-14 * dt));
    for (const e of p.eyes) {
      e.g.scale.set(actor.eyeScale, actor.eyeScale, 1);
      // まぶた: 上端固定で closure に応じて下りる＋閉眼まつ毛ライン表示
      const lidH = 0.19;
      e.lid.scale.y = Math.max(0.001, closure);
      e.lid.position.y = 0.095 - (lidH * closure) / 2;
      e.lash.visible = closure > 0.25;
      e.lash.position.y = 0.095 - lidH * closure;
      e.pupil.position.x = gaze.yaw * 0.12;
      e.pupil.position.y = -gaze.pitch * 0.1;
    }
    for (const b of p.brows) {
      b.position.y = 0.69 + w.surprised * 0.095 + w.excited * 0.04;
      b.rotation.z = b.position.x > 0 ? w.excited * 0.12 - w.surprised * 0.1 : -w.excited * 0.12 + w.surprised * 0.1;
    }
    return closure;
  }

  _restFactor(w) {
    return Math.max(0, 1 - w.excited - w.surprised);
  }

  _poseAnnouncer(w, speaking, dt) {
    const A = this.A;
    const p = A.person;
    const t = this.t;
    const g = this.gaze.A;
    const activeSpeaker = this.speech?.speaker || 'announcer';
    const annSpeaking = speaking && activeSpeaker !== 'commentator';
    const comSpeaking = speaking && activeSpeaker === 'commentator';

    this._applyFace(A, w, dt, g);

    // 口パク（アナウンサー発話中のみ音節リズム開閉、コメンテーター発話中は聞いて閉じる）
    const open = A.mouth.update(dt, annSpeaking, w.surprised * 0.92 + w.excited * 0.15);
    p.mouth.scale.y = 1 + open * 4.5;
    p.mouth.scale.x = 1 - open * 0.2 + w.excited * 0.16;
    p.mouth.position.y = 0.21 - open * 0.042;
    p.tongue.visible = open > 0.28;

    // 呼吸（約 0.25Hz のサイン波で胴体と肩が上下）
    const breath = Math.sin(t * Math.PI * 2 * 0.25);
    p.torso.position.y = breath * 0.022;
    p.chest.scale.y = 1 + breath * 0.014;

    // 前傾（excited / マイク側へ乗り出し）／後傾（surprised で身を引く）
    const micLean = annSpeaking ? 0.08 + Math.sin(t * 2.3) * 0.03 : 0;
    const leanT = micLean + w.excited * 0.18 - w.surprised * 0.22;
    A.lean += (leanT - A.lean) * (1 - Math.exp(-8 * dt));
    p.body.rotation.x = A.lean;
    p.body.position.z = w.excited * 0.12 - w.surprised * 0.14 + (annSpeaking ? 0.04 : 0);

    // 頭: 穏やかな揺れ + 視線移動 + 感情（コメンテーター発話中は相づち頷き）
    const sway = Math.sin(t * 0.72) * 0.04;
    const listenNod = comSpeaking ? 0.055 * Math.max(0, Math.sin(t * 5.2)) : 0;
    p.head.rotation.y = g.yaw * 0.9 + sway + (annSpeaking ? Math.sin(t * 3.1) * 0.035 : 0);
    p.head.rotation.x =
      g.pitch * 0.8 +
      listenNod +
      Math.sin(t * 0.9 + 1) * 0.022 +
      (annSpeaking ? Math.sin(t * 6.4) * 0.03 : 0) -
      w.surprised * 0.09;
    p.head.rotation.z = Math.sin(t * 0.52) * 0.02 + w.excited * Math.sin(t * 9) * 0.045;

    // 両腕: neutral(卓上) / excited(両腕振り上げ) / surprised(身を引き手を開く) + 発話中の身振り
    const rest = this._restFactor(w);
    const ge = this.annGesture;
    let gest = 0;
    if (ge.t >= 0) {
      ge.t += dt;
      if (ge.t > ge.dur) ge.t = -1;
      else gest = Math.sin((ge.t / ge.dur) * Math.PI);
    }
    if (annSpeaking && ge.t < 0 && this.rng() < dt * 0.65) ge.t = 0;

    const osc = Math.sin(t * 7.8);
    for (const a of p.arms) {
      const s = a.side;
      const neutral = { sx: -0.78 + breath * 0.015, sz: s * 0.08, ex: -1.02 };
      const excited = { sx: -2.55 + osc * 0.2 * s, sz: s * (0.34 + osc * 0.1), ex: -0.3 + osc * 0.2 };
      const surprised = { sx: -1.05, sz: s * 0.68, ex: -1.32 };
      let sx = neutral.sx * rest + excited.sx * w.excited + surprised.sx * w.surprised;
      let sz = neutral.sz * rest + excited.sz * w.excited + surprised.sz * w.surprised;
      let ex = neutral.ex * rest + excited.ex * w.excited + surprised.ex * w.surprised;

      if (s === 1 && gest > 0 && rest > 0.2) {
        // 発話中の身振り（手を振る）
        const wave = Math.sin(t * 11.5) * 0.35;
        sx = sx * (1 - gest) + -1.85 * gest;
        sz = sz * (1 - gest) + 0.44 * gest;
        ex = ex * (1 - gest) + (-0.85 + wave) * gest;
      }
      if (s === -1 && gest > 0 && annSpeaking && rest > 0.2) {
        // マイクブーム側へ手を添える動き
        sx = sx * (1 - gest * 0.55) + -1.35 * gest * 0.55;
        ex = ex * (1 - gest * 0.55) + -1.45 * gest * 0.55;
      }
      a.sh.rotation.x = sx;
      a.sh.rotation.z = sz;
      a.el.rotation.x = ex;
      a.sh.position.y = 1.03 + breath * 0.016;
    }
  }

  _poseCommentator(w, speaking, dt) {
    const C = this.C;
    const p = C.person;
    const t = this.t;
    const g = this.gaze.C;
    const activeSpeaker = this.speech?.speaker || 'announcer';
    const comSpeaking = speaking && activeSpeaker === 'commentator';
    const annSpeaking = speaking && activeSpeaker !== 'commentator';

    this._applyFace(C, w, dt, g);

    // 口パク: 掛け合いでコメンテーター発話中は音節リズム開閉、普段は落ち着いて閉じる
    const open = C.mouth.update(
      dt,
      comSpeaking,
      w.surprised * 0.42 + (comSpeaking ? w.excited * 0.12 : 0)
    );
    p.mouth.scale.y = 1 + open * (comSpeaking ? 4.2 : 3.2);
    p.mouth.scale.x = 1 - open * 0.16 + w.excited * 0.1;
    p.mouth.position.y = 0.21 - open * 0.036;
    p.tongue.visible = open > 0.28;

    // 呼吸（約 0.25Hz、アナウンサーと位相をずらす）
    const breath = Math.sin(t * Math.PI * 2 * 0.25 + 1.3);
    p.torso.position.y = breath * 0.018;
    p.chest.scale.y = 1 + breath * 0.012;

    // 身を乗り出す（excited / 自身の発話中）／引く（surprised）
    const talkLean = comSpeaking ? 0.09 + Math.sin(t * 2.1) * 0.025 : annSpeaking ? 0.03 : 0;
    const leanT = w.excited * 0.16 - w.surprised * 0.18 + talkLean;
    C.lean += (leanT - C.lean) * (1 - Math.exp(-6 * dt));
    p.body.rotation.x = C.lean;
    p.body.position.z = w.excited * 0.1 - w.surprised * 0.13 + (comSpeaking ? 0.045 : 0);

    // 頭: 相づちのうなずき（アナウンサー発話中）／自身の発話中の語り揺れ／surprised で頭を横に振る
    const nodAmp = (annSpeaking ? 0.065 : comSpeaking ? 0.045 : 0.0) + w.excited * 0.15;
    const nod = nodAmp * Math.max(0, Math.sin(t * 5.6));
    const shake = w.surprised * Math.sin(t * 14.0) * 0.2;
    const talkYaw = comSpeaking ? Math.sin(t * 3.0) * 0.04 : 0;
    p.head.rotation.x = g.pitch * 0.8 + nod + Math.sin(t * 0.78) * 0.02 - w.surprised * 0.06;
    p.head.rotation.y = g.yaw * 0.9 + Math.sin(t * 0.58 + 2) * 0.035 + shake + talkYaw;
    p.head.rotation.z = Math.sin(t * 0.45 + 1) * 0.02;

    // 仕草（ペンを止める／眼鏡に触る／発話中の手振り）
    const gs = this.gesture;
    let gv = 0;
    if (gs.name) {
      gs.t += dt;
      if (gs.t > gs.dur) gs.name = null;
      else gv = Math.sin((gs.t / gs.dur) * Math.PI);
    }
    const rest = this._restFactor(w);
    const osc = Math.sin(t * 6.8);
    for (const a of p.arms) {
      const s = a.side;
      const neutral = { sx: -0.78, sz: s * 0.06, ex: -1.02 };
      const excited = { sx: -1.35 + osc * 0.12 * s, sz: s * 0.28, ex: -1.25 + osc * 0.12 };
      const surprised = { sx: -0.95, sz: s * 0.58, ex: -1.18 };
      let sx = neutral.sx * rest + excited.sx * w.excited + surprised.sx * w.surprised;
      let sz = neutral.sz * rest + excited.sz * w.excited + surprised.sz * w.surprised;
      let ex = neutral.ex * rest + excited.ex * w.excited + surprised.ex * w.surprised;

      if (comSpeaking && s === 1 && rest > 0.2) {
        // コメンテーター発話中: ペンを持った右手で解説ジェスチャー
        const wave = Math.sin(t * 8.4) * 0.2;
        sx = sx * 0.35 + (-1.35 + wave * 0.5) * 0.65;
        sz = sz * 0.35 + 0.28 * 0.65;
        ex = ex * 0.35 + (-1.15 + wave) * 0.65;
      } else if (s === -1 && gs.name === 'glasses' && gv > 0) {
        // 空いている左手(side=-1)で眼鏡フレームに触れる仕草
        sx = sx * (1 - gv) + -1.75 * gv;
        sz = sz * (1 - gv) + 0.46 * gv;
        ex = ex * (1 - gv) + -1.4 * gv;
      } else if (s === 1 && gs.name === 'pen' && gv > 0) {
        // 右手(side=+1)のペンを持ち上げて止める仕草
        sx = sx * (1 - gv) + -1.05 * gv;
        ex = ex * (1 - gv) + -1.25 * gv;
      } else if (s === 1 && rest > 0.5 && annSpeaking) {
        // アナウンサー発話中はメモにペンを走らせる細かい動き
        ex += Math.sin(t * 9.5) * 0.06;
      }
      a.sh.rotation.x = sx;
      a.sh.rotation.z = sz;
      a.el.rotation.x = ex;
      a.sh.position.y = 1.03 + breath * 0.014;
    }
  }

  getDebugState() {
    return {
      ok: this.ok,
      enabled: this.enabled,
      renderedFrames: this.renderedFrames,
      canvasSize: { w: this.lastW, h: this.lastH },
      announcer: {
        ...this.A.emo.weights,
        target: this.A.emo.target,
        mouth: this.A.mouth.open,
        blinks: this.A.blink.blinkCount,
        blinking: this.A.blink.isBlinking(),
        syllables: this.A.mouth.syllables,
        lean: this.A.lean,
        eyeScale: this.A.eyeScale,
      },
      commentator: {
        ...this.C.emo.weights,
        target: this.C.emo.target,
        mouth: this.C.mouth.open,
        blinks: this.C.blink.blinkCount,
        blinking: this.C.blink.isBlinking(),
        syllables: this.C.mouth.syllables,
        lean: this.C.lean,
        eyeScale: this.C.eyeScale,
      },
      speaking: this._isSpeaking(),
      speaker: this.speech?.speaker || 'announcer',
      lastSpeaker: this.lastSpeaker,
      gesture: this.gesture.name,
      lastEmotion: this.lastEmotion,
      lastEmotionSource: this.lastEmotionSource,
    };
  }
}
