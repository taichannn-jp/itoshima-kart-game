import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';
import { checkBoxOverlap, checkCircleOverlap } from './check_overlaps.js';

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

const report = {};

W.ALL_OBSTACLES.forEach((obs, index) => {
  for (const c of courses) {
    let res;
    if (obs.t === 0) {
      res = checkCircleOverlap(obs, c.data);
    } else {
      res = checkBoxOverlap(obs, c.data);
    }

    if (res.minEdgeDist < 1.0) {
      const key = `${obs.name || 'unnamed'} (idx ${index}) [${obs.x.toFixed(1)}, ${obs.z.toFixed(1)}]`;
      if (!report[key]) {
        report[key] = {
          index,
          name: obs.name || 'unnamed',
          x: obs.x,
          z: obs.z,
          hw: obs.hw,
          hd: obs.hd,
          r: obs.r,
          rot: obs.rot,
          overlaps: []
        };
      }
      report[key].overlaps.push({
        course: c.id,
        minEdgeDist: res.minEdgeDist,
        minCenterlineDist: res.minCenterlineDist
      });
    }
  }
});

console.log(`Unique overlapping/near obstacles: ${Object.keys(report).length}`);
for (const [key, item] of Object.entries(report)) {
  const worst = item.overlaps.reduce((min, o) => Math.min(min, o.minEdgeDist), Infinity);
  const status = worst < 0 ? 'CRITICAL' : 'WARNING';
  const ovs = item.overlaps.map(o => `${o.course}: edgeDist=${o.minEdgeDist.toFixed(2)}m`).join(', ');
  console.log(`[${status}] ${key}: hw=${item.hw}, hd=${item.hd}, r=${item.r} -> ${ovs}`);
}
