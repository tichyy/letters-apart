import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import { closes } from '../src/protocol.ts';
import fixture from '../../tests/fixtures/messages.json';

// The server generates this fixture from a real game (tests/test_message_contract.py):
// one example of every message it sends, and how it closes the socket.

test("protocol.ts types every message exactly as the server sends it", () => {
  const protocol = fileURLToPath(new URL('../src/protocol.ts', import.meta.url));
  const check = protocol.replace(/protocol\.ts$/, 'message-contract-check.ts');
  const source = `import type { Message } from './protocol';
const messages: Message[] = ${JSON.stringify(fixture.messages, null, 2)};
`;
  const options = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  host.readFile = file => (file === check ? source : readFile(file));
  host.fileExists = (exists => file => file === check || exists(file))(host.fileExists);
  const program = ts.createProgram([check], options, host);
  const errors = ts.getPreEmitDiagnostics(program)
    .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
  assert.deepEqual(errors, []);
});

test('the client knows the closes the server ends a connection with', () => {
  assert.deepEqual(
    { SIGN_IN: closes.signIn, RESYNC: closes.resync, REPLACED: closes.replaced },
    fixture.closes,
  );
});
