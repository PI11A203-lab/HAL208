// 参考ZIPのピンチ比率・ヒステリシス・再検出時の解除待ちをショップ操作用に分離。
// 座標はカメラの正規化値、時刻は秒。描画やDOMには依存しない。
export function shopHandSample(points, aspect = 1) {
  if (!Array.isArray(points) || points.length < 21 || !Number.isFinite(aspect) || aspect <= 0 ||
      !points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const distance = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y,
    Number.isFinite(a.z) && Number.isFinite(b.z) ? (a.z - b.z) * aspect : 0);
  const palm = distance(points[5], points[17]);
  if (palm < 0.025) return null; // 遠すぎる手ではクリックを決めない
  // 三指は全て互いに近いことを確認する。二指だけの接触では送らない。
  const gatherRatio = Math.max(distance(points[4], points[12]), distance(points[4], points[16]),
    distance(points[12], points[16])) / palm;
  return { x: 1 - points[0].x, y: points[0].y, ratio: distance(points[4], points[8]) / palm,
    gatherRatio, palm: palm / aspect };
}

const clamp01 = v => Math.max(0, Math.min(1, v));

// 両手に別々の入力状態を持つ。検出配列の順番ではなく位置・移動方向・左右ラベルで対応付ける。
export function createShopHands() {
  let slots = [], serial = 0, primaryId = null, lastEvent = null, handoff = null;
  function reset() { slots = []; primaryId = null; lastEvent = null; handoff = null; }
  return {
    reset,
    update(hands, now, aspect = 1, enabled = true, labels = []) {
      if (!enabled || !Number.isFinite(now)) { reset(); return { tracks: [], events: [], primary: null }; }
      slots = slots.filter(s => now >= s.seen && now - s.seen <= 0.45);
      const candidates = (hands ?? []).map((points, i) => ({ points, sample: shopHandSample(points, aspect), label: labels[i] ?? null }))
        .filter(c => c.sample).slice(0, 2);
      const cost = (candidate, slot) => {
        const dt = Math.min(0.1, now - slot.seen);
        const dx = (candidate.sample.x - slot.sample.x - slot.vx * dt) * aspect;
        const dy = candidate.sample.y - slot.sample.y - slot.vy * dt;
        const distance = Math.hypot(dx, dy);
        return distance > 0.35 ? Infinity : distance + (candidate.label && slot.label && candidate.label !== slot.label ? 0.15 : 0);
      };
      // 2手なので全組合せを比較できる。貪欲に割り当てると交差した瞬間に左右が入れ替わるため。
      let best = { count: -1, cost: Infinity, assignment: [] };
      function assign(index, used, assignment, count, total) {
        if (index === candidates.length) {
          if (count > best.count || (count === best.count && total < best.cost)) best = { count, cost: total, assignment: [...assignment] };
          return;
        }
        assign(index + 1, used, [...assignment, -1], count, total);
        slots.forEach((slot, i) => {
          const distance = cost(candidates[index], slot);
          if (!used.has(i) && Number.isFinite(distance)) assign(index + 1, new Set([...used, i]), [...assignment, i], count + 1, total + distance);
        });
      }
      assign(0, new Set(), [], 0, 0);
      const visible = candidates.map((c, i) => {
        const slot = best.assignment[i] >= 0 ? slots[best.assignment[i]]
          : { id: ++serial, gesture: createShopGesture(), sample: c.sample, seen: now, vx: 0, vy: 0, aim: null };
        c.slot = slot;
        const dt = now - slot.seen;
        const dx = c.sample.x - slot.sample.x, dy = c.sample.y - slot.sample.y;
        slot.activity = dt > 0 ? Math.hypot(dx * aspect, dy) / dt : 0;
        slot.vx = dt > 0 ? dx / dt : 0; slot.vy = dt > 0 ? dy / dt : 0;
        slot.sample = c.sample; slot.seen = now; slot.label = c.label;
        const previousAim = slot.aim;
        // ピンチ中は直前に狙っていた場所を保ち、つまむ指の動きで別のボタンを押さない。
        if (!slot.aim || (c.sample.ratio > 0.6 && c.sample.gatherRatio > 0.7)) slot.aim = {
          x: clamp01((1 - c.points[8].x - 0.08) / 0.84), y: clamp01((c.points[8].y - 0.08) / 0.84),
        };
        if (previousAim && dt > 0) slot.activity = Math.max(slot.activity,
          Math.hypot((slot.aim.x - previousAim.x) * aspect, slot.aim.y - previousAim.y) / dt);
        return { id: slot.id, label: slot.label, sample: c.sample, pointer: { ...slot.aim }, activity: slot.activity,
          ...slot.gesture.update({ ...c.sample, side: slot.label }, now) };
      });
      const seenIds = new Set(visible.map(t => t.id));
      slots.forEach(s => { if (!seenIds.has(s.id)) s.gesture.update(null, now); });
      const activeSlots = candidates.map(c => c.slot);
      slots = [...activeSlots, ...slots.filter(s => !seenIds.has(s.id))].slice(0, 2);
      const eligible = visible;
      let primary = visible.find(t => t.id === primaryId);
      const firing = eligible.filter(t => t.event);
      const pinching = visible.filter(t => (t.state === 'pinch' || t.state === 'browse') && t.progress > 0);
      const intents = firing.length ? firing : pinching;
      const intent = intents.find(t => t.id === primaryId) ?? intents[0];
      const moving = [...visible].sort((a, b) => b.activity - a.activity)[0];
      const mayHandoff = moving && primary && moving.id !== primary.id
        && moving.activity > Math.max(0.3, primary.activity * 1.8);
      if (mayHandoff) {
        if (handoff?.id !== moving.id) handoff = { id: moving.id, since: now };
      } else handoff = null;
      if (intent || !primary || (handoff && now - handoff.since >= 0.25)) {
        const next = intent ?? moving;
        primary = next; primaryId = next?.id ?? null; handoff = null;
      }
      let events = eligible.filter(t => t.event);
      const directions = new Set(events.filter(t => t.event.startsWith('browse-')).map(t => t.event));
      if (directions.size > 1) events = events.filter(t => t.event === 'select'); // 左右同時の三指操作は移動しない
      const handled = new Set();
      events = events.filter(t => {
        if (handled.has(t.event) || (lastEvent?.type === t.event && now - lastEvent.at < 0.12)) return false;
        handled.add(t.event); return true;
      });
      if (directions.size > 1 && primary) primary = { ...primary, event: null, progress: 0, state: 'conflict' };
      if (events.length) lastEvent = { type: events.at(-1).event, at: now };
      return { tracks: visible, events, primary: primary ?? null };
    },
  };
}

