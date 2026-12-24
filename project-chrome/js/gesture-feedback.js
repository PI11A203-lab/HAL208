// 判定済みジェスチャーの表示だけを管理。ここからclickやイベントを送らない。
export function createGestureFeedback() {
  let sample = null, at = -Infinity, doneUntil = -Infinity, owner = null;
  const reset = () => { sample = null; at = doneUntil = -Infinity; owner = null; };
  return {
    reset,
    set(track, now) {
      if (!track || !Number.isFinite(now)) { reset(); return; }
      if (owner !== track.id || now < at) reset();
      owner = track.id; at = now;
      sample = { ...track };
      if (track.event) doneUntil = now + 0.24;
    },
    get(now) {
      if (!sample || now < at || now - at > 0.25) return null;
      if (now < doneUntil) return { progress: 1, label: '入力完了', state: 'done' };
      const labels = { pinch: '決定中', browse: sample.label === 'Left' ? '前へ' : '次へ',
        release: '指を離す', ready: 'READY', conflict: '片手ずつ操作', side: '左右の手を確認中' };
      return { progress: Math.min(1, Math.max(0, sample.progress || 0)),
        label: labels[sample.state] ?? '', state: sample.state };
    },
  };
}
