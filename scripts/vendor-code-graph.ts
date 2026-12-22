/**
 * Packs our CodeGraph engine (NxGraph, https://github.com/Nexgile-Technologies-Pvt-Ltd/CodingAgent_CodeGraph) into
 * `packages/code-graph/vendor/`, from a built checkout of that repository:
 *
 *   git -C ../CodingAgent_CodeGraph checkout main && git -C ../CodingAgent_CodeGraph pull
 *   (cd ../CodingAgent_CodeGraph && npm ci --ignore-scripts && npm run build)
 *   bun scripts/vendor-code-graph.ts ../CodingAgent_CodeGraph
 *   bun install --ignore-scripts                 # writes the new tarball into bun.lock
 *   bun test ./packages/code-graph
 *
 * The engine is a private repository and is not on the public npm registry, so an install that fetched it would need a
 * token on every developer's machine, in CI and in the image builds. The packed file in the repository needs none, and
 * bun.lock keeps its hash. What it holds: `dist` without source maps, type declarations and the security rule packs
 * (Nexgile's own security scan does not use them), and a package.json with the libraries the engine loads as a library
 * (its CLI's are left out). Of `tree-sitter-wasms`, 50 MB of grammars the engine has better builds of, only the files
 * it still loads from there are packed with it. The archive is reproducible: the same checkout gives the same bytes.
 *
 * It refuses a checkout with uncommitted changes or one whose commit is not on `origin/main`, so what ships is always
 * a commit people can read (`--allow-unpushed` for trying a change locally; never commit that file).
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const ROOT = resolve(import.meta.dir, '..')
const PACKAGE_DIR = join(ROOT, 'packages', 'code-graph')
export const ENGINE_PACKAGE = '@nexgile-technologies-pvt-ltd/nxgraph'

/** What the engine loads when it is used as a library; its other dependencies belong to its command line. */
export const LIBRARY_DEPENDENCIES = ['ignore', 'jsonc-parser', 'picomatch', 'web-tree-sitter'] as const

/** The package with the grammars the engine has no build of its own of. */
const GRAMMARS_PACKAGE = 'tree-sitter-wasms'

/** The files of `tree-sitter-wasms/out` the engine loads: those its grammar table names and its own folder lacks. */
export function borrowedGrammars(grammarTable: string, available: readonly string[], own: readonly string[]): string[] {
  return available.filter(file => file.endsWith('.wasm') && !own.includes(file) && grammarTable.includes(`'${file}'`)).sort()
}

/** Files of `dist` that ship, by their path inside the package (`/` separators). */
export function shipsInEngine(path: string): boolean {
  if (/\.(?:map|d\.ts)$/.test(path)) return false
  return !path.startsWith('dist/security/rules/') && !path.startsWith('dist/viewer/')
}

export interface TarEntry {
  path: string
  data: Uint8Array
}

/** A ustar archive with fixed times, owners and modes, so its bytes depend on the files alone. */
export function reproducibleTar(entries: readonly TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = []
  const encoder = new TextEncoder()
  for (const entry of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const header = new Uint8Array(512)
    const put = (offset: number, text: string) => header.set(encoder.encode(text), offset)
    const octal = (offset: number, length: number, value: number) => put(offset, `${value.toString(8).padStart(length - 1, '0')}\0`)
    let name = entry.path
    if (encoder.encode(name).length > 100) {
      const cut = name.lastIndexOf('/', 154)
      if (cut <= 0 || encoder.encode(name.slice(cut + 1)).length > 100) throw new Error(`The path is too long for the archive: ${name}`)
      put(345, name.slice(0, cut))
      name = name.slice(cut + 1)
    }
    put(0, name)
    octal(100, 8, 0o644)
    octal(108, 8, 0)
    octal(116, 8, 0)
    octal(124, 12, entry.data.length)
    octal(136, 12, 0)
    put(148, '        ')
    put(156, '0')
    put(257, 'ustar\x0000')
    let sum = 0
    for (const byte of header) sum += byte
    put(148, `${sum.toString(8).padStart(6, '0')}\0 `)
    chunks.push(header, entry.data)
    const rest = entry.data.length % 512
    if (rest) chunks.push(new Uint8Array(512 - rest))
  }
  chunks.push(new Uint8Array(1024))
  return Buffer.concat(chunks)
}

interface EnginePackageJson {
  name: string
  version: string
  description?: string
  license?: string
  repository?: unknown
  main?: string
  dependencies?: Record<string, string>
}

