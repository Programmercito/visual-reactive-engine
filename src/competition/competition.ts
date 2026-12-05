import type * as THREE from 'three';
import type { AnimationEngine } from '../core/animation-engine';
import { Match, votesPerTick, type MatchConfig, type MatchResult } from './match';
import { CompetitionScene, loadPortrait } from './competition-scene';

const TICK_MS = 100;

export class Competition {
  private match: Match;
  private visual: CompetitionScene;
  private winnerTimer = 0;
  private frozen = false;
  private queue: string[] = [];

  constructor(config: MatchConfig, scene: THREE.Scene, engine: AnimationEngine, photoUrls: [string, string]) {
    this.match = new Match(config);
    this.visual = new CompetitionScene(scene, engine, this.match.config.target);
    this.visual.render(this.match.config.names, [0, 0]);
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
    this.queue.push(text);
  }

  private drain(): void {
    if (!this.queue.length) return;
    const texts = this.queue.splice(0, votesPerTick(this.queue.length));
    const matched: [boolean, boolean] = [false, false];
    let result: MatchResult | null = null;
    for (const text of texts) {
      const step = this.match.vote(text);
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
      const message = result.winner === 'tie'
        ? '¡EMPATE! Nueva ronda'
        : `¡${this.match.config.names[result.winner]} GANA!`;
      this.visual.announce(message.toUpperCase());
      if (result.winner !== 'tie') this.visual.playVictory();
      clearTimeout(this.winnerTimer);
      this.winnerTimer = window.setTimeout(() => {
        this.visual.clearAnnouncement();
        this.visual.render(this.match.config.names, [0, 0]);
        this.frozen = false;
      }, 4000);
    }
  }
}
