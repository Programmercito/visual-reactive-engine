import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import gsap from 'gsap';
import { createScene } from './core/scene';
import { createCamera, updateCameraOnResize, OUTPUT_HEIGHT, OUTPUT_WIDTH, VERTICAL_WIDTH } from './core/camera';
import { createRenderer } from './core/renderer';
import { AnimationEngine } from './core/animation-engine';
import { EventManager, type VisualAction } from './api/events';
import { APISocket } from './api/websocket';
import { VisualQueue } from './effects/visual-queue';
import { CenterAlert } from './effects/center-alert';
import { SpeechQueue } from './effects/speech-queue';
import { getMode, MODES, type AnimationMode } from './config/modes';
import { Competition } from './competition/competition';
import { portraitForCompetitor } from './competition/match';

// ---- Init ----
const params = new URLSearchParams(window.location.search);
const appMode = params.get('mode') ?? import.meta.env.VITE_APP_MODE ?? 'classic';
if (appMode !== 'classic' && appMode !== 'competition' && appMode !== 'competition_bombs') {
  throw new Error(`Modo de aplicación desconocido: ${appMode}. Usa classic, competition o competition_bombs.`);
}
const isCompetition = appMode === 'competition' || appMode === 'competition_bombs';
const canvas = document.getElementById('webgl') as HTMLCanvasElement;
const scene = createScene();
const camera = createCamera(window.innerWidth / window.innerHeight);
const renderer = createRenderer(canvas, isCompetition);
const engine = new AnimationEngine(scene, camera, renderer);
const events = new EventManager();
const socket = new APISocket(events);
const speechQueue = new SpeechQueue();
const COMPETITION_SPEECH_MAX_WAIT_MS = 10_000;
const centerAlert = appMode === 'competition_bombs' ? new CenterAlert(document.getElementById('overlay')!) : null;
let currentMode: AnimationMode = getMode();
const visualQueue = new VisualQueue(scene, engine, (action) => {
  const sender = action.sender?.replace(/^@/, '').trim();
  const donor = sender ? `${sender[0].toLocaleUpperCase('es-MX')}${sender.slice(1)}` : undefined;
  const spokenText = action.type === 'gift'
    ? `${donor ? `${donor} ha donado ` : ''}${action.gift} x${action.count}`
    : donor
      ? `${donor} dice: ${action.text}`
      : action.text;
  speechQueue.add(spokenText);
});
const speechToggle = document.getElementById('speech-toggle') as HTMLButtonElement;
const competitors: [string, string] = [import.meta.env.VITE_COMPETITOR_1 ?? 'Messi', import.meta.env.VITE_COMPETITOR_2 ?? 'CR7'];
const competition = isCompetition ? new Competition({
  names: competitors,
  target: Number(import.meta.env.VITE_COMPETITION_TARGET ?? (appMode === 'competition_bombs' ? 3000 : 5000)),
}, scene, engine, [
  portraitForCompetitor(competitors[0], import.meta.env.VITE_COMPETITOR_1_IMAGE),
  portraitForCompetitor(competitors[1], import.meta.env.VITE_COMPETITOR_2_IMAGE),
], appMode === 'competition_bombs', (text) => speechQueue.add(text, COMPETITION_SPEECH_MAX_WAIT_MS), (text) => centerAlert?.show(text)) : null;

if (competition) {
  speechToggle.hidden = true;
  document.getElementById('app')!.classList.add('competition-mode');
  if (appMode === 'competition_bombs') speechQueue.setEnabled(true);
} else if (!speechQueue.supported) {
  speechToggle.disabled = true;
  speechToggle.textContent = 'Voz no disponible';
} else {
  speechToggle.addEventListener('click', () => {
    speechQueue.setEnabled(!speechQueue.isEnabled);
    speechToggle.textContent = speechQueue.isEnabled ? '🔊 Voz activada' : '🔇 Activar voz';
    speechToggle.setAttribute('aria-pressed', String(speechQueue.isEnabled));
  });
}

// Lights for 3D models
const ambient = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambient);
const dirLight = new THREE.DirectionalLight(0xffffff, 1);
dirLight.position.set(5, 10, 7);
scene.add(dirLight);

