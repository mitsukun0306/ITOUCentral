<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# ITOUCentral

いとう開発部 社内ポータル(タスク・勤怠・給与)。詳細は `README.md` を参照。

## スタック
- Next.js 16 (App Router) / React 19 / TypeScript / Tailwind CSS v4
- Prisma 6 + PostgreSQL(開発・本番とも)。ローカルは docker-compose の Postgres。本番は Render マネージド PostgreSQL(`render.yaml` Blueprint)。
- 認証: `jose` JWT を httpOnly Cookie に保存 + `bcryptjs`

## 規約
- データ変更は **Server Actions**(`app/**/actions.ts`)。API Route は使わない方針。
- Prisma Client は `@/lib/generated/prisma` からインポート(`lib/db.ts` のシングルトン経由)。
- 認証は `lib/auth.ts` の `requireUser()` / `getSessionUser()`。管理者チェックは各 action 内で `role === "ADMIN"` を確認。
- 給与計算は `lib/payroll.ts` に集約(`computePayroll`, `taskAmount`)。方式は `PayrollMethod`。
- 料金提案AI は `lib/pricing.ts`(純粋関数・AI の出力の検証)/ `lib/pricing-ai.ts`(Claude 呼び出し)/ `lib/funds.ts`(Yorisoi から金額だけ取得)。AI の金額は必ず `normalizeProposal` を通す。
- 予算に合わせた自動調整は `lib/budget-adjust.ts`(純粋関数)/ `lib/budget-adjust-data.ts`。報酬の金額は変えず、先送り(支給月 `payoutYear/Month` を後ろへ)か分割(`TaskInstallment` = 2回目以降)で対応する。担当者がいるタスクは `PayoutChangeRequest` で本人が承諾した分だけ反映(`lib/payout-change.ts`)。月ごとの支払額は `computePayroll` の `lines`(`payoutSchedule`)を使う。
- 給与の締め日と支給日は `lib/pay-schedule.ts`(純粋関数)/ `lib/jp-holidays.ts`(祝日・銀行の営業日)。設定は `Setting.payroll*`(既定: 月末締め・翌月25日払い、休日は前の営業日)。「◯月分」= 支給月(その月の支給日に払う給与)。支給月の指定がないタスク・食事補助・経費精算は、受け取った日(完了申請、なければ完了)/ 食事の日 / 承認日を `payrollMonthOf` / `payrollRanges` で支給月に割り当てる。暦の月で直接数えない。`payrollRuleFrom`(2027-01-01 JST)より前の日付は従来どおり「暦の月 = 支給月」。
- タスクの依頼の拒否は `declineTask`(`app/(app)/tasks/actions.ts`)。未着手のときだけ本人が断れ、担当者なしに戻して `TaskDecline` に記録する。評価・ランク・報酬の数値は自動では変えない(業務委託のため)。
- 報酬の前払いは `lib/advance.ts`(純粋関数: 手数料・上限・承諾の文面)/ `lib/advance-data.ts` / `app/(app)/payroll/advance-actions.ts`。本人が条件を承諾して申請(`AdvanceRequest`)→ 管理者が振り込みを記録したときだけ天引き(`PayrollDeduction`、項目名「前払いの精算」)を作る。上限は終わった仕事のその月の報酬。手数料は `Setting.advanceFeeEnabled`(既定オフ)がオンのときだけで、支給日まで5日以内は無料、それより前は利息制限法の上限の年率の日割り(手数料は先に引くので、同法2条に合わせて受け取る額を元本に計算する。前払い額にそのまま率をかけると上限を超える)。**これを超える率や別名目の費用を足す変更はしない**(契約や本人の承諾があっても無効で、刑事罰の対象にもなりうる)。
- 同意書は おてがみBOX の手続き `CONSENT`(`lib/letters.ts` の `newYearConsentTemplate` / `parseConsent`、行頭「■」が項目)。同意は全項目のチェック + パスワード再入力 + `User.legalName`(管理者だけが登録)と一致する本名 + 手書き署名。先送り・分割・前払いなど個別の承諾が要るものを、同意書でまとめて承諾したことにしない。第4項の手数料の例は `advanceFee`(本番と同じ関数)から出す。未対応の同意書は、宛先 `RECIPIENT_PENDING_CONSENT` で送り直せる(前の版は `Letter.withdrawnAt` で取り下げ、記録は残す。回答済みは変えない)。
- 金額は整数(円)で保持。表示は `lib/format.ts` の `yen()`。
- 認証必須ページは `app/(app)/` 配下(レイアウトで未ログインをリダイレクト)。

## よく使うコマンド
- `npm run dev` 開発サーバー
- `npm run db:migrate` マイグレーション / `npm run db:seed` 初期データ / `npm run db:studio` GUI
- `npx tsc --noEmit` 型チェック / `npm run build` 本番ビルド
