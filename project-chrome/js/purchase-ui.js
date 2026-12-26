// 仮想購入（#22）の画面。状態は purchase-session.js が決め、ここでは表示とボタンをつなぐ。
// 撮影（requestShot）・登録（register）・登録の取り消し（unregister）・QR 描画（drawQr）は外から受け取る
// （main.js とテストで差し替えられるように）。
// 写真はこのブラウザーのメモリーにだけ置き、待機に戻ると捨てる。
// レシートの準備中に取り消した時は、登録を途中で止め、サーバーに届いたレシートも消す（#27 のレビュー）。
// QRはEnterによるページ再読込まで表示し、写真はサーバーの有効期限まで残す。
import {
  PURCHASE, PURCHASE_EVENTS as E, PURCHASE_TIMING, createPurchase, reducePurchase, purchaseActive,
  countdownLeft, shouldShoot, timedOut,
} from './purchase-session.js';

export function createPurchaseFlow({
  $, requestShot, register, drawQr, unregister = async () => {}, makeRequestId = () => null,
  clock = () => performance.now() / 1000, urlApi = URL, timing = PURCHASE_TIMING, onChange = () => {}, doc = globalThis.document,
}) {
  let state = createPurchase();
  let photo = null, photoUrl = null;
  let shownPhase = null;
  let pending = null;   // 準備中の登録 { request, controller, requestId }

  // 準備中の登録を止め、サーバーに届いていれば消す
  function abortPending() {
    if (!pending) return;
    const { controller, requestId } = pending;
    pending = null;
    controller.abort();
    Promise.resolve().then(() => unregister(requestId)).catch(() => {});
  }

  const sections = {
    [PURCHASE.NOTICE]: 'pNotice', [PURCHASE.COUNTDOWN]: 'pCount', [PURCHASE.PREVIEW]: 'pPreview',
    [PURCHASE.CONFIRMING]: 'pBusy', [PURCHASE.QR]: 'pQr', [PURCHASE.ERROR]: 'pError',
  };

  function dropPhoto() {
    if (photoUrl) urlApi.revokeObjectURL(photoUrl);
    photo = null; photoUrl = null;
    $('pImg').removeAttribute('src');
  }

  function render(now) {
    const phase = state.phase;
    if (phase !== shownPhase) {
      $('purchase').hidden = phase === PURCHASE.IDLE;
      $('purchase').dataset.phase = phase;
      for (const [p, id] of Object.entries(sections)) $(id).hidden = p !== phase;
      if (phase === PURCHASE.ERROR) $('pErrorMsg').textContent = state.error;
      shownPhase = phase;
      onChange(phase);
    }
    if (phase === PURCHASE.COUNTDOWN) {
      const left = countdownLeft(state, now, timing);
      $('pCountNum').textContent = state.shooting || left === 0 ? '0' : String(left);
    }
    if (phase === PURCHASE.QR) {
      $('pQrTime').textContent = '写真の受取期限は最大10分です。次の体験はスタッフがEnterで再起動します。';
    }
  }

  function dispatch(event) {
    const now = clock();
    const before = state;
    state = reducePurchase(state, { now, ...event });
    // 準備中から QR 以外へ移った（取り消し・リセット・失敗）時は、登録を止めてレシートを消す
    if (before.phase === PURCHASE.CONFIRMING && state.phase !== PURCHASE.CONFIRMING && state.phase !== PURCHASE.QR) abortPending();
    if (before.phase !== PURCHASE.IDLE && state.phase === PURCHASE.IDLE) dropPhoto();
    render(now);
    return state !== before;
  }

  function shoot() {
    const session = state.session;
    dispatch({ type: E.SHOOT });
    Promise.resolve()
      .then(() => requestShot())
      .then((blob) => {
        if (state.session !== session || state.phase !== PURCHASE.COUNTDOWN) return;   // 取り消された回の写真は使わない
        dropPhoto();
        photo = blob;
        photoUrl = urlApi.createObjectURL(blob);
        $('pImg').src = photoUrl;
        dispatch({ type: E.CAPTURED, session });
      })
      .catch((e) => dispatch({ type: E.CAPTURE_FAILED, session, message: e?.message }));
  }

  async function confirm() {
    if (!dispatch({ type: E.CONFIRM })) return;
    const request = state.request;
    const controller = new AbortController();
    const requestId = makeRequestId();
    pending = { request, controller, requestId };
    const stillWaiting = () => state.request === request && state.phase === PURCHASE.CONFIRMING;
    try {
      const { url } = await register(photo, { signal: controller.signal, requestId });
      // 取り消された後に登録が終わった場合も、レシートを残さない
      if (!stillWaiting()) { Promise.resolve().then(() => unregister(requestId)).catch(() => {}); return; }
      await drawQr($('pQrCanvas'), url, { size: 280 });
      if (!stillWaiting()) { Promise.resolve().then(() => unregister(requestId)).catch(() => {}); return; }
      if (pending?.request === request) pending = null;
      dispatch({ type: E.READY, request, url });
    } catch (e) {
      if (controller.signal.aborted) return;   // 取り消しで止めた
      dispatch({ type: E.FAILED, request, message: e?.message });
    }
  }

  // 一定間隔（例 0.1 秒）で呼ぶ：カウントダウン表示・撮影・自動で閉じる
  function tick() {
    const now = clock();
    if (shouldShoot(state, now, timing)) shoot();
    else if (timedOut(state, now, timing)) dispatch({ type: E.CANCEL });
    else render(now);
  }

  $('pStart').onclick = () => { if (dispatch({ type: E.START_COUNTDOWN })) shoot(); };
  $('pConfirm').onclick = () => { confirm(); };
  // 写真確認中は写真・余白を押しても購入する。登録中とQRでは何もしない。
  $('purchase').onclick = () => { if (state.phase === PURCHASE.PREVIEW) confirm(); };
  doc?.addEventListener('click', () => { if (state.phase === PURCHASE.PREVIEW) confirm(); });
  doc?.addEventListener('click', event => {
    if (state.phase !== PURCHASE.QR) return;
    event.preventDefault(); event.stopImmediatePropagation();
  }, true);
  $('pErrorClose').onclick = () => dispatch({ type: E.CANCEL });
  render(clock());

  return {
    buy: () => dispatch({ type: E.BUY }),
    cancel: () => dispatch({ type: E.CANCEL }),
    reset: () => { dispatch({ type: E.RESET }); dropPhoto(); },
    tick,
    get phase() { return state.phase; },
    get active() { return purchaseActive(state); },
    get state() { return state; },
  };
}
