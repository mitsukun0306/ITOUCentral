import { prisma } from "@/lib/db";
import type { SessionUser } from "@/lib/auth";
import { PROCEDURE_LABEL } from "@/lib/letters";

export type NotificationKind =
  | "LETTER_PROCEDURE" // おてがみ: 事務手続き(未完了)
  | "LETTER_MESSAGE" // おてがみ: メッセージ(未読)
  | "PAYOUT_CHANGE_REQUEST" // 支払いの変更(先送り・分割)のお願い(本人の返事待ち)
  | "TASK_DECLINED" // タスクの依頼が拒否され、担当者がいないまま(管理者向け)
  | "ADVANCE_REQUEST" // 前払いの申請(管理者向け。振り込み待ち)
  | "COMPLETION_REQUEST" // タスク完了申請(管理者向け)
  | "ATTENDANCE_EDIT_REQUEST" // 勤怠変更申請(管理者向け)
  | "EXPENSE_REQUEST" // 経費申請(管理者向け)
  | "DEADLINE_OVERDUE" // 期限超過
  | "DEADLINE_SOON" // 期限接近
  | "TODO"; // 未着手

export type AppNotification = {
  id: string;
  kind: NotificationKind;
  title: string;
  detail: string;
  href: string;
  linkLabel: string;
  dueDate: string | null;
  /** おてがみ(管理者からのメッセージ / 事務手続き)の場合のみ */
  letter?: {
    id: string;
    body: string;
    senderName: string;
    createdAt: string;
    procedureLabel: string | null;
    /** 同意書(項目ごとの同意・本人確認・本名の署名が必要) */
    isConsent: boolean;
    /** 同意書: 本人の本名が登録されているか(未登録だと同意できない) */
    legalNameRegistered: boolean;
  };
};

/**
 * 現在のユーザー向け「おてがみBOX」の項目を、優先度順に並べて返す。
 * - 共通: 未完了の事務手続き → 未読のメッセージ(管理者から届いたおてがみ)
 * - 管理者: 完了申請 → 勤怠変更申請 → 期限超過 → 期限接近
 * - メンバー: 期限超過 → 期限接近 → 未着手(自分の担当分)
 */
