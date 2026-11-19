// ワールド構築：地形・海・空・道路・建物・植生・スポット・レースサーキット・アイテム
// InstancedMeshでDrawCallを最小化し、高FPSを維持
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as G from './geo.js';
import * as X from './tex.js';

const {
  SIZE, SEG, X0, Z0, STEP, SPOTS, ROADS, TOWN, TOWN_X, TOWN_Z,
  HUMPS, HUMP_R, HUMP_H, rng, clamp, lerp, smooth, fbm, landD,
  coastX, terrainH, groundH, roadDist, nearestRoad, fieldAt, inTown,
  CIRCUIT_SAMPLES, ITEM_BOX_ZONES, START_GRID, CHECKPOINTS,
  RAIL_Z, FUMIKIRI, RAIL_PTS, KEYA_ROCK, FUTAMI_ROCK,
  checkAnyCourseOverlap, checkBoxOverlap, checkCircleOverlap, pointRibbonDist,
} = G;

export const SUN_DIR = new THREE.Vector3(-0.88, 0.27, 0.3).normalize();
const UP = new THREE.Vector3(0, 1, 0);

// ---------- 衝突（円＋回転箱、空間ハッシュ） ----------
const CS = 32, hash = new Map();
const hk = (i, j) => (i + 500) * 1000 + (j + 500);
export const ALL_OBSTACLES = [];
export function clearObstacles() {
  hash.clear();
  ALL_OBSTACLES.length = 0;
}
function reg(o, x0, z0, x1, z1) {
  ALL_OBSTACLES.push(o);
  for (let i = Math.floor(x0 / CS); i <= Math.floor(x1 / CS); i++) for (let j = Math.floor(z0 / CS); j <= Math.floor(z1 / CS); j++) {
    const k = hk(i, j); let a = hash.get(k); if (!a) hash.set(k, a = []); a.push(o);
  }
}
export function addCircle(x, z, r, name = '') { reg({ t: 0, x, z, r, name }, x - r, z - r, x + r, z + r); }
export function addBox(x, z, hw, hd, rot = 0, name = '') {
  const R = Math.hypot(hw, hd);
  reg({ t: 1, x, z, hw, hd, rot, c: Math.cos(rot), s: Math.sin(rot), name }, x - R, z - R, x + R, z + R);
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
      else {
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
  done(scene) {
    this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere(); this.mesh.computeBoundingBox();
    scene.add(this.mesh); return this.mesh;
  }
}
const lam = (o) => new THREE.MeshLambertMaterial(o);

function roadTangent(s, i, loop = false) {
  const len = s.length;
  const a = loop ? s[(i - 1 + len) % len] : s[Math.max(0, i - 1)];
  const b = loop ? s[(i + 1) % len] : s[Math.min(len - 1, i + 1)];
  let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; return [tx / l, tz / l];
}

// ---------- コーナー手前への路面矢印・シェブロン（矢羽）サイン配置 ----------
function addCornerGuidanceToRibbon(ribbonMesh, samples, width) {
  const count = samples.length;
  const hw = width / 2;
  const curveIndices = [];
  let lastAddedS = -999;

  for (let i = 0; i < count; i++) {
    const prev = samples[(i - 2 + count) % count];
    const next = samples[(i + 2) % count];
    const a1 = Math.atan2(prev.tx, prev.tz);
    const a2 = Math.atan2(next.tx, next.tz);
    let diff = a2 - a1;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;

    const curvature = Math.abs(diff);
    // 曲率が大きいカーブ・コーナー
    if (curvature > 0.30) {
      const curDist = samples[i].s;
      if (Math.abs(curDist - lastAddedS) > 40) {
        curveIndices.push({ idx: i, dir: diff > 0 ? 1 : -1, curvature });
        lastAddedS = curDist;
      }
    }
  }

  const chevronTex = (X.roadChevronTex ? X.roadChevronTex() : null);
  const arrowMat = lam({
    map: X.arrowSignTex(),
    side: THREE.DoubleSide
  });
  const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.8, 6);
  postGeo.translate(0, 1.4, 0);
  const postMat = lam({ color: 0x555555 });
  const arrowGeo = new THREE.PlaneGeometry(3.6, 1.8);

  curveIndices.forEach(({ idx, dir }) => {
    // コーナー手前（約2〜3サンプル手前）
    const approachIdx = (idx - 3 + count) % count;
    const s = samples[approachIdx];
    const tx = s.tx, tz = s.tz;
    const nx = -tz, nz = tx;
    const ry = Math.atan2(tx, tz);

    // 1. 路面シェブロン矢印（路面に描かれた蛍光黄色の矢羽）
    if (chevronTex) {
      const pGeo = new THREE.PlaneGeometry(4.2, 4.2);
      pGeo.rotateX(-Math.PI / 2);
      const pMat = new THREE.MeshBasicMaterial({
        map: chevronTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
      });
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.position.set(s.x, G.groundH(s.x, s.z) + 0.055, s.z);
      pMesh.rotation.y = ry;
      ribbonMesh.add(pMesh);
    }

    // 2. コース外側のシェブロン看板（矢羽サイン）
    const signSide = (dir > 0) ? 1 : -1;
    const signX = s.x + nx * (hw + 2.4) * signSide;
    const signZ = s.z + nz * (hw + 2.4) * signSide;
    const signH = G.groundH(signX, signZ);

    const grp = new THREE.Group();
    grp.position.set(signX, signH, signZ);
    grp.rotation.y = ry + (signSide > 0 ? 0.35 : -0.35);

    const post = new THREE.Mesh(postGeo, postMat);
    const board = new THREE.Mesh(arrowGeo, arrowMat);
    board.position.y = 2.0;
    if (dir < 0) board.rotation.y = Math.PI;

    grp.add(post, board);
    ribbonMesh.add(grp);
  });
}

