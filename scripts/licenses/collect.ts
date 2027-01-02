/**
 * Third-party licence lists: the packaged desktop app (DSK-14, #441) and the cloud deployables (OPS-14, #475).
 *
 *   bun scripts/licenses/collect.ts --entry apps/electron [--out apps/electron/dist/licenses] [--check]
 *                                    [--require-approved] [--staged] [--platform <p>] [--arch <a>]
 *
 * Reads what the build put into the app and writes, into `--out`:
 *   LICENSE, NOTICE, TRADEMARK.md       the repository's own files
 *   THIRD_PARTY_LICENSES.txt            every package and program the app includes, with its licence texts
 *   LICENSE.electron.txt                Electron's licence (node_modules/electron/dist/LICENSE)
 *   LICENSES.chromium.html              Chromium's licences (node_modules/electron/dist/LICENSES.chromium.html)
 * and `<entry>/dist/meta/desktop-packages.json` (`[{ name, version, source }]`, sorted), the shipped
 * package list that `scripts/release/check-notices.ts` and DSK-16's dependency audit read.
 *
 * What the app includes comes from the build itself, never from a hand-kept list:
 *   - the metafiles in `<entry>/dist/meta/` (esbuild's for main, the preloads and the helper bundles,
 *     `apps/electron/vite-plugins/bundled-modules.ts` for the renderer, and `copied-*.json` for package
 *     files the build copies as they are);
 *   - every package that `electron-builder.yml` ships through `files` or `extraResources` (parsed);
 *   - the artifact kit's components (`packages/agent-resources/resources/artifact-kit/manifest.json`);
 *   - downloaded programs (Bun, uv, ripgrep), and what a package carries inside without its licence text (the libraries
 *     compiled into tesseract.js-core), from `scripts/licenses/binaries.json`, with their licence
 *     texts checked in under `scripts/licenses/texts/`, and Electron itself.
 *
 * `--check` applies `scripts/licenses/policy.json` (AGPL, SSPL and unknown licences fail unless the
 * policy has an exception with a reason) and exits 1, naming the package and the chain that pulls it in.
 * `--require-approved` (release builds) also fails on an exception the owner has not approved yet.
 * Without `--out`, `--check` only checks and writes nothing.
 *
 * The cloud entries (OPS-14, #475): `--entry apps/platform-api`, `apps/cloud-runner`, `apps/web`, `apps/relay` (SRC-10), `apps/own-machine` (MCH-9),
 * `apps/terminal` (CLI-1), `apps/agent-runtime` and `apps/agent-console` (AFD-2).
 *
 *   bun scripts/licenses/collect.ts --entry apps/web --entry apps/platform-api --entry apps/cloud-runner --entry apps/relay --entry apps/own-machine --entry apps/terminal --entry apps/agent-runtime --entry apps/agent-console --entry sdks/python --check
 *   bun scripts/licenses/collect.ts --entry apps/platform-api --out /licenses     (infra/Dockerfile.api)
 *
 * An image's list is the production dependency tree of what its Dockerfile installs (CLOUD_ENTRIES); `--out` writes
 * LICENSE, NOTICE, TRADEMARK.md and THIRD_PARTY_LICENSES.txt, which the image copies to /usr/share/doc/nexgile/.
 * The web app's list is its bundle's packages: apps/web/vite-plugins/third-party-licenses.ts writes it into the build
 * output during `vite build`; `--check` alone walks apps/web's tree, so `bun run licenses:check` needs no build.
 * `--entry sdks/python` (ADK-5) has no list: the kit for Python needs no other package, and python-kit.ts keeps it so.
 * `productionDependencies()` is the same walk for OPS-05's dependency audit (scripts/security/audit-deployables.ts).
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PYTHON_KIT, pythonKitProblems } from './python-kit'
import { evaluateLicence, licenceFromPackageJson, type LicencePolicy, type LicencePolicyException, type LicenceVerdict } from './spdx'

export interface LicenceEntry {
  name: string
  version: string
  licence: string
  texts: { file: string; text: string }[]
  source: 'bundle' | 'resource' | 'binary'
  /** The installed folder (relative to the repository root) or the download page, shown in the list */
  origin?: string
  /** One line shown under the licence (why a package is listed, where else its notices are) */
  note?: string
}

// From the module's URL, not Bun's `import.meta.dir`: the web app's Vite build (Node) loads this file too
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** Where the build writes its metafiles, relative to the entry app folder */
export const META_DIR = join('dist', 'meta')
export const DESKTOP_PACKAGES_FILE = 'desktop-packages.json'
export const THIRD_PARTY_FILE = 'THIRD_PARTY_LICENSES.txt'
/** The six files every installer carries in its `licenses` folder */
export const NOTICE_FILES = ['LICENSE', 'NOTICE', 'TRADEMARK.md', THIRD_PARTY_FILE, 'LICENSE.electron.txt', 'LICENSES.chromium.html'] as const

const SECTION_RULE = '='.repeat(80)
const TEXT_RULE = '-'.repeat(80)
/** Licence and notice files read from a package folder, besides a `SEE LICENSE IN <file>` target */
const LICENCE_FILE = /^(?:(?:UN)?LICEN[CS]E|COPYING|COPYRIGHT|NOTICE|THIRD[-_ ]?PARTY[-_ ]?NOTICES?(?:[-_ ]?TEXT)?)(?:[.\-_ ].*)?$/i
const MAX_TEXT_BYTES = 1024 * 1024
const SOURCE_LABELS: Record<LicenceEntry['source'], string> = {
  bundle: 'bundled into the app',
  resource: 'shipped as files of the app',
  binary: 'a program shipped with the app',
}

/**
 * js-yaml, loaded when the desktop entry reads electron-builder.yml: the image builds run this script for the cloud
 * entries (infra/Dockerfile.api, infra/Dockerfile.runner) next to a production install, which has no js-yaml.
 */
function loadYaml(text: string): unknown {
  const yaml = createRequire(import.meta.url)('js-yaml') as { load: (text: string) => unknown }
  return yaml.load(text)
}

function readText(path: string): string | null {
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > MAX_TEXT_BYTES) return null
  const bytes = readFileSync(path)
  if (bytes.includes(0)) return null
  return bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '')
}

function toPosix(path: string): string {
  return path.replace(/\\/g, '/')
}

function repoRelative(root: string, path: string): string {
  const rel = toPosix(relative(root, path))
  return rel.startsWith('..') ? toPosix(path) : rel
}

// ---------------------------------------------------------------------------------------------
// Metafiles
// ---------------------------------------------------------------------------------------------

/** The metafiles of a build: every `*.json` in the meta folder except `desktop-packages.json`, sorted. */
export function metafilesIn(metaDir: string): string[] {
  if (!existsSync(metaDir)) return []
  return readdirSync(metaDir)
    .filter(file => file.endsWith('.json') && file !== DESKTOP_PACKAGES_FILE)
    .sort()
    .map(file => join(metaDir, file))
}

