// ルーレットの効果音。音源ファイルを使わず Web Audio で合成する

export class RouletteSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;

  /** ブラウザの制約で、ボタン操作の中から呼ぶ必要がある */
  unlock() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.setMuted(this.muted);
      }
      void this.ctx.resume();
    } catch {
      // 音が使えない環境では無音のまま続ける
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.22;
  }

  close() {
    void this.ctx?.close();
    this.ctx = null;
  }

  private tone(
    freq: number,
    at: number,
    length: number,
    type: OscillatorType = "square",
    volume = 0.5,
    slideTo?: number,
  ) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + at;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + length);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + length);
  }

  tick() {
    this.tone(1500, 0, 0.04, "square", 0.25);
  }
  start() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.08, 0.18));
  }
  reach() {
    for (let i = 0; i < 6; i++) this.tone(i % 2 ? 880 : 1175, i * 0.12, 0.14);
  }
  heartbeat() {
    this.tone(70, 0, 0.18, "sine", 1, 45);
    this.tone(60, 0.22, 0.2, "sine", 0.9, 40);
  }
  freeze() {
    this.tone(1800, 0, 0.9, "sawtooth", 0.5, 40);
  }
  sad() {
    [392, 370, 349, 262].forEach((f, i) =>
      this.tone(f, i * 0.22, 0.32, "triangle", 0.6),
    );
  }
  revive() {
    this.tone(200, 0, 0.5, "sawtooth", 0.4, 1600);
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.45 + i * 0.09, 0.3));
  }
  win(big: boolean) {
    // ジングルベル風の短いファンファーレ
    const melody = [659, 659, 659, 0, 659, 659, 659, 0, 659, 784, 523, 587, 659];
    const loops = big ? 2 : 1;
    for (let l = 0; l < loops; l++) {
      melody.forEach((f, i) => {
        if (!f) return;
        const at = (l * melody.length + i) * 0.14;
        this.tone(f, at, 0.2);
        this.tone(f * 1.5, at, 0.2, "triangle", 0.35);
      });
    }
  }
}
