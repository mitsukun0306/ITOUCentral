import { prisma } from "@/lib/db";
import { toJstDateInput } from "@/lib/format";
import { taskAmount, type RewardTask } from "@/lib/reward";

export {
  TASK_REWARD_LABEL,
  QUANTITY_SLIDER_MAX,
  taskAmount,
  taskAmountDetail,
  type RewardTask,
} from "@/lib/reward";
import {
  rankFor,
  MEAL_LIMIT,
  MEAL_RATE_PERMILLE,
  mealAllowanceAmount,
  type RankKey,
} from "@/lib/rank";
import { ROULETTE } from "@/lib/roulette";
import { payrollMonthOf, payrollRanges, type PaySchedule } from "@/lib/pay-schedule";
import type { BenefitToggles } from "@/lib/benefits";
import type {
  PayrollDeduction,
  PayrollMethod,
  PayrollStatus,
  Task,
} from "@/lib/generated/prisma";

/** その年の確定済報酬実績(確定済み給与の合計) */
export async function confirmedYearTotal(
  userId: string,
  year: number,
): Promise<number> {
  const agg = await prisma.payroll.aggregate({
    where: { userId, status: "CONFIRMED", year },
    _sum: { amount: true },
  });
  return agg._sum.amount ?? 0;
}

export type MealAllowance = {
  rankKey: RankKey;
  rankLabel: string;
  limit: number;
  ratePermille: number; // 補助率(千分率。600 = 60%)
  days: number; // 申請した日数(重複日は1)
  total: number; // 申請合計額
  eligible: boolean; // 月10日以上か
  allowance: number; // 実際に報酬へ加算される額
};

/**
 * 指定した支給月の食事補助額を算出(締めの対象期間に10日以上で、申請合計 × ランクの補助率を限度額まで支給)。
 * 月末締め・翌月払いなら、1月の食事は2月分の給与に入る。
 */
export async function mealAllowanceForMonth(
  userId: string,
  year: number,
  month: number,
): Promise<MealAllowance> {
  const rank = rankFor(await confirmedYearTotal(userId, year));
  const limit = MEAL_LIMIT[rank.key];
  const ranges = payrollRanges(await getPaySchedule(), { year, month });
  const records = ranges.length
    ? await prisma.mealRecord.findMany({
        where: {
          userId,
          status: "APPROVED",
          OR: ranges.map(([gte, lt]) => ({ date: { gte, lt } })),
        },
        select: { date: true, amount: true },
      })
    : [];
  const dayset = new Set(records.map((r) => toJstDateInput(r.date)));
  const days = dayset.size;
  const total = records.reduce((s, r) => s + r.amount, 0);
  const eligible = days >= 10;
  const allowance = eligible ? mealAllowanceAmount(total, rank.key) : 0;
  return {
    rankKey: rank.key,
    rankLabel: rank.label,
    limit,
    ratePermille: MEAL_RATE_PERMILLE[rank.key],
    days,
    total,
    eligible,
    allowance,
  };
}

export const PAYROLL_METHOD_LABEL: Record<PayrollMethod, string> = {
  TASK_FIXED: "タスク別方式の合算",
  UNIT_QUANTITY: "タスク別方式の合算", // 旧「単価 × 成果量」(過去レコード互換)
  MONTHLY_MANUAL: "月次手入力",
};

/** 選択肢として出す給与計算方式(UNIT_QUANTITY は旧方式のため出さない) */
export const PAYROLL_METHODS: PayrollMethod[] = ["TASK_FIXED", "MONTHLY_MANUAL"];

export type PenaltyTask = {
  dueDate: Date | null;
  completedAt: Date | null;
  submittedAt?: Date | null;
  penalty24?: number | null;
  penalty72?: number | null;
  penaltyOver?: number | null;
};

/** タスクの各段階の支給率(0〜1)。未設定なら既定(1/2, 1/3, 0)。 */
export function penaltyRates(task: PenaltyTask): {
  r24: number;
  r72: number;
  rOver: number;
} {
  return {
    r24: task.penalty24 == null ? 1 / 2 : task.penalty24 / 100,
    r72: task.penalty72 == null ? 1 / 3 : task.penalty72 / 100,
    rOver: task.penaltyOver == null ? 0 : task.penaltyOver / 100,
  };
}

