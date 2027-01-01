"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { yen, jstMidnight, formatDate } from "@/lib/format";
import { getBenefitToggles, getPaySchedule } from "@/lib/payroll";
import { payrollMonthOf } from "@/lib/pay-schedule";
import { BENEFIT_ITEMS, benefitUnavailableMessage, type BenefitKey } from "@/lib/benefits";

async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new Error("権限がありません");
  return user;
}

/** 項目がオフならメッセージを返す(管理者は管理のため常に操作可) */
async function benefitOffError(
  user: { role: string },
  key: BenefitKey,
): Promise<string | null> {
  if (user.role === "ADMIN") return null;
  const toggles = await getBenefitToggles();
  if (toggles[key]) return null;
  const label = BENEFIT_ITEMS.find((b) => b.key === key)?.label ?? "この機能";
  return benefitUnavailableMessage(label);
}

function revalidateAll() {
  revalidatePath("/benefits");
  revalidatePath("/payroll");
  revalidatePath("/dashboard");
  revalidatePath("/notifications");
}

// ---------- リトリートイベント(管理者) ----------

const eventSchema = z.object({
  title: z.string().min(1, "タイトルは必須です"),
  description: z.string().optional(),
  location: z.string().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "開始日を入力してください"),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export type EventFormState = { error?: string; ok?: boolean };

function toDate(ymd: string): Date {
  return jstMidnight(ymd);
}

export async function createRetreatEvent(
  _prev: EventFormState,
  formData: FormData,
): Promise<EventFormState> {
  const admin = await requireAdmin();
  const parsed = eventSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") || undefined,
    location: formData.get("location") || undefined,
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "入力エラー" };
  }
  const d = parsed.data;
  await prisma.retreatEvent.create({
    data: {
      title: d.title,
      description: d.description ?? null,
      location: d.location ?? null,
      startDate: toDate(d.startDate),
      endDate: d.endDate ? toDate(d.endDate) : null,
    },
  });
  await logAudit(admin, "リトリートイベント追加", d.title);
  revalidateAll();
  return { ok: true };
}

export async function deleteRetreatEvent(id: string) {
  const admin = await requireAdmin();
  const ev = await prisma.retreatEvent.findUnique({ where: { id } });
  await prisma.retreatEvent.delete({ where: { id } });
  await logAudit(admin, "リトリートイベント削除", ev?.title);
  revalidateAll();
}

// ---------- 経費申請 ----------

const expenseSchema = z.object({
  title: z.string().min(1, "件名は必須です"),
  amount: z.coerce.number().int().min(1, "金額を入力してください"),
  category: z.string().optional(),
  incurredOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  note: z.string().optional(),
});

export type ExpenseFormState = { error?: string; ok?: boolean };

/** メンバー/管理者: 経費を申請(PENDING で作成) */
export async function submitExpense(
  _prev: ExpenseFormState,
  formData: FormData,
): Promise<ExpenseFormState> {
  const user = await requireUser();
  const offError = await benefitOffError(user, "expense");
  if (offError) return { error: offError };
  const parsed = expenseSchema.safeParse({
    title: formData.get("title"),
    amount: formData.get("amount"),
    category: formData.get("category") || undefined,
    incurredOn: formData.get("incurredOn") || undefined,
    note: formData.get("note") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "入力エラー" };
  }
  const d = parsed.data;
  await prisma.expenseRequest.create({
    data: {
      userId: user.id,
      title: d.title,
      amount: d.amount,
      category: d.category ?? null,
      incurredOn: d.incurredOn ? toDate(d.incurredOn) : null,
      note: d.note ?? null,
    },
  });
  await logAudit(user, "経費申請", `${d.title} ${yen(d.amount)}`);
  revalidateAll();
  return { ok: true };
}

/**
 * 経費精算は、承認した日を締め日で区切って決まる支給月の給与(厚生費)に加算される。対象月の給与が確定済みだと
 * 承認しても支給されない / 確定額とずれるため、その場合は変更を拒否する。
 */
