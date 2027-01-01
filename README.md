# ITOUCentral

いとう開発部 社内専用ポータル。**タスク管理・勤怠・給与(成果報酬)管理**を1つのアプリで行います。

- 対象: 社内関係者専用(業務委託の成果報酬運用が前提)
- 技術: Next.js 16 (App Router) / React 19 / TypeScript / Tailwind CSS / Prisma / SQLite(将来 PostgreSQL へ移行可能)

---

## 主な機能

| 機能 | 管理者 | メンバー(業務委託) |
| --- | --- | --- |
| ダッシュボード | 全体のタスク状況・今月の見込み総額 | 自分のタスク状況・見込み報酬 |
| タスク管理 | 作成・編集・削除・担当割当・報酬設定 | 自分のタスクのステータス変更 |
| 勤怠 | 全メンバーの記録閲覧・編集 | 出勤/退勤の打刻・自分の記録編集 |
| 給与 | 月次計算・手入力・確定 | 自分の月次報酬の確認 |
| メンバー管理 | 追加・権限変更・有効/無効・PW再設定 | ― |
| 設定 | 組織名・既定の給与計算方式 | ― |

### 報酬方式(タスクごとに選択)

タスクの作成・編集画面で、タスクごとに報酬方式を選びます。

1. **固定報酬** — タスクに設定した金額
2. **手付金 + 単価 × 成果量** — `手付金 + 単価 × 成果量`。成果量は数値入力(0〜100 はスライダーでも設定可、100 超は数値で入力)

納品遅延時の減額(支給率)は、どちらの方式でもタスクの報酬額全体にかかります。

### 給与計算方式(管理者が選択可能)

設定画面で既定方式を選べ、給与画面では月ごとに方式を切り替えて計算・保存できます。

1. **タスク別方式の合算** — 完了タスクをそれぞれの報酬方式で計算し合計(+ 食事補助)

食事補助は、承認済み申請が月10日以上で「申請合計 × ランクの補助率」(円未満切り捨て)をランクの月限度額まで支給します。補助率はブロンズ 60% / シルバー 62.5% / ゴールド 65% / ダイヤモンド 67.5% / レインボー 70%(`lib/rank.ts` の `MEAL_RATE_PERMILLE`)。
2. **月次手入力** — 自動計算せず管理者が金額を手入力して確定

旧「単価 × 成果量 の合算」(`UNIT_QUANTITY`)は過去レコード互換のため enum に残しており、タスク別方式の合算として扱います。

給与レコードは「下書き(DRAFT)」→「確定(CONFIRMED)」の2段階。確定済みは再計算で上書きされません。

### 締め日と支給日

既定は **月末締め・翌月25日払い**(設定画面で変更可)。「◯月分の給与」は、その月の支給日に払う給与です。

- 1月1日〜1月31日に終わった仕事(完了申請した日で数える)・その間の食事補助・その間に承認した経費は、2月分として2月25日に支給。
- 支給日が土日・祝日・年末年始(12/31〜1/3)なら前の営業日。
- タスクに支給月を指定した場合は、指定した月に入ります。
- 2027年1月1日より前の分は、従来どおり「その月の分」として数えます。

### 天引き

管理者は給与画面の「天引き」欄から、メンバーごとに **対象給与月・項目名・天引き額・備考** を登録・編集・削除できます。

- 給与一覧には「報酬額 − 天引き = 差引支給額」を表示。メンバーは自分の給与タブで天引きの内訳と差引支給額を確認できます。
- 給与レコードの金額(`Payroll.amount`)は天引き前の報酬額のまま保持します(ランク判定などの報酬実績は天引きの影響を受けません)。
- 対象月の給与が確定済みの場合、その月の天引きは変更できません(確定解除してから変更)。

### クリスマス特別ルーレット(2026年12月)

管理者が「クリスマス抽選」画面で開始すると、メンバーが1人1回まわせます(1回目が 1,000円の人だけ2回目あり。支給は合計)。12月31日 23:59 に自動で終了します。

- 当選確率と10万円の決め方は**メンバーに開示しない**方針です。`lib/roulette-draw.ts`(server-only)だけに置き、クライアントコンポーネントに書かないでください。
- 10万円は、まだ回していないメンバーから選んだ1人に必ず出ます。その人が期間中に回さなかった場合は、期間終了後に給与・ダッシュボード等を開いた時点で、回した人のうち1月分の見込み支給額が一番小さい人に自動で加算します。
- 当選額は 2027年1月の給与に「特別支給」(`Payroll.bonusAmount`)として加算します。報酬額・ランク実績には含めません。期間中は1月分の給与を確定できません。

---

### 料金提案AI(管理者のみ)

メニューの「料金提案AI」(`/pricing`)で、月の予算の中でタスクの報酬をいくらにするとよいかを提案します。

1. **予算を決める**: 金額を手入力するか、Yorisoi(家計アプリ)から「開発部に回せるお金」(Yorisoi の「期間の終わりまでに使える残り」 − これからの生活費の予想)の金額だけを取得します。収入や明細は受け取りません。
2. **見通しを見る**: 予算 − 支払いが決まっている額(完了タスクの報酬・食事補助・経費精算・特別支給・完了申請中のタスク)= 未完了タスクに使える額。
3. **提案を作る**: AI(Claude)が未完了タスクごとの報酬額と理由を出します。AI を使わず、計算だけで案を作ることもできます。
4. **反映する**: 提案は自動では反映されません。タスクごとに管理者がボタンを押したものだけ、報酬が変わります(監査ログに残ります)。

