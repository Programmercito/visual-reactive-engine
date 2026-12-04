import type * as Rapier from '@dimforge/rapier3d-compat';
import { cubeCountForVotes } from './cube-layout.ts';

const STEP = 1 / 60;
const SPAWN_INTERVAL = 0.25;
export const CUBE_SIZE = 0.4;
export const PLATFORM_RADIUS = 1.8;

export class CubePhysics {
  readonly bodies: Rapier.RigidBody[] = [];
  private world: Rapier.World;
  private events: Rapier.EventQueue;
  private awaitingImpact = new Set<number>();
  private votes = 0;
  private pending = 0;
  private accumulator = 0;
  private spawnTimer = 0;
  private rapier: typeof Rapier;
  private random: () => number;
  private onImpact?: () => void;

  constructor(rapier: typeof Rapier, random: () => number = Math.random, onImpact?: () => void) {
    this.rapier = rapier;
    this.random = random;
    this.onImpact = onImpact;
    this.world = new rapier.World({ x: 0, y: -9.81, z: 0 });
    this.events = new rapier.EventQueue(true);
    this.world.timestep = STEP;
    this.world.createCollider(
      rapier.ColliderDesc.cylinder(0.08, PLATFORM_RADIUS - 0.07)
        .setTranslation(0, -4.02, 0)
        .setFriction(0.8),
    );
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8;
      this.world.createCollider(
        rapier.ColliderDesc.cuboid(0.34, 0.42, 0.06)
          .setTranslation(Math.sin(angle) * (PLATFORM_RADIUS - 0.15), -3.52, Math.cos(angle) * (PLATFORM_RADIUS - 0.15))
          .setRotation({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) })
          .setFriction(0.8),
      );
    }
  }

  setVotes(votes: number): void {
    if (votes < this.votes) this.clear();
    this.pending += cubeCountForVotes(votes) - cubeCountForVotes(this.votes);
    this.votes = votes;
  }

  update(dt: number): void {
    this.accumulator += Math.min(dt, 0.05);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      this.spawnTimer -= STEP;
      if (this.pending > 0 && this.spawnTimer <= 0) {
        if (this.spawn()) this.pending--;
        this.spawnTimer = SPAWN_INTERVAL;
      }
      this.world.step(this.events);
      this.events.drainCollisionEvents((first, second, started) => {
        if (!started) return;
        if (this.awaitingImpact.delete(first)) this.onImpact?.();
        if (this.awaitingImpact.delete(second)) this.onImpact?.();
      });
      for (let i = this.bodies.length - 1; i >= 0; i--) {
        if (this.bodies[i].translation().y < -4.65) {
          this.awaitingImpact.delete(this.bodies[i].collider(0).handle);
          this.world.removeRigidBody(this.bodies[i]);
          this.bodies.splice(i, 1);
        }
      }
    }
  }

  clear(): void {
    this.bodies.forEach((body) => this.world.removeRigidBody(body));
    this.bodies.length = 0;
    this.awaitingImpact.clear();
    this.votes = 0;
    this.pending = 0;
    this.accumulator = 0;
    this.spawnTimer = 0;
  }

  private spawn(): boolean {
    const top = this.bodies.reduce((max, body) => {
      const velocity = body.linvel();
      return Math.hypot(velocity.x, velocity.y, velocity.z) < 0.2
        ? Math.max(max, body.translation().y)
        : max;
    }, -4);
    const angle = this.random() * Math.PI * 2;
    const x = (this.random() - 0.5) * 1.6;
    const y = Math.min(1.5, Math.max(-2.2, top + 1.2));
    const z = (this.random() - 0.5) * 1.0;
    const blocking = this.bodies.find((body) => {
      const position = body.translation();
      return Math.abs(position.x - x) < CUBE_SIZE && Math.abs(position.y - y) < CUBE_SIZE && Math.abs(position.z - z) < CUBE_SIZE;
    });
    if (blocking) {
      // Nudge a jammed pile instead of spawning overlapping cubes.
      blocking.applyImpulse({ x: this.random() < 0.5 ? -0.1 : 0.1, y: 0, z: 0.05 }, true);
      return false;
    }
    const body = this.world.createRigidBody(
      this.rapier.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setRotation({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) })
        .setAngvel({ x: (this.random() - 0.5), y: (this.random() - 0.5), z: (this.random() - 0.5) }),
    );
    const collider = this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(CUBE_SIZE / 2, CUBE_SIZE / 2, CUBE_SIZE / 2)
        .setFriction(0.8)
        .setRestitution(0.1)
        .setActiveEvents(this.rapier.ActiveEvents.COLLISION_EVENTS),
      body,
    );
    this.awaitingImpact.add(collider.handle);
    this.bodies.push(body);
    return true;
  }
}
