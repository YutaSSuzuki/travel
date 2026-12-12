# 旅のしおり

旅行中に、今の予定、出発期限、次の行動をスマホで確認するWebアプリです。同行者は固定URLを共有し、招待されたメールアドレスでログインします。幹事と編集者は予定を編集でき、変更は共有旅程の最新版に反映されます。

## ローカルで試す

Node.js 22.16 以上と npm が必要です。リポジトリのルートで実行します。

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run db:migrate
npm run db:seed
npm run dev
```

[http://localhost:8788](http://localhost:8788) を開き、架空の編集者で「青汐と灯台岬の旅」を開きます。旅程編集で予定名を変え、別のブラウザプロファイルかシークレットウィンドウで同じURLを開いて、閲覧者として変更を確認できます。「修正案」から15分の遅れを入力したり、完了を記録したりできます。

当日の案内は旅行先の「今日」を自動で表示します。「表示日」から日付を選ぶと前後の予定を確認できます。過ぎた日付には「過去」と表示します。「この日の旅程」をタップすると予定一覧が開きます。「今いる場所のおすすめ」には、現在の予定に登録され、その時間に立ち寄れる食べ物と見どころを表示します。候補は「旅程編集」の「寄り道候補」から登録できます。

「修正案」の「ChatGPTに相談する」から、現在の旅程や選んだ修正案を相談文にできます。内容を確認・編集してコピーし、開いたChatGPTに貼り付けます。この操作は旅のしおり側のOpenAI API設定なしで利用でき、相談を踏まえた変更はアプリで採用するか手動で編集します。

架空の出発時刻は初回のシード時刻を起点に作ります。シードは既存のサンプル旅程を消去・上書きしません。デモ設定はループバックのWranglerとローカルD1で使います。架空の幹事・編集者・閲覧者・未招待者を切り替えられます。

## JSONで予定をまとめて追加する

旅行を開き、「旅程編集 → JSONを取り込む」でファイルを選ぶか、JSONを貼り付けます。「内容を確認」で日付ごとのプレビューを開き、「予定を追加する」で共有旅程に保存します。画面からJSONひな形をダウンロードできます。

```json
{
  "activities": [
    {
      "title": "庭園を散策",
      "category": "sightseeing",
      "start": "2026-12-07T09:00",
      "end": "2026-12-07T10:00",
      "place": "架空の庭園"
    }
  ]
}
```

- 予定ごとに `title`、`category`、`start`、`end` を指定します。種類は `sightseeing`（観光）、`meal`（食事）、`stay`（宿泊）、`transit`（移動）です。予定の配列を直接貼り付けることもできます。
- 開始・終了は日付を含めます。時差を省略した時刻は旅行先の現地時刻として扱います。UTCや `+09:00` のような時差付きの日時も取り込めます。
- `place`、`travel`（移動分数）、`buffer`（余裕分数）、`fixed`（時刻固定）、`priority`、`shorten`、`skippable`、`minStay`、`hours`（`open`・`close` の配列）、`boarding`（`mode`・`stop`・`line`・`direction`・`platform`）を追加で指定できます。
- 取り込み対象は予定です。現在の旅程に追加し、既存の予定・実績・寄り道候補を保持します。

## 検証

```sh
npm run check
npm test
npx playwright install chromium
npm run test:e2e
```

LinuxでChromiumの共有ライブラリが不足する場合は `npx playwright install --with-deps chromium` を使います。E2Eテストはポート8790と一時的なローカルD1を使います。GitHub Actionsはpush・プルリクエスト時に型検査、単体テスト、ビルド、ブラウザ検証を実行します。

## GitHubで管理する

GitHub側で用意した空のリポジトリを `origin` に登録し、`main` をpushします。仕様変更は該当するMarkdown、実装、必要なDBマイグレーションを同じプルリクエストに入れます。実際の旅程はD1、招待先はアプリの招待管理、サービスの秘密鍵はCloudflare Pagesのシークレットで管理します。

## 本番設定と公開手順

公開の指示を受けた後に実施します。外部サービスを使う前に、先にローカル手順で動作を確認できます。

1. Cloudflareの `tabi-no-shiori` データベースを使います。プロジェクトルートの `wrangler.jsonc` の `env.production.d1_databases` にDatabase IDを設定済みです。Cloudflareアカウントを `npx wrangler login` で認証し、`npx wrangler d1 migrations apply DB --env production --remote` を実行して本番テーブルを作ります。ローカルの D1 と架空データは従来のローカルコマンドで管理します。プレビューで共有データを使う場合は、専用のD1を作成し `env.preview.d1_databases` に `DB` として設定します。 [Pages Functionsのバインディング](https://developers.cloudflare.com/pages/functions/bindings/) / [WranglerのPages設定](https://developers.cloudflare.com/pages/functions/wrangler-configuration/) / [D1マイグレーション](https://developers.cloudflare.com/d1/reference/migrations/)
2. Cloudflare PagesをGitHubリポジトリに接続します。Pagesプロジェクト名を `tabi-no-shiori`、本番ブランチを `main`、ビルドコマンドを `npm run build`、出力を `dist`、Nodeを22系に設定します。モノレポに置く場合はこのアプリのディレクトリをビルドルートに指定します。Save and Deploy を押すと初回公開が始まります。接続後の自動公開はCloudflareで設定できます。 [Git連携](https://developers.cloudflare.com/pages/configuration/git-integration/) / [ビルド設定](https://developers.cloudflare.com/pages/configuration/build-configuration/)
3. Supabase Authを設定します。既存のSupabaseプロジェクトがあれば、同じメール確認フローを使えるか確認します。Emailプロバイダーとメール確認を有効にし、初回ログイン時にアカウントを作るため新規登録を許可します。Cloudflare Pagesの **Settings → Variables and Secrets → Production** で `SUPABASE_URL` と `SUPABASE_PUBLISHABLE_KEY` を **Secret** として登録し、再デプロイします。Wrangler設定を使うこのプロジェクトでは、ダッシュボードで追加した平文の変数がGit連携ビルド時に消えたため、暗号化された変数を使います。本番の環境変数から `LOCAL_DEMO` は省きます。Supabaseを採用した理由は、メールOTP、セッション更新、確認済みユーザーの取得を管理型サービスで行えるためです。 [メールOTP](https://supabase.com/docs/guides/auth/auth-email-passwordless)
4. 確認コードの配信に使うカスタムSMTPを先に設定します。Supabaseの認証設定で送信元名・アドレス、ホスト、ポート、ユーザー名、パスワードを登録します。新しいFreeプロジェクトでは、カスタムSMTPの設定後にメールテンプレートを編集できます。**Confirm sign up** と **Magic link or OTP** の両方の本文に `{{ .Token }}` を入れ、6桁コードを表示します。 [SupabaseのSMTP設定](https://supabase.com/docs/guides/auth/auth-smtp) / [Freeプランでのテンプレート編集](https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier) / [メールテンプレート](https://supabase.com/docs/guides/auth/auth-email-templates)
5. 旅行への招待通知もメールで送る場合、Resendで送信元ドメインを認証し、メール送信用APIキーを発行します。Pagesに `INVITE_RESEND_KEY` をシークレットとして登録し、`INVITE_FROM` と公開先のHTTPSオリジン `SITE_ORIGIN` を設定します。未設定の間も招待権限を登録し、固定URLをLINE等で共有できます。 [送信ドメイン](https://resend.com/docs/dashboard/domains/introduction) / [送信API](https://resend.com/docs/api-reference/emails/send-email)
6. AI相談を使う場合、Pagesに `OPENAI_API_KEY` をシークレットとして登録し、`OPENAI_MODEL` に当該プロジェクトで利用できる構造化出力対応モデルを設定します。相談は編集権限のある利用者に限り、1人あたりUTC日付で10回までです。 [OpenAIの構造化出力](https://developers.openai.com/api/docs/guides/structured-outputs)
7. 利用者の端末を分け、メールの受信、招待済みログイン、固定URL、権限失効、オフライン再表示を確認します。AIを有効にする場合は、候補の提案と通常の再計算を両方確認します。

## 設計と作業記録

- [要件と完成条件](docs/requirements.md)
- [設計](docs/design.md)
- [作業順と進捗](docs/plan.md)
- [検証結果と制限](docs/verification.md)
