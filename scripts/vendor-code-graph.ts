/**
 * Takes a version of our CodeGraph engine (NxGraph, https://github.com/Nexgile-Technologies-Pvt-Ltd/CodingAgent_CodeGraph)
 * into `packages/code-graph/vendor/`. Builds that ship the app take the newest one by themselves
 * (`bun run code-graph:latest`, scripts/build/newest-code-graph.ts, which also installs and tests it); this script is
 * the part that fetches and packs, for a version chosen by hand:
 *
 *   bun scripts/vendor-code-graph.ts           # the newest published version
 *   bun scripts/vendor-code-graph.ts 2.13.2    # this version
 *   bun install --ignore-scripts               # writes the new file into bun.lock
 *   bun test ./packages/code-graph
 *
 * The versions are published to GitHub Packages, which asks for a token with the `read:packages` scope: `NODE_AUTH_TOKEN`,
 * or the GitHub CLI's own (`gh auth refresh -h github.com -s read:packages` gives it the scope).
 *
 * The packed file is in the repository because an install that fetched the engine from GitHub Packages would need that
 * token on every developer's machine and in every CI job. The file in the repository needs none, and bun.lock keeps its
 * hash. What it holds: `dist` without source maps, type declarations and the security rule packs (Nexgile's own security
 * scan does not use them), and a package.json without the libraries of the engine's command line. Of `tree-sitter-wasms`,
 * 50 MB of grammars the engine has better builds of, only the files it still loads from there are packed with it. The
 * archive is reproducible: the same version gives the same bytes.
 *
 * To try a change of the engine before it is published, pack a built checkout of its repository:
 *
 *   (cd ../CodingAgent_CodeGraph && npm ci --ignore-scripts && npm run build)
 *   bun scripts/vendor-code-graph.ts --checkout ../CodingAgent_CodeGraph
 *
 * It refuses a checkout with uncommitted changes or one whose commit is not on `origin/main`, so what ships is always
 * something people can read (`--allow-unpushed` for trying a change locally; never commit that file).
 */
import { createHash } from 'node:crypto'
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'

export const ROOT = resolve(import.meta.dir, '..')
export const ENGINE_PACKAGE = '@nexgile-technologies-pvt-ltd/nxgraph'

/** The package with the grammars the engine has no build of its own of. */
const GRAMMARS_PACKAGE = 'tree-sitter-wasms'
/** The version of it the engine's own lockfile has, so a published engine gets the grammars it was tested with. */
const GRAMMARS_VERSION = '0.1.13'

/**
 * The dependencies of the engine that only its command line loads. Everything else it depends on ships, so a version
 * with a new library works without a change here.
 */
const COMMAND_LINE_DEPENDENCIES: readonly string[] = ['@clack/prompts', 'commander', 'fast-string-width', 'fast-wrap-ansi', 'sisteransi', GRAMMARS_PACKAGE]