// 4コース専用コースリボン（一定幅の帯メッシュ）生成
export function createCourseRibbonMesh(course) {
  let c = course;
  if (typeof c === 'string') {
    c = G.getCourse(c);
  }
  if (!c) c = G.COURSES.peninsula;
  const samples = c.samples || (Array.isArray(c) ? c : G.COURSES.peninsula.samples);
  const count = samples.length;
  const width = G.COURSE_WIDTH;
  const hw = width / 2;
  const off = 0.05; // 地面＋0.05mに密着（坂でも浮かない・埋もれない設定）

  const P = [], UV = [], IDX = [];

  for (let i = 0; i < count; i++) {
    const s = samples[i];
    const prev = samples[(i - 1 + count) % count];
    const next = samples[(i + 1) % count];
    let tx = next.x - prev.x, tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len; tz /= len;
    const nx = -tz, nz = tx;

    // 左右の端点座標：地形高さ groundH に +0.05m 密着
    const lx = s.x - nx * hw, lz = s.z - nz * hw;
    const rx = s.x + nx * hw, rz = s.z + nz * hw;
    const lh = G.groundH(lx, lz) + off;
    const rh = G.groundH(rx, rz) + off;

    const v = s.s / 16.0;
    // 左端 (u = 0)
    P.push(lx, lh, lz);
    UV.push(0, v);

    // 右端 (u = 1)
    P.push(rx, rh, rz);
    UV.push(1, v);

    if (i > 0) {
      const a = (i - 1) * 2;
      IDX.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  // 閉ループを結ぶ
  if (count > 2) {
    const last = (count - 1) * 2;
    IDX.push(last, 0, last + 1, last + 1, 0, 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  geo.setIndex(IDX);
  geo.computeVertexNormals();

  const nn = geo.attributes.normal;
  for (let i = 0; i < nn.count; i++) {
    if (nn.getY(i) < 0) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
  }

  const mat = lam({
    map: X.courseRibbonTex(),
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide
  });

  const ribbonMesh = new THREE.Mesh(geo, mat);
  ribbonMesh.name = `course_ribbon_${c.id || 'course'}`;
  ribbonMesh.receiveShadow = true;

  // コーナー手前の路面矢印・シェブロン看板を追加
  addCornerGuidanceToRibbon(ribbonMesh, samples, width);

  return ribbonMesh;
}

export function buildWorld(scene, renderer, onProgress = null) {
  clearObstacles();
  onProgress?.(10, '地形・玄界灘・標高メッシュを生成中…');
  G.buildHeights();
  // 端をなだらかに海面下へ（世界の縁を隠す）
  const W1 = SEG + 1;
  for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
    const e = Math.min(i, SEG - i, j, SEG - j) * STEP;
    const f = smooth(0, 170, e);
    if (f < 1) G.H[j * W1 + i] = G.H[j * W1 + i] * f + (-4) * (1 - f);
  }
  const R = rng(1234);
  const world = { spots: [], anim: [], SUN_DIR, itemBoxes: [] };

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

  // ---------- 道路（レース本線・ショートカット・市街地） ----------
  onProgress?.(35, '糸島一周サーキット＆道路網を敷設中…');
  {
    const asph = X.asphaltTex(); asph.repeat.set(1, 1);
    const P = [], UV = [], IDX = [];
    const mudP = [], mudUV = [], mudIDX = [];

    ROADS.forEach((r, ri) => {
      const s = r.samples, isMud = r.isMud, isLoop = r.loop;
      const targetP = isMud ? mudP : P, targetUV = isMud ? mudUV : UV, targetIDX = isMud ? mudIDX : IDX;
      const base = targetP.length / 3, off = 0.12 + ri * 0.006;
      const count = s.length;

      for (let i = 0; i < count; i++) {
        const [tx, tz] = roadTangent(s, i, isLoop), nx = -tz, nz = tx, hw = r.w / 2;
        for (const side of [-1, 1]) {
          const x = s[i].x + nx * hw * side, z = s[i].z + nz * hw * side;
          targetP.push(x, s[i].h + off, z);
          targetUV.push(side < 0 ? 0 : 1, s[i].s / 20);
        }
        if (i > 0) {
          const a = base + (i - 1) * 2;
          targetIDX.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      if (isLoop && count > 2) {
        // 閉ループの最後と最初を結ぶ
        const last = base + (count - 1) * 2;
        targetIDX.push(last, base, last + 1, last + 1, base, base + 1);
      }
    });

    // アスファルト道路
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex(IDX); g.computeVertexNormals();
    const nn = g.attributes.normal;
    for (let i = 0; i < nn.count; i++) if (nn.getY(i) < 0) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
    const m = lam({ map: asph, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const road = new THREE.Mesh(g, m); road.receiveShadow = true; scene.add(road);

    // ショートカット（土・泥道）
    if (mudP.length > 0) {
      const mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.Float32BufferAttribute(mudP, 3));
      mg.setAttribute('uv', new THREE.Float32BufferAttribute(mudUV, 2));
      mg.setIndex(mudIDX); mg.computeVertexNormals();
      const mm = lam({ color: 0x8a623a, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mudRoad = new THREE.Mesh(mg, mm); mudRoad.receiveShadow = true; scene.add(mudRoad);
    }

    // ---------- レース用赤白縁石（Kerb） ----------
    {
      const kerbMat = lam({
        map: X.kerbTex(),
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const kP = [], kUV = [], kIDX = [];
      const s = CIRCUIT_SAMPLES, cLen = s.length;
      for (let i = 0; i < cLen; i += 2) {
        const p1 = s[i], p2 = s[(i + 1) % cLen];
        const [tx, tz] = roadTangent(s, i, true), nx = -tz, nz = tx;
        // コース両端に0.9m幅の赤白縁石：地面に密着
        for (const side of [-1, 1]) {
          const hw = p1.w / 2;
          const kBase = kP.length / 3;
          for (let step = 0; step < 2; step++) {
            const cur = step === 0 ? p1 : p2;
            const x0 = cur.x + nx * hw * side, z0 = cur.z + nz * hw * side;
            const x1 = cur.x + nx * (hw + 1.1) * side, z1 = cur.z + nz * (hw + 1.1) * side;
            kP.push(x0, G.groundH(x0, z0) + 0.052, z0); kUV.push(0, cur.s / 8);
            kP.push(x1, G.groundH(x1, z1) + 0.054, z1); kUV.push(1, cur.s / 8);
          }
          kIDX.push(kBase, kBase + 2, kBase + 1, kBase + 1, kBase + 2, kBase + 3);
        }
      }
      const kg = new THREE.BufferGeometry();
      kg.setAttribute('position', new THREE.Float32BufferAttribute(kP, 3));
      kg.setAttribute('uv', new THREE.Float32BufferAttribute(kUV, 2));
      kg.setIndex(kIDX); kg.computeVertexNormals();
      const kerbMesh = new THREE.Mesh(kg, kerbMat);
      kerbMesh.receiveShadow = true; scene.add(kerbMesh);
    }

    // ---------- 4コース専用リボン（帯道路）の敷設 ----------
    const courseRibbons = {};
    for (const c of G.COURSE_LIST) {
      const ribbon = createCourseRibbonMesh(c);
      ribbon.visible = (c.id === 'peninsula');
      scene.add(ribbon);
      courseRibbons[c.id] = ribbon;
    }
    world.courseRibbons = courseRibbons;
    world.setCourseRibbon = (courseId) => {
      const targetId = (courseId === 'sprint') ? 'maebara' : courseId;
      for (const [id, ribbon] of Object.entries(courseRibbons)) {
        ribbon.visible = (id === targetId);
      }
    };
  }

  // 速度バンプ
  {
    const geo = new THREE.CylinderGeometry(HUMP_R, HUMP_R, 9, 24, 1, false, 0, Math.PI * 2);
    const mat = lam({ map: X.stripeTex('#ffd23f', '#222', 12) });
    for (const p of HUMPS) {
      const m = new THREE.Mesh(geo, mat);
      if (p.dir === 'x') m.rotation.z = Math.PI / 2; else m.rotation.x = Math.PI / 2;
      m.position.set(p.x, terrainH(p.x, p.z) - (HUMP_R - HUMP_H) + 0.02, p.z); m.receiveShadow = true; m.castShadow = true; scene.add(m);
    }
  }

  // ---------- スタート / フィニッシュライン ＆ ゲート ----------
  {
    const s0 = CIRCUIT_SAMPLES[0];
    const th = Math.atan2(s0.tx, s0.tz);
    // チェッカーライン路面
    const clGeo = new THREE.PlaneGeometry(14, 3.2); clGeo.rotateX(-Math.PI / 2);
    const clMat = lam({ map: X.checkerTex(), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const cl = new THREE.Mesh(clGeo, clMat);
    const s0H = G.groundH(s0.x, s0.z);
    cl.position.set(s0.x, s0H + 0.052, s0.z); cl.rotation.y = th; cl.receiveShadow = true;
    scene.add(cl);

    // スタートゲートアーチ
    const gateGroup = new THREE.Group();
    gateGroup.position.set(s0.x, s0H, s0.z);
    gateGroup.rotation.y = th;

    const trussM = lam({ color: 0xdddddd });
    const postG = new THREE.BoxGeometry(0.8, 8.5, 0.8);
    const gateOff = 9.6; // コース幅14m (hw=7m) から2.6m離し、柱半径1.2mでリボン端からマージン1.4m確保
    const pL = new THREE.Mesh(postG, trussM); pL.position.set(-gateOff, 4.25, 0); pL.castShadow = true;
    const pR = new THREE.Mesh(postG, trussM); pR.position.set(gateOff, 4.25, 0); pR.castShadow = true;
    const beamG = new THREE.BoxGeometry(gateOff * 2 + 0.8, 1.2, 1.2);
    const topBeam = new THREE.Mesh(beamG, trussM); topBeam.position.set(0, 8.2, 0); topBeam.castShadow = true;

    // 「ITOSHIMA GRAND PRIX」バナー看板
    const bannerGeo = new THREE.PlaneGeometry(12, 2.0);
    const bcv = document.createElement('canvas'); bcv.width = 512; bcv.height = 128;
    const bx = bcv.getContext('2d');
    bx.fillStyle = '#d9363e'; bx.fillRect(0, 0, 512, 128);
    bx.fillStyle = '#ffffff'; bx.font = '900 38px sans-serif'; bx.textAlign = 'center'; bx.textBaseline = 'middle';
    bx.fillText('ITOSHIMA GRAND PRIX', 256, 42);
    bx.font = 'bold 24px sans-serif'; bx.fillStyle = '#ffd666';
    bx.fillText('START / FINISH', 256, 92);
    const bannerTex = new THREE.CanvasTexture(bcv); bannerTex.colorSpace = THREE.SRGBColorSpace;
    const bannerMat = lam({ map: bannerTex });
    const banner = new THREE.Mesh(bannerGeo, bannerMat); banner.position.set(0, 6.6, 0.62);
    const bannerBack = new THREE.Mesh(bannerGeo, bannerMat); bannerBack.position.set(0, 6.6, -0.62); bannerBack.rotation.y = Math.PI;

    // シグナルランプ4灯（3赤＋1青/緑）
    const sigGroup = new THREE.Group(); sigGroup.position.set(0, 5.2, 0);
    const sigBox = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.2, 0.5), lam({ color: 0x111111 }));
    sigGroup.add(sigBox);
    const lights = [];
    for (let i = 0; i < 4; i++) {
      const isGo = (i === 3);
      const col = isGo ? 0x00e676 : 0xff1744;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), new THREE.MeshBasicMaterial({ color: 0x333333 }));
      bulb.position.set(-2.25 + i * 1.5, 0, 0.28);
      sigGroup.add(bulb);
      lights.push({ bulb, onColor: col, offColor: 0x333333 });
    }
    gateGroup.add(pL, pR, topBeam, banner, bannerBack, sigGroup);
    scene.add(gateGroup);
    addCircle(s0.x - gateOff * Math.cos(th), s0.z + gateOff * Math.sin(th), 1.2, 'スタートゲート柱L');
    addCircle(s0.x + gateOff * Math.cos(th), s0.z - gateOff * Math.sin(th), 1.2, 'スタートゲート柱R');
    world.startGate = { gateGroup, lights };
  }

  // ---------- アイテムボックス（3Dクリスタルキューブ） ----------
  {
    world.itemBoxMat = new THREE.MeshPhongMaterial({
      map: X.itemBoxTex(), transparent: true, opacity: 0.88,
      specular: 0xffffff, shininess: 120, side: THREE.DoubleSide,
    });
    world.itemCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff388 });
    world.cubeGeo = new THREE.BoxGeometry(1.6, 1.6, 1.6);
    world.coreGeo = new THREE.SphereGeometry(0.55, 12, 10);

    setupCourseItemBoxes(world, scene, G.COURSES.peninsula);

    world.anim.push((dt, t) => {
      for (const b of world.itemBoxes) {
        if (b.active) {
          b.group.visible = true;
          b.cube.rotation.y += dt * 2.4;
          b.cube.rotation.x = Math.sin(t * 3 + b.x) * 0.2;
          b.group.position.y = b.baseY + Math.sin(t * 4 + b.x) * 0.25;
        } else {
          b.group.visible = false;
          b.respawnTimer -= dt;
          if (b.respawnTimer <= 0) {
            b.active = true;
          }
        }
      }
    });
  }

  // ---------- コーナー誘導矢印看板（Arrow Signs） ----------
  {
    const arrowMat = lam({ map: X.arrowSignTex(), side: THREE.DoubleSide });
    const arrowGeo = new THREE.PlaneGeometry(3.6, 1.8);
    const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.8, 6);
    postGeo.translate(0, 1.4, 0);
    const postMat = lam({ color: 0x555555 });

    // カーブのきつい地点（芥屋の大門、桜井、今津湾入口、前原峠など）
    const curveSampleIndices = [18, 55, 110, 160, 210, 260, 310, 360];
    curveSampleIndices.forEach(idx => {
      if (idx >= CIRCUIT_SAMPLES.length) return;
      const s = CIRCUIT_SAMPLES[idx];
      const [tx, tz] = roadTangent(CIRCUIT_SAMPLES, idx, true);
      const nx = -tz, nz = tx;
      // コース外側（nx側）
      let ax = s.x + nx * (s.w / 2 + 2.5), az = s.z + nz * (s.w / 2 + 2.5);
      let ry = Math.atan2(tx, tz) + Math.PI / 2;
      if (checkAnyCourseOverlap({ t: 0, x: ax, z: az, r: 0.6 }, 1.0).overlap) {
        const oppX = s.x - nx * (s.w / 2 + 2.5), oppZ = s.z - nz * (s.w / 2 + 2.5);
        if (!checkAnyCourseOverlap({ t: 0, x: oppX, z: oppZ, r: 0.6 }, 1.0).overlap) {
          ax = oppX; az = oppZ;
          ry = Math.atan2(tx, tz) - Math.PI / 2;
        } else {
          return;
        }
      }
      const ah = terrainH(ax, az);

      const grp = new THREE.Group();
      grp.position.set(ax, ah, az);
      grp.rotation.y = ry;
      const post1 = new THREE.Mesh(postGeo, postMat); post1.position.x = -1.2;
      const post2 = new THREE.Mesh(postGeo, postMat); post2.position.x = 1.2;
      const board = new THREE.Mesh(arrowGeo, arrowMat); board.position.y = 2.2;
      grp.add(post1, post2, board);
      scene.add(grp);
      addCircle(ax, az, 0.6, 'コーナー誘導看板');
    });
  }

  // ---------- 木（近距離3Dモデル ＆ 遠景ビルボード板ポリ ハイブリッドLOD） ----------
  // 切替距離: 道路・コースから約150m未満は近距離3Dモデル、150m以上および山岳遠景は写真テクスチャ板ポリ
  const LOD_CUTOFF_DIST = 150;
  {
    // 近距離用 3Dメッシュ
    const fol = X.foliageTex(); fol.repeat.set(1, 1);
    const cone = new THREE.ConeGeometry(3.2, 11, 7, 1); cone.translate(0, 5.0, 0);
    const crown = new THREE.IcosahedronGeometry(4.2, 1); crown.scale(1, 0.85, 1); crown.translate(0, 7.2, 0);
    const trunkG = new THREE.CylinderGeometry(0.35, 0.55, 5, 6); trunkG.translate(0, 2.5, 0);
    const mat3D = lam({ map: fol, color: 0xffffff });
    const A = new Inst(cone, mat3D, 2500), B = new Inst(crown, mat3D, 600), T = new Inst(trunkG, lam({ map: X.barkTex() }), 600);

    // 遠景用 写真テクスチャ クロス板ポリ（Cross-quad Billboard: わずか4ポリゴンで全方位立体視）
    const p1 = new THREE.PlaneGeometry(8, 14); p1.translate(0, 7, 0);
    const p2 = p1.clone(); p2.rotateY(Math.PI / 2);
    const crossGeo = mergeGeometries([p1, p2]);

    const needleMat = new THREE.MeshLambertMaterial({
      map: X.treeBillboardTex(0),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      transparent: false
    });
    const broadMat = new THREE.MeshLambertMaterial({
      map: X.treeBillboardTex(1),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      transparent: false
    });
    const FarNeedle = new Inst(crossGeo, needleMat, 5000);
    const FarBroad = new Inst(crossGeo, broadMat, 1500);

    const cols = [0xcfe8b0, 0xffffff, 0xb8d890, 0xe0f0c0, 0x9cc080];
    for (let k = 0; k < 50000 && (A.n < A.max || FarNeedle.n < FarNeedle.max); k++) {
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

      const rDist = nr ? nr.d : 999;
      const isFar = (rDist >= LOD_CUTOFF_DIST) || (mt > 0.6); // 150m以上または急峻山岳はビルボード板ポリ

      if (isFar) {
        // 遠景：写真テクスチャ板ポリで軽量描画（山岳の豊かな緑を低負荷で再現）
        if (mt > 0.4 || R() < 0.75) {
          if (FarNeedle.n < FarNeedle.max) FarNeedle.add(x, h - 0.3, z, ry, sc, sc * (0.95 + R() * 0.4), sc, col);
        } else {
          if (FarBroad.n < FarBroad.max) FarBroad.add(x, h - 0.3, z, ry, sc, sc, sc, col);
        }
      } else {
        // 近距離（<150m）：緻密な3Dモデル（枝葉立体感・衝突判定）
        const near = rDist < 45;
        if (mt < 0.5 && R() < 0.35) {
          if (B.n < B.max) {
            B.add(x, h - 0.3, z, ry, sc, sc, sc, col); T.add(x, h - 0.3, z, 0, sc, sc, sc);
            if (near) addCircle(x, z, 0.7 * sc);
          }
        } else {
          if (A.n < A.max) {
            A.add(x, h - 0.4, z, ry, sc, sc * (0.9 + R() * 0.5), sc, col);
            if (near) addCircle(x, z, 0.7 * sc);
          }
        }
      }
    }
    A.done(scene); B.done(scene); T.done(scene);
    FarNeedle.done(scene); FarBroad.done(scene);

    // 遠景ビルボード（市街地・九大東側の遠景ビル群）
    const bldgPlateGeo = new THREE.PlaneGeometry(16, 24); bldgPlateGeo.translate(0, 12, 0);
    const bldgBillboardMat = new THREE.MeshLambertMaterial({
      map: X.buildingBillboardTex(5, 0),
      alphaTest: 0.3,
      side: THREE.DoubleSide
    });
    const BldFar = new Inst(bldgPlateGeo, bldgBillboardMat, 80);
    // 前原駅南東や九大東側・周船寺・今宿方面の遠景スカイライン
    const bldgPositions = [
      [890, 420], [920, 390], [950, 430], [980, 400], [1010, 440],
      [1040, 380], [1070, 420], [1100, 390], [1130, 430], [1160, 410],
      [960, 260], [980, 240], [1010, 270], [1040, 250], [1080, 280],
      [880, 480], [910, 460], [940, 490], [970, 470], [1000, 500],
      [1030, 460], [1060, 480], [1090, 470], [1120, 500], [1150, 480],
      [930, 180], [960, 160], [990, 170], [1020, 150], [1050, 180],
      [1080, 160], [1110, 190], [1140, 170]
    ];
    bldgPositions.forEach(([bx, bz], bi) => {
      const bh = terrainH(bx, bz);
      const bSc = 1.0 + (bi % 3) * 0.25;
      BldFar.add(bx, bh - 0.2, bz, Math.PI / 4, bSc, bSc, bSc);
    });
    BldFar.done(scene);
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
      pg.rotateY(k / 8 * Math.PI * 2 + (k % 2) * 0.2); pg.translate(0, 9, 0);
      fr.push(pg);
    }
    const fg = mergeGeometries(fr);
    const barkM = lam({ map: X.barkTex() });
    const fm = new THREE.MeshLambertMaterial({ map: frond, alphaTest: 0.4, side: THREE.DoubleSide, color: 0xe0f0b0 });
    const T = new Inst(trunk, barkM, 400), F = new Inst(fg, fm, 400);
    const sp = SPOTS.find(s => s.id === 'palm');
    for (let k = 0; k < 36; k++) {
      const z = -600 + k * 28;
      const cx = coastX(z);
      let x = cx + 55 + (k % 2) * 12;
      if (checkAnyCourseOverlap({ t: 0, x, z, r: 0.6 }, 1.0).overlap) {
        let ok = false;
        for (const dx of [3, 6, -3, -6]) {
          if (!checkAnyCourseOverlap({ t: 0, x: x + dx, z, r: 0.6 }, 1.0).overlap) {
            x += dx; ok = true; break;
          }
        }
        if (!ok) continue;
      }
      const h = terrainH(x, z); if (h < 0.3) continue;
      const sc = 0.85 + R() * 0.4, ry = R() * 6.28;
      T.add(x, h - 0.2, z, ry, sc, sc, sc); F.add(x, h - 0.2, z, ry, sc, sc, sc); addCircle(x, z, 0.6, 'ヤシの木');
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
        if (checkAnyCourseOverlap({ t: 1, x: cx, z: cz, hw: 7, hd: 6, rot }, 1.0).overlap) return; // コース上の建物をスキップ
        const k = (R() * variants.length) | 0, h = terrainH(cx, cz);
        insts[k].add(cx, h - 0.2, cz, rot, 1, 1, 1);
        addBox(cx, cz, 7, 6, rot, '前原タウンビル');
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

    // ---------- 前原中央商店街の作り込み（実在老舗・名所 ＆ 一般商店） ----------
    // 商店街入口アーチゲート「イリスロード伊都」
    const gateGrp = new THREE.Group();
    const gateTh = terrainH(590, 320);
    gateGrp.position.set(590, gateTh, 320);
    const gatePostG = new THREE.CylinderGeometry(0.35, 0.35, 7.5, 8);
    const gatePostM = lam({ color: 0xd9363e }); // 朱色のアーチ柱
    const gPostL = new THREE.Mesh(gatePostG, gatePostM); gPostL.position.set(0, 3.75, -8.5); gPostL.castShadow = true;
    const gPostR = new THREE.Mesh(gatePostG, gatePostM); gPostR.position.set(0, 3.75, 8.5); gPostR.castShadow = true;
    const gBeam = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.6, 18), lam({ color: 0x141414 })); gBeam.position.set(0, 7.2, 0);
    const gSign = new THREE.Mesh(new THREE.PlaneGeometry(16, 3.8), lam({ map: X.shoppingGateTex() }));
    gSign.position.set(0.62, 6.2, 0); gSign.rotation.y = Math.PI / 2;
    const gSignBack = gSign.clone(); gSignBack.position.x = -0.62; gSignBack.rotation.y = -Math.PI / 2;
    gateGrp.add(gPostL, gPostR, gBeam, gSign, gSignBack);
    scene.add(gateGrp);
    addCircle(590, 320 - 8.5, 0.8); addCircle(590, 320 + 8.5, 0.8);

    // 1. 実在老舗①：前原駅前「角屋食堂」（大正十年創業・老舗大衆食堂）
    {
      const kx = 518, kz = 309, kh = terrainH(kx, kz); // コース直交方向へ移動（侵入解消）
      const kBody = new THREE.Mesh(new THREE.BoxGeometry(14, 5.8, 10), lam({ map: X.kadoyaShokudoTex() }));
      kBody.position.set(kx, kh + 2.9, kz); kBody.castShadow = kBody.receiveShadow = true;
      const kRoof = new THREE.Mesh(new THREE.BoxGeometry(15, 0.6, 11), lam({ color: 0x1e3a8a }));
      kRoof.position.set(kx, kh + 6.0, kz);
      scene.add(kBody, kRoof); addBox(kx, kz, 7, 5, 0, '角屋食堂');

      // 店頭の赤い飲料自販機
      const vmG = new THREE.BoxGeometry(1.4, 2.4, 1.2);
      const vmM = lam({ map: X.vendingMachineTex('red') });
      const vm = new THREE.Mesh(vmG, vmM);
      vm.position.set(kx + 6.2, kh + 1.2, kz - 3.8); vm.castShadow = true;
      scene.add(vm); addBox(kx + 6.2, kz - 3.8, 0.8, 0.7, 0, '角屋自販機');
    }

    // 2. 実在老舗②：前原宿「古材の森」（明治34年築・豪商西原家町家カフェ）
    {
      const kx = 521, kz = 345, kh = terrainH(kx, kz); // コース直交方向へ移動（侵入解消）
      const kBody = new THREE.Mesh(new THREE.BoxGeometry(16, 6.4, 11), lam({ map: X.kozainomoriTex() }));
      kBody.position.set(kx, kh + 3.2, kz); kBody.castShadow = kBody.receiveShadow = true;
      // 重厚な日本瓦屋根
      const kRoof = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.8, 12.2), lam({ map: X.roofTex([60, 65, 75], 5) }));
      kRoof.position.set(kx, kh + 6.6, kz);
      scene.add(kBody, kRoof); addBox(kx, kz, 8, 5.5, 0, '古材の森');
    }

    // 3. 実在店舗③：「糸島くらし×ここのき」（糸島クラフト・木工生活道具）
    {
      const kx = 569, kz = 322, kh = terrainH(kx, kz); // コース直交方向へ移動（侵入解消）
      const kBody = new THREE.Mesh(new THREE.BoxGeometry(14, 5.6, 10), lam({ map: X.kokonokiTex() }));
      kBody.position.set(kx, kh + 2.8, kz); kBody.castShadow = kBody.receiveShadow = true;
      const kRoof = new THREE.Mesh(new THREE.BoxGeometry(15, 0.6, 11), lam({ color: 0x451a03 }));
      kRoof.position.set(kx, kh + 5.8, kz);
      scene.add(kBody, kRoof); addBox(kx, kz, 7, 5, 0, '糸島くらし×ここのき');
    }

    // 4. 一般的な商店群（精肉店、鮮魚店、和菓子店、ベーカリーなど実名ではない地元の店）
    const generalShops = [
      { x: 575, z: 340, fl: 2, st: 0, s: 15 },
      { x: 610, z: 340, fl: 2, st: 2, s: 16 },
      { x: 635, z: 340, fl: 3, st: 1, s: 17 },
      { x: 660, z: 340, fl: 2, st: 3, s: 18 },
      { x: 521, z: 302, fl: 2, st: 1, s: 21 }, // コース直交移動
      { x: 586, z: 306, fl: 2, st: 3, s: 22 }, // コース直交移動
      { x: 610, z: 302, fl: 3, st: 0, s: 23 },
      { x: 635, z: 302, fl: 2, st: 2, s: 24 },
      { x: 660, z: 302, fl: 2, st: 1, s: 25 },
    ];
    generalShops.forEach((sh, idx) => {
      const ch = terrainH(sh.x, sh.z);
      const bldg = new THREE.Mesh(new THREE.BoxGeometry(14, sh.fl * 2.8, 10), lam({ map: X.facadeTex(sh.fl, sh.st, sh.s) }));
      bldg.position.set(sh.x, ch + sh.fl * 1.4, sh.z); bldg.castShadow = bldg.receiveShadow = true;
      const rf = new THREE.Mesh(new THREE.BoxGeometry(15, 0.6, 11), lam({ color: idx % 2 ? 0x873800 : 0x1f1f1f }));
      rf.position.set(sh.x, ch + sh.fl * 2.8 + 0.3, sh.z);
      scene.add(bldg, rf); addBox(sh.x, sh.z, 7, 5, 0, '一般商店');
    });

    // 商店街レトロ街灯 ＆ 「イリスロード伊都」フラッグバナー
    const lampG = new THREE.CylinderGeometry(0.08, 0.1, 4.8, 6);
    const lampM = lam({ color: 0x333333 });
    const bulbG = new THREE.SphereGeometry(0.24, 10, 8);
    const bulbM = new THREE.MeshBasicMaterial({ color: 0xfff3a8 });
    const bannerGeo = new THREE.PlaneGeometry(0.8, 1.6);
    const bannerMat = lam({ map: X.irisRoadBannerTex(), side: THREE.DoubleSide });

    for (let lx = 525; lx <= 655; lx += 26) {
      for (const lz of [312, 328]) {
        const lh = terrainH(lx, lz);
        const pole = new THREE.Mesh(lampG, lampM); pole.position.set(lx, lh + 2.4, lz);
        const bulb = new THREE.Mesh(bulbG, bulbM); bulb.position.set(lx, lh + 4.7, lz);
        // イリスロード伊都 フラッグ
        const banner = new THREE.Mesh(bannerGeo, bannerMat);
        banner.position.set(lx, lh + 3.4, lz + (lz === 312 ? 0.6 : -0.6));
        banner.rotation.y = Math.PI / 2;
        scene.add(pole, bulb, banner);
      }
    }
  }

  // ---------- JR筑肥線（電車・線路・踏切ギミック） ----------
  onProgress?.(58, '前原商店街＆JR筑肥線・踏切ギミックを配置中…');
  {
    const rz = G.RAIL_Z; // z = 230
    const rh = terrainH(620, rz);

    // 線路（バラスト砂利床・スチールレール）
    const railLen = 1040;
    const railMidX = 580;
    const ballast = new THREE.Mesh(new THREE.BoxGeometry(railLen, 0.35, 6.4), lam({ map: X.railTex() }));
    ballast.position.set(railMidX, rh + 0.1, rz);
    ballast.receiveShadow = true;
    scene.add(ballast);

    // 2本のスチールレール
    const railBarG = new THREE.BoxGeometry(railLen, 0.16, 0.12);
    const railBarM = lam({ color: 0xd9d9d9 });
    const rail1 = new THREE.Mesh(railBarG, railBarM); rail1.position.set(railMidX, rh + 0.32, rz - 1.2);
    const rail2 = new THREE.Mesh(railBarG, railBarM); rail2.position.set(railMidX, rh + 0.32, rz + 1.2);
    scene.add(rail1, rail2);

    // 踏切（前原踏切：x = 620, z = 230）
    const fx = G.FUMIKIRI.x, fz = G.FUMIKIRI.z, fh = rh;
    const crossSignTex = X.crossingSignTex();

    // 踏切警報柱（道路の左右に配置）
    const createFumikiriPost = (px, pz, rotY) => {
      const grp = new THREE.Group();
      grp.position.set(px, fh, pz);
      grp.rotation.y = rotY;

      // 黄黒トラ縞ポール
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 5.4, 8), lam({ map: crossSignTex }));
      pole.position.y = 2.7; pole.castShadow = true;
      grp.add(pole);

      // 警報交差標識（X）
      const xG = new THREE.BoxGeometry(1.8, 0.22, 0.05);
      const xM = lam({ map: crossSignTex });
      const x1 = new THREE.Mesh(xG, xM); x1.position.set(0, 4.6, 0.08); x1.rotation.z = Math.PI / 4;
      const x2 = new THREE.Mesh(xG, xM); x2.position.set(0, 4.6, 0.08); x2.rotation.z = -Math.PI / 4;
      grp.add(x1, x2);

      // 2つの赤色警報灯（左右）
      const redMatL = new THREE.MeshBasicMaterial({ color: 0x330000 });
      const redMatR = new THREE.MeshBasicMaterial({ color: 0x330000 });
      const lampGeo = new THREE.SphereGeometry(0.24, 10, 8);
      const lampL = new THREE.Mesh(lampGeo, redMatL); lampL.position.set(-0.5, 4.0, 0.12);
      const lampR = new THREE.Mesh(lampGeo, redMatR); lampR.position.set(0.5, 4.0, 0.12);
      grp.add(lampL, lampR);

      // 遮断機ベース
      const baseBox = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.1, 0.6), lam({ color: 0x262626 }));
      baseBox.position.set(0, 0.55, 0); grp.add(baseBox);

      // 遮断桿（バー）
      const armPivot = new THREE.Group();
      armPivot.position.set(0, 1.0, 0.35);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 8.5), lam({ map: crossSignTex }));
      arm.position.set(0, 0, 4.25);
      armPivot.add(arm);
      armPivot.rotation.x = 1.4; // 初期状態：上向き（約80度）
      grp.add(armPivot);

      scene.add(grp);
      addCircle(px, pz, 0.6, '踏切警報柱');
      return { grp, armPivot, redMatL, redMatR };
    };

    const postL = createFumikiriPost(fx - 10, fz - 14, 0); // コースリボン外へ移動
    const postR = createFumikiriPost(fx + 6, fz + 18, Math.PI); // コースリボン外へ移動

    // JR筑肥線 3両編成電車（305系 / 地下鉄空港線直通）
    const trainGrp = new THREE.Group();
    trainGrp.position.set(620, fh + 0.35, rz);

    const sideMat = lam({ map: X.trainSideTex() });
    const frontMat = lam({ map: X.trainFrontTex() });
    const roofMat = lam({ color: 0xbfbfbf });
    const underMat = lam({ color: 0x1f1f1f });

    const mkCar = (carLen, hasFront, isRear) => {
      const car = new THREE.Group();
      // 車体
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(carLen, 3.4, 3.2),
        [roofMat, roofMat, roofMat, underMat, sideMat, sideMat]
      );
      body.position.y = 2.1; body.castShadow = true; car.add(body);

      // 前頭部・後頭部
      if (hasFront) {
        const fc = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.4), frontMat);
        fc.position.set(carLen / 2 + 0.05, 2.1, 0);
        fc.rotation.y = Math.PI / 2;
        car.add(fc);

        // 前照灯コーン光
        const hl = new THREE.Mesh(
          new THREE.ConeGeometry(3.5, 30, 8, 1, true),
          new THREE.MeshBasicMaterial({ color: 0xfffbe6, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
        );
        hl.rotation.z = -Math.PI / 2; hl.position.set(carLen / 2 + 15, 2.1, 0);
        car.add(hl);
      }
      if (isRear) {
        const rc = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.4), frontMat);
        rc.position.set(-carLen / 2 - 0.05, 2.1, 0);
        rc.rotation.y = -Math.PI / 2;
        car.add(rc);
      }
      // 台車・車輪
      const bogieG = new THREE.BoxGeometry(4.2, 0.5, 2.6);
      const b1 = new THREE.Mesh(bogieG, underMat); b1.position.set(-carLen * 0.32, 0.4, 0);
      const b2 = new THREE.Mesh(bogieG, underMat); b2.position.set(carLen * 0.32, 0.4, 0);
      car.add(b1, b2);
      return car;
    };

    const carLen = 22;
    const c1 = mkCar(carLen, true, false);  // 先頭車
    c1.position.x = carLen + 1.2;
    const c2 = mkCar(carLen, false, false); // 中間車（パンタグラフ付）
    // パンタグラフ
    const panto = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.0, 1.8), lam({ color: 0xff4d4f }));
    panto.position.set(0, 4.3, 0); c2.add(panto);
    const c3 = mkCar(carLen, false, true);  // 後尾車
    c3.position.x = -carLen - 1.2;

    trainGrp.add(c1, c2, c3);
    scene.add(trainGrp);

    // 電車データ管理
    const trainState = {
      x: 620,
      z: rz,
      y: fh + 0.35,
      speed: 24.0, // 24 m/s (約86 km/h)
      dir: 1, // 1: 東向き, -1: 西向き
      carLen,
      cars: [
        { getX: () => trainState.x + (trainState.dir === 1 ? (carLen + 1.2) : -(carLen + 1.2)), z: rz, len: carLen, w: 3.4 },
        { getX: () => trainState.x, z: rz, len: carLen, w: 3.4 },
        { getX: () => trainState.x + (trainState.dir === 1 ? -(carLen + 1.2) : (carLen + 1.2)), z: rz, len: carLen, w: 3.4 },
      ],
      crossingActive: false,
      hornTriggered: false,
    };

    world.train = trainState;
    world.fumikiri = {
      x: fx, z: fz,
      isActive: () => trainState.crossingActive,
      isBarrierClosed: () => postL.armPivot.rotation.x < 0.2,
    };

    // 電車＆踏切のアニメーション
    world.anim.push((dt, t) => {
      // 電車走行
      trainState.x += trainState.speed * trainState.dir * dt;
      if (trainState.x > 1080) { trainState.x = 1080; trainState.dir = -1; trainState.hornTriggered = false; }
      else if (trainState.x < 80) { trainState.x = 80; trainState.dir = 1; trainState.hornTriggered = false; }

      trainGrp.position.x = trainState.x;
      trainGrp.rotation.y = trainState.dir === 1 ? 0 : Math.PI;

      // 踏切接近判定（踏切から140m以内）
      const distToFumikiri = Math.abs(trainState.x - fx);
      const isNear = distToFumikiri < G.FUMIKIRI.warningDist;
      trainState.crossingActive = isNear;

      // 遮断桿角度（接近時は0度=水平、通常時は1.4ラジアン=直立）
      const targetArmAngle = isNear ? 0.0 : 1.4;
      postL.armPivot.rotation.x += (targetArmAngle - postL.armPivot.rotation.x) * Math.min(1, dt * 3.5);
      postR.armPivot.rotation.x += (targetArmAngle - postR.armPivot.rotation.x) * Math.min(1, dt * 3.5);

      // 警報ランプ点滅（交互フラッシュ）
      if (isNear) {
        const flash = Math.sin(t * 12) > 0;
        const colOn = 0xff1744, colOff = 0x330000;
        postL.redMatL.color.setHex(flash ? colOn : colOff);
        postL.redMatR.color.setHex(flash ? colOff : colOn);
        postR.redMatL.color.setHex(flash ? colOn : colOff);
        postR.redMatR.color.setHex(flash ? colOff : colOn);
      } else {
        postL.redMatL.color.setHex(0x330000);
        postL.redMatR.color.setHex(0x330000);
        postR.redMatL.color.setHex(0x330000);
        postR.redMatR.color.setHex(0x330000);
      }
    });
  }

  // ====================================================================
  // 九州大学・伊都キャンパス 本格再現（ウエスト／センター／イースト／新町／駅）
  // ====================================================================
  onProgress?.(78, '九州大学 伊都キャンパス＆研究棟群を建築中…');
  {
    // ---------- A. JR筑肥線 九大学研都市駅 ----------
    const stX = 972, stZ = 210, stH = terrainH(stX, stZ); // コース直交移動（九大GPコース侵入解消）
    // 2階建近代駅舎（北口・学研都市アクセス口）
    const stBldg = new THREE.Mesh(new THREE.BoxGeometry(36, 11, 14), lam({ map: X.gakkentoshiStationTex() }));
    stBldg.position.set(stX, stH + 5.5, stZ); stBldg.castShadow = stBldg.receiveShadow = true;
    const stRoof = new THREE.Mesh(new THREE.BoxGeometry(38, 0.8, 16), lam({ color: 0x1e293b }));
    stRoof.position.set(stX, stH + 11.4, stZ);
    scene.add(stBldg, stRoof);
    addBox(stX, stZ, 18, 7, 0, 'JR九大学研都市駅');

    // プラットホーム（レール z=230 に沿う島式・対向式ホーム）
    const platX = stX, platZ = 226, platH = terrainH(platX, platZ);
    const platform = new THREE.Mesh(new THREE.BoxGeometry(70, 1.2, 5.5), lam({ map: X.asphaltTex() }));
    platform.position.set(platX, platH + 0.6, platZ); platform.receiveShadow = true;
    // ホーム上屋（スカイブルーの雨除け屋根）
    const platRoof = new THREE.Mesh(new THREE.BoxGeometry(50, 0.4, 6.5), lam({ color: 0x0284c7 }));
    platRoof.position.set(platX, platH + 4.2, platZ); platRoof.castShadow = true;
    // 上屋支柱
    const platPostG = new THREE.CylinderGeometry(0.12, 0.12, 3.6, 6);
    const platPostM = lam({ color: 0x475569 });
    for (const dx of [-20, -10, 0, 10, 20]) {
      const post = new THREE.Mesh(platPostG, platPostM);
      post.position.set(platX + dx, platH + 2.4, platZ);
      scene.add(post);
    }
    // ホーム駅名標
    const platSign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.4), lam({ map: X.gakkentoshiStationTex() }));
    platSign.position.set(platX, platH + 3.0, platZ);
    scene.add(platform, platRoof, platSign);
    addBox(platX, platZ, 35, 2.8, 0, '九大学研都市駅ホーム');

    // ---------- B. 九大伊都 蔦屋書店（いとLab+） ----------
    const tsX = 888, tsZ = 120, tsH = terrainH(tsX, tsZ); // コース直交移動（九大GPコース侵入解消）
    // ワイドな木調ルーバー店舗
    const tsBldg = new THREE.Mesh(new THREE.BoxGeometry(38, 8.5, 24), lam({ map: X.tsutayaTex() }));
    tsBldg.position.set(tsX, tsH + 4.25, tsZ); tsBldg.castShadow = tsBldg.receiveShadow = true;
    const tsRoof = new THREE.Mesh(new THREE.BoxGeometry(40.5, 0.6, 26.5), lam({ color: 0x1a1816 }));
    tsRoof.position.set(tsX, tsH + 8.8, tsZ);
    // オープンウッドデッキテラス
    const tsDeck = new THREE.Mesh(new THREE.BoxGeometry(42, 0.35, 8), lam({ color: 0x784d2d }));
    tsDeck.position.set(tsX, tsH + 0.18, tsZ + 14); tsDeck.receiveShadow = true;
    // テラス席パラソル・カフェテーブル
    const umbrellaG = new THREE.ConeGeometry(1.6, 0.8, 8);
    const umbrellaM = lam({ color: 0xffffff });
    for (const dx of [-14, 0, 14]) {
      const ux = tsX + dx, uz = tsZ + 14;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 6), lam({ color: 0x333333 }));
      pole.position.set(ux, tsH + 1.3, uz);
      const top = new THREE.Mesh(umbrellaG, umbrellaM);
      top.position.set(ux, tsH + 2.6, uz);
      scene.add(pole, top);
    }
    scene.add(tsBldg, tsRoof, tsDeck);
    addBox(tsX, tsZ, 19, 12, 0, '九大伊都 蔦屋書店');

    // ---------- C. イーストゾーン（中央図書館・イースト校舎・ドミトリー群） ----------
    // 1. 中央図書館（国内最大級の扇形・円弧状建築）
    const libX = 865, libZ = -55, libH = terrainH(libX, libZ); // コース直交移動
    const libBody = new THREE.Mesh(new THREE.CylinderGeometry(20, 22, 16, 24, 1, false, 0, Math.PI), lam({ map: X.eastCentralLibraryTex() }));
    libBody.position.set(libX, libH + 8, libZ); libBody.rotation.y = -Math.PI / 4;
    libBody.castShadow = libBody.receiveShadow = true;
    const libRoof = new THREE.Mesh(new THREE.CylinderGeometry(21, 21, 0.8, 24, 1, false, 0, Math.PI), lam({ color: 0x0f172a }));
    libRoof.position.set(libX, libH + 16.4, libZ); libRoof.rotation.y = -Math.PI / 4;
    scene.add(libBody, libRoof);
    addCircle(libX, libZ, 20, '九大中央図書館');

    // 2. イースト1・2号館（文系各学部・研究講義棟）
    const e1X = 842, e1Z = 15, e1H = terrainH(e1X, e1Z); // コース直交移動
    const e1Bldg = new THREE.Mesh(new THREE.BoxGeometry(48, 18, 18), lam({ map: X.eastBldgTex(1) }));
    e1Bldg.position.set(e1X, e1H + 9, e1Z); e1Bldg.castShadow = e1Bldg.receiveShadow = true;
    const e1Roof = new THREE.Mesh(new THREE.BoxGeometry(50, 0.6, 20), lam({ color: 0x3e2723 }));
    e1Roof.position.set(e1X, e1H + 18.3, e1Z);
    scene.add(e1Bldg, e1Roof);
    addBox(e1X, e1Z, 24, 9, 0, 'イースト1・2号館');

    // 3. ドミトリー群（ドミトリーⅠ・Ⅱ・Ⅲ：3棟並びの高層学生寄宿舎）
    const dormZ = [-65, -35, -5];
    const dmX = 938; // コース直交移動
    dormZ.forEach((dz, idx) => {
      const dmH = terrainH(dmX, dz);
      const dmBldg = new THREE.Mesh(new THREE.BoxGeometry(26, 22, 13), lam({ map: X.dormitoryTex(idx + 1) }));
      dmBldg.position.set(dmX, dmH + 11, dz); dmBldg.castShadow = dmBldg.receiveShadow = true;
      const dmRoof = new THREE.Mesh(new THREE.BoxGeometry(27.5, 0.6, 14.5), lam({ color: 0x1a202c }));
      dmRoof.position.set(dmX, dmH + 22.3, dz);
      scene.add(dmBldg, dmRoof);
      addBox(dmX, dz, 13, 6.5, 0, '学生寄宿舎ドミトリー');
    });

    // ---------- D. センターゾーン（椎木講堂・本部棟・センター講義棟・ビッグさんど） ----------
    // 1. 椎木講堂（内藤廣設計 直径約46mの円形シンボル大講堂）
    const shX = 760, shZ = -72, shH = terrainH(shX, shZ); // コース直交移動
    const shBody = new THREE.Mesh(new THREE.CylinderGeometry(23, 23, 14, 32), lam({ map: X.shiikiHallSideTex() }));
    shBody.position.set(shX, shH + 7, shZ); shBody.castShadow = shBody.receiveShadow = true;
    const shDome = new THREE.Mesh(new THREE.ConeGeometry(24, 3.8, 32), lam({ map: X.shiikiHallRoofTex() }));
    shDome.position.set(shX, shH + 15.9, shZ); shDome.castShadow = true;
    // 正面大階段（アプローチ）
    const steps = new THREE.Mesh(new THREE.BoxGeometry(16, 1.2, 12), lam({ map: X.plasterTex([180, 180, 180], 4) }));
    steps.position.set(shX, shH + 0.6, shZ + 24); steps.receiveShadow = true;
    scene.add(shBody, shDome, steps);
    addCircle(shX, shZ, 23.5, '椎木講堂');

    // 2. 大学本部棟（Administrative Headquarters：横長近代オフィス）
    const hqX = 810, hqZ = -55, hqH = terrainH(hqX, hqZ); // コース直交移動
    const hqBldg = new THREE.Mesh(new THREE.BoxGeometry(38, 20, 18), lam({ map: X.kyudaiHonbuTex() }));
    hqBldg.position.set(hqX, hqH + 10, hqZ); hqBldg.castShadow = hqBldg.receiveShadow = true;
    const hqRoof = new THREE.Mesh(new THREE.BoxGeometry(40, 0.6, 20), lam({ color: 0x1c1f22 }));
    hqRoof.position.set(hqX, hqH + 20.3, hqZ);
    // ルーフトップ設備塔
    const hqTower = new THREE.Mesh(new THREE.BoxGeometry(12, 3.5, 8), lam({ color: 0x4a5568 }));
    hqTower.position.set(hqX, hqH + 22.05, hqZ);
    scene.add(hqBldg, hqRoof, hqTower);
    addBox(hqX, hqZ, 19, 9, 0, '大学本部棟');

    // 3. センター1・2号館（全学基幹教育講義棟）
    const c1X = 770, c1Z = 20, c1H = terrainH(c1X, c1Z);
    const c1Bldg = new THREE.Mesh(new THREE.BoxGeometry(44, 16, 16), lam({ map: X.facadeTex(3, 1, 101) }));
    c1Bldg.position.set(c1X, c1H + 8, c1Z); c1Bldg.castShadow = c1Bldg.receiveShadow = true;
    const c1Roof = new THREE.Mesh(new THREE.BoxGeometry(46, 0.6, 18), lam({ color: 0x2b2b2b }));
    c1Roof.position.set(c1X, c1H + 16.3, c1Z);
    scene.add(c1Bldg, c1Roof);
    addBox(c1X, c1Z, 22, 8, 0, 'センター1・2号館');

    // 4. ビッグさんど（メインダイニング・福利厚生施設）
    const bsX = 730, bsZ = 20, bsH = terrainH(bsX, bsZ);
    const bsBldg = new THREE.Mesh(new THREE.BoxGeometry(26, 10, 16), lam({ map: X.facadeTex(2, 2, 102) }));
    bsBldg.position.set(bsX, bsH + 5, bsZ); bsBldg.castShadow = bsBldg.receiveShadow = true;
    const bsRoof = new THREE.Mesh(new THREE.BoxGeometry(28, 0.5, 18), lam({ color: 0x4a5568 }));
    bsRoof.position.set(bsX, bsH + 10.25, bsZ);
    scene.add(bsBldg, bsRoof);
    addBox(bsX, bsZ, 13, 8, 0, 'ビッグさんど');

    // ---------- E. ウエストゾーン（理系校舎群・総合研究実験棟・伊都図書館・Bigどら・ウエストステーション） ----------
    // 1. ウエスト1号館（理学部・工学部系大講義棟）
    const w1X = 680, w1Z = 15, w1H = terrainH(w1X, w1Z);
    const w1Bldg = new THREE.Mesh(new THREE.BoxGeometry(52, 20, 20), lam({ map: X.westBldgTex(1) }));
    w1Bldg.position.set(w1X, w1H + 10, w1Z); w1Bldg.castShadow = w1Bldg.receiveShadow = true;
    const w1Roof = new THREE.Mesh(new THREE.BoxGeometry(54, 0.6, 22), lam({ color: 0x1f2937 }));
    w1Roof.position.set(w1X, w1H + 20.3, w1Z);
    scene.add(w1Bldg, w1Roof);
    addBox(w1X, w1Z, 26, 10, 0, 'ウエスト1号館');

    // 2. ウエスト3・4号館（工学部研究棟）
    const w3X = 690, w3Z = -52, w3H = terrainH(w3X, w3Z); // コース直交移動
    const w3Bldg = new THREE.Mesh(new THREE.BoxGeometry(48, 20, 20), lam({ map: X.westBldgTex(3) }));
    w3Bldg.position.set(w3X, w3H + 10, w3Z); w3Bldg.castShadow = w3Bldg.receiveShadow = true;
    const w3Roof = new THREE.Mesh(new THREE.BoxGeometry(50, 0.6, 22), lam({ color: 0x1f2937 }));
    w3Roof.position.set(w3X, w3H + 20.3, w3Z);
    scene.add(w3Bldg, w3Roof);
    addBox(w3X, w3Z, 24, 10, 0, 'ウエスト3・4号館');

    // 3. ウエスト5号館（農学部新研究棟）
    const w5X = 710, w5Z = -85, w5H = terrainH(w5X, w5Z);
    const w5Bldg = new THREE.Mesh(new THREE.BoxGeometry(42, 18, 18), lam({ map: X.westBldgTex(5) }));
    w5Bldg.position.set(w5X, w5H + 9, w5Z); w5Bldg.castShadow = w5Bldg.receiveShadow = true;
    const w5Roof = new THREE.Mesh(new THREE.BoxGeometry(44, 0.6, 20), lam({ color: 0x1f2937 }));
    w5Roof.position.set(w5X, w5H + 18.3, w5Z);
    scene.add(w5Bldg, w5Roof);
    addBox(w5X, w5Z, 21, 9, 0, 'ウエスト5号館');

    // 4. 総合研究実験棟（Advanced Research Labs）
    const labX = 670, labZ = -70, labH = terrainH(labX, labZ); // コース直交移動
    const labBldg = new THREE.Mesh(new THREE.BoxGeometry(36, 16, 22), lam({ map: X.labBldgTex() }));
    labBldg.position.set(labX, labH + 8, labZ); labBldg.castShadow = labBldg.receiveShadow = true;
    const labRoof = new THREE.Mesh(new THREE.BoxGeometry(38, 0.6, 24), lam({ color: 0x37474f }));
    labRoof.position.set(labX, labH + 16.3, labZ);
    scene.add(labBldg, labRoof);
    addBox(labX, labZ, 18, 11, 0, '総合研究実験棟');

    // 5. 伊都図書館（理系図書館）
    const itoLibX = 615, itoLibZ = -20, itoLibH = terrainH(itoLibX, itoLibZ); // コース直交移動
    const itoLibBldg = new THREE.Mesh(new THREE.BoxGeometry(32, 15, 22), lam({ map: X.itoLibraryTex() }));
    itoLibBldg.position.set(itoLibX, itoLibH + 7.5, itoLibZ); itoLibBldg.castShadow = itoLibBldg.receiveShadow = true;
    const itoLibRoof = new THREE.Mesh(new THREE.BoxGeometry(34, 0.6, 24), lam({ color: 0x0f2b48 }));
    itoLibRoof.position.set(itoLibX, itoLibH + 15.3, itoLibZ);
    scene.add(itoLibBldg, itoLibRoof);
    addBox(itoLibX, itoLibZ, 16, 11, 0, '九大伊都図書館');

    // 6. 食堂「Bigどら」（生活支援施設ウエストⅡ）
    const bdX = 635, bdZ = 20, bdH = terrainH(bdX, bdZ);
    const bdBldg = new THREE.Mesh(new THREE.BoxGeometry(32, 12, 18), lam({ map: X.bigDoraTex() }));
    bdBldg.position.set(bdX, bdH + 6, bdZ); bdBldg.castShadow = bdBldg.receiveShadow = true;
    const bdRoof = new THREE.Mesh(new THREE.BoxGeometry(34, 0.6, 20), lam({ color: 0x2e7d32 }));
    bdRoof.position.set(bdX, bdH + 12.3, bdZ);
    // 屋外テラスデッキ
    const bdDeck = new THREE.Mesh(new THREE.BoxGeometry(34, 0.3, 6), lam({ color: 0x8d6e63 }));
    bdDeck.position.set(bdX, bdH + 0.15, bdZ - 12); bdDeck.receiveShadow = true;
    scene.add(bdBldg, bdRoof, bdDeck);
    addBox(bdX, bdZ, 16, 9, 0);

    // 7. ウエストステーション（バスターミナル上屋・案内標識）
    const wsX = 610, wsZ = -15, wsH = terrainH(wsX, wsZ);
    const wsGrp = new THREE.Group();
    wsGrp.position.set(wsX, wsH, wsZ);
    // 上屋シェルター屋根（スカイブルー＆シルバー）
    const wsRoof = new THREE.Mesh(new THREE.BoxGeometry(36, 0.4, 5.5), lam({ color: 0x0284c7 }));
    wsRoof.position.set(0, 4.2, 0); wsRoof.castShadow = true;
    // 支柱
    for (const dx of [-14, -7, 0, 7, 14]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.2, 8), lam({ color: 0x334155 }));
      p.position.set(dx, 2.1, 0); wsGrp.add(p);
    }
    // 看板サイン
    const wsSign = new THREE.Mesh(new THREE.PlaneGeometry(32, 2.4), lam({ map: X.westStationTex() }));
    wsSign.position.set(0, 3.8, 2.8);
    const wsSignBack = wsSign.clone(); wsSignBack.position.z = -2.8; wsSignBack.rotation.y = Math.PI;
    wsGrp.add(wsRoof, wsSign, wsSignBack);
    scene.add(wsGrp);
    addBox(wsX, wsZ, 18, 2.8, 0);

    // ---------- F. キャンパス環境演出（並木・LED街灯・ゾーン案内サイン） ----------
    // キャンパス街灯（シルバーポール＋LED）
    const qLampG = new THREE.CylinderGeometry(0.08, 0.1, 5.0, 6);
    const qLampM = lam({ color: 0x94a3b8 });
    const qBulbG = new THREE.SphereGeometry(0.25, 8, 8);
    const qBulbM = new THREE.MeshBasicMaterial({ color: 0xf0fdf4 });
    const lampCoords = [
      [935, 180], [925, 140], [910, 80], [880, 20], [840, -20],
      [800, -25], [770, -25], [740, -25], [700, -25], [660, -25],
      [620, -35], [580, -60], [530, -80]
    ];
    for (const [lx, lz] of lampCoords) {
      const lh = terrainH(lx, lz);
      const pole = new THREE.Mesh(qLampG, qLampM); pole.position.set(lx, lh + 2.5, lz);
      const bulb = new THREE.Mesh(qBulbG, qBulbM); bulb.position.set(lx, lh + 5.0, lz);
      scene.add(pole, bulb);
    }

    // ゾーン案内看板
    const zoneSigns = [
      { text: '九州大学 伊都キャンパス 正門 / EAST GATE', x: 895, z: 50 },
      { text: '◀ WEST ZONE (理系) | CENTER ZONE ▶', x: 730, z: -25 },
      { text: '◀ CENTER ZONE | EAST ZONE (文系) ▶', x: 840, z: -20 },
    ];
    for (const zs of zoneSigns) {
      const zh = terrainH(zs.x, zs.z);
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), new THREE.MeshBasicMaterial({
        map: X.labelTex(zs.text, null, '#0f172a', '#38bdf8', 512, 128)
      }));
      sg.position.set(zs.x, zh + 2.4, zs.z);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.4, 6), lam({ color: 0x334155 }));
      post.position.set(zs.x, zh + 1.2, zs.z);
      scene.add(sg, post);
    }
  }

  // ---------- 可也山・火山（檜山）山岳展望デッキ ----------
  {
    // 可也山（糸島富士）つづら折り展望デッキ
    const kx = -330, kz = -300, kh = terrainH(kx, kz);
    const deckK = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 8), lam({ color: 0x6e5239 }));
    deckK.position.set(kx, kh + 0.25, kz); deckK.receiveShadow = true;
    const signK = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.4), new THREE.MeshBasicMaterial({
      map: X.labelTex('可也山（糸島富士）展望路', null, '#1f3a4d', '#fff', 512, 128)
    }));
    signK.position.set(kx, kh + 2.2, kz + 3.8);
    scene.add(deckK, signK); addBox(kx, kz, 5, 4, 0);

    // 火山・檜山（ひやま）パノラマ展望台
    const hx = -620, hz = -720, hh = terrainH(hx, hz);
    const deckH = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 8), lam({ color: 0x6e5239 }));
    deckH.position.set(hx, hh + 0.25, hz); deckH.receiveShadow = true;
    const signH = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.4), new THREE.MeshBasicMaterial({
      map: X.labelTex('火山・檜山パノラマ展望台', null, '#00474f', '#fff', 512, 128)
    }));
    signH.position.set(hx, hh + 2.2, hz + 3.8);
    scene.add(deckH, signH); addBox(hx, hz, 5, 4, 0);
  }

  // ---------- 民家 ----------
  {
    const bodyG = new THREE.BoxGeometry(9, 4.2, 7); bodyG.translate(0, 2.1, 0);
    const roofG = new THREE.ConeGeometry(Math.SQRT2, 1, 4, 1); roofG.rotateY(Math.PI / 4); roofG.translate(0, 0.5, 0);
    const B = new Inst(bodyG, lam({ map: X.plasterTex([238, 232, 220], 3) }), 400);
    const Rf = new Inst(roofG, lam({ map: X.roofTex([92, 70, 62], 7) }), 400);
    const tints = [0xffffff, 0xfff0d8, 0xe8f0ff, 0xf6e0d0, 0xe0ecd8];
    for (let i = 5; i < CIRCUIT_SAMPLES.length - 5; i += 6) {
      const s = CIRCUIT_SAMPLES[i];
      const [tx, tz] = roadTangent(CIRCUIT_SAMPLES, i, true);
      const side = R() < 0.5 ? -1 : 1, off = s.w / 2 + 16 + R() * 10;
      const x = s.x - tz * off * side, z = s.z + tx * off * side;
      if (landD(x, z) < 45 || inTown(x, z, 30)) continue;
      const h = terrainH(x, z); if (h > 35 || R() < 0.35) continue;
      const nr = nearestRoad(x, z); if (nr && nr.d < nr.s.w / 2 + 9) continue;
      const ry = Math.atan2(tx, tz) + Math.PI / 2;
      if (checkAnyCourseOverlap({ t: 1, x, z, hw: 4.5, hd: 3.5, rot: ry }, 1.0).overlap) continue; // コース上の民家をスキップ
      B.add(x, h - 0.2, z, ry, 1, 1, 1, tints[(R() * tints.length) | 0]);
      Rf.add(x, h + 3.9, z, ry, 5.1, 2.9, 4.1);
      addBox(x, z, 4.5, 3.5, ry, '民家');
    }
    B.mesh.receiveShadow = true; B.done(scene); Rf.done(scene);
  }

  // ---------- 海沿いカフェ・直売所 ----------
  {
    const defs = [
      ['Sea Breeze', '#f3dcc0', -700], ['海のカフェ SUNSET', '#9ad0c8', -380], ['浜の食堂', '#f0b8a0', -200],
      ['Cafe ITOSHIMA', '#d8e4a8', 20], ['PALM TERRACE', '#f6e2a0', 175], ['焼き牡蠣 小屋', '#b8c8e0', -900],
    ];
    defs.forEach(([name, col, zt], di) => {
      const cx = coastX(zt) + 55 + (name === '浜の食堂' ? 6 : 0), h = terrainH(cx, zt); // 浜の食堂: コース直交移動
      const th = Math.PI / 2;
      const g = new THREE.Group(); g.position.set(cx, h - 0.1, zt); g.rotation.y = th;
      const box = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 7), lam({ map: X.plasterTex([240, 232, 215], di + 20) })); box.position.y = 2.5; box.castShadow = box.receiveShadow = true;
      const fc = new THREE.Mesh(new THREE.PlaneGeometry(12, 5), lam({ map: X.cafeTex(name, col, di + 40) })); fc.position.set(0, 2.5, 3.52);
      const rf = new THREE.Mesh(new THREE.BoxGeometry(13.4, 0.5, 8.4), lam({ color: 0x80523a })); rf.position.set(0, 5.2, 0.3); rf.castShadow = true;
      g.add(box, fc, rf); scene.add(g); addBox(cx, zt, 6, 3.5, th, name);
    });
  }

  // ---------- 二見ヶ浦 夫婦岩＋鳥居（実在の北東海岸・玄界灘向きに配置） ----------
  onProgress?.(92, '二見ヶ浦 夫婦岩・白鳥居＆名所スポット構築中…');
  {
    const rockM = lam({ map: X.rockTex(4, [120, 114, 106]) });
    const mk = (sx, sy, sz, x, y, z, seed) => {
      const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, i);
        const k = 1 + (fbm(v.x * 2 + seed, v.z * 2 + v.y, 2) - 0.5) * 0.45;
        p.setXYZ(i, v.x * k, v.y * k, v.z * k);
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, rockM); m.scale.set(sx, sy, sz); m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true; scene.add(m); return m;
    };

    // 北側の海（玄界灘）に浮かぶ夫婦岩
    const r1x = 48, r1z = -1108; // 男岩（大）
    const r2x = 74, r2z = -1098; // 女岩（小）
    mk(8.5, 10.5, 7.5, r1x, -1.5, r1z, 3); addCircle(r1x, r1z, 7.5);
    mk(5.4, 6.2, 4.8, r2x, -1.2, r2z, 8); addCircle(r2x, r2z, 5.0);

    // 二つの岩を結ぶ大注連縄（しめなわ）
    const ropeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(r1x + 2, 5.8, r1z + 2),
      new THREE.Vector3((r1x + r2x) / 2, 3.6, (r1z + r2z) / 2),
      new THREE.Vector3(r2x - 2, 3.2, r2z - 2),
    ]);
    const rope = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 16, 0.28, 6), lam({ color: 0xf2ead2 }));
    scene.add(rope);

    // 砂浜に立つ白い鳥居（北の海・夫婦岩に向かって立つ）
    const toriiX = 60, toriiZ = -1068, toriiH = terrainH(toriiX, toriiZ);
    const wm = lam({ color: 0xf6f2ea });
    const tg = new THREE.Group();
    for (const dx of [-2.8, 2.8]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 5.6, 10), wm);
      p.position.set(dx, 2.8, 0); p.castShadow = true; tg.add(p);
    }
    const kasa = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.45, 0.7), wm); kasa.position.y = 5.6; kasa.castShadow = true;
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.35, 0.3), wm); nuki.position.y = 4.4;
    const shima = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.22, 0.5), wm); shima.position.y = 5.95;
    tg.add(kasa, nuki, shima);
    tg.position.set(toriiX, toriiH - 0.2, toriiZ);
    tg.rotation.y = Math.PI; // 北向き
    scene.add(tg);
    addCircle(toriiX - 2.8, toriiZ, 0.5); addCircle(toriiX + 2.8, toriiZ, 0.5);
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
      const w = 1 + 0.35 * clamp(-x / 20, -1, 1);
      C.add(kr.x + x, base - 4, kr.z + z, (G.h2(i, j) - 0.5) * 0.4, 1, hgt * w + 4, 1);
    }
    C.done(scene);
    addCircle(kr.x, kr.z, 17);
    const rockM = lam({ map: X.rockTex(9, [92, 88, 84]) });
    const g = new THREE.IcosahedronGeometry(1, 2); const m = new THREE.Mesh(g, rockM);
    m.scale.set(26, 6, 26); m.position.set(kr.x, base - 1, kr.z); m.receiveShadow = true; scene.add(m);
  }

  // ---------- 製塩所 工房とったん（またいちの塩） ----------
  {
    const sp = SPOTS.find(s => s.id === 'tottan');
    const th = terrainH(sp.x, sp.z);
    // 立体塩田櫓（竹の枝を組んだ立体櫓）
    const towerGrp = new THREE.Group();
    towerGrp.position.set(sp.x - 12, th, sp.z);
    const woodM = lam({ color: 0x6e5239 });
    const bambooM = lam({ color: 0x8a946b });
    const postG = new THREE.CylinderGeometry(0.2, 0.25, 11, 6);
    postG.translate(0, 5.5, 0);
    for (const dx of [-3, 3]) for (const dz of [-3, 3]) {
      const p = new THREE.Mesh(postG, woodM); p.position.set(dx, 0, dz); towerGrp.add(p);
    }
    // 竹の棚
    for (let h = 2; h <= 10; h += 2) {
      const tier = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.3, 6.6), bambooM);
      tier.position.y = h; towerGrp.add(tier);
    }
    scene.add(towerGrp);
    addBox(sp.x - 12, sp.z, 4, 4, 0);

    // 製塩小屋（平釜小屋）
    const shed = new THREE.Mesh(new THREE.BoxGeometry(10, 4.5, 7), lam({ map: X.plasterTex([230, 224, 210], 8) }));
    shed.position.set(sp.x + 8, th + 2.25, sp.z); shed.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.6, 8.2), lam({ color: 0x5a3d28 }));
    roof.position.set(sp.x + 8, th + 4.8, sp.z); roof.castShadow = true;
    // 看板
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), lam({ map: X.tottanSignTex() }));
    sign.position.set(sp.x + 8, th + 5.8, sp.z + 4.2);
    scene.add(shed, roof, sign);
    addBox(sp.x + 8, sp.z, 5.5, 4, 0);
  }

  // ---------- 白糸の滝 ----------
  {
    const sp = SPOTS.find(s => s.id === 'shiraito');
    const sx = sp.x - 6, fz = sp.z + 45, h0 = terrainH(sx, sp.z); // 山岳GPコース侵入解消
    const H = 34;
    const cliff = new THREE.Mesh(new THREE.BoxGeometry(46, H + 22, 14), lam({ map: X.rockTex(6, [96, 100, 92]) }));
    cliff.position.set(sx, h0 + (H + 22) / 2 - 6, fz + 5); cliff.castShadow = cliff.receiveShadow = true; scene.add(cliff);
    const ft = X.fallsTex(); ft.repeat.set(1, 1.5);
    const fall = new THREE.Mesh(new THREE.PlaneGeometry(9, H), new THREE.MeshBasicMaterial({ map: ft, transparent: true, opacity: 0.92, fog: true }));
    fall.position.set(sx, h0 + H / 2 - 1, fz - 2.1); scene.add(fall);
    world.anim.push((dt) => { ft.offset.y -= dt * 0.9; });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(11, 24), new THREE.MeshPhongMaterial({ color: 0x3b9bb8, specular: 0xffffff, shininess: 80, transparent: true, opacity: 0.85 }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(sx, h0 + 0.14, fz - 9); scene.add(pool);
    addBox(sx, fz + 5, 23, 7, 0, '白糸の滝 崖壁');
  }

  // ---------- 伊都菜彩（直売所） ----------
  {
    const sp = SPOTS.find(s => s.id === 'itoasai');
    const sx = sp.x - 30, sbz = sp.z + 28 + 10, bh = terrainH(sx, sbz); // 半島一周GPコース侵入解消
    const fm = lam({ map: X.itoasaiTex() }), wm = lam({ map: X.plasterTex([246, 242, 232], 12) });
    const b = new THREE.Mesh(new THREE.BoxGeometry(46, 7.5, 14), [wm, wm, lam({ color: 0xb9433a }), wm, wm, fm]);
    b.position.set(sx, bh + 3.7, sbz); b.castShadow = b.receiveShadow = true; scene.add(b);
    const rf = new THREE.Mesh(new THREE.BoxGeometry(50, 0.6, 18), lam({ color: 0xb9433a })); rf.position.set(sx, bh + 7.8, sbz - 1); rf.castShadow = true; scene.add(rf);
    addBox(sx, sbz, 23, 7, 0, '伊都菜彩 直売所');

    // 伊都菜彩前の飲料自販機（赤・青 2台並び）
    const vmG = new THREE.BoxGeometry(1.4, 2.4, 1.2);
    const vmRed = new THREE.Mesh(vmG, lam({ map: X.vendingMachineTex('red') }));
    vmRed.position.set(sx - 16, bh + 1.2, sbz + 8); vmRed.castShadow = true;
    const vmBlue = new THREE.Mesh(vmG, lam({ map: X.vendingMachineTex('blue') }));
    vmBlue.position.set(sx - 14, bh + 1.2, sbz + 8); vmBlue.castShadow = true;
    scene.add(vmRed, vmBlue);
  }

  // ====================================================================
  // 夜間開発3：実在ベース店舗・施設・ランドマーク群（実位置配置）
  // ====================================================================

  // 1. つまんでごらん（志摩桜井5250-1 & 5234-1：にぎやかな春 ＆ ケーキ工房）
  {
    const haruX = -50, haruZ = -840, haruH = terrainH(haruX, haruZ);
    // 直売店「にぎやかな春」（木造平屋＋大屋根）
    const haruBldg = new THREE.Mesh(new THREE.BoxGeometry(22, 6.2, 14), lam({ map: X.tsumandegoranHaruTex() }));
    haruBldg.position.set(haruX, haruH + 3.1, haruZ); haruBldg.castShadow = haruBldg.receiveShadow = true;
    // 象徴的な赤い三角屋根
    const haruRoofG = new THREE.ConeGeometry(Math.SQRT2, 1, 4, 1);
    haruRoofG.rotateY(Math.PI / 4); haruRoofG.scale(12.5, 3.2, 8.5);
    const haruRoof = new THREE.Mesh(haruRoofG, lam({ color: 0xb91c1c }));
    haruRoof.position.set(haruX, haruH + 6.2 + 1.6, haruZ); haruRoof.castShadow = true;
    scene.add(haruBldg, haruRoof);
    addBox(haruX, haruZ, 11, 7, 0);

    // 店先のシンボル：台座の上に立つ巨大ニワトリオブジェ（放し飼い卵の象徴）
    const chkPedestal = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.2, 3.2), lam({ color: 0x78350f }));
    chkPedestal.position.set(haruX + 9, haruH + 0.6, haruZ + 9); chkPedestal.castShadow = true;
    const giantChicken = createChickenMesh();
    giantChicken.scale.set(2.4, 2.4, 2.4);
    giantChicken.position.set(haruX + 9, haruH + 1.2, haruZ + 9);
    scene.add(chkPedestal, giantChicken);
    addBox(haruX + 9, haruZ + 9, 1.6, 1.6, 0);

    // 店頭の飲料自販機
    const vmHaru = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 1.2), lam({ map: X.vendingMachineTex('red') }));
    vmHaru.position.set(haruX - 8, haruH + 1.2, haruZ + 8.5); vmHaru.castShadow = true;
    scene.add(vmHaru);

    // 道を挟んだ向かい：「つまんでご卵 ケーキ工房」
    const cakeX = -35, cakeZ = -815, cakeH = terrainH(cakeX, cakeZ);
    const cakeBldg = new THREE.Mesh(new THREE.BoxGeometry(18, 6.4, 12), lam({ map: X.tsumandegoranCakeTex() }));
    cakeBldg.position.set(cakeX, cakeH + 3.2, cakeZ); cakeBldg.castShadow = cakeBldg.receiveShadow = true;
    const cakeRoof = new THREE.Mesh(new THREE.BoxGeometry(19.2, 0.7, 13.2), lam({ color: 0x451a03 }));
    cakeRoof.position.set(cakeX, cakeH + 6.6, cakeZ); cakeRoof.castShadow = true;

    // カフェテラスウッドデッキ＆パラソル席
    const deckC = new THREE.Mesh(new THREE.BoxGeometry(14, 0.3, 6), lam({ color: 0x8b6540 }));
    deckC.position.set(cakeX, cakeH + 0.15, cakeZ - 8); deckC.receiveShadow = true;
    // パラソル
    const umbM = lam({ map: X.umbrellaTex() });
    for (const ux of [-4, 4]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6), lam({ color: 0xd4d4d4 }));
      pole.position.set(cakeX + ux, cakeH + 1.6, cakeZ - 8);
      const top = new THREE.Mesh(new THREE.ConeGeometry(2.0, 0.6, 10), umbM);
      top.position.set(cakeX + ux, cakeH + 3.1, cakeZ - 8);
      scene.add(pole, top);
    }
    scene.add(cakeBldg, cakeRoof, deckC);
    addBox(cakeX, cakeZ, 9, 6, 0);
  }

  // 2. 加布里エリア（神在西・神在・加布里漁港）
  {
    // ① 牧のうどん 本店（糸島市神在西4-2-22）
    const makiX = -480, makiZ = 220, makiH = terrainH(makiX, makiZ);
    const makiBldg = new THREE.Mesh(new THREE.BoxGeometry(28, 6.0, 16), lam({ map: X.makinoudonTex() }));
    makiBldg.position.set(makiX, makiH + 3.0, makiZ); makiBldg.castShadow = makiBldg.receiveShadow = true;
    const makiRoof = new THREE.Mesh(new THREE.BoxGeometry(29.5, 0.7, 17.5), lam({ color: 0x1f2937 }));
    makiRoof.position.set(makiX, makiH + 6.3, makiZ);
    // 黄色い超巨大サインポール看板塔（高さ15m・赤文字）
    const poleGrp = new THREE.Group();
    poleGrp.position.set(makiX - 16, makiH, makiZ - 9);
    const pStem = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 14, 8), lam({ color: 0x4b5563 }));
    pStem.position.y = 7;
    const pSign = new THREE.Mesh(new THREE.BoxGeometry(1.2, 7.5, 3.8), lam({ color: 0xfacc15 }));
    pSign.position.y = 10.5;
    const pSignPlate = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 7.2), new THREE.MeshBasicMaterial({
      map: X.labelTex('釜揚げ\n牧のうどん\n本 店', null, '#facc15', '#b91c1c', 256, 512)
    }));
    pSignPlate.position.set(0.62, 10.5, 0); pSignPlate.rotation.y = Math.PI / 2;
    const pSignPlateB = pSignPlate.clone(); pSignPlateB.position.x = -0.62; pSignPlateB.rotation.y = -Math.PI / 2;
    poleGrp.add(pStem, pSign, pSignPlate, pSignPlateB);
    scene.add(makiBldg, makiRoof, poleGrp);
    addBox(makiX, makiZ, 14, 8, 0);
    addCircle(makiX - 16, makiZ - 9, 1.2);

    // ② ドライブイン鳥 糸島店（糸島市神在1384-2）
    const toriX = -440, toriZ = 180, toriH = terrainH(toriX, toriZ);
    const toriBldg = new THREE.Mesh(new THREE.BoxGeometry(22, 6.0, 13), lam({ map: X.driveinToriTex() }));
    toriBldg.position.set(toriX, toriH + 3.0, toriZ); toriBldg.castShadow = toriBldg.receiveShadow = true;
    const toriRoof = new THREE.Mesh(new THREE.BoxGeometry(23.2, 0.7, 14.2), lam({ color: 0xb91c1c }));
    toriRoof.position.set(toriX, toriH + 6.3, toriZ);
    // オレンジのロードサイド看板
    const toriSign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 3.2), new THREE.MeshBasicMaterial({
      map: X.labelTex('やき鳥 ドライブイン鳥', '創業昭和四十四年 • 糸島店', '#ea580c', '#ffffff', 512, 256)
    }));
    toriSign.position.set(toriX - 12, toriH + 6.5, toriZ - 8);
    const toriSignB = toriSign.clone(); toriSignB.rotation.y = Math.PI;
    const toriPost = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 6.5, 6), lam({ color: 0x334155 }));
    toriPost.position.set(toriX - 12, toriH + 3.25, toriZ - 8);
    scene.add(toriBldg, toriRoof, toriSign, toriSignB, toriPost);
    addBox(toriX, toriZ, 11, 6.5, 0);

    // ③ 加布里漁港 カキ小屋（ひろちゃんカキ・住吉丸）（糸島市加布里5-36）
    const kafX = -585, kafZ = 105, kafH = terrainH(kafX, kafZ); // コース直交移動（半島一周GP侵入解消）
    // ビニールハウス型カキ小屋2棟
    for (let ki = 0; ki < 2; ki++) {
      const kz = kafZ + (ki === 0 ? -9 : 9);
      const kHut = new THREE.Mesh(new THREE.BoxGeometry(20, 5.2, 10), lam({ map: X.kafuriOysterTex() }));
      kHut.position.set(kafX, kafH + 2.6, kz); kHut.castShadow = true;
      // カキ小屋特有の丸型アーチ屋根
      const kArch = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 20, 12, 1, false, 0, Math.PI), lam({ color: 0x94a3b8 }));
      kArch.rotation.z = Math.PI / 2; kArch.position.set(kafX, kafH + 5.2, kz);
      scene.add(kHut, kArch);
      addBox(kafX, kz, 10, 5, 0, '加布里カキ小屋棟');
    }
    addBox(kafX, kafZ, 11, 14, 0, '加布里カキ小屋全体');
  }

  // 3. 二丈エリア（二丈深江・二丈福井）
  {
    // ① 二丈温泉 きららの湯（糸島市二丈深江598-1）
    const kiraX = -640, kiraZ = 240, kiraH = terrainH(kiraX, kiraZ);
    const kiraBldg = new THREE.Mesh(new THREE.BoxGeometry(24, 6.5, 15), lam({ map: X.kiraranoyuTex() }));
    kiraBldg.position.set(kiraX, kiraH + 3.25, kiraZ); kiraBldg.castShadow = kiraBldg.receiveShadow = true;
    const kiraRoof = new THREE.Mesh(new THREE.BoxGeometry(25.6, 0.8, 16.6), lam({ color: 0x451a03 }));
    kiraRoof.position.set(kiraX, kiraH + 6.8, kiraZ);
    // 温泉マーク看板
    const kiraSign = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 2.2), new THREE.MeshBasicMaterial({
      map: X.labelTex('♨ 二丈温泉 きららの湯', '天然ラドン温泉 • 露天風呂', '#1c1917', '#fef08a', 512, 256)
    }));
    kiraSign.position.set(kiraX - 14, kiraH + 4.5, kiraZ - 8);
    const kiraSignB = kiraSign.clone(); kiraSignB.rotation.y = Math.PI;
    const kiraPost = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 4.5, 6), lam({ color: 0x78350f }));
    kiraPost.position.set(kiraX - 14, kiraH + 2.25, kiraZ - 8);
    scene.add(kiraBldg, kiraRoof, kiraSign, kiraSignB, kiraPost);
    addBox(kiraX, kiraZ, 12, 7.5, 0, '二丈温泉 きららの湯');

    // ② 福ふくの里（直売所・菜の花畑）（糸島市二丈福井6333）
    const fukuX = -700, fukuZ = 260, fukuH = terrainH(fukuX, fukuZ);
    const fukuBldg = new THREE.Mesh(new THREE.BoxGeometry(22, 5.8, 12), lam({ map: X.fukufukunoutaTex() }));
    fukuBldg.position.set(fukuX, fukuH + 2.9, fukuZ); fukuBldg.castShadow = true;
    const fukuRoof = new THREE.Mesh(new THREE.BoxGeometry(23.2, 0.6, 13.2), lam({ color: 0x15803d }));
    fukuRoof.position.set(fukuX, fukuH + 6.1, fukuZ);
    // 周囲に広がる黄色い菜の花畑（パッチ）
    const flowerField = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), lam({ color: 0xeab308 }));
    flowerField.rotation.x = -Math.PI / 2; flowerField.position.set(fukuX + 24, fukuH + 0.12, fukuZ);
    scene.add(fukuBldg, fukuRoof, flowerField);
    addBox(fukuX, fukuZ, 11, 6, 0, '福ふくの里');
  }

  // 4. 志摩（野北・サンセットロード・岐志）エリア
  {
    // ① ロンドンバスカフェ (LONDON BUS CAFE)（糸島市志摩野北2289-6）
    const busX = -620, busZ = -1057, busH = terrainH(busX, busZ); // コース直交移動（侵入解消）
    const busGrp = new THREE.Group();
    busGrp.position.set(busX, busH, busZ);
    busGrp.rotation.y = 0.2; // 海岸線に沿った角度

    // 真紅の2階建てロンドンバス（ダブルデッカー）
    const busBody = new THREE.Mesh(new THREE.BoxGeometry(9.0, 4.4, 2.6), lam({ map: X.londonBusTex() }));
    busBody.position.y = 2.6; busBody.castShadow = busBody.receiveShadow = true;
    // ルーフ
    const busRoof = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.3, 2.7), lam({ color: 0x991b1b }));
    busRoof.position.y = 4.9;
    // タイヤ4本
    const tireGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.35, 12);
    tireGeo.rotateX(Math.PI / 2);
    const tireMat = lam({ color: 0x18181b });
    for (const tx of [-2.8, 2.8]) for (const tz of [-1.35, 1.35]) {
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.position.set(tx, 0.48, tz); busGrp.add(tire);
    }
    // バス横のジェラートテラス席
    const busDeck = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 5), lam({ color: 0x94a3b8 }));
    busDeck.position.set(0, 0.1, 3.8);
    // パラソル
    const busPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.8, 6), lam({ color: 0xffffff }));
    busPole.position.set(0, 1.4, 3.8);
    const busUmb = new THREE.Mesh(new THREE.ConeGeometry(1.8, 0.5, 8), lam({ color: 0xdc2626 }));
    busUmb.position.set(0, 2.8, 3.8);
    busGrp.add(busBody, busRoof, busDeck, busPole, busUmb);
    scene.add(busGrp);
    addBox(busX, busZ, 4.6, 2.8, 0.2, 'ロンドンバスカフェ');

    // ② Bakery Restaurant CURRENT（糸島市志摩野北2290）
    const curX = -600, curZ = -1045, curH = terrainH(curX, curZ);
    const curBldg = new THREE.Mesh(new THREE.BoxGeometry(20, 6.5, 12), lam({ map: X.currentCafeTex() }));
    curBldg.position.set(curX, curH + 3.25, curZ); curBldg.castShadow = curBldg.receiveShadow = true;
    const curRoof = new THREE.Mesh(new THREE.BoxGeometry(21.4, 0.7, 13.4), lam({ color: 0xc2410c }));
    curRoof.position.set(curX, curH + 6.8, curZ);
    scene.add(curBldg, curRoof);
    addBox(curX, curZ, 10, 6, 0, 'Bakery Restaurant CURRENT');

    // ③ Beach Cafe SUNSET（西区西浦284・二見ヶ浦海岸）
    const sunX = 95, sunZ = -1051, sunH = terrainH(sunX, sunZ); // コース直交移動（侵入解消）
    const sunBldg = new THREE.Mesh(new THREE.BoxGeometry(14, 5.5, 10), lam({ map: X.sunsetCafeTex() }));
    sunBldg.position.set(sunX, sunH + 2.75, sunZ); sunBldg.castShadow = sunBldg.receiveShadow = true;
    const sunRoof = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.6, 11.2), lam({ color: 0x451a03 }));
    sunRoof.position.set(sunX, sunH + 5.8, sunZ);
    // サーフボードオブジェ
    const surfGeo = new THREE.CylinderGeometry(0.3, 0.3, 2.8, 8);
    surfGeo.scale(1, 1, 0.15);
    const surf = new THREE.Mesh(surfGeo, lam({ color: 0xf59e0b }));
    surf.position.set(sunX - 7.5, sunH + 1.4, sunZ + 5.5); surf.rotation.z = 0.2;
    scene.add(sunBldg, sunRoof, surf);
    addBox(sunX, sunZ, 7, 5, 0, 'Beach Cafe SUNSET');

    // ④ 岐志漁港 カキ小屋群（糸島市志摩岐志778）
    const kishiX = -798, kishiZ = -635, kishiH = terrainH(kishiX, kishiZ); // コース直交移動（侵入解消）
    const kishiBldg = new THREE.Mesh(new THREE.BoxGeometry(24, 5.4, 12), lam({ map: X.kishiOysterTex() }));
    kishiBldg.position.set(kishiX, kishiH + 2.7, kishiZ); kishiBldg.castShadow = true;
    const kishiRoof = new THREE.Mesh(new THREE.BoxGeometry(25.5, 0.6, 13.5), lam({ color: 0x0284c7 }));
    kishiRoof.position.set(kishiX, kishiH + 5.7, kishiZ);
    scene.add(kishiBldg, kishiRoof);
    addBox(kishiX, kishiZ, 12, 6, 0, '岐志漁港 カキ小屋群');
  }

  // ====================================================================
  // 生活感要素：電柱・道路標識・案内青看板・飲料自販機・カーブミラー
  // ====================================================================
  {
    // ① 電柱（コンクリート柱 ＋ 変圧器トランス ＋ 腕木）
    const poleStemG = new THREE.CylinderGeometry(0.22, 0.28, 8.5, 8); poleStemG.translate(0, 4.25, 0);
    const poleArmG = new THREE.BoxGeometry(2.4, 0.12, 0.12); poleArmG.translate(0, 7.8, 0);
    const poleTransG = new THREE.CylinderGeometry(0.35, 0.35, 0.9, 8); poleTransG.translate(0.55, 6.8, 0);
    const poleComboG = mergeGeometries([poleStemG, poleArmG, poleTransG]);
    const poleMat = lam({ color: 0x9ca3af });
    const Poles = new Inst(poleComboG, poleMat, 150);

    // サーキットコース沿い（約50m間隔で路肩外側に配置）
    for (let i = 2; i < CIRCUIT_SAMPLES.length - 2; i += 4) {
      if (Poles.n >= Poles.max) break;
      const s = CIRCUIT_SAMPLES[i];
      const [tx, tz] = roadTangent(CIRCUIT_SAMPLES, i, true);
      let side = 1; // 道路右側路肩
      const off = s.w / 2 + 3.8;
      let px = s.x - tz * off * side, pz = s.z + tx * off * side;
      if (landD(px, pz) < 20) continue;
      // 全コース重なりチェック（交差・近接コースリボンへの侵入防止）
      if (checkAnyCourseOverlap({ t: 0, x: px, z: pz, r: 0.4 }, 1.0).overlap) {
        side = -1; // 反対側を試す
        px = s.x - tz * off * side; pz = s.z + tx * off * side;
        if (checkAnyCourseOverlap({ t: 0, x: px, z: pz, r: 0.4 }, 1.0).overlap) continue;
      }
      const ph = terrainH(px, pz);
      Poles.add(px, ph - 0.2, pz, Math.atan2(tx, tz), 1, 1, 1);
      addCircle(px, pz, 0.4, '電柱');
    }
    Poles.done(scene);

    // ② 道路標識（速度標識40、横断歩道、急カーブ注意）
    const signPostG = new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6); signPostG.translate(0, 1.6, 0);
    const signPlateG = new THREE.PlaneGeometry(1.2, 1.2); signPlateG.translate(0, 2.7, 0.06);
    const signMatSpeed40 = lam({ map: X.trafficSignTex('speed40'), side: THREE.DoubleSide });
    const signMatCurve = lam({ map: X.trafficSignTex('curve'), side: THREE.DoubleSide });
    const signMatCrossing = lam({ map: X.trafficSignTex('crossing'), side: THREE.DoubleSide });

    const SignsSpeed = new Inst(mergeGeometries([signPostG, signPlateG]), signMatSpeed40, 25);
    const SignsCurve = new Inst(mergeGeometries([signPostG, signPlateG]), signMatCurve, 25);

    // サーキット要所への標識配置
    const speedSignIdxs = [1, 4, 7, 11, 15, 18, 21, 25];
    speedSignIdxs.forEach(idx => {
      const s = CIRCUIT_SAMPLES[idx]; if (!s || SignsSpeed.n >= SignsSpeed.max) return;
      const [tx, tz] = roadTangent(CIRCUIT_SAMPLES, idx, true);
      const px = s.x - tz * (s.w / 2 + 2.5), pz = s.z + tx * (s.w / 2 + 2.5);
      SignsSpeed.add(px, terrainH(px, pz), pz, Math.atan2(tx, tz));
    });
    SignsSpeed.done(scene);

    // カーブ手前への急カーブ注意標識配置
    const curveSignIdxs = [3, 9, 13, 17, 24, 27];
    curveSignIdxs.forEach(idx => {
      const s = CIRCUIT_SAMPLES[idx]; if (!s || SignsCurve.n >= SignsCurve.max) return;
      const [tx, tz] = roadTangent(CIRCUIT_SAMPLES, idx, true);
      const px = s.x - tz * (s.w / 2 + 2.5), pz = s.z + tx * (s.w / 2 + 2.5);
      SignsCurve.add(px, terrainH(px, pz), pz, Math.atan2(tx, tz));
    });
    SignsCurve.done(scene);

    // ③ 案内青看板（ロードガイドサイン・コース重要分岐点）
    const guideDefs = [
      { main: '二見ヶ浦 夫婦岩', sub: 'FUTAMIGAURA', arrow: 'straight', x: 40, z: -1000 },
      { main: '九州大学 伊都', sub: 'KYUSHU UNIV.', arrow: 'right', x: 500, z: -320 },
      { main: '伊都菜彩 直売所', sub: 'ITOASAI MARKET', arrow: 'straight', x: 300, z: 380 },
      { main: '白糸の滝 / 雷山', sub: 'SHIRAITO FALLS', arrow: 'left', x: 620, z: 700 },
      { main: 'JR筑前前原駅', sub: 'MAEBARA STATION', arrow: 'straight', x: 760, z: 410 }, // 前原スプリント侵入解消
      { main: '加布里 / 牧のうどん', sub: 'KAFURI / MAKI', arrow: 'straight', x: -400, z: 240 },
      { main: 'サンセットロード', sub: 'SUNSET ROAD', arrow: 'right', x: -680, z: -200 },
      { main: 'またいちの塩 / 芥屋', sub: 'MATAICHI / KEYA', arrow: 'straight', x: -780, z: -700 },
      { main: 'つまんでごらん', sub: 'TSUMANDEGORAN', arrow: 'right', x: -100, z: -980 },
    ];
    guideDefs.forEach(gd => {
      const gh = terrainH(gd.x, gd.z);
      const gGrp = new THREE.Group();
      gGrp.position.set(gd.x, gh, gd.z);
      // シルバー支柱2本
      for (const gx of [-2.4, 2.4]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5.5, 8), lam({ color: 0x94a3b8 }));
        post.position.set(gx, 2.75, 0); gGrp.add(post);
      }
      // 青看板プレート
      const gPlate = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.8), lam({
        map: X.guideSignTex(gd.main, gd.sub, gd.arrow),
        side: THREE.DoubleSide
      }));
      gPlate.position.set(0, 4.4, 0.05); gGrp.add(gPlate);
      scene.add(gGrp);
      addBox(gd.x, gd.z, 2.8, 0.5, 0, '案内看板 (' + gd.main + ')');
    });

    // ④ カーブミラー（峠道・見通しの悪いコーナー）
    const mirrorDefs = [
      { x: -320, z: -280 }, // 可也山
      { x: 920, z: 820 },   // 雷山
      { x: -720, z: -620 }, // 芥屋・火山
      { x: 527, z: 335 },   // 前原商店街角（侵入解消）
    ];
    mirrorDefs.forEach(md => {
      const mh = terrainH(md.x, md.z);
      const mGrp = new THREE.Group();
      mGrp.position.set(md.x, mh, md.z);
      // オレンジ支柱
      const mPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.8, 8), lam({ color: 0xea580c }));
      mPost.position.y = 1.9;
      // 凸面鏡プレート
      const mMirror = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), new THREE.MeshBasicMaterial({
        map: X.curveMirrorTex(),
        side: THREE.DoubleSide
      }));
      mMirror.position.set(0, 3.4, 0.1);
      mGrp.add(mPost, mMirror);
      scene.add(mGrp);
      addCircle(md.x, md.z, 0.4, 'カーブミラー');
    });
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
      const bd = new THREE.Group(); bd.position.set(s.x + 6, base, s.z + 6);
      const pl = new THREE.Mesh(postG, lam({ color: 0x5a4632 })); bd.add(pl);
      const pg = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshBasicMaterial({ map: X.labelTex(s.name, null, '#1f3a4d', '#fff', 512, 128) })); pg.position.y = 3.4; bd.add(pg);
      const pg2 = pg.clone(); pg2.rotation.y = Math.PI; bd.add(pg2);
      scene.add(bd);
      world.spots.push({ ...s, y: base, beam, ring, collected: false, beamM, ringM });
    }
  }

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
    const q = 160 / 2048 * 2;
    const tx = Math.round(carPos.x / q) * q, tz = Math.round(carPos.z / q) * q;
    sun.target.position.set(tx, carPos.y, tz); sun.position.set(tx + SUN_DIR.x * 250, carPos.y + SUN_DIR.y * 250, tz + SUN_DIR.z * 250);
    sun.target.updateMatrixWorld();
  };

  onProgress?.(100, '準備完了！ READY');
  return world;
}

