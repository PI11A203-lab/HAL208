import test from 'node:test';
import assert from 'node:assert/strict';
import { createShopGesture, shopHandSample, createShopHands } from '../project-chrome/js/shop-gesture.js';
const open = (side = 'Left', x = 0.5) => ({ x, y: 0.4, ratio: 1.4, gatherRatio: 1.4, palm: 0.1, side });
const gather = (side = 'Left') => ({ ...open(side), gatherRatio: 0.2 });
const pinch = () => ({ ...open(), ratio: 0.2 });
function arm(g) { g.update(open(), 0); g.update(open(), 0.13); }
function hand(x = 0.4) {
  const p = Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0 }));
  p[0] = { x, y: 0.65, z: 0 };
  p[5].x -= 0.05; p[17].x += 0.05;
  p[4] = { x: x - 0.12, y: 0.45, z: 0 };
  p[8] = { x: x - 0.03, y: 0.3, z: 0 };
  p[12] = { x, y: 0.2, z: 0 }; p[16] = { x: x + 0.03, y: 0.22, z: 0 };
  return p;
}
function gathered(x = 0.4) {
  const p = hand(x); p[12] = { ...p[4], x: p[4].x + 0.01 }; p[16] = { ...p[4], y: p[4].y + 0.01 }; return p;
}
function pinched(x = 0.4) {
  const p = hand(x); p[4] = { ...p[8], x: p[8].x - 0.02 }; return p;
}
for (const [side, event] of [['Left', 'browse-left'], ['Right', 'browse-right']]) {
  test(`${side}の三指を合わせると${event}を一度だけ送り、指を離して再操作できる`, () => {
    const g = createShopGesture(); arm(g);
    assert.equal(g.update(gather(side), 0.2).event, null);
    assert.equal(g.update(gather(side), 0.4).event, event);
    for (let t = 0.5; t < 2; t += 0.1) assert.equal(g.update(gather(side), t).event, null);
    g.update(open(side), 2); g.update(open(side), 2.14);
    g.update(gather(side), 2.2); assert.equal(g.update(gather(side), 2.4).event, event);
  });
}
test('最初から三指を合わせていても発火せず、一度指を離す必要がある', () => {
  const g = createShopGesture();
  for (let t = 0; t < 1; t += 0.1) assert.equal(g.update(gather(), t).event, null);
  g.update(open(), 1); g.update(open(), 1.14); g.update(gather(), 1.2);
  assert.equal(g.update(gather(), 1.4).event, 'browse-left');
});
test('左右不明の手は方向を座標から推測しない', () => {
  const g = createShopGesture(); arm(g);
  assert.equal(g.update(gather(null), 0.2).state, 'side');
  assert.equal(g.update(gather(null), 0.4).event, null);
});
test('短い三指操作と中間距離の揺れでは商品を送らない', () => {
  const g = createShopGesture(); arm(g);
  g.update(gather(), 0.2); g.update(open(), 0.3);
  for (let i = 0; i < 8; i++) assert.equal(g.update({ ...open(), gatherRatio: 0.7 }, 0.4 + i * 0.1).event, null);
});
test('手の移動と角度変更だけでは一切商品を送らない', () => {
  const g = createShopGesture(); arm(g);
  for (let i = 0; i < 12; i++) {
    assert.equal(g.update({ ...open('Left', 0.3 + (i % 4) * 0.08), angle: (i % 3 - 1) * 0.8 }, 0.2 + i * 0.1).event, null);
  }
});
test('親指・人差し指の選択は一度だけ発火し、三指操作とは競合しない', () => {
  const g = createShopGesture(); arm(g);
  g.update(pinch(), 0.2); assert.equal(g.update(pinch(), 0.36).event, 'select');
  assert.equal(g.update(pinch(), 0.6).event, null);
  const h = createShopGesture(); arm(h);
  h.update({ ...gather('Right'), ratio: 0.2 }, 0.2);
  assert.equal(h.update({ ...gather('Right'), ratio: 0.2 }, 0.4).event, 'browse-right');
  assert.equal(h.update(pinch(), 0.6).event, null, '三指をほどく途中にクリックしない');
});
test('検出抜けは保持途中を取消し、長い欠落や無効化の後は解除を待つ', () => {
  const g = createShopGesture(); arm(g);
  g.update(gather(), 0.2); g.update(null, 0.25);
  assert.equal(g.update(gather(), 0.3).event, null);
  assert.equal(g.update(gather(), 0.49).event, 'browse-left');
  for (const stop of [x => x.update(null, 0.5), x => x.update(open(), 0.5, false)]) {
    const h = createShopGesture(); arm(h); stop(h);
    assert.equal(h.update(gather(), 0.7).event, null);
    assert.equal(h.update(gather(), 0.9).event, null);
  }
});
test('時刻巻き戻り・座標飛び・不正値で保持を引き継がない', () => {
  for (const bad of [{ ...open(), x: NaN }, { ...open(), x: 0.95 }, { ...open(), gatherRatio: -1 }]) {
    const g = createShopGesture(); arm(g); g.update(bad, 0.2);
    assert.equal(g.update(gather(), 0.4).event, null);
  }
  const g = createShopGesture(); arm(g); g.update(gather(), 0.2);
  assert.equal(g.update(gather(), 0.1).event, null);
});
test('21点から三指全ての接近を判定し、一つ離れた指では成立しない', () => {
  assert.ok(shopHandSample(gathered()).gatherRatio < 0.55);
  const partial = gathered(); partial[16] = hand()[16];
  assert.ok(shopHandSample(partial).gatherRatio > 0.85);
  assert.ok(shopHandSample(pinched()).ratio < 0.45);
  assert.ok(shopHandSample(pinched()).gatherRatio > 0.85);
  assert.equal(shopHandSample([null]), null);
  assert.equal(shopHandSample(hand(), 0), null);
});
test('三指の奥行きも距離に含め、画面上だけの重なりを接触にしない', () => {
  const p = gathered(); p[12].z = 0.15;
  assert.ok(shopHandSample(p).gatherRatio > 0.85);
});
test('画面の位置に関係なく、左右の手のラベルで送り方向を決める', () => {
  for (const [side, event] of [['Left', 'browse-left'], ['Right', 'browse-right']]) {
    const input = createShopHands();
    input.update([hand(0.75)], 0, 1, true, [side]); input.update([hand(0.75)], 0.15, 1, true, [side]);
    input.update([gathered(0.75)], 0.2, 1, true, [side]);
    assert.equal(input.update([gathered(0.75)], 0.4, 1, true, [side]).events[0]?.event, event);
  }
});
test('検出順が変わっても手のIDと三指の保持を維持する', () => {
  const input = createShopHands();
  const first = input.update([hand(0.25), hand(0.75)], 0, 1, true, ['Left', 'Right']);
  input.update([hand(0.75), hand(0.25)], 0.15, 1, true, ['Right', 'Left']);
  input.update([hand(0.75), gathered(0.25)], 0.2, 1, true, ['Right', 'Left']);
  const result = input.update([gathered(0.25), hand(0.75)], 0.4, 1, true, ['Left', 'Right']);
  assert.equal(result.events[0]?.event, 'browse-left');
  assert.equal(result.events[0]?.id, first.tracks[0].id);
});
test('両手の逆方向同時操作は相殺し、選択操作の二重発火を防ぐ', () => {
  for (const [pose, count] of [[gathered, 0], [pinched, 1]]) {
    const input = createShopHands(), frame = (closed, t) => input.update([closed?pose(0.25):hand(0.25),closed?pose(0.75):hand(0.75)], t, 1, true, ['Left', 'Right']);
    frame(false, 0); frame(false, 0.15); frame(true, 0.2);
    assert.equal(frame(true, 0.4).events.length, count);
  }
});
test('一方を合わせたままでも、もう片方の手で次の操作ができる', () => {
  const input = createShopHands(), frame = (a,b,t) => input.update([a,b],t,1,true,['Left','Right']);
  frame(hand(0.25),hand(0.75),0); frame(hand(0.25),hand(0.75),0.15);
  frame(gathered(0.25),hand(0.75),0.2);
  assert.equal(frame(gathered(0.25),hand(0.75),0.4).events[0]?.event,'browse-left');
  frame(gathered(0.25),gathered(0.75),0.5);
  assert.equal(frame(gathered(0.25),gathered(0.75),0.7).events[0]?.event,'browse-right');
});
test('三指操作中もカーソルは一つの手を維持し、つまむ間は狙いを固定する', () => {
  const input=createShopHands();
  input.update([hand()],0,1,true,['Left']);input.update([hand()],0.15,1,true,['Left']);
  const aimed=input.update([gathered()],0.2,1,true,['Left']).primary;
  const moved=gathered();moved[8].x+=0.15;
  const next=input.update([moved],0.3,1,true,['Left']).primary;
  assert.equal(next.id,aimed.id);assert.deepEqual(next.pointer,aimed.pointer);
});

