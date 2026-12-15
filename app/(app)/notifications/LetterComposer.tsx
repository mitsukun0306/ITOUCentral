"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { LETTER_TEMPLATES, ndaTemplate, type LetterTemplateValue } from "@/lib/letters";
import { sendLetter, type LetterFormState } from "./actions";

const ALL_MEMBERS = "__ALL_MEMBERS__";

function defaults(t: LetterTemplateValue, companyName: string) {
  if (t === "NDA") {
    return { title: "秘密保持契約(NDA)締結のお願い", body: ndaTemplate(companyName) };
  }
  return { title: "", body: "" };
}

/** 管理者: おてがみ(メッセージ / 事務手続き)の送信フォーム */
export function LetterComposer({
  users,
  companyName,
}: {
  users: { id: string; name: string; role: string }[];
  companyName: string;
}) {
  const [template, setTemplate] = useState<LetterTemplateValue>("MESSAGE");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [state, formAction, pending] = useActionState<LetterFormState, FormData>(
    sendLetter,
    {},
  );
  const lastOk = useRef<LetterFormState | null>(null);

  // 送信成功したらフォームを初期状態に戻す
  useEffect(() => {
    if (state.ok && lastOk.current !== state) {
      lastOk.current = state;
      const d = defaults(template, companyName);
      setTitle(d.title);
      setBody(d.body);
    }
  }, [state, template, companyName]);

  const changeTemplate = (t: LetterTemplateValue) => {
    setTemplate(t);
    const d = defaults(t, companyName);
    setTitle(d.title);
    setBody(d.body);
  };

  return (
    <form
      action={formAction}
      className="bg-white rounded-xl border border-gray-200 p-5 space-y-3"
    >
      <h2 className="font-semibold">おてがみを送る</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="block text-sm text-gray-600 mb-1">種類</label>
          <select
            name="template"
            value={template}
            onChange={(e) => changeTemplate(e.target.value as LetterTemplateValue)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          >
            {LETTER_TEMPLATES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">宛先</label>
          <select
            name="recipient"
            defaultValue={ALL_MEMBERS}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          >
            <option value={ALL_MEMBERS}>全メンバー(有効なメンバー全員)</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
                {u.role === "ADMIN" ? "(管理者)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className="block text-sm text-gray-600 mb-1">件名</label>
        <input
          name="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={100}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label className="block text-sm text-gray-600 mb-1">
          本文
          {template === "NDA" && (
            <span className="text-xs text-gray-400 ml-2">
              雛形です。実際の契約内容に合わせて編集してから送ってください
            </span>
          )}
        </label>
        <textarea
          name="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={template === "NDA" ? 14 : 5}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-[inherit]"
        />
      </div>
      {template !== "MESSAGE" && (
        <p className="text-xs text-gray-500">
          受け取った人は本文を確認し「同意」にチェック+氏名の署名で手続きを完了します。完了するまでおてがみBOXに残ります。
        </p>
      )}
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state.ok && <p className="text-sm text-emerald-600">{state.ok}</p>}
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-brand text-white px-4 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
      >
        {pending ? "送信中…" : "送信する"}
      </button>
    </form>
  );
}
