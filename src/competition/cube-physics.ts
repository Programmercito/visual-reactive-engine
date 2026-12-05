import type * as Rapier from '@dimforge/rapier3d-compat';
import { cubeCountForVotes } from './cube-layout.ts';

const STEP = 1 / 60;
// About one second of spawning for a 2000-vote burst, so cubes finish with the counter.
const MAX_SPAWN_PER_STEP = 40;
// Cubes allowed in the air at once; keeps the simulated body count low while the queue drains.
const MAX_IN_FLIGHT = 40;
// Gap left above the highest cube in the column a new cube drops onto.
const SPAWN_GAP = 0.4;
// Column-top rescans run a few times per second instead of every physics step.
const SCAN_EVERY_STEPS = 15;
export const CUBE_SIZE = 0.2;

function columnKey(column: number, row: number): number {
  return (column + 1000) * 2000 + (row + 1000);
}
// Depth of the pile in cubes: enough room for a dense pile without spilling sideways.
export const PILE_DEPTH = CUBE_SIZE * 6;
// Tall enough that a full pile stays inside the walls instead of spilling over the top.
const WALL_HALF_HEIGHT = 20;
// Thick enough that falling cubes cannot tunnel through the floor or walls.
const WALL_THICKNESS = 0.25;
const FLOOR_HALF_HEIGHT = 0.25;
// The visible plate's top surface stays at y = -3.94.
const FLOOR_CENTER_Y = -3.94 - FLOOR_HALF_HEIGHT;

export interface PileBounds {
  width: number;
  depth: number;
  // Top edge of the visible frame; cubes enter from just above it.
  top: number;
}

export class CubePhysics {
  readonly bodies: Rapier.RigidBody[] = [];
  private world: Rapier.World;
  private events: Rapier.EventQueue;
  private awaitingImpact = new Set<number>();
  // Highest cube top seen in each grid column, so spawning does not scan every cube.
  private columnTops = new Map<number, number>();
  private votes = 0;
  private pending = 0;
  private accumulator = 0;
  private stepsSinceScan = 0;
  private rapier: typeof Rapier;
  private random: () => number;
  private onImpact?: () => void;
  private bounds: PileBounds;
  private spawnTop: number;

  constructor(rapier: typeof Rapier, bounds: PileBounds, random: () => number = Math.random, onImpact?: () => void) {
    this.rapier = rapier;
    this.bounds = bounds;
    this.spawnTop = bounds.top;
    this.random = random;
    this.onImpact = onImpact;
    this.world = new rapier.World({ x: 0, y: -9.81, z: 0 });
    this.events = new rapier.EventQueue(true);
    this.world.timestep = STEP;
    const halfWidth = bounds.width / 2;
    const halfDepth = bounds.depth / 2;
    this.world.createCollider(
      rapier.ColliderDesc.cuboid(halfWidth + WALL_THICKNESS, FLOOR_HALF_HEIGHT, halfDepth + WALL_THICKNESS)
        .setTranslation(0, FLOOR_CENTER_Y, 0)
        .setFriction(0.8),
    );
    const walls = [
      [halfWidth + WALL_THICKNESS, 0, WALL_THICKNESS, halfDepth],
      [-halfWidth - WALL_THICKNESS, 0, WALL_THICKNESS, halfDepth],
      [0, halfDepth + WALL_THICKNESS, halfWidth, WALL_THICKNESS],
      [0, -halfDepth - WALL_THICKNESS, halfWidth, WALL_THICKNESS],
    ];
    for (const [x, z, hx, hz] of walls) {
      this.world.createCollider(
        rapier.ColliderDesc.cuboid(hx, WALL_HALF_HEIGHT, hz)
          .setTranslation(x, -4 + WALL_HALF_HEIGHT, z)
          .setFriction(0.8),
      );
    }
  }

  // Cubes not yet landed: still waiting to drop or still falling.
  get remaining(): number {
    return this.pending + this.awaitingImpact.size;
  }

  // Bumps only when existing body indices shift (a removal or clear); appended cubes keep their index.
  layoutVersion = 0;

  setSpawnTop(top: number): void {
    this.spawnTop = top;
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
      if (this.pending > 0) {
        for (let n = Math.min(this.pending, MAX_SPAWN_PER_STEP); n > 0 && this.awaitingImpact.size < MAX_IN_FLIGHT; n--) {
          if (this.spawn()) this.pending--;
        }
      }
      this.world.step(this.events);
      this.events.drainCollisionEvents((first, second, started) => {
        if (!started) return;
        if (this.awaitingImpact.delete(first)) this.onImpact?.();
        if (this.awaitingImpact.delete(second)) this.onImpact?.();
      });
      // Scanning every body each step is the costly part; a few times per second is plenty.
      if (++this.stepsSinceScan >= SCAN_EVERY_STEPS) {
        this.stepsSinceScan = 0;
        this.scan();
      }
    }
  }

  // Drops cubes that fell out of the plate and refreshes the per-column tops used by spawn().
  private scan(): void {
    this.columnTops.clear();
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const position = this.bodies[i].translation();
      if (position.y < -4.65) {
        this.awaitingImpact.delete(this.bodies[i].collider(0).handle);
        this.world.removeRigidBody(this.bodies[i]);
        this.bodies.splice(i, 1);
        this.layoutVersion++;
      } else {
        const key = columnKey(Math.round(position.x / CUBE_SIZE), Math.round(position.z / CUBE_SIZE));
        this.columnTops.set(key, Math.max(this.columnTops.get(key) ?? -Infinity, position.y));
      }
    }
  }

  clear(): void {
    this.bodies.forEach((body) => this.world.removeRigidBody(body));
    this.bodies.length = 0;
    this.layoutVersion++;
    this.awaitingImpact.clear();
    this.columnTops.clear();
    this.votes = 0;
    this.pending = 0;
    this.accumulator = 0;
  }

  private spawn(): boolean {
    const angle = this.random() * Math.PI * 2;
    const x = (this.random() - 0.5) * (this.bounds.width - CUBE_SIZE);
    const z = (this.random() - 0.5) * (this.bounds.depth - CUBE_SIZE);
    // Every cube enters from the top edge of the frame, but never inside the column's pile.
    const column = Math.round(x / CUBE_SIZE);
    const row = Math.round(z / CUBE_SIZE);
    let highest = -Infinity;
    for (let dc = -1; dc <= 1; dc++) {
      for (let dr = -1; dr <= 1; dr++) {
        highest = Math.max(highest, this.columnTops.get(columnKey(column + dc, row + dr)) ?? -Infinity);
      }
    }
    const y = Math.max(this.spawnTop, highest + CUBE_SIZE) + SPAWN_GAP;
    this.columnTops.set(columnKey(column, row), Math.max(this.columnTops.get(columnKey(column, row)) ?? -Infinity, y));
    const body = this.world.createRigidBody(
      this.rapier.RigidBodyDesc.dynamic()
        .setCcdEnabled(true)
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
