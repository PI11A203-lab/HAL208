// ローカルサーバーとCloudflareで共用する受取画面。
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function receiptPage(token, expiresAt) {
  const until = new Date(expiresAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' });
  const img = `/r/${escapeHtml(token)}/receipt.png`;
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>PROJECT CHROME レシート</title>
<style>
  body { margin: 0; background: #0b0d12; color: #e8ecf2; font: 16px/1.6 system-ui, sans-serif; text-align: center; }
  main { max-width: 480px; margin: 0 auto; padding: 20px 16px 40px; }
  h1 { font-size: 18px; letter-spacing: .08em; margin: 0 0 12px; }
  img { width: 100%; height: auto; border-radius: 8px; background: #fff; }
  a.btn { display: inline-block; margin-top: 16px; padding: 12px 24px; border-radius: 999px; background: #3dd6ff; color: #04121a; font-weight: 700; text-decoration: none; }
  p { color: #9aa6b8; font-size: 14px; }
</style></head>
<body><main>
  <h1>PROJECT CHROME</h1>
  <img src="${img}" alt="記念レシート">
  <a class="btn" href="${img}" download="project-chrome-receipt.png">画像を保存</a>
  <p>保存できない時は、画像を長押しして保存してください。<br>このページは ${until} ごろまで表示できます。<br>展示用のレシートです。決済は発生しません。</p>
</main></body></html>`;
}