// ==========================================
// アイテム投擲物・トラップ用3Dメッシュ生成ヘルパー
// ==========================================

// 1. ニワトリ（つまんでごらんの卵から孵化）

export function createChickenMesh() {
  const grp = new THREE.Group();
  const chickMat = lam({ map: X.chickenTex() });
  const redMat = lam({ color: 0xd9363e });
  const yellowMat = lam({ color: 0xfadb14 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

  // 胴体
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 10), chickMat);
  body.scale.set(0.85, 1.0, 1.15); body.position.y = 0.38; body.castShadow = true;
  // 頭
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), chickMat);
  head.position.set(0, 0.68, 0.22); head.castShadow = true;
  // トサカ
  const comb = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.26), redMat);
  comb.position.set(0, 0.92, 0.2);
  // くちばし
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.16, 4), yellowMat);
  beak.rotation.x = Math.PI / 2; beak.position.set(0, 0.66, 0.44);
  // 目
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), eyeMat); eyeL.position.set(-0.14, 0.72, 0.3);
  const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), eyeMat); eyeR.position.set(0.14, 0.72, 0.3);
  // 羽（左右）
  const wingG = new THREE.BoxGeometry(0.08, 0.24, 0.38);
  const wingL = new THREE.Mesh(wingG, chickMat); wingL.position.set(-0.32, 0.42, 0);
  const wingR = new THREE.Mesh(wingG, chickMat); wingR.position.set(0.32, 0.42, 0);
  // 脚（左右）
  const legG = new THREE.CylinderGeometry(0.025, 0.025, 0.2, 5);
  const legL = new THREE.Mesh(legG, yellowMat); legL.position.set(-0.14, 0.1, 0);
  const legR = new THREE.Mesh(legG, yellowMat); legR.position.set(0.14, 0.1, 0);

  grp.add(body, head, comb, beak, eyeL, eyeR, wingL, wingR, legL, legR);
  grp.wingL = wingL; grp.wingR = wingR; grp.head = head;
  return grp;
}

