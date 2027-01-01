"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { yen } from "@/lib/format";
import { getSetting } from "@/lib/payroll";
import {
  ADVANCE_DEDUCTION_LABEL,
  advanceAmountError,
  advanceConsentText,
  advanceFee,
  todayJst,
} from "@/lib/advance";
import { advanceOffer, outstandingAdvance } from "@/lib/advance-data";

export type AdvanceState = { error?: string; ok?: string };

const done = () => {
  for (const p of ["/payroll", "/dashboard", "/notifications"]) revalidatePath(p);
};

const requestSchema = z.object({
  target: z.string().regex(/^\d{4}-(0?[1-9]|1[0-2])$/),
  amount: z.coerce.number().int(),
  // 画面に出ていた手数料。サーバーで計算し直した額と違えば、承諾を受け付けない
  shownFee: z.coerce.number().int().min(0),
  agree: z.literal("on"),
});

/**
 * 前払いを申請する(本人)。手数料・受取額・天引き額を見て、承諾のチェックを入れたときだけ受け付ける。
 * この時点では天引きは作らない。管理者が振り込みを記録したときに作る。
 */
export async function requestAdvance(
  _prev: AdvanceState,
  formData: FormData,
): Promise<AdvanceState> {
  const user = await requireUser();
  const parsed = requestSchema.safeParse({
    target: formData.get("target"),
    amount: formData.get("amount"),
    shownFee: formData.get("shownFee"),
    agree: formData.get("agree"),
  });
  if (!parsed.success) {
    return {
      error:
        formData.get("agree") === "on"
          ? "前払い額を入力してください"
          : "内容を確認して、承諾のチェックを入れてください",
    };
  }
  const { target, amount, shownFee } = parsed.data;
  const [year, month] = target.split("-").map(Number);
  const today = todayJst();

  const offer = await advanceOffer(user.id, { year, month }, today);
  if (!offer) return { error: "この月の給与は、前払いの対象ではありません" };
  const amountError = advanceAmountError(amount, offer.available);
  if (amountError) return { error: amountError };

  const setting = await getSetting();
  const fee = advanceFee({
    amount,
    outstanding: await outstandingAdvance(user.id, today),
    today,
    payDate: offer.payDate,
    enabled: setting.advanceFeeEnabled,
  });
  if (fee.fee !== shownFee) {
    return {
      error: `手数料が画面の表示(${yen(shownFee)})から ${yen(fee.fee)} に変わりました。ページを読み込み直して、もう一度確認してください。申請はしていません。`,
    };
  }

  const consentText = advanceConsentText({ year, month, amount, payDate: offer.payDate, fee });
  await prisma.advanceRequest.create({
    data: {
      userId: user.id,
      year,
      month,
      amount,
      fee: fee.fee,
      payDate: offer.payDate,
      consentAt: new Date(),
      consentText,
    },
  });
  await logAudit(
    user,
    "前払いを申請(条件を承諾)",
    `${year}年${month}月分 ${yen(amount)} 手数料${yen(fee.fee)}`,
  );
  done();
  return { ok: "前払いを申請しました。管理者が振り込むと、その月の給与に天引きが登録されます。" };
}

/** 振り込まれる前なら、本人が申請を取り下げられる */
export async function cancelAdvance(id: string): Promise<AdvanceState> {
  const user = await requireUser();
  const req = await prisma.advanceRequest.findUnique({ where: { id } });
  if (!req || req.userId !== user.id || req.status !== "REQUESTED") {
    return { error: "この申請は見つからないか、すでに処理されています" };
  }
  await prisma.advanceRequest.update({
    where: { id },
    data: { status: "CANCELED", decidedAt: new Date(), decidedById: user.id },
  });
  await logAudit(user, "前払いの申請を取り下げ", `${req.year}年${req.month}月分 ${yen(req.amount)}`);
  done();
  return { ok: "申請を取り下げました。天引きはありません。" };
}

async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new Error("権限がありません");
  return user;
}

/**
 * 前払いを振り込んだことを記録する(管理者)。ここで初めて、対象の給与月に天引きを作る。
 * 手数料は振り込んだ日で計算し直し、本人が承諾した額を超えない。
 * 実際の振り込みはアプリの外で行う。振り込む額 = 前払い額 − 手数料。
 */
