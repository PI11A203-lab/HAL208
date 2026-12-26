import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createParticipantGuard, createParticipantHands, filterParticipantHands, participantFace } from '../project-chrome/js/participant-guard.js';
import { createShopHands } from '../project-chrome/js/shop-gesture.js';
import { createCursorMotion } from '../project-chrome/js/hand-motion.js';
const pose = (x = 0.5, width = 0.4) => {
  const p = Array.from({ length: 33 }, () => ({ x, y: 0.5, visibility: 1 }));
  p[11].x = x - width / 2; p[12].x = x + width / 2;
  p[15] = { x: x - 0.2, y: 0.3, visibility: 1 };
  p[16] = { x: x + 0.2, y: 0.3, visibility: 1 };
  return p;
};
const hand = (x, y = 0.3, width = 0.08) => {
  const p = Array.from({ length: 21 }, () => ({ x, y }));
  p[5].x -= width / 2; p[17].x += width / 2; return p;
};

test('実際の身体更新関数は顔ランドマーク検査に依存しない', async () => {
  const main = await readFile(new URL('../project-chrome/js/main.js', import.meta.url), 'utf8');
  const source = main.slice(main.indexOf('function processFrame('), main.indexOf('/* ---------------- 腕の配置'));
  let jointReads = 0;
  vm.runInNewContext(source + '\nprocessFrame({landmarks: [Array(33).fill({x:0.5,y:0.5})]}, 1);', {
    settings: { smooth: 0.5 }, BODY_JOINTS: [],
    joints: new Proxy({}, { get() { jointReads++; return { lastSeen: -Infinity }; } }),
    participantFace() { assert.fail('身体の33点を顔の455点として検査してはいけない'); },
  });
  assert.equal(jointReads, 2, '肩情報まで身体更新を継続する');
});

test('不一致の顔フレームでも直前の表示時刻を強制消去しない', async () => {
  const main = await readFile(new URL('../project-chrome/js/main.js', import.meta.url), 'utf8');
  const source = main.slice(main.indexOf('function processFace('), main.indexOf('function updateFace('));
  const face = { lastSeen: 10 };
  vm.runInNewContext(source + '\nprocessFace({faceLandmarks: [[]]}, 10.1);', {
    face, participantFace: () => false, participantPose: [], participantAt: 10, W: 1280, H: 720,
  });
  assert.equal(face.lastSeen, 10);
});

test('本人の手首に重なる小さい背景の手を新規・継続の両経路で拒否する', () => {
  const p = pose(), input = createParticipantHands();
  input.update([hand(0.3)], [], p, 0.05, 1);
  assert.equal(input.update([hand(0.3, 0.3, 0.055)], [], p, 0.05, 1.1).hands.length, 0);
  assert.equal(filterParticipantHands([hand(0.3, 0.3, 0.055)], [], p, 0.05).hands.length, 0);
});
test('中央の大きな人物を確認して保持し、検出配列の入れ替わりに追従する', () => {
  const guard = createParticipantGuard(), front = pose(), back = pose(0.65, 0.18);
  assert.equal(guard.update([back, front], 0), -1);
  assert.equal(guard.update([back, front], 0.31), 1);
  assert.equal(guard.update([front, back], 0.4), 0);
  assert.equal(guard.update([back], 0.5), -1);
  assert.equal(guard.update([back], 1), -1);
  assert.equal(guard.update([front, back], 1.1), 0);
});
test('退出後も背景へ切り替えず、明示的なリセット後だけ次の体験者を取得する', () => {
  const guard = createParticipantGuard();
  guard.update([pose()], 0); guard.update([pose()], 0.31);
  const next = pose(0.7, 0.3);
  assert.equal(guard.update([next], 0.5), -1);
  assert.equal(guard.update([next], 1.6), -1);
  assert.equal(guard.update([next], 1.91), -1);
  assert.equal(guard.update([next], 100), -1);
  guard.reset(); assert.equal(guard.update([next], 2), -1);
  assert.equal(guard.update([next], 2.31), 0);
});

test('少しずつ小さくなる背景への乗り移りと、同じ場所の曖昧な候補を拒否する', () => {
  const guard = createParticipantGuard();
  guard.update([pose()], 0); guard.update([pose()], 0.31);
  assert.equal(guard.update([pose(0.5, 0.36)], 0.5), 0);
  assert.equal(guard.update([pose(0.5, 0.33)], 0.6), 0);
  assert.equal(guard.update([pose(0.5, 0.30)], 0.7), -1);
  assert.equal(guard.update([pose(0.5, 0.33), pose(0.51, 0.34)], 0.8), -1);
  assert.equal(guard.update([pose(0.5, 0.18)], 10), -1);
});

