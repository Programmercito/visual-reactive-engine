import * as THREE from 'three';
import gsap from 'gsap';
import type { AnimationEngine } from '../core/animation-engine';
import { EventReveal, type EventResult } from '../effects/event-reveal';
import { Label } from './label';
import { leadingProgress, portraitCrop } from './match';
import { cubeCountForVotes } from './cube-layout';
import { CUBE_SIZE, PILE_DEPTH, CubePhysics } from './cube-physics';
import { CubeSound } from './cube-sound';
import { Bombardment, bombTexture } from './bombardment';
import { VERTICAL_WIDTH } from '../core/camera';

const COLORS = [0x30cfff, 0xff5a87] as const;
const PROGRESS_BAR_WIDTH = VERTICAL_WIDTH * 0.9;
// Vertical layout (scene units, frame goes from 8 to -8). Each row has its own band so
// nothing overlaps, and the band between 5.2 and 2.4 stays free for the players' faces.
const VOTE_BADGE_INSET = 0.85;
export const VOTE_BADGE_SIZE = 0.56;
export const SENDER_OFFSET = 1.25;
const FINALE_Y = 2;
const WINNER_BANNER_Y = 1.6;
const ROUND_HUD_Y = -2.85;
const HEALTH_LABEL_Y = -3.38;
const HEALTH_BAR_Y = -3.74;
const PROGRESS_LABEL_Y = -4.36;
const PROGRESS_BAR_Y = -4.66;
const NAME_Y = -5.1;
const SCORE_Y = -6.2;
const ROUND_HUD_WIDTH = VERTICAL_WIDTH * 0.72;
const CUBE_POP_DURATION = 0.5;
// Bombs turn see-through at face height, so the pile never hides the players.
const FACE_FADE_START_Y = 0.8;
const FACE_FADE_END_Y = 2.4;
const FACE_FADE_OPACITY = 0.45;
const cubePop = gsap.parseEase('back.out(1.8)');

