import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { absorbDamage, addVoteStreak, Match, portraitCrop, portraitForCompetitor, leadingProgress, progressMilestoneAnnouncements, progressToTarget, validateConfig, votesPerTick, VOTES_PER_COMBO } from '../src/competition/match.ts';
import { EventManager } from '../src/api/events.ts';
import { createServer } from 'vite';
import Rapier from '@dimforge/rapier3d-compat';
import { cubeCountForVotes } from '../src/competition/cube-layout.ts';
import { CUBE_SIZE, CubePhysics, PILE_DEPTH } from '../src/competition/cube-physics.ts';
import { CubeSound } from '../src/competition/cube-sound.ts';
import { WinTally } from '../src/competition/win-tally.ts';
import { SpeechQueue } from '../src/effects/speech-queue.ts';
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

test('el aviso de bomba queda debajo de las opciones al cambiar el encuadre', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { CompetitionScene, VOTE_BADGE_SIZE } = await server.ssrLoadModule('/src/competition/competition-scene.ts');
    // Las placas miden 1.95 veces la altura de sus mayúsculas; el aviso crece 1.22 al pulsar.
    const minimumGap = (VOTE_BADGE_SIZE * 1.95 + 0.3 * 1.95 * 1.22) / 2;
    const positions = [[], []];
    const labels = (slot) => positions.map((team) => ({ positionAt: (_x, y) => { team[slot] = y; } }));
    const visual = Object.assign(Object.create(CompetitionScene.prototype), {
      bombardment: null, physics: [], progressGroup: new THREE.Group(),
      finaleLabel: null, roundLabel: null, roundPanel: null, roundPanelBorder: null,
      platforms: [], rims: [], arenaCracks: [],
      portraits: [0, 1].map(() => new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())),
      teams: [new THREE.Group(), new THREE.Group()],
      voteOptions: labels(0), bombSenderLabels: labels(1),
      bannerGroup: new THREE.Group(), cropPortrait() {},
    });
    for (const aspect of [OUTPUT_WIDTH / OUTPUT_HEIGHT, 0.3, 1]) {
      visual.resize(createCamera(aspect));
      for (const [voteY, senderY] of positions) {
        assert.ok(voteY - senderY > minimumGap);
      }
    }
  } finally {
    await server.close();
  }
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

test('normaliza powerups y votos del público solo con valores admitidos', () => {
  const events = new EventManager();
  const received = [];
  events.onAction((action) => received.push(action));
  events.process({ action: 'text', sender: '@ana', text: 'A', powerup: 'shield' });
  events.process({ action: 'text', sender: '@luis', text: 'B', powerup: 'unknown' });
  events.process({ action: 'event-vote', sender: '@ana', choice: 1 });
  events.process({ action: 'event-vote', sender: '@ana', choice: 3 });
  assert.equal(received[0].powerup, 'shield');
  assert.equal(received[1].powerup, undefined);
  assert.deepEqual(received[2], { type: 'event-vote', sender: '@ana', choice: 1 });
  assert.equal(received.length, 3);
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

test('agrupa votos consecutivos del mismo lado en combos de cinco', () => {
  const first = addVoteStreak({ side: null, count: 0 }, 0, 3);
  assert.deepEqual(first, { streak: { side: 0, count: 3 }, comboSize: 0 });

  const second = addVoteStreak(first.streak, 0, 4);
  assert.deepEqual(second, { streak: { side: 0, count: 2 }, comboSize: 5 });

  const switched = addVoteStreak(second.streak, 1, 5);
  assert.deepEqual(switched, { streak: { side: 1, count: 0 }, comboSize: 5 });
  assert.equal(VOTES_PER_COMBO, 5);
});

test('el escudo absorbe daño finito sin curar la base', () => {
  assert.deepEqual(absorbDamage(12, 5), { damage: 7, absorbed: 5, shieldRemaining: 0 });
  assert.deepEqual(absorbDamage(3, 10), { damage: 0, absorbed: 3, shieldRemaining: 7 });
  assert.deepEqual(absorbDamage(4, 0), { damage: 4, absorbed: 0, shieldRemaining: 0 });
});

test('un combo reporta al último votante y no cuenta la simulación', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const senders = [];
    const combos = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 100 }),
      queue: [0, 0],
      simulatedQueue: [0, 0],
      frozen: false,
      bombs: true,
      comboStreak: { side: null, count: 0 },
      lastStreakSender: null,
      previousScores: [0, 0],
      nextSurpriseAt: Date.now() + 10_000,
      visual: {
        showBombSender: (side, sender) => senders.push([side, sender]),
        showCombo: (side, size, sender) => combos.push([side, size, sender]),
      },
    });

    competition.vote('A', 3, false, '@ana');
    competition.vote('A', 2, false, '@beto');
    competition.vote('B', 5, true, '@simulacion');
    assert.deepEqual(senders, [[0, '@ana'], [0, '@beto']]);
    assert.deepEqual(combos, [[0, 5, '@beto']]);
    assert.deepEqual(competition.comboStreak, { side: 0, count: 0 });
  } finally {
    await server.close();
  }
});

