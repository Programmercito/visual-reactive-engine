const MASCULINE_VOICE_NAME = /(?:^|[^\p{L}])(?:male|masculine|masculino|man|hombre|raul|raúl|jorge|pablo|diego|carlos|alvaro|álvaro|enrique|alonso|david)(?=$|[^\p{L}])/iu;

export class SpeechQueue {
  private readonly synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  private queue: { text: string; expiresAt: number }[] = [];
  private enabled = false;
  private speaking = false;
  private generation = 0;

  get supported(): boolean {
    return this.synth !== null && 'SpeechSynthesisUtterance' in window;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  // `maxWaitMs` drops a phrase that would be heard after it stopped being true.
  add(text: string, maxWaitMs = Number.POSITIVE_INFINITY): void {
    const normalized = text.trim();
    if (!this.supported || !this.enabled || !normalized) return;

    this.queue.push({ text: normalized, expiresAt: Date.now() + maxWaitMs });
    this.pump();
  }

  setEnabled(enabled: boolean): void {
    if (!this.supported || enabled === this.enabled) return;

    this.enabled = enabled;
    this.generation++;

    if (!enabled) {
      this.queue = [];
      this.speaking = false;
      this.synth!.cancel();
      return;
    }

    this.pump();
  }

  private pump(): void {
    if (!this.enabled || this.speaking || !this.synth) return;
    while (this.queue.length && this.queue[0].expiresAt < Date.now()) this.queue.shift();
    if (!this.queue.length) return;

    const utterance = new SpeechSynthesisUtterance(this.queue.shift()!.text);
    const generation = this.generation;
    const voices = this.synth.getVoices().filter((voice) => {
      const language = voice.lang.toLowerCase();
      return language === 'es' || language.startsWith('es-');
    });
    utterance.lang = 'es-MX';
    utterance.voice = voices.find((voice) => voice.lang.toLowerCase() === 'es-mx' && MASCULINE_VOICE_NAME.test(voice.name))
      ?? voices.find((voice) => MASCULINE_VOICE_NAME.test(voice.name))
      ?? voices.find((voice) => voice.lang.toLowerCase() === 'es-mx')
      ?? voices[0]
      ?? null;
    utterance.rate = 1;
    utterance.pitch = 1;

    this.speaking = true;
    const finish = () => {
      if (generation !== this.generation) return;
      this.speaking = false;
      this.pump();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    this.synth.speak(utterance);
  }
}
