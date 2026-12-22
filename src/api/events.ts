import type { AnimationMode } from '../config/modes';

export interface APIEvent {
  action:
    | 'spawn'
    | 'show-image'
    | 'particles'
    | 'text'
    | 'event-vote'
    | 'follow'
    | 'gift'
    | 'explosion'
    | 'set-mode'
    | 'clear';
  asset?: string;
  animation?: string;
  image?: string;
  preset?: string;
  text?: string;
  sender?: string;
  gift?: string;
  count?: number;
  repetitions?: number;
  diamonds?: number | null | '';
  powerup?: string;
  choice?: number;
  mode?: string;
  duration?: number;
  x?: number;
  y?: number;
  scale?: number;
  color?: string;
  [key: string]: unknown;
}

export type VisualAction =
  | { type: 'spawn'; asset: string; animation?: string; duration: number }
  | { type: 'show-image'; image: string; duration: number; x?: number; y?: number; scale?: number }
  | { type: 'particles'; preset: string; x?: number; y?: number; duration: number }
  | { type: 'text'; text: string; sender?: string; mode?: string; repetitions?: number; simulated?: boolean; powerup?: 'shield' | 'mega'; duration: number }
  | { type: 'event-vote'; sender: string; choice: 1 | 2 }
  | { type: 'follow'; sender: string; duration: number }
  | { type: 'gift'; sender?: string; gift: string; count: number; diamonds?: number; duration: number }
  | { type: 'explosion'; x?: number; y?: number; preset?: string; duration: number }
  | { type: 'set-mode'; mode: AnimationMode }
  | { type: 'clear' };

function normalizeRepetitions(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value)))
    : 1;
}

export class EventManager {
  private listeners: ((action: VisualAction) => void)[] = [];

  onAction(fn: (action: VisualAction) => void): void {
    this.listeners.push(fn);
  }

  emit(action: VisualAction): void {
    for (const fn of this.listeners) fn(action);
  }

  process(event: APIEvent): void {
    const action = this.normalize(event);
    if (action) this.emit(action);
  }

  private normalize(event: APIEvent): VisualAction | null {
    const duration = typeof event.duration === 'number' ? event.duration : 5;

    switch (event.action) {
      case 'spawn':
        if (!event.asset) return null;
        return {
          type: 'spawn',
          asset: event.asset,
          animation: event.animation,
          duration,
        };

      case 'show-image':
        if (!event.image) return null;
        return {
          type: 'show-image',
          image: event.image,
          duration,
          x: event.x,
          y: event.y,
          scale: event.scale,
        };

      case 'particles':
        if (!event.preset) return null;
        return {
          type: 'particles',
          preset: event.preset,
          x: event.x,
          y: event.y,
          duration,
        };

      case 'text':
        if (!event.text) return null;
        return {
          type: 'text',
          text: event.text,
          sender: typeof event.sender === 'string' ? event.sender.trim().slice(0, 64) || undefined : undefined,
          mode: event.mode,
          repetitions: normalizeRepetitions(event.repetitions),
          simulated: event.simulated === true,
          powerup: event.powerup === 'shield' || event.powerup === 'mega' ? event.powerup : undefined,
          duration,
        };

      case 'event-vote': {
        const sender = typeof event.sender === 'string' ? event.sender.trim().slice(0, 64) : '';
        if (!sender || (event.choice !== 1 && event.choice !== 2)) return null;
        return { type: 'event-vote', sender, choice: event.choice };
      }

      case 'follow': {
        const sender = typeof event.sender === 'string' ? event.sender.trim().slice(0, 64) : '';
        return sender ? { type: 'follow', sender, duration } : null;
      }

      case 'gift':
        if (typeof event.gift !== 'string' || !event.gift.trim()) return null;
        if (event.diamonds != null && event.diamonds !== '' &&
            (!Number.isSafeInteger(event.diamonds) || event.diamonds < 0)) {
          console.error('Invalid gift diamonds: expected a non-negative safe integer', event.diamonds);
          return null;
        }
        return {
          type: 'gift',
          sender: typeof event.sender === 'string' ? event.sender.trim().slice(0, 64) || undefined : undefined,
          gift: event.gift.trim().slice(0, 80),
          count: typeof event.count === 'number' && Number.isFinite(event.count) && event.count > 0
            ? Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(event.count)))
            : 1,
          diamonds: event.diamonds == null || event.diamonds === '' ? undefined : event.diamonds,
          duration,
        };

      case 'explosion':
        return {
          type: 'explosion',
          x: event.x,
          y: event.y,
          preset: event.preset || 'gold',
          duration,
        };

      case 'set-mode':
        if (!event.mode) return null;
        return { type: 'set-mode', mode: { id: event.mode } as AnimationMode };

      case 'clear':
        return { type: 'clear' };

      default:
        console.warn('Unknown API action', event.action);
        return null;
    }
  }
}
