import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Match, portraitCrop, portraitForCompetitor, leadingProgress, progressMilestoneAnnouncements, progressToTarget, validateConfig, votesPerTick } from '../src/competition/match.ts';
import { EventManager } from '../src/api/events.ts';
import { createServer } from 'vite';
import Rapier from '@dimforge/rapier3d-compat';
import { cubeCountForVotes } from '../src/competition/cube-layout.ts';
import { CUBE_SIZE, CubePhysics, PILE_DEPTH } from '../src/competition/cube-physics.ts';
import { CubeSound } from '../src/competition/cube-sound.ts';
import { WinTally } from '../src/competition/win-tally.ts';
import { createCamera, OUTPUT_HEIGHT, OUTPUT_WIDTH, VERTICAL_HEIGHT, VERTICAL_WIDTH } from '../src/core/camera.ts';
import * as THREE from 'three';

const BOUNDS = { width: 4.5, depth: PILE_DEPTH, top: 8 };

test('encuadra la competencia en 890×1920', () => {
  const aspect = OUTPUT_WIDTH / OUTPUT_HEIGHT;
  const camera = createCamera(aspect);
  assert.equal(OUTPUT_WIDTH, 890);
  assert.equal(OUTPUT_HEIGHT, 1920);
  assert.ok(Math.abs(VERTICAL_WIDTH / VERTICAL_HEIGHT - aspect) < 1e-10);
  assert.ok(Math.abs((camera.right - camera.left) / (camera.top - camera.bottom) - aspect) < 1e-10);
});

test('el contenedor HTML de competencia conserva 890×1920', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /#app\.competition-mode\s*\{[^}]*width:\s*890px;[^}]*height:\s*1920px;/s);
});

test('la explosión cubre y destruye solo al rival, y restaura la escena al reiniciar', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Bombardment } = await server.ssrLoadModule('/src/competition/bombardment.ts');
    const scene = new THREE.Scene();
    const portraits = [0, 1].map(() => new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()));
    portraits[0].position.x = -2.25;
    portraits[1].position.x = 2.25;
    const stacks = [0, 1].map(() => new THREE.InstancedMesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial(), 5));
    const effects = [];
    let sounds = 0;
    const bombs = new Bombardment(scene, portraits, stacks, [new THREE.Texture(), new THREE.Texture()], { add: (effect) => effects.push(effect) }, () => sounds++);
    bombs.resize(4.5, 16);
    bombs.explode(1);
    assert.ok(bombs.cover);
    assert.equal(portraits[1].visible, true);
    assert.equal(sounds, 0);
    bombs.delayedExplosion.progress(1);
    assert.equal(sounds, 1);
    assert.equal(portraits[1].visible, false);
    assert.equal(portraits[0].visible, true);
    assert.equal(stacks[0].visible, false);
    assert.equal(stacks[1].visible, true);
    assert.equal(bombs.fragments.length, 90);
    assert.equal(effects.length, 1);
    assert.ok(bombs.blast);
    bombs.reset();
    assert.equal(portraits[1].visible, true);
    assert.equal(bombs.fragments.length, 0);
    assert.equal(bombs.blast, null);
    assert.equal(effects[0].update(0.1), false);
    assert.equal(stacks[0].visible, true);
    bombs.explode(0);
    bombs.reset();
    assert.equal(bombs.cover, null);
    assert.equal(bombs.delayedExplosion, null);
    assert.equal(sounds, 1);
  } finally {
    await server.close();
  }
});

test('solo la variante de bombas destruye la foto del perdedor y nunca en un empate', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalWindow = globalThis.window;
  globalThis.window = { setTimeout: () => 1 };
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const exploded = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['A', 'B'], target: 1 }),
      bombs: true, winnerTimer: 0,
      tally: { record: () => [1, 0] },
      visual: { announce() {}, explodeLoser: (loser) => exploded.push(loser), renderWins() {}, playVictory() {} },
    });
    competition.celebrate(0);
    competition.celebrate(1);
    competition.celebrate('tie');
    competition.bombs = false;
    competition.celebrate(0);
    assert.deepEqual(exploded, [1, 0]);
  } finally {
    globalThis.window = originalWindow;
    await server.close();
  }
});

