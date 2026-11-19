import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';
import { checkBoxOverlap, checkCircleOverlap, checkAnyCourseOverlap, pointRibbonDist } from './check_overlaps.js';

// DOM Canvas mock for headless Node.js
globalThis.document = {
  createElement: () => ({
    width: 256, height: 256,
    getContext: () => ({
      fillRect: () => {}, clearRect: () => {}, strokeRect: () => {},
      beginPath: () => {}, closePath: () => {}, moveTo: () => {}, lineTo: () => {},
      bezierCurveTo: () => {}, quadraticCurveTo: () => {}, arc: () => {}, ellipse: () => {},
      stroke: () => {}, fill: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }),
      fillText: () => {}, save: () => {}, restore: () => {}, translate: () => {},
      rotate: () => {}, scale: () => {}, roundRect: () => {},
    }),
    toDataURL: () => 'data:image/png;base64,mock',
  })
};

test('=== 糸島カート建物侵入防止・幾何判定 総合検証テスト ===', async (t) => {
  // 地形およびワールドの構築
  G.buildHeights();
  const scene = new THREE.Scene();
  const mockRenderer = { capabilities: { getMaxAnisotropy: () => 8 } };
  const world = W.buildWorld(scene, mockRenderer, () => {});

  const courses = [
    { id: 'peninsula', name: '糸島半島一周GP', data: G.COURSES.peninsula },
    { id: 'kyudai', name: '九大キャンパスGP', data: G.COURSES.kyudai },
    { id: 'mountain', name: '可也山・雷山 山岳GP', data: G.COURSES.mountain },
    { id: 'maebara', name: '前原スプリント', data: G.COURSES.maebara },
  ];

  await t.test('1. 全4コース × 全障害物フットプリント重なり検査（侵入ゼロ・マージン>=1m）', () => {
    const totalObstacles = W.ALL_OBSTACLES.length;
    assert.ok(totalObstacles > 1000, `障害物が十分に登録されていること（現在: ${totalObstacles}個）`);

    const violations = [];

    W.ALL_OBSTACLES.forEach((obs, index) => {
      for (const c of courses) {
        let res;
        if (obs.t === 0) {
          res = checkCircleOverlap(obs, c.data);
        } else {
          res = checkBoxOverlap(obs, c.data);
        }

        // コース侵入（minEdgeDist < 0）またはマージン不足（minEdgeDist < 1.0m）
        if (res.minEdgeDist < 1.0) {
          violations.push({
            index,
            name: obs.name || 'unnamed',
            x: obs.x,
            z: obs.z,
            courseId: c.id,
            edgeDist: res.minEdgeDist,
            centerlineDist: res.minCenterlineDist
          });
        }
      }
    });

    if (violations.length > 0) {
      console.error(`検出された侵入/マージン不足件数: ${violations.length}`);
      violations.forEach(v => {
        console.error(`[違反] #${v.index} ${v.name} (${v.x.toFixed(1)}, ${v.z.toFixed(1)}) on ${v.courseId}: edgeDist=${v.edgeDist.toFixed(2)}m`);
      });
    }

    assert.equal(violations.length, 0, `全コース×全建物のフットプリント重なり検査で侵入ゼロであること（現在違反数: ${violations.length}）`);
    console.log(`✔ 全4コース × 全${totalObstacles}個の障害物検査: 侵入・干渉ゼロ（全件マージン >= 1.0m）完全確認！`);
  });

  await t.test('2. 主要実在店舗・名所ランドマークの個別フットプリントクリア度検証', () => {
    // 移動・配置した各主要建物のクリア度を個別チェック
    const keyLandmarks = [
      '角屋食堂',
      '古材の森',
      '糸島くらし×ここのき',
      'JR九大学研都市駅',
      '九大伊都 蔦屋書店',
      '九大中央図書館',
      'イースト1・2号館',
      '学生寄宿舎ドミトリー',
      '椎木講堂',
      '大学本部棟',
      'ウエスト3・4号館',
      '総合研究実験棟',
      '九大伊都図書館',
      '伊都菜彩 直売所',
      '加布里カキ小屋棟',
      '加布里カキ小屋全体',
      'ロンドンバスカフェ',
      'Beach Cafe SUNSET',
      '岐志漁港 カキ小屋群',
      '白糸の滝 崖壁',
    ];

    for (const name of keyLandmarks) {
      const found = W.ALL_OBSTACLES.filter(o => o.name === name);
      assert.ok(found.length > 0, `${name} がALL_OBSTACLESに登録されていること`);
      for (const obj of found) {
        for (const c of courses) {
          const res = obj.t === 0 ? checkCircleOverlap(obj, c.data) : checkBoxOverlap(obj, c.data);
          assert.ok(
            res.minEdgeDist >= 1.0,
            `${name} [${obj.x}, ${obj.z}] がコース ${c.id} から1m以上離れていること (現在: ${res.minEdgeDist.toFixed(2)}m)`
          );
        }
      }
      console.log(`✔ ランドマーク確認: [${name}] - コース全帯から1m以上クリア確認完了`);
    }
  });

  await t.test('3. ワールド生成側 動的再発防止チェック関数の動作検証', () => {
    // コース中心線上の点 (peninsulaコースのサンプル点)
    const onCoursePoint = G.CIRCUIT_SAMPLES[10];
    const boxOnCourse = { t: 1, x: onCoursePoint.x, z: onCoursePoint.z, hw: 7, hd: 6, rot: 0 };
    const resOn = checkAnyCourseOverlap(boxOnCourse, 1.0);
    assert.equal(resOn.overlap, true, 'コース真上のオブジェクトは overlap=true と判定されること');
    assert.ok(resOn.minEdgeDist < 0, 'コース真上のオブジェクトの minEdgeDist は負値であること');

    // コースから十分離れた安全な点
    const safePoint = { t: 1, x: 0, z: 0, hw: 7, hd: 6, rot: 0 };
    const resSafe = checkAnyCourseOverlap(safePoint, 1.0);
    assert.equal(resSafe.overlap, false, 'コースから離れた安全な地点は overlap=false と判定されること');
    assert.ok(resSafe.minEdgeDist > 10.0, '安全な地点の minEdgeDist は10m以上であること');
    console.log('✔ ワールド生成側 動的再発防止チェック（checkAnyCourseOverlap）機能正常確認完了');
  });
});
