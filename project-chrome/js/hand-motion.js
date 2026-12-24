// 検出の更新頻度と画面の描画頻度を分ける。時刻は秒。
const clamp01 = v => Math.max(0, Math.min(1, v));
export function createCursorMotion({ smoothingSec = 0.035, staleSec = 0.3 } = {}) {
  let sample = null, shown = null, velocity = { x: 0, y: 0 }, renderedAt = null, identity = null;
  function reset() { sample = null; shown = null; velocity = { x: 0, y: 0 }; renderedAt = null; identity = null; }
  return {
    reset,
    set(point, now, owner = null) {
      if (!point || ![point.x, point.y, now].every(Number.isFinite)) { reset(); return; }
      const dt = sample ? now - sample.t : 0;
      if (dt < 0) reset();
      const same = identity === owner;
      velocity = same && dt > 0.003 && dt < staleSec
        ? { x: Math.max(-2, Math.min(2, (point.x - sample.x) / dt)), y: Math.max(-2, Math.min(2, (point.y - sample.y) / dt)) }
        : { x: 0, y: 0 };
      if (!shown || !sample || dt >= staleSec) shown = { x: point.x, y: point.y };
      identity = owner; sample = { x: clamp01(point.x), y: clamp01(point.y), t: now };
    },
    get(now) {
      if (!sample || !Number.isFinite(now) || now < sample.t || now - sample.t > staleSec) { reset(); return null; }
      const dt = renderedAt === null ? 1 / 60 : Math.max(0, Math.min(0.08, now - renderedAt));
      renderedAt = now;
      // 検出の合間だけ最大35ms先を補間。長く見失った手を動かし続けない。
      const lead = Math.min(0.035, Math.max(0, now - sample.t));
      const alpha = 1 - Math.exp(-dt / smoothingSec);
      const offset = v => Math.max(-0.015, Math.min(0.015, v * lead));
      const target = { x: clamp01(sample.x + offset(velocity.x)), y: clamp01(sample.y + offset(velocity.y)) };
      shown = { x: shown.x + (target.x - shown.x) * alpha, y: shown.y + (target.y - shown.y) * alpha };
      return { ...shown };
    },
    fresh(now) { return Boolean(sample) && now >= sample.t && now - sample.t <= 0.15; },
  };
}

// 1回の描画で重い推論は1種類だけ。手を優先しつつ身体・顔も順番に更新する。
export function createInferenceScheduler() {
  const order = ['hands', 'pose', 'hands', 'face', 'pose'];
  const intervals = { hands: 1 / 30, pose: 1 / 24, face: 1 / 15 };
  let cursor = 0, stamps = {};
  return {
    reset() { cursor = 0; stamps = {}; },
    next(videoTime, now, ready) {
      if (!Number.isFinite(videoTime) || !Number.isFinite(now)) return null;
      for (let i = 0; i < order.length; i++) {
        const index = (cursor + i) % order.length, job = order[index], previous = stamps[job];
        if (!ready[job] || (previous && (previous.videoTime === videoTime || now - previous.now < intervals[job]))) continue;
        stamps[job] = { videoTime, now }; cursor = (index + 1) % order.length;
        return job;
      }
      return null;
    },
  };
}