test('el sonido de explosión reproduce ruido filtrado y un golpe grave', () => {
  const starts = [];
  const stops = [];
  const ramps = [];
  const parameter = () => ({
    setValueAtTime(value, time) { ramps.push(['set', value, time]); },
    exponentialRampToValueAtTime(value, time) { ramps.push(['ramp', value, time]); },
  });
  const node = () => ({ connect() {}, disconnect() {} });
  const context = {
    state: 'running', currentTime: 5, sampleRate: 100, destination: {},
    createBuffer(_channels, length) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    },
    createBufferSource() { return { ...node(), start: (time) => starts.push(time), stop: (time) => stops.push(time) }; },
    createBiquadFilter() { return { ...node(), frequency: parameter() }; },
    createGain() { return { ...node(), gain: parameter() }; },
    createOscillator() {
      return { ...node(), frequency: parameter(), start: (time) => starts.push(time), stop: (time) => stops.push(time) };
    },
  };
  new CubeSound(context).playExplosion();
  assert.deepEqual(starts, [5, 5]);
  assert.deepEqual(stops, [6.2, 5.8]);
  assert.ok(ramps.some(([kind, value]) => kind === 'ramp' && value === 35));
  assert.ok(ramps.some(([kind, value]) => kind === 'ramp' && value === 120));
});

test('solo A o B vota; los nombres visibles no cuentan como opciones', () => {
  const match = new Match({ names: ['Messi', 'CR7'], target: 5 });
  assert.deepEqual(match.vote('A').scores, [1, 0]);
  assert.deepEqual(match.vote('b!').scores, [1, 1]);
  assert.deepEqual(match.matchText(' ¡A! '), [true, false]);
  assert.deepEqual(match.matchText('voto A'), [false, false]);
  assert.deepEqual(match.matchText('Á'), [false, false]);
  assert.deepEqual(match.matchText('Messi'), [false, false]);
  assert.deepEqual(match.matchText('CR7'), [false, false]);
  assert.deepEqual(match.matchText('A y B'), [false, false]);
});

test('anuncia la victoria y acepta votos para la siguiente ronda inmediatamente', () => {
  const match = new Match({ names: ['Messi', 'CR7'], target: 2 });
  match.vote('a');
  assert.deepEqual(match.vote('A'), { matched: [true, false], scores: [2, 0], winner: 0 });
  assert.deepEqual(match.vote('b').scores, [0, 1]);
});

test('resuelve un empate y valida la configuración', () => {
  const match = new Match({ names: ['A', 'B'], target: 1 });
  assert.equal(match.voteCounts([1, 1]).winner, 'tie');
  assert.deepEqual(match.vote('B').scores, [0, 1]);
  assert.ok(validateConfig({ names: ['José', 'jose'], target: 3 }));
  assert.ok(validateConfig({ names: ['A', 'B'], target: 0 }));
  assert.ok(validateConfig({ names: [' ', 'B'], target: 1 }));
});

test('normaliza diamantes opcionales sin confundir cero con ausencia', () => {
  const events = new EventManager();
  const received = [];
  events.onAction((action) => received.push(action));
  events.process({ action: 'gift', gift: 'Rosa', count: 3, diamonds: 6 });
  events.process({ action: 'gift', gift: 'Rosa', count: 3, diamonds: 0 });
  events.process({ action: 'gift', gift: 'Rosa', count: 3 });
  events.process({ action: 'gift', gift: 'Rosa', count: 3, diamonds: null });
  events.process({ action: 'gift', gift: 'Rosa', count: 3, diamonds: '' });
  assert.deepEqual(received.map((action) => action.diamonds ?? action.count), [6, 0, 3, 3, 3]);
});

