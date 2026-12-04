import * as THREE from 'three';
import gsap from 'gsap';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Font } from 'three/addons/loaders/FontLoader.js';
import type { AnimationEngine } from '../core/animation-engine';
import { getFont } from '../effects/text-font';
import { portraitCrop } from './match';
import { cubeCountForVotes } from './cube-layout';
import { CUBE_SIZE, PLATFORM_RADIUS, CubePhysics } from './cube-physics';
import { CubeSound } from './cube-sound';

const COLORS = [0x30cfff, 0xff5a87] as const;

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

class Label {
  private group = new THREE.Group();
  private mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  private outlines: THREE.Mesh[] = [];
  private font: Font | null = null;
  private value = '';
  private rendered: string | null = null;

  constructor(parent: THREE.Object3D, y: number, private size: number, private width: number, color = 0xffffff) {
    this.group.position.set(0, y, 0.6);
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
  private scores: Label[] = [];
  private portraits: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private teams: THREE.Group[] = [];
  private stacks: THREE.InstancedMesh[] = [];
  private physics: CubePhysics[] = [];
  private sound: CubeSound | null = null;
  private currentScores: [number, number] = [0, 0];
  private cubeTransform = new THREE.Object3D();
  private rings: THREE.Mesh[] = [];
  private sparks: THREE.Mesh[][] = [[], []];
  private banner: Label;
  private bannerGroup = new THREE.Group();
  private celebration: THREE.Mesh[] = [];
  private frameWidth = 4.5;
  private frameHeight = 16;

  constructor(scene: THREE.Scene, engine: AnimationEngine, target: number) {
    const boxGeometry = new RoundedBoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 3, 0.035);
    const sparkGeometry = new THREE.OctahedronGeometry(0.06);
    const photoGeometry = new THREE.PlaneGeometry(1, 1);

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
      this.names.push(new Label(team, -5.05, 0.55, 3.8));
      this.scores.push(new Label(team, -6.15, 1.35, 3.5, color));
      const voteLabel = new Label(team, -7.05, 0.24, 2.5);
      voteLabel.set('VOTOS');

      const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.12, metalness: 0.35, roughness: 0.35 });
      const stack = new THREE.InstancedMesh(boxGeometry, material, cubeCountForVotes(target));
      stack.count = 0;
      stack.frustumCulled = false;
      stack.position.set(0, 0.2, 2);
      stack.rotation.y = 0.45;
      stack.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      team.add(stack);
      this.stacks.push(stack);

      const platform = new THREE.Mesh(
        new THREE.CylinderGeometry(PLATFORM_RADIUS, PLATFORM_RADIUS + 0.13, 0.16, 48),
        new THREE.MeshStandardMaterial({ color: 0x1a2941, emissive: color, emissiveIntensity: 0.22, metalness: 0.7, roughness: 0.3 }),
      );
      platform.position.set(0, -4.02, 0);
      platform.rotation.x = 0.25;
      team.add(platform);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(PLATFORM_RADIUS - 0.03, 0.035, 8, 64),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }),
      );
      ring.position.set(0, -3.96, 0.14);
      ring.rotation.x = Math.PI / 2 - 0.25;
      team.add(ring);
      this.rings.push(ring);

      for (let i = 0; i < 8; i++) {
        const spark = new THREE.Mesh(sparkGeometry, material);
        team.add(spark);
        this.sparks[side].push(spark);
      }
    }

    scene.add(this.bannerGroup);
    this.banner = new Label(this.bannerGroup, -0.3, 0.75, 8, 0xffdf8b);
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
            physics.bodies.forEach((body, index) => {
              const position = body.translation();
              const rotation = body.rotation();
              this.cubeTransform.position.set(position.x, position.y, position.z);
              this.cubeTransform.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
              this.cubeTransform.updateMatrix();
              this.stacks[i].setMatrixAt(index, this.cubeTransform.matrix);
            });
            this.stacks[i].count = physics.bodies.length;
            if (physics.bodies.length) this.stacks[i].instanceMatrix.needsUpdate = true;
          }
          this.rings[i].rotation.z = time * 0.3 * (i === 0 ? 1 : -1);
          this.sparks[i].forEach((spark, j) => {
            const angle = time * (0.55 + j * 0.025) + j * Math.PI / 4;
            spark.position.set(Math.cos(angle) * 1.4, -2.35 + Math.sin(angle) * 1.3, 0.5);
            spark.rotation.set(time * 1.5 + j, time + j, 0);
          });
        });
        return true;
      },
    });
    try {
      this.sound = new CubeSound();
      const resumeAudio = () => this.sound?.resume();
      window.addEventListener('pointerdown', resumeAudio);
      window.addEventListener('keydown', resumeAudio);
    } catch (error: unknown) {
      console.error('No se pudo iniciar el sonido de la competencia:', error);
      this.banner.set('ERROR DE AUDIO');
    }
    import('@dimforge/rapier3d-compat').then(async (rapier) => {
      await rapier.init();
      this.physics = [0, 1].map((side) => new CubePhysics(rapier, Math.random, () => this.sound?.play(side)));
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
    this.portraits.forEach((photo, index) => {
      photo.position.x = (index === 0 ? -1 : 1) * width / 4;
      photo.scale.set(this.frameWidth + 0.002, height + 0.002, 1);
      this.cropPortrait(photo.material.map!);
      this.teams[index].position.set(photo.position.x, -(height - 16) / 2, 0);
    });
    this.bannerGroup.position.y = -(height - 16) / 2;
  }

  private cropPortrait(texture: THREE.Texture): void {
    const image = texture.image as { width: number; height: number };
    const crop = portraitCrop(image.width, image.height, this.frameWidth, this.frameHeight);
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
    this.currentScores = [...scores];
    for (let i = 0; i < 2; i++) {
      this.names[i].set(names[i].toUpperCase());
      this.scores[i].set(String(scores[i]));
      this.physics[i]?.setVotes(scores[i]);
    }
  }

  animateVote(index: number): void {
    this.scores[index].pulse();
  }

  playVote(index: number): void {
    this.sound?.playVote(index);
  }

  announce(message: string): void {
    this.banner.set(message);
    this.banner.pulse();
    this.celebration.forEach((particle) => {
      gsap.killTweensOf(particle.position);
      particle.visible = true;
      particle.position.set(0, -0.3, 2);
      gsap.to(particle.position, {
        x: (Math.random() - 0.5) * 8,
        y: -0.3 + Math.random() * 5,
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
