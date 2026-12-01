/**
 * FND-06: `@nexgile/spec-model` runs in a browser, in platform-api and on the desktop, so its
 * source files import no Node built-in and nothing from `@nexgile/*` (which would also make
 * `@nexgile/shared`, which depends on this package, a dependency of it). The rule is a function
 * over `{ path, text }` pairs so it is tested on fixture strings as well as on the real files.
 */
import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { builtinModules } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface SourceFile {
  path: string;
  text: string;
}

export interface BoundaryViolation {
  path: string;
  line: number;
  specifier: string;
  reason: 'node-builtin' | 'nexgile-package';
}

const NODE_BUILTINS = new Set(builtinModules.map(name => name.replace(/^node:/, '')));

/** The specifiers a file imports, re-exports, requires or imports dynamically, with their line. */
function specifiersOf(text: string): Array<{ specifier: string; line: number }> {
  const found: Array<{ specifier: string; line: number }> = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  // Comments are not imports: blank them out, keeping line breaks so line numbers stay right
  const code = text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/[^\n]*/g, (m, p: string) => p + ' '.repeat(m.length - p.length));
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      found.push({ specifier: match[1]!, line: code.slice(0, match.index).split('\n').length });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/** Imports that break the package's boundary: Node built-ins and `@nexgile/*` packages. */
export function boundaryViolations(files: readonly SourceFile[]): BoundaryViolation[] {
  const violations: BoundaryViolation[] = [];
  for (const file of files) {
    for (const { specifier, line } of specifiersOf(file.text)) {
      const bare = specifier.replace(/^node:/, '');
      const root = bare.split('/')[0]!;
      if (specifier.startsWith('node:') || NODE_BUILTINS.has(root) || NODE_BUILTINS.has(bare)) {
        violations.push({ path: file.path, line, specifier, reason: 'node-builtin' });
      } else if (specifier === '@nexgile' || specifier.startsWith('@nexgile/')) {
        violations.push({ path: file.path, line, specifier, reason: 'nexgile-package' });
      }
    }
  }
  return violations;
}

const PACKAGE_ROOT = join(import.meta.dir, '..', '..');
const SRC = join(PACKAGE_ROOT, 'src');

function isTestFile(path: string): boolean {
  return path.split(sep).includes('__tests__') || /\.test\.ts$/.test(path);
}

function packageFiles(dir: string, tests: boolean): SourceFile[] {
  const files: SourceFile[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...packageFiles(full, tests));
    else if (/\.tsx?$/.test(entry) && isTestFile(full) === tests) files.push({ path: relative(PACKAGE_ROOT, full).split(sep).join('/'), text: readFileSync(full, 'utf-8') });
  }
  return files;
}

const sourceFiles = (dir: string) => packageFiles(dir, false);

describe('the import rule on fixtures', () => {
  const fixtures: SourceFile[] = [
    { path: 'src/a.ts', text: "import { readFileSync } from 'fs'\nexport const a = 1\n" },
    { path: 'src/b.ts', text: "// a comment\nimport x from 'node:path'\n" },
    { path: 'src/c.ts', text: "\n\nimport { y } from '@nexgile/shared'\n" },
    { path: 'src/d.ts', text: "import { z } from 'zod'\nimport type { T } from './types'\n" },
  ];

  it('reports the three forbidden imports with file and line', () => {
    expect(boundaryViolations(fixtures)).toEqual([
      { path: 'src/a.ts', line: 1, specifier: 'fs', reason: 'node-builtin' },
      { path: 'src/b.ts', line: 2, specifier: 'node:path', reason: 'node-builtin' },
      { path: 'src/c.ts', line: 3, specifier: '@nexgile/shared', reason: 'nexgile-package' },
    ]);
  });

  it('allows zod and a type-only relative import', () => {
    expect(boundaryViolations([fixtures[3]!])).toEqual([]);
  });

  it('also catches re-exports, dynamic imports, requires, sub-paths and the other built-ins', () => {
    const text = [
      "export { join } from 'path'",
      "const os = await import('os')",
      "const cp = require('child_process')",
      "import { createHash } from 'node:crypto'",
      "import { promises } from 'fs/promises'",
      "import type { Spec } from '@nexgile/shared/specs/types'",
      "import { EventEmitter } from 'events'",
    ].join('\n');
    expect(boundaryViolations([{ path: 'src/e.ts', text }]).map(v => `${v.line}:${v.specifier}`)).toEqual([
      '1:path', '2:os', '3:child_process', '4:node:crypto', '5:fs/promises', '6:@nexgile/shared/specs/types', '7:events',
    ]);
  });

  it('ignores imports inside comments and packages whose name only starts like a built-in', () => {
    const text = "/* import fs from 'fs' */\n// import { x } from '@nexgile/shared'\nimport yaml from 'js-yaml'\nimport { z } from 'zod/v4'\nconst url = 'https://example.com/a'\n";
    expect(boundaryViolations([{ path: 'src/f.ts', text }])).toEqual([]);
  });
});