/**
 * 納品(完了)遅延による報酬倍率。段階はタスクごとに管理者が設定可能。
 * - 期限内 / 期限なし: ×1
 * - 超過24時間以内 / 3日未満 / 3日以降: タスク設定(既定 1/2 / 1/3 / 0)
 */
export function lateInfo(task: PenaltyTask): {
  mult: number;
  label: string | null;
} {
  // 納品時刻 = 完了申請した時刻(仮確定)を優先。なければ完了時刻。
  const deliver = task.submittedAt ?? task.completedAt;
  if (!task.dueDate || !deliver) return { mult: 1, label: null };
  const late = deliver.getTime() - task.dueDate.getTime();
  if (late <= 0) return { mult: 1, label: null };
  const H = 3_600_000;
  const { r24, r72, rOver } = penaltyRates(task);
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  if (late <= 24 * H)
    return { mult: r24, label: `24時間超過(報酬${pct(r24)})` };
  if (late < 72 * H)
    return { mult: r72, label: `3日未満超過(報酬${pct(r72)})` };
  return { mult: rOver, label: `3日以上超過(報酬${pct(rOver)})` };
}

/** 遅延減額を反映した実支給の報酬額(整数円・切り捨て) */
export function taskPayable(task: RewardTask & PenaltyTask): number {
  return Math.floor(taskAmount(task) * lateInfo(task).mult);
}

/** 指定年月(JST)の [開始, 翌月開始) を JST 基準で返す */
export function monthRange(year: number, month: number): [Date, Date] {
  const p = (n: number) => String(n).padStart(2, "0");
  const ny = month === 12 ? year + 1 : year;
  const nm = month === 12 ? 1 : month + 1;
  const start = new Date(`${year}-${p(month)}-01T00:00:00+09:00`);
  const end = new Date(`${ny}-${p(nm)}-01T00:00:00+09:00`);
  return [start, end];
}

export type YearMonth = { year: number; month: number };

const ymKey = (m: YearMonth) => m.year * 12 + m.month;

/** 1タスクの、ある月に払う分 */
export type PayoutPart = YearMonth & {
  amount: number;
  /** 何回目か(1 = もとの支給月に払う分)と、全部で何回か。分割していなければ 1/1 */
  index: number;
  count: number;
};

/**
 * タスクの報酬(実支給額 payable)を、どの月にいくら払うか。
 * - 分割していなければ、もとの支給月(base)に全額
 * - 分割していれば、2回目以降(installments)を指定の月に、残りを base に払う。
 *   base より前の月が指定されていたら base に寄せる(完了が遅れた場合など)
 * - 遅延減額で payable が 2回目以降の合計を下回るときは、1回目を 0 にし、後ろの回から減らす
 */
export function payoutSchedule(
  payable: number,
  base: YearMonth,
  installments: (YearMonth & { amount: number })[],
): PayoutPart[] {
  const later = [...installments].sort((a, b) => ymKey(a) - ymKey(b));
  const count = later.length + 1;
  let rest = Math.max(0, payable);
  const laterTotal = later.reduce((s, i) => s + i.amount, 0);
  const first = Math.max(0, rest - laterTotal);
  rest -= first;
  const parts: PayoutPart[] = [{ ...base, amount: first, index: 1, count }];
  later.forEach((i, n) => {
    const amount = Math.min(i.amount, rest);
    rest -= amount;
    const at = ymKey(i) < ymKey(base) ? base : { year: i.year, month: i.month };
    parts.push({ ...at, amount, index: n + 2, count });
  });
  return parts;
}

/** 仕事を受け取った日: 完了申請した時刻。申請なしで完了にしたものは完了の時刻 */
export function receivedAt(task: {
  submittedAt?: Date | null;
  completedAt: Date | null;
}): Date | null {
  return task.submittedAt ?? task.completedAt;
}

/**
 * 完了タスクの、もとの支給月。
 * 支給月の指定があればその月。なければ、受け取った日を締め日で区切って決まる月
 * (月末締め・翌月払いなら、1月に終わった仕事は2月分)。
 */
export function basePayoutMonth(
  task: {
    payoutYear: number | null;
    payoutMonth: number | null;
    submittedAt?: Date | null;
    completedAt: Date | null;
  },
  schedule: PaySchedule,
): YearMonth {
  if (task.payoutYear != null && task.payoutMonth != null) {
    return { year: task.payoutYear, month: task.payoutMonth };
  }
  return payrollMonthOf(schedule, receivedAt(task) ?? new Date());
}

