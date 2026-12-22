export type MatchConfig = {
  names: [string, string];
  target: number;
};

export type MatchResult = {
  matched: [boolean, boolean];
  scores: [number, number];
  winner: 0 | 1 | 'tie' | null;
};

export function portraitCrop(
  imageWidth: number,
  imageHeight: number,
  frameWidth: number,
  frameHeight: number,
  focusX = 0.5,
  verticalOffset = 0,
) {
  const imageAspect = imageWidth / imageHeight;
  const frameAspect = frameWidth / frameHeight;
  const x = Math.min(1, frameAspect / imageAspect);
  const baseY = Math.min(1, imageAspect / frameAspect);
  const verticalCrop = Math.min(Math.abs(verticalOffset), Math.max(0, baseY - 0.1));
  const y = baseY - verticalCrop;
  const offsetX = focusX - x / 2;
  const offsetY = verticalOffset > 0 ? 1 - y : verticalOffset < 0 ? 0 : 1 - y;
  return { x, y, offsetX, offsetY };
}

export function portraitForCompetitor(name: string, configured: string | undefined): string {
  if (configured?.trim()) return configured.trim();
  switch (name.trim().toLowerCase()) {
    case 'messi': return '/assets/images/messi-hero.jpg';
    case 'cr7': return '/assets/images/cr7-hero.jpg';
    case 'lucifer': return '/assets/images/lucifer.jpg';
    case 'jesus': return '/assets/images/jesus.webp';
    default: return '';
  }
}

export function progressToTarget(score: number, target: number): { progress: number; remaining: number } {
  const current = Math.max(0, Math.min(score, target));
  return {
    progress: target > 0 ? current / target : 0,
    remaining: Math.max(0, target - current),
  };
}

export function leadingProgress(scores: [number, number], target: number): {
  leader: 0 | 1 | null;
  progress: number;
  remaining: number;
} {
  const leader: 0 | 1 | null = scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1;
  const { progress, remaining } = progressToTarget(Math.max(...scores), target);
  return { leader, progress, remaining };
}

export function progressMilestoneAnnouncements(
  previousScores: [number, number],
  scores: [number, number],
  names: [string, string],
  target: number,
): string[] {
  const previousBest = Math.max(...previousScores);
  const best = Math.max(...scores);
  const leader: 0 | 1 | null = scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1;
  const announcements: string[] = [];

  for (const milestone of [1000, 2000]) {
    if (previousBest < milestone && best >= milestone) {
      const score = milestone.toLocaleString('es-MX');
      announcements.push(leader === null
        ? `¡Se llegó a ${score} votos!`
        : `¡${names[leader]} llegó a ${score} votos!`);
    }
  }

  const previousRemaining = target - previousBest;
  const remaining = target - best;
  for (const milestone of [500, 300, 200, 100]) {
    if (previousRemaining > milestone && remaining <= milestone) {
      announcements.push(`¡Solo faltan ${milestone}!`);
    }
  }
  return announcements;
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

function normalizeVote(text: string): string {
  return text.toLowerCase().replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '').trim();
}

const MIN_VOTES_PER_TICK = 1;
const MAX_VOTES_PER_TICK = 10;

// Keeps the race readable: a burst is queued and released at a steady, human-visible pace.
export function votesPerTick(queued: number): number {
  return Math.min(queued, MAX_VOTES_PER_TICK, Math.max(MIN_VOTES_PER_TICK, Math.ceil(queued / 10)));
}

export const VOTES_PER_COMBO = 5;

export type VoteStreak = {
  side: 0 | 1 | null;
  count: number;
};

export function addVoteStreak(
  streak: VoteStreak,
  side: 0 | 1,
  repetitions: number,
): { streak: VoteStreak; comboSize: number } {
  if (!Number.isSafeInteger(repetitions) || repetitions <= 0) {
    return { streak, comboSize: 0 };
  }

  const previousCount = streak.side === side ? streak.count : 0;
  const total = Math.min(Number.MAX_SAFE_INTEGER, previousCount + repetitions);
  const comboSize = Math.floor(total / VOTES_PER_COMBO) * VOTES_PER_COMBO;
  return {
    streak: { side, count: total % VOTES_PER_COMBO },
    comboSize,
  };
}

export function absorbDamage(incoming: number, shield: number): {
  damage: number;
  absorbed: number;
  shieldRemaining: number;
} {
  const attack = Math.max(0, Math.floor(incoming));
  const capacity = Math.max(0, Math.floor(shield));
  const absorbed = Math.min(attack, capacity);
  return {
    damage: attack - absorbed,
    absorbed,
    shieldRemaining: capacity - absorbed,
  };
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
    const choice = normalizeVote(text);
    return [
      choice === 'a',
      choice === 'b',
    ];
  }

  private addVotes(matched: [boolean, boolean], count: number): MatchResult {
    return this.voteCounts([matched[0] ? count : 0, matched[1] ? count : 0], matched);
  }

  voteCounts(counts: [number, number], matched: [boolean, boolean] = [counts[0] > 0, counts[1] > 0]): MatchResult {
    this.scores[0] = Math.max(0, Math.min(this.config.target, this.scores[0] + counts[0]));
    this.scores[1] = Math.max(0, Math.min(this.config.target, this.scores[1] + counts[1]));
    const scores: [number, number] = [...this.scores];
    const reached = scores.map((score) => score >= this.config.target);
    const winner = reached[0] && reached[1] ? 'tie' : reached[0] ? 0 : reached[1] ? 1 : null;
    if (winner !== null) this.scores = [0, 0];
    return { matched, scores, winner };
  }

  snapshot(): [number, number] {
    return [...this.scores];
  }

  reset(): void {
    this.scores = [0, 0];
  }
}