export function createOysterShellMesh() {
  const grp = new THREE.Group();
  const mat = lam({ map: X.oysterShell3DTex() });
  const geo = new THREE.IcosahedronGeometry(0.48, 2);
  geo.scale(1.3, 0.38, 1.7);
  const shell = new THREE.Mesh(geo, mat);
  shell.castShadow = true;
  grp.add(shell);
  return grp;
}

export function createEggMesh() {
  const grp = new THREE.Group();
  const eggMat = lam({ color: 0xfffcf5 });
  const geo = new THREE.SphereGeometry(0.38, 14, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y > 0) {
      pos.setX(i, pos.getX(i) * (1 - y * 0.28));
      pos.setZ(i, pos.getZ(i) * (1 - y * 0.28));
      pos.setY(i, y * 1.35);
    }
  }
  geo.computeVertexNormals();
  const egg = new THREE.Mesh(geo, eggMat);
  egg.castShadow = true;
  grp.add(egg);
  return grp;
}

export function createMilkMesh() {
  const grp = new THREE.Group();
  const bottleMat = lam({ color: 0xffffff });
  const capMat = lam({ color: 0x52c41a });
  const labelMat = lam({ color: 0xff4d4f });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.38, 0.9, 14), bottleMat);
  body.position.y = 0.45; body.castShadow = true;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.35, 0.3, 12), bottleMat);
  neck.position.y = 1.05;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 12), capMat);
  cap.position.y = 1.25;
  const label = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.37, 0.35, 14, 1, true), labelMat);
  label.position.y = 0.48;
  grp.add(body, neck, cap, label);
  return grp;
}