/** The engine's package.json as it ships: a library, with no scripts, no command and no registry of its own. */
export function libraryManifest(pkg: EnginePackageJson): Record<string, unknown> {
  const dependencies: Record<string, string> = {}
  for (const name of LIBRARY_DEPENDENCIES) {
    const range = pkg.dependencies?.[name]
    if (!range) throw new Error(`The engine no longer depends on ${name}: update LIBRARY_DEPENDENCIES`)
    dependencies[name] = range
  }
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    license: pkg.license,
    repository: pkg.repository,
    main: pkg.main,
    dependencies,
  }
}

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args[0]} failed in ${cwd}: ${run.stderr.trim()}`)
  return run.stdout.trim()
}

function main(argv: string[]): void {
  const allowUnpushed = argv.includes('--allow-unpushed')
  const source = argv.find(arg => !arg.startsWith('--'))
  if (!source) throw new Error('Usage: bun scripts/vendor-code-graph.ts <built CodingAgent_CodeGraph checkout> [--allow-unpushed]')
  const checkout = resolve(source)
  const pkg = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')) as EnginePackageJson
  if (pkg.name !== ENGINE_PACKAGE) throw new Error(`${checkout} is not a checkout of ${ENGINE_PACKAGE}`)
  const entryFile = join(checkout, 'dist', 'index.js')
  if (!existsSync(entryFile)) throw new Error(`Build the engine first: npm ci --ignore-scripts && npm run build (in ${checkout})`)

  const commit = git(checkout, 'rev-parse', 'HEAD')
  if (!allowUnpushed) {
    if (git(checkout, 'status', '--porcelain', '--untracked-files=no')) throw new Error(`${checkout} has uncommitted changes`)
    git(checkout, 'fetch', '--quiet', 'origin', 'main')
    const onMain = spawnSync('git', ['-C', checkout, 'merge-base', '--is-ancestor', commit, 'origin/main']).status === 0
    if (!onMain) throw new Error(`Commit ${commit.slice(0, 12)} is not on origin/main of the engine's repository`)
    const committedAt = Number(git(checkout, 'show', '-s', '--format=%ct', commit)) * 1000
    if (statSync(entryFile).mtimeMs < committedAt) throw new Error('dist is older than the commit: run npm run build again')
  }

  const files = (readdirSync(join(checkout, 'dist'), { recursive: true }) as string[])
    .map(path => `dist/${path.replaceAll('\\', '/')}`)
    .filter(path => statSync(join(checkout, path)).isFile() && shipsInEngine(path))
  const entries: TarEntry[] = files.map(path => ({ path: `package/${path}`, data: readFileSync(join(checkout, path)) }))
  entries.push({ path: 'package/LICENSE', data: readFileSync(join(checkout, 'LICENSE')) })
  entries.push({ path: 'package/package.json', data: Buffer.from(`${JSON.stringify(libraryManifest(pkg), null, 2)}\n`) })

  // Where the engine's own require finds them, so its code runs unchanged
  const grammars = join(checkout, 'node_modules', GRAMMARS_PACKAGE)
  const borrowed = borrowedGrammars(
    readFileSync(join(checkout, 'dist', 'extraction', 'grammars.js'), 'utf8'),
    readdirSync(join(grammars, 'out')),
    readdirSync(join(checkout, 'dist', 'extraction', 'wasm')),
  )
  for (const file of ['package.json', 'LICENSE', ...borrowed.map(name => `out/${name}`)]) {
    entries.push({ path: `package/node_modules/${GRAMMARS_PACKAGE}/${file}`, data: readFileSync(join(grammars, file)) })
  }

  const archive = gzipSync(reproducibleTar(entries), { level: 9 })
  // gzip's header names the operating system it ran on (byte 9): fixed, so every machine writes the same file
  archive[9] = 255
  const sha256 = createHash('sha256').update(archive).digest('hex')
  const extractionVersion = Number(/EXTRACTION_VERSION = (\d+)/.exec(readFileSync(join(checkout, 'dist', 'extraction', 'extraction-version.js'), 'utf8'))?.[1])
  if (!Number.isInteger(extractionVersion)) throw new Error('No EXTRACTION_VERSION in the built engine')

  const vendor = join(PACKAGE_DIR, 'vendor')
  // The content's hash is in the name: Bun takes a file of the same name for the one it installed before
  const fileName = `nxgraph-${pkg.version}-${commit.slice(0, 12)}-${sha256.slice(0, 8)}.tgz`
  for (const old of readdirSync(vendor)) if (old.endsWith('.tgz') && old !== fileName) rmSync(join(vendor, old))
  writeFileSync(join(vendor, fileName), archive)
  writeFileSync(join(PACKAGE_DIR, 'src', 'engine.json'), `${JSON.stringify({
    package: ENGINE_PACKAGE,
    version: pkg.version,
    commit,
    extractionVersion,
    file: `vendor/${fileName}`,
    sha256,
    bytes: archive.length,
  }, null, 2)}\n`)

  const manifestPath = join(PACKAGE_DIR, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { optionalDependencies: Record<string, string> }
  manifest.optionalDependencies[ENGINE_PACKAGE] = `file:./vendor/${fileName}`
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`${fileName}: ${entries.length} files, ${(archive.length / 1024 / 1024).toFixed(1)} MiB, sha256 ${sha256}`)
  console.log('Next: bun install --ignore-scripts, then bun test ./packages/code-graph')
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
