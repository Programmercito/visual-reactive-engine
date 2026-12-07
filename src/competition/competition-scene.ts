import * as THREE from 'three';
import gsap from 'gsap';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import type { Font } from 'three/addons/loaders/FontLoader.js';
import type { AnimationEngine } from '../core/animation-engine';
import { getFont } from '../effects/text-font';
import { leadingProgress, portraitCrop } from './match';
import { cubeCountForVotes } from './cube-layout';
import { CUBE_SIZE, PILE_DEPTH, CubePhysics } from './cube-physics';
import { CubeSound } from './cube-sound';
import { Bombardment, bombTexture } from './bombardment';
import { VERTICAL_WIDTH } from '../core/camera';

const COLORS = [0x30cfff, 0xff5a87] as const;
const PROGRESS_BAR_WIDTH = VERTICAL_WIDTH * 0.9;
const PROGRESS_BAR_Y = -4.37;
const WINNER_BANNER_Y = 3;
const CUBE_POP_DURATION = 0.5;
const cubePop = gsap.parseEase('back.out(1.8)');

// Each cube gets its own shade of the team color so the pile stays readable against the platform.
function cubeShade(base: number): THREE.Color {
  return new THREE.Color(base).offsetHSL((Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.3);
}

function placeholder(color: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 778;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, 512, 778);
  gradient.addColorStop(0, `#${new THREE.Color(color).multiplyScalar(0.65).getHexString()}`);
  gradient.addColorStop(1, '#101e37');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 778);
  ctx.fillStyle = 'rgba(255,255,255,.25)';
  ctx.beginPath();
  ctx.arc(256, 285, 100, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(256, 780, 205, 260, 0, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// White rounded tile with a soft gradient and highlight; instance colors tint it per cube.
function cubeTexture(): THREE.CanvasTexture {
  const size = 128;
  const radius = 26;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const inset = 6;
  const edge = size - inset;
  ctx.beginPath();
  ctx.moveTo(inset + radius, inset);
  ctx.arcTo(edge, inset, edge, edge, radius);
  ctx.arcTo(edge, edge, inset, edge, radius);
  ctx.arcTo(inset, edge, inset, inset, radius);
  ctx.arcTo(inset, inset, edge, inset, radius);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0, inset, 0, edge);
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(1, '#c9d2e0');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  ctx.beginPath();
  ctx.roundRect(16, 14, size - 40, 18, 9);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

class Label {
  private group = new THREE.Group();
  private mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  private outlines: THREE.Mesh[] = [];
  private font: Font | null = null;
  private value = '';
  private rendered: string | null = null;

  constructor(parent: THREE.Object3D, y: number, private size: number, private width: number, color = 0xffffff, x = 0) {
    this.group.position.set(x, y, 0.6);
    this.mesh.position.z = 0.12;
    this.mesh.material.color.setHex(color);
    const outlineMaterial = new THREE.MeshBasicMaterial({ color: 0x101020 });
    for (let i = 0; i < 8; i++) {
      const outline = new THREE.Mesh(this.mesh.geometry, outlineMaterial);
      const angle = i * Math.PI / 4;
      outline.position.set(Math.cos(angle) * 0.06, Math.sin(angle) * 0.06, 0);
      this.outlines.push(outline);
      this.group.add(outline);
    }
    this.group.add(this.mesh);
    parent.add(this.group);
    getFont((font) => {
      this.font = font;
      this.set(this.value);
    });
  }

  set(value: string): void {
    this.value = value;
    this.group.visible = Boolean(value);
    if (!this.font || this.rendered === value) return;
    this.rendered = value;
    const geometry = new TextGeometry(value || ' ', { font: this.font, size: this.size, depth: 0.09, curveSegments: 4 });
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    const width = Math.max(bounds.max.x - bounds.min.x, 0.01);
    geometry.translate(-(bounds.min.x + bounds.max.x) / 2, -(bounds.min.y + bounds.max.y) / 2, 0);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    this.outlines.forEach((outline) => { outline.geometry = geometry; });
    gsap.killTweensOf(this.group.scale);
    this.group.scale.setScalar(Math.min(1, this.width / width));
  }

  positionAt(x: number, y: number): void {
    this.group.position.set(x, y, 0.6);
  }

  pulse(): void {
    const scale = this.group.scale.x;
    gsap.fromTo(this.group.scale, { x: scale * 1.22, y: scale * 1.22, z: scale }, {
      x: scale, y: scale, z: scale, duration: 0.6, ease: 'back.out(2)', overwrite: true,
    });
  }
}

export async function loadPortrait(source: string): Promise<THREE.Texture> {
  const texture = await new THREE.TextureLoader().loadAsync(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class CompetitionScene {
  private names: Label[] = [];
  private voteOptions: Label[] = [];
  private scores: Label[] = [];
  private wins: Label[] = [];
  private portraits: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private teams: THREE.Group[] = [];
  private stacks: THREE.InstancedMesh[] = [];
  private physics: CubePhysics[] = [];
  private cubeSpawnTimes = new WeakMap<CubePhysics['bodies'][number], number>();
  private cubeColors = new WeakMap<CubePhysics['bodies'][number], THREE.Color>();
  // Per team: the layout version last seen and how many instances have been written for it.
  private layoutSeen = [-1, -1];
  private written = [0, 0];
  private sound: CubeSound | null = null;
  private currentScores: [number, number] = [0, 0];
  private competitorNames: [string, string] = ['', ''];
  private shownScores: [number, number] = [-1, -1];
  private cubeTransform = new THREE.Object3D();
  private platforms: THREE.Mesh[] = [];
  private rims: THREE.LineSegments[] = [];
  private banner: Label;
  private bannerGroup = new THREE.Group();
  private progressGroup = new THREE.Group();
  private progressFill: THREE.Mesh | null = null;
  private progressLabel: Label | null = null;
  private progressState = '';
  private celebration: THREE.Mesh[] = [];
  private frameWidth = 4.5;
  private frameHeight = 16;
  private frameTop = 8;
  private bombardment: Bombardment | null = null;
  private readonly target: number;
  private readonly showProgress: boolean;

  constructor(scene: THREE.Scene, engine: AnimationEngine, target: number, bombs = false) {
    this.target = target;
    this.showProgress = bombs;
    const tileGeometry = new THREE.PlaneGeometry(CUBE_SIZE, CUBE_SIZE);
    const tileTexture = cubeTexture();
    const photoGeometry = new THREE.PlaneGeometry(1, 1);
    const bombTextures: THREE.Texture[] = [];

    for (let side = 0; side < 2; side++) {
      const color = COLORS[side];
      const photo = new THREE.Mesh(photoGeometry, new THREE.MeshBasicMaterial({
        map: placeholder(color), transparent: true, depthWrite: false,
      }));
      photo.position.z = -2;
      scene.add(photo);
      this.portraits.push(photo);

      const team = new THREE.Group();
      scene.add(team);
      this.teams.push(team);
      this.names.push(new Label(team, -5.05, 0.55, 3.5));
      const voteOption = new Label(team, 0, 2.3, 3.5);
      voteOption.set(side === 0 ? 'A' : 'B');
      this.voteOptions.push(voteOption);
      this.scores.push(new Label(team, -6.15, 1.1, 3.5, color));
      if (!bombs) {
        const voteLabel = new Label(team, -7.05, 0.24, 2.5);
        voteLabel.set('VOTOS');
      }
      this.wins.push(new Label(team, -7.52, 0.22, 3.5, 0xffdf8b));

      const texture = bombs ? bombTexture(side) : tileTexture;
      if (bombs) bombTextures.push(texture);
      const cubeMaterial = new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 });
      const stack = new THREE.InstancedMesh(tileGeometry, cubeMaterial, cubeCountForVotes(target));
      stack.count = 0;
      stack.frustumCulled = false;
      stack.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.stacks.push(stack);

      // Unit-sized boxes; resize() scales them to the photo width and the pile depth.
      const platform = new THREE.Mesh(
        new THREE.BoxGeometry(1, 0.16, 1),
        new THREE.MeshStandardMaterial({ color: 0x1a2941, emissive: color, emissiveIntensity: 0.22, metalness: 0.7, roughness: 0.3 }),
      );
      platform.position.set(0, -4.02, 0);
      team.add(platform);
      this.platforms.push(platform);
      const rim = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 0.16, 1)),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }),
      );
      rim.position.set(0, -4.02, 0);
      team.add(rim);
      this.rims.push(rim);

    }

    if (bombs) {
      const progressTrack = new THREE.Mesh(
        new THREE.PlaneGeometry(PROGRESS_BAR_WIDTH, 0.56),
        new THREE.MeshBasicMaterial({ color: 0x182338 }),
      );
      progressTrack.position.set(0, PROGRESS_BAR_Y, 0.65);
      this.progressGroup.add(progressTrack);
      this.progressFill = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 0.46),
        new THREE.MeshBasicMaterial({ color: COLORS[0] }),
      );
      this.progressFill.position.set(-PROGRESS_BAR_WIDTH / 2, PROGRESS_BAR_Y, 0.67);
      this.progressFill.scale.x = 0;
      this.progressGroup.add(this.progressFill);
      this.progressLabel = new Label(this.progressGroup, PROGRESS_BAR_Y, 0.28, PROGRESS_BAR_WIDTH - 0.3, 0xffffff);
      scene.add(this.progressGroup);
    }

    this.stacks.forEach((stack, side) => this.teams[bombs ? 1 - side : side].add(stack));
    if (bombs) this.bombardment = new Bombardment(
      scene, this.portraits, this.stacks, bombTextures, engine, () => this.sound?.playExplosion(),
    );
    scene.add(this.bannerGroup);
    this.banner = new Label(this.bannerGroup, WINNER_BANNER_Y, 0.75, VERTICAL_WIDTH - 0.6, 0xffdf8b);
    const confettiGeometry = new THREE.OctahedronGeometry(0.1);
    for (let i = 0; i < 36; i++) {
      const particle = new THREE.Mesh(confettiGeometry, new THREE.MeshBasicMaterial({ color: i % 2 ? COLORS[0] : COLORS[1] }));
      particle.visible = false;
      this.bannerGroup.add(particle);
      this.celebration.push(particle);
    }
    engine.add({
      update: (dt, time) => {
        this.teams.forEach((_team, i) => {
          const physics = this.physics[i];
          if (physics) {
            physics.update(dt);
            // The counter shows only cubes that have been dropped, so it stops with the pile.
            const landed = Math.max(0, this.currentScores[i] - physics.remaining);
            if (landed !== this.shownScores[i]) {
              this.shownScores[i] = landed;
              this.scores[i].set(String(landed));
            }
            const stack = this.stacks[i];
            if (physics.layoutVersion !== this.layoutSeen[i]) {
              // Indices shifted, so every instance must be rewritten.
              this.layoutSeen[i] = physics.layoutVersion;
              this.written[i] = 0;
            }
            let wrote = false;
            let colored = false;
            physics.bodies.forEach((body, index) => {
              const isNew = index >= this.written[i];
              let spawnedAt = this.cubeSpawnTimes.get(body);
              if (spawnedAt === undefined) {
                spawnedAt = time;
                this.cubeSpawnTimes.set(body, spawnedAt);
                this.cubeColors.set(body, cubeShade(COLORS[i]));
              }
              const popping = time - spawnedAt < CUBE_POP_DURATION;
              if (!isNew && !popping && !physics.retiredThisFrame.has(body)
                && (physics.retiredBodies.has(body) || body.isSleeping())) return;
              if (isNew && !bombs) {
                stack.setColorAt(index, this.cubeColors.get(body)!);
                colored = true;
              }
              const position = body.translation();
              const rotation = body.rotation();
              // Tiles are flat, so only the spin around the view axis is kept.
              const spin = 2 * Math.atan2(rotation.z, rotation.w);
              const grow = cubePop(Math.min(1, (time - spawnedAt) / CUBE_POP_DURATION));
              this.cubeTransform.position.set(position.x, position.y, position.z);
              this.cubeTransform.rotation.set(0, 0, spin);
              this.cubeTransform.scale.setScalar(Math.max(grow, 0.001));
              this.cubeTransform.updateMatrix();
              stack.setMatrixAt(index, this.cubeTransform.matrix);
              wrote = true;
            });
            this.written[i] = physics.bodies.length;
            stack.count = physics.bodies.length;
            if (wrote) stack.instanceMatrix.needsUpdate = true;
            if (colored && stack.instanceColor) stack.instanceColor.needsUpdate = true;
          }
        });
        if (this.showProgress && this.shownScores.every((score) => score >= 0)) {
          this.updateLeadingProgress(this.shownScores);
        }
        return true;
      },
    });
    try {
      this.sound = new CubeSound();
      const hint = document.createElement('div');
      hint.textContent = 'Haz clic para activar el sonido';
      hint.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);padding:10px 18px;background:rgba(0,0,0,0.7);color:#ffdf8b;font:600 16px sans-serif;border-radius:8px;pointer-events:none;z-index:10;';
      const hideHint = () => hint.remove();
      if (this.sound.isRunning()) {
        hint.remove();
      } else {
        document.body.appendChild(hint);
      }
      const resumeAudio = () => this.sound?.resume(hideHint);
      window.addEventListener('pointerdown', resumeAudio);
      window.addEventListener('keydown', resumeAudio);
    } catch (error: unknown) {
      console.error('No se pudo iniciar el sonido de la competencia:', error);
      this.banner.set('ERROR DE AUDIO');
    }
    import('@dimforge/rapier3d-compat').then(async (rapier) => {
      await rapier.init();
      const bounds = { width: this.frameWidth, depth: PILE_DEPTH, top: this.frameTop };
      this.physics = [0, 1].map((side) => new CubePhysics(rapier, bounds, Math.random, () => this.sound?.play(side)));
      this.currentScores.forEach((score, i) => this.physics[i].setVotes(score));
    }).catch((error: unknown) => {
      console.error('No se pudo iniciar la física de la competencia:', error);
      this.banner.set('ERROR DE FÍSICA');
    });
  }

  resize(camera: THREE.OrthographicCamera): void {
    const width = camera.right - camera.left;
    const height = camera.top - camera.bottom;
    this.frameWidth = width / 2;
    this.frameHeight = height;
    this.frameTop = camera.top;
    this.bombardment?.resize(this.frameWidth, height);
    this.physics.forEach((physics) => physics.setSpawnTop(camera.top));
    this.progressGroup.position.y = -(height - 16) / 2;
    this.platforms.forEach((platform) => platform.scale.set(this.frameWidth, 1, PILE_DEPTH));
    this.rims.forEach((rim) => rim.scale.set(this.frameWidth + 0.02, 1, PILE_DEPTH + 0.02));
    this.portraits.forEach((photo, index) => {
      photo.position.x = (index === 0 ? -1 : 1) * width / 4;
      photo.position.y = 0;
      photo.scale.set(this.frameWidth + 0.002, height + 0.002, 1);
      this.cropPortrait(photo.material.map!, index);
      this.teams[index].position.set(photo.position.x, -(height - 16) / 2, 0);
      this.voteOptions[index].positionAt(0, this.frameTop - this.teams[index].position.y - 1.45);
    });
    this.bannerGroup.position.y = -(height - 16) / 2;
  }

  private cropPortrait(texture: THREE.Texture, index: number): void {
    const image = texture.image as {
      width: number;
      height: number;
      naturalWidth?: number;
      naturalHeight?: number;
    };
    const name = this.competitorNames[index].trim().toLowerCase();
    const focusX = name === 'cr7' ? 0.64 : 0.5;
    const verticalOffset = name === 'messi' || name === 'cr7' ? 0.06 : 0;
    const crop = portraitCrop(
      image.naturalWidth || image.width,
      image.naturalHeight || image.height,
      this.frameWidth,
      this.frameHeight,
      focusX,
      verticalOffset,
    );
    if (texture.wrapS !== THREE.ClampToEdgeWrapping || texture.wrapT !== THREE.ClampToEdgeWrapping) {
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.needsUpdate = true;
    }
    texture.repeat.set(crop.x, crop.y);
    texture.offset.set(crop.offsetX, crop.offsetY);
  }

  setPortrait(index: number, texture: THREE.Texture): void {
    const material = this.portraits[index].material;
    this.cropPortrait(texture, index);
    material.map?.dispose();
    material.map = texture;
    material.needsUpdate = true;
  }

  render(names: [string, string], scores: [number, number]): void {
    if (scores.every((score) => score === 0) && this.currentScores.some(Boolean)) this.bombardment?.reset();
    this.currentScores = [...scores];
    for (let i = 0; i < 2; i++) {
      this.competitorNames[i] = names[i];
      this.names[i].set(names[i].toUpperCase());
      this.physics[i]?.setVotes(scores[i]);
    }
  }

  private updateLeadingProgress(scores: [number, number]): void {
    if (!this.progressFill || !this.progressLabel) return;
    const { leader, progress, remaining } = leadingProgress(scores, this.target);
    const format = (value: number) => value.toLocaleString('es-MX');
    const score = Math.max(...scores);
    const label = leader === null
      ? `EMPATE · ${format(score)} / ${format(this.target)} · FALTAN ${format(remaining)}`
      : `LÍDER: ${this.competitorNames[leader].toUpperCase()} · ${format(score)} / ${format(this.target)} · FALTAN ${format(remaining)}`;
    const state = `${leader}:${progress}:${label}`;
    if (state === this.progressState) return;
    this.progressState = state;
    this.progressFill.scale.x = PROGRESS_BAR_WIDTH * progress;
    this.progressFill.position.x = -PROGRESS_BAR_WIDTH / 2 + (PROGRESS_BAR_WIDTH * progress) / 2;
    (this.progressFill.material as THREE.MeshBasicMaterial).color.setHex(leader === null ? 0xffdf8b : COLORS[leader]);
    this.progressLabel.set(label);
  }

  renderWins(wins: [number, number]): void {
    this.wins.forEach((label, index) => label.set(`VICTORIAS HOY: ${wins[index]}`));
  }

  scoresSettled(): boolean {
    return this.physics.length === 2
      && this.shownScores.every((score, index) => score === this.currentScores[index]);
  }

  animateVote(index: number): void {
    this.scores[index].pulse();
  }

  playVote(index: number): void {
    this.sound?.playVote(index);
  }

  playVictory(): void {
    this.sound?.playVictory();
  }

  explodeLoser(loser: number): void {
    this.bombardment?.explode(loser);
  }

  announce(message: string): void {
    this.banner.set(message);
    this.banner.pulse();
    this.celebration.forEach((particle) => {
      gsap.killTweensOf(particle.position);
      particle.visible = true;
      particle.position.set(0, WINNER_BANNER_Y, 2);
      gsap.to(particle.position, {
        x: (Math.random() - 0.5) * this.frameWidth * 2,
        y: WINNER_BANNER_Y + Math.random() * 2.2,
        z: Math.random() * 2,
        duration: 1.2 + Math.random(),
        ease: 'power2.out',
        onComplete: () => { particle.visible = false; },
      });
    });
  }

  clearAnnouncement(): void {
    this.banner.set('');
  }
}
