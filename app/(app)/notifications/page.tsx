import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getNotifications } from "@/lib/notifications";
import { formatDateTime } from "@/lib/format";
import { IDENTITY_METHOD_LABEL, PROCEDURE_LABEL } from "@/lib/letters";
import { sha256 } from "@/lib/letter-proof";
import { NotificationViewer } from "./NotificationViewer";
import { LetterComposer } from "./LetterComposer";

type LetterRow = {
  kind: "MESSAGE" | "PROCEDURE";
  procedureType: "NDA" | "CONSENT" | null;
  readAt: Date | null;
  completedAt: Date | null;
  declinedAt: Date | null;
  withdrawnAt: Date | null;
};

function statusOf(l: LetterRow): { label: string; cls: string } {
  if (l.kind === "PROCEDURE") {
    if (l.withdrawnAt) {
      return {
        label: `取り下げ(送り直し済み) ${formatDateTime(l.withdrawnAt)}`,
        cls: "text-gray-400",
      };
    }
    if (l.declinedAt) {
      return { label: `同意しない ${formatDateTime(l.declinedAt)}`, cls: "text-amber-700" };
    }
    if (l.procedureType === "CONSENT" && l.completedAt) {
      return { label: `同意済み ${formatDateTime(l.completedAt)}`, cls: "text-emerald-600" };
    }
    return l.completedAt
      ? { label: `締結済み ${formatDateTime(l.completedAt)}`, cls: "text-emerald-600" }
      : { label: "未対応", cls: "text-rose-600" };
  }
  return l.readAt
    ? { label: `既読 ${formatDateTime(l.readAt)}`, cls: "text-gray-500" }
    : { label: "未読", cls: "text-sky-600" };
}

function kindLabel(l: LetterRow): string {
  return l.kind === "PROCEDURE" && l.procedureType
    ? PROCEDURE_LABEL[l.procedureType]
    : "メッセージ";
}

type ProofRow = {
  body: string;
  completedAt: Date | null;
  signedName: string | null;
  signatureImage: Uint8Array | null;
  signatureMime: string | null;
  signedBodyHash: string | null;
  signedIp: string | null;
  signedUserAgent: string | null;
  identityMethod: string | null;
  agreedItems: number | null;
};

/** 締結の証跡(手書き署名・日時・本文ハッシュ・IP・ブラウザ) */
function SignatureProof({ l }: { l: ProofRow }) {
  if (!l.completedAt) return null;
  const src = l.signatureImage
    ? `data:${l.signatureMime ?? "image/png"};base64,${Buffer.from(l.signatureImage).toString("base64")}`
    : null;
  const intact = l.signedBodyHash ? sha256(l.body) === l.signedBodyHash : null;
  return (
    <div className="mt-2 rounded-lg border border-emerald-100 bg-emerald-50/40 p-3 text-xs text-gray-600 space-y-1">
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- data URL の署名画像
        <img src={src} alt="手書き署名" className="h-20 bg-white rounded border border-gray-200" />
      )}
      <p>{l.identityMethod ? "同意日時" : "締結日時"}: {formatDateTime(l.completedAt)}</p>
      {l.signedName && <p>{l.identityMethod ? "本名" : "氏名"}: {l.signedName}</p>}
      {l.agreedItems != null && <p>同意した項目: 全{l.agreedItems}項目</p>}
      {l.identityMethod && (
        <p>本人確認: {IDENTITY_METHOD_LABEL[l.identityMethod] ?? l.identityMethod}</p>
      )}
      {l.signedBodyHash && (
        <p className="break-all">
          本文ハッシュ(SHA-256): {l.signedBodyHash}{" "}
          {intact ? (
            <span className="text-emerald-600">(現在の本文と一致)</span>
          ) : (
            <span className="text-red-600">(現在の本文と不一致)</span>
          )}
        </p>
      )}
      {l.signedIp && <p>接続元IP: {l.signedIp}</p>}
      {l.signedUserAgent && <p className="break-all">ブラウザ: {l.signedUserAgent}</p>}
    </div>
  );
}

