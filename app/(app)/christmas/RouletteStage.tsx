"use client";

import { useEffect, useRef, useState } from "react";
import { yen } from "@/lib/format";
import { CONSOLATION_PRIZE, JACKPOT, nextSpinNo } from "@/lib/roulette";
import type { SpinResult } from "./actions";
import { RouletteFx } from "./fx";
import { RouletteSound } from "./sound";
import { Santa } from "./Santa";
import "./christmas.css";

/** 盤面の並び(時計回り)。10万円の両隣を 1,000円にして最後までハラハラさせる */
const WEDGES = [
  JACKPOT, 1000, 5000, 30000, 2000, 7777, 1000, 50000, 3000, 10000, 2000, 1000,
];
const STEP = 360 / WEDGES.length;
const COLORS: Record<number, string> = {
  1000: "#1d6b45",
  2000: "#b3203a",
  3000: "#155a8a",
  5000: "#7a2fa0",
  7777: "#d1477a",
  10000: "#d9731a",
  30000: "#0d8f8f",
  50000: "#c9c9d6",
  [JACKPOT]: "#ffd23f",
};

/** 期待度の色(パチンコの 青 < 緑 < 赤 < 金 < 虹) */
type Tone = "blue" | "green" | "red" | "gold" | "rainbow";

function toneOf(amount: number): Tone {
  if (amount >= JACKPOT) return "rainbow";
  if (amount >= 30_000) return "gold";
  if (amount >= 7_777) return "red";
  if (amount >= 3_000) return "green";
  return "blue";
}

const HEADLINE: Record<Tone, string> = {
  blue: "当たり!",
  green: "大当たり!",
  red: "激アツ大当たり!!",
  gold: "超・大当たり!!!",
  rainbow: "聖夜の奇跡 降臨!!!",
};

type Phase =
  | "idle"
  | "spin" // 高速回転
  | "tease" // 止まる直前のタメ
  | "freeze" // 高額賞だけのブラックアウト
  | "lose" // 1,000円でしょんぼり
  | "revive" // 復活チャンス告知
  | "result";

class Cancelled extends Error {}