test('el primero que escribe elige la caja sorpresa y el efecto se revela después', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const spoken = [];
    const opened = [];
    const revealed = [];
    const match = new Match({ names: ['Messi', 'CR7'], target: 3000 });
    match.voteCounts([1000, 400]);
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true,
      match,
      nextSurpriseAt: 0,
      eventPollEndsAt: null,
      eventPick: null,
      visual: {
        openEventPoll: (windowMs) => opened.push(windowMs),
        revealEvent: (choice, chooser, apply) => revealed.push({ choice, chooser, apply }),
        render() {}, playVote() {}, animateVote() {},
      },
      speak: (message) => spoken.push(message),
    });

    competition.maybeOpenEventPoll();
    assert.deepEqual(opened, [20_000]);
    assert.doesNotMatch(spoken[0], /puntos|gana|pierde/i);
    competition.castEventVote('@Ana', 2);
    competition.castEventVote('@beto', 1);
    competition.maybeOpenEventPoll();
    assert.deepEqual(revealed.map(({ choice, chooser }) => [choice, chooser]), [[2, 'Ana']]);
    assert.deepEqual(match.snapshot(), [1000, 400]);

    const { changes } = revealed[0].apply();
    assert.ok(changes.length > 0 && changes.every(({ delta }) => delta !== 0 && Math.abs(delta) <= 500));
    assert.notDeepEqual(match.snapshot(), [1000, 400]);
    assert.ok(competition.nextSurpriseAt > Date.now());
  } finally {
    await server.close();
  }
});

test('las sorpresas suman o restan a uno o a los dos sin salirse de cero ni de la meta', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const match = new Match({ names: ['Messi', 'CR7'], target: 3000 });
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true,
      match,
      queue: [0, 0],
      simulatedQueue: [0, 0],
      visual: { render() {}, playVote() {}, animateVote() {} },
      notifySurprise() {},
      speak() {},
    });

    match.voteCounts([1200, 300]);
    assert.deepEqual(competition.applyEvent([-1, -1]), {
      title: '¡DOBLE IMPACTO!',
      changes: [{ side: 0, name: 'Messi', delta: -500 }, { side: 1, name: 'CR7', delta: -300 }],
    });
    assert.equal(competition.applyEvent([1, 0]).title, '¡GOLPE DE SUERTE!');
    assert.equal(competition.applyEvent([-1, 0]).title, '¡ONDA EXPANSIVA!');
    assert.deepEqual(match.snapshot(), [700, 0]);

    // With nothing to lose, only gains can come out of the box.
    for (let i = 0; i < 40; i++) {
      match.reset();
      assert.ok(competition.resolveEvent().changes.every(({ delta }) => delta === 500));
    }

    match.reset();
    match.voteCounts([0, 2600]);
    assert.equal(competition.applyEvent([0, 1]).changes[0].delta, 400);
    assert.equal(competition.pendingWinner.winner, 1);
  } finally {
    await server.close();
  }
});

