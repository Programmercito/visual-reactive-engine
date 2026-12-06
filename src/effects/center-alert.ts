const ALERT_DURATION_MS = 3500;
const MAX_QUEUED_ALERTS = 8;

export class CenterAlert {
  private readonly element: HTMLDivElement;
  private queue: string[] = [];
  private active = false;

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'center-alert';
    this.element.setAttribute('role', 'status');
    this.element.setAttribute('aria-live', 'polite');
    parent.append(this.element);
  }

  show(message: string): void {
    if (this.queue.length >= MAX_QUEUED_ALERTS) this.queue.shift();
    this.queue.push(message);
    this.showNext();
  }

  private showNext(): void {
    if (this.active || this.queue.length === 0) return;
    this.active = true;
    this.element.textContent = this.queue.shift()!;
    this.element.classList.add('center-alert--visible');
    window.setTimeout(() => {
      this.element.classList.remove('center-alert--visible');
      window.setTimeout(() => {
        this.active = false;
        this.showNext();
      }, 250);
    }, ALERT_DURATION_MS);
  }
}
