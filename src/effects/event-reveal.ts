import gsap from 'gsap';

export type EventChange = { side: 0 | 1; name: string; delta: number };
export type EventResult = { title: string; changes: EventChange[] };

const SUSPENSE_MS = 2600;
const RESULT_MS = 5000;
const SPARKS_PER_SIDE = 45;

function element(className: string, text = '', parent?: HTMLElement): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  node.textContent = text;
  parent?.append(node);
  return node;
}

// Full-screen show for the surprise event: two mystery boxes, suspense and the reveal.
export class EventReveal {
  private readonly root: HTMLDivElement;
  private timers: number[] = [];
  private polling = false;

  constructor(parent: HTMLElement) {
    this.root = element('event-show', '', parent);
  }

  openPoll(windowMs: number): void {
    this.clear();
    this.polling = true;
    const panel = element('event-poll', '', this.root);
    element('event-poll-title', '¡EVENTO SORPRESA!', panel);
    const boxes = element('event-boxes', '', panel);
    for (const choice of [1, 2]) {
      const box = element('event-box', '', boxes);
      element('event-mystery', '?', box);
      element('event-command', `evento ${choice}`, box);
    }
    element('event-poll-hint', 'EL PRIMERO EN ESCRIBIR ELIGE', panel);
    element('event-timer', '', panel).style.animationDuration = `${windowMs}ms`;
    gsap.from(panel, { scale: 0.3, opacity: 0, duration: 0.6, ease: 'back.out(1.8)' });
    gsap.to(boxes.querySelectorAll('.event-mystery'), {
      y: -18, rotation: 8, duration: 0.45, yoyo: true, repeat: -1, stagger: 0.2, ease: 'sine.inOut',
    });
  }

  closePoll(): void {
    if (this.polling) this.clear();
  }

  // `apply` runs at the moment of the reveal, so the points change exactly when the audience sees it.
  reveal(choice: 1 | 2, chooser: string | null, apply: () => EventResult): void {
    this.clear();
    element('event-backdrop', '', this.root);
    const rays = element('event-rays', '', this.root);
    const header = element('event-chooser', chooser ? `¡${chooser.toUpperCase()} ELIGIÓ!` : '¡EL JUEGO ELIGE!', this.root);
    const card = element('event-card', '', this.root);
    element('event-card-label', 'EVENTO', card);
    element('event-card-number', String(choice), card);

    gsap.to(rays, { rotation: 360, duration: 6, repeat: -1, ease: 'none' });
    gsap.from(header, { y: -200, opacity: 0, duration: 0.5, ease: 'back.out(2)' });
    gsap.from(card, { scale: 0, rotationY: 720, duration: 1, ease: 'power3.out' });
    gsap.fromTo(card, { x: -14 }, { x: 14, duration: 0.05, delay: 1.1, repeat: 27, yoyo: true, ease: 'none' });
    gsap.to(card, { scale: 1.25, delay: 1.1, duration: SUSPENSE_MS / 1000 - 1.1, ease: 'power2.in' });

    this.timers.push(window.setTimeout(() => this.showResult(apply()), SUSPENSE_MS));
  }

  private showResult(result: EventResult): void {
    this.clear();
    element('event-backdrop event-backdrop--light', '', this.root);
    const flash = element('event-flash', '', this.root);
    const title = element('event-title', result.title, this.root);
    gsap.to(flash, { opacity: 0, duration: 0.7, ease: 'power2.out' });
    gsap.from(title, { scale: 4, opacity: 0, duration: 0.55, ease: 'back.out(1.6)' });

    result.changes.forEach(({ side, name, delta }, index) => {
      const gain = delta > 0;
      const team = element(`event-team event-team--${gain ? 'gain' : 'loss'} event-team--${side}`, '', this.root);
      element('event-team-name', name.toUpperCase(), team);
      const points = element('event-team-points', `${gain ? '+' : '−'}${Math.abs(delta)}`, team);
      element('event-team-verb', gain ? '▲ GANA' : '▼ PIERDE', team);
      gsap.from(team, { y: gain ? 500 : -500, scale: 0.2, opacity: 0, duration: 0.8, delay: 0.25 + index * 0.15, ease: 'elastic.out(1, 0.55)' });
      gsap.to(points, { scale: 1.14, duration: 0.35, delay: 1.2, yoyo: true, repeat: -1, ease: 'sine.inOut' });
      this.spark(side, gain);
    });

    this.timers.push(window.setTimeout(() => {
      gsap.to(this.root, { opacity: 0, duration: 0.5, onComplete: () => this.clear() });
    }, RESULT_MS));
  }

  private spark(side: 0 | 1, gain: boolean): void {
    for (let i = 0; i < SPARKS_PER_SIDE; i++) {
      const spark = element(`event-spark event-spark--${gain ? 'gain' : 'loss'}`, '', this.root);
      spark.style.left = `${side * 50 + Math.random() * 50}%`;
      spark.style.top = gain ? '102%' : '-4%';
      gsap.to(spark, {
        y: (gain ? -1 : 1) * (900 + Math.random() * 1100),
        x: (Math.random() - 0.5) * 160,
        rotation: Math.random() * 720,
        duration: 1.4 + Math.random() * 1.6,
        delay: Math.random() * 1.2,
        repeat: 1,
        ease: 'power1.out',
      });
    }
  }

  private clear(): void {
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.timers = [];
    this.polling = false;
    gsap.killTweensOf([this.root, ...this.root.querySelectorAll('*')]);
    this.root.replaceChildren();
    this.root.style.opacity = '';
  }
}