/** The input paths of one metafile (esbuild's, Bun's or ours: an object with `inputs`). */
export function metafileInputs(metaFile: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(metaFile, 'utf8'))
  } catch (error) {
    throw new Error(`${metaFile} is not a readable metafile: ${(error as Error).message}`)
  }
  const inputs = (parsed as { inputs?: unknown })?.inputs
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw new Error(`${metaFile} has no "inputs" object (not an esbuild metafile)`)
  return Object.keys(inputs)
}

/**
 * The package an input file belongs to: the folder after the last `node_modules/` (two segments for a
 * scope). Handles Windows separators, Bun's isolated `.bun/<name>@<version>/node_modules/` layout,
 * Rollup's `\0` virtual-module prefix and `?query` suffixes. Null for the app's own files.
 */
export function packagePathOf(input: string): { prefix: string; name: string } | null {
  const path = toPosix(input).replace(/^\0+/, '').replace(/[?#].*$/, '')
  const at = path.lastIndexOf('/node_modules/')
  const start = at >= 0 ? at + '/node_modules/'.length : path.startsWith('node_modules/') ? 'node_modules/'.length : -1
  if (start < 0) return null
  const segments = path.slice(start).split('/')
  const first = segments[0]
  if (!first || first.startsWith('.')) return null
  const name = first.startsWith('@') ? (segments[1] ? `${first}/${segments[1]}` : null) : first
  if (!name) return null
  return { prefix: path.slice(0, start) + name, name }
}

function isPackageDir(dir: string): boolean {
  return existsSync(join(dir, 'package.json'))
}

/** A folder that is not inside any node_modules is the repository's own code (a workspace package). */
function isFirstParty(root: string, dir: string): boolean {
  return !toPosix(relative(root, dir)).split('/').includes('node_modules')
}

/**
 * Installed package folders named by the metafiles, mapped to their package names. Paths are resolved
 * against the repository root (esbuild and Vite runs) and against `bases` (a build run from an app or
 * package folder writes `../../node_modules/...`). Workspace packages are left out: they are Nexgile
 * Code itself, covered by LICENSE and NOTICE. Throws when a metafile names a package that is not installed.
 */
export function packageDirsFromMetafiles(metaFiles: string[], root: string, bases: string[] = []): Map<string, string> {
  const dirs = new Map<string, string>()
  const resolved = new Map<string, string | null>()
  for (const metaFile of metaFiles) {
    for (const input of metafileInputs(metaFile)) {
      const found = packagePathOf(input)
      if (!found) continue
      const key = `${found.prefix}\n${dirname(metaFile)}`
      let dir = resolved.get(key)
      if (dir === undefined) {
        const prefix = found.prefix
        const candidates = isAbsolute(prefix) || /^[A-Za-z]:\//.test(prefix)
          ? [prefix]
          : [resolve(root, prefix.replace(/^(?:\.\.?\/)+/, '')), ...bases.map(base => resolve(base, prefix)), resolve(root, prefix)]
        const hit = candidates.find(isPackageDir)
        dir = hit ? realpathSync(hit) : null
        resolved.set(key, dir)
      }
      if (dir === null) throw new Error(`${basename(metaFile)} names ${found.name} (${input}), but no installed package was found for it: run bun install and build again`)
      if (isFirstParty(root, dir)) continue
      if (!dirs.has(dir)) dirs.set(dir, readPackageJson(dir).name ?? found.name)
    }
  }
  return dirs
}

/** The names of the packages whose files are in the metafiles' bundles. */
export function packagesFromMetafiles(metaFiles: string[], root: string): Set<string> {
  return new Set(packageDirsFromMetafiles(metaFiles, root).values())
}

/** Writes a metafile for package files a build copies as they are (`copied-<name>.json`), in esbuild's shape. */
export function writeCopiedFilesMeta(metaFile: string, root: string, files: string[]): void {
  const inputs: Record<string, { bytes: number }> = {}
  for (const file of files) inputs[repoRelative(root, realpathSync(file))] = { bytes: statSync(file).size }
  mkdirSync(dirname(metaFile), { recursive: true })
  writeFileSync(metaFile, JSON.stringify({ inputs }, null, 2) + '\n')
}

// ---------------------------------------------------------------------------------------------
// Packages and their licences
// ---------------------------------------------------------------------------------------------

interface PackageJson {
  name?: string
  version?: string
  license?: unknown
  licenses?: unknown
  workspaces?: string[] | { packages?: string[] }
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}

function readPackageJson(dir: string): PackageJson {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as PackageJson
}

/** The name and version a package folder declares. */
export function packageIdentity(dir: string): { name: string; version: string } {
  const pkg = readPackageJson(dir)
  return { name: pkg.name ?? basename(dir), version: pkg.version ?? '0.0.0' }
}

/** The "License" section of a Markdown README: from its heading to the next heading of the same or a higher level. */
export function readmeLicenceSection(readme: string): string | null {
  const lines = readme.split('\n')
  const start = lines.findIndex(line => /^#{1,6}\s+licen[cs]e\b/i.test(line.trim()))
  if (start < 0) return null
  const level = /^(#+)/.exec(lines[start]!.trim())![1]!.length
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const heading = /^(#+)\s/.exec(lines[i]!.trim())
    if (heading && heading[1]!.length <= level) {
      end = i
      break
    }
  }
  const text = lines.slice(start, end).join('\n').trim()
  return text.split('\n').length > 1 ? text : null
}

/** A package's licence: its `license` field and its LICENSE*, LICENCE*, COPYING* and NOTICE* files. */
export function readPackageLicence(dir: string): LicenceEntry {
  const pkg = readPackageJson(dir)
  const licence = licenceFromPackageJson(pkg)
  const texts: LicenceEntry['texts'] = []
  const seen = new Set<string>()
  const see = /^SEE LICEN[CS]E IN (.+)$/i.exec(licence)
  if (see) {
    const file = see[1]!.trim()
    const path = resolve(dir, file)
    // The named file must be inside the package: a value such as "../../etc/passwd" reads nothing
    if (!relative(dir, path).startsWith('..') && existsSync(path)) {
      const text = readText(path)
      if (text) {
        texts.push({ file: toPosix(relative(dir, path)), text })
        seen.add(basename(path).toLowerCase())
      }
    }
  }
  const files = readdirSync(dir, { withFileTypes: true })
    .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && LICENCE_FILE.test(entry.name))
    .map(entry => entry.name)
    .sort()
  for (const file of files) {
    if (seen.has(file.toLowerCase())) continue
    const text = readText(join(dir, file))
    if (text) texts.push({ file, text })
  }
  if (!texts.length) {
    // No licence file: some packages state their licence in a "License" section of the README
    const readme = readdirSync(dir).filter(file => /^readme(?:\.(?:md|markdown|txt))?$/i.test(file)).sort()[0]
    const section = readme ? readmeLicenceSection(readText(join(dir, readme)) ?? '') : null
    if (section) texts.push({ file: `${readme} (licence section)`, text: section })
  }
  return { name: pkg.name ?? basename(dir), version: pkg.version ?? '0.0.0', licence, texts, source: 'bundle' }
}

/** Every package folder in `dir`: the folder itself when it is one, a scope's packages, and nested node_modules. */
export function packageDirsIn(dir: string): string[] {
  const found: string[] = []
  const walk = (current: string, depth: number) => {
    if (depth > 12) return
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const child = join(current, entry.name)
      if (entry.name === 'node_modules') {
        for (const name of readdirSync(child)) {
          if (name.startsWith('.')) continue
          const pkgDir = join(child, name)
          if (name.startsWith('@')) {
            for (const scoped of readdirSync(pkgDir)) {
              if (isPackageDir(join(pkgDir, scoped))) found.push(join(pkgDir, scoped))
            }
          } else if (isPackageDir(pkgDir)) {
            found.push(pkgDir)
          }
        }
      }
      walk(child, depth + 1)
    }
  }
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
  if (isPackageDir(dir) && /(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+$/.test(toPosix(dir))) found.push(dir)
  else if (basename(dir).startsWith('@') && basename(dirname(dir)) === 'node_modules') {
    for (const scoped of readdirSync(dir)) if (isPackageDir(join(dir, scoped))) found.push(join(dir, scoped))
  }
  walk(dir, 0)
  return [...new Set(found.map(path => realpathSync(path)))]
}

/** The part of a `files` pattern or `extraResources.from` before its first glob or `${macro}`. */
export function staticPrefix(pattern: string): string {
  const segments = toPosix(pattern).split('/')
  const stop = segments.findIndex(segment => /[*?{}[\]!]|\$\{/.test(segment))
  return (stop < 0 ? segments : segments.slice(0, stop)).join('/')
}

/**
 * The packages electron-builder.yml ships through `files` and `extraResources` (top level, mac, win
 * and linux). `from` paths are read from the entry folder (where scripts/build.ts stages them) and, for
 * a build that has not been staged yet, from the repository's node_modules. `missing` lists sources
 * that exist in neither place.
 */
export function builderPackageDirs(entryDir: string, root: string): { dirs: string[]; missing: string[] } {
  const config = loadYaml(readFileSync(join(entryDir, 'electron-builder.yml'), 'utf8')) as Record<string, any>
  const sections = [config, config.mac, config.win, config.linux].filter(Boolean)
  const sources = new Set<string>()
  for (const section of sections) {
    for (const item of [...(section.files ?? []), ...(section.extraResources ?? [])]) {
      const pattern = typeof item === 'string' ? item : item?.from
      if (typeof pattern !== 'string' || pattern.startsWith('!')) continue
      const prefix = staticPrefix(pattern)
      if (prefix) sources.add(prefix)
    }
  }
  const dirs = new Set<string>()
  const missing: string[] = []
  for (const source of [...sources].sort()) {
    const candidates = [join(entryDir, source), ...(source.startsWith('node_modules/') ? [join(root, source)] : [])]
    const hit = candidates.find(path => existsSync(path))
    if (!hit) {
      if (source.startsWith('node_modules/')) missing.push(source)
      continue
    }
    for (const dir of packageDirsIn(hit)) if (!isFirstParty(root, dir)) dirs.add(dir)
  }
  return { dirs: [...dirs].sort(), missing }
}

interface KitManifest {
  files: Array<{ file: string; name: string; version: string; license: string; licenseFile?: string; source?: string; contains?: string[] }>
}

/** The installed folder of `name` at `version`, searching the root's and `near`'s node_modules. */
function findInstalled(root: string, name: string, version: string, near: string[] = []): string | null {
  for (const base of [...near, root]) {
    const dir = join(base, 'node_modules', name)
    if (isPackageDir(dir) && readPackageJson(dir).version === version) return realpathSync(dir)
  }
  return null
}

/**
 * The artifact kit's folder, whose manifest names its components: packages/agent-resources since FND-05
 * (#440) moved it out of apps/electron/resources. artifactKitEntries finds nothing in a folder without a
 * manifest, so this must name the kit's real place.
 */
export function artifactKitDir(root: string): string {
  return join(root, 'packages', 'agent-resources', 'resources', 'artifact-kit')
}

/**
 * The artifact kit's components (ART-09): one entry per npm package and version its manifest names,
 * with the licence text the kit ships in `licenses/`, and the packages an app module contains.
 */
export function artifactKitEntries(kitDir: string, root: string): LicenceEntry[] {
  const manifestPath = join(kitDir, 'manifest.json')
  if (!existsSync(manifestPath)) return []
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as KitManifest
  const entries = new Map<string, LicenceEntry>()
  for (const file of manifest.files) {
    const match = /^npm:((?:@[^@/]+\/)?[^@/]+)@([^/]+)\//.exec(file.source ?? '')
    if (!match) continue
    const [, name, version] = match as unknown as [string, string, string]
    const kitText = file.licenseFile ? readText(join(kitDir, file.licenseFile)) : null
    const key = `${name}@${version}`
    if (!entries.has(key)) {
      entries.set(key, {
        name, version, licence: file.license, source: 'resource',
        texts: kitText ? [{ file: `artifact-kit/${file.licenseFile}`, text: kitText }] : [],
        note: 'Part of the artifact kit (Settings > App > About > Licences).',
      })
    }
    for (const contained of file.contains ?? []) {
      const parts = /^(\S+) (\S+) \((.+)\)$/.exec(contained)
      if (!parts) continue
      const [, innerName, innerVersion, innerLicence] = parts as unknown as [string, string, string, string]
      const innerKey = `${innerName}@${innerVersion}`
      if (entries.has(innerKey)) continue
      const installed = findInstalled(root, innerName, innerVersion, [findInstalled(root, name, version) ?? root])
      const texts = installed ? readPackageLicence(installed).texts : kitText ? [{ file: `artifact-kit/${file.licenseFile}`, text: kitText }] : []
      entries.set(innerKey, { name: innerName, version: innerVersion, licence: innerLicence, source: 'resource', texts, note: `Included in the artifact kit's ${file.file}.` })
    }
  }
  return [...entries.values()]
}

export interface BinaryProgram {
  name: string
  /** `<file>#<CONSTANT>`: the file and constant the build downloads the version from; for one `inside` a package, that package's version */
  versionFrom?: string
  /** The npm package that carries it compiled in or as data, without its licence text: it is listed where the package is, not downloaded */
  inside?: string
  licence: string
  textFile: string | string[]
  sourceUrl: string
  note?: string
}

/** Reads `NAME = '<value>'` from a file and returns the version number in it. */
export function versionFrom(root: string, spec: string): string {
  const [file, constant] = spec.split('#')
  if (!file || !constant) throw new Error(`versionFrom "${spec}" must be <file>#<CONSTANT>`)
  const path = join(root, file)
  if (!existsSync(path)) throw new Error(`versionFrom "${spec}": ${file} does not exist`)
  const match = new RegExp(`\\b${constant}\\s*=\\s*['"\`]([^'"\`]+)['"\`]`).exec(readFileSync(path, 'utf8'))
  if (!match) throw new Error(`versionFrom "${spec}": ${constant} is not set in ${file}`)
  const version = /\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/.exec(match[1]!)
  return version ? version[0] : match[1]!
}

const readPrograms = (binariesFile: string) => JSON.parse(readFileSync(binariesFile, 'utf8')) as BinaryProgram[]

/** The programs of binaries.json the desktop build downloads, each with its checked-in licence texts. */
export function binaryEntries(root: string, binariesFile: string): LicenceEntry[] {
  return programEntries(root, readPrograms(binariesFile).filter(program => !program.inside), program => versionFrom(root, program.versionFrom ?? ''))
}

/** What binaries.json says is inside the packages of a list. */
export function insideEntries(root: string, binariesFile: string, packages: ReadonlyArray<Pick<LicenceEntry, 'name' | 'version'>>): LicenceEntry[] {
  const versions = new Map(packages.map(pkg => [pkg.name, pkg.version]))
  return programEntries(root, readPrograms(binariesFile).filter(program => versions.has(program.inside ?? '')), program => versions.get(program.inside!)!)
}

function programEntries(root: string, programs: BinaryProgram[], version: (program: BinaryProgram) => string): LicenceEntry[] {
  return programs.map(program => {
    const files = Array.isArray(program.textFile) ? program.textFile : [program.textFile]
    const texts = files.map(file => {
      const path = join(root, file)
      const text = existsSync(path) ? readText(path) : null
      if (!text) throw new Error(`binaries.json: the licence text ${file} of ${program.name} is missing or empty`)
      return { file: basename(file), text }
    })
    return {
      name: program.name,
      version: version(program),
      licence: program.licence,
      texts,
      source: program.inside ? ('resource' as const) : ('binary' as const),
      origin: program.sourceUrl,
      ...(program.note ? { note: program.note } : {}),
    }
  })
}

/**
 * `node_modules/electron/dist`, downloaded first when it is missing: since Electron 42 the package fetches its
 * binary when it is first run, not when it is installed (DSK-17), and a fresh install that only builds never runs it.
 */
export function ensureElectronDist(root: string): string {
  const dir = join(root, 'node_modules', 'electron')
  const dist = join(dir, 'dist')
  const install = join(dir, 'install.js')
  if (!existsSync(join(dist, 'LICENSES.chromium.html')) && existsSync(install)) {
    spawnSync(process.execPath, [install], { cwd: dir, stdio: 'inherit' })
  }
  return dist
}

/** Electron: its licence, and the version electron-builder packages (they must match). */
export function electronEntry(root: string, entryDir: string): { entry: LicenceEntry; problems: string[] } {
  const dir = join(root, 'node_modules', 'electron')
  const entry = { ...readPackageLicence(dir), source: 'binary' as const, note: "Electron's licence is also in LICENSE.electron.txt, and the licences of Chromium and the other components it includes in LICENSES.chromium.html, next to this file." }
  const problems: string[] = []
  const builderPath = join(entryDir, 'electron-builder.yml')
  const packaged = existsSync(builderPath) ? (loadYaml(readFileSync(builderPath, 'utf8')) as { electronVersion?: string }).electronVersion : undefined
  if (packaged && packaged !== entry.version) {
    problems.push(`electron-builder.yml packages Electron ${packaged} but node_modules/electron is ${entry.version}: LICENSE.electron.txt and LICENSES.chromium.html would be the wrong version's`)
  }
  return { entry, problems }
}

// ---------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------

function compareEntries(a: { name: string; version: string }, b: { name: string; version: string }): number {
  const an = a.name.toLowerCase()
  const bn = b.name.toLowerCase()
  if (an !== bn) return an < bn ? -1 : 1
  return a.version < b.version ? -1 : a.version > b.version ? 1 : 0
}

/** Keeps one entry per name and version; a package both bundled and shipped as files counts as bundled. */
export function mergeEntries(entries: LicenceEntry[]): LicenceEntry[] {
  const order: Record<LicenceEntry['source'], number> = { bundle: 0, binary: 1, resource: 2 }
  const merged = new Map<string, LicenceEntry>()
  for (const entry of entries) {
    const key = `${entry.name}@${entry.version}`
    const existing = merged.get(key)
    if (!existing) {
      merged.set(key, entry)
      continue
    }
    const keep = order[entry.source] < order[existing.source] ? { ...entry } : { ...existing }
    const other = keep === existing ? entry : existing
    if (!keep.texts.length) keep.texts = other.texts
    keep.note ??= other.note
    keep.origin ??= other.origin
    merged.set(key, keep)
  }
  return [...merged.values()].sort(compareEntries)
}

export interface RenderOptions {
  /** e.g. "linux-x64" */
  target?: string
  /** The paragraph under the title; the desktop app's (which names Electron's and Chromium's files) by default */
  intro?: string[]
}

const DESKTOP_INTRO = [
  'Nexgile Code is licensed under the Apache License 2.0 (LICENSE) and is based on Craft Agents',
  '(NOTICE). It includes the open-source packages and programs listed below, each under its own',
  "licence. Electron's licence is in LICENSE.electron.txt and Chromium's in LICENSES.chromium.html,",
  'next to this file.',
]

/** THIRD_PARTY_LICENSES.txt: a short header, then one section per package or program, sorted by name. */
export function renderThirdPartyList(entries: LicenceEntry[], options: RenderOptions = {}): string {
  const sorted = [...entries].sort(compareEntries)
  const lines: string[] = [
    'Nexgile Code: third-party software notices',
    '',
    ...(options.intro ?? DESKTOP_INTRO),
    '',
    `${sorted.length} packages and programs${options.target ? ` (${options.target})` : ''}. Generated by scripts/licenses/collect.ts.`,
  ]
  for (const entry of sorted) {
    lines.push('', SECTION_RULE, `Package: ${entry.name}`, `Version: ${entry.version}`, `Licence: ${entry.licence}`, `Included as: ${SOURCE_LABELS[entry.source]}`)
    if (entry.origin && /^https?:\/\//.test(entry.origin)) lines.push(`Source: ${entry.origin}`)
    if (entry.note) lines.push(`Note: ${entry.note}`)
    lines.push(SECTION_RULE)
    if (!entry.texts.length) {
      lines.push('', `The package ships no licence file; it declares the licence "${entry.licence}".`)
    }
    for (const text of entry.texts) {
      lines.push('', `${text.file}:`, TEXT_RULE, '', text.text)
    }
  }
  return lines.join('\n') + '\n'
}

/** The sections of a THIRD_PARTY_LICENSES.txt, in file order. */
export function parseThirdPartyList(text: string): Array<{ name: string; version: string; licence: string }> {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const sections: Array<{ name: string; version: string; licence: string }> = []
  for (let i = 0; i + 3 < lines.length; i++) {
    if (lines[i] !== SECTION_RULE) continue
    const name = /^Package: (.+)$/.exec(lines[i + 1]!)
    const version = /^Version: (.+)$/.exec(lines[i + 2]!)
    const licence = /^Licence: (.*)$/.exec(lines[i + 3]!)
    if (name && version && licence) sections.push({ name: name[1]!, version: version[1]!, licence: licence[1]! })
  }
  return sections
}

// ---------------------------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------------------------

export function readPolicy(file: string): LicencePolicy {
  const policy = JSON.parse(readFileSync(file, 'utf8')) as LicencePolicy
  for (const exception of policy.exceptions ?? []) {
    if (!exception.package || !exception.licence || !exception.reason?.trim()) {
      throw new Error(`${file}: every exception needs "package", "licence" and a "reason" (${JSON.stringify(exception)})`)
    }
  }
  return { ...policy, exceptions: policy.exceptions ?? [] }
}

function workspaceDirs(root: string): string[] {
  const pkg = readPackageJson(root)
  const patterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? []
  const dirs = [root]
  for (const pattern of patterns) {
    const posix = toPosix(pattern)
    if (posix.endsWith('/*')) {
      const parent = join(root, posix.slice(0, -2))
      if (!existsSync(parent)) continue
      for (const name of readdirSync(parent).sort()) if (isPackageDir(join(parent, name))) dirs.push(join(parent, name))
    } else if (isPackageDir(join(root, posix))) {
      dirs.push(join(root, posix))
    }
  }
  return dirs
}

/** Node's lookup: `<dir>/node_modules/<name>`, then each parent folder's, up to the root. */
function resolveDependency(root: string, fromDir: string, name: string, workspaces: Map<string, string>): string | null {
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, 'node_modules', name)
    if (isPackageDir(candidate)) return realpathSync(candidate)
    if (dir === root || dirname(dir) === dir) break
    dir = dirname(dir)
  }
  return workspaces.get(name) ?? null
}

/**
 * The dependency chain from a workspace package to each target package folder, e.g.
 * ["@nexgile/electron", "some-lib", "agpl-thing"]. Breadth first, so each chain is a shortest one. `from` starts the
 * walk at those folders instead of every workspace package (the web app's bundle: chains from apps/web).
 */
export function dependencyChains(root: string, targets: Set<string>, from?: string[]): Map<string, string[]> {
  // The walk meets packages by their real paths; a target is found by its own, and kept under the path given
  // (on macOS a temp folder is reached through /var, a link to /private/var)
  const given = new Map<string, string>()
  for (const target of targets) {
    let real = target
    try { real = realpathSync(target) } catch { /* not there: kept as given */ }
    given.set(real, target)
  }
  const workspaces = new Map<string, string>()
  for (const dir of workspaceDirs(root)) workspaces.set(readPackageJson(dir).name ?? basename(dir), realpathSync(dir))
  const parent = new Map<string, string | null>()
  const queue: string[] = []
  for (const dir of from ? from.map(folder => realpathSync(folder)) : workspaces.values()) {
    if (!parent.has(dir)) {
      parent.set(dir, null)
      queue.push(dir)
    }
  }
  const chains = new Map<string, string[]>()
  const isWorkspace = new Set(workspaces.values())
  while (queue.length && chains.size < given.size) {
    const dir = queue.shift()!
    const target = given.get(dir)
    if (target !== undefined) {
      const chain: string[] = []
      for (let at: string | null = dir; at; at = parent.get(at) ?? null) chain.unshift(readPackageJson(at).name ?? basename(at))
      chains.set(target, chain)
    }
    const pkg = readPackageJson(dir)
    const names = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
      ...Object.keys(pkg.peerDependencies ?? {}),
      ...(isWorkspace.has(dir) ? Object.keys(pkg.devDependencies ?? {}) : []),
    ])
    for (const name of [...names].sort()) {
      const child = resolveDependency(root, dir, name, workspaces)
      if (child && !parent.has(child)) {
        parent.set(child, dir)
        queue.push(child)
      }
    }
  }
  return chains
}

export interface ProductionPackage {
  name: string
  version: string
  /** The installed folder (real path). */
  dir: string
  /** A shortest chain from an entry, e.g. ["@nexgile/platform-api", "hono"]. */
  chain: string[]
}

/**
 * The installed third-party packages a deployable runs with (OPS-05's dependency audit): breadth first from
 * each entry folder through `dependencies`, `optionalDependencies` and `peerDependencies`, never
 * `devDependencies`, resolved the way Node does from the installed node_modules. Workspace packages the
 * entries use are walked through (their own `devDependencies` are left out too) but not returned. Sorted by
 * name and version. The packages named in `stopAt` are returned, but what only they bring is not.
 */
export function productionDependencies(root: string, entries: string[], { stopAt = [] }: { stopAt?: string[] } = {}): ProductionPackage[] {
  const workspaces = new Map<string, string>()
  for (const dir of workspaceDirs(root)) workspaces.set(readPackageJson(dir).name ?? basename(dir), realpathSync(dir))
  const parent = new Map<string, string | null>()
  const queue: string[] = []
  for (const entry of entries) {
    const dir = realpathSync(entry)
    if (!parent.has(dir)) {
      parent.set(dir, null)
      queue.push(dir)
    }
  }
  const found: ProductionPackage[] = []
  while (queue.length) {
    const dir = queue.shift()!
    const pkg = readPackageJson(dir)
    if (!isFirstParty(root, dir)) {
      const chain: string[] = []
      for (let at: string | null = dir; at; at = parent.get(at) ?? null) chain.unshift(readPackageJson(at).name ?? basename(at))
      found.push({ name: pkg.name ?? basename(dir), version: pkg.version ?? '0.0.0', dir, chain })
    }
    if (pkg.name && stopAt.includes(pkg.name)) continue
    const names = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
      ...Object.keys(pkg.peerDependencies ?? {}),
    ])
    for (const name of [...names].sort()) {
      const child = resolveDependency(root, dir, name, workspaces)
      if (child && !parent.has(child)) {
        parent.set(child, dir)
        queue.push(child)
      }
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version) || a.dir.localeCompare(b.dir))
}

