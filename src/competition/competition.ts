import type * as THREE from 'three';
import type { AnimationEngine } from '../core/animation-engine';
import { Match, progressMilestoneAnnouncements, votesPerTick, type MatchConfig, type MatchResult } from './match';
import { CompetitionScene, loadPortrait } from './competition-scene';
import { WinTally } from './win-tally';

const TICK_MS = 100;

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

  constructor(
    config: MatchConfig,
    scene: THREE.Scene,
    engine: AnimationEngine,
    photoUrls: [string, string],
    private bombs = false,
    private readonly speak: (text: string) => void = () => {},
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

  name(index: number): string {
    return this.match.config.names[index];
  }

  vote(text: string, repetitions = 1, simulated = false): void {
    if (this.frozen) return;
    const matched = this.match.matchText(text);
    // A real vote stops the simulation: whatever simulated votes are still queued are dropped.
    if (!simulated) this.simulatedQueue = [0, 0];
    const target = simulated ? this.simulatedQueue : this.queue;
    matched.forEach((hit, index) => {
      if (hit) target[index] = Math.min(this.match.config.target, target[index] + repetitions);
    });
  }

  private drain(): void {
    this.visual.renderWins(this.tally.current());
    if (this.pendingWinner) {
      if (this.visual.scoresSettled()) {
        const winner = this.pendingWinner.winner;
        this.pendingWinner = null;
        if (winner !== null) this.celebrate(winner);
      }
      return;
    }
    // Real votes always drain first; simulated ones only advance while no real vote is waiting.
    const source = this.queue.some(Boolean) ? this.queue : this.simulatedQueue;
    if (!source.some(Boolean)) return;
    const counts: [number, number] = [votesPerTick(source[0]), votesPerTick(source[1])];
    source[0] -= counts[0];
    source[1] -= counts[1];
    const result = this.match.voteCounts(counts);
    if (this.bombs && typeof this.speak === 'function') {
      const announcements = progressMilestoneAnnouncements(
        this.previousScores ?? [0, 0],
        result.scores,
        this.match.config.names,
        this.match.config.target,
      );
      announcements.forEach((announcement) => this.speak(announcement));
    }
    this.previousScores = [...result.scores];

    this.visual.render(this.match.config.names, result.scores);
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
}