test('la encuesta se lanza y se resuelve sola aunque nadie escriba', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let opened = 0;
    const revealed = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true,
      match: new Match({ names: ['Messi', 'CR7'], target: 3000 }),
      frozen: false,
      queue: [0, 0],
      simulatedQueue: [0, 0],
      pendingWinner: null,
      eventPollEndsAt: null,
      eventPick: null,
      nextSurpriseAt: 0,
      roundEndsAt: null,
      nextNuclearBattleAt: Number.POSITIVE_INFINITY,
      tally: { current: () => [0, 0] },
      visual: {
        renderWins() {},
        openEventPoll: () => { opened++; },
        revealEvent: (_choice, chooser) => revealed.push(chooser),
      },
      speak() {},
    });

    competition.drain();
    assert.equal(opened, 1);
    competition.eventPollEndsAt = 0;
    competition.drain();
    assert.deepEqual(revealed, [null]);

    // Votes wait while the box is being opened.
    competition.queue = [10, 0];
    competition.drain();
    assert.deepEqual(competition.queue, [10, 0]);
  } finally {
    await server.close();
  }
});

test('el marcador muestra el puntaje real aunque las bombas sigan cayendo', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { CompetitionScene } = await server.ssrLoadModule('/src/competition/competition-scene.ts');
    const shown = [];
    const visual = Object.assign(Object.create(CompetitionScene.prototype), {
      currentScores: [0, 0], shownScores: [-1, -1], competitorNames: ['', ''], destroyedBase: null,
      showProgress: false,
      names: [0, 1].map(() => ({ set() {} })),
      scores: [0, 1].map((side) => ({ set: (value) => { shown[side] = value; } })),
      physics: [0, 1].map(() => ({ remaining: 5000, setVotes() {} })),
      updateArenaDamage() {}, updateFinalBoss() {},
    });

    visual.render(['Messi', 'CR7'], [1000, 278]);
    assert.deepEqual(shown, ['1000', '278']);
    assert.equal(visual.scoresSettled(), true);
  } finally {
    await server.close();
  }
});

test('la voz descarta frases que esperaron demasiado en la cola', async () => {
  const spoken = [];
  const voices = [
    { name: 'Microsoft Sabina Online', lang: 'es-MX' },
    { name: 'Microsoft Raul Online', lang: 'es-MX' },
  ];
  const previous = { window: globalThis.window, utterance: globalThis.SpeechSynthesisUtterance, now: Date.now };
  let now = 0;
  Date.now = () => now;
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.window = {
    SpeechSynthesisUtterance: globalThis.SpeechSynthesisUtterance,
    speechSynthesis: { getVoices: () => voices, speak: (utterance) => spoken.push(utterance), cancel() {} },
  };
  try {
    const speech = new SpeechQueue();
    speech.setEnabled(true);
    speech.add('primera', 10_000);
    speech.add('vieja', 10_000);
    now = 11_000;
    speech.add('nueva', 10_000);
    spoken[0].onend();
    assert.deepEqual(spoken.map(({ text }) => text), ['primera', 'nueva']);
    assert.equal(spoken[0].voice, voices[1]);
    assert.equal(spoken[0].rate, 1);
    assert.equal(spoken[0].pitch, 1);
  } finally {
    Date.now = previous.now;
    globalThis.window = previous.window;
    globalThis.SpeechSynthesisUtterance = previous.utterance;
  }
});

