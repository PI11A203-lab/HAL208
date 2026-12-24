import test from 'node:test';
import assert from 'node:assert/strict';
import { createCursorMotion, createInferenceScheduler } from '../project-chrome/js/hand-motion.js';

test('カーソルは検出更新の間も描画ごとに動き、手の切替で速度を引き継がない', () => {
  const cursor = createCursorMotion();
  cursor.set({ x: 0.2, y: 0.4 }, 0, 'left'); cursor.get(0);
  cursor.set({ x: 0.6, y: 0.4 }, 0.05, 'left');
  const a = cursor.get(0.05), b = cursor.get(0.066), c = cursor.get(0.082);
  assert.ok(a.x < b.x && b.x < c.x && c.x < 0.7);
  cursor.set({ x: 0.7, y: 0.5 }, 0.1, 'right');
  const switched = cursor.get(0.12);
  assert.ok(switched.x <= 0.7 && switched.x >= c.x);
});

test('描画頻度が違っても同じ時間ならほぼ同じ位置へ近づく', () => {
  const at = hz => {
    const cursor = createCursorMotion(); cursor.set({ x: 0, y: 0 }, 0); cursor.get(0);
    cursor.set({ x: 1, y: 1 }, 0.1, 'other');
    for (let t = 0.1; t < 0.25; t += 1 / hz) cursor.get(t);
    return cursor.get(0.25).x;
  };
  assert.ok(Math.abs(at(60) - at(120)) < 0.015);
});

test('古い位置では保持クリックを進めず、長く失ったカーソルと予測を消す', () => {
  const cursor = createCursorMotion(); cursor.set({ x: 0.5, y: 0.5 }, 1);
  assert.equal(cursor.fresh(1.1), true);
  assert.equal(cursor.fresh(1.2), false);
  assert.ok(cursor.get(1.2));
  assert.equal(cursor.get(1.4), null);
  cursor.set({ x: 0.1, y: 0.2 }, 2);
  assert.deepEqual(cursor.get(2), { x: 0.1, y: 0.2 });
});

test('1回の描画で1推論だけ選び、同じ映像の再推論を防いで手・身体・顔を順番に処理する', () => {
  const scheduler = createInferenceScheduler(), ready = { hands: true, pose: true, face: true };
  assert.equal(scheduler.next(1, 1, ready), 'hands');
  assert.equal(scheduler.next(1, 1.016, ready), 'pose');
  assert.equal(scheduler.next(1, 1.032, ready), 'face');
  assert.equal(scheduler.next(1, 1.05, ready), null);
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add(scheduler.next(2 + i / 30, 2 + i / 60, ready));
  assert.ok(['hands', 'pose', 'face'].every(job => seen.has(job)));
  scheduler.reset();
  assert.equal(scheduler.next(0, 0, { pose: true }), 'pose');
  assert.equal(scheduler.next(0.01, 0.01, { pose: true }), null);
});
