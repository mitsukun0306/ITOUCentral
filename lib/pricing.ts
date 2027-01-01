// 料金提案の計算(DB にも AI にも依存しない純粋関数)。
// AI が出した金額はそのまま信用せず、ここで「予算を超えない・整数円・実際に設定できる額」に直す。
import { taskAmount, type RewardTask } from "@/lib/reward";
import { toJstDateInput } from "@/lib/format";

/** 提案額を丸める単位(円) */
export const PRICE_STEP = 100;

export type PricingTask = RewardTask & {
  id: string;
  title: string;
  description: string | null;
  status: "TODO" | "IN_PROGRESS";
  assigned: boolean;
  dueDate: Date | null;
};

/** 1タスクぶんの提案(画面表示・保存用) */
export type ProposalItem = {
  taskId: string;
  title: string;
  /** 現在の報酬額(円) */
  before: number;
  /** 提案する報酬額(円)。タスクに実際に設定できる額に直してある */
  amount: number;
  /** true なら、金額を変えるのではなく「来月に回す」ことを勧めている(今月の合計には数えない) */
  defer: boolean;
  reason: string;
};

export type Proposal = { summary: string; items: ProposalItem[] };

/** AI(またはルール)が出した、直す前の提案 */
export type RawProposal = {
  summary: string;
  items: { taskId: string; amount: number; reason: string; defer?: boolean }[];
};

/**
 * タスクの報酬がどの月の支払いになる見込みか。
 * 支給月の指定があればその月。無ければ期限の月(過ぎていれば今月)、期限も無ければ今月。
 */
export function expectedPayoutMonth(
  task: {
    payoutYear: number | null;
    payoutMonth: number | null;
    dueDate: Date | null;
  },
  now: { year: number; month: number },
): { year: number; month: number } {
  if (task.payoutYear != null && task.payoutMonth != null) {
    return { year: task.payoutYear, month: task.payoutMonth };
  }
  if (task.dueDate) {
    const ymd = toJstDateInput(task.dueDate);
    const due = { year: Number(ymd.slice(0, 4)), month: Number(ymd.slice(5, 7)) };
    const isFuture =
      due.year > now.year || (due.year === now.year && due.month > now.month);
    if (isFuture) return due;
  }
  return now;
}

/** 報酬額を amount にするための、タスクの入力値(方式は変えない) */
export function rewardFieldsFor(
  task: RewardTask,
  amount: number,
): Pick<RewardTask, "fixedReward" | "deposit" | "unitPrice"> {
  const target = Math.max(0, Math.floor(amount));
  if (task.rewardType === "FIXED") {
    return { fixedReward: target, deposit: task.deposit, unitPrice: task.unitPrice };
  }
  // 手付金 + 単価 × 成果量: 成果量は実績なので変えない。手付金を保ち、単価で合わせる
  if (task.quantity <= 0 || task.deposit >= target) {
    return {
      fixedReward: task.fixedReward,
      deposit: target,
      unitPrice: task.quantity <= 0 ? task.unitPrice : 0,
    };
  }
  return {
    fixedReward: task.fixedReward,
    deposit: task.deposit,
    unitPrice: Math.floor((target - task.deposit) / task.quantity),
  };
}

/** amount を設定したとき、実際の報酬額がいくらになるか(単価の端数で少し下がることがある) */
export function achievableAmount(task: RewardTask, amount: number): number {
  return taskAmount({ ...task, ...rewardFieldsFor(task, amount) });
}

const roundDown = (v: number) => Math.floor(v / PRICE_STEP) * PRICE_STEP;

/**
 * 提案を、使える額(available)に収まる実際に設定できる額へ直す。
 * - 知らないタスク・重複は捨て、提案の無いタスクは現状維持として補う
 * - 金額は 100円単位の 0 以上の整数に丸める
 * - 「来月に回す」とされたタスクは金額を変えず、今月の合計から外す
 * - 合計が使える額を超えたら、全体を同じ割合で下げる
 */
