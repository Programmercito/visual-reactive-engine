import type * as THREE from 'three';
import type { AnimationEngine } from '../core/animation-engine';
import { Match, type MatchConfig } from './match';
import { CompetitionScene, loadPortrait } from './competition-scene';

export class Competition {
  private match: Match;
  private visual: CompetitionScene;
  private winnerTimer = 0;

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
  }

  resize(camera: THREE.OrthographicCamera): void {
    this.visual.resize(camera);
  }

  name(index: number): string {
    return this.match.config.names[index];
  }

  vote(text: string): void {
    const result = this.match.vote(text);
    if (!result.matched.some(Boolean)) return;
    this.visual.render(this.match.config.names, result.winner === null ? result.scores : [0, 0]);
    result.matched.forEach((matched, index) => {
      if (!matched) return;
      this.visual.playVote(index);
      if (result.winner === null) this.visual.animateVote(index);
    });
    if (result.winner !== null) {
      clearTimeout(this.winnerTimer);
      const message = result.winner === 'tie'
        ? '¡EMPATE! Nueva ronda'
        : `¡${this.match.config.names[result.winner]} GANA!`;
      this.visual.announce(message.toUpperCase());
      this.winnerTimer = window.setTimeout(() => this.visual.clearAnnouncement(), 4000);
    }
  }
}