export default async function NotificationsPage() {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const notifications = await getNotifications(user);

  // 対応済み(既読・完了)の受信おてがみ
  const history = await prisma.letter.findMany({
    where: {
      recipientId: user.id,
      OR: [
        { kind: "PROCEDURE", completedAt: { not: null } },
        { kind: "PROCEDURE", declinedAt: { not: null } },
        { kind: "PROCEDURE", withdrawnAt: { not: null } },
        { kind: "MESSAGE", readAt: { not: null } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const [users, setting, sent] = isAdmin
    ? await Promise.all([
        prisma.user.findMany({
          where: { active: true, id: { not: user.id } },
          orderBy: [{ role: "desc" }, { createdAt: "asc" }],
          select: { id: true, name: true, role: true },
        }),
        prisma.setting.findUnique({ where: { id: 1 } }),
        prisma.letter.findMany({
          orderBy: { createdAt: "desc" },
          take: 100,
          include: { recipient: { select: { name: true } } },
        }),
      ])
    : [[], null, []];

  // 同意書が未対応(同意も「同意しない」もまだ)の人数(送り直しの宛先)
  const pendingConsentCount = isAdmin
    ? await prisma.user.count({
        where: {
          active: true,
          letters: {
            some: {
              kind: "PROCEDURE",
              procedureType: "CONSENT",
              completedAt: null,
              declinedAt: null,
              withdrawnAt: null,
            },
          },
        },
      })
    : 0;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">📮 おてがみBOX</h1>
        <p className="text-sm text-gray-500 mt-1">
          {isAdmin
            ? "届いたおてがみや申請・期限が迫っているタスクを1件ずつ確認できます"
            : "管理者からのおてがみや、未着手・期限が迫っているタスクを1件ずつ確認できます"}
        </p>
      </div>
      <NotificationViewer notifications={notifications} />

      {isAdmin && (
        <>
          <LetterComposer
            users={users}
            companyName={setting?.companyName ?? "いとう開発部"}
            advanceFeeEnabled={setting?.advanceFeeEnabled ?? false}
            pendingConsentCount={pendingConsentCount}
          />
          <section className="bg-white rounded-xl border border-gray-200 p-5">
            <h2 className="font-semibold mb-3">送信したおてがみ</h2>
            {sent.length === 0 ? (
              <p className="text-sm text-gray-400">まだ送信していません</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500 border-b border-gray-100">
                      <th className="py-2 pr-3 font-medium">送信日時</th>
                      <th className="py-2 pr-3 font-medium">宛先</th>
                      <th className="py-2 pr-3 font-medium">種類</th>
                      <th className="py-2 pr-3 font-medium">件名</th>
                      <th className="py-2 font-medium">状況</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sent.map((l) => {
                      const st = statusOf(l);
                      return (
                        <tr key={l.id} className="border-b border-gray-50">
                          <td className="py-2 pr-3 whitespace-nowrap text-gray-500">
                            {formatDateTime(l.createdAt)}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">{l.recipient.name}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">{kindLabel(l)}</td>
                          <td className="py-2 pr-3">{l.title}</td>
                          <td className={`py-2 min-w-48 ${st.cls}`}>
                            {st.label}
                            {l.declinedAt && l.declineReason && (
                              <p className="text-xs text-gray-600 whitespace-pre-wrap mt-1">
                                理由: {l.declineReason}
                              </p>
                            )}
                            {l.completedAt && (
                              <details>
                                <summary className="cursor-pointer text-xs text-gray-500">
                                  署名と証跡を見る
                                </summary>
                                <SignatureProof l={l} />
                              </details>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {history.length > 0 && (
        <section className="bg-white rounded-xl border border-gray-200 p-5">
          <h2 className="font-semibold mb-3">これまでのおてがみ</h2>
          <ul className="space-y-2">
            {history.map((l) => {
              const st = statusOf(l);
              return (
                <li key={l.id}>
                  <details className="rounded-lg border border-gray-100 px-3 py-2">
                    <summary className="cursor-pointer text-sm flex flex-wrap gap-x-3">
                      <span className="font-medium">{l.title}</span>
                      <span className="text-gray-400">
                        {kindLabel(l)} ・ {l.senderName} ・ {formatDateTime(l.createdAt)}
                      </span>
                      <span className={st.cls}>{st.label}</span>
                    </summary>
                    <div className="whitespace-pre-wrap text-sm text-gray-700 mt-2 max-h-80 overflow-y-auto">
                      {l.body}
                    </div>
                    {l.declinedAt && l.declineReason && (
                      <p className="text-xs text-gray-600 whitespace-pre-wrap mt-2">
                        同意しない理由: {l.declineReason}
                      </p>
                    )}
                    <SignatureProof l={l} />
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