export function createYamakasaMesh() {
  const grp = new THREE.Group();
  const woodMat = lam({ color: 0x3d2314 });
  const goldMat = lam({ color: 0xffd700 });
  const bannerMat = lam({ map: X.yamakasaMeshTex() });
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xfffbe6 });

  const barG = new THREE.BoxGeometry(0.18, 0.18, 3.8);
  for (const x of [-0.9, -0.3, 0.3, 0.9]) {
    const bar = new THREE.Mesh(barG, woodMat); bar.position.set(x, 0.15, 0); bar.castShadow = true; grp.add(bar);
  }
  const crossG = new THREE.BoxGeometry(2.4, 0.18, 0.18);
  for (const z of [-1.2, 0, 1.2]) {
    const c = new THREE.Mesh(crossG, woodMat); c.position.set(0, 0.15, z); grp.add(c);
  }

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 1.8), [bannerMat, bannerMat, goldMat, woodMat, bannerMat, bannerMat]);
  body.position.y = 1.0; body.castShadow = true; grp.add(body);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.6, 0.9, 4), goldMat);
  roof.position.y = 2.1; roof.rotation.y = Math.PI / 4; roof.castShadow = true; grp.add(roof);

  const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), goldMat);
  jewel.position.y = 2.7; grp.add(jewel);

  const lanGeo = new THREE.SphereGeometry(0.18, 8, 8);
  for (const x of [-0.95, 0.95]) for (const z of [-0.95, 0.95]) {
    const lan = new THREE.Mesh(lanGeo, lanternMat);
    lan.position.set(x, 1.7, z); grp.add(lan);
  }

  return grp;
}

