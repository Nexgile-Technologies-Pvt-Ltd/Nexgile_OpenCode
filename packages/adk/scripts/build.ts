/**
 * Builds the command line into one file that runs in Node.js 22 without Bun and without a folder of packages beside it:
 *
 *   bun scripts/build.ts [folder]     dist/nexgile-agents.mjs, or into the folder
 */
import { chmodSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import type { BunPlugin } from 'bun'

const HERE = resolve(import.meta.dir, '..')

/** The best quality is 15% smaller, and takes ten seconds in place of one. */
const PACKED = { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }

/** Cedar reads its engine from a file beside its code. In the one file the engine stands in the text, packed. */
const cedarInside: BunPlugin = {
  name: 'cedar inside',
  setup(build) {
    build.onLoad({ filter: /cedar-wasm[\\/]nodejs[\\/]cedar_wasm\.js$/ }, ({ path }) => {
      const engine = brotliCompressSync(readFileSync(join(dirname(path), 'cedar_wasm_bg.wasm')), PACKED).toString('base64')
      const code = readFileSync(path, 'utf8')
      const inside = code.replace(/const wasmPath = .*\n.*readFileSync\(wasmPath\);/, () => `const wasmBytes = require('node:zlib').brotliDecompressSync(Buffer.from('${engine}', 'base64'));`)
      if (inside === code) throw new Error(`${path} reads its engine in another way than before`)
      return { contents: inside, loader: 'js' }
    })
  },
}

/** What becomes one file, and how. */
export const ONE_FILE = { entrypoints: [join(HERE, 'src/cli/main.ts')], target: 'node', format: 'esm', minify: { syntax: true, whitespace: true } } as const

export async function buildCommand(folder = join(HERE, 'dist')): Promise<string> {
  const made = await Bun.build({ ...ONE_FILE, entrypoints: [...ONE_FILE.entrypoints], outdir: folder, naming: 'nexgile-agents.mjs', plugins: [cedarInside] })
  if (!made.success) throw new AggregateError(made.logs, 'The command line could not be built')
  const path = join(folder, 'nexgile-agents.mjs')
  chmodSync(path, 0o755)
  return path
}

if (import.meta.main) console.log(await buildCommand(process.argv[2] === undefined ? undefined : resolve(process.argv[2])))
