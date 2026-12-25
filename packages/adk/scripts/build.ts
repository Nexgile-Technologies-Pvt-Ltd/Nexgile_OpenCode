/**
 * Builds the command line into one file that runs in Node.js 22 without Bun and without a folder of packages beside it:
 *
 *   bun scripts/build.ts [folder]     dist/nexgile-agents.mjs, or into the folder
 */
import { chmodSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HERE = resolve(import.meta.dir, '..')

export async function buildCommand(folder = join(HERE, 'dist')): Promise<string> {
  const made = await Bun.build({ entrypoints: [join(HERE, 'src/cli/main.ts')], outdir: folder, naming: 'nexgile-agents.mjs', target: 'node', format: 'esm', minify: { syntax: true, whitespace: true } })
  if (!made.success) throw new AggregateError(made.logs, 'The command line could not be built')
  const path = join(folder, 'nexgile-agents.mjs')
  chmodSync(path, 0o755)
  return path
}

if (import.meta.main) console.log(await buildCommand(process.argv[2] === undefined ? undefined : resolve(process.argv[2])))
