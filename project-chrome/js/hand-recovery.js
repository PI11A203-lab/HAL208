import { segmentPose } from './arm-model.js';

// 手首に対する姿勢を前腕座標で保持する。見失った手を画面上に置き去りにしない。
export function createHandRecovery() {
  let shown = null, lastRender = null, radius = 0;
  const reset = () => { shown = null; lastRender = null; radius = 0; };
  return {
    reset,
    update(points, elbow, wrist, now, seenAt, right = false) {
      if (![...elbow, ...wrist, now].every(Number.isFinite)) { reset(); return null; }
      const len = Math.hypot(...wrist.map((n, i) => n - elbow[i]));
      if (len < 1) { reset(); return null; }
      const frame = segmentPose(elbow, wrist, { baseLength: 1, baseRadius: 1 }, 1);
      const axes = [frame.xAxis, frame.yAxis, frame.zAxis];
      const local = points?.length === 21 && points.every(p => p?.length === 3 && p.every(Number.isFinite))
        ? points.map(p => axes.map(axis => axis.reduce((sum, n, i) => sum + n * (p[i] - wrist[i]), 0) / len)) : null;
      const fresh = Boolean(local) && now >= seenAt && now - seenAt <= 0.25;
      const dt = lastRender === null ? 0 : Math.max(0, now - lastRender);
      lastRender = now;
      if (fresh) {
        const nextRadius = Math.hypot(...local[5].map((n, i) => n - local[17][i])) * 0.62;
        if (!shown || dt > 0.3) { shown = local; radius = nextRadius; }
        else {
          const a = 1 - Math.exp(-dt / 0.035);
          shown = shown.map((p, i) => p.map((n, k) => n + (local[i][k] - n) * a));
          radius += (nextRadius - radius) * a;
        }
      } else if (shown && now - seenAt > 0.25) {
        // 最初は保持。その後、指をゆるく伸ばした安全な待機姿勢へ徐々に戻す。
        const rest = [[0, 0, 0]];
        const side = right ? -1 : 1;
        for (let finger = 0; finger < 5; finger++) for (let joint = 0; joint < 4; joint++) {
          rest.push([side * (finger === 0 ? -0.2 - joint * 0.035 : (finger - 2.5) * 0.095),
            finger === 0 ? 0.12 + joint * 0.07 : 0.26 + joint * (finger === 4 ? 0.085 : 0.11),
            -0.012 * joint * joint]);
        }
        const a = 1 - Math.exp(-dt / 0.18);
        shown = shown.map((p, i) => p.map((n, k) => n + (rest[i][k] - n) * a));
      }
      if (!shown) return null;
      return {
        points: shown.map(p => wrist.map((n, i) => n + axes.reduce((sum, axis, k) => sum + axis[i] * p[k] * len, 0))),
        radius: radius * len, tracked: fresh,
      };
    },
  };
}
