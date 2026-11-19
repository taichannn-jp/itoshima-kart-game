// ワールド構築：地形・海・空・道路・建物・植生・スポット。InstancedMeshでDrawCallを抑える
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as G from './geo.js';
import * as X from './tex.js';
const { SIZE, SEG, X0, Z0, STEP, SPOTS, ROADS, TOWN, TOWN_X, TOWN_Z, HUMPS, HUMP_R, HUMP_H, rng, clamp, lerp, smooth, fbm, landD, coastX, terrainH, groundH, roadDist, nearestRoad, fieldAt, inTown } = G;

export const SUN_DIR = new THREE.Vector3(-0.88, 0.27, 0.3).normalize();
const UP = new THREE.Vector3(0, 1, 0);

// ---------- 衝突（円＋回転箱、空間ハッシュ） ----------
const CS = 32, hash = new Map();
const hk = (i, j) => (i + 500) * 1000 + (j + 500);
function reg(o, x0, z0, x1, z1) {
  for (let i = Math.floor(x0 / CS); i <= Math.floor(x1 / CS); i++) for (let j = Math.floor(z0 / CS); j <= Math.floor(z1 / CS); j++) {
    const k = hk(i, j); let a = hash.get(k); if (!a) hash.set(k, a = []); a.push(o);
  }
}
export function addCircle(x, z, r) { reg({ t: 0, x, z, r }, x - r, z - r, x + r, z + r); }
export function addBox(x, z, hw, hd, rot) {
  const R = Math.hypot(hw, hd);
  reg({ t: 1, x, z, hw, hd, c: Math.cos(rot), s: Math.sin(rot) }, x - R, z - R, x + R, z + R);
}
const hits = [];
export function collide(px, pz, pr) {
  hits.length = 0;
  const a = hash.get(hk(Math.floor(px / CS), Math.floor(pz / CS)));
  if (!a) return hits;
  for (const o of a) {
    if (o.t === 0) {
      const dx = px - o.x, dz = pz - o.z, d = Math.hypot(dx, dz), m = pr + o.r;
      if (d < m) hits.push({ nx: d > 1e-4 ? dx / d : 1, nz: d > 1e-4 ? dz / d : 0, pen: m - d });
    } else {
      const dx = px - o.x, dz = pz - o.z;
      const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c;
      const cx = clamp(lx, -o.hw, o.hw), cz = clamp(lz, -o.hd, o.hd);
      let vx = lx - cx, vz = lz - cz, d = Math.hypot(vx, vz), nlx, nlz, pen;
      if (d > 1e-4) { if (d >= pr) continue; nlx = vx / d; nlz = vz / d; pen = pr - d; }
      else { // 内部
        const ex = o.hw - Math.abs(lx), ez = o.hd - Math.abs(lz);
        if (ex < ez) { nlx = Math.sign(lx) || 1; nlz = 0; pen = ex + pr; } else { nlx = 0; nlz = Math.sign(lz) || 1; pen = ez + pr; }
      }
      hits.push({ nx: nlx * o.c + nlz * o.s, nz: -nlx * o.s + nlz * o.c, pen });
    }
  }
  return hits;
}

// ---------- インスタンスヘルパー ----------
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _V = new THREE.Vector3(), _S = new THREE.Vector3(), _C = new THREE.Color();
class Inst {
  constructor(geo, mat, max, shadow = true) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max); this.mesh.castShadow = shadow; this.n = 0; this.max = max;
  }
  add(x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, color = null) {
    if (this.n >= this.max) return;
    _Q.setFromAxisAngle(UP, ry);
    _M.compose(_V.set(x, y, z), _Q, _S.set(sx, sy, sz));
    this.mesh.setMatrixAt(this.n, _M);
    if (color !== null) this.mesh.setColorAt(this.n, _C.set(color));
    this.n++;
  }
  // 任意クォータニオン版
  addQ(x, y, z, q, sx = 1, sy = 1, sz = 1) {
    if (this.n >= this.max) return;
    _M.compose(_V.set(x, y, z), q, _S.set(sx, sy, sz)); this.mesh.setMatrixAt(this.n++, _M);
  }
  done(scene) {
    this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere(); this.mesh.computeBoundingBox();
    scene.add(this.mesh); return this.mesh;
  }
}
const lam = (o) => new THREE.MeshLambertMaterial(o);

function roadTangent(s, i) {
  const a = s[Math.max(0, i - 1)], b = s[Math.min(s.length - 1, i + 1)];
  let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; return [tx / l, tz / l];
}

