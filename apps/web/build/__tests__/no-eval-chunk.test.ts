/** WEB-10: in a build zod's switch is thrown before the first schema is made, whichever chunk makes it. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { NO_EVAL_CHUNK, noEvalChunk } from '../no-eval-chunk'

const ROOT = resolve(import.meta.dir, '../../../..')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'no-eval-chunk-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Builds a page of two lazily loaded parts that share a schema, runs it, and says how often it tried to compile a text. */
async function compiledTexts(name: string, manualChunks: (id: string) => string | undefined): Promise<number> {
  const src = join(dir, name, 'apps/web/src')
  mkdirSync(src, { recursive: true })
  symlinkSync(join(ROOT, 'node_modules'), join(dir, name, 'node_modules'), 'junction')
  const files: Record<string, string> = {
    'no-eval.ts': "import { config } from 'zod'\nconfig({ jitless: true })\n",
    'schemas.ts': "import { z } from 'zod'\nexport const Person = z.object({ name: z.string() })\n",
    'part.ts': "import { Person } from './schemas'\nexport const read = (v: unknown) => Person.parse(v)\n",
    'main.ts': "import './no-eval'\nimport { Person } from './schemas'\nPerson.parse({ name: 'Ada' })\nexport const part = () => import('./part')\n",
  }
  for (const [file, text] of Object.entries(files)) writeFileSync(join(src, file), text)
  const outDir = join(dir, name, 'dist')
  await build({
    root: src,
    configFile: false,
    logLevel: 'silent',
    build: { outDir, minify: false, modulePreload: false, rollupOptions: { input: join(src, 'main.ts'), preserveEntrySignatures: 'strict', output: { manualChunks, entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs' } } },
  })
  const run = join(dir, name, 'run.mjs')
  writeFileSync(run, [
    'let texts = 0',
    'globalThis.Function = new Proxy(Function, { construct(target, args) { texts += 1; return new target(...args) } })',
    "const page = await import('./dist/main.mjs')",
    ";(await page.part()).read({ name: 'Ada' })",
    'console.log(texts)',
  ].join('\n'))
  const { stdout, stderr, exitCode } = Bun.spawnSync([process.execPath, run])
  expect(exitCode, stderr.toString()).toBe(0)
  return Number(stdout.toString())
}

describe('the chunk of zod and no-eval.ts', () => {
  test('holds both, on every system, and nothing else', () => {
    expect(noEvalChunk('/repo/node_modules/zod/v4/core/util.js')).toBe(NO_EVAL_CHUNK)
    expect(noEvalChunk('C:\\repo\\node_modules\\zod\\index.js')).toBe(NO_EVAL_CHUNK)
    expect(noEvalChunk('/repo/apps/web/src/no-eval.ts')).toBe(NO_EVAL_CHUNK)
    // The older half compiles nothing: it stays with the page that needs it instead of being loaded by every page
    expect(noEvalChunk('/repo/node_modules/zod/v3/types.js')).toBeUndefined()
    expect(noEvalChunk('C:\\repo\\node_modules\\zod\\v3\\helpers\\util.js')).toBeUndefined()
    expect(noEvalChunk('/repo/node_modules/zod-to-json-schema/index.js')).toBeUndefined()
    expect(noEvalChunk('/repo/packages/platform-client/src/schemas/specs.ts')).toBeUndefined()
  })

  test('a built page compiles no text, although a chunk of schemas runs before main.ts', async () => {
    // As a bundler may cut it: the schemas and what they need in a chunk that main.ts imports
    const schemasFirst = (id: string) => (/schemas\.ts$|\/node_modules\/zod\//.test(id) ? 'schemas' : undefined)
    expect(await compiledTexts('before', schemasFirst)).toBeGreaterThan(0)
    expect(await compiledTexts('after', (id) => noEvalChunk(id) ?? schemasFirst(id))).toBe(0)
  }, 60_000)
})
