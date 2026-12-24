import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isFiniteNumber, isFinitePoint, landmarkToPixel, pixelToScene,
  trackState, armAge, segment, shoulderWidth, clampZStep, gateZByVis, reprojectXY,
  cross, normalize, handOrientation, createPointMotion, TRACK_SEC, HOLD_SEC,
} from '../project-chrome/js/arm-tracking.js';

test('isFiniteNumber はNaN・Infinity・非数を弾く', () => {
  assert.equal(isFiniteNumber(0), true);
  assert.equal(isFiniteNumber(-3.5), true);
  assert.equal(isFiniteNumber(NaN), false);
  assert.equal(isFiniteNumber(Infinity), false);
  assert.equal(isFiniteNumber('1'), false);
  assert.equal(isFiniteNumber(undefined), false);
});

test('isFinitePoint は全成分が有限なときだけtrue', () => {
  assert.equal(isFinitePoint({ x: 1, y: 2, z: 3 }), true);
  assert.equal(isFinitePoint({ x: 1, y: NaN, z: 3 }), false);
  assert.equal(isFinitePoint({ x: 1, y: 2, z: Infinity }), false);
  assert.equal(isFinitePoint(null), false);
  assert.equal(isFinitePoint({ x: 1, y: 2 }), false);
});

test('landmarkToPixel は正規化点をW/Hでスケールする（W/Hの違いが反映される）', () => {
  const q = { x: 0.5, y: 0.25, z: 0.1 };
  const a = landmarkToPixel(q, 1280, 720);
  assert.equal(a.x, 640);
  assert.equal(a.y, 180);
  assert.ok(Math.abs(a.z - 128) < 1e-9); // z=q.z*W
  // W/Hが変われば結果も変わる
  const b = landmarkToPixel(q, 640, 480);
  assert.equal(b.x, 320);
  assert.equal(b.y, 120);
  assert.ok(Math.abs(b.z - 64) < 1e-9);
});

test('landmarkToPixel はz欠落を0扱いにする', () => {
  const a = landmarkToPixel({ x: 0.1, y: 0.2 }, 1000, 1000);
  assert.equal(a.z, 0);
});

test('pixelToScene はy軸を上向きに反転し、zにdepthを掛ける', () => {
  const s = pixelToScene({ x: 100, y: 200, z: 50 }, 720, 0.6);
  assert.equal(s.x, 100);
  assert.equal(s.y, 520);          // H - y = 720 - 200
  assert.ok(Math.abs(s.z - (-30)) < 1e-9); // -z*depth = -50*0.6
});

test('trackState は0.1秒未満tracking・0.6秒未満holding・以降lost（境界）', () => {
  assert.equal(trackState(0), 'tracking');
  assert.equal(trackState(0.05), 'tracking');
  assert.equal(trackState(TRACK_SEC), 'holding');   // ちょうど0.1はholding側
  assert.equal(trackState(0.3), 'holding');
  assert.equal(trackState(HOLD_SEC), 'lost');       // ちょうど0.6はlost側
  assert.equal(trackState(1.0), 'lost');
});

test('trackState は非有限・負値を安全側（lost）に倒す', () => {
  assert.equal(trackState(NaN), 'lost');
  assert.equal(trackState(-1), 'lost');
});

test('armAge は3点のうち最も古い点の経過時間を返す', () => {
  const now = 10;
  const lastSeen = { 11: 9.95, 13: 9.5, 15: 9.98 }; // 肘(13)が最も古い
  const age = armAge([11, 13, 15], lastSeen, now);
  assert.ok(Math.abs(age - 0.5) < 1e-9);
});

test('armAge は未観測（欠落）の点を大きな経過時間として扱う', () => {
  const age = armAge([11, 13, 15], { 11: 10, 13: 10 }, 10); // 15が欠落
  assert.ok(age === Infinity);
});