export async function getNotifications(
  user: SessionUser,
): Promise<AppNotification[]> {
  const now = new Date();
  // 期限の10日前から通知(カウントダウン表示と揃える)
  const soon = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);

  const list: AppNotification[] = [];
  const seen = new Set<string>();
  const isAdmin = user.role === "ADMIN";

  // --- 共通: 管理者から届いたおてがみ(未完了の手続き → 未読メッセージ) ---
  const letters = await prisma.letter.findMany({
    where: {
      recipientId: user.id,
      OR: [
        { kind: "PROCEDURE", completedAt: null, declinedAt: null, withdrawnAt: null },
        { kind: "MESSAGE", readAt: null },
      ],
    },
    orderBy: { createdAt: "asc" },
  });
  const legalNameRegistered = letters.some((l) => l.procedureType === "CONSENT")
    ? Boolean(
        (
          await prisma.user.findUnique({
            where: { id: user.id },
            select: { legalName: true },
          })
        )?.legalName,
      )
    : false;
  const letterItems = (procedure: boolean) =>
    letters
      .filter((l) => (l.kind === "PROCEDURE") === procedure)
      .map<AppNotification>((l) => ({
        id: `letter-${l.id}`,
        kind: procedure ? "LETTER_PROCEDURE" : "LETTER_MESSAGE",
        title: l.title,
        detail: `${l.senderName} より`,
        href: "/notifications",
        linkLabel: "",
        dueDate: null,
        letter: {
          id: l.id,
          body: l.body,
          senderName: l.senderName,
          createdAt: l.createdAt.toISOString(),
          procedureLabel: l.procedureType ? PROCEDURE_LABEL[l.procedureType] : null,
          isConsent: l.procedureType === "CONSENT",
          legalNameRegistered,
        },
      }));
  list.push(...letterItems(true), ...letterItems(false));

  // --- 共通: 自分あての支払いの変更のお願い(返事待ち) ---
  const payoutChanges = await prisma.payoutChangeRequest.findMany({
    where: { userId: user.id, status: "PENDING" },
    include: { task: { select: { title: true } } },
    orderBy: { createdAt: "asc" },
  });
  for (const r of payoutChanges) {
    list.push({
      id: `payout-change-${r.id}`,
      kind: "PAYOUT_CHANGE_REQUEST",
      title: r.kind === "SPLIT" ? "分割払いのお願い" : "支払いの先送りのお願い",
      detail: r.task.title,
      href: "/payroll",
      linkLabel: "給与を開いて返事する",
      dueDate: null,
    });
  }

  // --- 管理者: タスク完了申請 ---
  if (isAdmin) {
    const reviews = await prisma.task.findMany({
      where: { status: "REVIEW" },
      include: { assignee: { select: { name: true } } },
      orderBy: { updatedAt: "asc" },
    });
    for (const t of reviews) {
      list.push({
        id: `review-${t.id}`,
        kind: "COMPLETION_REQUEST",
        title: "タスク完了申請",
        detail: `${t.title}(申請者: ${t.assignee?.name ?? "未割当"})`,
        href: "/tasks",
        linkLabel: "タスクを開く",
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      });
      seen.add(t.id);
    }

    // --- 管理者: 依頼が拒否され、まだ次の担当者が決まっていないタスク ---
    const declined = await prisma.task.findMany({
      where: { assigneeId: null, status: "TODO", declines: { some: {} } },
      include: { declines: { orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { updatedAt: "asc" },
    });
    for (const t of declined) {
      const d = t.declines[0];
      list.push({
        id: `declined-${t.id}`,
        kind: "TASK_DECLINED",
        title: "タスクの依頼が拒否されました",
        detail: `${t.title}(${d.userName} さん${d.reason ? ` / 理由: ${d.reason}` : ""})`,
        href: "/tasks",
        linkLabel: "タスクを開いて担当者を決める",
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      });
      seen.add(t.id);
    }

    // --- 管理者: 前払いの申請(振り込み待ち) ---
    const advances = await prisma.advanceRequest.findMany({
      where: { status: "REQUESTED" },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
    for (const a of advances) {
      list.push({
        id: `advance-${a.id}`,
        kind: "ADVANCE_REQUEST",
        title: "前払いの申請",
        detail: `${a.user.name} / ${a.year}年${a.month}月分から ¥${a.amount.toLocaleString("ja-JP")}`,
        href: "/payroll",
        linkLabel: "給与を開く",
        dueDate: null,
      });
    }

    // --- 管理者: 勤怠変更申請 ---
    const attReqs = await prisma.attendance.findMany({
      where: { editRequested: true },
      include: { user: { select: { name: true } } },
      orderBy: { reqAt: "asc" },
    });
    for (const a of attReqs) {
      list.push({
        id: `att-${a.id}`,
        kind: "ATTENDANCE_EDIT_REQUEST",
        title: "勤怠の変更申請",
        detail: `${a.user.name} / ${a.workDate.toLocaleDateString("ja-JP")}`,
        href: `/attendance?member=${a.userId}`,
        linkLabel: "勤怠を開く",
        dueDate: null,
      });
    }

    // --- 管理者: 経費申請(承認待ち) ---
    const expenses = await prisma.expenseRequest.findMany({
      where: { status: "PENDING" },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
    for (const x of expenses) {
      list.push({
        id: `expense-${x.id}`,
        kind: "EXPENSE_REQUEST",
        title: "経費申請",
        detail: `${x.title} / ${x.user.name}`,
        href: "/benefits",
        linkLabel: "福利厚生を開く",
        dueDate: null,
      });
    }
  }

  // --- 期限(超過・接近)。管理者は全体、メンバーは自分の担当のみ。DONE は除外 ---
  const deadlineTasks = await prisma.task.findMany({
    where: {
      status: { not: "DONE" },
      dueDate: { not: null, lt: soon },
      ...(isAdmin ? {} : { assigneeId: user.id }),
    },
    include: { assignee: { select: { name: true } } },
    orderBy: { dueDate: "asc" },
  });

  const overdue: AppNotification[] = [];
  const dueSoon: AppNotification[] = [];
  for (const t of deadlineTasks) {
    if (!t.dueDate || seen.has(t.id)) continue;
    seen.add(t.id);
    const who = isAdmin ? `担当: ${t.assignee?.name ?? "未割当"}` : "";
    // 期限(JST 0:00)を過ぎていれば超過。1分でも過ぎたら遅延扱い。
    const isOverdue = t.dueDate.getTime() <= now.getTime();
    const n: AppNotification = {
      id: `deadline-${t.id}`,
      kind: isOverdue ? "DEADLINE_OVERDUE" : "DEADLINE_SOON",
      title: isOverdue ? "期限超過" : "期限が近づいています",
      detail: [t.title, who].filter(Boolean).join(" / "),
      href: "/tasks",
      linkLabel: "タスクを開く",
      dueDate: t.dueDate.toISOString(),
    };
    (isOverdue ? overdue : dueSoon).push(n);
  }
  list.push(...overdue, ...dueSoon);

  // --- メンバー: 未着手(自分の担当) ---
  if (!isAdmin) {
    const todos = await prisma.task.findMany({
      where: { assigneeId: user.id, status: "TODO" },
      orderBy: { createdAt: "asc" },
    });
    for (const t of todos) {
      if (seen.has(t.id)) continue; // 期限通知と重複させない
      seen.add(t.id);
      list.push({
        id: `todo-${t.id}`,
        kind: "TODO",
        title: "未着手のタスク",
        detail: t.title,
        href: "/tasks",
        linkLabel: "タスクを開く",
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      });
    }
  }

  return list;
}

/** バッジ表示用の件数(getNotifications と同じ基準) */
export async function countNotifications(user: SessionUser): Promise<number> {
  const notifications = await getNotifications(user);
  return notifications.length;
}