export const GITHUB_PACKAGES = 'https://npm.pkg.github.com'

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
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    license: pkg.license,
    repository: pkg.repository,
    main: pkg.main,
    dependencies: Object.fromEntries(Object.entries(pkg.dependencies ?? {}).filter(([name]) => !COMMAND_LINE_DEPENDENCIES.includes(name))),
  }
}

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args[0]} failed in ${cwd}: ${run.stderr.trim()}`)
  return run.stdout.trim()
}

/** A built engine on disk, and the folder of `tree-sitter-wasms` it was built with. */
export interface EngineSource {
  dir: string
  grammars: string
  commit: string | null
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

/** A built checkout of the engine's repository. */
function engineFromCheckout(checkout: string, allowUnpushed: boolean): EngineSource {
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
  return { dir: checkout, grammars: join(checkout, 'node_modules', GRAMMARS_PACKAGE), commit }
}

export interface PublishedVersion {
  version: string
  /** The commit it was published from, where the registry has it. */
  commit: string | null
}

const TOKEN_HELP = 'it needs a GitHub token that may read the package: gh auth refresh -h github.com -s read:packages, or NODE_AUTH_TOKEN (docs/cloud/code-graph.md, "Updating the engine")'

/** `NODE_AUTH_TOKEN`, else the token of the GitHub CLI where a person is signed in to it. */
export function packagesToken(env: Record<string, string | undefined> = process.env): string | null {
  const given = env.NODE_AUTH_TOKEN?.trim()
  if (given) return given
  const run = spawnSync('gh', ['auth', 'token', '--hostname', 'github.com'], { encoding: 'utf8', env: env as NodeJS.ProcessEnv, timeout: 10_000 })
  return (run.status === 0 && run.stdout.trim()) || null
}

/** The version `wanted` ('latest' for the newest) as the registry has it. */
export async function publishedVersion(wanted: string, token: string | null, registry = GITHUB_PACKAGES): Promise<PublishedVersion> {
  if (!token) throw new Error(`No token for GitHub Packages: ${TOKEN_HELP}`)
  const response = await fetch(`${registry}/${ENGINE_PACKAGE.replace('/', '%2f')}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  })
  // GitHub also answers 404 for a package the token may not see
  if ([401, 403, 404].includes(response.status)) throw new Error(`GitHub Packages answered ${response.status} for ${ENGINE_PACKAGE}: ${TOKEN_HELP}`)
  if (!response.ok) throw new Error(`GitHub Packages answered ${response.status} for ${ENGINE_PACKAGE}`)
  const found = await response.json() as { 'dist-tags'?: Record<string, string>; versions?: Record<string, { gitHead?: unknown }> }
  const version = wanted === 'latest' ? found['dist-tags']?.latest : wanted
  const entry = version ? found.versions?.[version] : undefined
  if (!version || !entry) throw new Error(`${ENGINE_PACKAGE} has no published version ${wanted}`)
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`Not a version: ${version}`)
  return { version, commit: typeof entry.gitHead === 'string' && /^[0-9a-f]{40}$/.test(entry.gitHead) ? entry.gitHead : null }
}

/** `bun install` in `cwd` without running any package's scripts. */
export async function bunInstall(cwd: string, args: string[] = [], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  try {
    await promisify(execFile)(process.execPath, ['install', '--ignore-scripts', ...args], { cwd, env, timeout: 10 * 60_000, maxBuffer: 64 * 1024 * 1024 })
  } catch (error) {
    throw new Error(`bun install failed: ${(error as { stderr?: string }).stderr?.trim() || String(error)}`)
  }
}

/** Installs a published version into `folder`, an empty one. */
async function engineFromRegistry(published: PublishedVersion, folder: string, token: string, registry: string): Promise<EngineSource> {
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ private: true, dependencies: { [ENGINE_PACKAGE]: published.version, [GRAMMARS_PACKAGE]: GRAMMARS_VERSION } }))
  // The token stays in the environment: the file only names the variable
  writeFileSync(join(folder, '.npmrc'), `${ENGINE_PACKAGE.split('/')[0]}:registry=${registry}\n${registry.replace(/^https?:/, '')}/:_authToken=\${NODE_AUTH_TOKEN}\n`)
  await bunInstall(folder, ['--linker=hoisted'], { ...process.env, NODE_AUTH_TOKEN: token })
  const dir = join(folder, 'node_modules', ENGINE_PACKAGE)
  // Inside the engine when it asks for a version GRAMMARS_VERSION does not satisfy
  const own = join(dir, 'node_modules', GRAMMARS_PACKAGE)
  return { dir, grammars: existsSync(own) ? own : join(folder, 'node_modules', GRAMMARS_PACKAGE), commit: published.commit }
}

export interface PackedEngine {
  version: string
  commit: string | null
  extractionVersion: number
  files: number
  archive: Uint8Array
}