export function setupCourseItemBoxes(world, scene, course) {
  if (!world) return;
  if (!world.itemBoxes) world.itemBoxes = [];

  for (const b of world.itemBoxes) {
    if (b.group && scene) scene.remove(b.group);
  }
  world.itemBoxes.length = 0;

  const samples = course.samples;
  const zones = course.itemZones || [];
  const cubeGeo = world.cubeGeo || new THREE.BoxGeometry(1.6, 1.6, 1.6);
  const coreGeo = world.coreGeo || new THREE.SphereGeometry(0.55, 12, 10);
  const boxMat = world.itemBoxMat || new THREE.MeshPhongMaterial({
    map: X.itemBoxTex(), transparent: true, opacity: 0.88,
    specular: 0xffffff, shininess: 120, side: THREE.DoubleSide,
  });
  const coreMat = world.itemCoreMat || new THREE.MeshBasicMaterial({ color: 0xfff388 });

  zones.forEach((zone, zi) => {
    let bestS = samples[0], bd = 1e9;
    for (const s of samples) {
      const d = Math.abs(s.s - zone.s);
      if (d < bd) { bd = d; bestS = s; }
    }
    const hw = (bestS.w || 12) * 0.32;
    for (let k = 0; k < zone.count; k++) {
      const t = (k - (zone.count - 1) / 2);
      const bx = bestS.x + bestS.nx * t * hw;
      const bz = bestS.z + bestS.nz * t * hw;
      const by = terrainH(bx, bz) + 1.6;

      const grp = new THREE.Group();
      grp.position.set(bx, by, bz);
      const cube = new THREE.Mesh(cubeGeo, boxMat);
      const core = new THREE.Mesh(coreGeo, coreMat);
      grp.add(cube, core);
      if (scene) scene.add(grp);

      world.itemBoxes.push({
        id: `box_${course.id}_${zi}_${k}`,
        group: grp,
        cube,
        x: bx, y: by, z: bz,
        baseY: by,
        active: true,
        respawnTimer: 0,
      });
    }
  });
}

