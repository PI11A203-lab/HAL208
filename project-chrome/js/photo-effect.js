// カウントダウン中だけ、実際に発動した効果の見栄えのよい状態を短く保持する。
// ゲーム判定・発射・音は再実行しない。写真の取り消しや次の撮影へ持ち越さない。
export function createPhotoEffectHold({ holdSec = 1 } = {}) {
  let enabled = false;
  const samples = new Map();
  return {
    get enabled() { return enabled; },
    setEnabled(value) {
      const next = Boolean(value);
      if (next !== enabled || !next) samples.clear();
      enabled = next;
    },
    clear(key) { samples.delete(key); },
    remember(key, value, now, score = 1, identity = null) {
      if (!enabled || !Number.isFinite(now) || !Number.isFinite(score) || score < 0.4) return;
      const previous = samples.get(key);
      const same = previous?.identity === identity && now >= previous.at && now - previous.at <= holdSec;
      samples.set(key, { value: same && previous.score > score ? previous.value : structuredClone(value),
        score: same ? Math.max(previous.score, score) : score, at: now, identity });
    },
    get(key, now) {
      const sample = samples.get(key);
      if (!enabled || !sample || !Number.isFinite(now) || now < sample.at || now - sample.at > holdSec) {
        samples.delete(key); return null;
      }
      return sample.value;
    },
  };
}
