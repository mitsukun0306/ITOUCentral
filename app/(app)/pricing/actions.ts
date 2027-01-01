"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { yen } from "@/lib/format";
import { taskAmount } from "@/lib/reward";
import { fetchYorisoiFunds } from "@/lib/funds";
import { loadPricingPicture } from "@/lib/pricing-data";
import { askPricingAi, pricingAiConfigured } from "@/lib/pricing-ai";
import {
  normalizeProposal,
  rewardFieldsFor,
  ruleBasedProposal,
  type ProposalItem,
} from "@/lib/pricing";

export type PricingState = { error?: string; ok?: string };

const MAX_BUDGET = 1_000_000_000;

const monthSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

async function requireAdmin() {
  const user = await requireUser();
  return user.role === "ADMIN" ? user : null;
}

function refresh() {
  revalidatePath("/pricing");
}

/** 予算を手入力で保存 */
export async function saveBudget(
  _prev: PricingState,
  formData: FormData,
): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  const parsed = monthSchema
    .extend({
      amount: z.coerce
        .number("金額を入力してください")
        .int("金額は整数(円)で入力してください")
        .min(0, "金額は 0 以上で入力してください")
        .max(MAX_BUDGET, "金額が大きすぎます"),
    })
    .safeParse({
      year: formData.get("year"),
      month: formData.get("month"),
      amount: formData.get("amount") || undefined,
    });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "入力エラー" };
  }
  const { year, month, amount } = parsed.data;
  await prisma.monthlyBudget.upsert({
    where: { year_month: { year, month } },
    update: { amount, source: "MANUAL", note: null },
    create: { year, month, amount, source: "MANUAL" },
  });
  await logAudit(admin, "予算を設定", `${year}年${month}月 ${yen(amount)}(手入力)`);
  refresh();
  return { ok: "予算を保存しました" };
}

/** Yorisoi から「開発部に回せるお金」(使える残り − これからの生活費の予想)を取得して、その月の予算にする */
export async function importBudgetFromYorisoi(
  _prev: PricingState,
  formData: FormData,
): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  const parsed = monthSchema.safeParse({
    year: formData.get("year"),
    month: formData.get("month"),
  });
  if (!parsed.success) return { error: "対象の月が正しくありません" };
  const { year, month } = parsed.data;

  const funds = await fetchYorisoiFunds();
  if (!funds.ok) return { error: funds.error };
  const amount = Math.min(funds.amount, MAX_BUDGET);
  await prisma.monthlyBudget.upsert({
    where: { year_month: { year, month } },
    update: { amount, source: "YORISOI", note: funds.note },
    create: { year, month, amount, source: "YORISOI", note: funds.note },
  });
  // 監査ログは管理者全員が見られるため、家計から来た金額そのものは書かない
  await logAudit(admin, "予算を設定", `${year}年${month}月(Yorisoi から取得)`);
  refresh();
  if (funds.deficit) {
    // 0 円は「取得に成功した金額」ではなく、マイナスを 0 円に置き換えた結果。理由と確かめ方を伝える
    return {
      ok: "Yorisoi の計算では、これからの生活費の予想が「使える残り」を上回るため、予算は 0 円になりました。内訳の確認と、生活費の予想の変更は、Yorisoi の「お金」タブの「開発部に回せるお金」でできます。",
    };
  }
  return { ok: `Yorisoi から取得しました(${yen(amount)})` };
}

/** 料金の提案を作って保存する(タスクの金額はまだ変えない) */
export async function generateProposal(
  _prev: PricingState,
  formData: FormData,
): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  const parsed = monthSchema.safeParse({
    year: formData.get("year"),
    month: formData.get("month"),
  });
  if (!parsed.success) return { error: "対象の月が正しくありません" };
  const { year, month } = parsed.data;

  const picture = await loadPricingPicture(year, month);
  if (!picture.budget || picture.available === null) {
    return { error: "先にこの月の予算を設定してください" };
  }
  if (picture.openTasks.length === 0) {
    return { error: "この月に支払う見込みの未完了タスクがありません" };
  }

  let raw = ruleBasedProposal(picture.openTasks, picture.available);
  let engine = "rule";
  let notice = "";
  if (formData.get("useAi") === "1" && pricingAiConfigured()) {
    const ai = await askPricingAi({
      year,
      month,
      budget: picture.budget.amount,
      committed: picture.committed.total,
      available: picture.available,
      tasks: picture.openTasks,
      history: picture.history,
    });
    if (ai.ok) {
      raw = ai.raw;
      engine = `ai:${ai.model}`;
    } else {
      notice = `${ai.error} かわりに、計算だけで作った案を表示しています。`;
    }
  }

  const proposal = normalizeProposal(raw, picture.openTasks, picture.available);
  await prisma.pricingProposal.create({
    data: {
      year,
      month,
      budget: picture.budget.amount,
      committed: picture.committed.total,
      engine,
      summary: proposal.summary,
      items: proposal.items,
      createdById: admin.id,
    },
  });
  await logAudit(
    admin,
    "料金の提案を作成",
    `${year}年${month}月 / ${engine === "rule" ? "計算のみ" : "AI"} / ${proposal.items.length}件`,
  );
  refresh();
  return notice ? { error: notice } : { ok: "提案を作りました" };
}

/** 提案のうち1タスクぶんを、実際のタスクの報酬に反映する */
export async function applyProposalItem(
  proposalId: string,
  taskId: string,
): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };

  const proposal = await prisma.pricingProposal.findUnique({
    where: { id: proposalId },
  });
  const item = (proposal?.items as ProposalItem[] | undefined)?.find(
    (i) => i.taskId === taskId,
  );
  if (!proposal || !item || item.defer) return { error: "提案が見つかりません" };

  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) return { error: "タスクが見つかりません" };
  if (task.status !== "TODO" && task.status !== "IN_PROGRESS") {
    return {
      error: "このタスクはすでに完了申請・完了しているため、報酬を変えられません",
    };
  }
  const current = taskAmount(task);
  if (current !== item.before) {
    return {
      error:
        "提案を作ったあとに、このタスクの報酬が変わっています。提案を作り直してください",
    };
  }
  if (current === item.amount) return { ok: "変更はありません" };

  await prisma.task.update({
    where: { id: taskId },
    data: rewardFieldsFor(task, item.amount),
  });
  await logAudit(
    admin,
    "タスクの報酬を変更(料金提案を反映)",
    `${task.title}: ${yen(current)} → ${yen(item.amount)}`,
  );
  revalidatePath("/pricing");
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  revalidatePath("/payroll");
  return { ok: "反映しました" };
}
