import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Match, portraitCrop, portraitForCompetitor, validateConfig } from '../src/competition/match.ts';
import Rapier from '@dimforge/rapier3d-compat';
import { cubeCountForVotes } from '../src/competition/cube-layout.ts';
import { CUBE_SIZE, CubePhysics } from '../src/competition/cube-physics.ts';
import { CubeSound } from '../src/competition/cube-sound.ts';

test('cuenta nombres completos una vez por mensaje, sin distinguir mayúsculas ni tildes', () => {
  const match = new Match({ names: ['Messi', 'CR7'], target: 3 });
  assert.deepEqual(match.vote('MESSI messi y cr7!').scores, [1, 1]);
  assert.deepEqual(match.vote('messiano y xcr7').matched, [false, false]);
  const accented = new Match({ names: ['José', 'Ana'], target: 3 });
  assert.deepEqual(accented.vote('vamos JOSE').scores, [1, 0]);
});

test('anuncia la victoria y acepta votos para la siguiente ronda inmediatamente', () => {
  const match = new Match({ names: ['Messi', 'CR7'], target: 2 });
  match.vote('messi');
  assert.deepEqual(match.vote('Messi'), { matched: [true, false], scores: [2, 0], winner: 0 });
  assert.deepEqual(match.vote('cr7').scores, [0, 1]);
});

test('resuelve un empate y valida la configuración', () => {
  const match = new Match({ names: ['A', 'B'], target: 1 });
  assert.equal(match.vote('A y B').winner, 'tie');
  assert.deepEqual(match.vote('B').scores, [0, 1]);
  assert.ok(validateConfig({ names: ['José', 'jose'], target: 3 }));
  assert.ok(validateConfig({ names: ['A', 'B'], target: 0 }));
  assert.ok(validateConfig({ names: [' ', 'B'], target: 1 }));
});

test('genera un cubo por cada diez votos completos', () => {
  for (const [votes, cubes] of [[0, 0], [9, 0], [10, 1], [19, 1], [20, 2], [74, 7], [2000, 200], [10000, 1000]]) {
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
  const match = new Match({ names: ['Messi', 'CR7'], target: 2000 });
  let impacts = 0;
  const physics = new CubePhysics(Rapier, () => 0.5, () => { impacts++; });
  const advance = (frames) => { for (let i = 0; i < frames; i++) physics.update(1 / 60); };
  for (let i = 0; i < 9; i++) physics.setVotes(match.vote('Messi').scores[0]);
  advance(120);
  assert.equal(physics.bodies.length, 0);
  physics.setVotes(match.vote('Messi').scores[0]);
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
  assert.equal(match.vote('nadie').scores[0], 10);
  physics.setVotes(10);
  advance(120);
  assert.equal(physics.bodies.length, 0);
  physics.setVotes(10000);
  advance(1);
  physics.setVotes(0);
  advance(120);
  assert.equal(physics.bodies.length, 0);
  physics.setVotes(10);
  advance(120);
  assert.equal(physics.bodies.length, 1);
  physics.setVotes(20);
  advance(300);
  assert.equal(physics.bodies.length, 2);
  assert.ok(Math.abs(physics.bodies[0].translation().y - physics.bodies[1].translation().y) > CUBE_SIZE * 0.85);
  assert.equal(impacts, 3);
});

test('una ráfaga no genera cubos fuera de la zona visible y el reinicio vacía la cola', async () => {
  await Rapier.init();
  const physics = new CubePhysics(Rapier, () => 0.5);
  physics.setVotes(1999);
  let maxHeight = -Infinity;
  for (let i = 0; i < 1800; i++) {
    physics.update(1 / 60);
    for (const body of physics.bodies) maxHeight = Math.max(maxHeight, body.translation().y);
  }
  assert.ok(physics.bodies.length > 0);
  assert.ok(maxHeight < 4);
  physics.setVotes(0);
  for (let i = 0; i < 120; i++) physics.update(1 / 60);
  assert.equal(physics.bodies.length, 0);
});

test('la plataforma acumula 30 cubos y produce un impacto por cubo', async () => {
  await Rapier.init();
  let seed = 1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let impacts = 0;
  const physics = new CubePhysics(Rapier, random, () => { impacts++; });
  physics.setVotes(300);
  for (let i = 0; i < 2400; i++) physics.update(1 / 60);
  assert.equal(physics.bodies.length, 30);
  assert.equal(impacts, 30);
});

test('elige fotos de ejemplo solo para sus competidores y respeta fotos configuradas', () => {
  assert.equal(portraitForCompetitor(' MESSI ', ''), '/assets/images/messi-example.jpg');
  assert.equal(portraitForCompetitor('cr7', undefined), '/assets/images/cr7-example.jpg');
  assert.equal(portraitForCompetitor('Messi', '/assets/images/propia.png'), '/assets/images/propia.png');
  assert.equal(portraitForCompetitor('Luna', ''), '');
});

test('recorta las fotos para cubrir el alto o ancho completo de cada mitad', () => {
  assert.deepEqual(portraitCrop(800, 800, 200, 400), { x: 0.4, y: 0.8, offsetX: 0.3, offsetY: 1 - 0.8 });
  assert.deepEqual(portraitCrop(200, 800, 400, 400), { x: 0.8, y: 0.2, offsetX: (1 - 0.8) / 2, offsetY: 0.8 });
});