function fadeOverFaces(material: THREE.MeshBasicMaterial): void {
  material.transparent = true;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying float vWorldY;\n${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvWorldY = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;',
    );
    shader.fragmentShader = `varying float vWorldY;\n${shader.fragmentShader}`.replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>\ngl_FragColor.a *= mix(1.0, ${FACE_FADE_OPACITY}, smoothstep(${FACE_FADE_START_Y.toFixed(2)}, ${FACE_FADE_END_Y.toFixed(2)}, vWorldY));`,
    );
  };
}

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
  private healthFills: THREE.Mesh[] = [];
  private healthLabels: Label[] = [];
  private shieldStrength: [number, number] = [0, 0];
  private lastDamageStage: [number, number] = [0, 0];
  private roundLabel: Label | null = null;
  private roundPanel: THREE.Mesh | null = null;
  private roundPanelBorder: THREE.LineSegments | null = null;
  private roundHudTimer: gsap.core.Tween | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private baseFragments: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>[] = [];
  private destroyedBase: number | null = null;
  private banner: Label;
  private versusLabel: Label | null = null;
  private bannerGroup = new THREE.Group();
  private progressGroup = new THREE.Group();
  private progressFill: THREE.Mesh | null = null;
  private progressLabel: Label | null = null;
  private progressState = '';
  private bombSenderLabels: Label[] = [];
  private arenaCracks: THREE.LineSegments[][] = [];
  private finalBoss = new THREE.Group();
  private bossHealthFill: THREE.Mesh | null = null;
  private finaleLabel: Label | null = null;
  private celebration: THREE.Mesh[] = [];
  private frameWidth = 4.5;
  private frameHeight = 16;
  private frameTop = 8;
  private bombardment: Bombardment | null = null;
  private eventShow: EventReveal | null = null;
  private readonly target: number;
  private readonly showProgress: boolean;

  constructor(scene: THREE.Scene, engine: AnimationEngine, target: number, bombs = false) {
    this.canvas = document.getElementById('webgl') as HTMLCanvasElement | null;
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
      this.names.push(new Label(team, NAME_Y, 0.5, 2.8));
      const voteOption = new Label(team, 0, VOTE_BADGE_SIZE, 3.3, 0xffffff, 0, {
        plate: 'solid', accent: side === 0 ? 0x0b7fc4 : 0xd12659,
      });
      voteOption.set(`ESCRIBE  ${side === 0 ? 'A' : 'B'}`);
      this.voteOptions.push(voteOption);
      if (bombs) {
        this.bombSenderLabels.push(new Label(team, 0, 0.3, 3.3, 0xffffff, 0, { plate: 'dark', accent: color }));
        this.healthLabels.push(new Label(team, HEALTH_LABEL_Y, 0.23, 3.4, 0xffffff, 0, { plate: 'dark', accent: color }));
        const healthTrack = new THREE.Mesh(
          new THREE.PlaneGeometry(3.05, 0.2),
          new THREE.MeshBasicMaterial({ color: 0x101827 }),
        );
        healthTrack.position.set(0, HEALTH_BAR_Y, 0.82);
        team.add(healthTrack);
        const healthFill = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 0.13),
          new THREE.MeshBasicMaterial({ color }),
        );
        healthFill.position.set(-1.475, HEALTH_BAR_Y, 0.84);
        healthFill.scale.x = 2.95;
        team.add(healthFill);
        this.healthFills.push(healthFill);
      }
      this.scores.push(new Label(team, SCORE_Y, 1.15, 3.4, color));
      if (!bombs) {
        const voteLabel = new Label(team, -7.05, 0.24, 2.5);
        voteLabel.set('VOTOS');
      }
      this.wins.push(new Label(team, -7.5, 0.22, 3.4, 0xffdf8b));

      const texture = bombs ? bombTexture(side) : tileTexture;
      if (bombs) bombTextures.push(texture);
      const cubeMaterial = new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 });
      fadeOverFaces(cubeMaterial);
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

      const cracks: THREE.LineSegments[] = [];
      const crackLines: [number, number][][] = [
        [[-0.42, 0.1], [-0.18, -0.02], [-0.18, -0.02], [-0.05, -0.1]],
        [[0.38, 0.12], [0.18, 0.02], [0.18, 0.02], [0.08, -0.1]],
        [[-0.05, 0.1], [0.02, 0.02], [0.02, 0.02], [-0.02, -0.1]],
        [[0.22, 0.1], [0.3, 0.02], [0.3, 0.02], [0.24, -0.1]],
      ];
      for (const lines of crackLines) {
        const geometry = new THREE.BufferGeometry();
        const positions: number[] = [];
        for (let index = 0; index < lines.length; index += 2) {
          const from = lines[index];
          const to = lines[index + 1];
          positions.push(from[0], from[1], 0, to[0], to[1], 0);
        }
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(
          positions, 3,
        ));
        const crack = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
          color: 0xff5c43, transparent: true, opacity: 0.95,
        }));
        crack.position.set(0, -3.94, 0.62);
        crack.visible = false;
        team.add(crack);
        cracks.push(crack);
      }
      this.arenaCracks.push(cracks);

    }

    this.versusLabel = new Label(scene, NAME_Y, 0.3, 0.7, 0xffdf8b, 0, { plate: 'dark' });
    this.versusLabel.set('VS');

    if (bombs) {
      const progressTrack = new THREE.Mesh(
        new THREE.PlaneGeometry(PROGRESS_BAR_WIDTH, 0.16),
        new THREE.MeshBasicMaterial({ color: 0x182338 }),
      );
      progressTrack.position.set(0, PROGRESS_BAR_Y, 0.65);
      this.progressGroup.add(progressTrack);
      this.progressFill = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 0.11),
        new THREE.MeshBasicMaterial({ color: COLORS[0] }),
      );
      this.progressFill.position.set(-PROGRESS_BAR_WIDTH / 2, PROGRESS_BAR_Y, 0.67);
      this.progressFill.scale.x = 0;
      this.progressGroup.add(this.progressFill);
      this.progressLabel = new Label(this.progressGroup, PROGRESS_LABEL_Y, 0.24, PROGRESS_BAR_WIDTH - 0.3, 0xffffff);
      scene.add(this.progressGroup);
      this.createFinalBoss(scene);
      this.finaleLabel = new Label(scene, FINALE_Y, 0.4, VERTICAL_WIDTH - 0.6, 0xff465d, 0, { plate: 'dark' });
      const roundPanelGeometry = new THREE.PlaneGeometry(ROUND_HUD_WIDTH, 0.62);
      this.roundPanel = new THREE.Mesh(
        roundPanelGeometry,
        new THREE.MeshBasicMaterial({ color: 0x09111f, transparent: true, opacity: 0.94, depthWrite: false }),
      );
      this.roundPanel.position.set(0, ROUND_HUD_Y, 0.52);
      this.roundPanel.visible = false;
      scene.add(this.roundPanel);
      this.roundPanelBorder = new THREE.LineSegments(
        new THREE.EdgesGeometry(roundPanelGeometry),
        new THREE.LineBasicMaterial({ color: 0xffdf8b, transparent: true, opacity: 0.95 }),
      );
      this.roundPanelBorder.position.set(0, ROUND_HUD_Y, 0.54);
      this.roundPanelBorder.visible = false;
      scene.add(this.roundPanelBorder);
      this.roundLabel = new Label(scene, ROUND_HUD_Y, 0.34, ROUND_HUD_WIDTH - 0.3, 0xffdf8b);
    }

    this.stacks.forEach((stack, side) => this.teams[bombs ? 1 - side : side].add(stack));
    if (bombs) this.bombardment = new Bombardment(
      scene, this.portraits, this.stacks, bombTextures, engine, () => this.sound?.playExplosion(),
    );
    if (bombs) this.eventShow = new EventReveal(document.getElementById('overlay')!);
    scene.add(this.bannerGroup);
    this.banner = new Label(this.bannerGroup, WINNER_BANNER_Y, 0.7, VERTICAL_WIDTH - 0.6, 0xffdf8b, 0, { plate: 'dark' });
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
        return true;
      },
    });
    try {
      this.sound = new CubeSound();
      const hint = document.createElement('div');
      hint.textContent = 'Haz clic para activar el sonido';
      hint.className = 'sound-hint';
      const hideHint = () => hint.remove();
      if (this.sound.isRunning()) {
        hint.remove();
      } else {
        document.getElementById('overlay')!.appendChild(hint);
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
    this.finaleLabel?.positionAt(0, FINALE_Y - (height - 16) / 2);
    this.versusLabel?.positionAt(0, NAME_Y - (height - 16) / 2);
    const roundY = ROUND_HUD_Y - (height - 16) / 2;
    this.roundLabel?.positionAt(0, roundY);
    this.roundPanel?.position.set(0, roundY, 0.52);
    this.roundPanelBorder?.position.set(0, roundY, 0.54);
    this.platforms.forEach((platform) => platform.scale.set(this.frameWidth, 1, PILE_DEPTH));
    this.rims.forEach((rim) => rim.scale.set(this.frameWidth + 0.02, 1, PILE_DEPTH + 0.02));
    this.arenaCracks.forEach((cracks) => cracks.forEach((crack) => {
      crack.scale.x = this.frameWidth;
    }));
    this.portraits.forEach((photo, index) => {
      photo.position.x = (index === 0 ? -1 : 1) * width / 4;
      photo.position.y = 0;
      photo.scale.set(this.frameWidth + 0.002, height + 0.002, 1);
      this.cropPortrait(photo.material.map!);
      this.teams[index].position.set(photo.position.x, -(height - 16) / 2, 0);
      const voteY = this.frameTop - this.teams[index].position.y - VOTE_BADGE_INSET;
      this.voteOptions[index].positionAt(0, voteY);
      this.bombSenderLabels[index]?.positionAt(0, voteY - SENDER_OFFSET);
    });
    this.bannerGroup.position.y = -(height - 16) / 2;
  }

  private cropPortrait(texture: THREE.Texture): void {
    const image = texture.image as {
      width: number;
      height: number;
      naturalWidth?: number;
      naturalHeight?: number;
    };
    const crop = portraitCrop(
      image.naturalWidth || image.width,
      image.naturalHeight || image.height,
      this.frameWidth,
      this.frameHeight,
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
    this.cropPortrait(texture);
    material.map?.dispose();
    material.map = texture;
    material.needsUpdate = true;
  }

  render(names: [string, string], scores: [number, number]): void {
    if (scores.every((score) => score === 0)
      && (this.currentScores.some(Boolean) || this.destroyedBase !== null)) {
      this.bombardment?.reset();
      this.bombSenderLabels.forEach((label) => label.set(''));
      this.finaleLabel?.set('');
      this.resetBaseFragments();
      this.platforms.forEach((platform) => { platform.visible = true; });
      this.rims.forEach((rim) => { rim.visible = true; });
      this.platforms.forEach((platform) => {
        platform.position.set(0, -4.02, 0);
        platform.rotation.set(0, 0, 0);
        platform.scale.set(this.frameWidth, 1, PILE_DEPTH);
        (platform.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.22;
      });
      this.rims.forEach((rim) => {
        rim.position.set(0, -4.02, 0);
        rim.rotation.set(0, 0, 0);
        rim.scale.set(this.frameWidth + 0.02, 1, PILE_DEPTH + 0.02);
        (rim.material as THREE.LineBasicMaterial).opacity = 0.9;
      });
      this.lastDamageStage = [0, 0];
      this.shieldStrength = [0, 0];
      this.destroyedBase = null;
    }
    this.currentScores = [...scores];
    for (let i = 0; i < 2; i++) {
      this.competitorNames[i] = names[i];
      this.names[i].set(names[i].toUpperCase());
      this.physics[i]?.setVotes(scores[i]);
      // The counter is the real score, the same one the voice, the events and the win use;
      // the falling bombs are only decoration and may land later.
      if (scores[i] !== this.shownScores[i]) {
        this.shownScores[i] = scores[i];
        this.scores[i].set(String(scores[i]));
      }
    }
    if (this.showProgress) this.updateLeadingProgress(this.currentScores);
    this.updateArenaDamage(scores);
    this.updateFinalBoss(scores);
  }

  private createFinalBoss(scene: THREE.Scene): void {
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0x512b83, emissive: 0x1e0a37, metalness: 0.55, roughness: 0.3 }),
    );
    body.position.z = 0.15;
    this.finalBoss.add(body);
    for (const x of [-0.2, 0.2]) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.085, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xff394f }),
      );
      eye.position.set(x, 0.12, 0.68);
      this.finalBoss.add(eye);
    }
    for (const x of [-0.42, 0.42]) {
      const horn = new THREE.Mesh(
        new THREE.ConeGeometry(0.18, 0.46, 8),
        new THREE.MeshStandardMaterial({ color: 0xe7bcff, metalness: 0.4, roughness: 0.35 }),
      );
      horn.position.set(x, 0.56, 0.1);
      horn.rotation.z = x < 0 ? 0.45 : -0.45;
      this.finalBoss.add(horn);
    }
    const healthTrack = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.14),
      new THREE.MeshBasicMaterial({ color: 0x21182e }),
    );
    healthTrack.position.set(0, -0.82, 0.2);
    this.finalBoss.add(healthTrack);
    this.bossHealthFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.86, 0.1),
      new THREE.MeshBasicMaterial({ color: 0xff4c63 }),
    );
    this.bossHealthFill.position.set(0, -0.82, 0.22);
    this.bossHealthFill.scale.x = 1;
    this.finalBoss.add(this.bossHealthFill);
    new Label(this.finalBoss, 1.05, 0.28, 2.8, 0xffdf8b, 0, { plate: 'dark' }).set('JEFE FINAL');
    this.finalBoss.position.set(0, 0.2, 2.8);
    this.finalBoss.visible = false;
    scene.add(this.finalBoss);
  }

  private updateArenaDamage(scores: [number, number]): void {
    this.arenaCracks.forEach((cracks, side) => {
      const damagedBy = scores[1 - side];
      const damage = Math.min(1, damagedBy / this.target);
      const health = Math.max(0, this.target - damagedBy);
      const healthRatio = health / this.target;
      const state = damage >= 0.75
        ? 'COLAPSO'
        : damage >= 0.5
          ? 'CRÍTICO'
          : damage >= 0.25
            ? 'BLINDAJE ROTO'
            : 'BLINDAJE';
      const shieldState = this.shieldStrength[side] > 0
        ? ` · ESCUDO ${this.shieldStrength[side]}`
        : '';
      cracks.forEach((crack, index) => {
        crack.visible = damage >= (index + 1) * 0.2;
      });
      const material = this.platforms[side].material as THREE.MeshStandardMaterial;
      material.emissiveIntensity = 0.22 + Math.min(damage, 1) * 0.8;
      this.healthLabels[side]?.set(`NÚCLEO ${health.toLocaleString('es-MX')} · ${state}${shieldState}`);
      const fill = this.healthFills[side];
      if (fill) {
        const width = 2.95 * healthRatio;
        fill.scale.x = width;
        fill.position.x = -1.475 + width / 2;
        const color = healthRatio > 0.5 ? COLORS[side] : healthRatio > 0.2 ? 0xffb13b : 0xff3d53;
        (fill.material as THREE.MeshBasicMaterial).color.setHex(color);
      }
      const stage = damage >= 0.75 ? 3 : damage >= 0.5 ? 2 : damage >= 0.25 ? 1 : 0;
      if (stage > this.lastDamageStage[side] && stage > 0) {
        this.bombardment?.playDamageStage(side, stage);
        this.shakePlatform(side, stage);
      }
      // An event can repair a base; its damage stages must play again if it falls back.
      this.lastDamageStage[side] = stage;
    });
  }

  private shakePlatform(side: number, stage: number): void {
    const platform = this.platforms[side];
    gsap.killTweensOf(platform.position);
    gsap.fromTo(platform.position, { x: -0.035 * stage }, {
      x: 0.035 * stage,
      duration: 0.045,
      repeat: 5 + stage,
      yoyo: true,
      ease: 'none',
      onComplete: () => { platform.position.x = 0; },
    });
    this.shakeCanvas(stage);
  }

  private shakeCanvas(strength: number): void {
    if (!this.canvas) return;
    gsap.killTweensOf(this.canvas);
    gsap.fromTo(this.canvas, { x: -strength * 2 }, {
      x: strength * 2,
      duration: 0.035,
      repeat: 3 + strength,
      yoyo: true,
      ease: 'none',
      onComplete: () => { gsap.set(this.canvas, { clearProps: 'transform' }); },
    });
  }

  private resetBaseFragments(): void {
    this.baseFragments.forEach((fragment) => {
      gsap.killTweensOf(fragment.position);
      gsap.killTweensOf(fragment.rotation);
      gsap.killTweensOf(fragment.material);
      this.sceneRemove(fragment);
      fragment.geometry.dispose();
      fragment.material.dispose();
    });
    this.baseFragments = [];
  }

  private sceneRemove(fragment: THREE.Object3D): void {
    fragment.parent?.remove(fragment);
  }

  private updateFinalBoss(scores: [number, number]): void {
    const score = Math.max(...scores);
    const start = this.target * 0.75;
    this.finalBoss.visible = this.showProgress && score > 0 && score >= start && score < this.target;
    if (!this.bossHealthFill || !this.finalBoss.visible) return;
    const health = Math.max(0, (this.target - score) / (this.target * 0.25));
    this.bossHealthFill.scale.x = health;
    this.bossHealthFill.position.x = -0.93 + 0.93 * health;
  }

  startNuclearBattle(): void {
    this.roundHudTimer?.kill();
    this.roundHudTimer = null;
    this.bombardment?.playNuclearBattleStart();
  }

  setRoundClock(seconds: number, scores: [number, number]): void {
    const color = seconds <= 10 ? 0xff465d : 0xffdf8b;
    this.setRoundHudText(`NÚCLEOS · A ${scores[0]} - ${scores[1]} B · ${seconds}S`, color, seconds <= 10);
  }

  finishNuclearBattle(winner: 0 | 1 | null): void {
    this.bombardment?.playNuclearBattleFinish(winner);
    this.setRoundHudText(winner === null ? 'EMPATE EN NÚCLEOS' : `GANA ${winner === 0 ? 'A' : 'B'} · NÚCLEOS`, 0xffdf8b, true);
    this.roundHudTimer?.kill();
    this.roundHudTimer = gsap.delayedCall(5, () => {
      this.setRoundHudText('', 0xffdf8b);
      this.roundHudTimer = null;
    });
  }

  private setRoundHudText(text: string, color: number, pulse = false): void {
    const visible = Boolean(text);
    if (this.roundPanel) this.roundPanel.visible = visible;
    if (this.roundPanelBorder) {
      this.roundPanelBorder.visible = visible;
      (this.roundPanelBorder.material as THREE.LineBasicMaterial).color.setHex(color);
    }
    this.roundLabel?.setColor(color);
    this.roundLabel?.set(text);
    if (pulse) this.roundLabel?.pulse();
  }

  showFinalPhase(): void {
    this.finaleLabel?.set('NÚCLEO CRÍTICO');
    this.finaleLabel?.setColor(0xff465d);
    this.finaleLabel?.pulse();
  }

  clearFinalPhase(): void {
    this.finaleLabel?.set('');
  }

  showShieldImpact(side: number, blockedDamage: number): void {
    if (blockedDamage <= 0) return;
    this.healthLabels[side]?.pulse();
    this.bombardment?.playShieldImpact(side);
  }

  setShieldStrength(side: number, strength: number): void {
    this.shieldStrength[side] = Math.max(0, strength);
    this.updateArenaDamage(this.currentScores);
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
    return this.shownScores.every((score, index) => score === this.currentScores[index]);
  }

  animateVote(index: number): void {
    this.scores[index].pulse();
  }

  playVote(index: number): void {
    this.sound?.playVote(index);
  }

  showBombSender(index: number, sender: string): void {
    const displayName = sender.replace(/^@/, '').trim().slice(0, 18);
    if (displayName) this.bombSenderLabels[index]?.set(`BOMBA: ${displayName.toUpperCase()}`);
  }

  showCombo(index: number, comboSize: number, sender?: string): void {
    const displayName = sender?.replace(/^@/, '').trim().slice(0, 12).toUpperCase();
    const attribution = displayName ? ` · ${displayName}` : '';
    this.bombSenderLabels[index]?.set(`COMBO X${comboSize}${attribution}`);
    this.bombSenderLabels[index]?.pulse();
    this.bombardment?.playCombo(index, comboSize / 5);
  }

  activatePowerup(index: number, powerup: 'shield' | 'mega', sender?: string): void {
    const displayName = sender?.replace(/^@/, '').trim().slice(0, 12).toUpperCase();
    const attribution = displayName ? ` · ${displayName}` : '';
    if (powerup === 'shield') {
      this.bombSenderLabels[index]?.set(`ESCUDO${attribution}`);
      this.bombardment?.playShield(index);
      return;
    }
    this.bombSenderLabels[index]?.set(`MEGABOMBA${attribution}`);
    this.bombardment?.playMegaBomb(index);
  }

  showComeback(index: number): void {
    this.bombSenderLabels[index]?.set('¡REMONTADA!');
    this.bombSenderLabels[index]?.pulse();
    this.bombardment?.playComeback(index);
  }

  openEventPoll(windowMs: number): void {
    this.eventShow?.openPoll(windowMs);
  }

  closeEventPoll(): void {
    this.eventShow?.closePoll();
  }

  revealEvent(choice: 1 | 2, chooser: string | null, apply: () => EventResult): void {
    this.eventShow?.reveal(choice, chooser, () => {
      const result = apply();
      for (const { side, delta } of result.changes) {
        this.bombardment?.playEventImpact(side, delta > 0);
        this.showEventPoints(side, delta);
      }
      this.shakeCanvas(4);
      if (result.changes.some(({ delta }) => delta > 0)) this.sound?.playVictory();
      return result;
    });
  }

  private showEventPoints(side: number, delta: number): void {
    this.bombSenderLabels[side]?.set(`${delta < 0 ? 'PIERDE' : 'GANA'} ${Math.abs(delta)} PUNTOS`);
    this.bombSenderLabels[side]?.pulse();
  }

  playVictory(): void {
    this.sound?.playVictory();
  }

  explodeLoser(loser: number): void {
    this.shatterBase(loser);
    this.bombardment?.explode(loser);
  }

  private shatterBase(side: number): void {
    this.destroyedBase = side;
    const platform = this.platforms[side];
    const rim = this.rims[side];
    platform.visible = false;
    rim.visible = false;
    this.arenaCracks[side].forEach((crack) => { crack.visible = false; });
    const width = this.frameWidth / 3;
    const depth = PILE_DEPTH / 2;
    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 2; row++) {
        const material = (platform.material as THREE.MeshStandardMaterial).clone();
        material.transparent = true;
        const fragment = new THREE.Mesh(new THREE.BoxGeometry(width, 0.16, depth), material);
        const x = this.teams[side].position.x + (column - 1) * width;
        const y = this.teams[side].position.y - 4.02 + (row - 0.5) * 0.12;
        fragment.position.set(x, y, (row - 0.5) * depth);
        this.sceneAdd(fragment);
        this.baseFragments.push(fragment);
        gsap.to(fragment.position, {
          x: x + (column - 1) * (1.2 + Math.random()),
          y: y + 1 + Math.random() * 2.5,
          z: fragment.position.z + (Math.random() - 0.5) * 2,
          duration: 1.8,
          ease: 'power2.out',
        });
        gsap.to(fragment.rotation, {
          x: (Math.random() - 0.5) * 5,
          y: (Math.random() - 0.5) * 5,
          z: (Math.random() - 0.5) * 6,
          duration: 1.8,
          ease: 'power2.out',
        });
        gsap.to(material, { opacity: 0, delay: 0.9, duration: 0.9 });
      }
    }
  }

  private sceneAdd(fragment: THREE.Object3D): void {
    this.teams[0].parent?.add(fragment);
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