/** 給与の1行: あるタスクの、その月に払う分 */
export type PayrollLine = { task: Task; part: PayoutPart };

/**
 * 指定ユーザー・年月の成果報酬を、完了タスクから自動集計。
 * 各タスクはそれぞれの報酬方式(固定報酬 / 手付金 + 単価 × 成果量)で計算し合算する。
 * 分割払いのタスクは、その月に払う分だけを数える(lines に内訳)。
 * MONTHLY_MANUAL の場合は 0(手入力運用)。
 */
export async function computePayroll(
  userId: string,
  year: number,
  month: number,
  method: PayrollMethod,
): Promise<{ amount: number; tasks: Task[]; lines: PayrollLine[] }> {
  if (method === "MONTHLY_MANUAL") {
    return { amount: 0, tasks: [], lines: [] };
  }

  const schedule = await getPaySchedule();
  const ranges = payrollRanges(schedule, { year, month });
  const found = await prisma.task.findMany({
    where: {
      assigneeId: userId,
      status: "DONE",
      OR: [
        // 支給月が明示指定されたタスク
        { payoutYear: year, payoutMonth: month },
        // 支給月未指定のタスクは、受け取った日(完了申請、なければ完了)を締め日で区切った月に計上
        ...ranges.flatMap(([gte, lt]) => [
          { payoutMonth: null, submittedAt: { gte, lt } },
          { payoutMonth: null, submittedAt: null, completedAt: { gte, lt } },
        ]),
        // 分割払いのタスク(この月に払う分があるかは下で判定)
        { installments: { some: {} } },
      ],
    },
    include: { installments: true },
    orderBy: { completedAt: "asc" },
  });

  const lines: PayrollLine[] = [];
  for (const { installments, ...task } of found) {
    const parts = payoutSchedule(taskPayable(task), basePayoutMonth(task, schedule), installments);
    for (const part of parts) {
      if (part.year === year && part.month === month) lines.push({ task, part });
    }
  }
  const amount = lines.reduce((sum, l) => sum + l.part.amount, 0);
  return { amount, tasks: [...new Set(lines.map((l) => l.task))], lines };
}

/** 全体設定を取得(なければ作成) */
export async function getSetting() {
  const existing = await prisma.setting.findUnique({ where: { id: 1 } });
  if (existing) return existing;
  return prisma.setting.create({ data: { id: 1 } });
}

/** 給与の締め日と支給日のルール(設定画面で管理者が決める) */
export async function getPaySchedule(): Promise<PaySchedule> {
  const s = await getSetting();
  return {
    closingDay: s.payrollClosingDay,
    payDay: s.payrollPayDay,
    payNextMonth: s.payrollPayNextMonth,
    from: s.payrollRuleFrom,
  };
}

/** 福利厚生の各項目の提供状況(管理者が設定画面でオンオフ) */
export async function getBenefitToggles(): Promise<BenefitToggles> {
  const s = await getSetting();
  return {
    retreat: s.benefitRetreatEnabled,
    expense: s.benefitExpenseEnabled,
    meal: s.benefitMealEnabled,
  };
}

export type MonthExpense = {
  id: string;
  title: string;
  category: string | null;
  incurredOn: Date | null;
  decidedAt: Date | null;
  amount: number;
};

/**
 * 指定した支給月の給与に加算する経費精算(厚生費)。承認日が締めの対象期間に入る承認済み申請
 * (月末締め・翌月払いなら、1月に承認した経費は2月分の給与に入る)。
 * 経費は立替金の精算なので報酬額(ランク実績・年間明細の収入)には含めず、支給時に上乗せする。
 */
export async function expensesForMonth(
  userId: string,
  year: number,
  month: number,
): Promise<{ items: MonthExpense[]; total: number }> {
  const ranges = payrollRanges(await getPaySchedule(), { year, month });
  if (ranges.length === 0) return { items: [], total: 0 };
  const items = await prisma.expenseRequest.findMany({
    where: {
      userId,
      status: "APPROVED",
      OR: ranges.map(([gte, lt]) => ({ decidedAt: { gte, lt } })),
    },
    orderBy: { decidedAt: "asc" },
    select: {
      id: true,
      title: true,
      category: true,
      incurredOn: true,
      decidedAt: true,
      amount: true,
    },
  });
  return { items, total: items.reduce((s, x) => s + x.amount, 0) };
}

