"use client";

import { useActionState, useState, useTransition } from "react";
import Link from "next/link";
import { formatDate, formatDateTime } from "@/lib/format";
import type { AppNotification, NotificationKind } from "@/lib/notifications";
import { SignaturePad } from "./SignaturePad";
import { parseConsent } from "@/lib/letters";
import {
  completeProcedure,
  declineConsent,
  markLetterRead,
  type LetterFormState,
} from "./actions";

const KIND_STYLE: Record<
  NotificationKind,
  { badge: string; label: string; icon: string; ring: string }
> = {
  LETTER_PROCEDURE: {
    badge: "bg-rose-100 text-rose-700",
    label: "事務手続き",
    icon: "🖋",
    ring: "border-rose-200",
  },
  LETTER_MESSAGE: {
    badge: "bg-sky-100 text-sky-700",
    label: "メッセージ",
    icon: "💌",
    ring: "border-sky-200",
  },
  PAYOUT_CHANGE_REQUEST: {
    badge: "bg-amber-100 text-amber-700",
    label: "支払いの変更",
    icon: "💴",
    ring: "border-amber-200",
  },
  ADVANCE_REQUEST: {
    badge: "bg-amber-100 text-amber-700",
    label: "前払いの申請",
    icon: "💴",
    ring: "border-amber-200",
  },
  COMPLETION_REQUEST: {
    badge: "bg-blue-100 text-blue-700",
    label: "完了申請",
    icon: "📝",
    ring: "border-blue-200",
  },
  ATTENDANCE_EDIT_REQUEST: {
    badge: "bg-indigo-100 text-indigo-700",
    label: "勤怠変更申請",
    icon: "🕒",
    ring: "border-indigo-200",
  },
  EXPENSE_REQUEST: {
    badge: "bg-emerald-100 text-emerald-700",
    label: "経費申請",
    icon: "💳",
    ring: "border-emerald-200",
  },
  TASK_DECLINED: {
    badge: "bg-rose-100 text-rose-700",
    label: "依頼の拒否",
    icon: "🙅",
    ring: "border-rose-200",
  },
  DEADLINE_OVERDUE: {
    badge: "bg-red-100 text-red-700",
    label: "期限超過",
    icon: "⚠",
    ring: "border-red-200",
  },
  DEADLINE_SOON: {
    badge: "bg-amber-100 text-amber-700",
    label: "期限接近",
    icon: "⏰",
    ring: "border-amber-200",
  },
  TODO: {
    badge: "bg-gray-100 text-gray-600",
    label: "未着手",
    icon: "•",
    ring: "border-gray-200",
  },
};

export function NotificationViewer({
  notifications,
}: {
  notifications: AppNotification[];
}) {
  const [index, setIndex] = useState(0);

  if (notifications.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-10 text-center">
        <p className="text-4xl mb-3">📮</p>
        <p className="text-gray-600 font-medium">おてがみはありません</p>
        <p className="text-sm text-gray-400 mt-1">
          未対応の項目はすべて片付いています。
        </p>
      </div>
    );
  }

  const total = notifications.length;
  const current = index % total;
  const n = notifications[current];
  const style = KIND_STYLE[n.kind];

  const next = () => setIndex((i) => (i + 1) % total);

  return (
    <div className="space-y-3">
      {/* 1件ずつ表示 */}
      <div className={`bg-white rounded-xl border p-6 ${style.ring}`}>
        <div className="flex items-center justify-between">
          <span
            className={`text-xs px-2.5 py-1 rounded-full font-medium ${style.badge}`}
          >
            {style.icon} {style.label}
          </span>
          <span className="text-xs text-gray-400">
            {current + 1} / {total} 件
          </span>
        </div>

        <h2 className="text-lg font-semibold mt-4">{n.title}</h2>
        <p className="text-gray-700 mt-1">{n.detail}</p>
        {n.dueDate && (
          <p className="text-sm text-gray-500 mt-2">
            期限: {formatDate(n.dueDate)}
          </p>
        )}

        {n.letter ? (
          <LetterBody
            // key で手続きフォームの状態を項目ごとにリセット
            key={n.id}
            n={n}
            onSkip={total > 1 ? next : undefined}
          />
        ) : (
          <div className="flex items-center gap-3 mt-6">
            <Link
              href={n.href}
              className="rounded-lg bg-brand text-white px-4 py-2 text-sm font-medium hover:bg-brand-dark"
            >
              {n.linkLabel}
            </Link>
            {total > 1 && <NextButton onClick={next} />}
          </div>
        )}
      </div>

      {total > 1 && (
        <p className="text-center text-xs text-gray-400">
          ほかに {total - 1} 件のおてがみがあります
        </p>
      )}
    </div>
  );
}

function NextButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50"
    >
      次のおてがみへ →
    </button>
  );
}

/** 管理者から届いたおてがみの本文と操作(既読 / 手続きの同意・署名) */
function LetterBody({
  n,
  onSkip,
}: {
  n: AppNotification;
  onSkip?: () => void;
}) {
  const letter = n.letter!;
  if (letter.isConsent) return <ConsentBody n={n} onSkip={onSkip} />;
  return <PlainLetterBody n={n} onSkip={onSkip} />;
}

/** 同意書: 項目ごとの同意 + 本名の署名 + パスワード再入力(本人確認)。同意しない選択もできる */
function ConsentBody({
  n,
  onSkip,
}: {
  n: AppNotification;
  onSkip?: () => void;
}) {
  const letter = n.letter!;
  const doc = parseConsent(letter.body);
  const [state, formAction, submitting] = useActionState<
    LetterFormState,
    FormData
  >(completeProcedure, {});
  const [declineState, declineAction, declining] = useActionState<
    LetterFormState,
    FormData
  >(declineConsent, {});
  // 送信後に入力が消えないよう制御コンポーネントにする
  const [checked, setChecked] = useState<boolean[]>(() => doc.items.map(() => false));
  const [agree, setAgree] = useState(false);
  const [signedName, setSignedName] = useState("");
  const [password, setPassword] = useState("");
  const [signature, setSignature] = useState("");
  const [reason, setReason] = useState("");
  const [showDecline, setShowDecline] = useState(false);
  const agreedCount = checked.filter(Boolean).length;
  const allChecked = agreedCount === doc.items.length;
  const ready =
    allChecked && agree && signedName.trim() && password && signature && letter.legalNameRegistered;

  return (
    <div className="mt-4 space-y-4">
      <p className="text-xs text-gray-400">
        {formatDateTime(letter.createdAt)} 受信
        {letter.procedureLabel && ` ・ ${letter.procedureLabel}`}
      </p>
      {doc.preamble && (
        <div className="whitespace-pre-wrap text-sm text-gray-800 bg-gray-50 rounded-lg border border-gray-100 p-4">
          {doc.preamble}
        </div>
      )}

      <form action={formAction} className="space-y-4">
        <input type="hidden" name="id" value={letter.id} />
        <input type="hidden" name="signature" value={signature} />
        <ol className="space-y-3">
          {doc.items.map((item, i) => (
            <li
              key={i}
              className={`rounded-lg border p-4 ${
                checked[i] ? "border-emerald-200 bg-emerald-50/40" : "border-gray-200"
              }`}
            >
              <h3 className="font-semibold text-sm">{item.heading}</h3>
              <div className="whitespace-pre-wrap text-sm text-gray-800 mt-2">
                {item.text}
              </div>
              <label className="flex items-start gap-2 text-sm mt-3 font-medium">
                <input
                  type="checkbox"
                  name="agreeItem"
                  value={i}
                  checked={checked[i]}
                  onChange={(e) =>
                    setChecked((c) => c.map((v, j) => (j === i ? e.target.checked : v)))
                  }
                  className="mt-1"
                />
                <span>この項目を読み、同意します</span>
              </label>
            </li>
          ))}
        </ol>
        <p className="text-sm text-gray-600">
          同意した項目: {agreedCount} / {doc.items.length}
        </p>

        <div className="rounded-lg border border-gray-200 p-4 space-y-3">
          <h3 className="font-semibold text-sm">本人確認と署名</h3>
          {!letter.legalNameRegistered && (
            <p className="text-sm text-rose-700 bg-rose-50 rounded-md px-3 py-2">
              本名がまだ登録されていないため、今は同意できません。管理者に本名の登録を依頼してください。
            </p>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="agree"
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
              className="mt-1"
            />
            <span>上のすべての項目の内容を確認し、自分の意思で同意します</span>
          </label>
          <div>
            <label className="block text-sm text-gray-600 mb-1">
              本名(開発部に登録されている本名。ニックネームや表示名は不可)
            </label>
            <input
              name="signedName"
              value={signedName}
              onChange={(e) => setSignedName(e.target.value)}
              autoComplete="off"
              className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">
              手書き署名(本名で書いてください)
            </label>
            <SignaturePad onChange={setSignature} />
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">
              本人確認: ログインのパスワードをもう一度入力
            </label>
            <input
              name="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <p className="text-xs text-gray-400">
            同意すると、本名・手書き署名・日時・本文のハッシュ値・接続元IP・ブラウザ情報が記録されます。
          </p>
        </div>
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={submitting || !ready}
            className="rounded-lg bg-brand text-white px-4 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
          >
            {submitting ? "送信中…" : "すべての項目に同意して署名する"}
          </button>
          <button
            type="button"
            onClick={() => setShowDecline((v) => !v)}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
          >
            同意しない
          </button>
          {onSkip && <NextButton onClick={onSkip} />}
        </div>
      </form>

      {showDecline && (
        <form
          action={declineAction}
          className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3"
        >
          <input type="hidden" name="id" value={letter.id} />
          <p className="text-sm text-gray-700">
            同意できない項目がある場合は、ここから「同意しない」と回答できます。回答は管理者に伝わり、管理者から個別に連絡します。
          </p>
          <div>
            <label className="block text-sm text-gray-600 mb-1">
              同意できない項目や理由(任意)
            </label>
            <textarea
              name="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={1000}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-[inherit] bg-white"
            />
          </div>
          {declineState.error && (
            <p className="text-sm text-red-600">{declineState.error}</p>
          )}
          <button
            type="submit"
            disabled={declining}
            className="rounded-lg bg-gray-700 text-white px-4 py-2 text-sm font-medium hover:bg-gray-800 disabled:opacity-50"
          >
            {declining ? "送信中…" : "同意しないと回答する"}
          </button>
        </form>
      )}
    </div>
  );
}

function PlainLetterBody({
  n,
  onSkip,
}: {
  n: AppNotification;
  onSkip?: () => void;
}) {
  const letter = n.letter!;
  const isProcedure = n.kind === "LETTER_PROCEDURE";
  const [pending, startTransition] = useTransition();
  const [state, formAction, submitting] = useActionState<
    LetterFormState,
    FormData
  >(completeProcedure, {});
  // React のフォーム action は送信後に入力をリセットするため、エラー時に入力が消えないよう制御コンポーネントにする
  const [agree, setAgree] = useState(false);
  const [signedName, setSignedName] = useState("");
  const [signature, setSignature] = useState("");

  return (
    <div className="mt-4 space-y-4">
      <p className="text-xs text-gray-400">
        {formatDateTime(letter.createdAt)} 受信
        {letter.procedureLabel && ` ・ ${letter.procedureLabel}`}
      </p>
      <div
        className={`whitespace-pre-wrap text-sm text-gray-800 bg-gray-50 rounded-lg border border-gray-100 p-4 ${
          isProcedure ? "max-h-96 overflow-y-auto" : ""
        }`}
      >
        {letter.body}
      </div>

      {isProcedure ? (
        <form action={formAction} className="space-y-3">
          <input type="hidden" name="id" value={letter.id} />
          <input type="hidden" name="signature" value={signature} />
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="agree"
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
              className="mt-1"
            />
            <span>上記の内容を確認し、同意します</span>
          </label>
          <div>
            <label className="block text-sm text-gray-600 mb-1">
              氏名(登録されている氏名を入力)
            </label>
            <input
              name="signedName"
              value={signedName}
              onChange={(e) => setSignedName(e.target.value)}
              autoComplete="name"
              className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">手書き署名</label>
            <SignaturePad onChange={setSignature} />
          </div>
          <p className="text-xs text-gray-400">
            締結すると、署名・日時・本文のハッシュ値・接続元IP・ブラウザ情報が記録されます。
          </p>
          {state.error && (
            <p className="text-sm text-red-600">{state.error}</p>
          )}
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={submitting || !signature}
              className="rounded-lg bg-brand text-white px-4 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
            >
              {submitting ? "送信中…" : "同意して締結する"}
            </button>
            {onSkip && <NextButton onClick={onSkip} />}
          </div>
        </form>
      ) : (
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={() => startTransition(() => markLetterRead(letter.id))}
            className="rounded-lg bg-brand text-white px-4 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
          >
            {pending ? "処理中…" : "読みました"}
          </button>
          {onSkip && <NextButton onClick={onSkip} />}
        </div>
      )}
    </div>
  );
}
