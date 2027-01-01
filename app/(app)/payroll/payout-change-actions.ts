"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { applyChangeOps, changeBlocker, describeChange } from "@/lib/payout-change";

export type PayoutChangeState = { error?: string; ok?: string };

/**
 * 支払いの変更(先送り・分割)のお願いに、本人が返事をする。
 * 承諾したときだけ反映する。承諾しなければ元のまま。
 */
export async function respondPayoutChange(
  id: string,
  agree: boolean,
): Promise<PayoutChangeState> {
  const user = await requireUser();
  const req = await prisma.payoutChangeRequest.findUnique({
    where: { id },
    include: { task: true },
  });
  // 自分あてのお願いだけ返事できる
  if (!req || req.userId !== user.id || req.status !== "PENDING") {
    return { error: "このお願いは見つからないか、すでに返事済みです" };
  }
  const { task, ...request } = req;
  const done = () => {
    for (const p of ["/payroll", "/pricing", "/tasks", "/dashboard", "/notifications"]) {
      revalidatePath(p);
    }
  };
  const summary = `${task.title}: ${describeChange(request)}`;

  if (!agree) {
    await prisma.payoutChangeRequest.update({
      where: { id },
      data: { status: "DECLINED", decidedAt: new Date() },
    });
    await logAudit(user, "支払いの変更を承諾しない", summary);
    done();
    return { ok: "承諾しないと返事しました。支払いは元の予定のままです。" };
  }

  // お願いの前提が変わっていたら、反映せずに無効にする
  const blocker = await changeBlocker(request, task);
  if (blocker) {
    await prisma.payoutChangeRequest.update({
      where: { id },
      data: { status: "CANCELED", decidedAt: new Date() },
    });
    done();
    return { error: `${blocker}。このお願いは無効になりました。支払いは変わっていません。` };
  }

  await prisma.$transaction([
    ...applyChangeOps(request),
    prisma.payoutChangeRequest.update({
      where: { id },
      data: { status: "AGREED", decidedAt: new Date() },
    }),
  ]);
  await logAudit(user, "支払いの変更を承諾", summary);
  done();
  return { ok: "承諾しました。支払いの予定を変更しました。" };
}
