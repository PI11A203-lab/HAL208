import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { ReceiptStore, LIMITS } from '../cloudflare/worker.mjs';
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
  const env = { RECEIPTS: { idFromName: name => name, get: () => room }, ASSETS: { fetch: async () => new Response('APP') } };
  const fetchImpl = (url, init) => worker.fetch(new Request(new URL(url, BASE), init), env);
  const upload = (id = ID, bytes = PNG) => fetchImpl('/api/receipts', { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Receipt-Request': id }, body: bytes });
  return { fetchImpl, upload, room, data, get alarm() { return alarm; }, setTime: value => { time = value; } };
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
  for (let i = 0; i < 30; i++) last = await (await app.upload(`request-for-item-${i}`)).json();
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