/** An exception names the package (or `prefix-*`) and the exact licence value it was reviewed for. */
export function exceptionCovers(exception: LicencePolicyException, entry: { name: string; licence: string }): boolean {
  const named = exception.package.endsWith('*') ? entry.name.startsWith(exception.package.slice(0, -1)) : entry.name === exception.package
  return named && exception.licence === entry.licence
}

export interface PolicyFinding {
  name: string
  version: string
  licence: string
  verdict: Exclude<LicenceVerdict, 'allowed'>
  chain: string[]
  exception?: LicencePolicyException
}

export interface PolicyResult {
  /** Denied or unknown licences without an exception (and, with requireApproved, those not approved yet) */
  failures: PolicyFinding[]
  /** Allowed by an exception that has a reason but no approval yet */
  pending: PolicyFinding[]
  /** Allowed by an approved exception */
  excepted: PolicyFinding[]
}

export function applyPolicy(entries: Array<LicenceEntry & { dir?: string }>, policy: LicencePolicy, options: { requireApproved?: boolean; chains?: Map<string, string[]> } = {}): PolicyResult {
  const result: PolicyResult = { failures: [], pending: [], excepted: [] }
  for (const entry of entries) {
    const verdict = evaluateLicence(entry.licence, policy)
    if (verdict === 'allowed') continue
    const exception = policy.exceptions.find(item => exceptionCovers(item, entry))
    const chain = (entry.dir && options.chains?.get(entry.dir)) || [entry.name]
    const finding: PolicyFinding = { name: entry.name, version: entry.version, licence: entry.licence, verdict, chain, ...(exception ? { exception } : {}) }
    if (!exception) result.failures.push(finding)
    else if (exception.approvedBy?.trim()) result.excepted.push(finding)
    else if (options.requireApproved) result.failures.push(finding)
    else result.pending.push(finding)
  }
  return result
}

