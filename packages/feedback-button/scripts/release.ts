/**
 * `bun run release` (in packages/feedback-button): builds the files of the version in package.json into
 * `released/<version>/` and writes their integrity hashes and the hash of the sources into `released/versions.json`.
 *
 * What is released stays as it is for ever: customers' pages name a version and its hash. So a version that is on `main` is not
 * built again; raise the version first. `--again` builds the newest one again while it is still being made: it asks git
 * whether `origin/main` has it.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { LANGUAGES } from '../src/language.ts'
import { buttonFile, integrityOf, sourceHash, type Release } from '../src/release.ts'

const ROOT = join(import.meta.dir, '..')
const LIST = join(ROOT, 'released', 'versions.json')
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
const isAgain = process.argv.includes('--again')

const versions = (existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : []) as Release[]
if (versions.some((release) => release.version === version) && !isAgain) {
  console.error(`${version} is released already, and pages use it. Raise "version" in package.json (or --again, while it is not on main yet).`)
  process.exit(1)
}
if (isAgain && Bun.spawnSync(['git', 'ls-tree', 'origin/main', '--', `released/${version}/`], { cwd: ROOT }).stdout.length > 0) {
  console.error(`${version} is on main: pages may use it already. Raise "version" in package.json.`)
  process.exit(1)
}

async function bundle(contents: string, target: string, define: Record<string, string> = {}): Promise<Uint8Array> {
  const result = await build({ stdin: { contents, resolveDir: join(ROOT, 'src') }, bundle: true, minify: true, format: 'iife', target, define, charset: 'utf8', legalComments: 'none', write: false, tsconfigRaw: {} })
  return result.outputFiles[0]!.contents
}

const built = new Map<string, Uint8Array>()
const integrity: Record<string, string> = {}
const add = (name: string, file: Uint8Array) => {
  built.set(`${name}-${version}.js`, file)
  integrity[name] = integrityOf(file)
}
add('window', await bundle(`import './window.ts'`, 'es2020'))
for (const language of LANGUAGES.filter((one) => one !== 'en')) {
  add(`words-${language}`, await bundle(`import { ${language} } from './words.ts'; window.NexgileFeedback && (NexgileFeedback.words.${language} = ${language})`, 'es2020'))
}
// last: it holds the hashes of all others
built.set(buttonFile(version), await bundle(`import './button.ts'`, 'es2015', { __VERSION__: JSON.stringify(version), __INTEGRITY__: JSON.stringify(integrity) }))

const folder = join(ROOT, 'released', version)
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder, { recursive: true })
for (const [name, file] of built) writeFileSync(join(folder, name), file)
const release: Release = { version, files: Object.fromEntries([...built].map(([name, file]) => [name, integrityOf(file)])), source: sourceHash(ROOT) }
writeFileSync(LIST, `${JSON.stringify([...versions.filter((other) => other.version !== version), release], null, 2)}\n`)
for (const [name, file] of built) console.log(`${name}: ${file.length} bytes, ${gzipSync(file, { level: 9 }).length} compressed`)
