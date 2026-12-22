import type * as THREE from 'three';
import type { AnimationEngine } from '../core/animation-engine';
import type { EventResult } from '../effects/event-reveal';
import {
  absorbDamage, addVoteStreak, Match, progressMilestoneAnnouncements, votesPerTick,
  VOTES_PER_COMBO, type MatchConfig, type MatchResult, type VoteStreak,
} from './match';
import { CompetitionScene, loadPortrait } from './competition-scene';
import { WinTally } from './win-tally';

const TICK_MS = 100;
const ROUND_DURATION_MS = 90_000;
const NUCLEAR_BATTLE_INTERVAL_MS = 15 * 60_000;
const EVENT_POLL_MIN_DELAY_MS = 90_000;
const EVENT_POLL_DELAY_SPREAD_MS = 30_000;
// TikTok chat arrives several seconds late, so the poll stays open long enough to answer.
const EVENT_POLL_WINDOW_MS = 20_000;
const EVENT_POLL_PAUSE_AFTER_WIN_MS = 60_000;
// Possible surprises as [Messi side, rival side]: +1 gains points, -1 loses them.
const EVENT_OUTCOMES: [number, number][] = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1]];

export class Competition {
  private match: Match;
  private visual: CompetitionScene;
  private tally: WinTally;
  private winnerTimer = 0;
  private frozen = false;
  private pendingWinner: MatchResult | null = null;
  private queue: [number, number] = [0, 0];
  private simulatedQueue: [number, number] = [0, 0];
  private previousScores: [number, number] = [0, 0];
  private comboStreak: VoteStreak = { side: null, count: 0 };
  private lastStreakSender: string | null = null;
  private shields: [number, number] = [0, 0];
  private nextNuclearBattleAt = Number.POSITIVE_INFINITY;
  private roundEndsAt: number | null = null;
  private roundSecond: number | null = null;
  private roundScores: [number, number] = [0, 0];
  private nextSurpriseAt = Number.POSITIVE_INFINITY;
  private eventPollEndsAt: number | null = null;
  private eventPick: { choice: 1 | 2; voter: string } | null = null;
  private revealing = false;
  private finaleStarted = false;
  private comebackAnnounced = false;

  constructor(
    config: MatchConfig,
    scene: THREE.Scene,
    engine: AnimationEngine,
    photoUrls: [string, string],
    private bombs = false,
    private readonly speak: (text: string) => void = () => {},
    private readonly notifySurprise: (text: string) => void = () => {},
  ) {
    this.match = new Match(config);
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch (error: unknown) {
      console.error('No se puede acceder al almacenamiento de victorias:', error);
    }
    this.tally = new WinTally(this.match.config.names, storage);
    this.visual = new CompetitionScene(scene, engine, this.match.config.target, bombs);
    if (bombs) {
      this.nextSurpriseAt = Date.now() + this.surpriseDelay();
      this.nextNuclearBattleAt = Date.now() + NUCLEAR_BATTLE_INTERVAL_MS;
    }
    this.visual.render(this.match.config.names, [0, 0]);
    this.visual.renderWins(this.tally.current());
    photoUrls.forEach((url, index) => {
      if (!url) return;
      loadPortrait(url).then((texture) => this.visual.setPortrait(index, texture)).catch((error: unknown) => {
        console.error(`No se pudo cargar VITE_COMPETITOR_${index + 1}_IMAGE: ${url}`, error);
      });
    });
    window.setInterval(() => this.drain(), TICK_MS);
  }

  resize(camera: THREE.OrthographicCamera): void {
    this.visual.resize(camera);
  }