test('rechaza diamantes inválidos en vez de contar regalos por error', () => {
  const events = new EventManager();
  const received = [];
  events.onAction((action) => received.push(action));
  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);
  try {
    for (const diamonds of [-1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1]) {
      events.process({ action: 'gift', gift: 'Rosa', diamonds });
    }
  } finally {
    console.error = originalError;
  }
  assert.equal(received.length, 0);
  assert.equal(errors.length, 4);
});

test('normaliza eventos de nuevos seguidores para el modo de alertas', () => {
  const events = new EventManager();
  const received = [];
  events.onAction((action) => received.push(action));
  events.process({ action: 'follow', sender: '@ana' });
  events.process({ action: 'follow' });
  assert.deepEqual(received, [{ type: 'follow', sender: '@ana', duration: 5 }]);
});

test('un voto multiplicado solo suma al lado elegido', () => {
  const match = new Match({ names: ['Messi', 'CR7'], target: 100 });
  assert.deepEqual(match.vote('A', 50), { matched: [true, false], scores: [50, 0], winner: null });
  assert.deepEqual(match.vote('B', 25), { matched: [false, true], scores: [50, 25], winner: null });
});

test('las colas aplican las repeticiones del regalo solo al voto elegido', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let scores = [0, 0];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 100 }),
      queue: [0, 0],
      frozen: false,
      tally: { current: () => [0, 0] },
      visual: {
        render(_names, current) { scores = current; },
        renderWins() {},
        playVote() {},
        animateVote() {},
      },
    });

    competition.vote('A', 20);
    competition.drain();
    assert.deepEqual(scores, [2, 0]);
    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(scores, [20, 0]);
  } finally {
    await server.close();
  }
});

test('las ráfagas de votos avanzan en paralelo sin repartir puntos entre ambos', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let scores = [0, 0];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 10000 }),
      queue: [0, 0],
      frozen: false,
      tally: { current: () => [0, 0] },
      visual: {
        render(_names, current) { scores = current; },
        renderWins() {}, playVote() {}, animateVote() {},
      },
    });

    competition.vote('A', 5000);
    competition.drain();
    assert.deepEqual(scores, [10, 0]);
    competition.vote('B', 4000);
    competition.vote('sin nombres', 100);
    competition.drain();
    assert.deepEqual(scores, [20, 10]);
    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(scores, [5000, 4000]);
  } finally {
    await server.close();
  }
});

test('si ambos alcanzan la meta en la misma tanda se anuncia empate', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 10 }),
      queue: [0, 0],
      frozen: false,
      pendingWinner: null,
      tally: { current: () => [0, 0] },
      visual: { render() {}, renderWins() {}, playVote() {}, animateVote() {} },
    });
    competition.vote('A', 10);
    competition.vote('B', 10);
    while (!competition.frozen) competition.drain();
    assert.equal(competition.pendingWinner.winner, 'tie');
    assert.deepEqual(competition.pendingWinner.scores, [10, 10]);
    assert.deepEqual(competition.queue, [0, 0]);
    competition.vote('B', 10);
    assert.deepEqual(competition.queue, [0, 0]);
  } finally {
    await server.close();
  }
});

test('una cola pendiente del rival se descarta al terminar la ronda', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let scores = [0, 0];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 5000 }),
      queue: [0, 0],
      frozen: false,
      pendingWinner: null,
      tally: { current: () => [0, 0] },
      visual: { render(_names, current) { scores = current; }, renderWins() {}, playVote() {}, animateVote() {} },
    });
    competition.vote('A', 5000);
    while (scores[0] < 4900) competition.drain();
    competition.vote('B', 4000);
    while (!competition.frozen) competition.drain();
    assert.equal(competition.pendingWinner.winner, 0);
    assert.equal(competition.pendingWinner.scores[0], 5000);
    assert.ok(competition.pendingWinner.scores[1] > 0 && competition.pendingWinner.scores[1] < 4000);
    assert.deepEqual(competition.queue, [0, 0]);
  } finally {
    await server.close();
  }
});