if (competition) {
  // Studio reflections make the glossy competition cubes and platforms read as real materials.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
}

// ---- Resize ----
function onResize() {
  const app = document.getElementById('app')!;
  const aspect = OUTPUT_WIDTH / OUTPUT_HEIGHT;
  const previewScale = Math.min(
    1,
    window.innerWidth / OUTPUT_WIDTH,
    window.innerHeight / OUTPUT_HEIGHT,
  );
  app.style.transform = `translate(-50%, -50%) scale(${previewScale})`;
  renderer.setPixelRatio(1);
  renderer.setSize(OUTPUT_WIDTH, OUTPUT_HEIGHT, false);
  canvas.style.width = '';
  canvas.style.height = '';
  if (competition) {
    camera.left = -VERTICAL_WIDTH / 2;
    camera.right = VERTICAL_WIDTH / 2;
    camera.top = VERTICAL_WIDTH / (2 * aspect);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    competition.resize(camera);
  } else {
    updateCameraOnResize(camera, aspect);
  }
}
window.addEventListener('resize', onResize);
onResize();

// ---- Handle actions ----
events.onAction((action: VisualAction) => {
  if (centerAlert && action.type === 'follow') {
    const sender = action.sender.replace(/^@/, '');
    centerAlert.show(`🎉 ¡${sender} NOS SIGUE! 💙`);
    return;
  }
  if (centerAlert && action.type === 'gift') {
    const sender = action.sender?.replace(/^@/, '') || 'Alguien';
    const quantity = action.count > 1 ? ` ×${action.count}` : '';
    centerAlert.show(`🎁 ${sender} REGALÓ ${action.gift}${quantity} ✨`);
  }
  if (competition && action.type === 'gift') {
    // Gifts are stored as donor credits by the Logic API and apply to that donor's next valid vote.
    return;
  }
  if (competition && action.type === 'event-vote') {
    competition.castEventVote(action.sender, action.choice);
    return;
  }
  if (competition && action.type === 'text') {
    competition.vote(action.text, action.repetitions, action.simulated, action.sender, action.powerup);
    return;
  }
  if (competition && action.type !== 'set-mode' && action.type !== 'clear') return;
  switch (action.type) {
    case 'event-vote': {
      break;
    }
    case 'text':
    case 'gift':
    case 'show-image':
    case 'particles':
    case 'explosion':
    case 'spawn': {
      visualQueue.add(action, currentMode.id);
      break;
    }
    case 'follow': {
      break;
    }
    case 'set-mode': {
      currentMode = getMode(action.mode.id);
      gsap.to(scene.fog!.color, {
        r: new THREE.Color(currentMode.bgTint).r,
        g: new THREE.Color(currentMode.bgTint).g,
        b: new THREE.Color(currentMode.bgTint).b,
        duration: 1,
      });
      break;
    }
    case 'clear': {
      // Engine will dispose all active effects on next frame via their dispose callback,
      // but here we clear immediately.
      // (Simplest: reload page. For production, track active effects and remove them.)
      window.location.reload();
      break;
    }
  }
});

// ---- Connect to API ----
socket.connect();

// ---- Demo mode: auto-play sample events if ?demo is present ----
if (params.has('demo')) {
  const demos: VisualAction[] = [
    { type: 'text', text: '¡Hola TikTok!', duration: 5 },
    { type: 'gift', sender: '@ana', gift: 'Rosa', count: 334, duration: 5 },
    { type: 'particles', preset: 'gold-explosion', duration: 3 },
  ];
  let i = 0;
  const run = () => {
    if (competition) {
      events.emit({ type: 'text', text: i === 0 ? 'A' : 'B', duration: 5, simulated: true });
      i = (i + 1) % 2;
    } else {
      events.emit(demos[i]);
      i = (i + 1) % demos.length;
    }
    setTimeout(run, 3500);
  };
  setTimeout(run, 1000);
}

// ---- Start loop ----
engine.start();

// ---- Expose debug API in window for manual testing ----
(window as unknown as Record<string, unknown>).vre = {
  emit: (event: Record<string, unknown>) => events.process(event as never),
  modes: MODES,
  setMode: (id: string) => events.process({ action: 'set-mode', mode: id }),
};
