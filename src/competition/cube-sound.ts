export class CubeSound {
  private context: AudioContext;
  private warned = false;
  private voteGains: GainNode[][] = [[], []];
  private voteIndices = [0, 0];

  constructor(context: AudioContext = new AudioContext()) {
    this.context = context;
  }

  resume(): void {
    if (this.context.state === 'running') return;
    this.context.resume().then(() => {
      this.warned = false;
    }).catch((error: unknown) => {
      console.error('No se pudo activar el sonido de la competencia:', error);
    });
  }

  play(side: number): void {
    if (!this.isReady()) return;

    const time = this.context.currentTime;
    const frequency = side === 0 ? 660 : 740;
    for (const [multiple, volume, duration] of [[1, 0.045, 0.22], [2, 0.012, 0.12]]) {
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