import { clapTarget, createDoubleClap } from '../project-chrome/js/shop-gesture.js';
test('拍手は選択中に装着、体験中に購入案内を開き、購入中は操作しない', () => {
  assert.equal(clapTarget('shop'), 'shopInstall');
  assert.equal(clapTarget('action'), 'buy');
  assert.equal(clapTarget('purchase:notice'), 'pStart');
  assert.equal(clapTarget('purchase:preview'), 'pConfirm');
  for (const scope of [null, 'intro', 'purchase:qr']) {
    assert.equal(clapTarget(scope), null);
  }
});
test('拍手は両手を離して2回合わせた時だけ発火する', () => {
  const clap = createDoubleClap();
  const sample = (gap, t, scope = 'shop') => clap([0, gap].map(x => ({
    0: { x, y: 0.5 }, 9: { x, y: 0.4 },
  })), t, 1, scope);
  assert.equal(sample(.2, 0), false);
  assert.equal(sample(.05, .1), false);
  assert.equal(sample(.05, .2), false);
  assert.equal(sample(.2, .3), false);
  assert.equal(sample(.05, .4), true);
  assert.equal(sample(.05, .5), false);
  sample(.2, .6); sample(.05, .7);
  sample(.2, .8, 'action');
  assert.equal(sample(.05, .9, 'action'), false);
  sample(.2, 1, 'action');
  assert.equal(sample(.05, 1.2, 'action'), true);
  sample(.2, 2);
  assert.equal(sample(.05, 2.1), false);
});

test('合掌で手の検出が途切れても肩幅と左右の手首から拍手を数える', () => {
  const clap = createDoubleClap();
  const sample = (gap, t, visibility = 1) => clap([], t, 1.6, 'shop', {
    11: { x: .4, y: .4 }, 12: { x: .6, y: .4 },
    15: { x: .5 - gap / 2, y: .5 }, 16: { x: .5 + gap / 2, y: .5, visibility },
  });
  assert.equal(sample(.15, 0), false);
  assert.equal(sample(.05, .12), false);
  assert.equal(sample(.05, .32), false);
  assert.equal(sample(.14, .46), false);
  assert.equal(sample(.05, .56, .1), false);
  assert.equal(sample(.06, .68), true);
  assert.equal(sample(.05, .8), false);
});
