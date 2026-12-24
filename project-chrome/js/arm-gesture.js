// 体験用AUTOは腕ごとに一つの動作を割り当て、ガイドと判定で共有する。
const controls = Object.freeze({
  mk1: Object.freeze({ gesture: 'spider', effect: 'net', name: 'MK-I', title: 'NET' }),
  neon: Object.freeze({ gesture: 'point', effect: 'flame', name: 'NEON EDGE', title: 'FLAME' }),
  titan: Object.freeze({ gesture: 'fist', effect: 'fist', name: 'TITAN FRAME', title: 'ROCKET FIST' }),
});
export function armGesture(designId) { return controls[designId] ?? controls.mk1; }
export function armGestureLabel(designId, label) {
  return armGesture(designId).gesture === label ? label : null;
}
