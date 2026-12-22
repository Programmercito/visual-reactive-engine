import * as THREE from 'three';
import gsap from 'gsap';
import type { AnimationEngine } from '../core/animation-engine';
import { ExplosionEffect } from '../effects/explosion';
import { CUBE_SIZE } from './cube-physics';

export function bombTexture(attacker: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.strokeStyle = '#d7b87b';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(64, 32);
  ctx.quadraticCurveTo(62, 12, 81, 13);
  ctx.stroke();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(82, 13, 8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = attacker === 0 ? '#20bce8' : '#f34f80';
  ctx.beginPath();
  ctx.arc(64, 77, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = attacker === 0 ? '#075b75' : '#8d2145';
  ctx.lineWidth = 4;
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class Bombardment {
  private width = 4.5;
  private height = 16;
  private fragments: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private cover: THREE.Group | null = null;
  private coverSide: number | null = null;
  private coverTexture: THREE.Texture | null = null;
  private delayedExplosion: gsap.core.Tween | null = null;
  private blast: THREE.Group | null = null;
  private blastTimeline: gsap.core.Timeline | null = null;
  private explosionCleanup: (() => void) | null = null;

  constructor(
    private scene: THREE.Scene,
    private portraits: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[],
    private stacks: THREE.InstancedMesh[],
    private textures: THREE.Texture[],
    private engine: AnimationEngine,
    private playExplosion: () => void,
  ) {}

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    if (this.cover && this.coverSide !== null) {
      this.cover.scale.set(width, height, 1);
      this.cover.position.x = (this.coverSide === 0 ? -1 : 1) * width / 2;
      this.coverTexture?.repeat.set(width / CUBE_SIZE, height / CUBE_SIZE);
    }
  }

  explode(loser: number): void {
    const attacker = 1 - loser;
    const photo = this.portraits[loser];
    const texture = this.textures[attacker].clone();
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(this.width / CUBE_SIZE, this.height / CUBE_SIZE);
    texture.needsUpdate = true;
    this.coverTexture = texture;
    this.coverSide = loser;
    const geometry = new THREE.PlaneGeometry(1, 1);
    const background = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x141b27 }));
    const tiles = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.1 }));
    tiles.position.z = 0.01;
    this.cover = new THREE.Group();
    this.cover.add(background, tiles);
    this.cover.position.set(photo.position.x, 0, -1.5);
    this.cover.scale.set(this.width, this.height, 1);
    this.scene.add(this.cover);
    this.delayedExplosion = gsap.delayedCall(0.6, () => {
      this.removeCover();
      this.stacks[attacker].visible = false;
      photo.visible = false;
      this.playExplosion();
      this.shatter(photo);
      this.delayedExplosion = null;
    });
  }

  playCombo(attacker: number, comboCount: number): void {
    const target = this.portraits[1 - attacker];
    const color = attacker === 0 ? 0x30cfff : 0xff5a87;
    this.spawnShockwave(target.position.x, -3.2, color, 2.6 + Math.min(comboCount, 4) * 0.4, 0.7);
    this.spawnLaserColumn(target.position.x, -3.2, color, 4.5, 0.55);
    this.addParticleBurst(
      target.position.x,
      -3.2,
      comboCount >= 3 ? 'big' : 'gold-explosion',
      1.4,
      1.2 + Math.min(comboCount, 4) * 0.16,
    );
    this.playExplosion();
  }

  playShield(side: number): void {
    const x = this.portraits[side].position.x;
    const color = side === 0 ? 0x54ddff : 0xff7aa3;
    const group = new THREE.Group();
    group.position.set(x, -3.25, 2.4);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshBasicMaterial({
        color,
        wireframe: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    dome.scale.set(1.35, 0.9, 1);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.45, 0.06, 10, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.scale.set(1, 0.45, 1);

    group.add(dome, ring);
    this.scene.add(group);
    this.spawnShockwave(x, -3.25, color, 2.8, 0.65);

    gsap.to(dome.rotation, { y: Math.PI * 1.5, duration: 2.2, ease: 'power1.out' });
    gsap.to(group.scale, { x: 1.25, y: 1.25, z: 1.25, duration: 2.2, ease: 'power2.out' });
    gsap.to([dome.material, ring.material], {
      opacity: 0,
      duration: 2.2,
      ease: 'power1.in',
      onComplete: () => {
        this.scene.remove(group);
        dome.geometry.dispose();
        dome.material.dispose();
        ring.geometry.dispose();
        ring.material.dispose();
      },
    });
  }

  playMegaBomb(attacker: number): void {
    const target = this.portraits[1 - attacker];
    const color = attacker === 0 ? 0x30cfff : 0xff5a87;
    this.spawnLaserColumn(target.position.x, -1.2, 0xffe066, 11, 0.75);
    this.spawnShockwave(target.position.x, -3.2, color, 3.8, 0.85);
    this.spawnShockwave(target.position.x, -3.2, 0xffaa00, 4.6, 0.95);
    this.addParticleBurst(target.position.x, -3.2, 'big', 2, 2.2);
    this.playExplosion();
  }

  playComeback(attacker: number): void {
    const target = this.portraits[1 - attacker];
    this.spawnLaserColumn(target.position.x, -1.8, 0xff3d53, 9, 0.7);
    this.spawnShockwave(target.position.x, -3.2, 0xffdf8b, 3.6, 0.8);
    this.addParticleBurst(target.position.x, -3.2, 'big', 1.8, 1.9);
    this.playExplosion();
  }

  playDamageStage(side: number, stage: number): void {
    const x = this.portraits[side].position.x;
    const stageColor = stage === 1 ? 0xffb13b : stage === 2 ? 0xff5c43 : 0xff1e42;
    this.spawnShockwave(x, -3.35, stageColor, 2.2 + stage * 0.8, 0.65 + stage * 0.12);
    if (stage >= 2) {
      this.spawnLaserColumn(x, -2.2, stageColor, 6 + stage * 2, 0.65);
    }
    if (stage >= 3) {
      this.startBlast(x);
      this.addParticleBurst(x, -3.2, 'big', 2, 2.2);
      this.playExplosion();
      return;
    }
    const burstCount = stage === 1 ? 2 : 3;
    const preset = stage >= 2 ? 'big' : 'gold-explosion';
    for (let index = 0; index < burstCount; index++) {
      const offset = (index - (burstCount - 1) / 2) * 0.65;
      this.addParticleBurst(x + offset, -3.35, preset, 1.5, 1.2 + stage * 0.4);
    }
    this.playExplosion();
  }

  playShieldImpact(side: number): void {
    const x = this.portraits[side].position.x;
    const color = side === 0 ? 0x54ddff : 0xff7aa3;
    this.spawnShockwave(x, -3.4, color, 2.3, 0.45);
    this.addParticleBurst(x, -3.4, 'gold-explosion', 0.9, 1.5);
  }

  playNuclearBattleStart(): void {
    this.spawnLaserColumn(0, 0, 0xffdf8b, this.height, 1.1);
    this.spawnShockwave(0, 0, 0xffffff, this.width * 2, 1.2);
    this.portraits.forEach((portrait, side) => {
      const color = side === 0 ? 0x30cfff : 0xff5a87;
      this.spawnLaserColumn(portrait.position.x, 0, color, this.height * 0.8, 1.2);
      this.spawnShockwave(portrait.position.x, -3.2, color, this.width, 1);
      this.addParticleBurst(portrait.position.x, -3.2, 'big', 2, 2);
    });
    this.playExplosion();
  }

  playNuclearBattleFinish(winner: 0 | 1 | null): void {
    const sides = winner === null ? [0, 1] : [winner];
    sides.forEach((side) => {
      const x = this.portraits[side].position.x;
      const color = side === 0 ? 0x30cfff : 0xff5a87;
      this.spawnLaserColumn(x, 0, color, this.height * 0.8, 1);
      this.spawnShockwave(x, -1.5, 0xffdf8b, this.width * 1.2, 1.1);
      this.spawnShockwave(x, -1.5, color, this.width, 0.9);
      this.addParticleBurst(x, -1.5, 'big', 2, 2.2);
    });
    this.playExplosion();
  }

  // Surprise event: gold and green on whoever gains, red on whoever loses.
  playEventImpact(side: number, gain: boolean): void {
    const x = this.portraits[side].position.x;
    const color = gain ? 0x4dff91 : 0xff2d4b;
    this.spawnLaserColumn(x, 0, color, this.height, 1.6);
    this.spawnShockwave(x, -0.5, color, 4.2, 1.3);
    this.spawnShockwave(x, -0.5, gain ? 0xffdf8b : 0xff8a00, 5.5, 1.7);
    for (const y of [2.5, -0.5, -3.2]) this.addParticleBurst(x, y, 'big', 2, 2.4);
    this.playExplosion();
  }

  private spawnShockwave(x: number, y: number, color: number, maxScale: number, duration: number): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.78, 1, 56),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.position.set(x, y, 2.85);
    ring.scale.setScalar(0.18);
    this.scene.add(ring);
    gsap.to(ring.scale, { x: maxScale, y: maxScale, duration, ease: 'power3.out' });
    gsap.to(ring.material, {
      opacity: 0,
      duration,
      ease: 'power2.in',
      onComplete: () => {
        this.scene.remove(ring);
        ring.geometry.dispose();
        ring.material.dispose();
      },
    });
  }

  private spawnLaserColumn(x: number, y: number, color: number, height: number, duration: number): void {
    const beam = new THREE.Mesh(
      new THREE.PlaneGeometry(0.85, height),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    beam.position.set(x, y, 2.75);
    beam.scale.set(0.15, 1, 1);
    this.scene.add(beam);
    gsap.to(beam.scale, { x: 2.1, duration: duration * 0.45, ease: 'power2.out' });
    gsap.to(beam.material, {
      opacity: 0,
      duration,
      ease: 'power2.in',
      onComplete: () => {
        this.scene.remove(beam);
        beam.geometry.dispose();
        beam.material.dispose();
      },
    });
  }

  private addParticleBurst(x: number, y: number, preset: string, duration: number, speedScale: number): void {
    const effect = new ExplosionEffect(this.scene, {
      x,
      y,
      preset,
      mode: 'gold',
      duration,
      speedScale,
    });
    this.engine.add({
      update: (dt) => effect.update(dt),
      dispose: () => effect.dispose(),
    });
  }

  private shatter(photo: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>): void {
    this.startBlast(photo.position.x);
    const columns = 5;
    const rows = 9;
    const width = this.width / columns;
    const height = this.height / rows;
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = photo.position.x - this.width / 2 + (column + 0.5) * width;
        const y = -this.height / 2 + (row + 0.5) * height;
        const corners = [
          [-width / 2, -height / 2, column / columns, row / rows],
          [width / 2, -height / 2, (column + 1) / columns, row / rows],
          [width / 2, height / 2, (column + 1) / columns, (row + 1) / rows],
          [-width / 2, height / 2, column / columns, (row + 1) / rows],
        ];
        for (const triangle of [[0, 1, 2], [0, 2, 3]]) {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(
            triangle.flatMap((index) => [corners[index][0], corners[index][1], 0]), 3,
          ));
          geometry.setAttribute('uv', new THREE.Float32BufferAttribute(
            triangle.flatMap((index) => [corners[index][2], corners[index][3]]), 2,
          ));
          const material = photo.material.clone();
          material.side = THREE.DoubleSide;
          material.transparent = true;
          const fragment = new THREE.Mesh(geometry, material);
          fragment.position.set(x, y, -1.5);
          this.scene.add(fragment);
          this.fragments.push(fragment);
          gsap.to(fragment.position, {
            x: x + (x - photo.position.x) * 1.2 + (Math.random() - 0.5) * 4,
            y: y + (y / this.height) * 6 - 2 + Math.random() * 3,
            z: 0.5 + Math.random() * 2,
            duration: 2, ease: 'power2.out',
          });
          gsap.to(fragment.rotation, {
            x: (Math.random() - 0.5) * 5, y: (Math.random() - 0.5) * 5,
            z: (Math.random() - 0.5) * 6, duration: 2, ease: 'power2.out',
          });
          gsap.to(material, { opacity: 0, delay: 1.3, duration: 0.9 });
        }
      }
    }
  }

  private startBlast(x: number): void {
    this.clearBlast();
    this.explosionCleanup?.();
    const effect = new ExplosionEffect(this.scene, {
      x, y: 0, preset: 'big', mode: 'gold', duration: 1.8, speedScale: 1.5,
    });
    let disposed = false;
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      effect.dispose();
      if (this.explosionCleanup === cleanup) this.explosionCleanup = null;
    };
    this.explosionCleanup = cleanup;
    this.engine.add({ update: (dt) => !disposed && effect.update(dt), dispose: cleanup });

    const size = 64;
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let column = 0; column < size; column++) {
        const distance = Math.hypot((column + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
        const offset = (y * size + column) * 4;
        pixels[offset] = 255;
        pixels[offset + 1] = Math.round(180 - Math.min(distance, 1) * 120);
        pixels[offset + 2] = Math.round(65 - Math.min(distance, 1) * 65);
        pixels[offset + 3] = Math.round(Math.max(0, 1 - distance) ** 1.5 * 255);
      }
    }
    const glowTexture = new THREE.DataTexture(pixels, size, size);
    glowTexture.needsUpdate = true;
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: glowTexture, transparent: true, depthWrite: false }),
    );
    glow.scale.setScalar(0.1);
    this.blast = new THREE.Group();
    this.blast.position.set(x, 0, 3);
    this.blast.add(glow);
    this.scene.add(this.blast);
    this.blastTimeline = gsap.timeline({ onComplete: () => this.clearBlast() });
    this.blastTimeline.to(glow.scale, { x: this.width * 3.5, y: this.width * 3.5, duration: 0.55, ease: 'power2.out' }, 0);
    this.blastTimeline.to(glow.material, { opacity: 0, duration: 1.1, ease: 'power2.out' }, 0.1);
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.9, 1, 64),
        new THREE.MeshBasicMaterial({
          color: i ? 0xffa21a : 0xff4100, transparent: true, depthWrite: false,
        }),
      );
      ring.scale.setScalar(0.05);
      this.blast.add(ring);
      this.blastTimeline.to(ring.scale, { x: this.width * (1.3 + i * 0.3), y: this.width * (1.3 + i * 0.3), duration: 0.85, ease: 'power2.out' }, i * 0.12);
      this.blastTimeline.to(ring.material, { opacity: 0, duration: 0.8, ease: 'power1.in' }, i * 0.12);
    }
  }

  private clearBlast(): void {
    this.blastTimeline?.kill();
    this.blastTimeline = null;
    if (!this.blast) return;
    this.blast.children.forEach((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
    this.scene.remove(this.blast);
    this.blast = null;
  }

  private removeCover(): void {
    if (!this.cover) return;
    this.cover.children.forEach((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
    this.scene.remove(this.cover);
    this.cover = null;
    this.coverSide = null;
    this.coverTexture = null;
  }

  reset(): void {
    this.delayedExplosion?.kill();
    this.delayedExplosion = null;
    this.removeCover();
    this.clearBlast();
    this.explosionCleanup?.();
    this.stacks.forEach((stack) => { stack.visible = true; });
    this.portraits.forEach((portrait) => { portrait.visible = true; });
    for (const fragment of this.fragments) {
      gsap.killTweensOf(fragment.position);
      gsap.killTweensOf(fragment.rotation);
      gsap.killTweensOf(fragment.material);
      this.scene.remove(fragment);
      fragment.geometry.dispose();
      fragment.material.dispose();
    }
    this.fragments = [];
  }
}