test('la voz prefiere un hombre en español aunque no sea de México', () => {
  const spoken = [];
  const voices = [
    { name: 'Microsoft Sabina Online', lang: 'es-MX' },
    { name: 'Microsoft Alvaro Online', lang: 'es-ES' },
    { name: 'Microsoft David', lang: 'en-US' },
  ];
  const previous = { window: globalThis.window, utterance: globalThis.SpeechSynthesisUtterance };
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.window = {
    SpeechSynthesisUtterance: globalThis.SpeechSynthesisUtterance,
    speechSynthesis: { getVoices: () => voices, speak: (utterance) => spoken.push(utterance), cancel() {} },
  };
  try {
    const speech = new SpeechQueue();
    speech.setEnabled(true);
    speech.add('hola');
    assert.equal(spoken[0].voice, voices[1]);
  } finally {
    globalThis.window = previous.window;
    globalThis.SpeechSynthesisUtterance = previous.utterance;
  }
});

test('quitar puntos retira bombas sin reiniciar la pila', async () => {
  await Rapier.init();
  const physics = new CubePhysics(Rapier, BOUNDS);
  const advance = (frames) => { for (let i = 0; i < frames; i++) physics.update(1 / 60); };
  physics.setVotes(300);
  advance(900);
  assert.equal(physics.remaining, 0);
  const survivor = physics.bodies[0];
  physics.setVotes(100);
  assert.equal(physics.bodies.length, 100);
  assert.equal(physics.remaining, 0);
  assert.ok(physics.bodies.includes(survivor));
  physics.setVotes(110);
  advance(300);
  assert.equal(physics.bodies.length, 110);
});

test('un escudo de regalo activa defensa y conserva el ataque del voto', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const powerups = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 100 }),
      queue: [0, 0],
      simulatedQueue: [0, 0],
      frozen: false,
      bombs: true,
      comboStreak: { side: null, count: 0 },
      lastStreakSender: null,
      previousScores: [0, 0],
      shields: [0, 0],
      nextSurpriseAt: Number.POSITIVE_INFINITY,
      visual: {
        showBombSender() {},
        activatePowerup: (...args) => powerups.push(args),
        showCombo() {},
      },
    });

    competition.vote('B', 30, false, '@ana', 'shield');
    assert.deepEqual(powerups, [[1, 'shield', '@ana']]);
    assert.deepEqual(competition.queue, [0, 36]);
    assert.equal(competition.shields[1], 5);
  } finally {
    await server.close();
  }
});

test('una megabomba añade daño sin iniciar una batalla de núcleos antes de tiempo', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalNow = Date.now;
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    Date.now = () => 50_000;
    const clock = [];
    const powerups = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 100 }),
      queue: [0, 0],
      simulatedQueue: [0, 0],
      shields: [0, 0],
      roundEndsAt: null,
      roundSecond: null,
      nextNuclearBattleAt: 900_000,
      frozen: false,
      bombs: true,
      comboStreak: { side: null, count: 0 },
      lastStreakSender: null,
      previousScores: [0, 0],
      nextSurpriseAt: Number.POSITIVE_INFINITY,
      visual: {
        showBombSender() {},
        activatePowerup: (...args) => powerups.push(args),
        setRoundClock: (seconds) => clock.push(seconds),
      },
      notifySurprise() {},
      speak() {},
    });

    competition.vote('A', 1, false, '@ana', 'mega');
    assert.deepEqual(powerups, [[0, 'mega', '@ana']]);
    assert.deepEqual(competition.queue, [3, 0]);
    assert.equal(competition.roundEndsAt, null);
    assert.deepEqual(clock, []);
  } finally {
    Date.now = originalNow;
    await server.close();
  }
});

test('activa la fase crítica del núcleo cuando queda un cuarto de vida', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    const notifications = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true,
      finaleStarted: false,
      match: { config: { target: 100 } },
      visual: { showFinalPhase() {} },
      notifySurprise: (message) => notifications.push(message),
      speak() {},
    });

    competition.maybeStartFinale([75, 0], null);
    assert.equal(competition.finaleStarted, true);
    assert.deepEqual(notifications, ['¡NÚCLEO CRÍTICO! La base está por colapsar.']);
  } finally {
    await server.close();
  }
});

