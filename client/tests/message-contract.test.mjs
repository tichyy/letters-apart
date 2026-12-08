import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closes } from '../src/protocol.ts';
import fixture from '../../tests/fixtures/messages.json';

// The server generates this fixture from a real game (tests/test_message_contract.py):
// one example of every message it sends, and how it closes the socket.

test("protocol.ts types every message exactly as the server sends it", () => {
  // TypeScript 7 has no stable compiler API yet, so check a generated file with tsc.
  const dir = mkdtempSync(join(tmpdir(), 'message-contract-'));
  try {
    const protocol = fileURLToPath(new URL('../src/protocol', import.meta.url));
    writeFileSync(join(dir, 'check.ts'), `import type { Message } from ${JSON.stringify(protocol)};
const messages: Message[] = ${JSON.stringify(fixture.messages, null, 2)};
`);
    const tsc = fileURLToPath(new URL('../node_modules/.bin/tsc', import.meta.url));
    const result = spawnSync(tsc, [
      '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--types', '',
      '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler',
      join(dir, 'check.ts'),
    ], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the client knows the closes the server ends a connection with', () => {
  assert.deepEqual(
    { SIGN_IN: closes.signIn, RESYNC: closes.resync, REPLACED: closes.replaced },
    fixture.closes,
  );
});
