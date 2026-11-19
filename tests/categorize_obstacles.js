import * as THREE from 'three';
import * as G from '../public/js/geo.js';
import * as X from '../public/js/tex.js';
import * as W from '../public/js/world.js';
import { checkBoxOverlap, checkCircleOverlap } from './check_overlaps.js';

// mock document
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

console.log(`Total obstacles: ${W.ALL_OBSTACLES.length}`);

// We can classify obstacles by index ranges or coordinate patterns:
// Let's inspect each overlapping obstacle
const overlapping = [];

W.ALL_OBSTACLES.forEach((obs, index) => {
  for (const c of courses) {
    let res;
    if (obs.t === 0) {
      res = checkCircleOverlap(obs, c.data);
    } else {
      res = checkBoxOverlap(obs, c.data);
    }

    if (res.minEdgeDist < 1.0) {
      overlapping.push({
        index,
        obs,
        courseId: c.id,
        courseName: c.name,
        edgeDist: res.minEdgeDist,
        centerlineDist: res.minCenterlineDist
      });
    }
  }
});

console.log(`Total overlap instances (edgeDist < 1.0m): ${overlapping.length}`);
const uniqueIndices = new Set(overlapping.map(o => o.index));
console.log(`Unique overlapping obstacles: ${uniqueIndices.size}`);

// Print details for each unique obstacle
for (const idx of uniqueIndices) {
  const obs = W.ALL_OBSTACLES[idx];
  const items = overlapping.filter(o => o.index === idx);
  const worstEdgeDist = Math.min(...items.map(o => o.edgeDist));
  const coursesStr = items.map(o => `${o.courseId} (${o.edgeDist.toFixed(2)}m)`).join(', ');
  const typeStr = obs.t === 0 ? `Circle r=${obs.r}` : `Box hw=${obs.hw} hd=${obs.hd} rot=${(obs.rot||0).toFixed(2)}`;
  console.log(`[Idx ${idx.toString().padStart(4)}] Pos: (${obs.x.toFixed(1)}, ${obs.z.toFixed(1)}) | ${typeStr} | Worst: ${worstEdgeDist.toFixed(2)}m | Courses: ${coursesStr} | Name: "${obs.name}"`);
}
