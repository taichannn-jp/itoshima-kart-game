import * as G from '../public/js/geo.js';
import { distPointToSegment, pointRibbonDist, checkBoxOverlap, checkCircleOverlap } from '../tests/check_overlaps.js';

const courses = [
  { id: 'peninsula', name: '糸島半島一周GP', data: G.COURSES.peninsula },
  { id: 'kyudai', name: '九大キャンパスGP', data: G.COURSES.kyudai },
  { id: 'mountain', name: '可也山・雷山 山岳GP', data: G.COURSES.mountain },
  { id: 'maebara', name: '前原スプリント', data: G.COURSES.maebara },
];

export function evalOverlap(obj) {
  let minEdgeDist = Infinity;
  let worstCourse = null;
  let worstResult = null;

  for (const c of courses) {
    const res = obj.t === 0 ? checkCircleOverlap(obj, c.data) : checkBoxOverlap(obj, c.data);
    if (res.minEdgeDist < minEdgeDist) {
      minEdgeDist = res.minEdgeDist;
      worstCourse = c;
      worstResult = res;
    }
  }

  return { minEdgeDist, worstCourse, worstResult };
}

// Find minimum shift along normal vector to clear all courses with margin >= 1.0m
export function findShift(obj, prefDir = 0) {
  const current = evalOverlap(obj);
  if (current.minEdgeDist >= 1.0) {
    return { dx: 0, dz: 0, dist: 0, newObj: obj };
  }

  const { worstCourse } = current;
  // Get course normal at closest point
  const ribbonInfo = pointRibbonDist(obj.x, obj.z, worstCourse.data);
  const seg = ribbonInfo.bestSeg;
  const p0 = seg.p0, p1 = seg.p1;
  const sdx = p1.x - p0.x, sdz = p1.z - p0.z;
  const slen = Math.hypot(sdx, sdz);
  // Unit tangent
  const tx = sdx / slen, tz = sdz / slen;
  // Two normal vectors: (+normal, -normal)
  const n1 = { x: -tz, z: tx };
  const n2 = { x: tz, z: -tx };

  // Which normal points away from centerline?
  // Vector from centerline projection to obj center
  const t = Math.max(0, Math.min(1, ((obj.x - p0.x) * sdx + (obj.z - p0.z) * sdz) / (slen * slen)));
  const projX = p0.x + t * sdx, projZ = p0.z + t * sdz;
  const vToObjX = obj.x - projX, vToObjZ = obj.z - projZ;
  const dot1 = vToObjX * n1.x + vToObjZ * n1.z;

  const primaryNormal = prefDir !== 0 ? (prefDir > 0 ? n1 : n2) : (dot1 >= 0 ? n1 : n2);
  const secondaryNormal = prefDir !== 0 ? (prefDir > 0 ? n2 : n1) : (dot1 >= 0 ? n2 : n1);

  // Search along normals with 0.5m step
  const tryNormals = [primaryNormal, secondaryNormal];
  let best = null;

  for (const norm of tryNormals) {
    for (let d = 0.5; d <= 80; d += 0.5) {
      const testObj = { ...obj, x: obj.x + norm.x * d, z: obj.z + norm.z * d };
      const res = evalOverlap(testObj);
      if (res.minEdgeDist >= 1.0) {
        if (!best || d < best.dist) {
          best = { dx: norm.x * d, dz: norm.z * d, dist: d, newObj: testObj, norm };
        }
        break; // found min for this normal
      }
    }
  }

  return best;
}