test('normaliza las repeticiones y nunca suma más allá de la meta', () => {
  const events = new EventManager();
  const received = [];
  events.onAction((action) => received.push(action));
  events.process({ action: 'text', text: 'Messi', repetitions: 25 });
  events.process({ action: 'text', text: 'Messi' });
  events.process({ action: 'text', text: 'Messi', repetitions: 0 });
  assert.deepEqual(received.map((action) => action.repetitions), [25, 1, 1]);
  events.process({ action: 'text', text: 'Messi', simulated: true });
  assert.deepEqual(received.map((action) => action.simulated), [false, false, false, true]);

  const match = new Match({ names: ['Messi', 'CR7'], target: 10 });
  assert.deepEqual(match.vote('A y B', 4).scores, [0, 0]);
  assert.deepEqual(match.vote('A', 100), { matched: [true, false], scores: [10, 0], winner: 0 });
});

test('un mensaje con repeticiones se libera igual que esos mismos mensajes enviados uno a uno', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const run = (send) => {
      const frames = [];
      const competition = Object.assign(Object.create(Competition.prototype), {
        match: new Match({ names: ['Messi', 'CR7'], target: 1000 }),
        queue: [0, 0],
        frozen: false,
        tally: { current: () => [0, 0] },
        visual: {
          render(_names, current) { frames.push([...current]); },
          renderWins() {},
          playVote() {},
          animateVote() {},
        },
      });
      send(competition);
      while (competition.queue.some(Boolean)) competition.drain();
      return frames;
    };
    const batched = run((c) => c.vote('A', 400));
    const individual = run((c) => { for (let i = 0; i < 400; i++) c.vote('A'); });
    assert.deepEqual(batched, individual);
    assert.deepEqual(batched.at(-1), [400, 0]);
    assert.ok(batched.every((frame, i) => i === 0 || frame[0] - batched[i - 1][0] <= 10));
  } finally {
    await server.close();
  }
});


test('un voto real descarta los votos simulados pendientes y estos no avanzan mientras haya votos reales', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const frames = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 1000 }),
      queue: [0, 0],
      simulatedQueue: [0, 0],
      frozen: false,
      tally: { current: () => [0, 0] },
      visual: { render(_names, current) { frames.push([...current]); }, renderWins() {}, playVote() {}, animateVote() {} },
    });
    competition.vote('A', 50, true);
    competition.vote('B', 3);
    while (competition.queue.some(Boolean) || competition.simulatedQueue.some(Boolean)) competition.drain();
    assert.deepEqual(frames.at(-1), [0, 3]);
  } finally {
    await server.close();
  }
});

test('guarda las victorias del día por competidor y las reinicia al cambiar de día', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  let date = new Date(2026, 11, 5, 23, 59);
  const tally = new WinTally(['Messi', 'CR7'], storage, () => date);
  assert.deepEqual(tally.current(), [0, 0]);
  assert.deepEqual(tally.record(0), [1, 0]);
  assert.deepEqual(tally.record(1), [1, 1]);
  assert.deepEqual(new WinTally(['Messi', 'CR7'], storage, () => date).current(), [1, 1]);
  assert.deepEqual(new WinTally(['Otro', 'CR7'], storage, () => date).current(), [0, 0]);
  date = new Date(2026, 11, 6);
  assert.deepEqual(tally.current(), [0, 0]);
  assert.deepEqual(tally.record(1), [0, 1]);
});

