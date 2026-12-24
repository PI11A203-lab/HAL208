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

## 秘密情報と公開APIの保護

- 現在AI APIの呼び出しはなく、AIのAPIキーは不要です。ブラウザーに渡したJavaScript・JSON・HTMLは誰でも読めるため、そこへキーを追加しないでください。
- 将来必要になったキーはWorkerのSecretに保存し、Worker側だけで使用します。`vars`、公開JSON、`VITE_`等のフロント向け環境値、GitHub本文、ログへ記載しません。Secretをそのまま返すAPIも作りません。
- `.env*`・`.dev.vars*`・秘密鍵・認証JSONの追跡を検査し、既知のAI/GitHub/Google/AWSキーや長い認証値があればCIと配信用buildを失敗させます。検査結果には値を出しません。`.env.example`にも実値は記載しません。
- `npm run check:secrets`は追跡ファイル、`node scripts/check-secrets.mjs --history`は取得済みGit参照の変更履歴も検査します。既知形式の検査なので、未対応形式・難読化・取得していない参照まで保証するものではありません。実キーを検出した場合は、削除だけで済ませず発行元で失効・再発行します。
- 配信用buildはdotfileとsymlinkを配信せず、公開対象の拡張子だけをコピーします。Wranglerの認証ファイルは公開対象ディレクトリー外です。
- ショップにCSP・frame拒否・nosniff・referrer抑止・Permissions-Policyを付けます。scriptのinline許可はimportmapのハッシュだけ、Wasmのコンパイルは許可します。既存の動的styleは許可しています。カメラは同一Originだけ、マイク・位置情報は不許可です。
- レシート登録・取消は同一Originが必須です。Originは認証ではないため、偽装できる外部クライアントも想定し、CloudflareのRate Limiting bindingを本文受信前に適用します。登録12回/分、取消は別枠12回/分、受取120回/分（IP・ホスト単位）です。制限時は429、bindingがない場合は503で保存を停止します。
- IP制限は共有Wi-Fiの利用者も枠を共有します。Cloudflare拠点ごとの近似制限で、厳密な全世界共通のDDoS対策や認証の代わりにはなりません。利用状況に応じて調整してください。
- 近似制限に加えて、別のDurable Objectへ全拠点共通のカウンターを置きます。プレビュー全体で登録12回/分・取消30回/分・受取120回/分です（固定窓）。本文受信前に判定し、429とRetry-Afterを返します。カウンターだけを保存し、IPや写真はここへ保存しません。再起動でも枠を維持し、alarmで1分後に削除します。通常のカメラ表示・商品選択は制限しません。
- 写真は乱数URLを持つ人が10分以内に受け取れます。公開ショップ全体やQRを閲覧者ごとに認証する仕組みはありません。QRや受取URLは他人へ渡さないでください。

参考：[Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)、[Static Assetsのheaders](https://developers.cloudflare.com/workers/static-assets/headers/)、[Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)。
