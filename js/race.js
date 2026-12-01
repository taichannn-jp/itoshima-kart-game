// 糸島マリオカート風レースエンジン：レーサー管理・AI・物理・アイテム・周回判定
import * as THREE from 'three';
import * as G from './geo.js';
import * as X from './tex.js';
import {
  collide,
  createChickenMesh,
  createOysterShellMesh,
  createEggMesh,
  createYamakasaMesh,
  createMilkMesh,
  setupCourseItemBoxes,
  createAmaouMesh,
  createCharcoalMesh,
  createMiniMeotoMesh,
  createSquidMesh,
  createVegeBasketMesh,
  createCourseRibbonMesh,
} from './world.js';

export { COURSE_WIDTH, OFFCOURSE_SPEED_RATIO, courseDistance, isOffCourse } from './geo.js';
export { createCourseRibbonMesh } from './world.js';

const {
  groundH,
  terrainH,
  clamp,
  lerp,
} = G;

export const angDiff = (a, b) => {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

// レーサー定義（計6台・台ごとの腕前・個性パラメータ設定）
export const RACER_CONFIGS = [
  { id: 'p1', name: '糸島トゥクトゥク (YOU)', isAI: false, num: '1', primary: '#12b5a8', stripe1: '#ff4f8b', stripe2: '#ffd23f', accent: '#ffffff' },
  { id: 'ai1', name: 'いとゴン号', isAI: true, num: '2', primary: '#2bb673', stripe1: '#ffd23f', stripe2: '#ffffff', accent: '#005826',
    speedMult: 1.01, cornerSkill: 1.05, avoidSkill: 1.0, aggression: 1.0 },
  { id: 'ai2', name: '岐志カキ小屋号', isAI: true, num: '3', primary: '#708090', stripe1: '#ff7a45', stripe2: '#ffffff', accent: '#ffa940',
    speedMult: 1.04, cornerSkill: 0.95, avoidSkill: 0.88, aggression: 1.18 },
  { id: 'ai3', name: '糸島あまおう号', isAI: true, num: '4', primary: '#e63946', stripe1: '#ffffff', stripe2: '#a8dadc', accent: '#ffffff',
    speedMult: 1.0, cornerSkill: 1.18, avoidSkill: 1.35, aggression: 0.95 },
  { id: 'ai4', name: '波多江快速号', isAI: true, num: '5', primary: '#1d3557', stripe1: '#ffd166', stripe2: '#457b9d', accent: '#f1faee',
    speedMult: 1.06, cornerSkill: 0.92, avoidSkill: 0.95, aggression: 1.12 },
  { id: 'ai5', name: '雷山マスター号', isAI: true, num: '6', primary: '#5e35b1', stripe1: '#ffb300', stripe2: '#d81b60', accent: '#ede7f6',
    speedMult: 1.03, cornerSkill: 1.22, avoidSkill: 1.1, aggression: 1.05 },
];

export class RaceManager {
  constructor(scene, audioManager, courseId = 'peninsula') {
    this.scene = scene;
    this.audio = audioManager;
    this.state = 'COUNTDOWN'; // COUNTDOWN, RACING, FINISHED, RESULT
    this.countdownTimer = 3.8; // 3, 2, 1, GO!
    this.raceTime = 0;
    this.racers = [];
    this.activeProjectiles = []; // 卵・牡蠣殻
    this.activeChickens = [];    // コース上を歩くニワトリ
    this.activeTraps = [];       // 牡蠣殻・あまおう・炭火・夫婦岩
    this.particlePool = [];
    this.onRaceEndCallback = null;
    this.onRaceEvent = null;
    this.isWrongWay = false;
    this.playerInkTimer = 0;     // イカ墨による視界妨害タイマー
    this.resultShown = false;
    this.itemHistory = [];       // 直近のアイテム使用・命中・空振り履歴（時刻つき）
    this.playerBestLapTime = Infinity;

    this.loadCourse(courseId);
  }

  recordItemHistory(entry) {
    if (!entry) return;
    this.itemHistory.push({
      ...entry,
      at: Math.round((Number(this.raceTime) || 0) * 100) / 100,
    });
    if (this.itemHistory.length > 24) {
      this.itemHistory.shift();
    }
  }

  getItemHistory() {
    return [...this.itemHistory];
  }

  emitEvent(type, detail = null) {
    if (typeof this.onRaceEvent === 'function') {
      this.onRaceEvent(type, detail);
    }
  }

  // 指定コースのロードとグリッド再配置
  loadCourse(courseId = 'peninsula', world = null) {
    this.currentCourseId = courseId || 'peninsula';
    this.course = G.getCourse(this.currentCourseId);
    this.circuitSamples = this.course.samples;
    this.circuitLength = this.course.length;
    this.checkpoints = this.course.checkpoints;
    this.totalLaps = this.course.laps || 3;
    this.countdownTimer = 3.8;
    this.raceTime = 0;
    this.state = 'COUNTDOWN';
    this.resultShown = false;
    this.isWrongWay = false;
    this.playerInkTimer = 0;
    this.itemHistory = [];
    this.playerBestLapTime = Infinity;

    const s0 = this.circuitSamples[0];
    const th = Math.atan2(s0.tx, s0.tz);

    if (this.racers.length === 0) {
      this.initRacers();
    } else {
      RACER_CONFIGS.forEach((cfg, idx) => {
        const r = this.racers[idx];
        const row = Math.floor(idx / 2);
        const col = idx % 2;
        const lateralOff = (col === 0 ? -3.0 : 3.0);
        const forwardOff = -4.0 - row * 7.0;

        const gx = s0.x + s0.nx * lateralOff + s0.tx * forwardOff;
        const gz = s0.z + s0.nz * lateralOff + s0.tz * forwardOff;
        const gy = groundH(gx, gz);

        r.x = gx; r.y = gy; r.z = gz; r.h = th;
        r.vx = r.vz = r.vy = r.speed = 0;
        r.steer = r.pitch = r.roll = r.spin = 0;
        r.grounded = true;
        r.drift = 0; r.driftDir = 0; r.driftTime = 0; r.miniTurboLevel = 0;
        r.spinTimer = 0; r.boostTimer = 0; r.invincibleTimer = 0;
        r.giantTimer = 0; r.yamakasaTimer = 0; r.porkTimer = 0;
        r.charcoalSlowTimer = 0; r.aiSquidBlindTimer = 0; r.squashTimer = 0;
        r.curScaleXZ = 1.0; r.curScaleY = 1.0;
        r.item = null; r.itemRolling = false; r.itemRollTimer = 0; r.itemRollDisplay = null;
        r.lap = 0; r.nextCp = 1; r.passedCpCount = 0;
        r.s = Math.max(0, forwardOff);
        r.totalProgress = forwardOff;
        r.rank = idx + 1;
        r.finished = false;
        r.finishTime = 0;
        r.lapTimes = [0, 0, 0, 0, 0];
        r.currentLapTime = 0;
        r.aiStuckTimer = 0; r.aiUnstuckTimer = 0;
        r.isOffCourse = false; r.courseDist = 0;

        if (r.carGroup) {
          r.carGroup.position.set(gx, gy, gz);
          r.carGroup.rotation.y = th;
        }
      });
    }

    // 投擲物・トラップの全撤去
    this.activeProjectiles.forEach(p => { if (p.mesh && this.scene) this.scene.remove(p.mesh); });
    this.activeChickens.forEach(c => { if (c.mesh && this.scene) this.scene.remove(c.mesh); });
    this.activeTraps.forEach(t => { if (t.mesh && this.scene) this.scene.remove(t.mesh); });
    this.activeProjectiles = [];
    this.activeChickens = [];
    this.activeTraps = [];

    if (world) {
      setupCourseItemBoxes(world, this.scene, this.course);
      if (world.setCourseRibbon) world.setCourseRibbon(this.currentCourseId);
    }
  }

  // レーサーの初期化とスタートグリッド配置
  initRacers() {
    const s0 = this.circuitSamples[0];
    const th = Math.atan2(s0.tx, s0.tz);

    RACER_CONFIGS.forEach((cfg, idx) => {
      // 2列グリッド配置（左・右に交互、後方に間隔を空けて並ぶ）
      const row = Math.floor(idx / 2);
      const col = idx % 2;
      const lateralOff = (col === 0 ? -3.0 : 3.0);
      const forwardOff = -4.0 - row * 7.0;

      const gx = s0.x + s0.nx * lateralOff + s0.tx * forwardOff;
      const gz = s0.z + s0.nz * lateralOff + s0.tz * forwardOff;
      const gy = groundH(gx, gz);

      // トゥクトゥク3Dモデルの構築
      const { carGroup, rig, wF, wL, wR, drv, auraMesh, boostFlames, yamakasaMesh } = this.createKartModel(cfg);
      carGroup.position.set(gx, gy, gz);
      carGroup.rotation.y = th;
      this.scene.add(carGroup);

      const racer = {
        ...cfg,
        carGroup, rig, wF, wL, wR, drv, auraMesh, boostFlames, yamakasaMesh,
        x: gx, y: gy, z: gz, h: th,
        vx: 0, vz: 0, vy: 0,
        speed: 0, steer: 0, pitch: 0, roll: 0, spin: 0,
        grounded: true,
        drift: 0, driftDir: 0, driftTime: 0, miniTurboLevel: 0,
        spinTimer: 0,
        boostTimer: 0,
        invincibleTimer: 0,
        giantTimer: 0,
        yamakasaTimer: 0,
        porkTimer: 0,
        charcoalSlowTimer: 0,
        aiSquidBlindTimer: 0,
        squashTimer: 0,
        curScaleXZ: 1.0,
        curScaleY: 1.0,
        item: null,
        itemRolling: false,
        itemRollTimer: 0,
        itemRollDisplay: null,
        lap: 0,
        nextCp: 1,
        passedCpCount: 0,
        s: Math.max(0, forwardOff),
        totalProgress: forwardOff,
        rank: idx + 1,
        finished: false,
        finishTime: 0,
        lapTimes: [0, 0, 0, 0, 0],
        currentLapTime: 0,
        // AI固有パラメータ
        laneOffset: (Math.random() - 0.5) * 5.0,
        aiAggression: (cfg.aggression || 1.0) * (0.96 + Math.random() * 0.08),
        aiItemDecisionTimer: 1.0 + Math.random() * 2.0,
        aiStuckTimer: 0,
        aiUnstuckTimer: 0,
        aiUnstuckDir: 1.0,
        isOffCourse: false,
        courseDist: 0,
      };

      this.racers.push(racer);
    });

    this.player = this.racers[0];
  }

  // トゥクトゥクの3Dモデル生成
  createKartModel(cfg) {
    const car = new THREE.Group();
    const rig = new THREE.Group();
    car.add(rig);

    const bodyT = X.bodyCustomTex(cfg);
    const bodyM = new THREE.MeshLambertMaterial({ map: bodyT });
    const dark = new THREE.MeshLambertMaterial({ color: 0x222225 });
    const mk = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      rig.add(m);
      return m;
    };

    // シャシー・ボディ
    mk(new THREE.BoxGeometry(1.5, 0.12, 2.6), dark, 0, 0.42, -0.1);
    mk(new THREE.BoxGeometry(1.5, 0.75, 1.7), bodyM, 0, 0.8, -0.55);
    mk(new THREE.BoxGeometry(0.95, 0.85, 1.0), bodyM, 0, 0.82, 1.0);
    mk(new THREE.BoxGeometry(0.7, 0.5, 0.5), bodyM, 0, 0.7, 1.55);

    // シート
    const seatM = new THREE.MeshLambertMaterial({ color: 0xb02a3a });
    mk(new THREE.BoxGeometry(1.3, 0.3, 0.7), seatM, 0, 1.2, -1.0);
    mk(new THREE.BoxGeometry(1.3, 0.55, 0.15), seatM, 0, 1.5, -1.38);
    mk(new THREE.BoxGeometry(0.5, 0.25, 0.5), seatM, 0, 1.1, 0.2);

    // キャノピー屋根
    const roofMats = [0, 1, 2, 3, 4, 5].map(i =>
      i === 2 ? new THREE.MeshLambertMaterial({ map: X.canopyTex() }) : new THREE.MeshLambertMaterial({ color: cfg.primary })
    );
    mk(new THREE.BoxGeometry(1.95, 0.09, 2.75), roofMats, 0, 2.15, -0.15);

    // ピラー
    const poleG = new THREE.CylinderGeometry(0.035, 0.035, 1.2, 6);
    const poleM = new THREE.MeshLambertMaterial({ color: 0xcccccc });
    for (const [x, z] of [[-0.85, 1.0], [0.85, 1.0], [-0.85, -1.35], [0.85, -1.35]]) mk(poleG, poleM, x, 1.55, z);

    // ヘッドライト
    mk(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff4c0 }), 0, 0.95, 1.8);

    // 車輪
    const tireM = new THREE.MeshLambertMaterial({ map: X.tireTex() });
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.2, 16); wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.22, 8); rimGeo.rotateZ(Math.PI / 2);
    const rimM = new THREE.MeshLambertMaterial({ color: 0xd9d9d9 });
    const mkWheel = (x, z) => {
      const sg = new THREE.Group(); sg.position.set(x, 0.34, z); rig.add(sg);
      const spin = new THREE.Group(); sg.add(spin);
      const w = new THREE.Mesh(wheelGeo, tireM); w.castShadow = true;
      const r = new THREE.Mesh(rimGeo, rimM); spin.add(w, r);
      return { steer: sg, spin };
    };
    const wF = mkWheel(0, 1.25), wL = mkWheel(-0.88, -0.9), wR = mkWheel(0.88, -0.9);

    // ハンドルバー
    const bar = mk(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), poleM, 0, 1.25, 0.75);
    bar.rotation.z = Math.PI / 2;

    // ドライバー
    const drv = new THREE.Group(); rig.add(drv);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.35, 4, 8), new THREE.MeshLambertMaterial({ color: cfg.stripe1 }));
    torso.position.set(0, 1.55, 0.15); torso.castShadow = true;
    const hd = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshLambertMaterial({ color: 0xe0b08c }));
    hd.position.set(0, 2.0, 0.15); hd.castShadow = true;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.08, 10), new THREE.MeshLambertMaterial({ color: cfg.primary }));
    cap.position.set(0, 2.1, 0.15);
    drv.add(torso, hd, cap);

    // 無敵オーラメッシュ（天然真鯛使用時に点灯）
    const auraGeo = new THREE.SphereGeometry(2.3, 16, 12);
    const auraMat = new THREE.MeshBasicMaterial({
      color: 0xffd700, transparent: true, opacity: 0,
      wireframe: true, side: THREE.DoubleSide,
    });
    const auraMesh = new THREE.Mesh(auraGeo, auraMat);
    auraMesh.position.set(0, 1.1, 0);
    rig.add(auraMesh);

    // ブースト排気炎（またいちの塩・ミニターボ使用時に点灯）
    const flameGeo = new THREE.ConeGeometry(0.25, 1.2, 6);
    flameGeo.rotateX(-Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({ color: 0x40a9ff, transparent: true, opacity: 0 });
    const flameL = new THREE.Mesh(flameGeo, flameMat); flameL.position.set(-0.4, 0.5, -1.6);
    const flameR = new THREE.Mesh(flameGeo, flameMat); flameR.position.set(0.4, 0.5, -1.6);
    rig.add(flameL, flameR);
    const boostFlames = { flameL, flameR, flameMat };

    // 前原の山笠（キラー突進時に車体全体を覆う神輿3Dモデル）
    const yamakasaMesh = createYamakasaMesh();
    yamakasaMesh.position.set(0, 0.25, 0);
    yamakasaMesh.scale.set(1.2, 1.2, 1.2);
    yamakasaMesh.visible = false;
    rig.add(yamakasaMesh);

    return { carGroup: car, rig, wF, wL, wR, drv, auraMesh, boostFlames, yamakasaMesh };
  }

  // レースのメイン更新処理（毎フレーム実行）
  update(dt, keys, world) {
    if (this.playerInkTimer > 0) this.playerInkTimer -= dt;

    if (this.state === 'COUNTDOWN') {
      this.updateCountdown(dt, keys);
    } else if (this.state === 'RACING') {
      this.raceTime += dt;
      this.updateRacers(dt, keys, world);
      this.updateItemsAndProjectiles(dt);
      this.checkItemBoxCollisions(world);
      this.updateRanks();
      this.checkRaceCompletion();
    } else if (this.state === 'FINISHED') {
      this.raceTime += dt;
      this.updateRacers(dt, {}, world); // プレイヤーは自動巡航
      this.updateItemsAndProjectiles(dt);
    }
  }

  // スタートカウントダウン
  updateCountdown(dt, keys) {
    const prevSec = Math.ceil(this.countdownTimer);
    this.countdownTimer -= dt;
    const curSec = Math.ceil(this.countdownTimer);

    // シグナル音
    if (prevSec !== curSec && curSec >= 1 && curSec <= 3) {
      if (this.audio && this.audio.beep) this.audio.beep(880, 0.15);
    }

    if (this.countdownTimer <= 0) {
      this.state = 'RACING';
      if (this.audio && this.audio.beepGo) this.audio.beepGo();
      // ロケットスタート判定（GOの瞬間にWキー/上キーを押していると加速ブースト）
      const rocketStart = Boolean(keys.KeyW || keys.ArrowUp);
      if (rocketStart) {
        this.player.boostTimer = 1.8;
        if (this.audio && this.audio.boost) this.audio.boost();
      }
      this.emitEvent('race_start', { rocketStart });
    }
  }

  // 各レーサーの挙動更新
  updateRacers(dt, keys, world) {
    this.racers.forEach((r, idx) => {
      if (r.isAI) {
        this.updateAIRacer(r, dt, world);
      } else {
        this.updatePlayerRacer(r, dt, keys);
      }
      this.updateRacerPhysics(r, dt);
      this.updateRacerVisuals(r, dt);
      this.updateProgressAndCheckpoints(r);
    });

    // レーサー同士の押し合い衝突
    for (let i = 0; i < this.racers.length; i++) {
      for (let j = i + 1; j < this.racers.length; j++) {
        this.resolveRacerCollision(this.racers[i], this.racers[j]);
      }
    }

    // JR筑肥線 電車との衝突判定（プレイヤーおよび全AI）
    if (world && world.train && world.train.cars) {
      for (const r of this.racers) {
        if (r.spinTimer > 0) continue;
        for (const car of world.train.cars) {
          const cx = car.getX ? car.getX() : car.x;
          const cz = car.z;
          const dx = Math.abs(r.x - cx);
          const dz = Math.abs(r.z - cz);
          if (dx < 11.2 && dz < 2.3) {
            // 電車に轢かれたらダウン（激しいスピン＋タイムロス）！
            r.spinTimer = 2.0;
            r.speed = 0;
            const pushDirX = r.x >= cx ? 1 : -1;
            const pushDirZ = r.z >= cz ? 1 : -1;
            r.vx = pushDirX * 22.0;
            r.vz = pushDirZ * 22.0;
            if (this.audio && this.audio.hit) this.audio.hit();
            this.emitEvent('crash', {
              targetId: r.id,
              targetName: r.name,
              targetIsPlayer: !r.isAI,
              source: 'train',
            });
            break;
          }
        }
      }
    }
  }

  // プレイヤー操作
  updatePlayerRacer(r, dt, keys) {
    if (r.spinTimer > 0) {
      r.spinTimer -= dt;
      r.steer = 0;
      return;
    }

    let thr = (keys.KeyW || keys.ArrowUp) ? 1 : 0;
    let brk = (keys.KeyS || keys.ArrowDown) ? 1 : 0;
    let str = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
    const hb = keys.Space ? 1 : 0;

    // ドリフト・ミニターボシステム
    if (hb && Math.abs(r.speed) > 10 && str !== 0) {
      if (!r.drift) {
        r.drift = 1;
        r.driftDir = str;
        r.driftTime = 0;
      }
      r.driftTime += dt;
      // ドリフト時間に応じてミニターボがチャージ
      if (r.driftTime > 2.2) r.miniTurboLevel = 2; // 青/赤ターボ
      else if (r.driftTime > 1.0) r.miniTurboLevel = 1;
    } else {
      if (r.drift && r.miniTurboLevel > 0) {
        // ドリフト解除でミニターボ発動！
        const turboDuration = r.miniTurboLevel === 2 ? 2.0 : 1.0;
        r.boostTimer = Math.max(r.boostTimer, turboDuration);
        if (this.audio && this.audio.boost) this.audio.boost();
      }
      r.drift = 0;
      r.driftTime = 0;
      r.miniTurboLevel = 0;
    }

    // アイテム使用キー（Shift または L）
    if ((keys.ShiftLeft || keys.ShiftRight || keys.KeyL) && !r.itemUsed) {
      r.itemUsed = true;
      const isBackwards = brk > 0;
      this.useItem(r, isBackwards);
    }
    if (!keys.ShiftLeft && !keys.ShiftRight && !keys.KeyL) {
      r.itemUsed = false;
    }

    r.inputThr = thr;
    r.inputBrk = brk;
    r.inputStr = str;
  }

  // AIレーサー思考（強化版：レーシングライン最適化・イン攻め・ブレーキング判断・スリップストリーム＆混戦オーバーテイク・終盤リスク判断・電車予測停止・リカバリー高速化・アイテム戦略）
  updateAIRacer(r, dt, world) {
    if (r.spinTimer > 0) {
      r.spinTimer -= dt;
      r.inputThr = 0;
      r.inputStr = 0;
      return;
    }

    // 1. 壁・障害物接触時のスタック検知と高速リカバリー
    if (r.aiUnstuckTimer > 0) {
      r.aiUnstuckTimer -= dt;
      r.inputThr = 0;
      r.inputBrk = 1; // バック
      r.inputStr = r.aiUnstuckDir || 1.0;
      return;
    }
    if (Math.abs(r.speed) < 2.0 && r.inputThr > 0) {
      r.aiStuckTimer = (r.aiStuckTimer || 0) + dt;
      // 1.0s超でリカバリー発動（テスト race_sim 互換）
      if (r.aiStuckTimer > 1.0) {
        r.aiUnstuckTimer = 0.85; // より高速に復帰（従来1.2sから最適化）
        r.aiStuckTimer = 0;
        // コースセンター方向に向くようにリカバリー操舵
        const sCurrent = this.circuitSamples[Math.floor((r.s / this.circuitLength) * this.circuitSamples.length) % this.circuitSamples.length];
        const toCenterX = sCurrent.x - r.x;
        const toCenterZ = sCurrent.z - r.z;
        const centerAngle = Math.atan2(toCenterX, toCenterZ);
        const relAngle = angDiff(r.h, centerAngle);
        r.aiUnstuckDir = (relAngle >= 0 ? -1.0 : 1.0);
        return;
      }
    } else {
      r.aiStuckTimer = Math.max(0, (r.aiStuckTimer || 0) - dt * 2.0);
    }

    // 2. マルチサンプリング先読み（車速に応じた前方先読みでカーブとブレーキングポイントを予測）
    const curSpeed = Math.max(0, r.speed);
    const lookNear = 20.0 + curSpeed * 0.6;
    const lookMid = lookNear + 18.0;
    const lookFar = lookMid + 24.0;
    const sNear = (r.s + lookNear) % this.circuitLength;
    const sMid = (r.s + lookMid) % this.circuitLength;
    const sFar = (r.s + lookFar) % this.circuitLength;

    let ptNear = this.circuitSamples[0], bdNear = 1e9;
    let ptMid = this.circuitSamples[0], bdMid = 1e9;
    let ptFar = this.circuitSamples[0], bdFar = 1e9;
    for (const s of this.circuitSamples) {
      const dn = Math.abs(s.s - sNear);
      if (dn < bdNear) { bdNear = dn; ptNear = s; }
      const dm = Math.abs(s.s - sMid);
      if (dm < bdMid) { bdMid = dm; ptMid = s; }
      const df = Math.abs(s.s - sFar);
      if (df < bdFar) { bdFar = df; ptFar = s; }
    }

    // カーブ曲率と旋回方向（左カーブか右カーブか）の判定
    const nearAngle = Math.atan2(ptNear.tx, ptNear.tz);
    const midAngle = Math.atan2(ptMid.tx, ptMid.tz);
    const farAngle = Math.atan2(ptFar.tx, ptFar.tz);
    const nearToMidCurv = angDiff(nearAngle, midAngle);
    const midToFarCurv = angDiff(midAngle, farAngle);
    const totalCurvature = Math.abs(nearToMidCurv) + Math.abs(midToFarCurv);

    // 3. レーシングライン最適化：アウト・イン・アウト＆コーナーイン側狙い
    // 左カーブ（diff < 0）ならイン側はコース左、右カーブならイン側へ寄せる
    const turnDir = Math.sign(nearToMidCurv + midToFarCurv);
    const cornerAggro = (r.cornerSkill || 1.0);

    // カーブ中はイン側を狙うオフセット、ストレートではパーソナルレーンオフセット
    // コース外時はコース中心線（dynamicLane = 0）へ直行
    let dynamicLane = r.isOffCourse ? 0 : ((r.laneOffset || 0) * 0.3);
    if (!r.isOffCourse && Math.abs(turnDir) > 0.05 && totalCurvature > 0.15) {
      // 右カーブなら右側（イン=+）、左カーブなら左側（イン=-）
      const maxInCut = 3.2 * clamp(cornerAggro, 0.8, 1.25);
      dynamicLane = turnDir * maxInCut;
    }

    // 目標座標（動的レーンオフセット反映）
    const tx = ptNear.x + ptNear.nx * dynamicLane;
    const tz = ptNear.z + ptNear.nz * dynamicLane;
    let targetAngle = Math.atan2(tx - r.x, tz - r.z);

    // コース外にいるときは、進行方向に対して無理のない緩やかな復帰角度（約16度以内）でコースへ戻る
    if (r.isOffCourse) {
      const trackAngle = Math.atan2(ptNear.tx, ptNear.tz);
      const retDiff = angDiff(trackAngle, targetAngle);
      targetAngle = trackAngle + clamp(retDiff, -0.28, 0.28);
    }

    let strDiff = angDiff(r.h, targetAngle);

    // 4. 混戦時のオーバーテイク＆スリップストリーム＆障害物回避
    let dodgeBias = 0;
    const avoidDist = 34.0;
    const fx = Math.sin(r.h), fz = Math.cos(r.h);
    const rx = -Math.cos(r.h), rz = Math.sin(r.h);

    // 他のレーサーとの位置関係（スリップストリーム・追い抜きライン取り）
    let inSlipstream = false;
    for (const rival of this.racers) {
      if (rival === r) continue;
      const dx = rival.x - r.x, dz = rival.z - r.z;
      const fwd = dx * fx + dz * fz;
      const lat = dx * rx + dz * rz;
      // 前方 2m〜22m のライバル
      if (fwd > 2.0 && fwd < 22.0 && Math.abs(lat) < 3.2) {
        inSlipstream = true;
        // 追い抜き（横の空いているスペースへ進路変更）
        dodgeBias += (lat >= 0 ? -1.2 : 1.2) * (1.0 - fwd / 24.0) * (r.aiAggression || 1.0);
      }
    }

    // ニワトリ検知＆回避
    if (this.activeChickens) {
      for (const ch of this.activeChickens) {
        const dx = ch.x - r.x, dz = ch.z - r.z;
        const fwd = dx * fx + dz * fz;
        if (fwd > 2.0 && fwd < avoidDist) {
          const lat = dx * rx + dz * rz;
          if (Math.abs(lat) < 3.4) {
            dodgeBias += (lat >= 0 ? -1.0 : 1.0) * (1.0 - fwd / avoidDist);
          }
        }
      }
    }

    // 牡蠣殻トラップ検知＆回避
    if (this.activeTraps) {
      for (const tr of this.activeTraps) {
        const dx = tr.x - r.x, dz = tr.z - r.z;
        const fwd = dx * fx + dz * fz;
        if (fwd > 2.0 && fwd < avoidDist * 0.8) {
          const lat = dx * rx + dz * rz;
          if (Math.abs(lat) < 3.0) {
            dodgeBias += (lat >= 0 ? -1.0 : 1.0) * (1.0 - fwd / (avoidDist * 0.8));
          }
        }
      }
    }

    // 5. 踏切インテリジェント判断（電車が近い時は安全に停止・待機、通過余裕があれば加速突破）
    if (world && world.train) {
      const dFumikiri = Math.hypot(r.x - 620, r.z - 230);
      if (dFumikiri < 45.0 && Math.abs(r.z - 230) < 25.0) {
        // 電車の接近度合いを評価
        const trainNear = world.train.cars && world.train.cars.some(c => Math.hypot(c.x - 620, c.z - 230) < 60.0);
        const crossingClosing = world.train.crossingActive || trainNear;
        if (crossingClosing) {
          // 踏切手前なら安全に停止・待機
          if (dFumikiri > 10.0) {
            r.inputThr = 0;
            r.inputBrk = 1.0;
            r.inputStr = 0;
            return;
          }
        }
      }
    }

    // 回避ステアリングを反映（物理エンジンのステアリング極性に合わせた操舵制御）
    const avoidFactor = (r.avoidSkill || 1.0);
    strDiff += clamp(dodgeBias * 0.9 * avoidFactor, -1.2, 1.2);
    r.inputStr = -clamp(strDiff * (2.8 * (r.cornerSkill || 1.0)), -1, 1);

    // 6. 状況に応じた速度制御・ブレーキングポイント・終盤リスクテイク
    const playerProgress = this.player.totalProgress;
    const myProgress = r.totalProgress;
    const lead = myProgress - playerProgress;
    const isLateRace = (r.lap >= 2 || (this.raceTime > 60 && r.rank > 1));
    const riskTaking = isLateRace ? 1.14 : 1.0;

    let targetSpeed = 27.2 * (r.speedMult || 1.0) * (r.aiAggression || 1.0) * riskTaking;
    const hasImmunity = (r.porkTimer > 0 || r.boostTimer > 0 || r.giantTimer > 0 || r.invincibleTimer > 0 || r.yamakasaTimer > 0);
    if (r.isOffCourse && !hasImmunity) {
      targetSpeed *= G.OFFCOURSE_SPEED_RATIO;
    }
    if (inSlipstream) targetSpeed *= 1.06; // スリップストリーム加速
    if (r.aiSquidBlindTimer > 0) {
      r.aiSquidBlindTimer -= dt;
      targetSpeed *= 0.82; // イカ墨被弾による減速
      strDiff += Math.sin(this.raceTime * 8 + r.num) * 0.25; // 視界不良によるふらつき蛇行
    }

    // ラバーバンド（終盤は緩やかに）
    if (lead > 60) {
      targetSpeed *= isLateRace ? 0.94 : 0.88;
    } else if (lead < -40) {
      targetSpeed *= 1.18;
    }

    // ブレーキングポイント判断：カーブ曲率・ステアリング角に応じた減速限界
    let maxCornerSpeed = 35.0;
    const absSteer = Math.abs(strDiff);
    if (totalCurvature > 0.3 || absSteer > 0.38) {
      maxCornerSpeed = 22.0 * clamp(r.cornerSkill || 1.0, 0.85, 1.25) * (isLateRace ? 1.08 : 1.0);
    }
    if (totalCurvature > 0.55 || absSteer > 0.70) {
      maxCornerSpeed = 16.5 * clamp(r.cornerSkill || 1.0, 0.85, 1.25) * (isLateRace ? 1.05 : 1.0);
    }
    targetSpeed = Math.min(targetSpeed, maxCornerSpeed);

    // スロットル＆ブレーキ制御（ブレーキングポイントでの正確な減速）
    if (r.speed < targetSpeed) {
      r.inputThr = 1;
      r.inputBrk = 0;
    } else {
      r.inputThr = 0.15;
      r.inputBrk = (r.speed > targetSpeed + 2.0) ? clamp((r.speed - targetSpeed) / 4.0, 0.4, 0.85) : 0;
    }

    // 7. 最適化されたアイテム使用戦略（全12アイテム対応・保持と最適タイミング発動）
    if (r.item && !r.itemRolling) {
      r.aiItemDecisionTimer -= dt;
      if (r.aiItemDecisionTimer <= 0) {
        r.aiItemDecisionTimer = 1.0 + Math.random() * 1.6;
        let shouldShoot = false;
        let isBackwards = false;

        let minAheadDist = 999;
        let minBehindDist = 999;
        for (const o of this.racers) {
          if (o === r) continue;
          const d = o.totalProgress - r.totalProgress;
          if (d > 0 && d < minAheadDist) { minAheadDist = d; }
          if (d < 0 && -d < minBehindDist) { minBehindDist = -d; }
        }

        if (r.item === 'salt') {
          // 直線または終盤の追い上げで使用
          shouldShoot = (totalCurvature < 0.25 || lead < -15 || isLateRace);
        } else if (r.item === 'oyster') {
          // 背後接近時は後方迎撃、前方ライバル時は直進前方投擲
          if (minBehindDist < 16.0) {
            shouldShoot = true; isBackwards = true;
          } else if (minAheadDist < 35.0) {
            shouldShoot = true; isBackwards = false;
          } else if (totalCurvature > 0.3) {
            shouldShoot = true; isBackwards = true;
          } else {
            shouldShoot = (Math.random() < 0.25);
          }
        } else if (r.item === 'egg') {
          shouldShoot = (minAheadDist < 40.0 || Math.random() < 0.45);
        } else if (r.item === 'milk') {
          shouldShoot = (minAheadDist < 25.0 || minBehindDist < 15.0 || r.rank >= 3);
        } else if (r.item === 'yamakasa') {
          shouldShoot = (r.rank >= 2 || lead < -10);
        } else if (r.item === 'bream') {
          shouldShoot = true;
        } else if (r.item === 'amaou') {
          // あまおう（苺）：背後接近時は後方設置、またはカーブイン側に設置
          if (minBehindDist < 20.0 || totalCurvature > 0.3) {
            shouldShoot = true; isBackwards = true;
          } else {
            shouldShoot = (Math.random() < 0.35); isBackwards = true;
          }
        } else if (r.item === 'squid') {
          // 玄界灘のイカ：前走車・先頭集団を妨害
          shouldShoot = (r.rank >= 2 || lead < 0 || Math.random() < 0.5);
        } else if (r.item === 'pork') {
          // 糸島豚：直前ライバルへのタックル突進
          shouldShoot = (minAheadDist < 32.0 || totalCurvature < 0.3 || isLateRace);
        } else if (r.item === 'charcoal') {
          // 牡蠣小屋の炭火：後方接近時や急カーブでのトラップ設置
          if (minBehindDist < 18.0 || totalCurvature > 0.35) {
            shouldShoot = true; isBackwards = true;
          } else if (minAheadDist < 24.0) {
            shouldShoot = true; isBackwards = false;
          } else {
            shouldShoot = (Math.random() < 0.3);
          }
        } else if (r.item === 'meoto') {
          // 二見ヶ浦の夫婦岩（ミニ）：背後ライバルの走路妨害ブロック
          if (r.rank === 1 || minBehindDist < 22.0) {
            shouldShoot = true; isBackwards = true;
          } else {
            shouldShoot = (Math.random() < 0.4); isBackwards = true;
          }
        } else if (r.item === 'vege') {
          // 伊都菜彩の野菜セット：スピン中・減速中の即座回復、または脱出加速
          if (r.spinTimer > 0 || r.charcoalSlowTimer > 0 || r.squashTimer > 0) {
            shouldShoot = true;
          } else {
            shouldShoot = (totalCurvature < 0.25 || isLateRace);
          }
        }

        if (shouldShoot) {
          this.useItem(r, isBackwards);
        }
      }
    }
  }

  // 車両物理挙動
  updateRacerPhysics(r, dt) {
    const fx = Math.sin(r.h), fz = Math.cos(r.h);
    const rx = -Math.cos(r.h), rz = Math.sin(r.h);
    let vf = r.vx * fx + r.vz * fz;
    let vl = r.vx * rx + r.vz * rz;

    // コース内外判定（純関数 courseDistance & isOffCourse を使用）
    const courseDist = G.courseDistance(r.x, r.z, this.course || 'peninsula');
    r.courseDist = courseDist;
    const isOffCourse = G.isOffCourse(r.x, r.z, this.course || 'peninsula');
    r.isOffCourse = isOffCourse;

    // ブースト/無敵/巨大化/山笠/突進/炭火タイマー進行
    if (r.giantTimer > 0) r.giantTimer -= dt;
    if (r.yamakasaTimer > 0) r.yamakasaTimer -= dt;
    if (r.porkTimer > 0) r.porkTimer -= dt;
    if (r.charcoalSlowTimer > 0) r.charcoalSlowTimer -= dt;
    if (r.squashTimer > 0) r.squashTimer -= dt;

    let isBoosting = (r.boostTimer > 0);
    let isInvincible = (r.invincibleTimer > 0);
    let isGiant = (r.giantTimer > 0);
    let isYamakasa = (r.yamakasaTimer > 0);
    let isPork = (r.porkTimer > 0);
    if (isBoosting) r.boostTimer -= dt;
    if (isInvincible) r.invincibleTimer -= dt;

    // 前原の山笠（キラー相当・約6秒）：神輿に乗ってコースを自動高速突進！完全無敵操舵
    if (isYamakasa) {
      r.invincibleTimer = Math.max(r.invincibleTimer, 0.5);
      const lookDist = 38.0;
      const targetS = (r.s + lookDist) % this.circuitLength;
      let targetPt = this.circuitSamples[0], bd = 1e9;
      for (const s of this.circuitSamples) {
        const d = Math.abs(s.s - targetS);
        if (d < bd) { bd = d; targetPt = s; }
      }
      const targetAngle = Math.atan2(targetPt.x - r.x, targetPt.z - r.z);
      const diff = angDiff(r.h, targetAngle);
      r.h += diff * Math.min(1, dt * 9.0);
      r.speed = 46.0; // 約165km/hの猛烈な神輿突進
      r.steer = 0;
      r.vx = Math.sin(r.h) * r.speed;
      r.vz = Math.cos(r.h) * r.speed;
      r.x += r.vx * dt;
      r.z += r.vz * dt;
      r.y = groundH(r.x, r.z);
      r.spin += r.speed * dt / 0.34;
      return;
    }

    // アイテム効果中（巨大化・山笠突進・豚タックル・ブースト・無敵）はコース外減速を無効化
    const hasImmunity = (isPork || isBoosting || isGiant || isInvincible);
    const applyOffCourse = isOffCourse && !hasImmunity;

    // 最高速度と加速
    let maxV = 27.0;
    let accel = 12.0;

    if (isPork) {
      maxV = 41.0; // 糸島豚の猪突猛進ダッシュ！
      accel = 28.0;
    } else if (isBoosting) {
      maxV = 39.0; // 140km/h
      accel = 24.0;
    } else if (isGiant) {
      maxV = 32.5; // 巨大化で速度微増＋圧倒的パワー
      accel = 18.0;
    } else if (isInvincible) {
      maxV = 34.0;
      accel = 18.0;
    } else if (r.charcoalSlowTimer > 0) {
      maxV = 13.5; // 炭火の熱気と煙による失速
      accel = 7.0;
    } else if (r.squashTimer > 0) {
      maxV = 16.0; // 踏み潰され中の低速
      accel = 8.0;
    } else if (applyOffCourse) {
      maxV = 27.0 * G.OFFCOURSE_SPEED_RATIO;
      accel = 12.0 * G.OFFCOURSE_SPEED_RATIO;
    }

    if (applyOffCourse && !hasImmunity) {
      maxV = Math.min(maxV, 27.0 * G.OFFCOURSE_SPEED_RATIO);
      accel = Math.min(accel, 12.0 * G.OFFCOURSE_SPEED_RATIO);
    }

    if (r.inputThr) {
      if (vf < maxV) vf += accel * dt;
    }
    if (r.inputBrk) {
      if (vf > 0) vf = Math.max(0, vf - 26 * dt);
      else if (vf > -7) vf -= 6 * dt;
    }

    // 摩擦減衰（コース外時は強めの摩擦で速やかに減速）
    const friction = applyOffCourse ? 0.14 : 0.04;
    vf -= vf * friction * dt;
    if (applyOffCourse && vf > maxV) {
      vf = Math.max(maxV, vf - 16.0 * dt);
    }

    // 横滑り（グリップ）
    const grip = r.drift ? 2.0 : 7.2;
    vl *= Math.exp(-grip * dt);

    // ステアリング
    const inputStr = r.inputStr || 0;
    r.steer += (inputStr - r.steer) * Math.min(1, dt * 8);
    let delta = r.steer * 0.52 / (1 + vf * vf * 0.01);
    let yaw = -vf * Math.tan(delta) / 1.9;
    if (r.drift) yaw *= 1.35;
    r.h += yaw * dt;

    // スピン中
    if (r.spinTimer > 0) {
      r.h += 14.0 * dt;
      vf *= Math.max(0, 1 - 3.0 * dt);
    }

    const fx2 = Math.sin(r.h), fz2 = Math.cos(r.h);
    const rx2 = -Math.cos(r.h), rz2 = Math.sin(r.h);
    let vx = fx * vf + rx * vl;
    let vz = fz * vf + rz * vl;

    let nx = r.x + vx * dt;
    let nz = r.z + vz * dt;

    // ワールド境界・障害物衝突
    for (let it = 0; it < 2; it++) {
      const hs = collide(nx, nz, 1.3);
      if (!hs.length) break;
      for (const h of hs) {
        nx += h.nx * h.pen;
        nz += h.nz * h.pen;
        const vn = vx * h.nx + vz * h.nz;
        if (vn < 0) {
          vx -= 1.1 * vn * h.nx;
          vz -= 1.1 * vn * h.nz;
          vf *= 0.6;
        }
      }
    }

    r.x = nx; r.z = nz;
    r.vx = vx; r.vz = vz;
    r.speed = vx * fx2 + vz * fz2;

    // 高さ・ピッチ・ロール
    const gy = groundH(r.x, r.z);
    r.vy -= 22 * dt;
    const ny = r.y + r.vy * dt;
    if (ny <= gy) {
      r.y = gy;
      r.vy = clamp((gy - r.y) / dt, -3, 8);
      r.grounded = true;
    } else {
      r.y = ny;
      r.grounded = false;
    }

    r.spin += r.speed * dt / 0.34;
  }

  // 視覚表現（姿勢、車輪、オーラ、エフェクト、巨大化・山笠演出）
  updateRacerVisuals(r, dt) {
    r.carGroup.position.set(r.x, r.y, r.z);
    r.carGroup.rotation.y = r.h;

    r.wF.steer.rotation.y = -r.steer * 0.55;
    r.wF.spin.rotation.x = r.wL.spin.rotation.x = r.wR.spin.rotation.x = r.spin;

    // 巨大化（牛乳）＆ 踏み潰され（ペシャンコ）スケールアニメーション
    let targetScaleY = 1.0, targetScaleXZ = 1.0;
    if (r.giantTimer > 0) {
      targetScaleY = targetScaleXZ = 1.85; // 見た目で巨大化！
    } else if (r.squashTimer > 0) {
      targetScaleXZ = 1.35; // 平べったく潰れる
      targetScaleY = 0.35;
    }
    r.curScaleY = lerp(r.curScaleY || 1.0, targetScaleY, dt * 7.0);
    r.curScaleXZ = lerp(r.curScaleXZ || 1.0, targetScaleXZ, dt * 7.0);
    r.rig.scale.set(r.curScaleXZ, r.curScaleY, r.curScaleXZ);

    // 前原の山笠（神輿モデルの表示と躍動）
    if (r.yamakasaMesh) {
      r.yamakasaMesh.visible = (r.yamakasaTimer > 0);
      if (r.yamakasaMesh.visible) {
        r.yamakasaMesh.rotation.y += dt * 3.5;
      }
    }

    // 無敵オーラ点滅
    if (r.invincibleTimer > 0 || r.yamakasaTimer > 0) {
      r.auraMesh.visible = true;
      r.auraMesh.material.opacity = 0.6 + 0.3 * Math.sin(this.raceTime * 20);
      r.auraMesh.rotation.y += dt * 6;
    } else {
      r.auraMesh.visible = false;
    }

    // ブースト排気炎
    if (r.boostTimer > 0 || r.miniTurboLevel > 0 || r.yamakasaTimer > 0) {
      r.boostFlames.flameMat.opacity = 0.85;
      r.boostFlames.flameMat.color.setHex(r.miniTurboLevel === 2 ? 0xff4f8b : (r.yamakasaTimer > 0 ? 0xff7a45 : 0x40a9ff));
    } else {
      r.boostFlames.flameMat.opacity = 0;
    }
  }

  // 進捗とチェックポイント判定
  updateProgressAndCheckpoints(r) {
    if (r.finished) return;

    r.currentLapTime += (this.state === 'RACING') ? 0.016 : 0;

    // 現在位置のコースパス射影（距離・進行度・接線ベクトル）を取得
    // レーサーの向き (r.h) を考慮して並走区間やヘアピンでの車線誤認を防止
    const proj = G.getCoursePathProjection(r.x, r.z, this.course || 'peninsula', r.h);
    r.courseDist = proj.dist;
    r.isOffCourse = G.isOffCourse(r.x, r.z, this.course || 'peninsula');
    r.s = proj.s;
    r.totalProgress = r.lap * this.circuitLength + r.s;

    // チェックポイント判定
    const cp = this.checkpoints[r.nextCp];
    const dx = r.x - cp.x, dz = r.z - cp.z;
    const dist = Math.hypot(dx, dz);
    const dot = dx * cp.tx + dz * cp.tz;

    if (dist < 60.0 && dot > -12.0) {
      r.passedCpCount++;

      // スタート/フィニッシュライン（CP 0）通過判定
      if (r.nextCp === 0) {
        if (r.passedCpCount >= this.checkpoints.length * 0.55) {
          if (r.lap < this.totalLaps) {
            r.lapTimes[r.lap] = r.currentLapTime;
            r.lap++;
            r.currentLapTime = 0;
            r.passedCpCount = 0;

            if (r === this.player) {
              const completedLapTime = r.lapTimes[r.lap - 1] || 0;
              const isBestLap =
                r.lap >= 2 && completedLapTime > 0 && completedLapTime < this.playerBestLapTime;
              if (completedLapTime > 0 && completedLapTime < this.playerBestLapTime) {
                this.playerBestLapTime = completedLapTime;
              }
              if (this.audio && this.audio.lap) this.audio.lap(r.lap === this.totalLaps);
              if (r.lap < this.totalLaps) {
                this.emitEvent('lap_complete', {
                  racerId: r.id,
                  racerName: r.name,
                  isPlayer: true,
                  lap: r.lap,
                  totalLaps: this.totalLaps,
                  isFinalLap: r.lap === this.totalLaps - 1,
                  lapTime: Math.round(completedLapTime * 100) / 100,
                  isBestLap,
                });
              }
            }

            if (r.lap >= this.totalLaps) {
              r.finished = true;
              r.finishTime = this.raceTime;
              if (r === this.player) {
                this.state = 'FINISHED';
                if (this.audio && this.audio.cheer) this.audio.cheer();
                this.emitEvent('race_finish', {
                  racerId: r.id,
                  racerName: r.name,
                  isPlayer: true,
                  rank: r.rank,
                  finishTime: r.finishTime,
                });
              }
            }
          }
        }
      }

      r.nextCp = (r.nextCp + 1) % this.checkpoints.length;
    }

    // プレイヤーの逆走判定：現在地のパス進行方向 (proj.tx, proj.tz) に対して判定
    if (r === this.player) {
      const pfx = Math.sin(r.h), pfz = Math.cos(r.h);
      const align = pfx * proj.tx + pfz * proj.tz;

      // 帯の上にいる間（コース上）かつ概ね前方を向いている場合は絶対に逆走警告を出さない
      if (!r.isOffCourse && align > -0.2) {
        this.isWrongWay = false;
      } else {
        // パス進行方向と真逆（110度以上の逆向き）かつ前進速度がある場合のみ逆走判定
        this.isWrongWay = (align < -0.40 && r.speed > 2.0);
      }
    }
  }

  // レーサー同士の押し合い判定
  resolveRacerCollision(r1, r2) {
    const dx = r2.x - r1.x, dz = r2.z - r1.z;
    const d = Math.hypot(dx, dz);
    const minD = 2.4;
    if (d < minD && d > 1e-4) {
      const pen = (minD - d) * 0.5;
      const nx = dx / d, nz = dz / d;

      const emitCollisionHit = (atk, tgt, src) => {
        const detail = {
          attackerId: atk.id,
          attackerName: atk.name,
          attackerIsPlayer: !atk.isAI,
          targetId: tgt.id,
          targetName: tgt.name,
          targetIsPlayer: !tgt.isAI,
          source: src,
        };
        this.recordItemHistory({ kind: 'hit', item: src, ...detail });
        this.emitEvent('item_hit', detail);
      };

      // 巨大化（牛乳）接触判定：相手を踏み潰してスピンさせる！
      if (r1.giantTimer > 0 && r2.giantTimer <= 0) {
        r2.spinTimer = 1.6;
        r2.squashTimer = 2.4;
        r2.vx += nx * 18; r2.vz += nz * 18;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r1, r2, 'milk');
        return;
      }
      if (r2.giantTimer > 0 && r1.giantTimer <= 0) {
        r1.spinTimer = 1.6;
        r1.squashTimer = 2.4;
        r1.vx -= nx * 18; r1.vz -= nz * 18;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r2, r1, 'milk');
        return;
      }

      // 山笠（キラー）接触判定：相手を強烈にはじき飛ばす！
      if (r1.yamakasaTimer > 0 && r2.yamakasaTimer <= 0) {
        r2.spinTimer = 1.8;
        r2.vx += nx * 26; r2.vz += nz * 26;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r1, r2, 'yamakasa');
        return;
      }
      if (r2.yamakasaTimer > 0 && r1.yamakasaTimer <= 0) {
        r1.spinTimer = 1.8;
        r1.vx -= nx * 26; r1.vz -= nz * 26;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r2, r1, 'yamakasa');
        return;
      }

      // 糸島豚（突進タックル）接触判定：相手を弾き飛ばしてスピン！
      if (r1.porkTimer > 0 && r2.porkTimer <= 0) {
        r2.spinTimer = 1.4;
        r2.vx += nx * 22; r2.vz += nz * 22;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r1, r2, 'pork');
        return;
      }
      if (r2.porkTimer > 0 && r1.porkTimer <= 0) {
        r1.spinTimer = 1.4;
        r1.vx -= nx * 22; r1.vz -= nz * 22;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r2, r1, 'pork');
        return;
      }

      // 無敵状態のレーサーは相手を弾き飛ばす！
      if (r1.invincibleTimer > 0 && r2.invincibleTimer <= 0) {
        r2.spinTimer = 1.4;
        r2.vx += nx * 18; r2.vz += nz * 18;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r1, r2, 'bream');
        return;
      }
      if (r2.invincibleTimer > 0 && r1.invincibleTimer <= 0) {
        r1.spinTimer = 1.4;
        r1.vx -= nx * 18; r1.vz -= nz * 18;
        if (this.audio && this.audio.hit) this.audio.hit();
        emitCollisionHit(r2, r1, 'bream');
        return;
      }

      r1.x -= nx * pen; r1.z -= nz * pen;
      r2.x += nx * pen; r2.z += nz * pen;

      const vrel = (r1.vx - r2.vx) * nx + (r1.vz - r2.vz) * nz;
      if (vrel > 0) {
        r1.vx -= vrel * 0.7 * nx; r1.vz -= vrel * 0.7 * nz;
        r2.vx += vrel * 0.7 * nx; r2.vz += vrel * 0.7 * nz;
      }
    }
  }

  // リアルタイム順位ソート
  updateRanks() {
    const sorted = [...this.racers].sort((a, b) => b.totalProgress - a.totalProgress);
    sorted.forEach((r, rankIdx) => {
      r.rank = rankIdx + 1;
    });
  }

  // アイテムボックス接触判定
  checkItemBoxCollisions(world) {
    if (!world.itemBoxes) return;
    for (const b of world.itemBoxes) {
      if (!b.active) continue;
      for (const r of this.racers) {
        const d = Math.hypot(r.x - b.x, r.z - b.z);
        if (d < 2.3 && (!r.item || r.itemRolling)) {
          b.active = false;
          b.respawnTimer = 4.5;
          this.startItemRoulette(r);
          if (r === this.player && this.audio && this.audio.itemBox) {
            this.audio.itemBox();
          }
          break;
        }
      }
    }
  }

  // アイテムルーレット開始
  startItemRoulette(r) {
    r.itemRolling = true;
    r.itemRollTimer = 1.4;

    // 順位に応じた確率調整（糸島名物 全12アイテム対応）
    let pool = [];
    if (r.rank === 1) {
      pool = ['amaou', 'amaou', 'oyster', 'oyster', 'charcoal', 'charcoal', 'meoto', 'meoto', 'vege', 'salt'];
    } else if (r.rank === 2) {
      pool = ['salt', 'salt', 'amaou', 'oyster', 'pork', 'pork', 'charcoal', 'vege', 'squid'];
    } else if (r.rank <= 4) {
      pool = ['pork', 'pork', 'squid', 'squid', 'salt', 'egg', 'egg', 'milk', 'vege', 'bream'];
    } else {
      pool = ['yamakasa', 'yamakasa', 'bream', 'bream', 'milk', 'milk', 'pork', 'squid', 'vege'];
    }

    r.itemNext = pool[Math.floor(Math.random() * pool.length)];
  }

  // アイテムルーレット進行＆所持更新
  updateItemRoulette(dt) {
    const itemList = ['egg', 'oyster', 'salt', 'bream', 'milk', 'yamakasa', 'amaou', 'squid', 'pork', 'charcoal', 'meoto', 'vege'];
    for (const r of this.racers) {
      if (r.itemRolling) {
        r.itemRollTimer -= dt;
        r.itemRollDisplay = itemList[Math.floor(Math.random() * itemList.length)];
        if (r.itemRollTimer <= 0) {
          r.itemRolling = false;
          r.item = r.itemNext;
          r.itemRollDisplay = null;
          if (r === this.player && this.audio && this.audio.itemGet) {
            this.audio.itemGet();
          }
        }
      }
    }
  }

  // アイテム使用処理（全12種対応）
  useItem(r, isBackwards = false) {
    if (!r.item || r.itemRolling) return;
    const it = r.item;
    r.item = null;

    this.recordItemHistory({
      kind: 'use',
      racerId: r.id,
      racerName: r.name,
      isPlayer: !r.isAI,
      item: it,
      backwards: Boolean(isBackwards),
    });

    this.emitEvent('item_use', {
      racerId: r.id,
      racerName: r.name,
      isPlayer: !r.isAI,
      item: it,
      backwards: Boolean(isBackwards),
    });

    const fx = Math.sin(r.h), fz = Math.cos(r.h);

    if (it === 'egg') {
      // 1. つまんでごらんの卵：前方に放物線投擲→着地でニワトリ孵化！
      const eggMesh = createEggMesh();
      eggMesh.position.set(r.x + fx * 2.0, r.y + 1.2, r.z + fz * 2.0);
      this.scene.add(eggMesh);
      this.activeProjectiles.push({
        type: 'egg',
        mesh: eggMesh,
        x: r.x + fx * 2.0, y: r.y + 1.2, z: r.z + fz * 2.0,
        vx: fx * 24 + r.vx * 0.4,
        vz: fz * 24 + r.vz * 0.4,
        vy: 8.5,
        owner: r,
      });
      if (this.audio && this.audio.throw) this.audio.throw();
    } else if (it === 'oyster') {
      // 2. 糸島牡蠣の殻：前方に直進または自車後方に罠設置
      const shellMesh = createOysterShellMesh();
      if (isBackwards) {
        // 後方設置罠
        const bx = r.x - fx * 2.8, bz = r.z - fz * 2.8;
        shellMesh.position.set(bx, groundH(bx, bz) + 0.2, bz);
        this.scene.add(shellMesh);
        this.activeTraps.push({
          type: 'oyster_trap',
          mesh: shellMesh,
          x: bx, y: groundH(bx, bz), z: bz,
          life: 25.0,
          owner: r,
        });
      } else {
        // 前方高速発射
        shellMesh.position.set(r.x + fx * 2.2, r.y + 0.4, r.z + fz * 2.2);
        this.scene.add(shellMesh);
        this.activeProjectiles.push({
          type: 'oyster_shell',
          mesh: shellMesh,
          x: r.x + fx * 2.2, y: r.y + 0.4, z: r.z + fz * 2.2,
          vx: fx * 42.0,
          vz: fz * 42.0,
          life: 5.0,
          owner: r,
        });
      }
      if (this.audio && this.audio.throw) this.audio.throw();
    } else if (it === 'salt') {
      // 3. またいちの塩：爆発ダッシュブースト（3秒間最高速1.5倍）
      r.boostTimer = 3.0;
      if (this.audio && this.audio.boost) this.audio.boost();
    } else if (it === 'bream') {
      // 4. 糸島天然真鯛：無敵スターオーラ（7秒間無敵＋相手弾き飛ばし）
      r.invincibleTimer = 7.0;
      if (this.audio && this.audio.star) this.audio.star();
    } else if (it === 'milk') {
      // 5. 糸島物語の牛乳：約8秒間巨大化（メガキノコ相当）！相手を踏み潰し障害物を破壊して爆走
      r.giantTimer = 8.0;
      r.boostTimer = Math.max(r.boostTimer, 2.0);
      if (this.audio && this.audio.giant) this.audio.giant();
    } else if (it === 'yamakasa') {
      // 6. 前原の山笠：神輿に乗ってコースを自動高速突進（キラー相当・約6秒・完全無敵操舵）
      r.yamakasaTimer = 6.0;
      r.invincibleTimer = 6.0;
      if (this.audio && this.audio.yamakasa) this.audio.yamakasa();
    } else if (it === 'amaou') {
      // 7. 糸島あまおう（苺）：路面に置いて踏むと滑る（バナナ相当）
      const amaouMesh = createAmaouMesh();
      const bx = isBackwards ? (r.x - fx * 2.8) : (r.x + fx * 3.6);
      const bz = isBackwards ? (r.z - fz * 2.8) : (r.z + fz * 3.6);
      const by = groundH(bx, bz) + 0.35;
      amaouMesh.position.set(bx, by, bz);
      this.scene.add(amaouMesh);
      this.activeTraps.push({
        type: 'amaou_trap',
        mesh: amaouMesh,
        x: bx, y: by, z: bz,
        life: 30.0,
        owner: r,
      });
      if (this.audio && this.audio.throw) this.audio.throw();
    } else if (it === 'squid') {
      // 8. 玄界灘のイカ：イカ墨でライバルの視界妨害（画面イカ墨スプラッシュ＆ハンドリング低下）
      this.racers.forEach(other => {
        if (other === r) return;
        const isTarget = (!r.isAI) || (other.totalProgress > r.totalProgress);
        if (isTarget) {
          if (other === this.player) {
            this.playerInkTimer = 5.0; // プレイヤーHUD画面にイカ墨付着
          } else {
            other.aiSquidBlindTimer = 5.0; // AIレーサーは速度18%減＋蛇行
          }
        }
      });
      if (this.audio && this.audio.squidInk) this.audio.squidInk();
    } else if (it === 'pork') {
      // 9. 糸島豚：短時間の突進ダッシュ（2.0s）＋接触相手を弾き飛ばす
      r.porkTimer = 2.0;
      r.boostTimer = Math.max(r.boostTimer, 2.0);
      if (this.audio && this.audio.porkDash) this.audio.porkDash();
    } else if (it === 'charcoal') {
      // 10. 牡蠣小屋の炭火：前方に火の粉エリア（通過でエンジン減速）
      const charMesh = createCharcoalMesh();
      const cx = isBackwards ? (r.x - fx * 2.8) : (r.x + fx * 5.5);
      const cz = isBackwards ? (r.z - fz * 2.8) : (r.z + fz * 5.5);
      const cy = groundH(cx, cz) + 0.2;
      charMesh.position.set(cx, cy, cz);
      this.scene.add(charMesh);
      this.activeTraps.push({
        type: 'charcoal_zone',
        mesh: charMesh,
        x: cx, y: cy, z: cz,
        radius: 3.5,
        life: 15.0,
        owner: r,
      });
      if (this.audio && this.audio.charcoalSizzle) this.audio.charcoalSizzle();
    } else if (it === 'meoto') {
      // 11. 二見ヶ浦の夫婦岩（ミニ）：前方に置く障害物ブロック（衝突で停止）
      const meotoMesh = createMiniMeotoMesh();
      const mx = isBackwards ? (r.x - fx * 3.5) : (r.x + fx * 4.5);
      const mz = isBackwards ? (r.z - fz * 3.5) : (r.z + fz * 4.5);
      const my = groundH(mx, mz);
      meotoMesh.position.set(mx, my, mz);
      meotoMesh.rotation.y = r.h + Math.PI / 2;
      this.scene.add(meotoMesh);
      this.activeTraps.push({
        type: 'meoto_rock',
        mesh: meotoMesh,
        x: mx, y: my, z: mz,
        radius: 2.4,
        life: 25.0,
        owner: r,
      });
      if (this.audio && this.audio.rockThud) this.audio.rockThud();
    } else if (it === 'vege') {
      // 12. 伊都菜彩の野菜セット：回復アイテム（スピン状態から即復帰＋小加速）
      r.spinTimer = 0;
      r.squashTimer = 0;
      r.charcoalSlowTimer = 0;
      r.speed = Math.max(r.speed, 22.0);
      r.boostTimer = Math.max(r.boostTimer, 1.6);
      if (this.audio && this.audio.vegeCrunch) this.audio.vegeCrunch();
    }
  }

  // 投擲物・ニワトリ・罠の更新
  updateItemsAndProjectiles(dt) {
    this.updateItemRoulette(dt);

    // 1. 投擲物（卵・牡蠣殻）
    for (let i = this.activeProjectiles.length - 1; i >= 0; i--) {
      const p = this.activeProjectiles[i];
      if (p.type === 'egg') {
        p.vy -= 22 * dt; // 重力
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.x += dt * 8;
        p.mesh.rotation.y += dt * 6;

        // 地面着弾判定 → パカッと割れてニワトリ誕生！
        const gy = groundH(p.x, p.z);
        if (p.y <= gy + 0.3) {
          this.scene.remove(p.mesh);
          this.activeProjectiles.splice(i, 1);
          this.spawnChicken(p.x, gy, p.z, p.owner || null);
          continue;
        }
      } else if (p.type === 'oyster_shell') {
        p.life -= dt;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y = groundH(p.x, p.z) + 0.3;
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.y += dt * 14;

        // レーサー直撃判定
        let hit = false;
        for (const r of this.racers) {
          if (r === p.owner && p.life > 4.7) continue; // 発射直後の自車誤爆防止
          const d = Math.hypot(r.x - p.x, r.z - p.z);
          if (d < 2.0) {
            this.hitRacer(r, 'oyster', p.owner);
            hit = true;
            break;
          }
        }
        if (hit || p.life <= 0) {
          if (!hit && p.life <= 0 && p.owner) {
            const missInfo = {
              racerId: p.owner.id,
              racerName: p.owner.name,
              isPlayer: !p.owner.isAI,
              item: 'oyster',
            };
            this.recordItemHistory({ kind: 'miss', ...missInfo });
            this.emitEvent('item_miss', missInfo);
          }
          this.scene.remove(p.mesh);
          this.activeProjectiles.splice(i, 1);
          continue;
        }
      }
    }

    // 2. ニワトリ（徘徊トラップ）
    for (let i = this.activeChickens.length - 1; i >= 0; i--) {
      const ch = this.activeChickens[i];
      ch.life -= dt;
      ch.walkTimer += dt;

      // コース上をトコトコ歩き回る
      ch.h += (Math.sin(ch.walkTimer * 3 + ch.seed) * 1.5) * dt;
      const spd = 2.8;
      ch.x += Math.sin(ch.h) * spd * dt;
      ch.z += Math.cos(ch.h) * spd * dt;
      ch.y = groundH(ch.x, ch.z);

      ch.mesh.position.set(ch.x, ch.y, ch.z);
      ch.mesh.rotation.y = ch.h;
      if (ch.mesh.wingL) ch.mesh.wingL.rotation.z = Math.sin(ch.walkTimer * 12) * 0.4;
      if (ch.mesh.wingR) ch.mesh.wingR.rotation.z = -Math.sin(ch.walkTimer * 12) * 0.4;
      if (ch.mesh.head) ch.mesh.head.position.y = 0.68 + Math.sin(ch.walkTimer * 8) * 0.05;

      // レーサー接触判定
      for (const r of this.racers) {
        const d = Math.hypot(r.x - ch.x, r.z - ch.z);
        if (d < (r.giantTimer > 0 || r.yamakasaTimer > 0 ? 3.4 : 2.0)) {
          ch.didHit = true;
          if (r.giantTimer > 0 || r.yamakasaTimer > 0) {
            // 巨大化・山笠中は踏み潰してそのまま前進（減速なし）
            ch.life = 0;
            if (this.audio && this.audio.cluck) this.audio.cluck();
          } else {
            this.hitRacer(r, 'egg', ch.owner || null);
            ch.life = 0; // 当たったら消滅
            if (this.audio && this.audio.cluck) this.audio.cluck();
          }
          break;
        }
      }

      if (ch.life <= 0) {
        if (!ch.didHit && ch.owner) {
          const missInfo = {
            racerId: ch.owner.id,
            racerName: ch.owner.name,
            isPlayer: !ch.owner.isAI,
            item: 'egg',
          };
          this.recordItemHistory({ kind: 'miss', ...missInfo });
          this.emitEvent('item_miss', missInfo);
        }
        this.scene.remove(ch.mesh);
        this.activeChickens.splice(i, 1);
      }
    }

    // 3. トラップ群（牡蠣殻・あまおう苺・炭火・夫婦岩）
    for (let i = this.activeTraps.length - 1; i >= 0; i--) {
      const tr = this.activeTraps[i];
      tr.life -= dt;

      if (tr.type === 'oyster_trap') {
        // 牡蠣殻トラップ（踏んだレーサーをスピン）
        for (const r of this.racers) {
          const d = Math.hypot(r.x - tr.x, r.z - tr.z);
          if (d < (r.giantTimer > 0 || r.yamakasaTimer > 0 ? 3.0 : 1.9)) {
            if (r.giantTimer > 0 || r.yamakasaTimer > 0) {
              tr.life = 0; // 巨大化・山笠中は破壊
            } else {
              this.hitRacer(r, 'oyster', tr.owner);
              tr.life = 0;
            }
            break;
          }
        }
      } else if (tr.type === 'amaou_trap') {
        // あまおう苺トラップ（踏んだレーサーがツルッとスリップスピン）
        for (const r of this.racers) {
          const d = Math.hypot(r.x - tr.x, r.z - tr.z);
          if (d < (r.giantTimer > 0 || r.yamakasaTimer > 0 ? 3.2 : 2.0)) {
            if (r.giantTimer > 0 || r.yamakasaTimer > 0) {
              tr.life = 0; // 巨大化・山笠中は踏み潰して破壊
            } else {
              this.hitRacer(r, 'amaou', tr.owner);
              if (this.audio && this.audio.amaouSlip) this.audio.amaouSlip();
              tr.life = 0;
            }
            break;
          }
        }
      } else if (tr.type === 'charcoal_zone') {
        // 牡蠣小屋の炭火エリア（通過でエンジン減速・火の粉煙）
        if (tr.mesh && tr.mesh.flame) {
          tr.mesh.flame.scale.y = 0.8 + 0.3 * Math.sin(this.raceTime * 12);
        }
        for (const r of this.racers) {
          const d = Math.hypot(r.x - tr.x, r.z - tr.z);
          if (d < tr.radius) {
            if (r.invincibleTimer <= 0 && r.yamakasaTimer <= 0 && r.giantTimer <= 0) {
              r.charcoalSlowTimer = 3.0; // 3秒間失速
            }
          }
        }
      } else if (tr.type === 'meoto_rock') {
        // 二見ヶ浦の夫婦岩（ミニ）（強固な障害物ブロック・衝突で完全停止）
        for (const r of this.racers) {
          const d = Math.hypot(r.x - tr.x, r.z - tr.z);
          if (d < (r.giantTimer > 0 || r.yamakasaTimer > 0 ? 3.6 : tr.radius)) {
            if (r.giantTimer > 0 || r.yamakasaTimer > 0) {
              // 巨大化・山笠中は岩を完全粉砕！
              tr.life = 0;
              if (this.audio && this.audio.rockThud) this.audio.rockThud();
              break;
            } else {
              // 通常レーサーは強烈に衝突してストップ＆跳ね返り！
              const wasMoving = Math.abs(r.speed) > 4.0;
              r.speed = 0;
              r.vx = -r.vx * 0.4;
              r.vz = -r.vz * 0.4;
              const pen = tr.radius - d + 0.2;
              const nx = (r.x - tr.x) / (d || 1);
              const nz = (r.z - tr.z) / (d || 1);
              r.x += nx * pen;
              r.z += nz * pen;
              if (this.audio && this.audio.rockThud) this.audio.rockThud();
              if (wasMoving) {
                this.emitEvent('crash', {
                  targetId: r.id,
                  targetName: r.name,
                  targetIsPlayer: !r.isAI,
                  source: 'meoto',
                });
              }
            }
          }
        }
      }

      if (tr.life <= 0) {
        this.scene.remove(tr.mesh);
        this.activeTraps.splice(i, 1);
      }
    }
  }

  // 卵からニワトリを孵化・配置
  spawnChicken(x, y, z, owner = null) {
    const chMesh = createChickenMesh();
    chMesh.position.set(x, y, z);
    this.scene.add(chMesh);

    this.activeChickens.push({
      mesh: chMesh,
      x, y, z,
      h: Math.random() * Math.PI * 2,
      life: 10.0, // 10秒間歩き回る
      walkTimer: 0,
      seed: Math.random() * 10,
      owner,
      didHit: false,
    });

    if (this.audio && this.audio.cluck) this.audio.cluck();
  }

  // 被弾スピン処理
  hitRacer(r, source = 'item', attacker = null) {
    if (r.invincibleTimer > 0 || r.yamakasaTimer > 0 || r.giantTimer > 0) return; // 無敵・山笠・巨大化中はノーダメージ
    r.spinTimer = 1.3;
    r.speed *= 0.2;
    if (this.audio && this.audio.hit) this.audio.hit();
    const hitDetail = {
      targetId: r.id,
      targetName: r.name,
      targetIsPlayer: !r.isAI,
      source,
      attackerId: attacker?.id || null,
      attackerName: attacker?.name || null,
      attackerIsPlayer: attacker ? !attacker.isAI : false,
    };
    this.recordItemHistory({ kind: 'hit', item: source, ...hitDetail });
    this.emitEvent('item_hit', hitDetail);
  }

  // 全員ゴール判定
  checkRaceCompletion() {
    const allFinished = this.racers.every(r => r.finished);
    if (this.player.finished && (allFinished || this.state === 'FINISHED')) {
      // リザルト画面への移行
    }
  }
}
