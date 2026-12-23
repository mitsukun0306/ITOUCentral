# ITOUCentral

いとう開発部 社内専用ポータル。**タスク管理・勤怠・給与(成果報酬)管理**を1つのアプリで行います。

- 対象: 社内関係者専用(業務委託の成果報酬運用が前提)
- 技術: Next.js 16 (App Router) / React 19 / TypeScript / Tailwind CSS / Prisma / PostgreSQL

---

## 主な機能

| 機能 | 管理者 | メンバー(業務委託) |
| --- | --- | --- |
| ダッシュボード | 全体のタスク状況・今月の見込み総額 | 自分のタスク状況・見込み報酬 |
| タスク管理 | 作成・編集・削除・担当割当・報酬設定 | 自分のタスクのステータス変更 |
| 勤怠 | 全メンバーの記録閲覧・編集 | 出勤/退勤の打刻・自分の記録編集 |
| 給与 | 月次計算・手入力・確定 | 自分の月次報酬の確認 |
| 福利厚生 | リトリート登録・経費/食事補助の承認 | 経費申請・食事補助(領収書写真)の申請 |
| 通知 | 完了申請・勤怠変更・経費申請の承認待ち | 期限超過・期限接近・未着手のタスク |
| 監査ログ | 操作履歴の閲覧 | ― |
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

## 開発フロー

| コマンド | 内容 |
| --- | --- |
| `npm run typecheck` | TypeScript 型チェック |
| `npm run lint` | ESLint |
| `npm test` | ユニットテスト(Vitest、`lib/**/*.test.ts`)。`npm run test:watch` で監視実行 |
| `npm run check` | 上の3つをまとめて実行 |
| `npm run build` | 本番ビルド |
| `npm run db:reset` | ローカルDBを作り直して seed まで実行 |

- PR と `main` への push で GitHub Actions(`.github/workflows/ci.yml`)が型チェック・lint・テスト・マイグレーション適用・ビルドを実行します。
- マイグレーションはフォルダ名の辞書順に適用されます。新規作成時の命名ルールは [`AGENTS.md`](AGENTS.md) の「マイグレーションの注意」を参照してください。
- Claude などのエージェントで作業するときの規約は [`AGENTS.md`](AGENTS.md)(`CLAUDE.md` から読み込み)にまとめています。

> `.env`(秘密情報)や生成物(`lib/generated`)は `.gitignore` 済みでコミットされません。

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
    dashboard/  tasks/  attendance/  payroll/  benefits/
    notifications/  audit/  members/  settings/
lib/                db, auth, payroll, attendance, rank, format, notifications, audit(+ *.test.ts)
components/         共通UI(StatusBadge, MonthNav, Countdown, RankBadge)
prisma/             schema, migrations, seed
.github/workflows/  CI
```