export function describeFinding(finding: PolicyFinding): string {
  const why = finding.verdict === 'denied' ? 'denied licence' : 'unknown licence'
  return `${finding.name} ${finding.version}: ${why} "${finding.licence}" (pulled in by ${finding.chain.join(' > ')})`
}

// ---------------------------------------------------------------------------------------------
// The desktop entry
// ---------------------------------------------------------------------------------------------

export interface CollectOptions {
  root?: string
  /** The app folder, e.g. <root>/apps/electron */
  entryDir: string
  /** Where to write the six files; nothing is written without it */
  outDir?: string
  check?: boolean
  requireApproved?: boolean
  /** scripts/build.ts has staged the extraResources packages: a missing one is an error, not a warning */
  staged?: boolean
  policyFile?: string
  binariesFile?: string
  target?: string
}

export interface DesktopPackage {
  name: string
  version: string
  source: LicenceEntry['source']
}

export interface CollectResult {
  entries: LicenceEntry[]
  packages: DesktopPackage[]
  metaFiles: string[]
  warnings: string[]
  errors: string[]
  policy?: PolicyResult
  /** Bytes written to outDir, by file */
  written: Record<string, number>
}

export function collectDesktopLicences(options: CollectOptions): CollectResult {
  const root = options.root ?? REPO_ROOT
  const entryDir = options.entryDir
  const policyFile = options.policyFile ?? join(root, 'scripts', 'licenses', 'policy.json')
  const binariesFile = options.binariesFile ?? join(root, 'scripts', 'licenses', 'binaries.json')
  const warnings: string[] = []
  const errors: string[] = []
  const metaDir = join(entryDir, META_DIR)
  const metaFiles = metafilesIn(metaDir)
  if (!metaFiles.length) errors.push(`no metafiles in ${repoRelative(root, metaDir)}: run bun run electron:build first`)

  const located: Array<LicenceEntry & { dir?: string }> = []
  const add = (dir: string, source: LicenceEntry['source']) => {
    located.push({ ...readPackageLicence(dir), source, origin: repoRelative(root, dir), dir })
  }
  try {
    const bundles = metaFiles.filter(file => !basename(file).startsWith('copied-'))
    const copied = metaFiles.filter(file => basename(file).startsWith('copied-'))
    for (const dir of packageDirsFromMetafiles(bundles, root, [entryDir]).keys()) add(dir, 'bundle')
    for (const dir of packageDirsFromMetafiles(copied, root, [entryDir]).keys()) add(dir, 'resource')
  } catch (error) {
    errors.push((error as Error).message)
  }
  const builder = builderPackageDirs(entryDir, root)
  for (const dir of builder.dirs) add(dir, 'resource')
  for (const source of builder.missing) {
    const message = `electron-builder.yml ships ${source}, which is not staged in ${repoRelative(root, entryDir)} or installed: it is left out of the list`
    if (options.staged) errors.push(message)
    else warnings.push(`${message} (scripts/build.ts stages it before packaging and lists it then)`)
  }
  located.push(...artifactKitEntries(artifactKitDir(root), root))
  try {
    located.push(...binaryEntries(root, binariesFile), ...insideEntries(root, binariesFile, located))
  } catch (error) {
    errors.push((error as Error).message)
  }
  const electron = electronEntry(root, entryDir)
  located.push(electron.entry)
  errors.push(...electron.problems)

  const entries = mergeEntries(located)
  const packages: DesktopPackage[] = entries.map(entry => ({ name: entry.name, version: entry.version, source: entry.source }))
  const result: CollectResult = { entries, packages, metaFiles, warnings, errors, written: {} }

  if (options.check) {
    const policy = readPolicy(policyFile)
    const dirsOf = new Map(located.filter(entry => entry.dir).map(entry => [`${entry.name}@${entry.version}`, entry.dir!]))
    const withDirs = entries.map(entry => ({ ...entry, dir: dirsOf.get(`${entry.name}@${entry.version}`) }))
    const flagged = withDirs.filter(entry => evaluateLicence(entry.licence, policy) !== 'allowed' && entry.dir)
    const chains = flagged.length ? dependencyChains(root, new Set(flagged.map(entry => entry.dir!))) : new Map<string, string[]>()
    result.policy = applyPolicy(withDirs, policy, { requireApproved: options.requireApproved, chains })
  }

  if (options.outDir && !errors.length) {
    const outDir = options.outDir
    mkdirSync(outDir, { recursive: true })
    const write = (file: string, content: string | Buffer) => {
      writeFileSync(join(outDir, file), content)
      result.written[file] = typeof content === 'string' ? Buffer.byteLength(content) : content.length
    }
    for (const file of ['LICENSE', 'NOTICE', 'TRADEMARK.md']) write(file, readFileSync(join(root, file)))
    write(THIRD_PARTY_FILE, renderThirdPartyList(entries, { target: options.target }))
    const electronDist = ensureElectronDist(root)
    for (const [from, to] of [['LICENSE', 'LICENSE.electron.txt'], ['LICENSES.chromium.html', 'LICENSES.chromium.html']] as const) {
      const source = join(electronDist, from)
      if (!existsSync(source)) {
        errors.push(`${repoRelative(root, source)} is missing: reinstall electron (node node_modules/electron/install.js)`)
        continue
      }
      copyFileSync(source, join(outDir, to))
      result.written[to] = lstatSync(join(outDir, to)).size
    }
    mkdirSync(metaDir, { recursive: true })
    writeFileSync(join(metaDir, DESKTOP_PACKAGES_FILE), JSON.stringify(packages, null, 2) + '\n')
  }
  return result
}

