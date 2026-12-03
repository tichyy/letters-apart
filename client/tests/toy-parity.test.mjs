import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// The server's toy generates this fixture (tests/test_toy_parity.py). The thrower's
// screen must reproduce it exactly, or the toy jumps when the server takes over.
const fixture = JSON.parse(await readFile(new URL('../../tests/fixtures/toy.json', import.meta.url), 'utf8'));
const world = JSON.parse(await readFile(new URL('../../world.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../src/toy-physics.ts', import.meta.url), 'utf8');
const code = `const world=${JSON.stringify(world)};\n` + ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText.replace(/^import .*;\n/gm, '');
const { stepToy, toyResting } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('the client toy matches the server step for step', () => {
  fixture.throws.forEach((start, throwIndex) => {
    let motion = start;
    const expected = fixture.states[throwIndex];
    expected.forEach((want, frame) => {
      motion = stepToy(motion);
      const got = [motion.x, motion.y, motion.vx, motion.vy, motion.spin];
      want.forEach((value, i) => assert.ok(Math.abs(got[i] - value) < 1e-9,
        `throw ${throwIndex} frame ${frame} field ${i}: client ${got[i]} != server ${value}`));
    });
    assert.ok(toyResting(motion), `throw ${throwIndex} settles`);
  });
});