test('suma una victoria al ganador pero no en un empate', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalWindow = globalThis.window;
  globalThis.window = { setTimeout: () => 1 };
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const recorded = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 1 }),
      queue: [0, 0],
      frozen: false,
      winnerTimer: 0,
      tally: { current: () => [0, 0], record: (winner) => { recorded.push(winner); return [1, 0]; } },
      visual: { render() {}, renderWins() {}, playVote() {}, animateVote() {}, announce() {}, playVictory() {}, scoresSettled: () => true },
    });
    competition.vote('A');
    competition.drain();
    competition.drain();
    assert.deepEqual(recorded, [0]);
    competition.frozen = false;
    competition.vote('A B');
    competition.drain();
    competition.drain();
    assert.deepEqual(recorded, [0]);
  } finally {
    globalThis.window = originalWindow;
    await server.close();
  }
});

test('CR7 gana con 5000 votos propios y espera a los marcadores visibles', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalWindow = globalThis.window;
  globalThis.window = { setTimeout: () => 1 };
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let scores = [0, 0];
    let settled = false;
    const announcements = [];
    const recorded = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 5000 }),
      queue: [0, 0],
      frozen: false,
      pendingWinner: null,
      winnerTimer: 0,
      tally: { current: () => [0, 0], record: (winner) => { recorded.push(winner); return [0, 1]; } },
      visual: {
        render(_names, current) { scores = current; },
        renderWins() {}, playVote() {}, animateVote() {}, playVictory() {},
        scoresSettled: () => settled,
        announce: (message) => announcements.push(message),
      },
    });
    competition.vote('A', 2500);
    competition.vote('B', 2500);
    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(scores, [2500, 2500]);
    assert.equal(competition.frozen, false);
    for (let i = 0; i < 2499; i++) competition.vote('B');
    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(scores, [2500, 4999]);
    assert.equal(competition.frozen, false);
    competition.vote('B');
    competition.drain();
    assert.deepEqual(scores, [2500, 5000]);
    assert.equal(competition.frozen, true);
    competition.drain();
    assert.deepEqual(announcements, []);
    assert.deepEqual(recorded, []);
    settled = true;
    competition.drain();
    assert.deepEqual(announcements, ['¡CR7 GANA!']);
    assert.deepEqual(recorded, [1]);
  } finally {
    globalThis.window = originalWindow;
    await server.close();
  }
});

test('una ráfaga de 5000 votos se libera a un ritmo legible, sin lotes gigantes', () => {
  let queued = 5000;
  let ticks = 0;
  let largest = 0;
  while (queued > 0) {
    const batch = votesPerTick(queued);
    largest = Math.max(largest, batch);
    queued -= batch;
    ticks++;
  }
  assert.ok(largest <= 10, `lote máximo ${largest}`);
  assert.ok(ticks * 0.1 >= 50, `tardó solo ${ticks * 0.1}s`);
});

test('genera un cubo por cada voto', () => {
  for (const [votes, cubes] of [[0, 0], [1, 1], [9, 9], [2000, 2000]]) {
    assert.equal(cubeCountForVotes(votes), cubes);
  }
});

test('cada voto activa un sonido distinto al impacto con voces limitadas', () => {
  const tones = [];
  const gains = [];
  const parameter = () => ({
    values: [],
    ramps: 0,
    setValueAtTime(value) { this.values.push(value); },
    exponentialRampToValueAtTime(value) { this.values.push(value); this.ramps++; },
    cancelScheduledValues() {},
  });
  const context = {
    state: 'running',
    currentTime: 0,
    destination: {},
    createOscillator() {
      const tone = { frequency: parameter(), connect() {}, start() {}, stop() {} };
      tones.push(tone);
      return tone;
    },
    createGain() {
      const gain = { gain: parameter(), connect() {} };
      gains.push(gain);
      return gain;
    },
  };
  const sound = new CubeSound(context);
  for (let i = 0; i < 10; i++) sound.playVote(0);
  sound.playVote(1);
  assert.equal(tones.length, 5);
  assert.equal(gains.slice(0, 4).reduce((total, gain) => total + gain.gain.ramps, 0), 20);
  assert.equal(gains[4].gain.ramps, 2);
  sound.play(0);
  assert.equal(tones.length, 7);
  assert.notEqual(tones[0].frequency.values[0], tones[5].frequency.values[0]);
});