// ---------------------------------------------------------------------------------------------
// The cloud entries (OPS-14)
// ---------------------------------------------------------------------------------------------

export interface CloudEntry {
  /** Shown in the list's header: what the list is for */
  label: string
  /**
   * The folders whose production dependency trees ship (repository-relative; `.` is the root package). An image's
   * folders are those its Dockerfile installs: infra/Dockerfile.api `--filter @nexgile/platform-api`;
   * infra/Dockerfile.runner `--filter nexgile-code --filter @nexgile/cloud-runner --filter @nexgile/pi-agent-server`.
   */
  walk: string[]
  /** The programs of binaries.json that ship too; the images' own programs are in their SBOM */
  programs?: string[]
  /** The web app's bundle metafile (apps/web/vite-plugins/third-party-licenses.ts writes it during the build) */
  bundleMeta?: string
  /** Packages of which the web app's build copies a file as it is, instead of taking its code into the app's own files */
  ownFiles?: string[]
}

export const CLOUD_ENTRIES: Record<string, CloudEntry> = {
  'apps/platform-api': { label: 'the platform-api image', walk: ['apps/platform-api'] },
  'apps/cloud-runner': { label: 'the cloud-runner image', walk: ['apps/cloud-runner', 'packages/pi-agent-server', '.'] },
  // SRC-10: the program (apps/relay/scripts/build.ts) and the image (infra/Dockerfile.relay) that a customer runs in their network
  'apps/relay': { label: 'the relay', walk: ['apps/relay'] },
  // MCH-9: the program (apps/own-machine/scripts/build.ts) that a customer runs on machines of their own, so that workspaces run there
  'apps/own-machine': { label: 'the program for own machines', walk: ['apps/own-machine'] },
  // CLI-1: `nexgile`, the program for the terminal (apps/terminal/scripts/build.ts), with the engine, the Agent SDK, CodeGraph and three programs
  'apps/terminal': { label: 'the program for the terminal', walk: ['apps/terminal', 'packages/pi-agent-server', '.'], programs: ['bun', 'uv', 'ripgrep'] },
  // AFD-2, SHP-1: the image of the agent Runtime (infra/Dockerfile.agent-runtime), which a customer runs in their own cloud. It holds the
  // built files of the Console too
  'apps/agent-runtime': { label: 'the agent Runtime', walk: ['apps/agent-runtime', 'apps/agent-console'] },
  'apps/agent-console': { label: 'the agent Console', walk: ['apps/agent-console'] },
  'apps/web': { label: 'the web app', walk: ['apps/web'], bundleMeta: 'apps/web/dist/meta/web-bundle.json', ownFiles: ['libheif-js'] },
}

