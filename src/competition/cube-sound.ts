const MIN_IMPACT_SOUND_GAP = 0.15;

export class CubeSound {
  private context: AudioContext;
  private warned = false;
  private voteGains: GainNode[][] = [[], []];
  private voteIndices = [0, 0];
  private lastPlay = [-Infinity, -Infinity];
  private explosionNoise: AudioBuffer | null = null;

  constructor(context: AudioContext = new AudioContext()) {
    this.context = context;
  }

  isRunning(): boolean {
    return this.context.state === 'running';
  }

  resume(onRunning?: () => void): void {
    if (this.context.state === 'running') {
      onRunning?.();
      return;
    }
    this.context.resume().then(() => {
      this.warned = false;
      onRunning?.();
    }).catch((error: unknown) => {
      console.error('No se pudo activar el sonido de la competencia:', error);
    });
  }

  play(side: number): void {
    if (!this.isReady()) return;

    const time = this.context.currentTime;
    if (time - this.lastPlay[side] < MIN_IMPACT_SOUND_GAP) return;
    this.lastPlay[side] = time;
    const frequency = side === 0 ? 660 : 740;
    for (const [multiple, volume, duration] of [[1, 0.2, 0.22], [2, 0.05, 0.12]]) {
      const tone = this.context.createOscillator();
      const gain = this.context.createGain();
      tone.type = 'sine';
      tone.frequency.setValueAtTime(frequency * multiple, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(volume, time + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      tone.connect(gain);
      gain.connect(this.context.destination);
      tone.start(time);
      tone.stop(time + duration);
    }
  }

  playVote(side: number): void {
    if (!this.isReady()) return;
    const time = this.context.currentTime;
    const voice = this.voteIndices[side]++ % 4;
    let gain = this.voteGains[side][voice];
    if (!gain) {
      const tone = this.context.createOscillator();
      gain = this.context.createGain();
      gain.gain.setValueAtTime(0.0001, time);
      tone.type = 'sine';
      tone.frequency.setValueAtTime(side === 0 ? 880 : 988, time);
      tone.connect(gain);
      gain.connect(this.context.destination);
      tone.start(time);
      this.voteGains[side][voice] = gain;
    }
    gain.gain.cancelScheduledValues(time);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(0.018, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
  }

  playVictory(): void {
    if (!this.isReady()) return;
    const time = this.context.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      const start = time + index * 0.16;
      const tone = this.context.createOscillator();
      const gain = this.context.createGain();
      tone.type = 'triangle';
      tone.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
      tone.connect(gain);
      gain.connect(this.context.destination);
      tone.start(start);
      tone.stop(start + 0.5);
    });
  }

  playExplosion(): void {
    if (!this.isReady()) return;
    const time = this.context.currentTime;
    if (!this.explosionNoise) {
      this.explosionNoise = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 1.2), this.context.sampleRate);
      const samples = this.explosionNoise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }

    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const noiseGain = this.context.createGain();
    noise.buffer = this.explosionNoise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1200, time);
    filter.frequency.exponentialRampToValueAtTime(120, time + 1.1);
    noiseGain.gain.setValueAtTime(0.0001, time);
    noiseGain.gain.exponentialRampToValueAtTime(0.35, time + 0.01);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, time + 1.2);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.context.destination);
    noise.onended = () => { noise.disconnect(); filter.disconnect(); noiseGain.disconnect(); };
    noise.start(time);
    noise.stop(time + 1.2);

    const boom = this.context.createOscillator();
    const boomGain = this.context.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(150, time);
    boom.frequency.exponentialRampToValueAtTime(35, time + 0.5);
    boomGain.gain.setValueAtTime(0.0001, time);
    boomGain.gain.exponentialRampToValueAtTime(0.5, time + 0.01);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.8);
    boom.connect(boomGain);
    boomGain.connect(this.context.destination);
    boom.onended = () => { boom.disconnect(); boomGain.disconnect(); };
    boom.start(time);
    boom.stop(time + 0.8);
  }

  private isReady(): boolean {
    if (this.context.state !== 'running') {
      if (!this.warned) {
        console.warn('El navegador bloqueó el audio de la competencia; interactúa con la página para activarlo.');
        this.warned = true;
      }
      return false;
    }
    return true;
  }
}
