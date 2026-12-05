export type MatchConfig = {
  names: [string, string];
  target: number;
};

export type MatchResult = {
  matched: [boolean, boolean];
  scores: [number, number];
  winner: 0 | 1 | 'tie' | null;
};

export function portraitCrop(imageWidth: number, imageHeight: number, frameWidth: number, frameHeight: number) {
  const imageAspect = imageWidth / imageHeight;
  const frameAspect = frameWidth / frameHeight;
  const x = Math.min(1, frameAspect / imageAspect) * 0.8;
  const y = Math.min(1, imageAspect / frameAspect) * 0.8;
  return { x, y, offsetX: (1 - x) / 2, offsetY: 1 - y };
}

export function portraitForCompetitor(name: string, configured: string | undefined): string {
  if (configured?.trim()) return configured.trim();
  switch (name.trim().toLowerCase()) {
    case 'messi': return '/assets/images/messi-example.jpg';
    case 'cr7': return '/assets/images/cr7-example.jpg';
    default: return '';
  }
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function validateConfig(config: MatchConfig): string | null {
  const names = config.names.map((name) => normalize(name.trim()));
  if (names.some((name) => !name || name.length > 40)) return 'Cada competidor debe tener entre 1 y 40 caracteres.';
  if (names[0] === names[1]) return 'Los competidores deben tener nombres distintos.';
  if (!Number.isInteger(config.target) || config.target < 1 || config.target > 100000) {
    return 'La meta debe ser un número entero entre 1 y 100000.';
  }
  return null;
}

function containsName(text: string, name: string): boolean {
  const escaped = normalize(name.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'u').test(normalize(text));
}

const MIN_VOTES_PER_TICK = 1;
const MAX_VOTES_PER_TICK = 10;

// Keeps the race readable: a burst is queued and released at a steady, human-visible pace.
export function votesPerTick(queued: number): number {
  return Math.min(queued, MAX_VOTES_PER_TICK, Math.max(MIN_VOTES_PER_TICK, Math.ceil(queued / 10)));
}

export class Match {
  private scores: [number, number] = [0, 0];
  readonly config: MatchConfig;

  constructor(config: MatchConfig) {
    const error = validateConfig(config);
    if (error) throw new Error(error);
    this.config = { names: [config.names[0].trim(), config.names[1].trim()], target: config.target };
  }

  vote(text: string, count = 1): MatchResult {
    const matched = this.matchText(text);
    const untilWinner = Math.min(...matched.map((hit, index) => (hit ? this.config.target - this.scores[index] : Infinity)));
    return this.addVotes(matched, Math.min(count, untilWinner));
  }

  matchText(text: string): [boolean, boolean] {
    return [
      containsName(text, this.config.names[0]),
      containsName(text, this.config.names[1]),
    ];
  }

  voteGift(count: number): MatchResult {
    const untilWinner = Math.min(...this.scores.map((score) => this.config.target - score));
    return this.addVotes([true, true], Math.min(count, untilWinner));
  }

  private addVotes(matched: [boolean, boolean], count: number): MatchResult {
    return this.voteCounts([matched[0] ? count : 0, matched[1] ? count : 0], matched);
  }

  voteCounts(counts: [number, number], matched: [boolean, boolean] = [counts[0] > 0, counts[1] > 0]): MatchResult {
    this.scores[0] = Math.min(this.config.target, this.scores[0] + counts[0]);
    this.scores[1] = Math.min(this.config.target, this.scores[1] + counts[1]);
    const scores: [number, number] = [...this.scores];
    const reached = scores.map((score) => score >= this.config.target);
    const winner = reached[0] && reached[1] ? 'tie' : reached[0] ? 0 : reached[1] ? 1 : null;
    if (winner !== null) this.scores = [0, 0];
    return { matched, scores, winner };
  }
}