export function RouletteStage({
  initialAmounts,
  bonusAmount = 0,
  closedMessage,
  payoutLabel,
  draw,
}: {
  /** これまでに回した結果(1回目・2回目) */
  initialAmounts: number[];
  /** 繰り上げ当選など、回した結果以外の当選額 */
  bonusAmount?: number;
  /** 回せないときの理由(準備中・終了) */
  closedMessage: string | null;
  payoutLabel: string;
  /** 抽選。本番はサーバー、管理者のお試しでは画面側で決める */
  draw: () => Promise<SpinResult>;
}) {
  // 演出の途中で結果が見えないよう、画面はこの state だけで描画する
  const [amounts, setAmounts] = useState(initialAmounts);
  const [phase, setPhase] = useState<Phase>("idle");
  const [cutIn, setCutIn] = useState<{ text: string; tone: Tone } | null>(null);
  const [won, setWon] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<RouletteFx | null>(null);
  const soundRef = useRef<RouletteSound | null>(null);
  const angleRef = useRef(0);
  const aliveRef = useRef(true);
  const skipRef = useRef<{ on: boolean; wake: (() => void) | null }>({
    on: false,
    wake: null,
  });

  useEffect(() => {
    aliveRef.current = true;
    const fx = new RouletteFx(canvasRef.current!);
    const sound = new RouletteSound();
    const skip = skipRef.current;
    fxRef.current = fx;
    soundRef.current = sound;
    return () => {
      aliveRef.current = false;
      skip.wake?.();
      fx.destroy();
      sound.close();
    };
  }, []);

  // 全画面演出のあいだは背面をスクロールさせない
  const open = phase !== "idle";
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, [open]);

  const spinNo = nextSpinNo(amounts);
  const total = amounts.reduce((s, a) => s + a, 0) + bonusAmount;

  /** 指定時間待つ。スキップされたらすぐ進む */
  async function wait(ms: number) {
    const skip = skipRef.current;
    if (!skip.on) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        skip.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      skip.wake = null;
    }
    if (!aliveRef.current) throw new Cancelled();
  }

  /** 盤面を to 度まで回す。区切りを越えるたびにカチッと鳴らす */
  async function rotate(to: number, ms: number, easing: string) {
    const el = wheelRef.current!;
    const anim = el.animate(
      [
        { transform: `rotate(${angleRef.current}deg)` },
        { transform: `rotate(${to}deg)` },
      ],
      { duration: ms, easing, fill: "forwards" },
    );
    let lastStep = -1;
    let raf = 0;
    const listen = () => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      const step = Math.floor((Math.atan2(m.b, m.a) * 180) / Math.PI / STEP);
      if (step !== lastStep) soundRef.current?.tick();
      lastStep = step;
      raf = requestAnimationFrame(listen);
    };
    raf = requestAnimationFrame(listen);
    try {
      await wait(ms);
    } finally {
      cancelAnimationFrame(raf);
      angleRef.current = to;
      el.style.transform = `rotate(${to}deg)`;
      anim.cancel();
    }
  }

  function flash(text: string, tone: Tone) {
    setCutIn({ text, tone });
  }

  async function play() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setWon(null);
    skipRef.current.on = false;
    const sound = soundRef.current!;
    const fx = fxRef.current!;
    sound.unlock();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isSecond = spinNo === 2;

    try {
      let res: SpinResult;
      try {
        res = await draw();
      } catch {
        res = {
          ok: false,
          error:
            "通信に失敗しました。ページを再読み込みして、結果が記録されていないか確認してください",
        };
      }
      if (!aliveRef.current) return;
      if (!res.ok) {
        setError(res.error);
        setPhase("idle");
        return;
      }
      const amount = res.amount;
      const tone = toneOf(amount);
      const big = amount >= 30_000;

      // 止める位置。1,000円は「10万円をかすめて外れる」位置に止める
      const spots = WEDGES.flatMap((w, i) => (w === amount ? [i] : []));
      const target =
        amount === CONSOLATION_PRIZE
          ? WEDGES.length - 1
          : spots[Math.floor(Math.random() * spots.length)];
      const base = Math.ceil(angleRef.current / 360) * 360;
      const stop = base + 360 * (calm ? 1 : 8) - target * STEP;

      setPhase("spin");
      sound.start();
      flash(isSecond ? "運命の2回目!!" : "聖夜チャンス!!", isSecond ? "gold" : "blue");
      const turning = rotate(
        stop - STEP,
        calm ? 1500 : 6200,
        "cubic-bezier(.12,.6,.12,1)",
      );
      // 途中のカットイン。待ちは回転と並行なので、スキップ時は回転側だけ起こせばよい
      const cutIns = calm
        ? []
        : [
            setTimeout(() => setCutIn(null), 1300),
            setTimeout(() => {
              flash("リーチ!!", tone === "blue" ? "green" : tone);
              sound.reach();
            }, 3300),
            setTimeout(() => setCutIn(null), 4700),
          ];
      try {
        await turning;
      } finally {
        cutIns.forEach(clearTimeout);
      }
      setCutIn(null);

      // 1つ手前で止まったように見せてから、最後のひと押し
      setPhase("tease");
      sound.heartbeat();
      await wait(calm ? 200 : 900);
      sound.heartbeat();
      await wait(calm ? 100 : 800);

      if (big && !calm) {
        setPhase("freeze");
        sound.freeze();
        await wait(1700);
        flash(amount >= JACKPOT ? "奇跡、来る。" : "激熱!!!", tone);
        sound.revive();
        await wait(1300);
        setCutIn(null);
        setPhase("spin");
        await rotate(stop + 360 * 3, 3200, "cubic-bezier(.3,.1,.1,1)");
      } else {
        await rotate(stop, calm ? 300 : 900, "cubic-bezier(.5,-0.4,.3,1.3)");
      }

      setWon(amount);
      if (amount === CONSOLATION_PRIZE && !isSecond) {
        setPhase("lose");
        sound.sad();
        await wait(2400);
        setPhase("revive");
        sound.revive();
        fx.burst(180, true);
      } else {
        setPhase("result");
        sound.win(big);
        fx.burst(big ? 320 : 150, big);
        if (amount >= 7_777) fx.coinRain(big ? 9 : 3);
        if (big && !calm) {
          setTimeout(() => fx.burst(220), 900);
          setTimeout(() => fx.burst(220, true), 1800);
        }
      }
      setAmounts((a) => [...a, amount]);
    } catch (e) {
      if (!(e instanceof Cancelled)) throw e;
    } finally {
      if (aliveRef.current) {
        setCutIn(null);
        setBusy(false);
      }
    }
  }

  function skip() {
    skipRef.current.on = true;
    skipRef.current.wake?.();
  }

  const wonTone = won === null ? "blue" : toneOf(won);

  return (
    <section
      className={`xr-stage ${open ? "xr-stage-full" : ""}`}
      data-phase={phase}
      data-tone={won === null ? undefined : wonTone}
      aria-label="クリスマス特別ルーレット"
    >
      <div className="xr-rays" />
      <div className="xr-floor" />

      <header className="xr-head">
        <p className="xr-sub">いとう開発部 Presents</p>
        <h1 className="xr-title">聖夜の大抽選</h1>
      </header>

      <div className="xr-wheel-wrap">
        <div className="xr-rim">
          {Array.from({ length: 24 }, (_, i) => (
            <i key={i} style={{ transform: `rotate(${i * 15}deg)` }} />
          ))}
        </div>
        <div ref={wheelRef} className="xr-wheel">
          <Wheel />
        </div>
        <div className="xr-hub">
          <Santa className="w-full h-full" />
        </div>
        <div className="xr-pointer" />
      </div>

      <div className="xr-controls">
        {error && <p className="xr-error">{error}</p>}
        {phase === "idle" &&
          (total > 0 && (!spinNo || closedMessage) ? (
            <div className="xr-done">
              <p>あなたの当選額</p>
              <strong>{yen(total)}</strong>
              <p>
                {amounts.length > 1 && `${amounts.map(yen).join(" + ")} ・ `}
                {payoutLabel}
              </p>
            </div>
          ) : closedMessage ? (
            <p className="xr-closed">{closedMessage}</p>
          ) : (
            <>
              <button className="xr-push" onClick={play} disabled={busy}>
                {spinNo === 2 ? "運命の2回目を回す" : "ルーレットを回す"}
              </button>
              <p className="xr-note">
                {spinNo === 2
                  ? `1回目の ${yen(CONSOLATION_PRIZE)} はそのまま。復活チャンスが残っています`
                  : `お一人さま1回限り。${payoutLabel}`}
              </p>
              <p className="xr-note xr-warn">音と強い光の演出があります</p>
            </>
          ))}
      </div>

      {phase === "freeze" && <div className="xr-black" />}
      <canvas ref={canvasRef} className="xr-canvas" />

      {cutIn && (
        <div key={cutIn.text} className="xr-cutin" data-tone={cutIn.tone}>
          <span>{cutIn.text}</span>
        </div>
      )}

      {phase === "lose" && (
        <div className="xr-panel xr-panel-lose" role="status">
          <p className="xr-lose-title">ざんねん…</p>
          <p className="xr-amount">{yen(CONSOLATION_PRIZE)}</p>
        </div>
      )}

      {phase === "revive" && (
        <div className="xr-panel xr-panel-revive" role="status">
          <Santa className="xr-santa" />
          <p className="xr-headline" data-tone="gold">
            ちょっと待った!!
          </p>
          <p className="xr-revive-text">
            サンタの復活チャンス!
            <br />
            {yen(CONSOLATION_PRIZE)} はそのまま、もう1回まわせます
          </p>
          <button className="xr-push" onClick={play} disabled={busy}>
            運命の2回目を回す
          </button>
        </div>
      )}

      {phase === "result" && won !== null && (
        <div className="xr-panel" role="status">
          <p className="xr-headline" data-tone={wonTone}>
            {HEADLINE[wonTone]}
          </p>
          <p className="xr-amount">
            <CountUp to={won} />
          </p>
          {amounts.length > 1 && (
            <p className="xr-sum">
              {amounts.map(yen).join(" + ")} = 合計 <b>{yen(total)}</b>
            </p>
          )}
          <p className="xr-payout">{payoutLabel}</p>
          <button className="xr-close" onClick={() => setPhase("idle")}>
            閉じる
          </button>
        </div>
      )}

      <div className="xr-tools">
        {(phase === "spin" || phase === "tease" || phase === "freeze") && (
          <button onClick={skip}>スキップ</button>
        )}
        <button
          onClick={() => {
            const next = !muted;
            setMuted(next);
            soundRef.current?.setMuted(next);
          }}
          aria-pressed={muted}
        >
          音: {muted ? "オフ" : "オン"}
        </button>
      </div>
    </section>
  );
}