test('el escudo reduce el daño real que llega a la base', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let scores = [0, 0];
    const blocked = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      match: new Match({ names: ['Messi', 'CR7'], target: 100 }),
      queue: [10, 0],
      simulatedQueue: [0, 0],
      shields: [0, 5],
      frozen: false,
      bombs: true,
      previousScores: [0, 0],
      nextSurpriseAt: Number.POSITIVE_INFINITY,
      tally: { current: () => [0, 0] },
      visual: {
        render(_names, current) { scores = current; },
        renderWins() {},
        showShieldImpact: (side, amount) => blocked.push([side, amount]),
        playVote() {},
        animateVote() {},
      },
    });

    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(scores, [5, 0]);
    assert.equal(blocked.reduce((sum, [, amount]) => sum + amount, 0), 5);
    assert.deepEqual(competition.shields, [0, 0]);
  } finally {
    await server.close();
  }
});

test('la batalla de núcleos ocurre cada 15 minutos sin interrumpir la carrera a 3000', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalNow = Date.now;
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let now = 0;
    Date.now = () => now;
    const clock = [];
    const results = [];
    const notices = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true,
      roundEndsAt: null,
      roundSecond: null,
      roundScores: [0, 0],
      nextNuclearBattleAt: 900_000,
      shields: [0, 0],
      queue: [0, 0],
      simulatedQueue: [0, 0],
      frozen: false,
      pendingWinner: null,
      eventPollEndsAt: null,
      eventBallots: new Map(),
      nextSurpriseAt: Number.POSITIVE_INFINITY,
      comboStreak: { side: null, count: 0 },
      lastStreakSender: null,
      finaleStarted: false,
      match: new Match({ names: ['Messi', 'CR7'], target: 3000 }),
      previousScores: [0, 0],
      tally: { current: () => [0, 0] },
      visual: {
        renderWins() {},
        startNuclearBattle: () => clock.push('start'),
        setRoundClock: (second, scores) => clock.push([second, [...scores]]),
        finishNuclearBattle: (winner) => results.push(winner),
        render() {},
        playVote() {},
        animateVote() {},
        showCombo() {},
        showFinalPhase() {},
        scoresSettled: () => true,
      },
      notifySurprise: (message) => notices.push(message),
      speak() {},
    });

    now = 899_999;
    competition.vote('A');
    competition.drain();
    assert.deepEqual(clock, []);
    now = 900_000;
    competition.drain();
    assert.deepEqual(clock, ['start', [90, [0, 0]]]);
    competition.vote('A', 2);
    competition.vote('B', 1);
    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(competition.match.snapshot(), [3, 1]);
    now = 989_999;
    competition.vote('A', 2);
    competition.vote('B', 20, true);
    now = 990_000;
    competition.vote('B');
    assert.deepEqual(results, [0]);
    assert.match(notices.at(-1), /Messi GANA LA BATALLA/);
    assert.equal(competition.frozen, false);
    assert.deepEqual(competition.match.snapshot(), [3, 1]);
    assert.deepEqual(competition.queue, [2, 1]);
    while (competition.queue.some(Boolean)) competition.drain();
    assert.deepEqual(competition.match.snapshot(), [5, 2]);
    assert.equal(competition.nextNuclearBattleAt, 1_800_000);

    competition.vote('A', 2995, true);
    while (!competition.frozen) competition.drain();
    assert.deepEqual(competition.pendingWinner.scores, [3000, 2]);
    assert.equal(competition.pendingWinner.winner, 0);
  } finally {
    Date.now = originalNow;
    await server.close();
  }
});