test('segment は中心・長さ・単位方向を求める', () => {
  const s = segment({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 });
  assert.deepEqual(s.center, { x: 1.5, y: 2, z: 0 });
  assert.ok(Math.abs(s.len - 5) < 1e-9);
  assert.ok(Math.abs(Math.hypot(s.dir.x, s.dir.y, s.dir.z) - 1) < 1e-9);
});

test('segment は同一点（ゼロ長）でdir=nullを返す（Quaternion生成を避ける）', () => {
  const s = segment({ x: 2, y: 2, z: 2 }, { x: 2, y: 2, z: 2 });
  assert.equal(s.len, 0);
  assert.equal(s.dir, null);
  assert.deepEqual(s.center, { x: 2, y: 2, z: 2 });
});

test('segment は非有限点でnullを返す', () => {
  assert.equal(segment({ x: NaN, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }), null);
  assert.equal(segment({ x: 0, y: 0, z: 0 }, { x: Infinity, y: 1, z: 1 }), null);
});

test('clampZStep は変化量をmaxDeltaに制限する（跳ね抑制）', () => {
  assert.equal(clampZStep(100, 150, 20), 120);   // +50 を +20 に制限
  assert.equal(clampZStep(100, 50, 20), 80);     // -50 を -20 に制限
  assert.equal(clampZStep(100, 110, 20), 110);   // 制限内はそのまま
});

test('clampZStep は初回（prevZ非有限）と異常新値を安全に扱う', () => {
  assert.equal(clampZStep(NaN, 300, 20), 300);        // 初回はnewZ採用
  assert.equal(clampZStep(Infinity, 300, 20), 300);
  assert.equal(clampZStep(100, NaN, 20), 100);        // 異常新値は前回保持
  assert.equal(clampZStep(100, Infinity, 20), 100);
});

test('clampZStep は maxDelta<=0 で制限しない', () => {
  assert.equal(clampZStep(100, 999, 0), 999);
  assert.equal(clampZStep(100, 999, -5), 999);
});

test('gateZByVis は vis が閾値未満のときzを凍結し、以上のとき更新する', () => {
  // 実測の荒ぶり：vis0.53の手首が大きく飛ぶ → 凍結して前回値を保持
  assert.equal(gateZByVis(100, 250, 0.53, 0.7), 100);  // vis<0.7 → 凍結
  assert.equal(gateZByVis(100, 250, 0.65, 0.7), 100);  // 飛びの帯(0.65)も凍結
  assert.equal(gateZByVis(100, 250, 0.7, 0.7), 250);   // ちょうど閾値は更新側
  assert.equal(gateZByVis(100, 250, 0.95, 0.7), 250);  // 高信頼 → 更新
});

test('gateZByVis は初回（prevZ非有限）は保持すべき値がないので newZ を通す', () => {
  assert.equal(gateZByVis(NaN, 250, 0.1, 0.7), 250);       // 低visでも初回は通す
  assert.equal(gateZByVis(Infinity, 250, 0.1, 0.7), 250);
});

test('gateZByVis は異常値（newZ・vis非有限）を安全側に倒す', () => {
  assert.equal(gateZByVis(100, NaN, 0.9, 0.7), 100);       // 異常な新値は前回保持
  assert.equal(gateZByVis(100, Infinity, 0.9, 0.7), 100);
  assert.equal(gateZByVis(100, 250, NaN, 0.7), 100);       // visが読めない点も信用せず凍結
});

test('reprojectXY は z=0 の点を動かさない（z=0平面は正射影と一致）', () => {
  const r = reprojectXY(1000, 300, 0, 640, 360, 1800);
  assert.ok(Math.abs(r.x - 1000) < 1e-9 && Math.abs(r.y - 300) < 1e-9);
});