export async function payAdvance(id: string): Promise<AdvanceState> {
  const admin = await requireAdmin();
  const req = await prisma.advanceRequest.findUnique({
    where: { id },
    include: { user: { select: { name: true } } },
  });
  if (!req || req.status !== "REQUESTED") {
    return { error: "この申請は見つからないか、すでに処理されています" };
  }
  const today = todayJst();
  const pay = { year: req.year, month: req.month };
  const offer = await advanceOffer(req.userId, pay, today, req.id);
  if (!offer) {
    return {
      error: "この月は支給日を過ぎたか、給与が確定済みのため、前払いにできません。申請を断ってください。",
    };
  }
  if (req.amount > offer.available) {
    return {
      error: `申請のあとで報酬や天引きが変わり、前払いできる額が ${yen(offer.available)} になりました(申請は ${yen(req.amount)})。申請を断って、本人に申請し直してもらってください。`,
    };
  }
  const setting = await getSetting();
  const now = advanceFee({
    amount: req.amount,
    outstanding: await outstandingAdvance(req.userId, today, req.id),
    today,
    payDate: offer.payDate,
    enabled: setting.advanceFeeEnabled,
  });
  const paidFee = Math.min(req.fee, now.fee);
  const receive = req.amount - paidFee;

  await prisma.$transaction(async (tx) => {
    // 二重に記録しないよう、申請中のものだけを更新する
    const locked = await tx.advanceRequest.updateMany({
      where: { id, status: "REQUESTED" },
      data: { status: "PAID" },
    });
    if (locked.count !== 1) throw new Error("この申請はすでに処理されています");
    const deduction = await tx.payrollDeduction.create({
      data: {
        userId: req.userId,
        year: req.year,
        month: req.month,
        label: ADVANCE_DEDUCTION_LABEL,
        amount: req.amount,
        note: `${today} に前払い(振込 ${yen(receive)}・手数料 ${yen(paidFee)})。本人が ${todayJst(req.consentAt)} に承諾`,
        createdById: admin.id,
      },
    });
    await tx.advanceRequest.update({
      where: { id },
      data: {
        paidFee,
        paidAt: new Date(),
        decidedAt: new Date(),
        decidedById: admin.id,
        deductionId: deduction.id,
        payDate: offer.payDate,
      },
    });
  });
  await logAudit(
    admin,
    "前払いの振り込みを記録",
    `${req.user.name} ${req.year}年${req.month}月分 ${yen(req.amount)}(振込 ${yen(receive)}・手数料 ${yen(paidFee)})`,
  );
  done();
  return {
    ok: `${req.user.name} さんへの前払いを記録しました。振り込む額は ${yen(receive)}(手数料 ${yen(paidFee)})です。${req.year}年${req.month}月分の給与に ${yen(req.amount)} の天引きを登録しました。`,
  };
}

/** 申請を断る(管理者)。天引きは作らない */
export async function rejectAdvance(id: string): Promise<AdvanceState> {
  const admin = await requireAdmin();
  const req = await prisma.advanceRequest.findUnique({
    where: { id },
    include: { user: { select: { name: true } } },
  });
  if (!req || req.status !== "REQUESTED") {
    return { error: "この申請は見つからないか、すでに処理されています" };
  }
  await prisma.advanceRequest.update({
    where: { id },
    data: { status: "REJECTED", decidedAt: new Date(), decidedById: admin.id },
  });
  await logAudit(admin, "前払いの申請を断る", `${req.user.name} ${req.year}年${req.month}月分 ${yen(req.amount)}`);
  done();
  return { ok: "申請を断りました。天引きはありません。" };
}

/**
 * 振り込みの記録を取り消す(管理者)。実際には振り込まなかった場合などに使い、天引きも消す。
 * 給与が確定済みの月は取り消せない。
 */
export async function revertAdvance(id: string): Promise<AdvanceState> {
  const admin = await requireAdmin();
  const req = await prisma.advanceRequest.findUnique({
    where: { id },
    include: { user: { select: { name: true } } },
  });
  if (!req || req.status !== "PAID") {
    return { error: "この前払いは見つからないか、振り込み済みではありません" };
  }
  const payroll = await prisma.payroll.findUnique({
    where: { userId_year_month: { userId: req.userId, year: req.year, month: req.month } },
    select: { status: true },
  });
  if (payroll?.status === "CONFIRMED") {
    return {
      error: `${req.year}年${req.month}月の給与は確定済みのため、取り消せません(先に確定解除してください)`,
    };
  }
  await prisma.$transaction([
    prisma.advanceRequest.update({
      where: { id },
      data: { status: "CANCELED", decidedAt: new Date(), decidedById: admin.id, deductionId: null },
    }),
    ...(req.deductionId
      ? [prisma.payrollDeduction.deleteMany({ where: { id: req.deductionId } })]
      : []),
  ]);
  await logAudit(
    admin,
    "前払いの振り込みの記録を取り消し",
    `${req.user.name} ${req.year}年${req.month}月分 ${yen(req.amount)}`,
  );
  done();
  return { ok: "振り込みの記録を取り消し、天引きを消しました。" };
}