async function expensePayrollLock(
  userId: string,
  decidedAt: Date,
): Promise<string | null> {
  const { year, month } = payrollMonthOf(await getPaySchedule(), decidedAt);
  const p = await prisma.payroll.findUnique({
    where: { userId_year_month: { userId, year, month } },
    select: { status: true },
  });
  return p?.status === "CONFIRMED"
    ? `${year}年${month}月の給与が確定済みのため、経費精算を変更できません(給与画面で確定解除してから操作してください)`
    : null;
}

export type ExpenseActionResult = { error?: string };

async function decideExpense(
  id: string,
  status: "APPROVED" | "REJECTED",
): Promise<ExpenseActionResult> {
  const admin = await requireAdmin();
  const before = await prisma.expenseRequest.findUnique({ where: { id } });
  if (!before) throw new Error("申請が見つかりません");
  const now = new Date();
  // 承認すると、承認日で決まる支給月の給与に加算 / 承認済みを変更すると、その月の給与から外れる
  const lock =
    (status === "APPROVED" && (await expensePayrollLock(before.userId, now))) ||
    (before.status === "APPROVED" &&
      before.decidedAt &&
      (await expensePayrollLock(before.userId, before.decidedAt)));
  if (lock) return { error: lock };
  const rec = await prisma.expenseRequest.update({
    where: { id },
    data: { status, decidedAt: now },
    include: { user: { select: { name: true } } },
  });
  await logAudit(
    admin,
    status === "APPROVED" ? "経費承認" : "経費却下",
    `${rec.user.name} / ${rec.title} ${yen(rec.amount)}`,
  );
  revalidateAll();
  return {};
}

export async function approveExpense(id: string) {
  return decideExpense(id, "APPROVED");
}

export async function rejectExpense(id: string) {
  return decideExpense(id, "REJECTED");
}

/** 申請の取消/削除。本人は未承認のみ、管理者は任意に削除可。 */
export async function deleteExpense(id: string): Promise<ExpenseActionResult> {
  const user = await requireUser();
  const rec = await prisma.expenseRequest.findUnique({
    where: { id },
    include: { user: { select: { name: true } } },
  });
  if (!rec) throw new Error("申請が見つかりません");
  const isAdmin = user.role === "ADMIN";
  if (!isAdmin) {
    if (rec.userId !== user.id) throw new Error("権限がありません");
    if (rec.status !== "PENDING") {
      throw new Error("承認/却下済みの申請は取り消せません");
    }
  }
  if (rec.status === "APPROVED" && rec.decidedAt) {
    const lock = await expensePayrollLock(rec.userId, rec.decidedAt);
    if (lock) return { error: lock };
  }
  await prisma.expenseRequest.delete({ where: { id } });
  await logAudit(
    user,
    isAdmin ? "経費申請の削除(管理者)" : "経費申請の取消",
    `${rec.user.name} / ${rec.title}`,
  );
  revalidateAll();
  return {};
}

// ---------- 食事補助 ----------

const MEAL_RECEIPT_MAX_BYTES = 4 * 1024 * 1024; // 4MB(ブラウザ側で圧縮済みの前提)
const MEAL_RECEIPT_ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const mealSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日付を入力してください"),
  amount: z.coerce.number().int().min(1, "金額を入力してください"),
});

export type MealFormState = { error?: string; ok?: boolean };