/** The files a cloud list is written as: the repository's three, then the list. */
export const CLOUD_NOTICE_FILES = ['LICENSE', 'NOTICE', 'TRADEMARK.md', THIRD_PARTY_FILE] as const

/** The header paragraph of a cloud list. */
export function cloudIntro(label: string): string[] {
  return [
    'Nexgile Code is licensed under the Apache License 2.0 (LICENSE) and is based on Craft Agents',
    `(NOTICE). ${label[0]!.toUpperCase()}${label.slice(1)} includes the open-source packages listed below, each under its own licence.`,
  ]
}

export interface CloudCollectOptions {
  root?: string
  /** One of CLOUD_ENTRIES, repository-relative */
  entry: string
  /** Where to write CLOUD_NOTICE_FILES; nothing is written without it */
  outDir?: string
  check?: boolean
  requireApproved?: boolean
  policyFile?: string
  binariesFile?: string
  /**
   * apps/web: list the packages of the build's bundle (its metafile) instead of the installed tree. The default is
   * the bundle when writing (what ships) and the tree for a check alone (no build needed; every package the bundle can
   * hold is in it).
   */
  fromBundle?: boolean
}

/**
 * The third-party list of a cloud deployable: every package of its production dependency tree (the images), or of its
 * bundle (the web app's build), with its licence texts, checked against policy.json with `check`.
 */
