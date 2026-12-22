import * as THREE from 'three';
import gsap from 'gsap';

// Twice the 120 px per scene unit of the 890×1920 output, so text stays sharp when it pulses.
const PIXELS_PER_UNIT = 240;
const FONT_FAMILY = "'Oswald', 'Arial Narrow', sans-serif";

export type LabelStyle = {
  plate?: 'dark' | 'solid';
  accent?: number;
};

let fontLoad: Promise<unknown> | null = null;

function loadFont(): Promise<unknown> {
  fontLoad ??= document.fonts.load("700 100px 'Oswald'").catch((error: unknown) => {
    console.error('No se pudo cargar la tipografía Oswald:', error);
  });
  return fontLoad;
}

function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

// Draws crisp text on a canvas; `size` is the height of the capital letters in scene units.
export class Label {
  private group = new THREE.Group();
  private mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false }),
  );
  private value = '';
  private rendered = '';
  private fitScale = 1;

  constructor(
    parent: THREE.Object3D,
    y: number,
    private size: number,
    private width: number,
    private color = 0xffffff,
    x = 0,
    private style: LabelStyle = {},
  ) {
    this.group.position.set(x, y, 0.6);
    this.group.visible = false;
    this.mesh.renderOrder = 10;
    this.group.add(this.mesh);
    parent.add(this.group);
    void loadFont().then(() => {
      this.rendered = '';
      this.set(this.value);
    });
  }

  set(value: string): void {
    this.value = value;
    this.group.visible = Boolean(value);
    const state = `${this.color}:${value}`;
    if (!value || this.rendered === state) return;
    this.rendered = state;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    ctx.font = `700 100px ${FONT_FAMILY}`;
    const capRatio = ctx.measureText('H').actualBoundingBoxAscent / 100 || 0.8;
    const capHeight = this.size * PIXELS_PER_UNIT;
    const font = `700 ${capHeight / capRatio}px ${FONT_FAMILY}`;
    ctx.font = font;
    const textWidth = ctx.measureText(value).width;
    const { plate, accent = this.color } = this.style;
    const padding = capHeight * (plate ? 0.55 : 0.3);
    const boxWidth = textWidth + padding * 2;
    canvas.width = Math.ceil(boxWidth + capHeight * 0.3);
    canvas.height = Math.ceil(capHeight * 2.3);
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;

    if (plate) {
      const height = capHeight * 1.95;
      ctx.beginPath();
      ctx.roundRect(centerX - boxWidth / 2, centerY - height / 2, boxWidth, height, height * 0.24);
      ctx.fillStyle = plate === 'solid' ? cssColor(accent) : 'rgba(5, 9, 20, 0.78)';
      ctx.fill();
      ctx.lineWidth = Math.max(3, capHeight * 0.06);
      ctx.strokeStyle = plate === 'solid' ? 'rgba(255, 255, 255, 0.85)' : `${cssColor(accent)}99`;
      ctx.stroke();
    }

    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const baseline = centerY + capHeight / 2;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = capHeight * 0.16;
    ctx.shadowOffsetY = capHeight * 0.06;
    if (!plate) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = capHeight * 0.09;
      ctx.strokeStyle = 'rgba(4, 8, 18, 0.9)';
      ctx.strokeText(value, centerX, baseline);
    }
    ctx.fillStyle = cssColor(this.color);
    ctx.fillText(value, centerX, baseline);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh.material.map?.dispose();
    this.mesh.material.map = texture;
    this.mesh.material.needsUpdate = true;
    this.mesh.scale.set(canvas.width / PIXELS_PER_UNIT, canvas.height / PIXELS_PER_UNIT, 1);
    gsap.killTweensOf(this.group.scale);
    this.fitScale = Math.min(1, this.width / (boxWidth / PIXELS_PER_UNIT));
    this.group.scale.setScalar(this.fitScale);
  }

  setColor(color: number): void {
    this.color = color;
    this.set(this.value);
  }

  positionAt(x: number, y: number): void {
    this.group.position.set(x, y, 0.6);
  }

  pulse(): void {
    // Always from the resting size, so pulses in quick succession do not pile up.
    const scale = this.fitScale;
    gsap.fromTo(this.group.scale, { x: scale * 1.22, y: scale * 1.22, z: scale }, {
      x: scale, y: scale, z: scale, duration: 0.6, ease: 'back.out(2)', overwrite: true,
    });
  }
}