describe('packages/spec-model stays browser-safe', () => {
  it('no source file imports a Node built-in or an @nexgile package', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThanOrEqual(36);
    expect(boundaryViolations(files)).toEqual([]);
  });

  it('no test imports an @nexgile package (the two packages would depend on each other)', () => {
    // This file holds forbidden imports as fixture strings, so it is left out
    const tests = packageFiles(SRC, true).filter(file => !file.path.endsWith('package-boundary.test.ts'));
    expect(tests.length).toBeGreaterThanOrEqual(10);
    expect(boundaryViolations(tests).filter(v => v.reason === 'nexgile-package')).toEqual([]);
  });

  /**
   * Bun's browser target replaces a Node built-in with an empty object instead of failing, so the
   * build records every built-in any module of the bundle (the package's dependencies included)
   * asks for, and the bundle must ask for none.
   */
  async function browserBuild(entrypoint: string) {
    const asked: string[] = [];
    const result = await Bun.build({
      entrypoints: [entrypoint],
      target: 'browser',
      plugins: [{
        name: 'node-builtin-probe',
        setup(build) {
          build.onResolve({ filter: /.*/ }, args => {
            const bare = args.path.replace(/^node:/, '');
            if (args.path.startsWith('node:') || NODE_BUILTINS.has(bare) || NODE_BUILTINS.has(bare.split('/')[0]!)) {
              asked.push(args.path);
            }
            return undefined;
          });
        },
      }],
    });
    const size = result.outputs.reduce((sum, output) => sum + output.size, 0);
    return { result, asked, size };
  }

  it('builds src/index.ts for the browser with no Node module in the bundle, under 400 KB', async () => {
    const { result, asked, size } = await browserBuild(join(SRC, 'index.ts'));
    expect(result.logs.filter(log => log.level === 'error')).toEqual([]);
    expect(result.success).toBe(true);
    expect(asked).toEqual([]);
    console.log(`[spec-model] browser bundle of src/index.ts: ${size} bytes unminified`);
    expect(size).toBeLessThan(400 * 1024);
  });

  it('builds the grammar, the steering front matter and the helpers for the browser too', async () => {
    for (const entry of ['grammar/index.ts', 'steering/front-matter.ts', 'starter-documents.ts', 'spec-meta.ts', 'checkpoint.ts', 'plan-review.ts', 'mode-slugs.ts']) {
      const { result, asked, size } = await browserBuild(join(SRC, entry));
      expect({ entry, success: result.success, asked }).toEqual({ entry, success: true, asked: [] });
      console.log(`[spec-model] browser bundle of src/${entry}: ${size} bytes unminified`);
    }
  });

  it('the probe sees a Node built-in when a module asks for one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spec-model-boundary-'));
    try {
      writeFileSync(join(dir, 'uses-fs.ts'), "import { readFileSync } from 'fs';\nexport const read = readFileSync;\n");
      const { result, asked } = await browserBuild(join(dir, 'uses-fs.ts'));
      // Bun builds it anyway (fs becomes an empty object): that is why the probe is needed
      expect(result.success).toBe(true);
      expect(asked).toEqual(['fs']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Node's own ESM loader (Playwright's test files, Node scripts) gives a CommonJS package such as
 * js-yaml 3 no named exports, where Bun and the bundlers do. The steering front matter is the
 * one entry with a CommonJS dependency, so it is loaded and run by Node itself. (The grammar is
 * left out: its classes use parameter properties, which Node's type stripping does not read.)
 */
describe('the steering front matter in Node\'s ESM loader', () => {
  const node = Bun.which('node');
  const run = (code: string) => spawnSync(node!, ['--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf-8', timeout: 30_000 });
  const probe = node ? run('process.stdout.write(String(process.features.typescript ?? ""))') : undefined;
  const canStripTypes = !!probe && probe.status === 0 && probe.stdout !== '' && probe.stdout !== 'false';
  if (!canStripTypes) console.log(`[spec-model] skipping the Node ESM check: ${node ? 'this Node cannot strip TypeScript types (Node 22.18 or later can)' : 'node is not on PATH'}`);

  it.skipIf(!canStripTypes)('imports and parses with js-yaml 3 under Node', () => {
    const entry = join(SRC, 'steering', 'front-matter.ts');
    // A file URL: Node's loader takes a Windows path's drive letter for a URL scheme (ERR_UNSUPPORTED_ESM_URL_SCHEME)
    const code = `const { parseSteeringContent } = await import(${JSON.stringify(pathToFileURL(entry).href)});\n`
      + `process.stdout.write(JSON.stringify(parseSteeringContent('---\\ninclusion: manual\\ndescription: "a: b"\\n---\\nBody\\n')));`;
    const result = run(code);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({ inclusion: 'manual', description: 'a: b', body: 'Body\n' });
  });
});