export function collectCloudLicences(options: CloudCollectOptions): CollectResult & { label: string } {
  const root = options.root ?? REPO_ROOT
  const spec = CLOUD_ENTRIES[options.entry]
  if (!spec) throw new Error(`${options.entry} is not a cloud entry (${Object.keys(CLOUD_ENTRIES).join(', ')})`)
  const policyFile = options.policyFile ?? join(root, 'scripts', 'licenses', 'policy.json')
  const errors: string[] = []
  const located: Array<LicenceEntry & { dir?: string }> = []
  const chains = new Map<string, string[]>()
  let metaFiles: string[] = []
  const fromBundle = Boolean(spec.bundleMeta) && (options.fromBundle ?? Boolean(options.outDir))
  if (fromBundle) {
    const metaFile = join(root, spec.bundleMeta!)
    if (!existsSync(metaFile)) {
      errors.push(`${spec.bundleMeta} is missing: build the web app first (bun run --cwd apps/web build)`)
    } else {
      metaFiles = [metaFile]
      try {
        for (const dir of packageDirsFromMetafiles(metaFiles, root, [join(root, options.entry)]).keys()) {
          const read = readPackageLicence(dir)
          located.push({ ...read, source: spec.ownFiles?.includes(read.name) ? 'resource' : 'bundle', origin: repoRelative(root, dir), dir })
        }
      } catch (error) {
        errors.push((error as Error).message)
      }
    }
  } else {
    const walk: string[] = []
    for (const folder of spec.walk) {
      const dir = join(root, folder)
      if (isPackageDir(dir)) walk.push(dir)
      else errors.push(`${folder}/package.json is missing: ${options.entry}'s list walks it`)
    }
    if (!errors.length) {
      for (const pkg of productionDependencies(root, walk)) {
        located.push({ ...readPackageLicence(pkg.dir), source: spec.bundleMeta ? 'bundle' : 'resource', origin: repoRelative(root, pkg.dir), dir: pkg.dir })
        chains.set(pkg.dir, pkg.chain)
      }
    }
  }
  try {
    const binariesFile = options.binariesFile ?? join(root, 'scripts', 'licenses', 'binaries.json')
    located.push(...insideEntries(root, binariesFile, located))
    if (spec.programs) located.push(...binaryEntries(root, binariesFile).filter(program => spec.programs!.includes(program.name)))
  } catch (error) {
    errors.push((error as Error).message)
  }
  const entries = mergeEntries(located)
  const result: CollectResult & { label: string } = {
    label: spec.label,
    entries,
    packages: entries.map(entry => ({ name: entry.name, version: entry.version, source: entry.source })),
    metaFiles,
    warnings: [],
    errors,
    written: {},
  }
  if (options.check && !errors.length) {
    const policy = readPolicy(policyFile)
    const dirsOf = new Map(located.map(entry => [`${entry.name}@${entry.version}`, entry.dir]))
    const withDirs = entries.map(entry => ({ ...entry, dir: dirsOf.get(`${entry.name}@${entry.version}`) }))
    if (fromBundle) {
      const flagged = withDirs.filter(entry => evaluateLicence(entry.licence, policy) !== 'allowed' && entry.dir)
      for (const [dir, chain] of flagged.length ? dependencyChains(root, new Set(flagged.map(entry => entry.dir!)), [join(root, options.entry)]) : []) chains.set(dir, chain)
    }
    result.policy = applyPolicy(withDirs, policy, { requireApproved: options.requireApproved, chains })
  }
  if (options.outDir && !errors.length) {
    mkdirSync(options.outDir, { recursive: true })
    const write = (file: string, content: string | Buffer) => {
      writeFileSync(join(options.outDir!, file), content)
      result.written[file] = typeof content === 'string' ? Buffer.byteLength(content) : content.length
    }
    for (const file of ['LICENSE', 'NOTICE', 'TRADEMARK.md']) write(file, readFileSync(join(root, file)))
    write(THIRD_PARTY_FILE, renderThirdPartyList(entries, { intro: cloudIntro(spec.label) }))
  }
  return result
}