export function createAmaouMesh() {
  const grp = new THREE.Group();
  const berryMat = lam({ color: 0xe61f38 });
  const calyxMat = lam({ color: 0x52c41a });

  const berryGeo = new THREE.ConeGeometry(0.42, 0.75, 12);
  berryGeo.rotateX(Math.PI);
  berryGeo.translate(0, 0.38, 0);
  const berry = new THREE.Mesh(berryGeo, berryMat);
  berry.castShadow = true;
  grp.add(berry);

  const topGeo = new THREE.SphereGeometry(0.42, 10, 8);
  topGeo.scale(1.0, 0.45, 1.0);
  topGeo.translate(0, 0.65, 0);
  const top = new THREE.Mesh(topGeo, berryMat);
  top.castShadow = true;
  grp.add(top);

  const leafGeo = new THREE.ConeGeometry(0.18, 0.42, 5);
  leafGeo.rotateX(Math.PI / 2);
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 2.5) {
    const leaf = new THREE.Mesh(leafGeo, calyxMat);
    leaf.position.set(Math.cos(a) * 0.22, 0.72, Math.sin(a) * 0.22);
    leaf.rotation.y = a;
    leaf.rotation.x = -0.3;
    grp.add(leaf);
  }

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.22, 5), calyxMat);
  stem.position.set(0, 0.82, 0);
  grp.add(stem);

  grp.scale.set(1.15, 1.15, 1.15);
  return grp;
}

