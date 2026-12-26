import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { ReceiptStore, LIMITS, REQUEST_BUDGET } from '../cloudflare/worker.mjs';
import { registerReceipt, cancelReceipt } from '../project-chrome/js/receipt-client.js';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const BASE = 'https://preview.example.com';
const ID = 'abcdefghijklmnop123456';
function setup() {
  let time = 1000, queue = Promise.resolve(), alarm = null, inTransaction = false;
  const data = new Map();
  const storage = {
    async get(key) { return Array.isArray(key) ? new Map(key.filter(k => data.has(k)).map(k => [k, structuredClone(data.get(k))])) : structuredClone(data.get(key)); },
    async put(entries) { assert.ok(Object.keys(entries).length <= 128); Object.entries(entries).forEach(([k, v]) => data.set(k, structuredClone(v))); },
    async delete(key) { for (const k of Array.isArray(key) ? key : [key]) data.delete(k); },
    async setAlarm(at) { alarm = at; },
    async deleteAlarm() { alarm = null; },
    async deleteAll() { assert.equal(inTransaction, false, 'deleteAllはtransaction外で呼ぶ'); data.clear(); alarm = null; },
    async transaction(fn) {
      const previous = structuredClone(data), previousAlarm = alarm;
      inTransaction = true;
      try { return await fn(storage); } catch (error) { data.clear(); previous.forEach((v, k) => data.set(k, v)); alarm = previousAlarm; throw error; }
      finally { inTransaction = false; }
    },
  };
  const state = { storage, blockConcurrencyWhile(fn) { const run = queue.then(fn); queue = run.catch(() => {}); return run; } };
  const room = new ReceiptStore(state); room.now = () => time;
  const budgetData = new Map(); let budgetQueue = Promise.resolve();
  const budget = new ReceiptStore({ storage: {
    async get(key) { return structuredClone(budgetData.get(key)); },
    async put(entries) { Object.entries(entries).forEach(([k, v]) => budgetData.set(k, structuredClone(v))); },
    async setAlarm() {},
  }, blockConcurrencyWhile(fn) { const run = budgetQueue.then(fn); budgetQueue = run.catch(() => {}); return run; } });
  budget.now = () => time;
  const allow = { limit: async () => ({ success: true }) };
  const env = { RECEIPTS: { idFromName: name => name, get: name => name === 'receipt-rate-v1' ? budget : room }, ASSETS: { fetch: async () => new Response('APP') },
    RECEIPT_WRITES: allow, RECEIPT_READS: allow };
  const fetchImpl = (url, init = {}) => worker.fetch(new Request(new URL(url, BASE), { ...init, headers: { Origin: BASE, ...init.headers } }), env);
  const upload = (id = ID, bytes = PNG) => fetchImpl('/api/receipts', { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Receipt-Request': id }, body: bytes });
  return { fetchImpl, upload, room, data, env, get alarm() { return alarm; }, setTime: value => { time = value; } };
}

test('既存の購入クライアントで登録→受取ページ→PNG取得→取消が動く', async () => {
  const app = setup();
  const receipt = await registerReceipt(new Blob([PNG], { type: 'image/png' }), { fetchImpl: app.fetchImpl, requestId: ID });
  assert.match(receipt.token, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(receipt.url, `${BASE}/r/${receipt.token}`);
  const page = await app.fetchImpl(receipt.url);
  assert.match(await page.text(), /画像を保存/);
  assert.equal(page.headers.get('Cache-Control'), 'no-store');
  const image = await app.fetchImpl(`${receipt.url}/receipt.png`);
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), PNG);
  const head = await app.fetchImpl(`${receipt.url}/receipt.png`, { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal(await cancelReceipt(ID, { fetchImpl: app.fetchImpl }), true);
  assert.equal((await app.fetchImpl(receipt.url)).status, 404);
});

test('取消が登録より先でも、後着の写真を保存しない', async () => {
  const app = setup();
  await cancelReceipt(ID, { fetchImpl: app.fetchImpl });
  assert.equal((await app.upload()).status, 409);
  assert.equal([...app.data.keys()].filter(k => k.includes(':')).length, 0);
});

test('10分の期限を超えたら取得不可になり、alarmで全データを解放する', async () => {
  const app = setup(), receipt = await (await app.upload()).json();
  assert.equal(app.alarm, 1000 + LIMITS.ttl);
  app.setTime(receipt.expiresAt);
  await app.room.alarm(); await app.room.alarm();
  assert.equal(app.data.size, 0); assert.equal(app.alarm, null);
  assert.equal((await app.fetchImpl(receipt.url)).status, 404);
});

test('大きいPNGを分割して往復でき、31枚目では最古だけを削除する', async () => {
  const app = setup(), png = new Uint8Array(LIMITS.chunk * 2 + 7); png.set(PNG);
  const first = await (await app.upload(ID, png)).json();
  assert.deepEqual(new Uint8Array(await (await app.fetchImpl(`${first.url}/receipt.png`)).arrayBuffer()), png);
  let last;
  for (let i = 0; i < 30; i++) {
    app.setTime(1000 + Math.floor(i / 10) * REQUEST_BUDGET.window);
    last = await (await app.upload(`request-for-item-${i}`)).json();
  }
  assert.equal((await app.fetchImpl(first.url)).status, 404);
  assert.equal((await app.fetchImpl(last.url)).status, 200);
  assert.equal(app.data.get('items').length, 30);
});

test('別Origin、不正ID、PNG以外、上限超過、未対応メソッドを拒否する', async () => {
  const app = setup();
  for (const [extra, status] of [[{ Origin: 'https://other.example.com' }, 403], [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
    [{ 'X-Receipt-Request': '../bad' }, 400], [{ 'Content-Type': 'text/plain' }, 415], [{ 'Content-Length': String(LIMITS.maxBytes + 1) }, 413]]) {
    const response = await app.fetchImpl('/api/receipts', { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Receipt-Request': ID, ...extra }, body: PNG });
    assert.equal(response.status, status);
  }
  assert.equal((await app.upload(ID, new Uint8Array(12))).status, 400);
  assert.equal((await app.fetchImpl('/api/receipts')).status, 405);
  assert.equal((await app.fetchImpl('/r/not-a-token')).status, 404);
  assert.equal(await (await app.fetchImpl('/')).text(), 'APP');
});

test('Content-Lengthなしの送信でも実データ量で上限を守る', async () => {
  const app = setup();
  const response = await app.upload(ID, new Uint8Array(LIMITS.maxBytes + 1));
  assert.equal(response.status, 413);
  assert.equal(app.data.size, 0);
});

test('リクエスト制限はPNG本文の読み取り前に働き、取消の枠は登録と分かれる', async () => {
  const app = setup(), seen = [];
  app.env.RECEIPT_WRITES = { async limit({ key }) { seen.push(key); return { success: key.includes(':cancel:') }; } };
  const response = await app.upload();
  assert.equal(response.status, 429); assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(app.data.size, 0);
  assert.equal(await cancelReceipt(ID, { fetchImpl: app.fetchImpl }), true);
  assert.notEqual(seen[0], seen[1]);
});

test('同一Originを必須にし、制限設定なしなら保存せず安全側へ止める', async () => {
  const app = setup();
  const missingOrigin = await worker.fetch(new Request(BASE + '/api/receipts', {
    method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Receipt-Request': ID }, body: PNG,
  }), app.env);
  assert.equal(missingOrigin.status, 403);
  delete app.env.RECEIPT_WRITES;
  assert.equal((await app.upload()).status, 503); assert.equal(app.data.size, 0);
});

test('秘密の環境値・例外詳細を返さず、受取画面とエラーも埋め込みを拒否する', async () => {
  const app = setup(), secret = 'test-only-private-value';
  app.env.PRIVATE_VALUE = secret;
  const info = await app.fetchImpl('/api/server-info');
  assert.doesNotMatch(await info.text(), new RegExp(secret));
  const receipt = await (await app.upload()).json();
  for (const url of [receipt.url, BASE + '/r/bad']) {
    const response = await app.fetchImpl(url);
    assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
    assert.match(response.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
    assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  }
  app.env.RECEIPT_READS = { limit() { throw new Error(secret); } };
  const failure = await app.fetchImpl(receipt.url);
  assert.equal(failure.status, 500); assert.doesNotMatch(await failure.text(), new RegExp(secret));
});

test('エッジ制限が許可しても全拠点共通の予算で止め、1分後に回復する', async () => {
  const app = setup();
  for (let i = 0; i < REQUEST_BUDGET.upload; i++) assert.equal((await app.upload(ID, new Uint8Array(9))).status, 400);
  const blocked = await app.upload();
  assert.equal(blocked.status, 429); assert.equal(blocked.headers.get('Retry-After'), '60');
  assert.equal(app.data.size, 0);
  assert.equal(await cancelReceipt(ID, { fetchImpl: app.fetchImpl }), true, '取消は別枠');
  app.setTime(1000 + REQUEST_BUDGET.window);
  assert.equal((await app.upload('new-request-after-window')).status, 201);
});