/**
 * 指定月の給与に加算する特別支給(クリスマスルーレットの当選額)。
 * 運で決まる額なので報酬額(ランク実績)には含めず、支給時に上乗せする。
 */
export async function rouletteBonusForMonth(
  userId: string,
  year: number,
  month: number,
): Promise<number> {
  if (year !== ROULETTE.payoutYear || month !== ROULETTE.payoutMonth) return 0;
  const agg = await prisma.rouletteSpin.aggregate({
    where: { userId, campaignId: ROULETTE.id },
    _sum: { amount: true },
  });
  return agg._sum.amount ?? 0;
}

/** 支給額の内訳 */
export type PayoutBreakdown = {
  /** 報酬額(タスク報酬 + 食事補助、または手入力額)。ランク実績・年間明細の収入はこの額 */
  amount: number;
  /** タスク報酬(手入力方式は手入力額)。内訳を保存する前に確定した月は null */
  task: number | null;
  /** 厚生費: 食事補助。内訳を保存する前に確定した月は null */
  meal: number | null;
  /** 厚生費: 経費精算 */
  expense: number;
  /** 特別支給(ルーレット当選額) */
  bonus: number;
  /** 厚生費の合計(食事補助が不明な月は経費のみ) */
  welfare: number;
  /** 支給額(天引き前)= 報酬額 + 経費精算 + 特別支給 */
  total: number;
  status: PayrollStatus | null;
  method: PayrollMethod;
};

function breakdown(
  p: Omit<PayoutBreakdown, "welfare" | "total">,
): PayoutBreakdown {
  return {
    ...p,
    welfare: (p.meal ?? 0) + p.expense,
    total: p.amount + p.expense + p.bonus,
  };
}

/**
 * メンバーの指定月の支給額と内訳(タスク報酬 / 厚生費)を求める(表示用)。
 * - 確定済み: 確定時に凍結した額と内訳(内訳列の追加前に確定した月は内訳不明・経費 0)
 * - 手入力方式: 保存された入力額をタスク報酬欄に(食事補助は管理者が手入力に含める運用)+ 経費精算
 * - それ以外(未確定のタスクベース): 最新のタスク・支給月から再計算 + 食事補助 + 経費精算
 *   → タスクの支給月変更や食事補助・経費の承認に即座に追従する。
 */
export async function memberMonthlyPayout(
  userId: string,
  year: number,
  month: number,
  defaultMethod: PayrollMethod,
): Promise<PayoutBreakdown> {
  const saved = await prisma.payroll.findUnique({
    where: { userId_year_month: { userId, year, month } },
  });
  const method = saved?.method ?? defaultMethod;

  if (saved?.status === "CONFIRMED") {
    const known = saved.taskAmount != null;
    return breakdown({
      amount: saved.amount,
      task: known ? saved.taskAmount : null,
      meal: known ? (saved.mealAmount ?? 0) : null,
      expense: saved.expenseAmount ?? 0,
      bonus: saved.bonusAmount ?? 0,
      status: "CONFIRMED",
      method,
    });
  }
  const { total: expense } = await expensesForMonth(userId, year, month);
  const bonus = await rouletteBonusForMonth(userId, year, month);
  if (method === "MONTHLY_MANUAL") {
    const base = saved?.amount ?? 0;
    return breakdown({
      amount: base,
      task: base,
      meal: 0,
      expense,
      bonus,
      status: saved?.status ?? null,
      method,
    });
  }
  const { amount: task } = await computePayroll(userId, year, month, method);
  const { allowance: meal } = await mealAllowanceForMonth(userId, year, month);
  return breakdown({
    amount: task + meal,
    task,
    meal,
    expense,
    bonus,
    status: saved?.status ?? null,
    method,
  })
}

/** 指定ユーザー・対象給与月の天引き一覧(登録順) */
export async function deductionsForMonth(
  userId: string,
  year: number,
  month: number,
): Promise<PayrollDeduction[]> {
  return prisma.payrollDeduction.findMany({
    where: { userId, year, month },
    orderBy: { createdAt: "asc" },
  });
}

