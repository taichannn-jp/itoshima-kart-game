// 糸島トゥクトゥク カートグランプリ ゲーム本体
// Three.js描画、プロシージャルWeb Audio、カメラ、HUD、レース制御
import * as THREE from 'three';
import * as G from './geo.js';
import * as X from './tex.js';
import { buildWorld, collide } from './world.js';
import { RaceManager, angDiff } from './race.js';
import { AudioManager, BGM_TRACKS } from './audio.js';
import { CommentaryManager, COMMENTARY_MODES, COMMENTARY_ENGINE_MODES } from './commentary.js';
import { BoothWipe } from './booth.js';

const $ = (id) => document.getElementById(id);
const { groundH, SIZE, X0, Z0, clamp, lerp } = G;
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));

async function main() {
  const loadMsg = $('loadmsg');
  const loadBar = $('load-bar-fill');
  const loadPercent = $('load-percent');
  const loadingEl = $('loading');
  const cutFlash = $('cut-flash');
  const startFlash = $('start-flash');

  function setProgress(pct, msg) {
    if (loadBar) loadBar.style.width = `${pct}%`;
    if (loadPercent) loadPercent.textContent = `${Math.round(pct)}%`;
    if (loadMsg) loadMsg.textContent = msg;
  }

  setProgress(5, 'WebGL レンダラーを初期化中…');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  $('game').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 5200);

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  setProgress(10, '糸島半島3Dワールドを生成中…');
  await nextFrame();
  const world = buildWorld(scene, renderer, (pct, msg) => {
    setProgress(pct, msg);
  });

  // ---------- Web Audio 音響システム（プロシージャルBGM・効果音・音量管理） ----------
  const audio = new AudioManager();

  // ---------- レースマネージャー初期化 ----------
  const race = new RaceManager(scene, audio);
  const player = race.player;

  // ---------- 糸島弁 AI実況システム ----------
  const commentary = new CommentaryManager({
    onCommentary: (entry) => {
      renderCommentaryFeed();
      booth.onCommentary(entry);
    },
    onStatusChange: (statusInfo) => syncCommentaryUI(statusInfo),
  });
  // 実況ブース（ワイプ）: 専用シーン＋第2canvas/rendererで本編描画とは独立
  const booth = new BoothWipe({
    canvas: $('booth-canvas'),
    frameEl: $('booth-frame'),
    subtitleEl: $('booth-subtitle'),
    commentary,
  });
  race.onRaceEvent = (type, detail) => {
    commentary.notifyEvent(type, detail, race);
  };

  // ---------- パーティクル（ドリフト火花・煙） ----------
  const PN = 220, pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3), pSize = new Float32Array(PN), pAlpha = new Float32Array(PN);
  const pVel = new Float32Array(PN * 3), pLife = new Float32Array(PN);
  let pHead = 0;
  const puffMax = new Float32Array(PN);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pg.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pg.setAttribute('size', new THREE.BufferAttribute(pSize, 1));
  pg.setAttribute('alpha', new THREE.BufferAttribute(pAlpha, 1));

  const pm = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { tex: { value: X.glowTex() }, scale: { value: innerHeight / 2 } },
    vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; varying float vA; varying vec3 vC; uniform float scale;
      void main(){ vA=alpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=size*scale/(-mv.z); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D tex; varying float vA; varying vec3 vC; void main(){ vec4 t=texture2D(tex,gl_PointCoord); gl_FragColor=vec4(vC,t.a*vA*1.8); }`,
  });
  const pts = new THREE.Points(pg, pm);
  pts.frustumCulled = false; scene.add(pts);
  addEventListener('resize', () => { pm.uniforms.scale.value = innerHeight / 2; });

  for (let i = 0; i < PN; i++) pPos[i * 3 + 1] = -999;

  function puff(x, y, z, vx, vy, vz, col, size, life) {
    const i = pHead++ % PN;
    pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3);
    pCol.set(col, i * 3); pSize[i] = size; pLife[i] = life;
    pAlpha[i] = 0.6; puffMax[i] = life;
  }

  function stepParticles(dt) {
    for (let i = 0; i < PN; i++) {
      if (pLife[i] <= 0) { pAlpha[i] = 0; continue; }
      pLife[i] -= dt;
      const k = 1 - pLife[i] / puffMax[i];
      pPos[i * 3] += pVel[i * 3] * dt;
      pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
      pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
      pSize[i] += dt * 2.0; pAlpha[i] = (1 - k) * 0.6;
    }
    pg.attributes.position.needsUpdate = pg.attributes.alpha.needsUpdate = pg.attributes.size.needsUpdate = true;
    pg.attributes.color.needsUpdate = true;
  }

  // ---------- アイテムアイコン画像の事前準備 ----------
  const itemIcons = {
    egg: X.eggIconTex().image.toDataURL(),
    oyster: X.oysterIconTex().image.toDataURL(),
    salt: X.saltIconTex().image.toDataURL(),
    bream: X.seaBreamIconTex().image.toDataURL(),
    milk: X.milkIconTex().image.toDataURL(),
    yamakasa: X.yamakasaIconTex().image.toDataURL(),
    amaou: X.amaouIconTex().image.toDataURL(),
    squid: X.squidIconTex().image.toDataURL(),
    pork: X.porkIconTex().image.toDataURL(),
    charcoal: X.charcoalIconTex().image.toDataURL(),
    meoto: X.meotoIconTex().image.toDataURL(),
    vege: X.vegeIconTex().image.toDataURL(),
  };

  // ---------- ミニマップ描画 ----------
  const mmBg = document.createElement('canvas');
  mmBg.width = mmBg.height = 190;
  {
    const c = mmBg.getContext('2d'), im = c.createImageData(190, 190);
    for (let j = 0; j < 190; j++) for (let i = 0; i < 190; i++) {
      const x = X0 + (i + 0.5) * SIZE / 190, z = Z0 + (j + 0.5) * SIZE / 190;
      const ld = G.landD(x, z), h = G.terrainH(x, z), k = (j * 190 + i) * 4;
      let r, g, b;
      if (ld < 0) { r = 26; g = 80; b = 130; }
      else if (ld < 10) { r = 220; g = 198; b = 150; }
      else {
        const t = clamp(h / 120, 0, 1);
        r = lerp(110, 60, t); g = lerp(155, 95, t); b = lerp(75, 50, t);
      }
      im.data[k] = r; im.data[k + 1] = g; im.data[k + 2] = b; im.data[k + 3] = 255;
    }
    c.putImageData(im, 0, 0);

    // JR筑肥線 線路（黄色の破線）
    c.strokeStyle = '#ffd666'; c.lineWidth = 2.5; c.setLineDash([4, 3]);
    c.beginPath();
    const rx0 = (60 - X0) / SIZE * 190, rz0 = (G.RAIL_Z - Z0) / SIZE * 190;
    const rx1 = (1100 - X0) / SIZE * 190, rz1 = (G.RAIL_Z - Z0) / SIZE * 190;
    c.moveTo(rx0, rz0); c.lineTo(rx1, rz1); c.stroke();
    c.setLineDash([]);

    // 踏切地点（赤バツ印）
    const fx = (G.FUMIKIRI.x - X0) / SIZE * 190, fz = (G.FUMIKIRI.z - Z0) / SIZE * 190;
    c.strokeStyle = '#ff4d4f'; c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(fx - 3.5, fz - 3.5); c.lineTo(fx + 3.5, fz + 3.5);
    c.moveTo(fx + 3.5, fz - 3.5); c.lineTo(fx - 3.5, fz + 3.5);
    c.stroke();

    // JR筑肥線 駅アイコン（前原駅 ＆ 九大学研都市駅）
    const stMaebara = [(745 - X0) / SIZE * 190, (G.RAIL_Z - Z0) / SIZE * 190];
    const stGakkentoshi = [(940 - X0) / SIZE * 190, (G.RAIL_Z - Z0) / SIZE * 190];
    for (const [sx, sz] of [stMaebara, stGakkentoshi]) {
      c.fillStyle = '#ffffff'; c.fillRect(sx - 3, sz - 3, 6, 6);
      c.fillStyle = '#1890ff'; c.fillRect(sx - 2, sz - 2, 4, 4);
    }
    c.fillStyle = '#bae7ff'; c.font = 'bold 8px sans-serif'; c.textAlign = 'center';
    c.fillText('学研都市駅', stGakkentoshi[0], stGakkentoshi[1] + 10);
    c.fillText('前原駅', stMaebara[0], stMaebara[1] + 10);

    // 九州大学・伊都キャンパス道路（シアンライン）
    c.strokeStyle = 'rgba(56, 189, 248, 0.75)'; c.lineWidth = 2;
    for (const r of G.ROADS) {
      if (r.name && r.name.startsWith('kyudai')) {
        c.beginPath();
        r.samples.forEach((s, i) => {
          const px = (s.x - X0) / SIZE * 190, py = (s.z - Z0) / SIZE * 190;
          i ? c.lineTo(px, py) : c.moveTo(px, py);
        });
        c.stroke();
      }
    }

    // 九州大学・伊都キャンパスエリア表記
    const qx = (770 - X0) / SIZE * 190, qz = (-30 - Z0) / SIZE * 190;
    c.fillStyle = '#38bdf8'; c.font = 'bold 9px sans-serif'; c.textAlign = 'center';
    c.fillText('★九大伊都', qx, qz - 4);

    // 実在スポット表記（志摩桜井 つまんでごらん ＆ 加布里 牧のうどん）
    const tsumandeMap = [(-50 - X0) / SIZE * 190, (-840 - Z0) / SIZE * 190];
    c.fillStyle = '#f59e0b'; c.font = 'bold 8px sans-serif'; c.textAlign = 'center';
    c.fillText('●つまんでごらん', tsumandeMap[0], tsumandeMap[1] - 3);

    const makiMap = [(-480 - X0) / SIZE * 190, (220 - Z0) / SIZE * 190];
    c.fillStyle = '#facc15';
    c.fillText('●牧のうどん', makiMap[0], makiMap[1] + 9);
  }
  const mm = $('minimap').getContext('2d');
  const mp = (x, z) => [(x - X0) / SIZE * 190, (z - Z0) / SIZE * 190];

  // ---------- スピードメーター描画 ----------
  const sp = $('spd').getContext('2d');
  function drawSpeedo(kmh, miniTurboLevel) {
    sp.clearRect(0, 0, 220, 140);
    const cx = 110, cy = 120, R = 90, a0 = Math.PI * 0.85, a1 = Math.PI * 2.15, t = clamp(kmh / 150, 0, 1);
    sp.lineWidth = 12; sp.lineCap = 'round';
    sp.strokeStyle = 'rgba(255,255,255,0.18)';
    sp.beginPath(); sp.arc(cx, cy, R, a0, a1); sp.stroke();

    const g = sp.createLinearGradient(0, 0, 220, 0);
    g.addColorStop(0, '#4fd1ff'); g.addColorStop(0.6, '#ffd23f'); g.addColorStop(1, '#ff4f6d');
    sp.strokeStyle = g;
    sp.beginPath(); sp.arc(cx, cy, R, a0, lerp(a0, a1, t)); sp.stroke();

    // ミニターボチャージ表示（ドリフト中）
    if (miniTurboLevel > 0) {
      sp.lineWidth = 6;
      sp.strokeStyle = miniTurboLevel === 2 ? '#ff4f8b' : '#40a9ff';
      sp.beginPath(); sp.arc(cx, cy, R + 12, a0, a1); sp.stroke();
    }

    sp.fillStyle = '#fff'; sp.font = '900 44px sans-serif'; sp.textAlign = 'center';
    sp.fillText(Math.round(kmh), cx, cy - 6);
    sp.font = 'bold 14px sans-serif'; sp.fillStyle = 'rgba(255,255,255,0.8)';
    sp.fillText('km/h', cx, cy + 14);
  }

  // ---------- PV風カメラワーク演出（マリオカートPV名所フライスルー） ----------
  const PV_SHOTS = [
    {
      id: 'futami',
      cat: '★ SCENIC ITOSHIMA 01',
      title: '桜井二見ヶ浦 夫婦岩・白鳥居',
      desc: '玄界灘の青い海と白い鳥居 — 糸島半島を、駆け抜けろ。',
      dur: 4.6,
      startPos: new THREE.Vector3(88, 16.0, -1015),
      endPos: new THREE.Vector3(62, 5.8, -1048),
      lookAt: new THREE.Vector3(48, 4.2, -1105),
      fovStart: 66, fovEnd: 58,
    },
    {
      id: 'palm',
      cat: '★ SCENIC ITOSHIMA 02',
      title: 'サンセットロード ヤシ並木',
      desc: '南国情緒あふれる海岸線 — 夕日に染まる直線コース。',
      dur: 4.4,
      startPos: new THREE.Vector3(-575, 4.8, -400),
      endPos: new THREE.Vector3(-665, 3.4, -290),
      lookAt: new THREE.Vector3(-720, 2.2, -220),
      fovStart: 72, fovEnd: 66,
    },
    {
      id: 'shopping',
      cat: '★ SCENIC ITOSHIMA 03',
      title: '前原中央商店街',
      desc: '歴史ある唐津街道の宿場町 — 商店街を突き抜ける熱気。',
      dur: 4.4,
      startPos: new THREE.Vector3(640, 4.6, 320),
      endPos: new THREE.Vector3(530, 3.4, 320),
      lookAt: new THREE.Vector3(460, 2.8, 320),
      fovStart: 64, fovEnd: 58,
    },
    {
      id: 'fumikiri',
      cat: '★ SCENIC ITOSHIMA 04',
      title: 'JR筑肥線 踏切交差ポイント',
      desc: '激突注意！305系快速電車が疾走するスリル満点の踏切。',
      dur: 4.2,
      startPos: new THREE.Vector3(606, 3.8, 246),
      endPos: new THREE.Vector3(616, 2.6, 242),
      lookAt: new THREE.Vector3(625, 2.2, 230),
      fovStart: 62, fovEnd: 56,
      onFrame: (k) => {
        if (world && world.train) {
          world.train.x = 540 + k * 160;
          world.train.dir = 1;
          world.train.crossingActive = true;
        }
      }
    },
    {
      id: 'kyudai',
      cat: '★ SCENIC ITOSHIMA 05',
      title: '九州大学 伊都キャンパス',
      desc: '国内最大級の知の拠点 — 椎木講堂と元岡丘陵のパノラマ。',
      dur: 4.8,
      startPos: new THREE.Vector3(850, 52.0, 50),
      endPos: new THREE.Vector3(780, 40.0, -5),
      lookAt: new THREE.Vector3(760, 32.0, -30),
      fovStart: 66, fovEnd: 58,
    },
    {
      id: 'grid',
      cat: '★ GRAND PRIX START GRID',
      title: '二見ヶ浦 スタートグリッド',
      desc: '全6台のトゥクトゥクが集結 — 栄光のチェッカーフラッグへ！',
      dur: 4.6,
      startPos: new THREE.Vector3(80, 7.5, -1055),
      endPos: new THREE.Vector3(56, 3.4, -1040),
      lookAt: new THREE.Vector3(59, 1.4, -1044),
      fovStart: 68, fovEnd: 60,
    }
  ];

  let pvShotIndex = 0;
  let pvTimer = 0;

  function updatePvTelop(shot) {
    const telop = $('pv-telop');
    if (!telop) return;
    $('telop-cat').textContent = shot.cat;
    $('telop-title').textContent = shot.title;
    $('telop-desc').textContent = shot.desc;
    telop.classList.remove('cut-anim');
    void telop.offsetWidth;
    telop.classList.add('cut-anim');

    if (cutFlash) {
      cutFlash.style.opacity = '0.6';
      setTimeout(() => { if (cutFlash) cutFlash.style.opacity = '0'; }, 90);
    }
  }

  function updatePvCamera(dt) {
    const curShot = PV_SHOTS[pvShotIndex];
    pvTimer += dt;
    if (pvTimer >= curShot.dur) {
      pvTimer = 0;
      pvShotIndex = (pvShotIndex + 1) % PV_SHOTS.length;
      updatePvTelop(PV_SHOTS[pvShotIndex]);
    }
    const shot = PV_SHOTS[pvShotIndex];
    const k = clamp(pvTimer / shot.dur, 0, 1);
    const smoothK = 0.5 - 0.5 * Math.cos(k * Math.PI);

    camPos.lerpVectors(shot.startPos, shot.endPos, smoothK);
    camLook.copy(shot.lookAt);
    camera.fov = lerp(shot.fovStart, shot.fovEnd, smoothK);
    camera.updateProjectionMatrix();

    if (shot.onFrame) shot.onFrame(k);

    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }

  // ---------- カメラ制御 ----------
  let camMode = 0; // 0: 追従, 1: ドライバー視点, 2: 俯瞰
  let camH = player.h;
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  let startingTransition = 0;

  function updateCamera(dt) {
    if (!gameStarted) {
      updatePvCamera(dt);
      return;
    }

    const spd = Math.abs(player.speed);
    const fx = Math.sin(player.h), fz = Math.cos(player.h);

    if (race.state === 'FINISHED') {
      // ゴール後のドラマチックな自動回転カメラ
      const ang = race.raceTime * 0.8;
      camPos.set(player.x + Math.sin(ang) * 9.5, player.y + 4.2, player.z + Math.cos(ang) * 9.5);
      camLook.set(player.x, player.y + 1.2, player.z);
    } else {
      camH += G.clamp(angDiff(camH, player.h) * dt * (camMode === 1 ? 16 : 4.5), -1, 1);
      const cfx = Math.sin(camH), cfz = Math.cos(camH);
      let desired = new THREE.Vector3(), look = new THREE.Vector3(), fov = 62 + Math.min(spd, 35) * 0.5;

      if (camMode === 0) {
        desired.set(player.x - cfx * 8.6, player.y + 3.4 + spd * 0.02, player.z - cfz * 8.6);
        look.set(player.x + fx * 4, player.y + 1.3, player.z + fz * 4);
      } else if (camMode === 1) {
        desired.set(player.x + fx * 0.15, player.y + 1.55, player.z + fz * 0.15);
        look.set(player.x + fx * 16, player.y + 1.3, player.z + fz * 16);
        fov += 8;
      } else {
        desired.set(player.x - cfx * 16, player.y + 68, player.z - cfz * 16);
        look.set(player.x + fx * 4, player.y, player.z + fz * 4);
        fov = 58;
      }

      if (startingTransition > 0) {
        startingTransition -= dt * 1.5;
        const k = Math.min(1, dt * 7.5);
        camPos.lerp(desired, k);
        camLook.lerp(look, k);
        camera.fov += (fov - camera.fov) * Math.min(1, dt * 6.0);
      } else {
        const k = camMode === 1 ? 1 : 1 - Math.exp(-dt * 9);
        camPos.lerp(desired, k);
        camLook.lerp(look, camMode === 1 ? 1 : 1 - Math.exp(-dt * 12));
        camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
      }

      const gmin = groundH(camPos.x, camPos.z) + 1.0;
      if (camPos.y < gmin) camPos.y = gmin;
      camera.updateProjectionMatrix();
    }

    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }

  // ---------- HUD更新 ----------
  const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  const suffixes = ['', 'st', 'nd', 'rd', 'th', 'th', 'th'];

  function updateHUD() {
    // 順位
    $('rank-num').textContent = player.rank;
    $('rank-suf').textContent = suffixes[player.rank] || 'th';

    // ラップ
    $('cur-lap').textContent = Math.min(race.totalLaps, player.lap + 1);
    const totalLapsEl = $('total-laps');
    if (totalLapsEl && totalLapsEl.textContent !== String(race.totalLaps)) {
      totalLapsEl.textContent = race.totalLaps;
    }

    // タイム
    $('time').textContent = fmt(race.raceTime);

    // アイテムスロット
    const slot = $('item-slot');
    const icon = $('item-icon');
    if (player.itemRolling) {
      slot.classList.add('rolling');
      icon.style.display = 'block';
      if (player.itemRollDisplay && itemIcons[player.itemRollDisplay]) {
        icon.src = itemIcons[player.itemRollDisplay];
      }
    } else if (player.item) {
      slot.classList.remove('rolling');
      icon.style.display = 'block';
      if (itemIcons[player.item]) icon.src = itemIcons[player.item];
    } else {
      slot.classList.remove('rolling');
      icon.style.display = 'none';
    }

    // カウントダウン演出
    const cmsg = $('center-msg');
    if (race.state === 'COUNTDOWN') {
      const cd = race.countdownTimer;
      if (cd > 2.5) { cmsg.textContent = '3'; cmsg.className = 'cd-3'; }
      else if (cd > 1.5) { cmsg.textContent = '2'; cmsg.className = 'cd-2'; }
      else if (cd > 0.5) { cmsg.textContent = '1'; cmsg.className = 'cd-1'; }
      else { cmsg.textContent = 'GO!'; cmsg.className = 'cd-go'; }
    } else if (race.state === 'RACING' && race.raceTime < 1.2) {
      cmsg.textContent = 'GO!'; cmsg.className = 'cd-go';
    } else if (player.lap === (race.totalLaps - 1) && player.currentLapTime < 2.5) {
      cmsg.textContent = 'FINAL LAP!'; cmsg.className = 'cd-1';
    } else {
      cmsg.textContent = '';
      cmsg.className = '';
    }

    // 逆走警告
    $('wrong-way').style.display = race.isWrongWay ? 'block' : 'none';

    // イカ墨エフェクト同期
    const inkEl = $('ink-overlay');
    if (inkEl) {
      if (race.playerInkTimer > 0) {
        inkEl.style.display = 'block';
        inkEl.style.opacity = Math.min(1.0, race.playerInkTimer / 1.5).toFixed(2);
      } else {
        inkEl.style.display = 'none';
      }
    }

    // コース外警告ビネット同期
    const offcourseEl = $('offcourse-overlay');
    if (offcourseEl) {
      if (player.isOffCourse && Math.abs(player.speed) > 2.0) {
        offcourseEl.style.opacity = '1';
      } else {
        offcourseEl.style.opacity = '0';
      }
    }

    // スピードメーター
    const kmh = Math.abs(player.speed) * 3.6;
    drawSpeedo(kmh, player.miniTurboLevel);

    // ミニマップ
    mm.drawImage(mmBg, 0, 0);

    // 現在選択中コースの太い帯（リボン道路）を描画
    if (race.circuitSamples && race.circuitSamples.length > 0) {
      // 1. 白のコース外側縁線（両側）
      mm.strokeStyle = '#ffffff';
      mm.lineWidth = 8.5;
      mm.lineCap = 'round';
      mm.lineJoin = 'round';
      mm.beginPath();
      race.circuitSamples.forEach((s, i) => {
        const [px, py] = mp(s.x, s.z);
        i ? mm.lineTo(px, py) : mm.moveTo(px, py);
      });
      mm.closePath();
      mm.stroke();

      // 2. 濃いアスファルトの道路本体
      mm.strokeStyle = '#222326';
      mm.lineWidth = 5.5;
      mm.beginPath();
      race.circuitSamples.forEach((s, i) => {
        const [px, py] = mp(s.x, s.z);
        i ? mm.lineTo(px, py) : mm.moveTo(px, py);
      });
      mm.closePath();
      mm.stroke();

      // 3. センターライン（黄色／白のガイドライン）
      mm.strokeStyle = 'rgba(255, 235, 59, 0.6)';
      mm.lineWidth = 1.0;
      mm.setLineDash([3, 4]);
      mm.beginPath();
      race.circuitSamples.forEach((s, i) => {
        const [px, py] = mp(s.x, s.z);
        i ? mm.lineTo(px, py) : mm.moveTo(px, py);
      });
      mm.closePath();
      mm.stroke();
      mm.setLineDash([]);

      // スタートライン（チェッカーマーク）
      const s0 = race.circuitSamples[0];
      const [sx, sy] = mp(s0.x, s0.z);
      mm.fillStyle = '#fffa65';
      mm.strokeStyle = '#000000';
      mm.lineWidth = 1.5;
      mm.fillRect(sx - 3.5, sy - 3.5, 7, 7);
      mm.strokeRect(sx - 3.5, sy - 3.5, 7, 7);
    }

    // アイテムボックスの描画
    if (world.itemBoxes) {
      mm.fillStyle = '#fffa65';
      for (const b of world.itemBoxes) {
        if (!b.active) continue;
        const [bx, by] = mp(b.x, b.z);
        mm.fillRect(bx - 2, by - 2, 4, 4);
      }
    }

    // レーサー（ドットと進行方向矢印）
    race.racers.forEach((r) => {
      const [px, py] = mp(r.x, r.z);
      mm.save();
      mm.translate(px, py);
      mm.rotate(-r.h + Math.PI);

      if (r === player) {
        if (player.isOffCourse) {
          // コース外警告色（自機アイコンをオレンジ・アンバーに変更）
          mm.fillStyle = '#ff9800';
          mm.strokeStyle = '#d50000';
          mm.lineWidth = 3.0;
        } else {
          mm.fillStyle = '#ffffff';
          mm.strokeStyle = '#ff1744';
          mm.lineWidth = 2.5;
        }
        mm.beginPath();
        mm.moveTo(0, -7); mm.lineTo(5, 6); mm.lineTo(-5, 6); mm.closePath();
        mm.fill(); mm.stroke();
      } else {
        mm.fillStyle = r.isOffCourse ? '#e65100' : r.primary;
        mm.strokeStyle = '#111';
        mm.lineWidth = 1.5;
        mm.beginPath();
        mm.arc(0, 0, 4.5, 0, Math.PI * 2);
        mm.fill(); mm.stroke();
      }
      mm.restore();
    });

    // JR筑肥線 電車アイコン（シルバー＆ブルーのバー）
    if (world && world.train) {
      const [tx, ty] = mp(world.train.x, world.train.z);
      mm.fillStyle = '#1890ff';
      mm.strokeStyle = '#ffffff';
      mm.lineWidth = 1;
      mm.fillRect(tx - 6, ty - 2, 12, 4);
      mm.strokeRect(tx - 6, ty - 2, 12, 4);
    }

    // リザルト画面表示
    if (race.state === 'FINISHED' && !race.resultShown) {
      race.resultShown = true;
      setTimeout(() => {
        showResultScreen();
      }, 2500);
    }
  }

  function showResultScreen() {
    const table = $('result-table');
    table.innerHTML = '';
    const sorted = [...race.racers].sort((a, b) => b.totalProgress - a.totalProgress);

    sorted.forEach((r, idx) => {
      const row = document.createElement('div');
      row.className = `res-row ${r === player ? 'player-row' : ''}`;
      const diffStr = idx === 0 ? '' : `+${(r.finishTime ? r.finishTime - sorted[0].finishTime : 8.5 * idx).toFixed(1)}s`;
      const timeStr = r.finishTime ? fmt(r.finishTime) : fmt(race.raceTime);

      row.innerHTML = `
        <div class="res-rank">${idx + 1}位</div>
        <div class="res-name">${r.name}</div>
        <div class="res-time">${timeStr} <span style="font-size:13px;opacity:0.8">(${diffStr})</span></div>
      `;
      table.appendChild(row);
    });

    $('result-title').textContent = player.rank === 1 ? '🏆 優勝！ CONGRATULATIONS! 🏆' : '🏁 FINISH!';
    $('clear').style.display = 'flex';
  }

  function restartRace() {
    $('clear').style.display = 'none';
    const cid = selectedCourseId || race.currentCourseId;
    race.loadCourse(cid, world);
    if (world && world.setCourseRibbon) world.setCourseRibbon(cid);
    camH = player.h;
    commentary.startRace(race, { fromUserGesture: true });
    booth.reset();
    renderCommentaryFeed();
    syncCommentaryUI();
  }

  // ---------- コース選択制御 ----------
  let selectedCourseId = 'peninsula';
  const COURSE_ORDER = ['peninsula', 'kyudai', 'mountain', 'maebara'];
  const courseCards = document.querySelectorAll('.course-card');
  const courseSummary = $('course-summary');

  function selectCourse(courseId) {
    const c = G.getCourse(courseId);
    if (!c) return;
    selectedCourseId = courseId;
    courseCards.forEach(card => {
      card.classList.toggle('active', card.dataset.course === courseId);
    });
    if (courseSummary) {
      courseSummary.textContent = `${c.name} (${c.nameEn}) - 全長 ${(c.length / 1000).toFixed(1)}km × ${c.laps ?? c.totalLaps}周 - ${c.desc}`;
    }
    const tl = $('total-laps');
    if (tl) tl.textContent = c.laps ?? c.totalLaps;
    race.loadCourse(courseId, world);
    if (world && world.setCourseRibbon) world.setCourseRibbon(courseId);
    camH = player.h;
  }

  function cycleCourse(delta) {
    const curIdx = COURSE_ORDER.indexOf(selectedCourseId);
    const nextIdx = (curIdx + delta + COURSE_ORDER.length) % COURSE_ORDER.length;
    selectCourse(COURSE_ORDER[nextIdx]);
  }

  courseCards.forEach(card => {
    card.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      selectCourse(card.dataset.course);
    });
  });

  // 初期コースセットアップ
  selectCourse('peninsula');

  // ---------- ガイドモーダル ＆ スタート制御 ----------
  const guideModal = $('guide-modal');
  const btnGuideToggle = $('btn-guide-toggle');
  const btnGuideClose = $('guide-close');
  const btnGuideStart = $('guide-modal-start');
  const pressStartBtn = $('press-start-btn');

  if (btnGuideToggle) {
    btnGuideToggle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (guideModal) guideModal.classList.add('open');
    });
  }
  if (btnGuideClose) {
    btnGuideClose.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (guideModal) guideModal.classList.remove('open');
    });
  }
  if (btnGuideStart) {
    btnGuideStart.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (!gameStarted) startGame();
    });
  }
  if (guideModal) {
    guideModal.addEventListener('pointerdown', (e) => {
      if (e.target === guideModal) {
        guideModal.classList.remove('open');
      }
    });
  }
  if (pressStartBtn) {
    pressStartBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (!gameStarted) startGame();
    });
  }

  // ---------- サウンド・BGM UI 同期＆ポーズ制御 ----------
  let isPaused = false;

  function syncAudioUI() {
    const curTrack = audio.currentTrackId;
    const tSel = $('title-bgm-select');
    if (tSel && tSel.value !== curTrack) tSel.value = curTrack;
    const pSel = $('pause-bgm-select');
    if (pSel && pSel.value !== curTrack) pSel.value = curTrack;

    const bgmVol = Math.round(audio.bgmVolume * 100);
    const bgmSlider = $('bgm-volume');
    if (bgmSlider) bgmSlider.value = bgmVol;
    const bgmTxt = $('bgm-vol-val');
    if (bgmTxt) bgmTxt.textContent = `${bgmVol}%`;

    const sfxVol = Math.round(audio.sfxVolume * 100);
    const sfxSlider = $('sfx-volume');
    if (sfxSlider) sfxSlider.value = sfxVol;
    const sfxTxt = $('sfx-vol-val');
    if (sfxTxt) sfxTxt.textContent = `${sfxVol}%`;

    const isMuted = audio.isMuted;
    const tMute = $('title-mute-btn');
    if (tMute) tMute.textContent = isMuted ? '🔇' : '🔊';
    const hudMute = $('hud-btn-mute');
    if (hudMute) hudMute.textContent = isMuted ? '🔇' : '🔊';
    const pMute = $('pause-mute-btn');
    if (pMute) {
      pMute.textContent = isMuted ? '🔇 消音中 (OFF)' : '🔊 音声 ON';
      if (isMuted) pMute.classList.add('muted');
      else pMute.classList.remove('muted');
    }
  }

  // ---------- 実況システム UI 同期・フィード描画 ----------
  function renderCommentaryFeed() {
    const linesEl = $('commentary-lines');
    if (!linesEl) return;
    linesEl.innerHTML = '';

    if (
      commentary.getMode() === COMMENTARY_MODES.OFF ||
      commentary.getEngineMode() === COMMENTARY_ENGINE_MODES.OFF
    ) {
      return;
    }

    const visible = commentary.getFeed().slice(-4);
    const total = visible.length;
    visible.forEach((entry, idx) => {
      const age = Math.min(3, total - 1 - idx);
      const div = document.createElement('div');
      div.className = `comm-line age-${age} ex-${entry.excitement || 'normal'}`;
      div.textContent = entry.text;
      linesEl.appendChild(div);
    });
  }

  function syncCommentaryUI(statusInfo = null) {
    const info = statusInfo || commentary.getStatusInfo();
    const engineMode = info.engineMode || commentary.getEngineMode();
    const voiceOn = Boolean(info.voiceEnabled);
    const isOff =
      info.mode === COMMENTARY_MODES.OFF || engineMode === COMMENTARY_ENGINE_MODES.OFF;

    const hudBtn = $('hud-btn-commentary');
    if (hudBtn) {
      const voiceMark = voiceOn && !isOff ? ' 🔊' : '';
      const hudLabels = {
        [COMMENTARY_ENGINE_MODES.PATTERN]: `🎙️ 実況: パターン${voiceMark}`,
        [COMMENTARY_ENGINE_MODES.AI]: `🎙️ 実況: AI${voiceMark}`,
        [COMMENTARY_ENGINE_MODES.HYBRID]: `🎙️ 実況: ハイブリッド${voiceMark}`,
        [COMMENTARY_ENGINE_MODES.OFF]: '🎙️ 実況: オフ',
      };
      hudBtn.textContent = hudLabels[engineMode] || `🎙️ 実況: パターン${voiceMark}`;
      hudBtn.classList.toggle('comm-off', isOff);
      hudBtn.classList.toggle('comm-voice', voiceOn && !isOff);
    }

    const titleSel = $('title-comm-select');
    if (titleSel && titleSel.value !== engineMode) {
      titleSel.value = engineMode;
    }

    const titleVoiceBtn = $('title-comm-voice-btn');
    if (titleVoiceBtn) {
      titleVoiceBtn.textContent = voiceOn ? '🗣️' : '💬';
      titleVoiceBtn.title = voiceOn
        ? '実況読み上げ: ON（クリックで字幕のみ）'
        : '実況読み上げ: OFF（クリックで音声読み上げON）';
    }

    const pauseBtns = document.querySelectorAll('#pause-comm-modes .comm-mode-btn');
    pauseBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.commMode === engineMode);
    });

    const pauseVoiceBtn = $('pause-comm-voice-btn');
    if (pauseVoiceBtn) {
      pauseVoiceBtn.textContent = voiceOn ? '🗣️ 読み上げ ON' : '💬 字幕のみ (OFF)';
      pauseVoiceBtn.classList.toggle('muted', !voiceOn);
    }

    const feedWrap = $('commentary-feed-wrap');
    if (feedWrap) {
      feedWrap.classList.toggle('comm-hidden', isOff);
    }
    // ワイプ: オフ以外ではレース中常時表示（オフ時は描画も停止）
    const boothOn = !isOff;
    if (booth.enabled !== boothOn) booth.setEnabled(boothOn);
    document.body.classList.toggle('booth-on', boothOn && booth.ok);

    const pill = $('commentary-status-pill');
    if (pill) pill.dataset.status = info.status;
    const pillText = $('commentary-status-text');
    if (pillText) pillText.textContent = info.label;

    const pauseStatus = $('pause-comm-status');
    if (pauseStatus) {
      pauseStatus.textContent = info.lastError
        ? `状態: ${info.label}（${info.lastError}）`
        : `状態: ${info.label}`;
    }
  }

  function setPaused(pause) {
    if (!gameStarted || race.state === 'FINISHED') return;
    isPaused = pause;
    commentary.setPaused(isPaused);
    const pauseModal = $('pause-modal');
    if (pauseModal) {
      if (isPaused) {
        syncAudioUI();
        syncCommentaryUI();
        pauseModal.classList.add('open');
      } else {
        pauseModal.classList.remove('open');
      }
    }
  }

  function togglePause() {
    setPaused(!isPaused);
  }

  // 初期UI同期
  syncAudioUI();
  syncCommentaryUI();
  renderCommentaryFeed();

  // 実況モード切替イベントリスナー（タイトル・HUD・ポーズ設定＋音声読み上げON/OFF）
  const titleCommSel = $('title-comm-select');
  if (titleCommSel) {
    titleCommSel.addEventListener('pointerdown', (e) => e.stopPropagation());
    titleCommSel.addEventListener('change', (e) => {
      commentary.setEngineMode(e.target.value, { fromUserGesture: true });
      syncCommentaryUI();
      renderCommentaryFeed();
    });
  }

  const titleCommVoiceBtn = $('title-comm-voice-btn');
  if (titleCommVoiceBtn) {
    titleCommVoiceBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    titleCommVoiceBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      commentary.toggleVoice({ fromUserGesture: true });
      syncCommentaryUI();
    });
  }

  const hudBtnCommentary = $('hud-btn-commentary');
  if (hudBtnCommentary) {
    hudBtnCommentary.addEventListener('pointerdown', (e) => e.stopPropagation());
    hudBtnCommentary.addEventListener('click', (e) => {
      e.stopPropagation();
      commentary.cycleEngineMode({ fromUserGesture: true });
      syncCommentaryUI();
      renderCommentaryFeed();
    });
  }

  document.querySelectorAll('#pause-comm-modes .comm-mode-btn').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      commentary.setEngineMode(btn.dataset.commMode, { fromUserGesture: true });
      syncCommentaryUI();
      renderCommentaryFeed();
    });
  });

  const pauseCommVoiceBtn = $('pause-comm-voice-btn');
  if (pauseCommVoiceBtn) {
    pauseCommVoiceBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    pauseCommVoiceBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      commentary.toggleVoice({ fromUserGesture: true });
      syncCommentaryUI();
    });
  }

  // BGM・サウンド関連イベントリスナー
  const titleBgmSel = $('title-bgm-select');
  if (titleBgmSel) {
    titleBgmSel.addEventListener('pointerdown', (e) => e.stopPropagation());
    titleBgmSel.addEventListener('change', (e) => {
      audio.init();
      audio.playBgm(e.target.value);
      syncAudioUI();
    });
  }

  const titleMuteBtn = $('title-mute-btn');
  if (titleMuteBtn) {
    titleMuteBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      audio.init();
      audio.toggleMute();
      syncAudioUI();
    });
  }

  const pauseBgmSel = $('pause-bgm-select');
  if (pauseBgmSel) {
    pauseBgmSel.addEventListener('change', (e) => {
      audio.playBgm(e.target.value);
      syncAudioUI();
    });
  }

  const bgmSlider = $('bgm-volume');
  if (bgmSlider) {
    bgmSlider.addEventListener('input', (e) => {
      audio.setBgmVolume(parseFloat(e.target.value) / 100);
      syncAudioUI();
    });
  }

  const sfxSlider = $('sfx-volume');
  if (sfxSlider) {
    sfxSlider.addEventListener('input', (e) => {
      audio.setSfxVolume(parseFloat(e.target.value) / 100);
      syncAudioUI();
    });
  }

  const pauseMuteBtn = $('pause-mute-btn');
  if (pauseMuteBtn) {
    pauseMuteBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      audio.toggleMute();
      syncAudioUI();
    });
  }

  const pauseCloseBtn = $('pause-close');
  if (pauseCloseBtn) {
    pauseCloseBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      setPaused(false);
    });
  }

  const pauseResumeBtn = $('pause-resume-btn');
  if (pauseResumeBtn) {
    pauseResumeBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      setPaused(false);
    });
  }

  const pauseRestartBtn = $('pause-restart-btn');
  if (pauseRestartBtn) {
    pauseRestartBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      setPaused(false);
      restartRace();
    });
  }

  const pauseModal = $('pause-modal');
  if (pauseModal) {
    pauseModal.addEventListener('pointerdown', (e) => {
      if (e.target === pauseModal) {
        setPaused(false);
      }
    });
  }

  const hudBtnPause = $('hud-btn-pause');
  if (hudBtnPause) {
    hudBtnPause.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      togglePause();
    });
  }

  const hudBtnMute = $('hud-btn-mute');
  if (hudBtnMute) {
    hudBtnMute.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      audio.toggleMute();
      syncAudioUI();
    });
  }

  // ---------- 入力処理 ----------
  const keys = {};
  addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (!gameStarted) {
      if (guideModal && guideModal.classList.contains('open')) {
        if (e.code === 'Escape') guideModal.classList.remove('open');
        return;
      }
      if (e.code === 'ArrowLeft') {
        cycleCourse(-1);
        return;
      }
      if (e.code === 'ArrowRight') {
        cycleCourse(1);
        return;
      }
      if (e.code === 'Digit1' || e.code === 'Numpad1') {
        selectCourse('peninsula');
        return;
      }
      if (e.code === 'Digit2' || e.code === 'Numpad2') {
        selectCourse('kyudai');
        return;
      }
      if (e.code === 'Digit3' || e.code === 'Numpad3') {
        selectCourse('mountain');
        return;
      }
      if (e.code === 'Digit4' || e.code === 'Numpad4') {
        selectCourse('maebara');
        return;
      }
      startGame();
      return;
    }
    if (e.repeat) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      togglePause();
      return;
    }
    if (isPaused) return; // 一時停止中は運転操作を無効化
    if (e.code === 'KeyC') {
      camMode = (camMode + 1) % 3;
      $('camname').textContent = ['追従', 'ドライバー視点', '俯瞰'][camMode];
    }
    if (e.code === 'KeyR') {
      // 直近のチェックポイントに復帰
      const cp = race.checkpoints[player.nextCp] || race.checkpoints[0];
      player.x = cp.x; player.z = cp.z; player.y = groundH(cp.x, cp.z);
      player.h = Math.atan2(cp.tx, cp.tz);
      player.vx = player.vz = player.speed = 0;
      camH = player.h;
    }
    if (e.code === 'KeyM') {
      audio.toggleMute();
      syncAudioUI();
    }
    if (e.code === 'KeyF') $('perf').style.display = $('perf').style.display === 'none' ? 'block' : 'none';
    if (e.code === 'Enter' && race.state === 'FINISHED') restartRace();
  });

  addEventListener('keyup', (e) => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

  let gameStarted = false;
  function startGame() {
    if (gameStarted) return;
    gameStarted = true;
    startingTransition = 1.0;

    // 白フラッシュ演出
    if (startFlash) {
      startFlash.style.opacity = '0.92';
      setTimeout(() => { if (startFlash) startFlash.style.opacity = '0'; }, 380);
    }

    $('start').style.display = 'none';
    if (guideModal) guideModal.classList.remove('open');
    $('hud').style.display = 'block';

    audio.init();
    if (audio.titleStart) audio.titleStart();
    syncAudioUI();
    commentary.startRace(race, { fromUserGesture: true });
    booth.reset();
    renderCommentaryFeed();
    syncCommentaryUI();
  }

  $('start').addEventListener('pointerdown', (e) => {
    if (e.target.closest('#title-audio-bar') || e.target.closest('#btn-guide-toggle')) return;
    if (guideModal && guideModal.classList.contains('open')) return;
    if (!gameStarted) startGame();
  });
  renderer.domElement.addEventListener('pointerdown', () => {
    if (guideModal && guideModal.classList.contains('open')) return;
    if (!gameStarted) startGame();
  });
  $('clear').addEventListener('pointerdown', () => { if (race.state === 'FINISHED') restartRace(); });

  // ---------- メインループ準備＆PV開始 ----------
  setProgress(100, '準備完了！ READY');
  await nextFrame();
  updatePvTelop(PV_SHOTS[0]);
  setTimeout(() => {
    if (loadingEl) loadingEl.classList.add('hide');
  }, 240);

  const clock = new THREE.Clock();
  let fpsAcc = 0, fpsN = 0, tAll = 0;

  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);

    if (gameStarted && !isPaused) {
      tAll += dt;
      race.update(dt, keys, world);
      commentary.update(dt, race);
      booth.update(dt);
      updateHUD();

      // ドリフト・ブーストのパーティクル
      if (player.drift && player.grounded) {
        const col = player.miniTurboLevel === 2 ? [1.0, 0.3, 0.6] : [0.2, 0.7, 1.0];
        puff(
          player.x - Math.sin(player.h) * 1.2 + (Math.random() - 0.5) * 1.5,
          player.y + 0.3,
          player.z - Math.cos(player.h) * 1.2 + (Math.random() - 0.5) * 1.5,
          -player.vx * 0.1, 0.8, -player.vz * 0.1,
          col, 1.2, 0.7
        );
      }
      if (player.boostTimer > 0 && player.grounded) {
        puff(
          player.x - Math.sin(player.h) * 1.4,
          player.y + 0.4,
          player.z - Math.cos(player.h) * 1.4,
          -player.vx * 0.2, 0.6, -player.vz * 0.2,
          [0.3, 0.8, 1.0], 1.6, 0.9
        );
      }

      // エンジン音のピッチ制御（コース外走行時はこもった低音＋ラフロード感）
      if (audio.engine && audio.ac) {
        const t = audio.ac.currentTime;
        const r = Math.abs(player.speed) / 30;
        const thr = player.inputThr ? 1 : 0;
        const isOff = !!player.isOffCourse;
        const f1 = 50 + r * 130 + (thr ? 18 : 0) - (isOff ? 14 : 0);
        const f2 = 25 + r * 65 - (isOff ? 7 : 0);
        const filterCutoff = isOff ? (240 + r * 500) : (400 + r * 1100 + (thr ? 300 : 0));
        audio.engine.o1.frequency.setTargetAtTime(f1, t, 0.05);
        audio.engine.o2.frequency.setTargetAtTime(f2, t, 0.05);
        audio.engine.ef.frequency.setTargetAtTime(filterCutoff, t, 0.08);
      }

      // 踏切警報・汽笛音制御（踏切周辺320m以内）
      if (world && world.train) {
        const distToCrossing = Math.hypot(player.x - 620, player.z - 230);
        if (world.train.crossingActive && distToCrossing < 320) {
          world.train.chimeTimer = (world.train.chimeTimer || 0) - dt;
          if (world.train.chimeTimer <= 0) {
            audio.crossingChime();
            world.train.chimeTimer = 0.56;
          }
          if (!world.train.hornFired && Math.abs(world.train.x - 620) < 130) {
            world.train.hornFired = true;
            audio.trainHorn();
          }
        } else if (!world.train.crossingActive) {
          world.train.hornFired = false;
        }
      }
    } else if (audio.engine && audio.ac) {
      // ポーズ中はアイドリング音に低減
      const t = audio.ac.currentTime;
      audio.engine.o1.frequency.setTargetAtTime(35, t, 0.1);
      audio.engine.o2.frequency.setTargetAtTime(18, t, 0.1);
      audio.engine.ef.frequency.setTargetAtTime(250, t, 0.1);
    }

    if (!isPaused) {
      stepParticles(dt);
      updateCamera(dt);
      world.update(dt, tAll, camera, player.carGroup.position);
    }
    renderer.render(scene, camera);

    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) {
      $('perf').textContent = `${Math.round(fpsN / fpsAcc)} FPS / ${renderer.info.render.calls} draw / ${(renderer.info.render.triangles / 1000).toFixed(0)}k tri`;
      fpsAcc = 0; fpsN = 0;
    }
  }

  frame();
  window.__game = { race, world, scene, renderer, camera, restartRace, commentary, booth };
}

main().catch(e => {
  console.error(e);
  const m = $('loadmsg');
  if (m) m.textContent = 'エラー: ' + e.message;
});