test('reprojectXY は補正後に投影するとz付きでも映像ピクセルへ戻る（ずれ解消）', () => {
  // レビュアー例：1280x720, camDist=1800, x=1000, シーンZ=192 → 補正なしでは投影後~1043pxにずれる。
  const cx = 640, camDist = 1800, zScene = 192, xPx = 1000;
  const corr = reprojectXY(xPx, 360, zScene, cx, 360, camDist);
  // 補正後のシーンxを透視投影（中心基準で camDist/(camDist-zScene)倍）すると元のxPxに戻る。
  const projected = cx + (corr.x - cx) * (camDist / (camDist - zScene));
  assert.ok(Math.abs(projected - xPx) < 1e-6, `投影後=${projected} 期待=${xPx}`);
});

test('reprojectXY は手前(z>0)で中心から外へ、奥(z<0)で内へオフセットを縮める', () => {
  const cx = 640, camDist = 1800, xPx = 1000; // 中心より右
  const near = reprojectXY(xPx, 0, 300, cx, 0, camDist).x;  // z>0：シーンxは中心寄り（投影で外へ戻る）
  const far = reprojectXY(xPx, 0, -300, cx, 0, camDist).x;  // z<0：シーンxは外寄り（投影で内へ戻る）
  assert.ok(near < xPx, 'z>0 はシーンxを中心側へ縮める');
  assert.ok(far > xPx, 'z<0 はシーンxを外側へ広げる');
});

test('reprojectXY は異常値（camDist非有限/0以下・カメラ面より手前）を素通し', () => {
  assert.deepEqual(reprojectXY(1000, 300, 100, 640, 360, NaN), { x: 1000, y: 300 });
  assert.deepEqual(reprojectXY(1000, 300, 100, 640, 360, 0), { x: 1000, y: 300 });
  // zScene >= camDist：カメラ面以遠（denom<=0）は補正不能 → 素通し
  assert.deepEqual(reprojectXY(1000, 300, 1800, 640, 360, 1800), { x: 1000, y: 300 });
  assert.deepEqual(reprojectXY(1000, 300, 2000, 640, 360, 1800), { x: 1000, y: 300 });
});

test('cross は外積を正しく計算する', () => {
  assert.deepEqual(cross({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }), { x: 0, y: 0, z: 1 });
  assert.deepEqual(cross({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }), { x: 1, y: 0, z: 0 });
});

test('normalize は単位ベクトルを返し、ゼロ長・非有限でnull', () => {
  const n = normalize({ x: 3, y: 4, z: 0 });
  assert.ok(Math.abs(n.x - 0.6) < 1e-9 && Math.abs(n.y - 0.8) < 1e-9);
  assert.equal(normalize({ x: 0, y: 0, z: 0 }), null);
  assert.equal(normalize({ x: NaN, y: 1, z: 1 }), null);
});

test('handOrientation は手の向き(forward)と法線(normal)を直交して返す', () => {
  // 手首を原点、人差し指=+x+y方向、小指=-x+y方向（手は+y方向を指す、手のひらは平面上）
  const ho = handOrientation(
    { x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 0 }, { x: -1, y: 2, z: 0 });
  assert.ok(ho !== null);
  // forward は中点方向 (0,2,0) → +y
  assert.ok(Math.abs(ho.forward.x) < 1e-9 && Math.abs(ho.forward.y - 1) < 1e-9);
  // normal は手のひら平面(xy)に垂直 → ±z
  assert.ok(Math.abs(Math.abs(ho.normal.z) - 1) < 1e-9);
  // forward と normal は直交
  const dot = ho.forward.x * ho.normal.x + ho.forward.y * ho.normal.y + ho.forward.z * ho.normal.z;
  assert.ok(Math.abs(dot) < 1e-9);
});