  vote(
    text: string,
    repetitions = 1,
    simulated = false,
    sender?: string,
    powerup?: 'shield' | 'mega',
  ): void {
    if (this.frozen) return;
    this.updateRoundClock();
    this.shields ??= [0, 0];
    const matched = this.match.matchText(text);
    const side: 0 | 1 | null = matched[0] ? 0 : matched[1] ? 1 : null;
    if (side === null) {
      if (!simulated) this.simulatedQueue = [0, 0];
      return;
    }

    if (this.bombs && !simulated && Number.isFinite(this.roundEndsAt)) {
      this.roundScores[side] = Math.min(Number.MAX_SAFE_INTEGER, this.roundScores[side] + repetitions);
    }

    let bonusDamage = 0;
    if (this.bombs && !simulated && side !== null) {
      if (this.comboStreak.side !== side) this.lastStreakSender = null;
      if (sender) {
        this.lastStreakSender = sender;
        this.visual.showBombSender(side, sender);
      }
      if (powerup === 'shield') {
        this.shields[side] += Math.max(1, Math.ceil(this.match.config.target * 0.05));
        this.visual.activatePowerup(side, powerup, sender);
        this.visual.setShieldStrength?.(side, this.shields[side]);
      } else if (powerup === 'mega') {
        bonusDamage += Math.max(1, Math.ceil(this.match.config.target * 0.02));
        this.visual.activatePowerup(side, powerup, sender);
      }
      const combo = addVoteStreak(this.comboStreak, side, repetitions);
      this.comboStreak = combo.streak;
      if (combo.comboSize > 0) {
        bonusDamage += combo.comboSize / VOTES_PER_COMBO;
        this.visual.showCombo(side, combo.comboSize, this.lastStreakSender ?? undefined);
        const scoreGap = this.previousScores[1 - side] - this.previousScores[side];
        if (scoreGap >= Math.max(5, this.match.config.target * 0.2)) {
          bonusDamage += Math.max(1, Math.ceil(this.match.config.target * 0.005));
          this.visual.showComeback(side);
          if (!this.comebackAnnounced) {
            this.comebackAnnounced = true;
            this.notifySurprise('¡MODO REMONTADA!');
            this.speak('¡MODO REMONTADA!');
          }
        }
      }
    }
    // A real vote stops the simulation: whatever simulated votes are still queued are dropped.
    if (!simulated) this.simulatedQueue = [0, 0];
    const targetQueue = simulated ? this.simulatedQueue : this.queue;
    targetQueue[side] = Math.min(
      this.match.config.target,
      targetQueue[side] + repetitions + bonusDamage,
    );
  }

  private drain(): void {
    this.shields ??= [0, 0];
    this.visual.renderWins(this.tally.current());
    this.updateRoundClock();
    if (this.pendingWinner) {
      if (this.visual.scoresSettled()) {
        const winner = this.pendingWinner.winner;
        this.pendingWinner = null;
        if (winner !== null) this.celebrate(winner);
      }
      return;
    }
    // The game holds its breath while a surprise is being revealed; votes keep queuing.
    if (this.revealing) return;
    // The chat poll runs on its own clock, even when nobody writes anything.
    if (!this.frozen) this.maybeOpenEventPoll();
    // An event can decide the round.
    if (this.pendingWinner) return;
    // Real votes always drain first; simulated ones only advance while no real vote is waiting.
    const source = this.queue.some(Boolean) ? this.queue : this.simulatedQueue;
    if (!source.some(Boolean)) return;
    const incoming: [number, number] = [votesPerTick(source[0]), votesPerTick(source[1])];
    source[0] -= incoming[0];
    source[1] -= incoming[1];
    const applied: [number, number] = [...incoming];
    for (const attacker of [0, 1] as const) {
      const defender: 0 | 1 = attacker === 0 ? 1 : 0;
      const absorbed = absorbDamage(applied[attacker], this.shields[defender]);
      applied[attacker] = absorbed.damage;
      this.shields[defender] = absorbed.shieldRemaining;
      if (absorbed.absorbed > 0) this.visual.setShieldStrength?.(defender, absorbed.shieldRemaining);
      if (absorbed.absorbed > 0) this.visual.showShieldImpact(defender, absorbed.absorbed);
    }
    const matched: [boolean, boolean] = [incoming[0] > 0, incoming[1] > 0];
    const result = this.match.voteCounts(applied, matched);
    const announcements = this.bombs && typeof this.speak === 'function'
      ? progressMilestoneAnnouncements(
        this.previousScores ?? [0, 0],
        result.scores,
        this.match.config.names,
        this.match.config.target,
      )
      : [];
    this.previousScores = [...result.scores];

    this.showResult(result);
    // Spoken after the counters are painted, so voice and numbers always agree.
    announcements.forEach((announcement) => this.speak(announcement));
  }

