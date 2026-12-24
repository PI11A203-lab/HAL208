# Cloudflareのdevelop.v2プレビュー

ユーザーの明示依頼により、従来のローカル運用に加えてCloudflareの独立プレビューを用意します。
Productionは既存のmain版のままです。この作業でmainの最終マージやProductionへのdeployは行いません。

## 構成

- 静的画面：`project-chrome/`の公開用ファイルを`npm run build:cloudflare`で組み立てる。
- Worker：`cloudflare/worker.mjs`。`/api/receipts`の登録・取消と`/r/<token>`の受取画面・PNGを返す。
- 保存先：プレビュー専用のSQLite-backed Durable Object。Productionのデータとは分離する。
- 期限：10分、同時30枚、1枚8MiBまで。31枚目では最古を削除する。期限後は取得不可で、alarmでもデータを解放する。
- 写真はCloudflareに一時保存される。ローカル版の「PC内のメモリーだけ」とは保存先が異なる。
- 取消の登録番号を期限内保持し、先に取消が届いた場合の後着アップロードも拒否する。
- 不透明な乱数の受取番号、同一Originの登録・取消、no-store、受取画面のnoindex/CSPを使用する。
- `.blend`、バックアップ、開発用ページは送信しない。PCの未commitの耳モデルは含めない。

## 検証と配信

1. repoルートで`npm run lint`、`npm test`、`npm run build:cloudflare`。
2. Wranglerは4.177.0、Node.jsは22.19以上を使う。PC全体のNode.jsを切り替えず、次の一時実行でも利用できる。
   `npx --yes --package=node@22 --package=wrangler@4.177.0 wrangler --version`
3. Cloudflareにログイン済みでなければ、同じコマンドの末尾を`login --scopes account:read user:read workers_scripts:write`にして、公式の認可画面を本人が確認する。
4. プレビューだけを配信する：
   `npx --yes --package=node@22 --package=wrangler@4.177.0 wrangler preview --name develop-v2 --ignore-base-config --config wrangler.jsonc`
5. 返されたHTTPS URLでカメラ・装備・撮影・購入・QRを確認する。スマホではWi-Fiに限らず同じ受取URLを開ける。

`wrangler deploy`はProduction向けなので、このプレビューの配信には使わない。
プレビューはURLを知っている人がアクセスできる。公開範囲の変更やアカウントの有料プラン変更は本作業に含めない。

## 手動確認

- カメラ許可後、三指で商品送り→ピンチ決定→装着→購入→撮影→写真確認まで進める。
- 「この写真で購入」でQRを作り、スマホの受取画面から写真入りレシートを保存できること。
- 撮り直し・取消・期限切れで古い写真を取得できないこと。
- Productionのmain版と独立していること。実際の顔を含む画像はテスト証跡へ保存・添付しない。

公式仕様：[Worker Previews](https://developers.cloudflare.com/workers/previews/)、[設定](https://developers.cloudflare.com/workers/previews/configuration/)。