test('handOrientation は非有限・退化（指が重なる）でnullを返す', () => {
  assert.equal(handOrientation({ x: NaN, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { x: -1, y: 1, z: 0 }), null);
  // index と pinky が手首と一直線（外積ゼロ）→ 法線が作れずnull
  assert.equal(handOrientation({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 2, z: 0 }), null);
});

test('shoulderWidth は両肩距離を下限クランプして返す', () => {
  const w = shoulderWidth({ x: 0, y: 0, z: 0 }, { x: 300, y: 0, z: 5 }, 1280, 100);
  assert.ok(Math.abs(w - 300) < 1e-9); // x/y平面距離=300、下限128を上回る
});

test('shoulderWidth は下限（画面幅の10%）を適用する', () => {
  const w = shoulderWidth({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, 1280, 500);
  assert.ok(Math.abs(w - 128) < 1e-9); // 距離10 < 下限128 → 128
});

test('shoulderWidth は異常値（画面幅超・非有限・ゼロ）で前回値を保持する', () => {
  assert.equal(shoulderWidth({ x: 0, y: 0, z: 0 }, { x: 5000, y: 0, z: 0 }, 1280, 777), 777); // 幅超
  assert.equal(shoulderWidth({ x: NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 1280, 777), 777);  // 非有限
  assert.equal(shoulderWidth({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1280, 777), 777);    // ゼロ距離
});

test('左右の腕で同じ計算が成り立つ（左11/13/15・右12/14/16）', () => {
  const left = armAge([11, 13, 15], { 11: 5, 13: 5, 15: 5 }, 5.05);
  const right = armAge([12, 14, 16], { 12: 5, 14: 5, 16: 5 }, 5.05);
  assert.ok(Math.abs(left - right) < 1e-9);
  assert.equal(trackState(left), 'tracking');
});

test('再取得：lost後に新しいlastSeenが来ればtrackingへ戻る', () => {
  const idsAge = (seen, now) => trackState(armAge([11, 13, 15], { 11: seen, 13: seen, 15: seen }, now));
  assert.equal(idsAge(0, 1.0), 'lost');     // 1秒経過 → lost
  assert.equal(idsAge(1.0, 1.02), 'tracking'); // 再取得直後 → tracking
});


test('描画点は推論の間にも移動し、次の位置へ瞬間移動しない', () => {
  const motion = createPointMotion();
  motion.push({ x: 0, y: 0, z: 0 }, 0);
  motion.push({ x: 20, y: 10, z: 5 }, 0.05);
  const first = { ...motion.sample(0.05, 2) };
  const between = { ...motion.sample(0.066, 2) };
  assert.ok(first.x > 0 && first.x < 20);
  assert.ok(between.x > first.x && between.x <= 22);
  assert.ok(between.y > first.y);
});

test('描画の減衰は30・60・120fpsで同じ経過時間なら一致する', () => {
  const positions = [30, 60, 120].map(fps => {
    const motion = createPointMotion();
    motion.push({ x: 0, y: 0, z: 0 }, 0);
    motion.push({ x: 20, y: 10, z: 5 }, 0.01);
    for (let frame = 1; frame <= fps / 10; frame++) motion.sample(frame / fps);
    return { ...motion.sample(0.1) };
  });
  for (const p of positions) assert.ok(Math.abs(p.x - positions[0].x) < 1e-9);
});

test('先読み距離を制限し、追跡が途切れたら最後の点へ収束する', () => {
  const motion = createPointMotion();
  motion.push({ x: 0, y: 0, z: 0 }, 0);
  motion.push({ x: 1000, y: 0, z: 0 }, 0.02);
  for (let i = 2; i <= 20; i++) {
    const p = motion.sample(i / 100, 3);
    assert.ok(p.x <= 1003);
  }
  assert.ok(Math.abs(motion.sample(0.3, 3).x - 1000) < 0.01);
});

test('再検出と時計の巻戻しでは古い位置から滑らず、新しい点に合わせる', () => {
  const motion = createPointMotion();
  motion.push({ x: 1, y: 2, z: 3 }, 1);
  motion.push({ x: 80, y: 90, z: 100 }, 1.4);
  assert.deepEqual(motion.sample(1.4, 3), { x: 80, y: 90, z: 100 });
  motion.push({ x: 5, y: 6, z: 7 }, 0);
  assert.deepEqual(motion.sample(0, 3), { x: 5, y: 6, z: 7 });
  motion.push({ x: NaN, y: 0, z: 0 }, 0.1);
  assert.deepEqual(motion.sample(0.1, 3), { x: 5, y: 6, z: 7 });
  assert.equal(motion.sample(NaN), null);
});


const { torsoSurface, torsoIndices } = await import('../project-chrome/js/body-occlusion.js');
function torsoPoints() {
  return Object.fromEntries([[11, 100, 100], [12, 300, 100], [23, 120, 400], [24, 280, 400]]
    .map(([id, x, y]) => [id, { p: { x, y, z: 0 }, vis: 0.9, lastSeen: 1 }]));
}
test('胴体深度面は輪郭の内側に収まり、中央が手前へ膨らむ', () => {
  const surface = torsoSurface(torsoPoints(), 1, 640);
  assert.equal(surface.length, 25);
  assert.ok(surface.every(p => p.x > 100 && p.x < 300 && p.y > 100 && p.y <= 400));
  assert.ok(surface[2].z < surface[0].z);
  const indices = torsoIndices();
  assert.equal(indices.length, 96);
  assert.ok(indices.every(i => i >= 0 && i < surface.length));
});
test('古い・低信頼・欠落・退化した胴体では腕を隠さない', () => {
  assert.equal(torsoSurface(torsoPoints(), 1.3, 640), null);
  assert.equal(torsoSurface(torsoPoints(), 0.5, 640), null);
  const low = torsoPoints(); low[23].vis = 0.5;
  assert.equal(torsoSurface(low, 1, 640), null);
  delete low[23]; assert.equal(torsoSurface(low, 1, 640), null);
  const thin = torsoPoints(); thin[12].p.x = 105;
  assert.equal(torsoSurface(thin, 1, 640), null);
});


const { createHandRecovery } = await import('../project-chrome/js/hand-recovery.js');
test('見失った指は手首と一緒に移動し、徐々に待機姿勢へ戻る（能力は発火しない）', () => {
  const recovery = createHandRecovery();
  const points = Array.from({ length: 21 }, (_, i) => [i * 0.1, 105 + i, 0]);
  points[0] = [0, 100, 0];
  const tracked = recovery.update(points, [0, 0, 0], [0, 100, 0], 1, 1);
  assert.equal(tracked.tracked, true);
  const held = recovery.update(null, [30, 0, 0], [30, 100, 0], 1.28, 1);
  assert.equal(held.tracked, false);
  assert.deepEqual(held.points[0], [30, 100, 0]);
  assert.ok(held.points.flat().every(Number.isFinite));
  let rest;
  for (let t = 1.30; t < 2; t += 0.02) rest = recovery.update(null, [30, 0, 0], [30, 100, 0], t, 1);
  assert.ok(rest.points[12][1] > held.points[12][1], '曲げた指がなめらかに伸びる');
  recovery.reset();
  assert.equal(recovery.update(null, [0, 0, 0], [0, 100, 0], 2, 1), null);
});
test('手の再認識は直前の表示から補間し、異常な座標は表示しない', () => {
  const recovery = createHandRecovery();
  const a = Array.from({ length: 21 }, (_, i) => [i, 100 + i, 0]);
  recovery.update(a, [0, 0, 0], [0, 100, 0], 1, 1);
  const b = a.map(p => [p[0] + 40, p[1], p[2]]);
  const returned = recovery.update(b, [0, 0, 0], [0, 100, 0], 1.016, 1.016);
  assert.ok(returned.points[8][0] > a[8][0] && returned.points[8][0] < b[8][0]);
  assert.equal(recovery.update(a, [NaN, 0, 0], [0, 100, 0], 2, 2), null);
});