test('los cubos caen con gravedad sin reducir votos y se limpian al reiniciar', async () => {
  await Rapier.init();
  let impacts = 0;
  const physics = new CubePhysics(Rapier, BOUNDS, () => 0.5, () => { impacts++; });
  const advance = (frames) => { for (let i = 0; i < frames; i++) physics.update(1 / 60); };
  physics.setVotes(1);
  advance(1);
  const initialHeight = physics.bodies[0].translation().y;
  assert.equal(impacts, 0);
  advance(120);
  assert.ok(physics.bodies[0].translation().y < initialHeight);
  assert.ok(physics.bodies[0].translation().y > -4);
  assert.equal(impacts, 1);
  physics.bodies[0].setTranslation({ x: 3, y: -3.5, z: 0 }, true);
  advance(120);
  assert.equal(physics.bodies.length, 0);
  physics.setVotes(0);
  advance(120);
  assert.equal(physics.bodies.length, 0);
  physics.setVotes(1);
  advance(120);
  assert.equal(physics.bodies.length, 1);
  physics.setVotes(2);
  advance(300);
  assert.equal(physics.bodies.length, 2);
  for (const body of physics.bodies) {
    const { x, y, z } = body.translation();
    assert.ok(y > -4, 'cubo cayó a través del suelo');
    assert.ok(Math.abs(x) < BOUNDS.width / 2 && Math.abs(z) < BOUNDS.depth / 2, 'cubo fuera del plato');
    assert.ok(Math.hypot(body.linvel().x, body.linvel().y, body.linvel().z) < 0.5, 'cubo sigue moviéndose');
  }
  assert.equal(impacts, 3);
});

test('una ráfaga se apila dentro del plato sin derramarse y el reinicio vacía la cola', async () => {
  await Rapier.init();
  const physics = new CubePhysics(Rapier, BOUNDS, () => 0.5);
  physics.setVotes(600);
  for (let i = 0; i < 1800; i++) physics.update(1 / 60);
  assert.ok(physics.bodies.length > 300);
  let widest = 0;
  for (const body of physics.bodies) {
    const { x, y, z } = body.translation();
    assert.ok(y > -4.65, `cubo cayó del plato (y=${y})`);
    assert.ok(Math.abs(x) < BOUNDS.width / 2 + CUBE_SIZE, `cubo fuera del ancho (x=${x})`);
    assert.ok(Math.abs(z) < BOUNDS.depth / 2 + CUBE_SIZE, `cubo fuera del fondo (z=${z})`);
    widest = Math.max(widest, Math.abs(x));
  }
  assert.ok(widest > BOUNDS.width / 4, 'la pila no se reparte a lo ancho de la foto');
  physics.setVotes(0);
  for (let i = 0; i < 120; i++) physics.update(1 / 60);
  assert.equal(physics.bodies.length, 0);
});

test('conserva los cubos visibles mientras limita la física y limpia la pila al reiniciar', async () => {
  await Rapier.init();
  let seed = 1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let impacts = 0;
  const physics = new CubePhysics(Rapier, BOUNDS, random, () => { impacts++; });
  physics.setVotes(600);
  for (let i = 0; i < 3600; i++) physics.update(1 / 60);
  assert.equal(physics.remaining, 0);
  assert.equal(physics.bodies.length, 600);
  assert.equal(impacts, 600);
  assert.ok(physics.retiredBodies.size >= 500);
  assert.ok(physics.bodies.length - physics.retiredBodies.size <= 100);
  physics.setVotes(0);
  assert.equal(physics.bodies.length, 0);
  assert.equal(physics.retiredBodies.size, 0);
  physics.setVotes(1);
  for (let i = 0; i < 180; i++) physics.update(1 / 60);
  assert.equal(physics.bodies.length, 1);
  assert.ok(physics.bodies[0].translation().y < -3);
});

