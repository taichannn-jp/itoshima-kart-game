// 糸島トゥクトゥク ゲーム本体：車両・物理・カメラ・HUD・スタンプラリー
import * as THREE from 'three';
import * as G from './geo.js';
import * as X from './tex.js';
import { buildWorld, collide } from './world.js';

const $ = (id) => document.getElementById(id);
const { groundH, nearestRoad, landD, SPOTS, START, SIZE, X0, Z0, ROADS, clamp, lerp } = G;
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

async function main() {
  const loadMsg = $('loadmsg');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
  $('game').appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 5200);
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

  loadMsg.textContent = '糸島の地形を生成中…'; await nextFrame(); await nextFrame();
  const world = buildWorld(scene, renderer);

  // ---------- トゥクトゥクのモデル ----------
  const car = new THREE.Group(); scene.add(car);
  const rig = new THREE.Group(); car.add(rig); // ロール・ピッチ用
  const bodyT = X.bodyTex(), bodyM = new THREE.MeshLambertMaterial({ map: bodyT });
  const mk = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; rig.add(m); return m; };
  const dark = new THREE.MeshLambertMaterial({ color: 0x232326 });
  mk(new THREE.BoxGeometry(1.5, 0.12, 2.6), dark, 0, 0.42, -0.1); // 床
  mk(new THREE.BoxGeometry(1.5, 0.75, 1.7), bodyM, 0, 0.8, -0.55); // 後部タブ
  const nose = mk(new THREE.BoxGeometry(0.95, 0.85, 1.0), bodyM, 0, 0.82, 1.0); nose.scale.set(1, 1, 1);
  mk(new THREE.BoxGeometry(0.7, 0.5, 0.5), bodyM, 0, 0.7, 1.55); // 先端
  const seatM = new THREE.MeshLambertMaterial({ color: 0xb02a3a });
  mk(new THREE.BoxGeometry(1.3, 0.3, 0.7), seatM, 0, 1.2, -1.0); mk(new THREE.BoxGeometry(1.3, 0.55, 0.15), seatM, 0, 1.5, -1.38);
  mk(new THREE.BoxGeometry(0.5, 0.25, 0.5), seatM, 0, 1.1, 0.2); // 運転席
  const roofMats = [0, 1, 2, 3, 4, 5].map(i => i === 2 ? new THREE.MeshLambertMaterial({ map: X.canopyTex() }) : new THREE.MeshLambertMaterial({ color: 0xffd23f }));
  mk(new THREE.BoxGeometry(1.95, 0.09, 2.75), roofMats, 0, 2.15, -0.15);
  const poleG = new THREE.CylinderGeometry(0.035, 0.035, 1.2, 6), poleM = new THREE.MeshLambertMaterial({ color: 0xdddddd });
  for (const [x, z] of [[-0.85, 1.0], [0.85, 1.0], [-0.85, -1.35], [0.85, -1.35]]) mk(poleG, poleM, x, 1.55, z);
  const head = mk(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff4c0 }), 0, 0.95, 1.8); head.castShadow = false;
  // 車輪
  const tireM = new THREE.MeshLambertMaterial({ map: X.tireTex() });
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.2, 16); wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.22, 8); rimGeo.rotateZ(Math.PI / 2);
  const rimM = new THREE.MeshLambertMaterial({ color: 0xd9d9d9 });
  const mkWheel = (x, z) => {
    const sg = new THREE.Group(); sg.position.set(x, 0.34, z); rig.add(sg);
    const spin = new THREE.Group(); sg.add(spin);
    const w = new THREE.Mesh(wheelGeo, tireM); w.castShadow = true; const r = new THREE.Mesh(rimGeo, rimM); spin.add(w, r);
    return { steer: sg, spin };
  };
  const wF = mkWheel(0, 1.25), wL = mkWheel(-0.88, -0.9), wR = mkWheel(0.88, -0.9);
  const bar = mk(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), poleM, 0, 1.25, 0.75); bar.rotation.z = Math.PI / 2;
  // ドライバー（簡易）
  const drv = new THREE.Group(); rig.add(drv);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.35, 4, 8), new THREE.MeshLambertMaterial({ color: 0x2f6fb5 })); torso.position.set(0, 1.55, 0.15); torso.castShadow = true;
  const hd = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshLambertMaterial({ color: 0xe0b08c })); hd.position.set(0, 2.0, 0.15); hd.castShadow = true;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.08, 10), new THREE.MeshLambertMaterial({ color: 0xffffff })); cap.position.set(0, 2.1, 0.15);
  drv.add(torso, hd, cap);

  // ---------- 状態 ----------
  const S = { x: START.x, z: START.z, y: 0, vy: 0, h: START.heading, vx: 0, vz: 0, steer: 0, pitch: 0, roll: 0, spin: 0, speed: 0, shake: 0, camMode: 0, started: false, finished: false, time: 0, stamps: 0, drift: 0, mute: false };
  S.y = groundH(S.x, S.z);
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(); let camH = S.h;
  const keys = {};
  const respawn = (toStart) => {
    if (toStart) { S.x = START.x; S.z = START.z; S.h = START.heading; }
    else {
      let best = null, bd = 1e12;
      for (const r of ROADS) if (!r.name.startsWith('tz') && !r.name.startsWith('tx') || true) r.samples.forEach((s, i) => { const d = (s.x - S.x) ** 2 + (s.z - S.z) ** 2; if (d < bd) { bd = d; best = [r, i]; } });
      const [r, i] = best, a = r.samples[Math.max(0, i - 1)], b = r.samples[Math.min(r.samples.length - 1, i + 1)], s = r.samples[i];
      let h = Math.atan2(b.x - a.x, b.z - a.z); if (Math.abs(angDiff(h, S.h)) > Math.PI / 2) h += Math.PI;
      S.x = s.x; S.z = s.z; S.h = h;
    }
    S.vx = S.vz = 0; S.steer = 0; S.vy = 0; S.y = groundH(S.x, S.z); camH = S.h;
  };
  respawn(true);

  // ---------- 入力 ----------
  addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (!S.started) { start(); return; }
    if (e.repeat) return;
    if (e.code === 'KeyC') { S.camMode = (S.camMode + 1) % 3; $('camname').textContent = ['追従', 'ハンドル視点', '俯瞰'][S.camMode]; }
    if (e.code === 'KeyR') respawn(false);
    if (e.code === 'KeyM') { S.mute = !S.mute; if (audio.master) audio.master.gain.value = S.mute ? 0 : 0.5; }
    if (e.code === 'KeyF') $('perf').style.display = $('perf').style.display === 'none' ? 'block' : 'none';
    if (e.code === 'Enter' && S.finished) restart();
  });
  addEventListener('keyup', (e) => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  renderer.domElement.addEventListener('pointerdown', () => { if (!S.started) start(); });
  $('start').addEventListener('pointerdown', () => { if (!S.started) start(); });

  // ---------- 音 ----------
  const audio = {};
  function initAudio() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)(); audio.ac = ac;
      audio.master = ac.createGain(); audio.master.gain.value = 0.5; audio.master.connect(ac.destination);
      const o = ac.createOscillator(), o2 = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain();
      o.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 500; g.gain.value = 0.06;
      o.connect(f); o2.connect(f); f.connect(g); g.connect(audio.master); o.start(); o2.start();
      audio.o = o; audio.o2 = o2; audio.f = f; audio.g = g;
      const nb = ac.createBuffer(1, ac.sampleRate * 0.4, ac.sampleRate), d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
      audio.noise = nb;
    } catch (e) { /* 音なしで続行 */ }
  }
  function thump(v) {
    if (!audio.ac) return; const s = audio.ac.createBufferSource(), g = audio.ac.createGain(), f = audio.ac.createBiquadFilter();
    s.buffer = audio.noise; f.type = 'lowpass'; f.frequency.value = 400; g.gain.value = clamp(v * 0.08, 0.05, 0.6); s.connect(f); f.connect(g); g.connect(audio.master); s.start();
  }
  function chime() {
    if (!audio.ac) return; const t = audio.ac.currentTime;
    [660, 880, 1320].forEach((fr, i) => { const o = audio.ac.createOscillator(), g = audio.ac.createGain(); o.frequency.value = fr; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t + i * 0.09); g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.09 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.5); o.connect(g); g.connect(audio.master); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.55); });
  }

  // ---------- パーティクル（煙・砂ぼこり） ----------
  const PN = 160, pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3), pSize = new Float32Array(PN), pAlpha = new Float32Array(PN);
  const pVel = new Float32Array(PN * 3), pLife = new Float32Array(PN); let pHead = 0;
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pg.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pg.setAttribute('size', new THREE.BufferAttribute(pSize, 1)); pg.setAttribute('alpha', new THREE.BufferAttribute(pAlpha, 1));
  const pm = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { tex: { value: X.glowTex() }, scale: { value: innerHeight / 2 } },
    vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; varying float vA; varying vec3 vC; uniform float scale;
      void main(){ vA=alpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=size*scale/(-mv.z); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D tex; varying float vA; varying vec3 vC; void main(){ vec4 t=texture2D(tex,gl_PointCoord); gl_FragColor=vec4(vC,t.a*vA*1.6); }`,
  });
  const pts = new THREE.Points(pg, pm); pts.frustumCulled = false; scene.add(pts);
  addEventListener('resize', () => { pm.uniforms.scale.value = innerHeight / 2; });
  for (let i = 0; i < PN; i++) pPos[i * 3 + 1] = -999;
  function puff(x, y, z, vx, vy, vz, col, size, life) {
    const i = pHead++ % PN; pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3); pCol.set(col, i * 3); pSize[i] = size; pLife[i] = life; pAlpha[i] = 0.5; pLife[i + 0] = life;
    pSize[i] = size; puffMax[i] = life;
  }
  const puffMax = new Float32Array(PN);
  function stepParticles(dt) {
    for (let i = 0; i < PN; i++) {
      if (pLife[i] <= 0) { pAlpha[i] = 0; continue; }
      pLife[i] -= dt; const k = 1 - pLife[i] / puffMax[i];
      pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
      pSize[i] += dt * 2.2; pAlpha[i] = (1 - k) * 0.5;
    }
    pg.attributes.position.needsUpdate = pg.attributes.alpha.needsUpdate = pg.attributes.size.needsUpdate = true; pg.attributes.color.needsUpdate = true;
  }

  // ---------- ミニマップ ----------
  const mmBg = document.createElement('canvas'); mmBg.width = mmBg.height = 200;
  {
    const c = mmBg.getContext('2d'), im = c.createImageData(200, 200);
    for (let j = 0; j < 200; j++) for (let i = 0; i < 200; i++) {
      const x = X0 + (i + 0.5) * SIZE / 200, z = Z0 + (j + 0.5) * SIZE / 200, ld = landD(x, z), h = G.terrainH(x, z), k = (j * 200 + i) * 4;
      let r, g, b;
      if (ld < 0) { r = 40; g = 110; b = 150; } else if (ld < 8) { r = 225; g = 205; b = 160; }
      else { const t = clamp(h / 120, 0, 1); r = lerp(120, 70, t); g = lerp(160, 105, t); b = lerp(80, 60, t); }
      im.data[k] = r; im.data[k + 1] = g; im.data[k + 2] = b; im.data[k + 3] = 255;
    }
    c.putImageData(im, 0, 0);
    c.strokeStyle = '#f4f0e4'; c.lineWidth = 1.5;
    for (const r of ROADS) { c.beginPath(); r.samples.forEach((s, i) => { const px = (s.x - X0) / SIZE * 200, py = (s.z - Z0) / SIZE * 200; i ? c.lineTo(px, py) : c.moveTo(px, py); }); c.stroke(); }
  }
  const mm = $('minimap').getContext('2d');
  const mp = (x, z) => [(x - X0) / SIZE * 200, (z - Z0) / SIZE * 200];

  // ---------- HUD ----------
  const sp = $('spd').getContext('2d');
  const stampEl = $('stamps');
  SPOTS.forEach((s, i) => { const d = document.createElement('div'); d.className = 'stamp'; d.style.setProperty('--c', '#' + s.color.toString(16).padStart(6, '0')); d.title = s.name; d.textContent = s.name.slice(0, 2); d.id = 'st' + i; stampEl.appendChild(d); });
  function drawSpeedo(kmh) {
    sp.clearRect(0, 0, 220, 140);
    const cx = 110, cy = 120, R = 92, a0 = Math.PI * 0.85, a1 = Math.PI * 2.15, t = clamp(kmh / 120, 0, 1);
    sp.lineWidth = 12; sp.lineCap = 'round';
    sp.strokeStyle = 'rgba(255,255,255,0.18)'; sp.beginPath(); sp.arc(cx, cy, R, a0, a1); sp.stroke();
    const g = sp.createLinearGradient(0, 0, 220, 0); g.addColorStop(0, '#4fd1ff'); g.addColorStop(0.6, '#ffd23f'); g.addColorStop(1, '#ff4f6d');
    sp.strokeStyle = g; sp.beginPath(); sp.arc(cx, cy, R, a0, lerp(a0, a1, t)); sp.stroke();
    sp.fillStyle = '#fff'; sp.font = 'bold 44px sans-serif'; sp.textAlign = 'center'; sp.fillText(Math.round(kmh), cx, cy - 6);
    sp.font = '14px sans-serif'; sp.fillText('km/h', cx, cy + 14);
  }

  let cardT = 0;
  function collect(spot, idx) {
    spot.collected = true; S.stamps++; chime();
    $('st' + idx).classList.add('got');
    const fl = $('flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    $('card').innerHTML = `<div class="ct">📸 スタンプ ${S.stamps}/${SPOTS.length}</div><div class="cn">${spot.name}</div><div class="cx">${spot.text}</div>`;
    $('card').classList.add('show'); cardT = 4;
    if (S.stamps === SPOTS.length) {
      S.finished = true;
      const best = parseFloat(localStorage.getItem('itoshima-best') || '1e9');
      const nb = S.time < best; if (nb) localStorage.setItem('itoshima-best', S.time.toFixed(2));
      setTimeout(() => {
        $('clear').innerHTML = `<h1>🎉 糸島コンプリート！</h1><p>6スポットのスタンプを集めました</p><p class="big">タイム ${fmt(S.time)}</p><p>${nb ? '🏆 ベストタイム更新！' : 'ベスト ' + fmt(best)}</p><p>Enter でもう一度</p>`;
        $('clear').style.display = 'flex';
      }, 2200);
    }
  }
  const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  function restart() {
    S.finished = false; S.stamps = 0; S.time = 0; respawn(true);
    world.spots.forEach((s, i) => { s.collected = false; $('st' + i).classList.remove('got'); });
    $('clear').style.display = 'none';
  }
  function start() {
    S.started = true; $('start').style.display = 'none'; $('hud').style.display = 'block'; initAudio();
  }

  // ---------- 物理 ----------
  function physics(dt) {
    const thr = (keys.KeyW || keys.ArrowUp) ? 1 : 0, brk = (keys.KeyS || keys.ArrowDown) ? 1 : 0;
    const str = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0), hb = keys.Space ? 1 : 0;
    const fx = Math.sin(S.h), fz = Math.cos(S.h), rx = -Math.cos(S.h), rz = Math.sin(S.h);
    let vf = S.vx * fx + S.vz * fz, vl = S.vx * rx + S.vz * rz;
    const nr = nearestRoad(S.x, S.z), onRoad = nr && nr.d < nr.s.w / 2 + 1.2, ld = landD(S.x, S.z);
    const surf = onRoad ? 1 : (ld < 12 ? 0.62 : 0.55), rough = onRoad ? 0 : 1;
    const maxV = 27 * surf;
    if (S.finished) { /* ゴール後も走れる */ }
    if (thr) { if (vf < -0.5) vf += 22 * dt; else if (vf < maxV) vf += 11.5 * (1 - Math.max(0, vf) / maxV) * dt + 1.2 * dt; }
    if (brk) { if (vf > 0.4) vf = Math.max(0, vf - 24 * dt); else if (vf > -7) vf -= 6 * dt; }
    vf -= vf * (0.05 + rough * 0.55) * dt + vf * Math.abs(vf) * 0.0013 * dt;
    if (!thr && !brk && Math.abs(vf) < 0.4) vf *= Math.max(0, 1 - 6 * dt);
    if (vf > maxV) vf -= (vf - maxV) * 1.2 * dt;
    const sl = (groundH(S.x + fx * 1.6, S.z + fz * 1.6) - groundH(S.x - fx * 1.6, S.z - fz * 1.6)) / 3.2;
    vf -= clamp(sl, -1, 1) * 9.8 * 0.8 * dt;
    if (hb) vf *= Math.exp(-0.9 * dt);
    const grip = hb ? 1.7 : (6.5 + (rough ? -1.5 : 0));
    vl *= Math.exp(-grip * dt);
    // ステアリング
    S.steer += (str - S.steer) * Math.min(1, dt * (str ? 6 : 9));
    const delta = S.steer * 0.5 / (1 + vf * vf * 0.012);
    let yaw = -vf * Math.tan(delta) / 1.9; if (hb && Math.abs(vf) > 4) yaw *= 1.45;
    S.h += yaw * dt;
    const fx2 = Math.sin(S.h), fz2 = Math.cos(S.h), rx2 = -Math.cos(S.h), rz2 = Math.sin(S.h);
    // 速度ベクトルは世界系で保持→向きが変わると横滑りになる（ドリフト）
    let vx = fx * vf + rx * vl, vz = fz * vf + rz * vl;
    S.drift = Math.abs(vx * rx2 + vz * rz2);
    let nx = S.x + vx * dt, nz = S.z + vz * dt;
    // 水・世界の端
    const g = groundH(nx, nz);
    if (g < -1.5 || nx < X0 + 40 || nx > X0 + SIZE - 40 || nz < Z0 + 40 || nz > Z0 + SIZE - 40) { vx *= -0.2; vz *= -0.2; nx = S.x; nz = S.z; S.shake = Math.max(S.shake, 0.3); }
    else if (g < -0.35) { vx *= 1 - 2.2 * dt; vz *= 1 - 2.2 * dt; }
    // 衝突（円）
    for (let it = 0; it < 3; it++) {
      const hs = collide(nx, nz, 1.3); if (!hs.length) break;
      for (const h of hs) {
        nx += h.nx * h.pen; nz += h.nz * h.pen;
        const vn = vx * h.nx + vz * h.nz;
        if (vn < 0) {
          vx -= 1.15 * vn * h.nx; vz -= 1.15 * vn * h.nz;
          const f = Math.max(0.55, 1 - -vn * 0.035); vx *= f; vz *= f;
          if (-vn > 2) { S.shake = Math.max(S.shake, Math.min(0.9, -vn * 0.05)); thump(-vn); }
        }
      }
    }
    S.x = nx; S.z = nz; S.vx = vx; S.vz = vz;
    S.speed = vx * fx2 + vz * fz2;
    // 高さ（段差でジャンプ）
    const a = groundH(S.x + fx2 * 1.2, S.z + fz2 * 1.2), b = groundH(S.x - fx2 * 0.9 + rx2 * 0.88, S.z - fz2 * 0.9 + rz2 * 0.88), c = groundH(S.x - fx2 * 0.9 - rx2 * 0.88, S.z - fz2 * 0.9 - rz2 * 0.88);
    const gy = (a + (b + c) / 2) / 2;
    S.vy -= 20 * dt; const ny = S.y + S.vy * dt;
    if (ny <= gy) { const vv = (gy - S.y) / dt; if (S.vy < -6) S.shake = Math.max(S.shake, 0.25); S.vy = clamp(vv, -3, 9); S.y = gy; S.grounded = true; } else { S.y = ny; S.grounded = false; }
    const tp = Math.atan2((a - (b + c) / 2), 2.1), tr = Math.atan2(c - b, 1.76);
    S.pitch += (tp - S.pitch) * Math.min(1, dt * 10);
    S.roll += ((tr * 0.6 + S.steer * vf * 0.004) - S.roll) * Math.min(1, dt * 8);
    S.spin += S.speed * dt / 0.34;
    S.shake = Math.max(0, S.shake - dt * 1.8);
    S.throttle = thr;
    // 煙
    if ((S.drift > 3.2 || (hb && Math.abs(S.speed) > 6)) && S.grounded) for (let k = 0; k < 2; k++) puff(S.x - fx2 * 1.0 + (Math.random() - 0.5) * 1.6, S.y + 0.2, S.z - fz2 * 1.0 + (Math.random() - 0.5) * 1.6, -vx * 0.1 + (Math.random() - 0.5), 0.6, -vz * 0.1 + (Math.random() - 0.5), [0.85, 0.85, 0.85], 1.4, 1.1);
    else if (!onRoad && Math.abs(S.speed) > 5 && S.grounded && Math.random() < 0.6) puff(S.x - fx2 * 1.2, S.y + 0.2, S.z - fz2 * 1.2, (Math.random() - 0.5), 0.8, (Math.random() - 0.5), [0.7, 0.58, 0.42], 1.0, 0.9);
  }

  function updateCar(t) {
    car.position.set(S.x, S.y, S.z); car.rotation.y = S.h;
    rig.rotation.set(-S.pitch, 0, S.roll, 'ZXY');
    wF.steer.rotation.y = -S.steer * 0.5;
    wF.spin.rotation.x = wL.spin.rotation.x = wR.spin.rotation.x = S.spin;
    drv.rotation.z = -S.steer * 0.12;
  }

  function updateCamera(dt) {
    const sp = Math.abs(S.speed);
    const fx = Math.sin(S.h), fz = Math.cos(S.h);
    camH += angDiff(camH, S.h) * (1 - Math.exp(-dt * (S.camMode === 1 ? 14 : 3.0)));
    const cfx = Math.sin(camH), cfz = Math.cos(camH);
    let desired = new THREE.Vector3(), look = new THREE.Vector3(), fov = 62 + Math.min(sp, 30) * 0.5;
    if (S.camMode === 0) {
      desired.set(S.x - cfx * 8.8, S.y + 3.6 + sp * 0.02, S.z - cfz * 8.8); look.set(S.x + fx * 4, S.y + 1.4, S.z + fz * 4);
    } else if (S.camMode === 1) {
      desired.set(S.x + fx * 0.15, S.y + 1.55, S.z + fz * 0.15); look.set(S.x + fx * 14, S.y + 1.3 + Math.sin(S.pitch) * -6, S.z + fz * 14); fov += 8;
    } else {
      desired.set(S.x - cfx * 14, S.y + 62, S.z - cfz * 14); look.set(S.x + fx * 4, S.y, S.z + fz * 4); fov = 58;
    }
    const k = S.camMode === 1 ? 1 : 1 - Math.exp(-dt * 9);
    camPos.lerp(desired, k); camLook.lerp(look, S.camMode === 1 ? 1 : 1 - Math.exp(-dt * 12));
    const gmin = groundH(camPos.x, camPos.z) + 1.0; if (camPos.y < gmin) camPos.y = gmin;
    camera.position.copy(camPos);
    if (S.shake > 0) camera.position.add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(S.shake * 0.6));
    camera.lookAt(camLook); camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
    car.visible = true; drv.visible = S.camMode !== 1;
  }
  // 初期カメラ
  camPos.set(S.x - Math.sin(S.h) * 8.8, S.y + 3.6, S.z - Math.cos(S.h) * 8.8); camLook.set(S.x, S.y + 1.4, S.z);

  function updateHud() {
    const kmh = Math.abs(S.speed) * 3.6; drawSpeedo(kmh);
    $('time').textContent = fmt(S.time);
    $('prog').textContent = `${S.stamps} / ${SPOTS.length}`;
    // 目標
    let tgt = null, bd = 1e12;
    world.spots.forEach(s => { if (!s.collected) { const d = (s.x - S.x) ** 2 + (s.z - S.z) ** 2; if (d < bd) { bd = d; tgt = s; } } });
    const arrow = $('arrow');
    if (tgt) {
      const dx = tgt.x - S.x, dz = tgt.z - S.z, d = Math.sqrt(bd);
      const fx = Math.sin(S.h), fz = Math.cos(S.h), rx = -Math.cos(S.h), rz = Math.sin(S.h);
      const rel = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
      arrow.style.transform = `rotate(${rel}rad)`; arrow.style.opacity = 1;
      $('dist').textContent = d > 1000 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m';
      $('tname').textContent = tgt.name;
    } else { arrow.style.opacity = 0; $('dist').textContent = '全スポット制覇！'; $('tname').textContent = ''; }
    // ミニマップ
    mm.drawImage(mmBg, 0, 0);
    for (const s of world.spots) { const [px, py] = mp(s.x, s.z); mm.fillStyle = s.collected ? '#888' : '#' + s.color.toString(16).padStart(6, '0'); mm.beginPath(); mm.arc(px, py, 4, 0, 7); mm.fill(); mm.strokeStyle = '#000'; mm.lineWidth = 1; mm.stroke(); }
    const [cx, cy] = mp(S.x, S.z); mm.save(); mm.translate(cx, cy); mm.rotate(-S.h + Math.PI); mm.fillStyle = '#fff'; mm.strokeStyle = '#d00'; mm.lineWidth = 1.5;
    mm.beginPath(); mm.moveTo(0, -6); mm.lineTo(4, 5); mm.lineTo(-4, 5); mm.closePath(); mm.fill(); mm.stroke(); mm.restore();
    // 音
    if (audio.o) { const t = audio.ac.currentTime, r = Math.abs(S.speed) / 27; audio.o.frequency.setTargetAtTime(48 + r * 110 + (S.throttle ? 14 : 0), t, 0.05); audio.o2.frequency.setTargetAtTime(24 + r * 55, t, 0.05); audio.f.frequency.setTargetAtTime(380 + r * 900 + (S.throttle ? 250 : 0), t, 0.08); audio.g.gain.setTargetAtTime(0.05 + (S.throttle ? 0.04 : 0), t, 0.1); }
  }

  // ---------- メインループ ----------
  loadMsg.textContent = '準備完了！'; $('loading').style.display = 'none'; $('start').style.display = 'flex';
  const clock = new THREE.Clock(); let fpsAcc = 0, fpsN = 0, tAll = 0;
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05); tAll += dt;
    if (S.started) {
      if (!S.finished) S.time += dt;
      const sub = 2; for (let i = 0; i < sub; i++) physics(dt / sub);
      for (const [i, s] of world.spots.entries()) if (!s.collected && Math.hypot(s.x - S.x, s.z - S.z) < 19) collect(s, i);
      if (cardT > 0) { cardT -= dt; if (cardT <= 0) $('card').classList.remove('show'); }
      updateHud();
    } else { S.h += 0; }
    stepParticles(dt);
    updateCar(tAll); updateCamera(dt);
    world.update(dt, tAll, camera, car.position);
    renderer.render(scene, camera);
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { $('perf').textContent = `${Math.round(fpsN / fpsAcc)} FPS / ${renderer.info.render.calls} draw / ${(renderer.info.render.triangles / 1000).toFixed(0)}k tri`; fpsAcc = 0; fpsN = 0; }
  }
  frame();
  window.__game = { S, scene, renderer, world, camera, keys, respawn };
}
main().catch(e => { console.error(e); const m = document.getElementById('loadmsg'); if (m) m.textContent = 'エラー: ' + e.message; });
