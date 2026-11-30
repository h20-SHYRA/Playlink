class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private volume = 0.6;

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setConfig(enabled: boolean, volumePercent: number) {
    this.enabled = enabled;
    this.volume = Math.max(0, Math.min(1, volumePercent / 100));
  }

  playTone(freq: number, duration = 0.08, type: OscillatorType = 'sine', gainScale = 0.2) {
    const ctx = this.ensureContext();
    if (!ctx || this.volume <= 0) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    const peak = Math.max(0.001, this.volume * gainScale);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playNav() {
    this.playTone(480, 0.045, 'triangle', 0.12);
  }

  playConfirm() {
    this.playTone(580, 0.06, 'sine', 0.18);
    setTimeout(() => this.playTone(860, 0.09, 'sine', 0.16), 45);
  }

  playBack() {
    this.playTone(340, 0.07, 'triangle', 0.14);
  }

  playLaunch() {
    this.playTone(440, 0.08, 'sine', 0.2);
    setTimeout(() => this.playTone(554, 0.08, 'sine', 0.2), 70);
    setTimeout(() => this.playTone(659, 0.14, 'sine', 0.22), 140);
  }

  playLaser() {
    const ctx = this.ensureContext();
    if (!ctx || this.volume <= 0) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.11);
    gain.gain.setValueAtTime(this.volume * 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playImpact() {
    this.playTone(110, 0.14, 'square', 0.22);
  }

  playScore() {
    this.playTone(660, 0.08, 'triangle', 0.2);
    setTimeout(() => this.playTone(990, 0.16, 'triangle', 0.22), 75);
  }
}

export const soundEngine = new SoundEngine();
