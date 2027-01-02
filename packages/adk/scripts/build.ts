/**
 * Builds the command line into one file that runs in Node.js 22 without Bun and without a folder of packages beside it:
 *
 *   bun scripts/build.ts [folder]     dist/nexgile-agents.mjs, or into the folder
 */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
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

/** The descriptions of the systems are a quarter of the one file, and more with each system that gets one. Packed they are a sixth of that, and opening them all takes a few hundredths of a second. */
const systemsInside: BunPlugin = {
  name: 'the descriptions of the systems inside',
  setup(build) {
    build.onLoad({ filter: /[\\/]agent-connectors[\\/]src[\\/]catalogue[\\/]files[\\/](?!(?:all|index)\.ts$)[^\\/]+\.ts$/ }, ({ path }) => {
      const code = readFileSync(path, 'utf8')
      const inside = code.replaceAll(/JSON\.parse\(("(?:[^"\\]|\\.)*")\)/g, (_, text: string) => `JSON.parse(brotliDecompressSync(Buffer.from('${brotliCompressSync(JSON.parse(text) as string, PACKED).toString('base64')}', 'base64')).toString('utf8'))`)
      if (inside === code) throw new Error(`${path} gives its description in another way than before`)
      return { contents: `import { brotliDecompressSync } from 'node:zlib'\n${inside}`, loader: 'ts' }
    })
  },
}

/**
 * The driver of SQL Server can ask Microsoft for a token in four ways of its own, with a library that is a tenth of the one file. We ask for the token ourselves
 * (packages/agent-runtime/src/connectors/sql/sqlserver-access.ts) and give it to the driver, so none of that is ever called.
 */
const tokensAreOurs: BunPlugin = {
  name: 'the library for tokens of Microsoft stays outside',
  setup(build) {
    build.onLoad({ filter: /[\\/]tedious[\\/]lib[\\/]connection\.js$/ }, ({ path }) => {
      const code = readFileSync(path, 'utf8')
      const inside = code.replace('require("@azure/identity")', '{}')
      if (inside === code) throw new Error(`${path} takes the library for tokens in another way than before`)
      return { contents: inside, loader: 'js' }
    })
  },
}

/** What becomes one file, and how. */
export const ONE_FILE = { entrypoints: [join(HERE, 'src/cli/main.ts')], target: 'node', format: 'esm', minify: { syntax: true, whitespace: true }, plugins: [tokensAreOurs] } as const

/** The version that `nexgile-agents version` says. In the repository there is none. */
const withVersion = (version: string): BunPlugin => ({
  name: 'the version of a release',
  setup(build) {
    build.onLoad({ filter: /[\\/]adk[\\/]package\.json$/ }, ({ path }) => ({ contents: JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), version }), loader: 'json' }))
  },
})

export interface CommandOptions {
  /** Of the release that it goes into. */
  version?: string
  /** Where to write what is in the file, for the list of licences. */
  metafile?: string
}

export async function buildCommand(folder = join(HERE, 'dist'), { version, metafile }: CommandOptions = {}): Promise<string> {
  const made = await Bun.build({ ...ONE_FILE, entrypoints: [...ONE_FILE.entrypoints], outdir: folder, naming: 'nexgile-agents.mjs', metafile: metafile !== undefined, plugins: [...ONE_FILE.plugins, cedarInside, systemsInside, ...(version === undefined ? [] : [withVersion(version)])] })
  if (!made.success) throw new AggregateError(made.logs, 'The command line could not be built')
  if (metafile !== undefined) writeFileSync(metafile, JSON.stringify(made.metafile))
  const path = join(folder, 'nexgile-agents.mjs')
  // a package of npm asks for its own folder, and Bun writes down where that was here. It is nobody's business, and the file is the same on every machine without it
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll(JSON.stringify(resolve(HERE, '../..')).slice(1, -1), ''))
  chmodSync(path, 0o755)
  return path
}

if (import.meta.main) console.log(await buildCommand(process.argv[2] === undefined ? undefined : resolve(process.argv[2])))