function Wheel() {
  const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  // サーバーとブラウザで小数の丸めがずれないよう桁を固定する
  const pt = (deg: number, r: number) =>
    `${(200 + r * Math.cos(rad(deg))).toFixed(2)} ${(200 + r * Math.sin(rad(deg))).toFixed(2)}`;
  return (
    <svg viewBox="0 0 400 400" className="w-full h-full" aria-hidden="true">
      <defs>
        <linearGradient id="xr-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff6c2" />
          <stop offset=".5" stopColor="#ffd23f" />
          <stop offset="1" stopColor="#ff9d00" />
        </linearGradient>
        <radialGradient id="xr-shade">
          <stop offset=".3" stopColor="#000" stopOpacity=".45" />
          <stop offset=".75" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".25" />
        </radialGradient>
      </defs>
      {WEDGES.map((amount, i) => {
        const from = i * STEP - STEP / 2;
        const light = amount === JACKPOT || amount === 50000;
        return (
          <g key={i}>
            <path
              d={`M200 200L${pt(from, 198)}A198 198 0 0 1 ${pt(from + STEP, 198)}Z`}
              fill={amount === JACKPOT ? "url(#xr-gold)" : COLORS[amount]}
              stroke="#ffe9a8"
              strokeWidth="2"
            />
            <g
              transform={`rotate(${i * STEP} 200 200)`}
              fill={light ? "#7a1020" : "#fff"}
              textAnchor="middle"
              fontWeight="900"
            >
              <text x="200" y="48" fontSize={amount >= 10_000 ? 18 : 21}>
                {amount.toLocaleString("ja-JP")}
              </text>
              <text x="200" y="66" fontSize="13">
                円
              </text>
            </g>
          </g>
        );
      })}
      <circle cx="200" cy="200" r="198" fill="url(#xr-shade)" />
    </svg>
  );
}

function CountUp({ to }: { to: number }) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    const start = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, now - start) / 1100);
      setValue(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{yen(value)}</>;
}
