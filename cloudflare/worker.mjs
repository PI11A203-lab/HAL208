import { receiptPage } from '../project-chrome/js/receipt-page.js';

export const LIMITS = { ttl: 600000, maxItems: 30, maxBytes: 8 * 1024 * 1024, chunk: 65536 };
export const REQUEST_BUDGET = { upload: 12, cancel: 30, read: 120, window: 60000 };
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };
const reply = (body, status = 200, extra = {}) => new Response(body, { status, headers: { ...headers, ...extra } });
const json = (body, status = 200, extra = {}) => reply(JSON.stringify(body), status, { 'Content-Type': 'application/json', ...extra });
const newToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const keys = item => Array.from({ length: item.chunks }, (_, i) => `${item.token}:${i}`);

async function readPng(request) {
  if (Number(request.headers.get('Content-Length')) > LIMITS.maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LIMITS.maxBytes) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const png = new Uint8Array(size); let offset = 0;
  for (const part of chunks) { png.set(part, offset); offset += part.length; }
  return png;
}

// 1プレビューに1つのSQLite-backed DO。最大30枚、10分の期限、取消の先着も保持する。
export class ReceiptStore {
  constructor(state) { this.state = state; this.now = Date.now; }

  // 別のDOインスタンスに小さな共通カウンターだけを保存する。写真やIPは保存しない。
  // エッジの近似制限を抜けても、全拠点からこの1か所へ集約して本文受信前に止める。
  async limit(kind) {
    if (!['upload', 'cancel', 'read'].includes(kind)) return reply('Bad Request', 400);
    return this.state.blockConcurrencyWhile(async () => {
      const now = this.now(), storage = this.state.storage;
      let budget = await storage.get('budget');
      if (!budget || budget.until <= now) budget = { until: now + REQUEST_BUDGET.window, upload: 0, cancel: 0, read: 0 };
      if (budget[kind] >= REQUEST_BUDGET[kind]) return json({ error: 'リクエストが多すぎます。少し待ってから再試行してください。' }, 429,
        { 'Retry-After': String(Math.max(1, Math.ceil((budget.until - now) / 1000))) });
      budget[kind]++;
      await storage.put({ budget });
      await storage.setAlarm(budget.until);
      return reply(null, 204);
    });
  }

  async sweep(storage, now) {
    const previous = await storage.get('items') ?? [];
    const items = [];
    for (const item of previous) {
      if (item.expiresAt <= now) await storage.delete(keys(item));
      else items.push(item);
    }
    const cancelled = (await storage.get('cancelled') ?? []).filter(x => x.until > now);
    return { items, cancelled };
  }

  async save(storage, { items, cancelled }) {
    this.empty = !items.length && !cancelled.length;
    if (this.empty) { await storage.delete(['items', 'cancelled']); await storage.deleteAlarm(); return; }
    await storage.put({ items, cancelled });
    await storage.setAlarm(Math.min(...items.map(x => x.expiresAt), ...cancelled.map(x => x.until)));
  }