export function createCharcoalMesh() {
  const grp = new THREE.Group();
  const coalMat = lam({ color: 0x1f1f1f });
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xff4d4f });
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xffa940, transparent: true, opacity: 0.85 });

  const cGeo = new THREE.BoxGeometry(0.38, 0.22, 0.65);
  const c1 = new THREE.Mesh(cGeo, coalMat); c1.position.set(-0.25, 0.12, 0); c1.rotation.y = 0.3; grp.add(c1);
  const c2 = new THREE.Mesh(cGeo, coalMat); c2.position.set(0.25, 0.12, 0.1); c2.rotation.y = -0.4; grp.add(c2);
  const c3 = new THREE.Mesh(cGeo, coalMat); c3.position.set(0, 0.25, -0.1); c3.rotation.y = 1.1; grp.add(c3);

  const ember = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), emberMat);
  ember.position.set(0, 0.18, 0);
  grp.add(ember);

  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.8, 6), fireMat);
  flame.position.set(0, 0.55, 0);
  grp.add(flame);
  grp.flame = flame;

  return grp;
}

export function createMiniMeotoMesh() {
  const grp = new THREE.Group();
  const rockMat = lam({ color: 0x6e6e73 });
  const ropeMat = lam({ color: 0xd4b106 });
  const toriiMat = lam({ color: 0xffffff });

  const geoOtoko = new THREE.ConeGeometry(0.95, 2.3, 6);
  geoOtoko.translate(0, 1.15, 0);
  const mOtoko = new THREE.Mesh(geoOtoko, rockMat);
  mOtoko.position.set(-1.1, 0, 0);
  mOtoko.castShadow = true;
  grp.add(mOtoko);

  const geoOnna = new THREE.ConeGeometry(0.75, 1.6, 6);
  geoOnna.translate(0, 0.8, 0);
  const mOnna = new THREE.Mesh(geoOnna, rockMat);
  mOnna.position.set(1.0, 0, 0);
  mOnna.castShadow = true;
  grp.add(mOnna);

  const ropeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.1, 1.4, 0),
    new THREE.Vector3(-0.5, 1.25, 0.15),
    new THREE.Vector3(0.0, 1.15, 0.2),
    new THREE.Vector3(0.5, 1.18, 0.15),
    new THREE.Vector3(1.0, 1.2, 0),
  ]);
  const ropeGeo = new THREE.TubeGeometry(ropeCurve, 12, 0.12, 6, false);
  const rope = new THREE.Mesh(ropeGeo, ropeMat);
  grp.add(rope);

  const torii = new THREE.Group();
  torii.position.set(-1.1, 2.3, 0);
  const pG = new THREE.BoxGeometry(0.06, 0.45, 0.06);
  const pL = new THREE.Mesh(pG, toriiMat); pL.position.set(-0.16, 0.22, 0);
  const pR = new THREE.Mesh(pG, toriiMat); pR.position.set(0.16, 0.22, 0);
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 0.07), toriiMat); topBar.position.set(0, 0.42, 0);
  torii.add(pL, pR, topBar);
  grp.add(torii);

  return grp;
}

export function createSquidMesh() {
  const grp = new THREE.Group();
  const squidMat = lam({ color: 0xf5f5f5, transparent: true, opacity: 0.92 });
  const inkMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

  const mantle = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 8), squidMat);
  mantle.rotation.x = Math.PI / 2;
  mantle.position.set(0, 0.4, 0);
  grp.add(mantle);

  const finGeo = new THREE.BoxGeometry(0.7, 0.04, 0.45);
  const fin = new THREE.Mesh(finGeo, squidMat);
  fin.position.set(0, 0.4, -0.3);
  grp.add(fin);

  const tentacleGeo = new THREE.CylinderGeometry(0.03, 0.02, 0.6, 5);
  for (let i = -2; i <= 2; i++) {
    const t = new THREE.Mesh(tentacleGeo, squidMat);
    t.position.set(i * 0.08, 0.35, 0.6);
    t.rotation.x = 0.4;
    grp.add(t);
  }

  const inkSac = new THREE.Mesh(new THREE.SphereGeometry(0.15, 6, 6), inkMat);
  inkSac.position.set(0, 0.38, 0.15);
  grp.add(inkSac);

  return grp;
}

export function createVegeBasketMesh() {
  const grp = new THREE.Group();
  const basketMat = lam({ color: 0x874d00 });
  const tomatoMat = lam({ color: 0xff3b30 });
  const greenMat = lam({ color: 0x34c759 });
  const cornMat = lam({ color: 0xffcc00 });

  const bGeo = new THREE.CylinderGeometry(0.5, 0.38, 0.38, 10);
  const basket = new THREE.Mesh(bGeo, basketMat);
  basket.position.y = 0.19;
  grp.add(basket);

  const tomato = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), tomatoMat);
  tomato.position.set(-0.16, 0.42, 0.08);
  grp.add(tomato);

  const cabbage = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), greenMat);
  cabbage.position.set(0.15, 0.44, -0.08);
  grp.add(cabbage);

  const corn = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.48, 6), cornMat);
  corn.rotation.z = 0.6;
  corn.position.set(0, 0.46, 0.15);
  grp.add(corn);

  return grp;
}