test('la plataforma acumula 30 cubos y produce un impacto por cubo', async () => {
  await Rapier.init();
  let seed = 1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let impacts = 0;
  const physics = new CubePhysics(Rapier, BOUNDS, random, () => { impacts++; });
  physics.setVotes(30);
  for (let i = 0; i < 2400; i++) physics.update(1 / 60);
  assert.equal(physics.bodies.length, 30);
  assert.equal(impacts, 30);
});

test('elige retratos por defecto para Messi y CR7 y respeta fotos configuradas', () => {
  assert.equal(portraitForCompetitor(' Messi ', ''), '/assets/images/messi-thinking-meme.jpg');
  assert.equal(portraitForCompetitor('CR7', undefined), '/assets/images/cr7-siuuu-meme.jpg');
  assert.equal(portraitForCompetitor('Messi', '/assets/images/propia.png'), '/assets/images/propia.png');
  assert.equal(portraitForCompetitor('Luna', ''), '');
});

test('calcula el avance hacia la meta y limita valores fuera del rango', () => {
  assert.deepEqual(progressToTarget(0, 3000), { progress: 0, remaining: 3000 });
  assert.deepEqual(progressToTarget(750, 3000), { progress: 0.25, remaining: 2250 });
  assert.deepEqual(progressToTarget(3000, 3000), { progress: 1, remaining: 0 });
  assert.deepEqual(progressToTarget(3500, 3000), { progress: 1, remaining: 0 });
  assert.deepEqual(progressToTarget(-10, 3000), { progress: 0, remaining: 3000 });
});

test('el progreso compartido sigue al competidor más cerca de ganar', () => {
  assert.deepEqual(leadingProgress([1500, 900], 3000), { leader: 0, progress: 0.5, remaining: 1500 });
  assert.deepEqual(leadingProgress([900, 1500], 3000), { leader: 1, progress: 0.5, remaining: 1500 });
  assert.deepEqual(leadingProgress([1500, 1500], 3000), { leader: null, progress: 0.5, remaining: 1500 });
});

test('genera avisos de voz al alcanzar hitos y acercarse a la meta', () => {
  const names = ['Messi', 'CR7'];
  assert.deepEqual(
    progressMilestoneAnnouncements([990, 900], [1000, 900], names, 3000),
    ['¡Messi llegó a 1,000 votos!'],
  );
  assert.deepEqual(
    progressMilestoneAnnouncements([1990, 1500], [2000, 1500], names, 3000),
    ['¡Messi llegó a 2,000 votos!'],
  );
  assert.deepEqual(
    progressMilestoneAnnouncements([2490, 1500], [2500, 1500], names, 3000),
    ['¡Solo faltan 500!'],
  );
  assert.deepEqual(
    progressMilestoneAnnouncements([2690, 1500], [2700, 1500], names, 3000),
    ['¡Solo faltan 300!'],
  );
});

test('recorta las fotos para cubrir el alto o ancho completo de cada mitad', () => {
  assert.deepEqual(portraitCrop(800, 800, 200, 400), { x: 0.5, y: 1, offsetX: 0.25, offsetY: 0 });
  assert.deepEqual(portraitCrop(200, 800, 400, 400), { x: 1, y: 0.25, offsetX: 0, offsetY: 0.75 });
});

test('enfoca el recorte de CR7 hacia su cara sin desplazar el centro del canvas', () => {
  const crop = portraitCrop(1080, 1350, 3.708, 16, 0.64, 0.06);
  assert.ok(Math.abs(crop.offsetX + crop.x / 2 - 0.64) < 1e-10);
  assert.equal(crop.offsetY, 0.06);
  assert.equal(portraitCrop(640, 356, 3.708, 16, 0.5, -0.05).offsetY, -0.05);
  assert.equal(crop.y, 1);
});

