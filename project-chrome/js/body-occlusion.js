// 肩・腰の内側だけに張る深度面。単眼の推定なので、輪郭や低信頼点では隠さない。
// 座標はPoseと同じピクセル空間（負のzがカメラ側）。描画ライブラリには依存しない。
export function torsoSurface(points, now, width, steps = 4) {
  const ids = [11, 12, 23, 24];
  if (!Number.isFinite(now) || !(width > 0) || !Number.isInteger(steps) || steps < 1) return null;
  const corners = ids.map(id => points[id]);
  if (corners.some(p => !p || p.vis < 0.65 || !Number.isFinite(p.vis) ||
      !Number.isFinite(p.lastSeen) || now < p.lastSeen || now - p.lastSeen > 0.2 ||
      ![p.p?.x, p.p?.y, p.p?.z].every(Number.isFinite))) return null;
  const [sl, sr, hl, hr] = corners.map(p => p.p);
  const shoulder = Math.hypot(sl.x - sr.x, sl.y - sr.y);
  const height = Math.hypot((hl.x + hr.x - sl.x - sr.x) / 2, (hl.y + hr.y - sl.y - sr.y) / 2);
  if (shoulder < width * 0.1 || shoulder > width || height < shoulder * 0.35) return null;
  const lerp = (a, b, t) => a + (b - a) * t;
  const vertices = [];
  for (let row = 0; row <= steps; row++) {
    const v = 0.08 + row / steps * 0.92;
    for (let col = 0; col <= steps; col++) {
      const u = 0.13 + col / steps * 0.74;
      const p = {};
      for (const axis of ['x', 'y', 'z']) p[axis] = lerp(lerp(sl[axis], sr[axis], u), lerp(hl[axis], hr[axis], u), v);
      // 胴の丸み。側面は余裕を残し、中央だけを少し手前にする。
      p.z -= Math.sin(Math.PI * col / steps) * shoulder * 0.1;
      vertices.push(p);
    }
  }
  return vertices;
}

export function torsoIndices(steps = 4) {
  const indices = [];
  for (let y = 0; y < steps; y++) for (let x = 0; x < steps; x++) {
    const a = y * (steps + 1) + x, b = a + steps + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return indices;
}
