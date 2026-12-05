import type * as THREE from 'three';
import type { AnimationEngine } from '../core/animation-engine';
import { Match, votesPerTick, type MatchConfig, type MatchResult } from './match';
import { CompetitionScene, loadPortrait } from './competition-scene';
import { WinTally } from './win-tally';

const TICK_MS = 100;
type QueuedVote = { type: 'text'; text: string } | { type: 'gift'; remaining: number };

export class Competition {
  private match: Match;
  private visual: CompetitionScene;
  private tally: WinTally;
  private winnerTimer = 0;
  private frozen = false;
  private pendingWinner: MatchResult | null = null;
  private queue: QueuedVote[] = [];

  constructor(config: MatchConfig, scene: THREE.Scene, engine: AnimationEngine, photoUrls: [string, string]) {
    this.match = new Match(config);
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch (error: unknown) {
      console.error('No se puede acceder al almacenamiento de victorias:', error);
    }
    this.tally = new WinTally(this.match.config.names, storage);
    this.visual = new CompetitionScene(scene, engine, this.match.config.target);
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

  vote(text: string): void {
    if (this.frozen) return;
    this.queue.push({ type: 'text', text });
  }

  voteGift(count: number): void {
    if (this.frozen || count === 0) return;
    this.queue.push({ type: 'gift', remaining: count });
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
    if (!this.queue.length) return;
    const queued = this.queue.reduce((total, entry) =>
      Math.min(100, total + (entry.type === 'text' ? 1 : entry.remaining)), 0);
    let budget = votesPerTick(queued);
    const matched: [boolean, boolean] = [false, false];
    let result: MatchResult | null = null;
    while (budget > 0 && this.queue.length) {
      const entry = this.queue[0];
      let step: MatchResult;
      if (entry.type === 'text') {
        this.queue.shift();
        step = this.match.vote(entry.text);
        budget--;
      } else {
        const count = Math.min(entry.remaining, budget);
        entry.remaining -= count;
        if (entry.remaining === 0) this.queue.shift();
        step = this.match.voteGift(count);
        budget -= count;
      }
      step.matched.forEach((hit, index) => { matched[index] ||= hit; });
      result = step;
      if (step.winner !== null) break;
    }
    if (!result || !matched.some(Boolean)) return;

    this.visual.render(this.match.config.names, result.scores);
    matched.forEach((hit, index) => {
      if (!hit) return;
      this.visual.playVote(index);
      if (result!.winner === null) this.visual.animateVote(index);
    });
    if (result.winner !== null) {
      this.queue.length = 0;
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
      this.visual.renderWins(this.tally.record(winner));
      this.visual.playVictory();
    }
    clearTimeout(this.winnerTimer);
    this.winnerTimer = window.setTimeout(() => {
      this.visual.clearAnnouncement();
      this.visual.render(this.match.config.names, [0, 0]);
      this.frozen = false;
    }, 4000);
  }
}
