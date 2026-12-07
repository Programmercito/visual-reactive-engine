import * as THREE from 'three';

export const OUTPUT_WIDTH = 890;
export const OUTPUT_HEIGHT = 1920;
export const VERTICAL_HEIGHT = 16;
export const VERTICAL_WIDTH = VERTICAL_HEIGHT * OUTPUT_WIDTH / OUTPUT_HEIGHT;

export function createCamera(aspect: number): THREE.OrthographicCamera {
  // Vertical 890:1920 framing. The camera frustum scales so content always fits
  // the shortest axis (width on desktop, height on mobile).
  const viewHeight = Math.max(VERTICAL_HEIGHT, VERTICAL_WIDTH / aspect);
  const viewWidth = viewHeight * aspect;

  const camera = new THREE.OrthographicCamera(
    -viewWidth / 2,
    viewWidth / 2,
    viewHeight / 2,
    -viewHeight / 2,
    0.1,
    1000
  );
  camera.position.z = 10;
  return camera;
}

export function updateCameraOnResize(
  camera: THREE.OrthographicCamera,
  aspect: number
): void {
  const viewHeight = Math.max(VERTICAL_HEIGHT, VERTICAL_WIDTH / aspect);
  const viewWidth = viewHeight * aspect;
  camera.left = -viewWidth / 2;
  camera.right = viewWidth / 2;
  camera.top = viewHeight / 2;
  camera.bottom = -viewHeight / 2;
  camera.updateProjectionMatrix();
}
