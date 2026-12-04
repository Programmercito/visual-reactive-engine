import * as THREE from 'three';

export function createRenderer(canvas: HTMLCanvasElement, antialias = false): THREE.WebGLRenderer {
  // Limit DPR for high-resolution screens; callers can opt into antialiasing.
  const dpr = Math.min(window.devicePixelRatio, 1.5);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);
  return renderer;
}