// 移動・手振りは操作に使わない。解除→三指/選択の保持→解除の一周期で1回だけ発火。
export function createShopGesture() {
  let last = null, armed = false, releaseSince = null, heldSince = null, intent = null, latched = false;
  function reset() { last = null; armed = false; releaseSince = heldSince = intent = null; latched = false; }
  return {
    reset,
    update(sample, now, enabled = true) {
      if (enabled && !sample && last && Number.isFinite(now) && now >= last.t && now - last.t <= 0.18) {
        heldSince = intent = releaseSince = null;
        return { event: null, progress: 0, state: 'lost' };
      }
      if (!enabled || !sample || ![sample.x, sample.y, sample.ratio, sample.gatherRatio, sample.palm, now].every(Number.isFinite)
          || sample.x < 0 || sample.x > 1 || sample.y < 0 || sample.y > 1
          || sample.ratio < 0 || sample.gatherRatio < 0 || sample.palm <= 0) {
        reset(); return { event: null, progress: 0, state: 'lost' };
      }
      if (last && (now < last.t || now - last.t > 0.45 || Math.hypot(sample.x - last.x, sample.y - last.y) > 0.22)) reset();
      last = { x: sample.x, y: sample.y, t: now };
      const released = sample.ratio >= 0.7 && sample.gatherRatio >= 0.85;
      if (released) {
        releaseSince ??= now;
        if (now - releaseSince >= 0.12) { armed = true; latched = false; }
      } else releaseSince = null;
      if (!armed || latched) return { event: null, progress: 0, state: 'release' };
      const gathering = sample.gatherRatio <= 0.55;
      const direction = sample.side === 'Left' ? 'browse-left' : sample.side === 'Right' ? 'browse-right' : null;
      // 三指を作る途中を選択と取り違えない。三指操作を優先し、検知方向が不明なら発火しない。
      const next = gathering ? direction : sample.gatherRatio >= 0.85 && sample.ratio <= 0.45 ? 'select' : null;
      if (!next) {
        heldSince = intent = null;
        return { event: null, progress: 0, state: gathering ? 'side' : 'ready' };
      }
      if (intent !== next) { intent = next; heldSince = now; }
      const hold = next === 'select' ? 0.14 : 0.18;
      const progress = Math.min(1, (now - heldSince) / hold), state = next === 'select' ? 'pinch' : 'browse';
      if (progress >= 1) {
        latched = true; heldSince = intent = null;
        return { event: next, progress: 1, state };
      }
      return { event: null, progress, state };
    },
  };
}

export function clapTarget(scope) {
  if (scope === 'shop') return 'shopInstall';
  if (scope === 'action') return 'buy';
  if (scope === 'purchase:notice') return 'pStart';
  if (scope === 'purchase:preview') return 'pConfirm';
  return null;
}

// 体験者の両手が離れてから急接近する動きを2回検出する。時刻は秒。
export function createDoubleClap(onFirst = () => {}) {
  let phase, last = -Infinity, apart = -Infinity, first = -Infinity;
  return (hands, now, aspect, scope, pose = null) => {
    if (phase !== scope || now - last > 0.42) apart = first = -Infinity;
    phase = scope;
    const distance = (p, q) => Math.hypot((p.x - q.x) * aspect, p.y - q.y);
    let gap;
    if (pose) {
      // 合掌で手のひらが隠れても、体験者の肩幅を基準に手首を追う。
      const [l, r, a, b] = [11, 12, 15, 16].map(i => pose[i]);
      if (![l, r, a, b].every(p => p && (p.visibility ?? 1) >= 0.4)) return false;
      const width = distance(l, r);
      if (!(width >= 0.12) || Math.abs(a.y - b.y) > width * 0.32 ||
          Math.max(a.y, b.y) > (l.y + r.y) / 2 + width * 0.85) return false;
      gap = distance(a, b) / width;
    } else {
      if (hands.length !== 2) return false;
      const [a, b] = hands;
      const size = (distance(a[0], a[9]) + distance(b[0], b[9])) / 2;
      if (!(size > 0.035)) return false;
      gap = distance(a[9], b[9]) / size;
    }
    if (!Number.isFinite(gap)) return false;
    last = now;
    if (gap >= (pose ? 0.58 : 1.55)) apart = now;
    if (gap > (pose ? 0.36 : 1.1) || now - apart > 0.5) return false;
    apart = -Infinity;
    if (now - first < 0.18) return false;
    if (now - first <= 1.1) {
      first = -Infinity;
      return true;
    }
    first = now;
    onFirst(scope);
    return false;
  };
}