export function packEngine({ dir, grammars, commit }: EngineSource): PackedEngine {
  const pkg = readJson<EnginePackageJson>(join(dir, 'package.json'))
  if (pkg.name !== ENGINE_PACKAGE) throw new Error(`${dir} does not hold ${ENGINE_PACKAGE}`)

  const files = (readdirSync(join(dir, 'dist'), { recursive: true }) as string[])
    .map(path => `dist/${path.replaceAll('\\', '/')}`)
    .filter(path => statSync(join(dir, path)).isFile() && shipsInEngine(path))
  const entries: TarEntry[] = files.map(path => ({ path: `package/${path}`, data: readFileSync(join(dir, path)) }))
  entries.push({ path: 'package/LICENSE', data: readFileSync(join(dir, 'LICENSE')) })
  entries.push({ path: 'package/package.json', data: Buffer.from(`${JSON.stringify(libraryManifest(pkg), null, 2)}\n`) })

  // Where the engine's own require finds them, so its code runs unchanged
  const borrowed = borrowedGrammars(
    readFileSync(join(dir, 'dist', 'extraction', 'grammars.js'), 'utf8'),
    readdirSync(join(grammars, 'out')),
    readdirSync(join(dir, 'dist', 'extraction', 'wasm')),
  )
  for (const file of ['package.json', 'LICENSE', ...borrowed.map(name => `out/${name}`)]) {
    entries.push({ path: `package/node_modules/${GRAMMARS_PACKAGE}/${file}`, data: readFileSync(join(grammars, file)) })
  }

  const archive = gzipSync(reproducibleTar(entries), { level: 9 })
  // gzip's header names the operating system it ran on (byte 9): fixed, so every machine writes the same file
  archive[9] = 255
  const extractionVersion = Number(/EXTRACTION_VERSION = (\d+)/.exec(readFileSync(join(dir, 'dist', 'extraction', 'extraction-version.js'), 'utf8'))?.[1])
  if (!Number.isInteger(extractionVersion)) throw new Error('No EXTRACTION_VERSION in the built engine')
  return { version: pkg.version, commit, extractionVersion, files: entries.length, archive }
}

export const engineFile = (root: string) => join(root, 'packages', 'code-graph', 'src', 'engine.json')

/** The version `root`'s packages/code-graph holds. */
export function heldVersion(root = ROOT): string {
  return readJson<{ version: string }>(engineFile(root)).version
}

/** Whether a version is newer than the one `root` holds. */
export function isNewer(version: string, root = ROOT): boolean {
  return Bun.semver.order(version, heldVersion(root)) > 0
}

/** Puts the archive in place of the one before, and its name into engine.json and package.json. */
function writeEngine(engine: PackedEngine, root = ROOT): void {
  const sha256 = createHash('sha256').update(engine.archive).digest('hex')
  const packageDir = join(root, 'packages', 'code-graph')
  const vendor = join(packageDir, 'vendor')
  // The content's hash is in the name: Bun takes a file of the same name for the one it installed before
  const fileName = `nxgraph-${engine.version}-${sha256.slice(0, 8)}.tgz`
  for (const old of readdirSync(vendor)) if (old.endsWith('.tgz') && old !== fileName) rmSync(join(vendor, old))
  writeFileSync(join(vendor, fileName), engine.archive)
  writeFileSync(engineFile(root), `${JSON.stringify({
    package: ENGINE_PACKAGE,
    version: engine.version,
    commit: engine.commit,
    extractionVersion: engine.extractionVersion,
    file: `vendor/${fileName}`,
    sha256,
    bytes: engine.archive.length,
  }, null, 2)}\n`)

  const manifestPath = join(packageDir, 'package.json')
  const manifest = readJson<{ optionalDependencies: Record<string, string> }>(manifestPath)
  manifest.optionalDependencies[ENGINE_PACKAGE] = `file:./vendor/${fileName}`
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`${fileName}: ${engine.files} files, ${(engine.archive.length / 1024 / 1024).toFixed(1)} MiB, sha256 ${sha256}`)
}

/** Fetches a published version and puts it in place of the one `root` holds. */
export async function takeEngine(published: PublishedVersion, token: string, registry = GITHUB_PACKAGES, root = ROOT): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'nxgraph-'))
  try {
    writeEngine(packEngine(await engineFromRegistry(published, folder, token, registry)), root)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const NEXT = 'Next: bun install --ignore-scripts, then bun test ./packages/code-graph'

async function main(argv: string[]): Promise<void> {
  const [target] = argv.filter(arg => !arg.startsWith('--'))
  if (argv.includes('--checkout')) {
    if (!target) throw new Error('Usage: bun scripts/vendor-code-graph.ts --checkout <built CodingAgent_CodeGraph checkout> [--allow-unpushed]')
    writeEngine(packEngine(engineFromCheckout(resolve(target), argv.includes('--allow-unpushed'))))
    console.log(NEXT)
    return
  }
  const token = packagesToken()
  const published = await publishedVersion(target ?? 'latest', token)
  // Asked for by its number, an older version is taken too: the way back from one that does not work
  if (!target && !isNewer(published.version)) {
    console.log(`nxgraph ${heldVersion()} is already here; the newest published version is ${published.version}`)
    return
  }
  await takeEngine(published, token!)
  console.log(NEXT)
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
