import type { WalkSurface } from '../controls/freeCamera';

/**
 * Dual-layer Black Shores soundscape:
 * 1) Official BGM: 《繁星、新生，与你 Astrum Unicum》 (/audio/astrum-unicum.ogg | .m4a)
 * 2) Subtle Web Audio coastal night breeze & grounded footstep synthesis (stone / grass / shallow water)
 * Intentionally omits any synthetic piano notes.
 */
export class AmbientSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private breezeFilter: BiquadFilterNode | null = null;
  private breezeGain: GainNode | null = null;
  private shimmerGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private bgm: HTMLAudioElement | null = null;
  private fadeRaf: number | null = null;
  private active = false;
  private pendingAutoplay = false;
  private userMuted = false;

  public isPlaying(): boolean {
    return this.active;
  }

  public isEnabledOrPending(): boolean {
    return this.active || this.pendingAutoplay;
  }

  public setMotion(speedNorm: number, altitudeNorm: number) {
    if (!this.active || !this.ctx || !this.breezeFilter || !this.breezeGain || !this.shimmerGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const s = Math.max(0, Math.min(1, speedNorm));
    const a = Math.max(0, Math.min(1, altitudeNorm));

    this.breezeFilter.frequency.setTargetAtTime(420 + s * 460 + a * 180, now, 0.16);
    this.breezeGain.gain.setTargetAtTime(0.22 + s * 0.14, now, 0.18);
    this.shimmerGain.gain.setTargetAtTime(a * 0.012 + s * 0.005, now, 0.25);
  }

  public playFootstep(surface: WalkSurface, sprinting: boolean) {
    if (!this.active || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    const dur = surface === 'water' ? 0.10 : surface === 'grass' ? 0.085 : 0.068;
    const pitchJitter = 0.88 + Math.random() * 0.24;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = pitchJitter;
    const startOffset = Math.random() * 2.5;

    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    if (surface === 'water') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1650 * pitchJitter, now);
      filter.frequency.exponentialRampToValueAtTime(920, now + dur);
      filter.Q.value = 1.4;
      const peak = sprinting ? 0.095 : 0.062;
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.010);
      env.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    } else if (surface === 'stone') {
      filter.type = 'bandpass';
      filter.frequency.value = 480 * pitchJitter;
      filter.Q.value = 1.8;
      const peak = sprinting ? 0.088 : 0.055;
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.005);
      env.gain.exponentialRampToValueAtTime(0.0008, now + dur);

      // Soft muted basalt thud
      const thud = this.ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(118 * pitchJitter, now);
      thud.frequency.exponentialRampToValueAtTime(52, now + 0.048);
      const thudGain = this.ctx.createGain();
      thudGain.gain.setValueAtTime(0.001, now);
      thudGain.gain.linearRampToValueAtTime(sprinting ? 0.048 : 0.030, now + 0.004);
      thudGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.05);
      thud.connect(thudGain);
      thudGain.connect(this.masterGain);
      thud.start(now);
      thud.stop(now + 0.055);
    } else {
      filter.type = 'bandpass';
      filter.frequency.value = 2350 * pitchJitter;
      filter.Q.value = 1.1;
      const peak = sprinting ? 0.068 : 0.042;
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    }

    src.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);
    src.start(now, startOffset, dur + 0.01);
  }

  public async startDefault(): Promise<{ playing: boolean; pending: boolean }> {
    this.userMuted = false;
    await this.setActive(true);
    return { playing: this.active, pending: this.pendingAutoplay };
  }

  public async ensureStartedOnGesture(): Promise<boolean> {
    if (this.userMuted || (this.active && !this.pendingAutoplay)) {
      return this.active;
    }
    await this.setActive(true);
    return this.active;
  }

  public async toggle(): Promise<boolean> {
    const currentlyEnabled = this.active || this.pendingAutoplay;
    if (currentlyEnabled) {
      this.userMuted = true;
      this.pendingAutoplay = false;
      await this.setActive(false);
      return false;
    }
    this.userMuted = false;
    this.pendingAutoplay = false;
    await this.setActive(true);
    return this.active;
  }

  private async setActive(enabled: boolean) {
    if (!this.ctx) {
      this.initGraph();
    }
    if (!this.bgm) {
      this.initBgm();
    }

    this.active = enabled;

    const resumePromise =
      this.ctx && this.ctx.state === 'suspended'
        ? this.ctx.resume().catch(() => {})
        : null;

    if (this.bgm) {
      if (enabled) {
        let playBlocked = false;
        try {
          await this.bgm.play();
        } catch {
          playBlocked = true;
        }
        if (playBlocked) {
          this.active = false;
          this.pendingAutoplay = true;
        } else {
          this.pendingAutoplay = false;
          this.fadeBgmTo(0.72, 750, false);
        }
      } else {
        this.pendingAutoplay = false;
        this.fadeBgmTo(0.0, 500, true);
      }
    }

    if (resumePromise) {
      await resumePromise;
    }

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.active ? 0.28 : 0.0, now, 0.40);
    }
  }

  private initBgm() {
    const el = new Audio();
    const supportsOpus = el.canPlayType('audio/ogg; codecs=opus') !== '';
    el.src = supportsOpus ? '/audio/astrum-unicum.ogg' : '/audio/astrum-unicum.m4a';
    el.loop = true;
    el.preload = 'auto';
    el.volume = 0;
    this.bgm = el;
  }

  private fadeBgmTo(targetVol: number, durationMs: number, pauseOnZero: boolean) {
    if (!this.bgm) return;
    if (this.fadeRaf !== null) {
      cancelAnimationFrame(this.fadeRaf);
      this.fadeRaf = null;
    }

    const el = this.bgm;
    const startVol = el.volume;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / Math.max(1, durationMs));
      const eased = t * t * (3 - 2 * t);
      el.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * eased));
      if (t < 1) {
        this.fadeRaf = requestAnimationFrame(step);
      } else {
        this.fadeRaf = null;
        if (pauseOnZero && targetVol <= 0.001) {
          el.pause();
        }
      }
    };
    this.fadeRaf = requestAnimationFrame(step);
  }

  private initGraph() {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // Filtered pink-like noise for gentle coastal night breeze & footsteps
    const bufferSize = ctx.sampleRate * 4;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2) * 0.25;
    }

    const breeze = ctx.createBufferSource();
    breeze.buffer = noiseBuffer;
    breeze.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 0.7;

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const breezeGain = ctx.createGain();
    breezeGain.gain.value = 0.22;

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      const panLfo = ctx.createOscillator();
      panLfo.frequency.value = 0.055;
      const panDepth = ctx.createGain();
      panDepth.gain.value = 0.28;
      panLfo.connect(panDepth);
      panDepth.connect(panner.pan);
      breeze.connect(filter);
      filter.connect(panner);
      panner.connect(breezeGain);
      panLfo.start();
    } else {
      breeze.connect(filter);
      filter.connect(breezeGain);
    }
    breezeGain.connect(master);

    breeze.start();
    lfo.start();

    // Very subtle cosmic resonance layer beneath the official BGM
    const freqs = [110.0, 164.81, 220.0];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freqs[i];

      const g = ctx.createGain();
      g.gain.value = 0.014 / (i + 1);

      osc.connect(g);
      g.connect(master);
      osc.start();
    }

    const shimmerOsc = ctx.createOscillator();
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.value = 493.88;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.0;
    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(master);
    shimmerOsc.start();

    this.ctx = ctx;
    this.masterGain = master;
    this.breezeFilter = filter;
    this.breezeGain = breezeGain;
    this.shimmerGain = shimmerGain;
    this.noiseBuffer = noiseBuffer;
  }

  public dispose() {
    if (this.fadeRaf !== null) {
      cancelAnimationFrame(this.fadeRaf);
      this.fadeRaf = null;
    }
    if (this.bgm) {
      this.bgm.pause();
      this.bgm.src = '';
      this.bgm = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.breezeFilter = null;
      this.breezeGain = null;
      this.shimmerGain = null;
      this.noiseBuffer = null;
    }
  }
}
