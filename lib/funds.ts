import "server-only";
import { z } from "zod";

/**
 * 開発部の予算の元になる金額を Yorisoi(家計アプリ)から受け取る。
 *
 * 受け取るのは「開発部に回せるお金」(Yorisoi の「期間の終わりまでに使える残り」 − これからの生活費の予想)の金額だけ。収入・支出の明細や口座の情報は受け取らない。
 * 取得先を差し替えられるよう、URL と合言葉は環境変数で決める:
 *   YORISOI_FUNDS_URL   … 金額を返す URL(GET)
 *   YORISOI_FUNDS_TOKEN … その URL 専用の合言葉(Authorization: Bearer で送る)
 *
 * 返ってくる JSON の形:
 *   { "amount": 123456, "from": "2026-12-25", "to": "2027-01-24" }
 *   amount が null のときは、Yorisoi 側でまだ計算できない(収入の記録が無いなど)。reason に理由。
 */
const responseSchema = z.object({
  amount: z.number().int().nullable(),
  from: z.string().max(20).optional(),
  to: z.string().max(20).optional(),
  reason: z.string().max(200).optional(),
});

export type FundsResult =
  | { ok: true; amount: number; note: string | null; deficit: boolean }
  | { ok: false; error: string };

export function yorisoiConfigured(): boolean {
  return Boolean(process.env.YORISOI_FUNDS_URL && process.env.YORISOI_FUNDS_TOKEN);
}

export async function fetchYorisoiFunds(): Promise<FundsResult> {
  const url = process.env.YORISOI_FUNDS_URL;
  const token = process.env.YORISOI_FUNDS_TOKEN;
  if (!url || !token) {
    return {
      ok: false,
      error:
        "Yorisoi との接続がまだ設定されていません(YORISOI_FUNDS_URL / YORISOI_FUNDS_TOKEN)。",
    };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: "Yorisoi に接続できませんでした。時間をおいて試してください。" };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: "Yorisoi の合言葉が正しくありません。" };
  }
  if (!res.ok) {
    return { ok: false, error: `Yorisoi がエラーを返しました(${res.status})。` };
  }

  let parsed;
  try {
    parsed = responseSchema.safeParse(await res.json());
  } catch {
    return { ok: false, error: "Yorisoi の返事を読み取れませんでした。" };
  }
  if (!parsed.success) {
    return { ok: false, error: "Yorisoi の返事が想定した形ではありませんでした。" };
  }
  const d = parsed.data;
  if (d.amount === null) {
    return {
      ok: false,
      error: `Yorisoi ではまだ計算できません${d.reason ? `(${d.reason})` : ""}。`,
    };
  }
  // マイナス(これからの生活費の予想が、使える残りを上回る)のときは、開発部に回せるお金は 0 円として扱う
  const amount = Math.max(0, d.amount);
  const period = d.from && d.to ? `対象期間 ${d.from}〜${d.to}` : null;
  const deficit = d.amount < 0 ? "生活費の予想が使える残りを上回るため 0 円" : null;
  return {
    ok: true,
    amount,
    note: [period, deficit].filter(Boolean).join(" / ") || null,
    deficit: d.amount < 0,
  };
}
