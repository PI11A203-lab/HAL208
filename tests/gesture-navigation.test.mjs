import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gestureScope, createGestureNavigation } from '../project-chrome/js/gesture-navigation.js';
import { createShopHands } from '../project-chrome/js/shop-gesture.js';
function button(label, click = () => {}) {
  const classes = new Set();
  return { label, disabled: false, hidden: false, classList: { add: x => classes.add(x), remove: x => classes.delete(x) },
    click, classes };
}

test('体験中の購入ボタンは選択対象外で、最初のピンチ対象はBACKになる', () => {
  let buys = 0, backs = 0;
  const buy = button('購入', () => buys++); buy.hidden = true;
  const back = button('BACK', () => backs++), nav = createGestureNavigation();
  nav.sync('action', [buy, back]);
  assert.equal(nav.focused, back); nav.select(buy);
  assert.equal(buys, 0); assert.equal(backs, 1);
});
test('撮影・購入モーダルを背景より優先し、案内・確認・QR・エラーで同じ操作を有効にする', () => {
  for (const purchase of ['notice', 'preview', 'qr', 'error']) {
    assert.equal(gestureScope({ phase: 'action', purchase, settings: true }), `purchase:${purchase}`);
  }
  assert.equal(gestureScope({ phase: 'action' }), 'action');
  assert.equal(gestureScope({ phase: 'select' }), 'shop');
  assert.equal(gestureScope({ phase: 'select', intro: true }), 'intro');
  assert.equal(gestureScope({ phase: 'select', settings: true }), 'settings');
});
test('カウントダウン・処理中・装着中・スタッフ確認・カメラ停止では操作しない', () => {
  for (const state of [{ phase: 'action', purchase: 'countdown' }, { phase: 'action', purchase: 'confirming' },
    { phase: 'equipping' }, { phase: 'action', staff: true }, { phase: 'select', ready: false }]) {
    assert.equal(gestureScope(state), null);
  }
});
test('左右操作で現在画面のボタンを強調し、ピンチはそのボタンを選択する', () => {
  const called = [], a = button('やめる', () => called.push('cancel')), b = button('撮影へ進む', () => called.push('start'));
  const nav = createGestureNavigation(); nav.sync('notice', [a,b]);
  assert.ok(a.classes.has('gesture-focus'));
  nav.move(1); assert.ok(b.classes.has('gesture-focus')); assert.equal(a.classes.size, 0);
  nav.select(a); assert.deepEqual(called, ['start'], '左右で選んだ対象を指先位置で上書きしない');
  nav.move(1); assert.equal(nav.focused, b);
  nav.move(-1); assert.equal(nav.focused, a);
});
test('新しい画面は最初の有効ボタンに移り、背景のボタンへクリックしない', () => {
  let background = 0, done = 0;
  const a = button('背景', () => background++), b = button('終了', () => done++), disabled = button('無効'); disabled.disabled = true;
  const nav = createGestureNavigation(); nav.sync('action', [a]); nav.sync('qr', [disabled,b]);
  nav.select(a); assert.equal(background, 0); assert.equal(done, 1); assert.equal(a.classes.size, 0);
  b.hidden = true; assert.equal(nav.select(), false);
  nav.clear(); assert.equal(b.classes.size, 0);
});
test('左右を使う前は現在画面の指先で狙ったボタンも選択できる', () => {
  let selected = 0; const a = button('A'), b = button('B', () => selected++);
  const nav = createGestureNavigation(); nav.sync('preview', [a,b]);
  nav.select(b); assert.equal(selected, 1); assert.equal(nav.focused, b);
});
function hand(gather = false, pinch = false) {
  const x = 0.4, p = Array.from({ length: 21 }, () => ({ x, y: 0.5 }));
  p[0].y = 0.65; p[5].x -= 0.05; p[17].x += 0.05;
  p[4] = { x: 0.28, y: 0.45 }; p[8] = { x: 0.37, y: 0.3 };
  p[12] = { x, y: 0.2 }; p[16] = { x: 0.43, y: 0.22 };
  if (gather) { p[12] = { x: 0.29, y: 0.45 }; p[16] = { x: 0.28, y: 0.46 }; }
  if (pinch) p[4] = { x: 0.35, y: 0.3 };
  return p;
}
test('写真案内から三指で撮影へ進みピンチで実行し、保持したまま次画面を押さない', () => {
  let starts = 0, confirms = 0;
  const nav = createGestureNavigation(), hands = createShopHands();
  const cancel = button('やめる'), start = button('撮影へ進む', () => starts++), confirm = button('この写真で購入', () => confirms++);
  nav.sync('notice', [cancel,start]);
  const update = (p,t) => {
    const result = hands.update([p],t,1,true,['Right']);
    result.events.forEach(e => { if (e.event === 'browse-right') nav.move(1); else if (e.event === 'select') nav.select(); });
  };
  update(hand(),0); update(hand(),0.15); update(hand(true),0.2); update(hand(true),0.4);
  assert.equal(nav.focused,start);
  update(hand(),0.5); update(hand(),0.65); update(hand(false,true),0.7); update(hand(false,true),0.9);
  assert.equal(starts,1);
  nav.sync('preview',[confirm]); update(hand(false,true),1); update(hand(false,true),1.2);
  assert.equal(confirms,0);
  update(hand(),1.3); update(hand(),1.45); update(hand(false,true),1.5); update(hand(false,true),1.7);
  assert.equal(confirms,1);
});
test('メインの単独撮影ボタンを削除し、購入側の撮影・撮り直しを残す', async () => {
  const html = await readFile(new URL('../project-chrome/index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/id="capture"/);
  for (const id of ['pStart','pConfirm']) assert.ok(html.includes(`id="${id}"`));
  for (const id of ['pRetake','pDone','pNoticeCancel','pPreviewCancel']) assert.ok(!html.includes(`id="${id}"`));
});
