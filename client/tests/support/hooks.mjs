// Lets tests import the client's real modules, as Vite would: TypeScript transpiled,
// extensionless imports resolved, JSON and assets loaded, and Phaser (which needs a
// browser) replaced by the stub beside this file.
// Registered by `npm test`: node --import ./tests/support/hooks.mjs --test ...
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';

const phaser = new URL('./phaser.mjs', import.meta.url).href;
const asset = /\.(png|ttf)$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'phaser') return { url: phaser, shortCircuit: true };
    if (context.parentURL?.endsWith('.ts') && /^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.ts')) {
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
        fileName: url,
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    }
    if (url.endsWith('.json')) {
      return { format: 'module', source: `export default ${readFileSync(new URL(url), 'utf8')};`, shortCircuit: true };
    }
    if (asset.test(url)) return { format: 'module', source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});
