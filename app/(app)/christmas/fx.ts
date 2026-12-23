// ルーレットの演出: 雪・紙吹雪・コインの Canvas 描画

type Particle = {
  kind: "snow" | "confetti" | "coin" | "spark";
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  spin: number;
  color: string;
  life: number; // 残り秒数
};

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

const PARTY = ["#ff3b5c", "#ffd23f", "#2ee59d", "#3ec1ff", "#ff8bd1", "#ffffff"];
const GOLD = ["#fff3b0", "#ffd23f", "#ffb300"];
const MAX_PARTICLES = 700;

export class RouletteFx {
  private ctx: CanvasRenderingContext2D | null;
  private items: Particle[] = [];
  private raf = 0;
  private last = 0;
  private rainUntil = 0;
  private observer: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d");
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    for (let i = 0; i < 50; i++) this.addSnow(rand(0, this.h));
    this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
  }

  private get w() {
    return this.canvas.clientWidth;
  }
  private get h() {
    return this.canvas.clientHeight;
  }

  private resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private add(p: Omit<Particle, "angle" | "spin">) {
    if (this.items.length >= MAX_PARTICLES) return;
    this.items.push({ ...p, angle: rand(0, 6), spin: rand(-7, 7) });
  }

  private addSnow(y = -10) {
    this.add({
      kind: "snow",
      x: rand(0, this.w),
      y,
      vx: rand(-12, 12),
      vy: rand(20, 60),
      size: rand(1, 3.5),
      color: "rgba(255,255,255,.75)",
      life: 60,
    });
  }

  /** 中央から紙吹雪を打ち上げる */
  burst(count: number, gold = false) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2);
      const v = rand(120, 720);
      this.add({
        kind: i % 4 === 0 ? "spark" : "confetti",
        x: this.w / 2,
        y: this.h * 0.45,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 220,
        size: rand(5, 11),
        color: pick(gold ? GOLD : PARTY),
        life: rand(1.6, 3.2),
      });
    }
  }

  /** 上からコインを降らせ続ける */
  coinRain(seconds: number) {
    this.rainUntil = performance.now() + seconds * 1000;
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const ctx = this.ctx;
    if (!ctx) return;
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;

    if (now < this.rainUntil) {
      for (let i = 0; i < 3; i++) {
        this.add({
          kind: "coin",
          x: rand(0, this.w),
          y: -20,
          vx: rand(-20, 20),
          vy: rand(260, 480),
          size: rand(9, 17),
          color: pick(GOLD),
          life: 5,
        });
      }
    }

    ctx.clearRect(0, 0, this.w, this.h);
    let snow = 0;
    this.items = this.items.filter((p) => {
      p.life -= dt;
      if (p.kind === "confetti" || p.kind === "spark") {
        p.vy += 620 * dt;
        p.vx *= 1 - 1.4 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
      if (p.life <= 0 || p.y > this.h + 30) return false;
      if (p.kind === "snow") snow++;
      this.draw(ctx, p);
      return true;
    });
    if (snow < 50) this.addSnow();
  };

  private draw(ctx: CanvasRenderingContext2D, p: Particle) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.fillStyle = p.color;
    if (p.kind === "snow" || p.kind === "spark") {
      ctx.beginPath();
      ctx.arc(0, 0, p.kind === "snow" ? p.size : p.size / 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "coin") {
      // 横幅を伸縮させて回転しているように見せる
      ctx.scale(Math.max(0.15, Math.abs(Math.cos(p.angle))), 1);
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#a86a00";
      ctx.font = `bold ${p.size * 1.3}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("¥", 0, 1);
    } else {
      ctx.rotate(p.angle);
      ctx.scale(1, Math.cos(p.angle * 1.7));
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
    }
    ctx.restore();
  }
}