export function normalizeProposal(
  raw: RawProposal,
  tasks: PricingTask[],
  available: number,
): Proposal {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const picked = new Map<
    string,
    { amount: number; reason: string; defer: boolean }
  >();
  for (const it of raw.items) {
    if (!byId.has(it.taskId) || picked.has(it.taskId)) continue;
    const amount = Number.isFinite(it.amount) ? Math.max(0, it.amount) : 0;
    picked.set(it.taskId, {
      amount,
      reason: it.reason.trim().slice(0, 400),
      defer: it.defer === true,
    });
  }

  const room = Math.max(0, available);
  const sum = [...picked.values()].reduce(
    (s, p) => s + (p.defer ? 0 : p.amount),
    0,
  );
  const missing = tasks.filter((t) => !picked.has(t.id));
  const missingSum = missing.reduce((s, t) => s + taskAmount(t), 0);
  const total = sum + missingSum;
  const ratio = total > room && total > 0 ? room / total : 1;

  const items = tasks.map((t): ProposalItem => {
    const before = taskAmount(t);
    const p = picked.get(t.id);
    if (p?.defer) {
      return {
        taskId: t.id,
        title: t.title,
        before,
        amount: before,
        defer: true,
        reason: p.reason || "今月の予算に収まらないため、来月に回すことを勧めます。",
      };
    }
    const wanted = (p ? p.amount : before) * ratio;
    const amount = achievableAmount(t, roundDown(wanted));
    let reason = p?.reason || "提案が無かったため、現在の額のままにしています。";
    if (ratio < 1) reason += "(予算に収めるため、全体を同じ割合で下げています)";
    return { taskId: t.id, title: t.title, before, amount, defer: false, reason };
  });
  return { summary: raw.summary.trim().slice(0, 1200), items };
}

/**
 * AI を使わないときの提案。
 * - 予算に収まっていれば金額は変えない(根拠なく上げることはしない)
 * - 足りないときは、まず担当者が決まっていないタスクを同じ割合で下げる
 *   (担当者が決まっているタスクは、金額を伝えたうえで進めているため)
 * - それでも足りないときだけ、担当者が決まっているタスクも同じ割合で下げる
 */
export function ruleBasedProposal(
  tasks: PricingTask[],
  available: number,
): RawProposal {
  const sumOf = (list: PricingTask[]) =>
    list.reduce((s, t) => s + taskAmount(t), 0);
  const total = sumOf(tasks);
  const room = Math.max(0, available);
  if (total <= room) {
    return {
      summary:
        "未完了タスクの報酬の合計は、使える額に収まっています。金額は変えていません。",
      items: tasks.map((t) => ({
        taskId: t.id,
        amount: taskAmount(t),
        reason: "予算に収まっているため、現在の額のままです。",
      })),
    };
  }

  const assignedTotal = sumOf(tasks.filter((t) => t.assigned));
  const openTotal = total - assignedTotal;
  if (assignedTotal <= room && openTotal > 0) {
    const ratio = (room - assignedTotal) / openTotal;
    return {
      summary: `未完了タスクの報酬の合計が、使える額を超えています。担当者が決まっているタスクは変えず、担当者が決まっていないタスクを約${Math.round(ratio * 100)}%に下げる案です。`,
      items: tasks.map((t) =>
        t.assigned
          ? {
              taskId: t.id,
              amount: taskAmount(t),
              reason: "担当者が決まっているため、現在の額のままにしています。",
            }
          : {
              taskId: t.id,
              amount: taskAmount(t) * ratio,
              reason:
                "予算に収めるため、担当者が決まっていないタスクを同じ割合で下げています。",
            },
      ),
    };
  }

  const ratio = total > 0 ? room / total : 0;
  return {
    summary: `未完了タスクの報酬の合計が、使える額を大きく超えています。担当者が決まっているタスクだけでも収まらないため、全体を約${Math.round(ratio * 100)}%に下げる案です。タスクを来月に回すことも検討してください。`,
    items: tasks.map((t) => ({
      taskId: t.id,
      amount: taskAmount(t) * ratio,
      reason: "予算に収めるため、ほかのタスクと同じ割合で下げています。",
    })),
  };
}