  private showResult(result: MatchResult): void {
    this.visual.render(this.match.config.names, result.scores);
    this.maybeStartFinale(result.scores, result.winner);
    result.matched.forEach((hit, index) => {
      if (!hit) return;
      this.visual.playVote(index);
      if (result.winner === null) this.visual.animateVote(index);
    });
    if (result.winner !== null) {
      this.queue = [0, 0];
      this.simulatedQueue = [0, 0];
      this.frozen = true;
      this.pendingWinner = result;
    }
  }

  private celebrate(winner: 0 | 1 | 'tie'): void {
    this.comboStreak = { side: null, count: 0 };
    this.lastStreakSender = null;
    this.shields = [0, 0];
    this.comebackAnnounced = false;
    this.finaleStarted = false;
    this.eventPollEndsAt = null;
    this.eventPick = null;
    this.visual.closeEventPoll?.();
    if (Number.isFinite(this.nextSurpriseAt)) {
      this.nextSurpriseAt = Math.max(this.nextSurpriseAt, Date.now() + EVENT_POLL_PAUSE_AFTER_WIN_MS);
    }
    this.visual.clearFinalPhase?.();
    this.match.reset();
    const message = winner === 'tie'
      ? '¡EMPATE! Nueva ronda'
      : `¡${this.match.config.names[winner]} GANA!`;
    this.visual.announce(message.toUpperCase());
    if (winner !== 'tie') {
      if (this.bombs) this.visual.explodeLoser(1 - winner);
      this.visual.renderWins(this.tally.record(winner));
      this.visual.playVictory();
    }
    clearTimeout(this.winnerTimer);
    this.winnerTimer = window.setTimeout(() => {
      this.visual.clearAnnouncement();
      this.visual.render(this.match.config.names, [0, 0]);
      this.previousScores = [0, 0];
      this.frozen = false;
    }, 4000);
  }

  private startTimedRound(now: number): void {
    this.roundEndsAt = now + ROUND_DURATION_MS;
    this.nextNuclearBattleAt = now + NUCLEAR_BATTLE_INTERVAL_MS;
    this.roundScores = [0, 0];
    this.roundSecond = null;
    this.visual.startNuclearBattle();
    this.notifySurprise('¡COMIENZA LA BATALLA DE NÚCLEOS!');
    this.speak('¡Comienza la batalla de núcleos!');
  }

  private updateRoundClock(): void {
    if (!this.bombs) return;
    const now = Date.now();
    if (!Number.isFinite(this.roundEndsAt)) {
      if (this.frozen || !Number.isFinite(this.nextNuclearBattleAt) || now < this.nextNuclearBattleAt) return;
      this.startTimedRound(now);
    }
    const remaining = Math.max(0, Math.ceil((this.roundEndsAt! - now) / 1000));
    if (remaining === 0) {
      this.finishTimedRound();
      return;
    }
    if (remaining !== this.roundSecond) {
      this.roundSecond = remaining;
      this.visual.setRoundClock(remaining, this.roundScores);
    }
  }

  private finishTimedRound(): void {
    const [first, second] = this.roundScores;
    const winner: 0 | 1 | null = first === second ? null : first > second ? 0 : 1;
    const message = winner === null
      ? '¡EMPATE EN LA BATALLA DE NÚCLEOS!'
      : `¡${this.match.config.names[winner]} GANA LA BATALLA DE NÚCLEOS!`;
    this.roundEndsAt = null;
    this.roundSecond = null;
    this.visual.finishNuclearBattle(winner);
    this.notifySurprise(message);
    this.speak(message);
  }