test('un empate del evento no reinicia ni congela la carrera y se repite a los 15 minutos', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalNow = Date.now;
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let now = 900_000;
    Date.now = () => now;
    const results = [];
    const clock = [];
    const match = new Match({ names: ['Messi', 'CR7'], target: 3000 });
    match.voteCounts([25, 30]);
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true,
      frozen: false,
      match,
      roundEndsAt: null,
      roundSecond: null,
      roundScores: [0, 0],
      nextNuclearBattleAt: now,
      visual: {
        startNuclearBattle: () => clock.push('start'),
        setRoundClock() {},
        finishNuclearBattle: (winner) => results.push(winner),
      },
      notifySurprise() {},
      speak() {},
    });
    competition.updateRoundClock();
    competition.roundScores = [7, 7];
    now += 90_000;
    competition.updateRoundClock();
    assert.deepEqual(results, [null]);
    assert.deepEqual(match.snapshot(), [25, 30]);
    assert.equal(competition.frozen, false);
    now = 1_799_999;
    competition.updateRoundClock();
    assert.equal(clock.length, 1);
    now++;
    competition.updateRoundClock();
    assert.equal(clock.length, 2);
    assert.deepEqual(competition.roundScores, [0, 0]);
  } finally {
    Date.now = originalNow;
    await server.close();
  }
});

test('alcanzar la meta principal no cancela una batalla de núcleos activa', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  const originalNow = Date.now;
  const originalWindow = globalThis.window;
  try {
    const { Competition } = await server.ssrLoadModule('/src/competition/competition.ts');
    let now = 900_001;
    Date.now = () => now;
    globalThis.window = { setTimeout: () => 1 };
    const match = new Match({ names: ['Messi', 'CR7'], target: 3000 });
    match.voteCounts([2999, 0]);
    const results = [];
    const competition = Object.assign(Object.create(Competition.prototype), {
      bombs: true, match, frozen: false, pendingWinner: null,
      queue: [1, 0], simulatedQueue: [0, 0], previousScores: [2999, 0],
      shields: [0, 0], roundScores: [4, 2], roundEndsAt: 990_000,
      roundSecond: null, nextNuclearBattleAt: 1_800_000,
      nextSurpriseAt: Number.POSITIVE_INFINITY, eventPollEndsAt: null,
      eventBallots: new Map(), finaleStarted: true,
      tally: { current: () => [0, 0], record: () => [1, 0] },
      visual: {
        renderWins() {}, setRoundClock() {}, render() {}, playVote() {},
        scoresSettled: () => true, announce() {}, explodeLoser() {}, playVictory() {},
        finishNuclearBattle: (winner) => results.push(winner),
      },
      notifySurprise() {}, speak() {},
    });
    competition.drain();
    assert.equal(competition.pendingWinner.winner, 0);
    competition.drain();
    assert.equal(competition.roundEndsAt, 990_000);
    assert.deepEqual(competition.roundScores, [4, 2]);
    now = 990_000;
    competition.drain();
    assert.deepEqual(results, [0]);
    assert.equal(competition.roundEndsAt, null);
  } finally {
    Date.now = originalNow;
    globalThis.window = originalWindow;
    await server.close();
  }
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
  assert.equal(portraitForCompetitor(' Messi ', ''), '/assets/images/messi-hero.jpg');
  assert.equal(portraitForCompetitor('CR7', undefined), '/assets/images/cr7-hero.jpg');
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
  const crop = portraitCrop(1080, 1350, 3.708, 16, 0.64, 0.24);
  assert.ok(Math.abs(crop.offsetX + crop.x / 2 - 0.64) < 1e-10);
  assert.ok(Math.abs(crop.offsetY - 0.24) < 1e-10);
  assert.ok(Math.abs(crop.y - 0.76) < 1e-10);
  assert.ok(Math.abs(crop.offsetY + crop.y - 1) < 1e-10);
  const messi = portraitCrop(394, 600, 3.708, 16, 0.5, 0.32);
  assert.ok(Math.abs(messi.y - 0.68) < 1e-10);
  assert.ok(Math.abs(messi.offsetY - 0.32) < 1e-10);
  assert.ok(Math.abs(messi.offsetY + messi.y - 1) < 1e-10);
  const upward = portraitCrop(640, 356, 3.708, 16, 0.5, -0.05);
  assert.ok(Math.abs(upward.y - 0.95) < 1e-10);
  assert.equal(upward.offsetY, 0);
});

