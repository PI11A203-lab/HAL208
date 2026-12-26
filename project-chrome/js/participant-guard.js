// 手前の体験者を肩の幅・位置で保持する。顔認証や画像保存は行わない。
const finitePoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const valid = p => finitePoint(p) && (p.visibility ?? 1) >= 0.4;
const distance = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
function measure(points, aspect) {
  if (!valid(points?.[11]) || !valid(points?.[12])) return null;
  const a = points[11], b = points[12], width = distance(a, b, aspect);
  if (width < 0.12) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width };
}
export function createParticipantGuard() {
  let owner = null, anchorWidth = 0, candidate = null, since = 0;
  return {
    reset() { owner = candidate = null; anchorWidth = 0; },
    update(poses, now, aspect = 1) {
      const measured = poses.map((points, index) => ({ ...measure(points, aspect), index }))
        .filter(p => Number.isFinite(p.width));
      if (owner) {
        const matches = measured.filter(p => p.width >= anchorWidth * 0.8 && p.width <= anchorWidth * 1.6 &&
          p.width / owner.width > 0.8 && p.width / owner.width < 1.25 &&
          distance(p, owner, aspect) < owner.width * 0.45);
        if (matches.length !== 1) return -1; // 不明・重なり時は停止。時間経過で別人へ切り替えない。
        owner = matches[0]; return owner.index;
      }
      owner = null;
      const nearest = measured.filter(p => p.width >= 0.24 && p.x >= 0.3 && p.x <= 0.7).sort((a, b) => b.width - a.width)[0];
      if (!nearest) { candidate = null; return -1; }
      if (!candidate || distance(nearest, candidate, aspect) > nearest.width * 0.5 ||
          Math.abs(nearest.width / candidate.width - 1) > 0.3) { candidate = nearest; since = now; }
      if (now - since < 0.3) return -1;
      owner = nearest; anchorWidth = nearest.width; candidate = null; return nearest.index;
    },
  };
}

export function participantFace(face, pose, age, aspect = 1) {
  const body = measure(pose, aspect);
  if (!body || age < 0 || age > 0.2 || !valid(pose?.[0]) || ![1, 234, 454].every(i => finitePoint(face?.[i]))) return false;
  const width = distance(face[234], face[454], aspect);
  return width >= body.width * 0.24 && width <= body.width * 0.85 &&
    distance(face[1], pose[0], aspect) <= body.width * 0.18;
}
// 検出順ではなく、体験者の手首との距離と手の見かけの大きさで関連付ける。
const palmSize = (hand, aspect) => Math.hypot((hand[5].x - hand[17].x) * aspect,
  hand[5].y - hand[17].y, Number.isFinite(hand[5].z) && Number.isFinite(hand[17].z)
    ? (hand[5].z - hand[17].z) * aspect : 0);
export function filterParticipantHands(hands, labels, pose, age, aspect = 1) {
  const body = measure(pose, aspect);
  const diagnostics = { detected: hands.length, accepted: 0, retained: 0, reason: 'none' };
  const empty = reason => ({ hands: [], labels: [], diagnostics: { ...diagnostics, reason } });
  if (!body || age < 0 || age > 0.25) return empty(body ? 'body-stale' : 'body-missing');
  const wrists = [{ point: pose[15], side: 'Left' }, { point: pose[16], side: 'Right' }].filter(w => valid(w.point));
  if (!wrists.length) return empty('wrist-missing');
  const pairs = [];
  let sized = 0;
  hands.forEach((hand, i) => {
    // HandLandmarkerはvisibilityを推論しない。既定値0をPoseの信頼度として判定しない。
    if (!finitePoint(hand?.[0]) || !finitePoint(hand?.[5]) || !finitePoint(hand?.[17])) return;
    if (palmSize(hand, aspect) < body.width * 0.17) return;
    sized++;
    wrists.forEach((wrist, j) => {
      const d = distance(hand[0], wrist.point, aspect);
      if (d <= Math.max(0.035, Math.min(0.1, body.width * 0.25))) pairs.push({ i, j, d });
    });
  });
  const usedHands = new Set(), usedWrists = new Set(), indices = [], sides = [];
  for (const { i, j } of pairs.sort((a, b) => a.d - b.d)) {
    if (usedHands.has(i) || usedWrists.has(j)) continue;
    usedHands.add(i); usedWrists.add(j); indices.push(i); sides.push(wrists[j].side);
  }
  diagnostics.accepted = indices.length;
  diagnostics.reason = !hands.length ? 'not-detected' : indices.length < hands.length ? sized ? 'wrist-distance' : 'hand-small' : 'none';
  return { hands: indices.map(i => hands[i]), labels: sides, diagnostics };
}

// Poseの手首が遅れた時だけ、直前に身体と対応付いた手を最大0.25秒継続する。
// 継続だけでは期限を延ばさず、背景の新しい手はこの経路で取得しない。
export function createParticipantHands() {
  let memory = [];
  return {
    reset() { memory = []; },
    update(hands, labels, pose, age, now, aspect = 1) {
      const result = filterParticipantHands(hands, labels, pose, age, aspect);
      const body = measure(pose, aspect);
      if (!body || age < 0 || age > 0.25 || !Number.isFinite(now)) { memory = []; return result; }
      const recent = memory.filter(m => now >= m.strongAt && now - m.strongAt <= 0.25);
      const next = [], used = new Set();
      const accepted = [...result.hands], acceptedLabels = [...result.labels];
      result.hands.forEach((hand, i) => {
        const candidates = recent.map((m, j) => ({ j, d: distance(m.wrist, hand[0], aspect) }))
          .filter(c => !used.has(c.j)).sort((a, b) => a.d - b.d);
        if (candidates[0]?.d < 0.18) used.add(candidates[0].j);
        next.push({ wrist: hand[0], palm: palmSize(hand, aspect), label: result.labels[i], strongAt: now });
      });
      hands.forEach(hand => {
        if (accepted.includes(hand) || accepted.length >= 2 || ![0, 5, 17].every(j => finitePoint(hand?.[j]))) return;
        const size = palmSize(hand, aspect);
        if (size < body.width * 0.17) return;
        const match = recent.map((m, j) => ({ m, j, d: distance(m.wrist, hand[0], aspect) }))
          .filter(({ m, j, d }) => !used.has(j) && d < 0.08 && size / m.palm > 0.8 && size / m.palm < 1.3)
          .sort((a, b) => a.d - b.d)[0];
        if (!match) return;
        used.add(match.j); accepted.push(hand); acceptedLabels.push(match.m.label);
        next.push({ ...match.m, wrist: hand[0] }); result.diagnostics.retained++;
      });
      memory = [...next, ...recent.filter((m, j) => !used.has(j))].slice(0, 2);
      return { hands: accepted, labels: acceptedLabels,
        diagnostics: { ...result.diagnostics, accepted: accepted.length,
          reason: accepted.length === hands.length ? hands.length ? 'none' : 'not-detected' : result.diagnostics.reason } };
    },
  };
}