export function buildWorld(scene, renderer) {
  G.buildHeights();
  // 端をなだらかに海面下へ（世界の縁を隠す）
  const W1 = SEG + 1;
  for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
    const e = Math.min(i, SEG - i, j, SEG - j) * STEP;
    const f = smooth(0, 170, e);
    if (f < 1) G.H[j * W1 + i] = G.H[j * W1 + i] * f + (-4) * (1 - f);
  }
  const R = rng(1234);
  const world = { spots: [], anim: [], SUN_DIR };

  // ---------- 空 ----------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: SUN_DIR }, uTime: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `varying vec3 vDir; uniform vec3 uSun; uniform float uTime;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      void main(){
        vec3 d=normalize(vDir); float y=d.y;
        vec3 hor=vec3(0.95,0.62,0.42), mid=vec3(0.88,0.46,0.46), top=vec3(0.16,0.27,0.55);
        vec3 col=mix(hor,mid,smoothstep(0.0,0.2,y)); col=mix(col,top,smoothstep(0.15,0.8,y));
        float sd=max(dot(d,uSun),0.0);
        col+=vec3(1.0,0.5,0.18)*pow(sd,5.0)*0.55+vec3(1.0,0.78,0.45)*pow(sd,48.0)*0.9;
        col+=vec3(1.0,0.96,0.85)*smoothstep(0.9990,0.9997,sd)*3.0;
        if(y>0.01){
          vec2 uv=d.xz/(y+0.22)*1.4+vec2(uTime*0.004,0.0);
          float c=n(uv*2.)*0.5+n(uv*4.+3.)*0.3+n(uv*9.)*0.2; c=smoothstep(0.48,0.82,c);
          vec3 cc=mix(vec3(1.0,0.58,0.4),vec3(0.5,0.33,0.5),smoothstep(0.0,0.55,y));
          cc+=vec3(1.0,0.6,0.3)*pow(sd,3.0)*0.7;
          col=mix(col,cc,c*smoothstep(0.01,0.18,y)*0.85);
        }
        if(y<0.0) col=mix(hor,hor*0.8,clamp(-y*4.0,0.0,1.0));
        gl_FragColor=vec4(col,1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), skyMat);
  sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky); world.sky = sky;

  scene.fog = new THREE.FogExp2(0xf0a574, 0.00072);
  scene.add(new THREE.HemisphereLight(0xffc9a4, 0x5b4c62, 1.15));
  const sun = new THREE.DirectionalLight(0xffa862, 3.0);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 1; sc.far = 500;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.4;
  scene.add(sun, sun.target); world.sun = sun;

  // ---------- 地形（地色キャンバス＋ディテール乗算） ----------
  {
    const N = 1024, cvs = document.createElement('canvas'); cvs.width = cvs.height = N;
    const ctx = cvs.getContext('2d'), im = ctx.createImageData(N, N), d = im.data;
    const FC = [[112, 160, 62], [205, 175, 78], [122, 88, 58], [146, 188, 84], [72, 128, 56]];
    for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
      const x = X0 + (px + 0.5) / N * SIZE, z = Z0 + (py + 0.5) / N * SIZE;
      const ld = landD(x, z), h = terrainH(x, z);
      const sl = Math.hypot(terrainH(x + 5, z) - terrainH(x - 5, z), terrainH(x, z + 5) - terrainH(x, z - 5)) / 10;
      const nz = fbm(x * 0.03, z * 0.03, 2);
      let r, g, b;
      if (ld < 6 + nz * 8) { // 砂浜 / 海底
        if (ld < -4) { r = 150; g = 138; b = 105; } else { const w = smooth(-4, 4, ld); r = lerp(165, 232, w); g = lerp(150, 212, w); b = lerp(115, 165, w); }
      } else if (inTown(x, z, 35)) { r = 128; g = 124; b = 116; }
      else {
        const f = fieldAt(x, z);
        if (f === -2) { r = 175; g = 152; b = 108; }
        else if (f >= 0) { const c = FC[f % 5]; const k = 0.9 + nz * 0.2; r = c[0] * k; g = c[1] * k; b = c[2] * k; }
        else { const k = 0.85 + nz * 0.35; r = 98 * k; g = 138 * k; b = 62 * k; }
        const fo = smooth(22, 85, h);
        if (fo > 0) { const k = 0.8 + nz * 0.4; r = lerp(r, 44 * k, fo); g = lerp(g, 88 * k, fo); b = lerp(b, 44 * k, fo); }
        const ro = smooth(0.55, 0.95, sl) * smooth(15, 50, h);
        if (ro > 0) { r = lerp(r, 118, ro); g = lerp(g, 108, ro); b = lerp(b, 94, ro); }
      }
      const k = (py * N + px) * 4; d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    const colorMap = new THREE.CanvasTexture(cvs); colorMap.colorSpace = THREE.SRGBColorSpace; colorMap.anisotropy = 8;
    const detail = X.detailTex(); detail.repeat.set(SIZE / 7, SIZE / 7); detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); geo.rotateX(-Math.PI / 2); geo.translate(X0 + SIZE / 2, 0, Z0 + SIZE / 2);
    const pos = geo.attributes.position; for (let i = 0; i < pos.count; i++) pos.setY(i, G.H[i]);
    geo.computeVertexNormals();
    const mat = lam({ map: colorMap });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.detailMap = { value: detail };
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= (0.55 + 0.9*texture2D(detailMap, vMapUv*' + (SIZE / 7).toFixed(1) + ').r) * (0.8 + 0.4*texture2D(detailMap, vMapUv*' + (SIZE / 90).toFixed(1) + ').g);');
    };
    const terrain = new THREE.Mesh(geo, mat); terrain.receiveShadow = true; scene.add(terrain);
    world.terrain = terrain;
  }

  // ---------- 海 ----------
  {
    const n = X.seaNormalTex(); n.repeat.set(900, 900);
    const geo = new THREE.PlaneGeometry(9000, 9000); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshPhongMaterial({ color: 0x1a6f94, specular: 0xffc88a, shininess: 140, normalMap: n, normalScale: new THREE.Vector2(0.6, 0.6), transparent: true, opacity: 0.84 });
    const sea = new THREE.Mesh(geo, mat); sea.position.set(0, -0.25, 0); sea.receiveShadow = true; scene.add(sea);
    world.sea = sea; world.anim.push((dt, t) => { n.offset.set(t * 0.004, t * 0.0025); });
  }

  // ---------- 道路（1メッシュに統合） ----------
  {
    const asph = X.asphaltTex(); asph.repeat.set(1, 1);
    const P = [], UV = [], IDX = [];
    ROADS.forEach((r, ri) => {
      const s = r.samples, base = P.length / 3, off = 0.12 + ri * 0.008;
      for (let i = 0; i < s.length; i++) {
        const [tx, tz] = roadTangent(s, i), nx = -tz, nz = tx, hw = r.w / 2;
        for (const side of [-1, 1]) {
          const x = s[i].x + nx * hw * side, z = s[i].z + nz * hw * side;
          P.push(x, groundH0(x, z, s[i].h) + off, z); UV.push(side < 0 ? 0 : 1, s[i].s / 20);
        }
        if (i) { const a = base + (i - 1) * 2; IDX.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      }
    });
    function groundH0(x, z, h) { return h; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex(IDX); g.computeVertexNormals();
    // 法線が下向きなら反転
    const nn = g.attributes.normal; for (let i = 0; i < nn.count; i++) if (nn.getY(i) < 0) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
    const m = lam({ map: asph, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const road = new THREE.Mesh(g, m); road.receiveShadow = true; scene.add(road);
  }
  // 速度バンプ
  {
    const geo = new THREE.CylinderGeometry(HUMP_R, HUMP_R, 9, 24, 1, false, 0, Math.PI * 2);
    const mat = lam({ map: X.stripeTex('#ffd23f', '#222', 12) });
    for (const p of HUMPS) {
      const m = new THREE.Mesh(geo, mat);
      // z方向: 軸をz向きに
      if (p.dir === 'x') m.rotation.z = Math.PI / 2; else m.rotation.x = Math.PI / 2;
      m.position.set(p.x, terrainH(p.x, p.z) - (HUMP_R - HUMP_H) + 0.02, p.z); m.receiveShadow = true; m.castShadow = true; scene.add(m);
    }
  }

  // ---------- 木（山・防風林） ----------
  {
    const fol = X.foliageTex(); fol.repeat.set(1, 1);
    const cone = new THREE.ConeGeometry(3.2, 11, 7, 1); cone.translate(0, 5.0, 0);
    const crown = new THREE.IcosahedronGeometry(4.2, 1); crown.scale(1, 0.85, 1); crown.translate(0, 7.2, 0);
    const trunkG = new THREE.CylinderGeometry(0.35, 0.55, 5, 6); trunkG.translate(0, 2.5, 0);
    const mat = lam({ map: fol, color: 0xffffff });
    const A = new Inst(cone, mat, 6500), B = new Inst(crown, mat, 700), T = new Inst(trunkG, lam({ map: X.barkTex() }), 700);
    const cols = [0xcfe8b0, 0xffffff, 0xb8d890, 0xe0f0c0, 0x9cc080];
    for (let k = 0; k < 40000 && (A.n < 6000 || B.n < 650); k++) {
      const x = X0 + 60 + R() * (SIZE - 120), z = Z0 + 60 + R() * (SIZE - 120);
      const ld = landD(x, z); if (ld < 28) continue;
      const h = terrainH(x, z); if (h < 0.5) continue;
      const nr = nearestRoad(x, z); if (nr && nr.d < nr.s.w / 2 + 5) continue;
      if (inTown(x, z, 14)) continue;
      const f = fieldAt(x, z); if (f >= 0 || f === -2) continue;
      const nz = fbm(x * 0.006 + 40, z * 0.006, 2);
      const mt = smooth(20, 60, h);
      if (R() > (mt > 0.3 ? 0.95 : smooth(0.48, 0.7, nz) * 0.9)) continue;
      const sc = 0.8 + R() * 0.9, ry = R() * 6.28, col = cols[(R() * cols.length) | 0];
      const near = nr && nr.d < 45;
      if (mt < 0.5 && R() < 0.35) {
        if (B.n >= B.max) continue;
        B.add(x, h - 0.3, z, ry, sc, sc, sc, col); T.add(x, h - 0.3, z, 0, sc, sc, sc);
        if (near) addCircle(x, z, 0.7 * sc);
      } else {
        if (A.n >= A.max) continue;
        A.add(x, h - 0.4, z, ry, sc, sc * (0.9 + R() * 0.5), sc, col);
        if (near) addCircle(x, z, 0.7 * sc);
      }
    }
    A.done(scene); B.done(scene); T.done(scene);
  }

  // ---------- ヤシ並木（サンセットロード） ----------
  {
    const trunk = new THREE.CylinderGeometry(0.28, 0.45, 9, 8); trunk.translate(0, 4.5, 0);
    const frond = X.frondTex();
    const fr = [];
    for (let k = 0; k < 8; k++) {
      const pg = new THREE.PlaneGeometry(6, 1.5, 4, 1); pg.translate(3, 0, 0);
      const p = pg.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) - x * x * 0.07); }
      pg.rotateY(k / 8 * Math.PI * 2 + (k % 2) * 0.2); pg.rotateZ(0); pg.translate(0, 9, 0);
      fr.push(pg);
    }
    const fg = mergeGeometries(fr);
    const barkM = lam({ map: X.barkTex() });
    const fm = new THREE.MeshLambertMaterial({ map: frond, alphaTest: 0.4, side: THREE.DoubleSide, color: 0xe0f0b0 });
    const T = new Inst(trunk, barkM, 400), F = new Inst(fg, fm, 400);
    const road = ROADS.find(r => r.name === 'sunset');
    let last = -99;
    for (let i = 0; i < road.samples.length; i++) {
      const s = road.samples[i]; if (s.z > 140 || s.z < -1040) continue;
      if (s.s - last < 22) continue; last = s.s;
      const [tx, tz] = roadTangent(road.samples, i), nx = -tz, nz = tx;
      for (const side of [-1, 1]) {
        const x = s.x + nx * (s.w / 2 + 4.5) * side, z = s.z + nz * (s.w / 2 + 4.5) * side;
        if (Math.abs(s.z - 100) < 22 && x < s.x) continue;
        const h = terrainH(x, z); if (h < 0.3) continue;
        const sc = 0.85 + R() * 0.4, ry = R() * 6.28;
        T.add(x, h - 0.2, z, ry, sc, sc, sc); F.add(x, h - 0.2, z, ry, sc, sc, sc); addCircle(x, z, 0.6);
      }
    }
    // スポット周辺に密に
    const sp = SPOTS.find(s => s.id === 'palm');
    for (let k = 0; k < 26; k++) {
      const a = R() * 6.28, rr = 22 + R() * 30, x = sp.x + Math.cos(a) * rr, z = sp.z + Math.sin(a) * rr;
      const nr = nearestRoad(x, z); if (nr && nr.d < nr.s.w / 2 + 6) continue; if (landD(x, z) < 8) continue;
      const h = terrainH(x, z), sc = 0.9 + R() * 0.5;
      T.add(x, h - 0.2, z, a, sc, sc, sc); F.add(x, h - 0.2, z, a, sc, sc, sc); addCircle(x, z, 0.6);
    }
    T.done(scene); F.done(scene);
  }

  // ---------- 町（筑前前原駅周辺）----------
  {
    const roofM = lam({ map: X.roofTex([95, 98, 104], 3) });
    const variants = [[2, 0, 1], [3, 1, 2], [4, 2, 3], [3, 3, 4], [2, 4, 5], [4, 5, 6], [3, 0, 7], [2, 1, 8]];
    const insts = variants.map(([fl, st, seed]) => {
      const geo = new THREE.BoxGeometry(14, fl * 4, 12); geo.translate(0, fl * 2, 0);
      geo.clearGroups(); geo.addGroup(0, 12, 0); geo.addGroup(12, 12, 1); geo.addGroup(24, 12, 0);
      const fm = lam({ map: X.facadeTex(fl, st, seed) });
      const I = new Inst(geo, [fm, roofM], 40); I.fl = fl; return I;
    });
    for (let i = 0; i < TOWN.n; i++) for (let j = 0; j < TOWN.n; j++) {
      if (i === 2 && j === 1) continue; // 駅ブロック
      const gx = TOWN_X[i], gz = TOWN_Z[j];
      const put = (cx, cz, rot) => {
        if (R() < 0.1) return;
        const k = (R() * variants.length) | 0, h = terrainH(cx, cz);
        insts[k].add(cx, h - 0.2, cz, rot, 1, 1, 1);
        addBox(cx, cz, 7, 6, rot);
      };
      for (let q = 0; q < 4; q++) { put(gx + 14.5 + q * 16, gz + 13.5, 0); put(gx + 14.5 + q * 16, gz + 76.5, 0); }
      for (const z of [33, 57]) { put(gx + 13.5, gz + z, Math.PI / 2); put(gx + 76.5, gz + z, Math.PI / 2); }
    }
    insts.forEach(I => { I.mesh.receiveShadow = true; I.done(scene); });
    // 駅舎
    const st = SPOTS.find(s => s.id === 'station');
    const sx = 745, sz = 284, sh = terrainH(sx, sz);
    const body = new THREE.Mesh(new THREE.BoxGeometry(28, 11, 12), lam({ map: X.plasterTex([225, 222, 210], 9) }));
    body.position.set(sx, sh + 5.3, sz); body.castShadow = body.receiveShadow = true; scene.add(body);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(28, 11), lam({ map: X.stationTex() }));
    front.position.set(sx, sh + 5.3, sz + 6.02); front.castShadow = false; scene.add(front);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(32, 0.8, 16), lam({ color: 0x2c4f84 }));
    roof.position.set(sx, sh + 11.4, sz + 1.5); roof.castShadow = true; scene.add(roof);
    addBox(sx, sz, 14, 6, 0);
    const plaza = new THREE.Mesh(new THREE.PlaneGeometry(40, 6), lam({ map: X.asphaltTex(), color: 0xb0aaa0 }));
    plaza.rotation.x = -Math.PI / 2; plaza.position.set(sx, sh + 0.1, sz + 9); plaza.material.polygonOffset = true; plaza.material.polygonOffsetFactor = -2; scene.add(plaza);
    world.station = st;
  }

  // ---------- 民家 ----------
  {
    const bodyG = new THREE.BoxGeometry(9, 4.2, 7); bodyG.translate(0, 2.1, 0);
    const roofG = new THREE.ConeGeometry(Math.SQRT2, 1, 4, 1); roofG.rotateY(Math.PI / 4); roofG.translate(0, 0.5, 0);
    const B = new Inst(bodyG, lam({ map: X.plasterTex([238, 232, 220], 3) }), 400);
    const Rf = new Inst(roofG, lam({ map: X.roofTex([92, 70, 62], 7) }), 400);
    const tints = [0xffffff, 0xfff0d8, 0xe8f0ff, 0xf6e0d0, 0xe0ecd8];
    for (const r of ROADS) {
      if (r.name.startsWith('tx') || r.name.startsWith('tz') || r.name === 'beach' || r.name === 'itoasai') continue;
      for (let i = 3; i < r.samples.length - 3; i += 4) {
        const s = r.samples[i], [tx, tz] = roadTangent(r.samples, i), side = R() < 0.5 ? -1 : 1, off = s.w / 2 + 14 + R() * 12;
        const x = s.x - tz * off * side, z = s.z + tx * off * side;
        if (landD(x, z) < 45 || inTown(x, z, 30)) continue;
        const h = terrainH(x, z); if (h > 30 || R() < 0.35) continue;
        const nr = nearestRoad(x, z); if (nr && nr.d < nr.s.w / 2 + 9) continue;
        const ry = Math.atan2(tx, tz) + Math.PI / 2;
        B.add(x, h - 0.2, z, ry, 1, 1, 1, tints[(R() * tints.length) | 0]);
        Rf.add(x, h + 3.9, z, ry, 5.1, 2.9, 4.1);
        addBox(x, z, 4.5, 3.5, ry);
      }
    }
    B.mesh.receiveShadow = true; B.done(scene); Rf.done(scene);
  }

  // ---------- 電柱・ガードレール・標識 ----------
  {
    const pole = new THREE.CylinderGeometry(0.14, 0.2, 9, 6); pole.translate(0, 4.5, 0);
    const arm = new THREE.BoxGeometry(2.6, 0.12, 0.12); arm.translate(0, 8.3, 0);
    const pm = lam({ color: 0x7a7468 });
    const P = new Inst(mergeGeometries([pole, arm]), pm, 600);
    const wires = [];
    for (const r of ROADS) {
      if (r.name === 'beach' || r.name === 'itoasai') continue;
      const town = r.name.startsWith('tx') || r.name.startsWith('tz');
      if (town && !['tx0', 'tx4', 'tz0', 'tz4'].includes(r.name)) continue;
      let acc = 1e9, prev = null;
      for (let i = 0; i < r.samples.length; i += 1) {
        const s = r.samples[i]; acc += i ? Math.hypot(s.x - r.samples[i - 1].x, s.z - r.samples[i - 1].z) : 0;
        if (acc < 42) continue; acc = 0;
        const [tx, tz] = roadTangent(r.samples, i), off = s.w / 2 + 2.5;
        const side = r.name === 'sunset' ? (tz > 0 ? -1 : 1) * 1 : 1; // sunsetは陸側（東）
        let x = s.x - tz * off * side, z = s.z + tx * off * side;
        if (r.name === 'sunset' && x < s.x) { x = s.x + tz * off * side; z = s.z - tx * off * side; }
        const h = terrainH(x, z); if (h < 0.2) continue;
        const ry = Math.atan2(tx, tz);
        P.add(x, h - 0.2, z, ry); addCircle(x, z, 0.45);
        if (prev) for (const dy of [8.3, 8.0]) for (const ox of [-1.2, 1.2]) {
          const pc = Math.cos(ry), ps = Math.sin(ry);
          wires.push(prev[0] + pc * ox, prev[1] + dy - (dy === 8.0 ? 0.0 : 0), prev[2] - ps * ox, x + pc * ox, h - 0.2 + dy, z - ps * ox);
        }
        prev = [x, h - 0.2, z];
      }
    }
    P.done(scene);
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    scene.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x2a2a2a })));

    // ガードレール（サンセットロード海側）
    const rail = new THREE.BoxGeometry(0.12, 0.34, 14.1), post = new THREE.BoxGeometry(0.14, 0.9, 0.14);
    const Rl = new Inst(rail, lam({ color: 0xd8dadc }), 200, false), Ps = new Inst(post, lam({ color: 0x909090 }), 200, false);
    const sr = ROADS.find(r => r.name === 'sunset');
    for (let i = 1; i < sr.samples.length - 1; i++) {
      const s = sr.samples[i]; if (s.z > 230 || s.z < -1030 || Math.abs(s.z - 100) < 24 || i % 1) continue;
      const [tx, tz] = roadTangent(sr.samples, i); let nx = -tz, nz = tx; if (nx > 0) { nx = -nx; nz = -nz; }
      const off = s.w / 2 + 1.1, x = s.x + nx * off, z = s.z + nz * off, h = terrainH(x, z), ry = Math.atan2(tx, tz);
      Rl.add(x, h + 0.7, z, ry); Ps.add(x, h + 0.4, z, ry);
      for (let q = -1; q <= 1; q++) addCircle(x + tx * q * 4.6, z + tz * q * 4.6, 0.9);
    }
    Rl.done(scene); Ps.done(scene);

    // 標識（速度制限・観光案内）
    const postG = new THREE.CylinderGeometry(0.05, 0.05, 2.8, 6); postG.translate(0, 1.4, 0);
    const bd = new THREE.CircleGeometry(0.45, 20); bd.translate(0, 2.6, 0);
    const bd2 = new THREE.PlaneGeometry(1.6, 1.6); bd2.translate(0, 2.4, 0);
    const SP = new Inst(postG, lam({ color: 0x888888 }), 80, false);
    const S1 = new Inst(bd, new THREE.MeshLambertMaterial({ map: X.signTex('speed') }), 40, false);
    const S2 = new Inst(bd2, new THREE.MeshLambertMaterial({ map: X.signTex('tour'), side: THREE.DoubleSide }), 40, false);
    ROADS.forEach(r => {
      if (r.name === 'beach' || r.name === 'itoasai' || r.name.startsWith('tz')) return;
      const step = r.name.startsWith('tx') ? 3 : 14;
      for (let i = 5; i < r.samples.length - 5; i += step) {
        const s = r.samples[i], [tx, tz] = roadTangent(r.samples, i), off = s.w / 2 + 1.6, x = s.x + tz * off, z = s.z - tx * off;
        if (terrainH(x, z) < 0.3) continue;
        const ry = Math.atan2(tx, tz) + (R() < 0.5 ? 0 : Math.PI), h = terrainH(x, z);
        SP.add(x, h, z, ry);
        if ((i / step) % 2) S1.add(x, h, z, ry); else S2.add(x, h, z, ry);
        addCircle(x, z, 0.3);
      }
    });
    SP.done(scene); S1.done(scene); S2.done(scene);
  }

  // ---------- 海沿いカフェ・直売所 ----------
  {
    const defs = [
      ['Sea Breeze', '#f3dcc0', -700], ['海のカフェ SUNSET', '#9ad0c8', -380], ['浜の食堂', '#f0b8a0', -200],
      ['Cafe ITOSHIMA', '#d8e4a8', 20], ['PALM TERRACE', '#f6e2a0', 175], ['焼き牡蠣 小屋', '#b8c8e0', -900],
    ];
    const sr = ROADS.find(r => r.name === 'sunset');
    const roofG = new THREE.BoxGeometry(13.4, 0.5, 8.4);
    const roofM = lam({ color: 0x80523a });
    defs.forEach(([name, col, zt], di) => {
      let bi = 0, bd = 1e9; sr.samples.forEach((s, i) => { const d = Math.abs(s.z - zt); if (d < bd) { bd = d; bi = i; } });
      const s = sr.samples[bi], [tx, tz] = roadTangent(sr.samples, bi);
      let nx = -tz, nz = tx; if (nx < 0) { nx = -nx; nz = -nz; } // 陸側へ
      const off = s.w / 2 + 13, x = s.x + nx * off, z = s.z + nz * off, h = terrainH(x, z);
      const th = Math.atan2(-nx, -nz); // 正面(+z)が道路側
      const g = new THREE.Group(); g.position.set(x, h - 0.1, z); g.rotation.y = th;
      const box = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 7), lam({ map: X.plasterTex([240, 232, 215], di + 20) })); box.position.y = 2.5; box.castShadow = box.receiveShadow = true;
      const fc = new THREE.Mesh(new THREE.PlaneGeometry(12, 5), lam({ map: X.cafeTex(name, col, di + 40) })); fc.position.set(0, 2.5, 3.52);
      const rf = new THREE.Mesh(roofG, roofM); rf.position.set(0, 5.2, 0.3); rf.castShadow = true;
      g.add(box, fc, rf); scene.add(g); addBox(x, z, 6, 3.5, th);
    });
    // パラソル（二見ヶ浦の砂浜）
    const um = new THREE.ConeGeometry(1.6, 0.8, 8); um.translate(0, 2.3, 0);
    const up = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 5); up.translate(0, 1.2, 0);
    const U = new Inst(um, lam({ map: X.umbrellaTex() }), 40), Up = new Inst(up, lam({ color: 0xeeeeee }), 40, false);
    const fs = SPOTS[0];
    for (let k = 0; k < 18; k++) {
      const z = fs.z - 90 + R() * 200, x = coastX(z) + 10 + R() * 22;
      const h = terrainH(x, z); if (h < 0.2 || Math.hypot(x - fs.x, z - fs.z) < 14) continue;
      const ry = R() * 6; U.add(x, h, z, ry); Up.add(x, h, z, ry);
    }
    U.done(scene); Up.done(scene);
  }

  // ---------- 二見ヶ浦 夫婦岩＋鳥居 ----------
  {
    const rockM = lam({ map: X.rockTex(4, [120, 114, 106]) });
    const mk = (sx, sy, sz, x, y, z, seed) => {
      const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, r2 = rng(seed);
      for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(p, i); const k = 1 + (fbm(v.x * 2 + seed, v.z * 2 + v.y, 2) - 0.5) * 0.45; p.setXYZ(i, v.x * k, v.y * k, v.z * k); }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, rockM); m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m;
    };
    const cx = coastX(100);
    mk(7.5, 9, 6.5, cx - 38, -2, 98, 3); addCircle(cx - 38, 98, 6.5);
    mk(4.6, 5.4, 4, cx - 24, -1.6, 112, 8); addCircle(cx - 24, 112, 4);
    // 注連縄
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(cx - 36, 5.6, 100), new THREE.Vector3(cx - 31, 3.9, 105), new THREE.Vector3(cx - 26.5, 3.0, 110)]);
    const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.22, 6), lam({ color: 0xf2ead2 })); scene.add(rope);
    // 鳥居（白）
    const wm = lam({ color: 0xf6f2ea });
    const tg = new THREE.Group();
    for (const dz of [-2.6, 2.6]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 5.2, 10), wm); p.position.set(0, 2.6, dz); p.castShadow = true; tg.add(p); }
    const kasa = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.4, 7.8), wm); kasa.position.y = 5.3; kasa.castShadow = true;
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 6), wm); nuki.position.y = 4.2;
    const shima = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 8.2), wm); shima.position.y = 5.65;
    tg.add(kasa, nuki, shima);
    tg.position.set(cx - 10, terrainH(cx - 10, 100) - 0.2, 100); scene.add(tg);
    addCircle(cx - 10, 97.4, 0.4); addCircle(cx - 10, 102.6, 0.4);
  }

  // ---------- 芥屋の大門（柱状節理）----------
  {
    const kr = G.KEYA_ROCK, base = terrainH(kr.x, kr.z);
    const geo = new THREE.CylinderGeometry(1.15, 1.25, 1, 6, 1); geo.translate(0, 0.5, 0);
    const bas = X.basaltTex();
    const C = new Inst(geo, lam({ map: bas }), 160);
    const sp = 2.2;
    for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
      const x = i * sp + (j & 1) * sp * 0.5, z = j * sp * 0.866, r = Math.hypot(x, z), a = Math.atan2(z, x);
      const lim = 21 + 4 * Math.sin(a * 3 + 1);
      if (r > lim) continue;
      const k = 1 - r / lim;
      const hgt = 9 + 28 * Math.pow(k, 0.7) + (G.h2(i + 50, j + 50) - 0.5) * 6;
      // 海側(西)が高い崖
      const w = 1 + 0.35 * clamp(-x / 20, -1, 1);
      C.add(kr.x + x, base - 4, kr.z + z, (G.h2(i, j) - 0.5) * 0.4, 1, hgt * w + 4, 1);
    }
    C.done(scene);
    addCircle(kr.x, kr.z, 17);
    // 岩の台座
    const rockM = lam({ map: X.rockTex(9, [92, 88, 84]) });
    const g = new THREE.IcosahedronGeometry(1, 2); const m = new THREE.Mesh(g, rockM);
    m.scale.set(26, 6, 26); m.position.set(kr.x, base - 1, kr.z); m.receiveShadow = true; scene.add(m);
  }

  // ---------- 白糸の滝 ----------
  {
    const sp = SPOTS.find(s => s.id === 'shiraito'), h0 = terrainH(sp.x, sp.z);
    let fz = sp.z + 50; while (fz < sp.z + 120 && terrainH(sp.x, fz) < h0 + 14) fz += 2;
    const top = terrainH(sp.x, fz), H = 34;
    const cliff = new THREE.Mesh(new THREE.BoxGeometry(46, H + 22, 14), lam({ map: X.rockTex(6, [96, 100, 92]) }));
    cliff.position.set(sp.x, h0 + (H + 22) / 2 - 6, fz + 5); cliff.castShadow = cliff.receiveShadow = true; scene.add(cliff);
    const ft = X.fallsTex(); ft.repeat.set(1, 1.5);
    const fall = new THREE.Mesh(new THREE.PlaneGeometry(9, H), new THREE.MeshBasicMaterial({ map: ft, transparent: true, opacity: 0.92, fog: true }));
    fall.position.set(sp.x, h0 + H / 2 - 1, fz - 2.1); scene.add(fall);
    world.anim.push((dt) => { ft.offset.y -= dt * 0.9; });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(11, 24), new THREE.MeshPhongMaterial({ color: 0x3b9bb8, specular: 0xffffff, shininess: 80, transparent: true, opacity: 0.85 }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(sp.x, h0 + 0.14, fz - 9); scene.add(pool);
    const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: X.glowTex(), color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
    mist.scale.set(24, 12, 1); mist.position.set(sp.x, h0 + 5, fz - 5); scene.add(mist);
    addBox(sp.x, fz + 5, 23, 7, 0);
    // 渓流の岩
    const rm = lam({ map: X.rockTex(2) });
    for (let k = 0; k < 10; k++) {
      const a = R() * 6.28, rr = 11 + R() * 5, x = sp.x + Math.cos(a) * rr, z = fz - 8 + Math.sin(a) * rr * 0.8;
      const nr = nearestRoad(x, z); if (nr && nr.d < nr.s.w / 2 + 3) continue;
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), rm); const s = 1 + R() * 1.4; m.scale.set(s * 1.4, s, s * 1.2);
      m.position.set(x, terrainH(x, z) + 0.2, z); m.castShadow = true; scene.add(m); addCircle(x, z, s * 1.2);
    }
  }

  // ---------- 伊都菜彩（直売所） ----------
  {
    const sp = SPOTS.find(s => s.id === 'itoasai'), h = terrainH(sp.x, sp.z) + 0.15;
    let hm = -9; for (const dx of [-25, 0, 25]) for (const dz of [-14, 0, 14, 24]) hm = Math.max(hm, terrainH(sp.x + dx, sp.z + dz));
    const lot = new THREE.Mesh(new THREE.PlaneGeometry(56, 34), lam({ map: X.asphaltTex(), color: 0xc8c4bc }));
    lot.rotation.x = -Math.PI / 2; lot.position.set(sp.x, hm + 0.12, sp.z + 3); lot.receiveShadow = true;
    lot.material.polygonOffset = true; lot.material.polygonOffsetFactor = -2; scene.add(lot);
    const bz = sp.z + 34, bh = hm;
    const fm = lam({ map: X.itoasaiTex() }), wm = lam({ map: X.plasterTex([246, 242, 232], 12) });
    const b = new THREE.Mesh(new THREE.BoxGeometry(46, 7.5, 14), [wm, wm, lam({ color: 0xb9433a }), wm, wm, fm]);
    b.position.set(sp.x, bh + 3.7, bz); b.castShadow = b.receiveShadow = true; scene.add(b);
    const rf = new THREE.Mesh(new THREE.BoxGeometry(50, 0.6, 18), lam({ color: 0xb9433a })); rf.position.set(sp.x, bh + 7.8, bz - 1); rf.castShadow = true; scene.add(rf);
    addBox(sp.x, bz, 23, 7, 0);
    // のぼり旗
    const fg = new THREE.PlaneGeometry(1.1, 4), fmat = new THREE.MeshLambertMaterial({ map: X.stripeTex('#e8473a', '#ffffff', 2), side: THREE.DoubleSide });
    for (let k = 0; k < 8; k++) { const f = new THREE.Mesh(fg, fmat); f.rotation.y = Math.PI / 2; f.position.set(sp.x - 22 + k * 6.3, hm + 3, sp.z + 19); scene.add(f); }
  }

  // ---------- スポット看板・マーカー ----------
  {
    const beamG = new THREE.CylinderGeometry(3.2, 3.2, 160, 20, 1, true); beamG.translate(0, 80, 0);
    const ringG = new THREE.RingGeometry(13, 17, 40); ringG.rotateX(-Math.PI / 2);
    const postG = new THREE.CylinderGeometry(0.1, 0.1, 3.2, 6); postG.translate(0, 1.6, 0);
    for (const s of SPOTS) {
      const base = Math.max(terrainH(s.x, s.z), 0.1);
      const beamM = new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const beam = new THREE.Mesh(beamG, beamM); beam.position.set(s.x, base, s.z);
      const ringM = new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(ringG, ringM); ring.position.set(s.x, base + 0.5, s.z);
      scene.add(beam, ring);
      // 名前看板（道路脇ではなくスポット横）
      const bd = new THREE.Group(); bd.position.set(s.x + 6, base, s.z + 6);
      const pl = new THREE.Mesh(postG, lam({ color: 0x5a4632 })); bd.add(pl);
      const pg = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshBasicMaterial({ map: X.labelTex(s.name, null, '#1f3a4d', '#fff', 512, 128) })); pg.position.y = 3.4; bd.add(pg);
      const pg2 = pg.clone(); pg2.rotation.y = Math.PI; bd.add(pg2);
      scene.add(bd);
      world.spots.push({ ...s, y: base, beam, ring, collected: false, beamM, ringM });
    }
  }

  // 夕日の反射きらめき・マーカー演出
  world.anim.push((dt, t) => {
    for (const sp of world.spots) {
      sp.ring.scale.setScalar(1 + 0.06 * Math.sin(t * 3 + sp.x));
      sp.beamM.opacity = sp.collected ? 0.0 : 0.3 + 0.08 * Math.sin(t * 2.4);
      sp.ringM.opacity = sp.collected ? 0.12 : 0.55;
    }
  });
  world.update = (dt, t, cam, carPos) => {
    for (const f of world.anim) f(dt, t);
    sky.position.copy(cam.position); skyMat.uniforms.uTime.value = t;
    // 影カメラは車を追う（テクセルスナップで揺れ防止）
    const q = 160 / 2048 * 2;
    const tx = Math.round(carPos.x / q) * q, tz = Math.round(carPos.z / q) * q;
    sun.target.position.set(tx, carPos.y, tz); sun.position.set(tx + SUN_DIR.x * 250, carPos.y + SUN_DIR.y * 250, tz + SUN_DIR.z * 250);
    sun.target.updateMatrixWorld();
  };
  return world;
}