- AI の出した金額はそのまま使わず、`lib/pricing.ts` で「合計が使える額を超えない・100円単位・実際に設定できる額」に直します。
- AI に送るのは予算の金額とタスクの題名・説明・現在の報酬額だけです(メンバーの名前は送りません)。
- 担当者が決まっているタスクの報酬を下げるには本人の合意が必要です(画面に注意を出します)。
- 環境変数(どれも任意): `ANTHROPIC_API_KEY`(AI の提案)、`YORISOI_FUNDS_URL` / `YORISOI_FUNDS_TOKEN`(Yorisoi から取得。`GET` で `{ "amount": 123456, "from": "...", "to": "..." }` を返す URL。`lib/funds.ts` 参照)、`PRICING_AI_MODEL`(既定 `claude-opus-5-6`)。

## データベース

**PostgreSQL** を使用します(開発・本番とも)。本番は Render のマネージド PostgreSQL。

### ローカル開発

PostgreSQL が必要です。Docker があれば同梱の `docker-compose.yml` で起動できます。

```bash
cp .env.example .env    # 環境変数を用意(必要に応じて編集)
docker compose up -d    # ローカル PostgreSQL を起動(任意)
npm install             # 依存関係(prisma generate も自動実行)
npm run db:migrate      # マイグレーション適用
npm run db:seed         # 初期データ投入(管理者 + 開発用サンプル)
npm run dev             # http://localhost:3000
```

Docker を使わない場合は、任意の PostgreSQL の接続文字列を `.env` の `DATABASE_URL` に設定してください(Render の外部接続URLを開発に使うことも可能)。

### 初期ログイン情報(開発の seed 実行後)

| 役割 | メール | パスワード |
| --- | --- | --- |
| 管理者 | `admin@itou.dev` | `admin1234` |
| メンバー | `taro@itou.dev` | `member1234` |

> 本番の管理者は環境変数 `ADMIN_EMAIL` / `ADMIN_PASSWORD` で作成されます(下記)。開発用サンプルは本番(`NODE_ENV=production`)では投入されません。

---

## 環境変数

| 変数 | 用途 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 接続文字列 |
| `AUTH_SECRET` | セッションJWTの署名鍵(長いランダム文字列)|
| `ADMIN_EMAIL` | 初期管理者のメール(seed 時に使用)|
| `ADMIN_PASSWORD` | 初期管理者のパスワード |
| `ADMIN_NAME` | 初期管理者の表示名(任意)|

`AUTH_SECRET` の生成例:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

---

## Render へのデプロイ

同梱の [`render.yaml`](render.yaml)(Blueprint)で、PostgreSQL と Web サービスをまとめて作成します。

### 手順

1. **GitHub にプッシュ**(下記「GitHubへのプッシュ」参照)。
2. Render で **New +** → **Blueprint** → 対象リポジトリを選択。
3. `render.yaml` が読み込まれ、DB と Web サービスが提案される。作成時に以下を入力:
   - `ADMIN_EMAIL` … 管理者ログイン用メール
   - `ADMIN_PASSWORD` … 管理者ログイン用パスワード
   - `ADMIN_NAME` … 表示名(任意)
   - `DATABASE_URL` / `AUTH_SECRET` は自動設定されるため入力不要。
4. **Apply** でデプロイ開始。ビルド後に自動で以下が実行される:
   - `prisma migrate deploy`(スキーマ適用)
   - `prisma db seed`(管理者・設定の初期化。冪等)
5. 発行された URL にアクセスし、上記の管理者情報でログイン。

### デプロイの仕組み(render.yaml)

- **buildCommand**: `npm ci --include=dev && npx prisma generate && npm run build`
- **preDeployCommand**: `npx prisma migrate deploy && npx prisma db seed`
- **startCommand**: `npm start`
- `DATABASE_URL` は DB から自動注入、`AUTH_SECRET` は自動生成。

> 💡 プラン: `render.yaml` は本運用向けに有料プラン(DB `basic-256mb` / Web `starter`)を指定しています。無料で試す場合は各 `plan:` を `free` に変更してください(無料DBは約30日で失効)。

### 以降の更新

`main` ブランチに push するたびに Render が自動で再ビルド・再デプロイします(マイグレーションも自動適用)。

---

## GitHub へのプッシュ

まだリポジトリが無い場合:

```bash
git init
git add -A
git commit -m "Initial commit: ITOUCentral"
git branch -M main
# GitHub で空のリポジトリを作成し、その URL を設定
git remote add origin https://github.com/<ユーザー名>/<リポジトリ名>.git
git push -u origin main
```

> `.env`(秘密情報)や `dev.db`、生成物は `.gitignore` 済みでコミットされません。

---

## 技術メモ

- 認証: `jose` による JWT を httpOnly Cookie に保存(7日間)。`app/(app)/layout.tsx` で未ログインを `/login` へリダイレクト。
- パスワード: `bcryptjs` でハッシュ化。
- データ変更: Next.js Server Actions を使用(`app/**/actions.ts`)。
- 給与計算ロジック: `lib/payroll.ts`。
- DBスキーマ: `prisma/schema.prisma`。

### ディレクトリ構成

```
app/
  login/            ログイン
  (app)/            認証必須エリア(共通レイアウト+サイドバー)
    dashboard/  tasks/  attendance/  payroll/  members/  settings/
lib/                db, auth, payroll, format
components/         共通UI(StatusBadge, MonthNav)
prisma/             schema, migrations, seed
```