test('背後の小さい顔・ずれた顔・所有者がいない顔は装備へ渡さない', () => {
  const f = Array.from({ length: 455 }, () => ({ x: 0.5, y: 0.5 }));
  f[234].x = 0.4; f[454].x = 0.6;
  assert.equal(participantFace(f, pose(), 0.1), true);
  assert.equal(participantFace(f, null, 0.1), false);
  assert.equal(participantFace(f, pose(), 0.3), false);
  f[1].x = 0.7; assert.equal(participantFace(f, pose(), 0.1), false);
  f[1].x = 0.5; f[234].x = 0.47; f[454].x = 0.53;
  assert.equal(participantFace(f, pose(), 0.1), false);
});
test('両手を許可し、背後の手・小さい重なった手・同じ手首の重複を除外する', () => {
  const hands = [hand(0.3), hand(0.7), hand(0.5, 0.1), hand(0.3, 0.3, 0.03), hand(0.31)];
  const result = filterParticipantHands(hands, ['Left', 'Right', 'Left', 'Left', 'Left'], pose(), 0.05);
  assert.deepEqual(result.hands, hands.slice(0, 2));
  assert.deepEqual(result.labels, ['Left', 'Right']);
});
test('体験者の未検出・古い身体情報・見えない手首では操作しない', () => {
  const p = pose(), hands = [hand(0.3)];
  assert.equal(filterParticipantHands(hands, [], null, 0).hands.length, 0);
  assert.equal(filterParticipantHands(hands, [], p, 0.26).hands.length, 0);
  p[15].visibility = 0.1;
  assert.equal(filterParticipantHands(hands, [], p, 0.1).hands.length, 0);
});

test('HandLandmarkerの未推論visibility=0でも、体験者に対応する手はカーソル入力へ渡す', () => {
  const hands = [hand(0.3), hand(0.7)];
  hands.forEach(points => points.forEach(point => { point.visibility = 0; point.presence = 0; }));
  const accepted = filterParticipantHands(hands, ['Left', 'Right'], pose(), 0.05);
  assert.equal(accepted.hands.length, 2);
  assert.deepEqual(accepted.labels, ['Left', 'Right']);
  const tracked = createShopHands().update(accepted.hands, 1, 1, true, accepted.labels);
  assert.ok(tracked.primary, 'フィルター後の手からカーソルの操作手を取得できる');
  const cursor = createCursorMotion();
  cursor.set(tracked.primary.pointer, 1, tracked.primary.id);
  assert.ok(cursor.get(1.01), '描画するカーソル位置が返る');
  const background = hand(0.5, 0.05);
  background.forEach(point => { point.visibility = 0; });
  assert.equal(filterParticipantHands([background], ['Left'], pose(), 0.05).hands.length, 0);
});

test('手を横へ向けても、奥行きを含む手幅で体験者の手を除外しない', () => {
  const h = hand(0.3, 0.3, 0.01);
  h[5].z = -0.04; h[17].z = 0.04;
  const result = filterParticipantHands([h], ['Left'], pose(), 0.05);
  assert.equal(result.hands.length, 1);
  assert.equal(result.diagnostics.reason, 'none');
});
test('身体と対応付いた手だけを短時間継続し、継続だけで期限を延長しない', () => {
  const input = createParticipantHands(), p = pose();
  input.update([hand(0.3)], ['Left'], p, 0.05, 1);
  p[15].visibility = p[16].visibility = 0.1;
  const held = input.update([hand(0.34)], ['Left'], p, 0.05, 1.1);
  assert.equal(held.hands.length, 1);
  assert.equal(held.diagnostics.retained, 1);
  assert.equal(input.update([hand(0.36)], ['Left'], p, 0.05, 1.2).hands.length, 1);
  const expired = input.update([hand(0.36)], ['Left'], p, 0.05, 1.3);
  assert.equal(expired.hands.length, 0);
  assert.equal(expired.diagnostics.detected, 1);
  assert.equal(expired.diagnostics.reason, 'wrist-missing');
});
test('新しい背景の手・身体がない時・古い身体では継続ルートへ渡さない', () => {
  const input = createParticipantHands(), p = pose();
  input.update([hand(0.3)], ['Left'], p, 0.05, 1);
  p[15].visibility = p[16].visibility = 0.1;
  assert.equal(input.update([hand(0.8)], ['Left'], p, 0.05, 1.1).hands.length, 0);
  assert.equal(input.update([hand(0.3)], ['Left'], null, 0.05, 1.15).hands.length, 0);
  assert.equal(input.update([hand(0.3)], ['Left'], p, 0.05, 1.2).hands.length, 0);
  const stale = createParticipantHands();
  stale.update([hand(0.3)], ['Left'], pose(), 0.05, 1);
  assert.equal(stale.update([hand(0.3)], ['Left'], pose(), 0.3, 1.1).hands.length, 0);
});

test('送り方向の左右は鏡映表示やHandモデルのラベルではなく身体の手首から決める', () => {
  const result = filterParticipantHands([hand(0.3), hand(0.7)], ['Right', 'Left'], pose(), 0.05);
  assert.deepEqual(result.labels, ['Left', 'Right']);
});