/** 天引き額の合計 */
export function sumDeductions(items: { amount: number }[]): number {
  return items.reduce((s, d) => s + d.amount, 0);
}

/**
 * 支給額(天引き前)から天引きを差し引いた差引支給額。
 * 給与レコードの amount は天引き前の報酬額のまま保持し(ランク判定などの実績に使う)、
 * 天引きは表示・支払い時に差し引く。
 */
export function netPay(gross: number, deduction: number): number {
  return gross - deduction;
}

/** 天引き項目が源泉徴収税か(項目名で判定。確定申告で「源泉徴収税額」として別掲する) */
export function isWithholdingLabel(label: string): boolean {
  return label.includes("源泉徴収");
}

export type AnnualStatementMonth = {
  month: number;
  status: PayrollStatus | null; // 確定 / 下書き / 未作成
  task: number | null; // うちタスク報酬(内訳不明の月は null)
  meal: number | null; // うち食事補助(内訳不明の月は null)
  gross: number; // 報酬額(天引き前。タスク報酬 + 食事補助)
  expense: number; // 経費精算(報酬額には含めず支給時に加算)
  bonus: number; // 特別支給(ルーレット当選額。報酬額には含めず支給時に加算)
  withholding: number; // 天引きのうち源泉徴収税
  otherDeduction: number; // 源泉徴収税以外の天引き
  net: number; // 差引支給額(報酬額 + 経費精算 + 特別支給 − 天引き)
};

export type AnnualStatement = {
  year: number;
  months: AnnualStatementMonth[];
  total: Omit<AnnualStatementMonth, "month" | "status" | "task" | "meal"> & {
    task: number;
    meal: number;
  };
  breakdownUnknownMonths: number[]; // 内訳を保存する前に確定した月(タスク報酬/食事補助の内訳なし)
  confirmedGross: number; // 確定済み月だけの報酬合計
  unconfirmedMonths: number[]; // 報酬があるが未確定の月
};

/**
 * 年間(1〜12月、暦年)の報酬明細。確定申告用。
 * 各月の報酬額は給与画面と同じ memberMonthlyPayout(確定済みは確定額、未確定は見込み)。
 */
export async function annualStatement(
  userId: string,
  year: number,
  defaultMethod: PayrollMethod,
): Promise<AnnualStatement> {
  const deductions = await prisma.payrollDeduction.findMany({
    where: { userId, year },
    select: { month: true, label: true, amount: true },
  });

  const months: AnnualStatementMonth[] = [];
  for (let month = 1; month <= 12; month++) {
    const payout = await memberMonthlyPayout(userId, year, month, defaultMethod);
    const ds = deductions.filter((d) => d.month === month);
    const withholding = sumDeductions(ds.filter((d) => isWithholdingLabel(d.label)));
    const otherDeduction = sumDeductions(ds) - withholding;
    months.push({
      month,
      status: payout.status,
      task: payout.task,
      meal: payout.meal,
      gross: payout.amount,
      expense: payout.expense,
      bonus: payout.bonus,
      withholding,
      otherDeduction,
      net: netPay(payout.total, withholding + otherDeduction),
    });
  }

  const sum = (
    k: "task" | "meal" | "gross" | "expense" | "bonus" | "withholding" | "otherDeduction" | "net",
  ) => months.reduce((s, m) => s + (m[k] ?? 0), 0);
  return {
    year,
    months,
    total: {
      task: sum("task"),
      meal: sum("meal"),
      gross: sum("gross"),
      expense: sum("expense"),
      bonus: sum("bonus"),
      withholding: sum("withholding"),
      otherDeduction: sum("otherDeduction"),
      net: sum("net"),
    },
    confirmedGross: months
      .filter((m) => m.status === "CONFIRMED")
      .reduce((s, m) => s + m.gross, 0),
    unconfirmedMonths: months
      .filter(
        (m) =>
          m.status !== "CONFIRMED" &&
          (m.gross !== 0 || m.expense !== 0 || m.bonus !== 0 || m.withholding + m.otherDeduction !== 0),
      )
      .map((m) => m.month),
    breakdownUnknownMonths: months
      .filter((m) => m.task == null && m.gross !== 0)
      .map((m) => m.month),
  };
}
