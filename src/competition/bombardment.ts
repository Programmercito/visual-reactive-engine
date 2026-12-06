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
  ctx.beginPath();
  ctx.moveTo(64, 29);
  ctx.quadraticCurveTo(64, 10, 81, 10);
  ctx.stroke();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(82, 10, 8, 0, Math.PI * 2);
  ctx.fill();
  const gradient = ctx.createRadialGradient(45, 50, 2, 64, 77, 48);
  gradient.addColorStop(0, attacker === 0 ? '#99f2ff' : '#ffc4d4');
  gradient.addColorStop(0.38, attacker === 0 ? '#1599c5' : '#d72f62');
  gradient.addColorStop(1, '#10131d');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(64, 77, 48, 0, Math.PI * 2);
  ctx.fill();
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