/** 食事補助の記録を申請(領収書の写真を添付。1日1件相当で日々追加していく) */
export async function submitMeal(
  _prev: MealFormState,
  formData: FormData,
): Promise<MealFormState> {
  const user = await requireUser();
  const offError = await benefitOffError(user, "meal");
  if (offError) return { error: offError };
  const parsed = mealSchema.safeParse({
    date: formData.get("date"),
    amount: formData.get("amount"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "入力エラー" };
  }

  const receipt = formData.get("receipt");
  if (!(receipt instanceof File) || receipt.size === 0) {
    return { error: "領収書の写真を選択してください" };
  }
  if (!MEAL_RECEIPT_ALLOWED_TYPES.has(receipt.type)) {
    return { error: "画像ファイル(JPEG/PNG/WebP)を選択してください" };
  }
  if (receipt.size > MEAL_RECEIPT_MAX_BYTES) {
    return { error: "画像サイズが大きすぎます(4MB以下にしてください)" };
  }

  const d = parsed.data;
  const buffer = Buffer.from(await receipt.arrayBuffer());
  await prisma.mealRecord.create({
    data: {
      userId: user.id,
      date: toDate(d.date),
      amount: d.amount,
      receiptImage: buffer,
      receiptMime: receipt.type,
    },
  });
  await logAudit(user, "食事補助の申請", `${yen(d.amount)}(領収書添付)`);
  revalidatePath("/benefits");
  revalidatePath("/dashboard");
  revalidatePath("/payroll");
  return { ok: true };
}

/** 食事記録の削除/取消。本人は承認待ちのみ、管理者は任意に削除可。 */
export async function deleteMeal(id: string) {
  const user = await requireUser();
  const rec = await prisma.mealRecord.findUnique({ where: { id } });
  if (!rec) throw new Error("記録が見つかりません");
  const isAdmin = user.role === "ADMIN";
  if (!isAdmin) {
    if (rec.userId !== user.id) throw new Error("権限がありません");
    if (rec.status !== "PENDING") {
      throw new Error("承認/却下済みの申請は取り消せません");
    }
  }
  await prisma.mealRecord.delete({ where: { id } });
  await logAudit(
    user,
    isAdmin ? "食事補助の削除(管理者)" : "食事補助の取消",
    yen(rec.amount),
  );
  revalidatePath("/benefits");
  revalidatePath("/dashboard");
  revalidatePath("/payroll");
}

async function decideMeal(id: string, status: "APPROVED" | "REJECTED") {
  const admin = await requireAdmin();
  const rec = await prisma.mealRecord.update({
    where: { id },
    data: { status, decidedAt: new Date() },
    include: { user: { select: { name: true } } },
  });
  await logAudit(
    admin,
    status === "APPROVED" ? "食事補助承認" : "食事補助却下",
    `${rec.user.name} / ${formatDate(rec.date)} ${yen(rec.amount)}`,
  );
  revalidatePath("/benefits");
  revalidatePath("/dashboard");
  revalidatePath("/payroll");
}

export async function approveMeal(id: string) {
  await decideMeal(id, "APPROVED");
}

export async function rejectMeal(id: string) {
  await decideMeal(id, "REJECTED");
}

const MEAL_RECEIPT_RETENTION_DAYS = 7;

/**
 * 承認/却下から1週間以上経過した食事補助の領収書画像を削除する(DB容量対策)。
 * 専用のジョブ実行環境が無いため、/benefits ページの表示のたびに機会的に実行する。
 */
export async function purgeOldMealReceipts(): Promise<void> {
  const cutoff = new Date(
    Date.now() - MEAL_RECEIPT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  const { count } = await prisma.mealRecord.updateMany({
    where: {
      status: { in: ["APPROVED", "REJECTED"] },
      decidedAt: { lt: cutoff },
      receiptImage: { not: null },
    },
    data: { receiptImage: null, receiptMime: null },
  });
  if (count > 0) {
    await logAudit(
      { id: "system", name: "システム(自動)" },
      "食事補助の領収書を自動削除",
      `${count}件(承認/却下から${MEAL_RECEIPT_RETENTION_DAYS}日経過)`,
    );
  }
}

/** 食事記録に添付された領収書画像を取得(本人 or 管理者のみ)。一覧を軽くするため必要時に個別取得する。 */
export async function getMealReceipt(
  id: string,
): Promise<{ dataUrl: string } | { error: string }> {
  const user = await requireUser();
  const rec = await prisma.mealRecord.findUnique({
    where: { id },
    select: { userId: true, receiptImage: true, receiptMime: true },
  });
  if (!rec) return { error: "記録が見つかりません" };
  if (user.role !== "ADMIN" && rec.userId !== user.id) {
    return { error: "権限がありません" };
  }
  if (!rec.receiptImage || !rec.receiptMime) {
    return { error: "領収書画像がありません" };
  }
  const base64 = Buffer.from(rec.receiptImage).toString("base64");
  return { dataUrl: `data:${rec.receiptMime};base64,${base64}` };
}