/** Prints a result the way the CLI and the build steps do; returns the exit code. */
export function reportCollect(result: CollectResult & { label?: string }, log: (line: string) => void = console.log, logError: (line: string) => void = console.error): number {
  for (const warning of result.warnings) log(`⚠ ${warning}`)
  for (const error of result.errors) logError(`✗ ${error}`)
  const bytes = Object.values(result.written).reduce((sum, size) => sum + size, 0)
  if (result.label) {
    if (!result.errors.length) log(`${result.label}: ${counted(result.entries.length, 'package')}${result.metaFiles.length ? ' from its bundle' : ''}`)
    if (result.written[THIRD_PARTY_FILE]) log(`✓ ${THIRD_PARTY_FILE} and ${CLOUD_NOTICE_FILES.length - 1} notice files written (${(bytes / 1024 / 1024).toFixed(2)} MB)`)
  } else if (result.written[THIRD_PARTY_FILE]) {
    log(`✓ ${THIRD_PARTY_FILE}: ${result.entries.length} packages and programs from ${result.metaFiles.length} metafiles (${NOTICE_FILES.length} notice files, ${(bytes / 1024 / 1024).toFixed(2)} MB)`)
  }
  let code = result.errors.length ? 1 : 0
  if (result.policy) {
    for (const finding of result.policy.excepted) log(`  allowed by an approved exception: ${describeFinding(finding)} (approved by ${finding.exception!.approvedBy})`)
    if (result.policy.pending.length) {
      log(`⚠ ${counted(result.policy.pending.length, 'licence exception waits', 'licence exceptions wait')} for the owner's approval (scripts/licenses/policy.json, #441):`)
      for (const finding of result.policy.pending) log(`  ${describeFinding(finding)}: ${finding.exception!.reason}`)
    }
    if (result.policy.failures.length) {
      logError(`✗ Licence policy: ${counted(result.policy.failures.length, 'package fails', 'packages fail')} scripts/licenses/policy.json:`)
      for (const finding of result.policy.failures) {
        logError(`  ${describeFinding(finding)}${finding.exception ? ' (the exception is not approved yet)' : ''}`)
      }
      logError('  Remove the dependency, or add an exception with a reason for the owner to approve (docs/release.md, "Licences and notices").')
      code = 1
    } else {
      log(`✓ Licence policy: every licence is allowed${result.policy.pending.length + result.policy.excepted.length ? ' or has an exception' : ''}`)
    }
  }
  return code
}

/** "1 package", "2 packages" */
export function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

export interface CliArgs {
  entries: string[]
  out?: string
  check: boolean
  requireApproved: boolean
  staged: boolean
  platform: string
  arch: string
}

export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { entries: [], check: false, requireApproved: false, staged: false, platform: process.platform, arch: process.arch }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!
    const [flag, inline] = raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined]
    const value = () => {
      const next = inline ?? argv[++i]
      if (!next || next.startsWith('--')) throw new Error(`${flag} needs a value`)
      return next
    }
    switch (flag) {
      case '--entry': args.entries.push(value()); break
      case '--out': args.out = value(); break
      case '--check': args.check = true; break
      case '--require-approved': args.requireApproved = true; args.check = true; break
      case '--staged': args.staged = true; break
      case '--platform': args.platform = value(); break
      case '--arch': args.arch = value(); break
      default: throw new Error(`Unknown option ${raw}`)
    }
  }
  if (!args.entries.length) throw new Error(`Name the app with --entry (${ENTRY_NAMES.join(', ')})`)
  if (args.out && args.entries.length > 1) throw new Error('--out takes one --entry: each list is written to its own folder')
  return args
}

/** What --entry takes. */
export const ENTRY_NAMES = ['apps/electron', ...Object.keys(CLOUD_ENTRIES), PYTHON_KIT]

export function main(argv: string[], root = REPO_ROOT): number {
  let args: CliArgs
  try {
    args = parseCliArgs(argv)
  } catch (error) {
    console.error(`✗ ${(error as Error).message}`)
    console.error(`Usage: bun scripts/licenses/collect.ts --entry <${ENTRY_NAMES.join('|')}> [--entry ...] [--out <dir>] [--check] [--require-approved] [--staged]`)
    return 2
  }
  let code = 0
  for (const entry of args.entries) {
    const entryDir = resolve(root, entry)
    const name = toPosix(relative(root, entryDir))
    if (CLOUD_ENTRIES[name]) {
      const result = collectCloudLicences({
        root, entry: name,
        outDir: args.out ? resolve(root, args.out) : undefined,
        check: args.check, requireApproved: args.requireApproved,
      })
      code = Math.max(code, reportCollect(result))
      continue
    }
    if (name === PYTHON_KIT) {
      const problems = args.out ? [`--entry ${PYTHON_KIT} has no list to write: the kit includes no other package`] : pythonKitProblems(root)
      for (const problem of problems) console.error(`✗ ${problem}`)
      if (problems.length === 0) console.log('the kit for Python: our own files alone\n✓ Licence policy: Apache-2.0, with its texts')
      else code = 1
      continue
    }
    if (name !== 'apps/electron') {
      console.error(`✗ --entry ${entry}: not an app this script lists (${ENTRY_NAMES.join(', ')})`)
      code = 1
      continue
    }
    const result = collectDesktopLicences({
      root, entryDir,
      outDir: args.out ? resolve(root, args.out) : undefined,
      check: args.check, requireApproved: args.requireApproved, staged: args.staged,
      target: `${args.platform}-${args.arch}`,
    })
    code = Math.max(code, reportCollect(result))
  }
  return code
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