  async fetch(request) {
    // 外部へこの経路は公開しない。Workerが専用のDOへ送るリクエストのみ。
    const incoming = new URL(request.url);
    if (incoming.pathname === '/internal/limit') return this.limit(incoming.searchParams.get('kind'));
    // 本文受信を待つ前に取消が届いても、DOのトランザクションで後着登録を拒否する。
    const png = request.method === 'POST' ? await readPng(request) : null;
    if (request.method === 'POST' && png === null) return reply('Request Too Large', 413);
    return this.state.blockConcurrencyWhile(async () => {
      const response = await this.state.storage.transaction(async storage => {
      const now = this.now(), data = await this.sweep(storage, now);
      const requestId = request.headers.get('X-Receipt-Request');
      const url = new URL(request.url);
      if (request.method === 'DELETE') {
        for (const item of data.items.filter(x => x.requestId === requestId)) await storage.delete(keys(item));
        data.items = data.items.filter(x => x.requestId !== requestId);
        data.cancelled = [...data.cancelled.filter(x => x.id !== requestId), { id: requestId, until: now + LIMITS.ttl }].slice(-120);
        await this.save(storage, data);
        return json({ ok: true });
      }
      if (request.method === 'POST') {
        if (png.length <= 8 || !MAGIC.every((n, i) => png[i] === n)) return reply('PNG only', 400);
        if (data.cancelled.some(x => x.id === requestId)) return json({ error: '購入が取り消されたため保存しませんでした。' }, 409);
        while (data.items.length >= LIMITS.maxItems) await storage.delete(keys(data.items.shift()));
        let token = newToken();
        while (data.items.some(x => x.token === token)) token = newToken();
        const item = { token, requestId, expiresAt: now + LIMITS.ttl, chunks: Math.ceil(png.length / LIMITS.chunk) };
        const parts = Object.fromEntries(keys(item).map((key, i) => [key, png.slice(i * LIMITS.chunk, (i + 1) * LIMITS.chunk)]));
        await storage.put(parts);
        data.items.push(item); await this.save(storage, data);
        return json({ token, expiresAt: item.expiresAt, url: `${url.origin}/r/${token}` }, 201);
      }
      const match = url.pathname.match(/^\/r\/([A-Za-z0-9_-]{22})(\/receipt\.png)?$/);
      const item = match && data.items.find(x => x.token === match[1]);
      await this.save(storage, data);
      if (!item) return reply('受取期限が過ぎたか、レシートが見つかりません。', 404);
      if (!match[2]) return reply(request.method === 'HEAD' ? null : receiptPage(item.token, item.expiresAt), 200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      const imageHeaders = { 'Content-Type': 'image/png', 'Content-Disposition': 'inline; filename="project-chrome-receipt.png"' };
      if (request.method === 'HEAD') return reply(null, 200, imageHeaders);
      const chunks = await storage.get(keys(item));
      if (chunks.size !== item.chunks) return reply('レシートが見つかりません。', 404);
      return reply(new Blob(keys(item).map(key => chunks.get(key)), { type: 'image/png' }), 200, imageHeaders);
      });
      if (this.empty) await this.state.storage.deleteAll();
      return response;
    });
  }

  async alarm() {
    await this.state.blockConcurrencyWhile(async () => {
      await this.state.storage.transaction(async storage => {
        await this.save(storage, await this.sweep(storage, this.now()));
      });
      if (this.empty) await this.state.storage.deleteAll();
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/server-info') return json({ receipts: Boolean(env.RECEIPTS), lan: url.origin });
    const api = url.pathname === '/api/receipts';
    if (!api && !url.pathname.startsWith('/r/')) return env.ASSETS.fetch(request);
    if (api) {
      if (!['POST', 'DELETE'].includes(request.method)) return reply('Method Not Allowed', 405);
      if (request.headers.get('Origin') !== url.origin ||
          request.headers.get('Sec-Fetch-Site') === 'cross-site') return reply('Forbidden', 403);
      if (!REQUEST_ID.test(request.headers.get('X-Receipt-Request') ?? '')) return reply('Bad Request', 400);
      if (request.method === 'POST' && request.headers.get('Content-Type')?.split(';')[0].trim() !== 'image/png') return reply('PNG only', 415);
    } else {
      const token = url.pathname.split('/')[2];
      if (!TOKEN.test(token) || !/^\/r\/[A-Za-z0-9_-]{22}(\/receipt\.png)?$/.test(url.pathname)) return reply('Not Found', 404);
      if (!['GET', 'HEAD'].includes(request.method)) return reply('Method Not Allowed', 405);
    }
    if (!env.RECEIPTS) return json({ error: 'レシート保存先が設定されていません。' }, 503);
    try {
      // Originは認証ではない。外部クライアントによる偽装も想定し、本文を読む前に制限する。
      const limiter = request.method === 'POST' || request.method === 'DELETE' ? env.RECEIPT_WRITES : env.RECEIPT_READS;
      if (!limiter) return json({ error: 'レシートのリクエスト制限が設定されていません。' }, 503);
      // エッジが設定するIPを使用。共有Wi-Fiもあるため過度に小さい制限にはしない。
      const key = `${url.hostname}:${request.method === 'DELETE' ? 'cancel:' : ''}${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
      if (!(await limiter.limit({ key })).success) return json({ error: 'リクエストが多すぎます。1分ほど待ってから再試行してください。' }, 429, { 'Retry-After': '60' });
      const kind = request.method === 'POST' ? 'upload' : request.method === 'DELETE' ? 'cancel' : 'read';
      const budget = await env.RECEIPTS.get(env.RECEIPTS.idFromName('receipt-rate-v1'))
        .fetch(new Request(`https://internal/internal/limit?kind=${kind}`));
      if (budget.status !== 204) return budget;
      return await env.RECEIPTS.get(env.RECEIPTS.idFromName('receipts-v1')).fetch(request);
    } catch {
      return json({ error: 'レシートを処理できませんでした。もう一度お試しください。' }, 500);
    }
  },
};