  castEventVote(sender: string, choice: 1 | 2): void {
    if (!this.bombs || this.eventPollEndsAt === null || Date.now() > this.eventPollEndsAt) return;
    const voter = sender.replace(/^@/, '').trim();
    if (!voter) return;
    // Whoever writes first chooses, and that closes the poll.
    this.eventPick = { choice, voter };
    this.eventPollEndsAt = 0;
  }

  private maybeOpenEventPoll(): void {
    if (!this.bombs || !Number.isFinite(this.nextSurpriseAt)) return;
    const now = Date.now();
    if (this.eventPollEndsAt !== null) {
      if (now < this.eventPollEndsAt) return;
      const pick = this.eventPick;
      const choice: 1 | 2 = pick?.choice ?? (Math.random() < 0.5 ? 1 : 2);
      this.eventPollEndsAt = null;
      this.eventPick = null;
      this.revealing = true;
      this.speak(pick
        ? `¡${pick.voter} eligió el evento ${choice}!`
        : `¡Nadie eligió! El juego saca el evento ${choice}.`);
      this.visual.revealEvent(choice, pick?.voter ?? null, () => this.resolveEvent());
      return;
    }
    if (now < this.nextSurpriseAt) return;
    this.eventPick = null;
    this.eventPollEndsAt = now + EVENT_POLL_WINDOW_MS;
    // The effect stays secret until the reveal.
    this.visual.openEventPoll(EVENT_POLL_WINDOW_MS);
    this.speak('¡Evento sorpresa! Escriban evento uno o evento dos. El primero elige.');
    this.nextSurpriseAt = now + this.surpriseDelay();
  }

  private resolveEvent(): EventResult {
    this.revealing = false;
    // Only surprises that really change the score.
    const possible = EVENT_OUTCOMES.filter((outcome) =>
      outcome.every((direction, side) => direction === 0 || this.eventDelta(side as 0 | 1, direction) !== 0));
    const result = this.applyEvent(possible[Math.floor(Math.random() * possible.length)]);
    const changes = result.changes
      .map(({ name, delta }) => `${name} ${delta < 0 ? 'pierde' : 'gana'} ${Math.abs(delta)} puntos`);
    this.speak(`${result.title} ${changes.join(' y ')}`);
    return result;
  }

  private eventDelta(side: 0 | 1, direction: number): number {
    const score = this.match.snapshot()[side];
    const { target } = this.match.config;
    const points = Math.round(target / 6);
    if (direction > 0) return Math.min(points, target - score);
    return direction < 0 ? -Math.min(points, score) : 0;
  }

  private applyEvent(outcome: [number, number]): EventResult {
    const { names, target } = this.match.config;
    const deltas: [number, number] = [this.eventDelta(0, outcome[0]), this.eventDelta(1, outcome[1])];
    const result = this.match.voteCounts(deltas);
    this.previousScores = [...result.scores];
    this.showResult(result);
    if (this.finaleStarted && Math.max(...result.scores) < target * 0.75) {
      this.finaleStarted = false;
      this.visual.clearFinalPhase?.();
    }
    const changes = ([0, 1] as const)
      .filter((side) => deltas[side] !== 0)
      .map((side) => ({ side, name: names[side], delta: deltas[side] }));
    const title = changes.length > 1
      ? '¡DOBLE IMPACTO!'
      : changes[0]?.delta > 0 ? '¡GOLPE DE SUERTE!' : '¡ONDA EXPANSIVA!';
    return { title, changes };
  }

  private maybeStartFinale(scores: [number, number], winner: MatchResult['winner']): void {
    if (!this.bombs || this.finaleStarted || winner !== null) return;
    if (Math.max(...scores) < this.match.config.target * 0.75) return;
    this.finaleStarted = true;
    this.visual.showFinalPhase?.();
    this.notifySurprise('¡NÚCLEO CRÍTICO! La base está por colapsar.');
    this.speak('¡Núcleo crítico! La base está por colapsar.');
  }

  private surpriseDelay(): number {
    return EVENT_POLL_MIN_DELAY_MS + Math.random() * EVENT_POLL_DELAY_SPREAD_MS;
  }
}
