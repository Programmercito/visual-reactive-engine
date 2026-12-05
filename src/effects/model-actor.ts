import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import gsap from 'gsap';

export interface ModelActorOptions {
  asset: string;
  animation?: string;
  duration?: number;
  x?: number;
  y?: number;
}

export class ModelActorEffect {
  public group = new THREE.Group();
  private pivot = new THREE.Group();
  private alive = true;
  private disposed = false;
  private elapsed = 0;
  private mixer?: THREE.AnimationMixer;

  constructor(
    private scene: THREE.Scene,
    options: ModelActorOptions
  ) {
    const centerY = options.y ?? 0;
    this.group.position.set(options.x ?? 0, centerY - 1.5, 1);
    this.group.scale.set(0, 0, 0);
    this.group.add(this.pivot);
    this.scene.add(this.group);

    const path = `/assets/models/${options.asset}.glb`;
    const loader = new GLTFLoader();
    loader.load(
      path,
      (gltf) => {
        if (this.disposed) return;
        const model = gltf.scene;
        this.pivot.add(model);

        // Auto-center and scale to fit vertical frame. The offset is in parent
        // space, so it has to be scaled along with the model.
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z);
        const scale = 3 / maxDim;
        model.scale.setScalar(scale);
        model.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-scale);

        if (gltf.animations.length) {
          this.mixer = new THREE.AnimationMixer(model);
          const clip = gltf.animations[0];
          const action = this.mixer.clipAction(clip);
          action.play();
        }
      },
      undefined,
      () => {
        if (this.disposed) return;
        // Fallback geometry: a glossy iridescent gem, used until a model exists.
        const geo = new THREE.IcosahedronGeometry(1.2, 1);
        const mat = new THREE.MeshPhysicalMaterial({
          color: 0xff8a2a,
          roughness: 0.15,
          metalness: 0.4,
          clearcoat: 1,
          clearcoatRoughness: 0.1,
          iridescence: 1,
          iridescenceIOR: 1.6,
          emissive: 0x3a1500,
          emissiveIntensity: 0.6,
        });
        const mesh = new THREE.Mesh(geo, mat);
        this.pivot.add(mesh);
        console.warn(`Model ${path} not found, using fallback geometry.`);
      }
    );

    const duration = options.duration ?? 6;
    const animType = options.animation || 'fly';

    const tl = gsap.timeline({ onComplete: () => (this.alive = false) });
    tl.to(this.group.scale, { x: 1, y: 1, z: 1, duration: 0.6, ease: 'back.out(1.7)' });

    if (animType === 'fly') {
      tl.to(this.group.position, {
        y: centerY + 1.5,
        x: 2,
        duration: duration * 0.8,
        ease: 'power1.inOut',
      });
      tl.to(this.group.rotation, {
        z: Math.PI * 0.25,
        duration: duration * 0.8,
      }, '<');
    } else if (animType === 'spin') {
      tl.to(this.group.rotation, {
        y: Math.PI * 4,
        duration,
        ease: 'power1.inOut',
      });
      tl.to(this.group.position, {
        y: centerY + 0.7,
        duration: duration * 0.5,
        yoyo: true,
        repeat: 1,
      }, '<');
    } else {
      tl.to(this.group.position, {
        y: centerY,
        duration: duration * 0.5,
        yoyo: true,
        repeat: 1,
      });
    }

    tl.to(this.group.scale, { x: 0, y: 0, z: 0, duration: 0.5, ease: 'back.in(1.7)' });
  }

  update(dt: number): boolean {
    this.elapsed += dt;
    // Idle float and sway live on the pivot so they don't fight the GSAP tweens on the group.
    this.pivot.position.y = Math.sin(this.elapsed * 1.8) * 0.12;
    this.pivot.rotation.y = Math.sin(this.elapsed * 0.9) * 0.22;
    this.mixer?.update(dt);
    return this.alive;
  }

  dispose(): void {
    this.disposed = true;
    this.group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });
    this.scene.remove(this.group);
  }
}
