import * as THREE from 'three';
import gsap from 'gsap';
import { ParticleEffect } from './particles';

export interface ExplosionOptions {
  x?: number;
  y?: number;
  preset?: string;
  duration?: number;
  mode?: string;
  speedScale?: number;
  minY?: number;
  maxY?: number;
}

export class ExplosionEffect {
  private alive = true;
  private light?: THREE.PointLight;
  private particles: ParticleEffect;
  private ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;

  constructor(
    private scene: THREE.Scene,
    options: ExplosionOptions
  ) {
    const duration = options.duration ?? 1.5;
    this.light = new THREE.PointLight(0xffaa00, 5, 12);
    this.light.position.set(options.x ?? 0, options.y ?? 0, 4);
    this.scene.add(this.light);

    gsap.to(this.light, {
      intensity: 0,
      duration,
      ease: 'power2.out',
      onComplete: () => {
        this.alive = false;
      },
    });

    // Shockwave ring that expands and fades quickly, selling the impact.
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffd27a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.ring.position.set(options.x ?? 0, options.y ?? 0, 3);
    this.ring.scale.setScalar(0.2);
    this.scene.add(this.ring);
    gsap.to(this.ring.scale, { x: 3.2, y: 3.2, duration: duration * 0.8, ease: 'power3.out' });
    gsap.to(this.ring.material, { opacity: 0, duration: duration * 0.8, ease: 'power1.in' });

    this.particles = new ParticleEffect(scene, {
      preset: options.preset || 'gold-explosion',
      x: options.x,
      y: options.y,
      duration,
      mode: options.mode,
      speedScale: options.speedScale,
      minY: options.minY,
      maxY: options.maxY,
    });
  }

  update(dt: number): boolean {
    this.particles.update(dt);
    return this.alive;
  }

  dispose(): void {
    this.particles.dispose();
    gsap.killTweensOf(this.ring.scale);
    gsap.killTweensOf(this.ring.material);
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    this.scene.remove(this.ring);
    if (this.light) {
      this.light.dispose();
      this.scene.remove(this.light);
    }
  }
}
