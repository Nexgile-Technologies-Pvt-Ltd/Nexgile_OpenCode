/** What `bun run libraries:publish` does (RDY-5): the dry run on this machine, and the real thing in the workflow. `scripts/libraries-publish.ts` is the command. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCommand } from '../../packages/adk/scripts/build.ts'
import type { ClientsWorld } from '../agent-clients/world.ts'
import { untar } from './archive.ts'
import { buildLibrary, DOTNET, gpgPath, run } from './build.ts'
import { checkLibrary, readPacked, unpackedSize } from './check.ts'
import { goodRun } from './made-up/github.ts'
import { type MadeUpOptions, type MadeUpRegistries, startRegistries } from './made-up/server.ts'
import { type Library, LIBRARIES, REGISTRY_NAMES, type Version, versionAt } from './packages.ts'
import { type Keys, type Places, placesAt, PUBLIC, publishLibrary, type Standing, standingOf } from './registries.ts'
import { type Tried, tryLibrary, type TryOptions } from './try.ts'

type Say = (line: string) => void
export type FilesOf = ReadonlyMap<Library, string[]>

/** What has to be on the machine, and which library needs it. */
const PROGRAMS: Array<[program: string, needs: readonly string[], from: string]> = [
  ['node', ['npm-runtime', 'npm-adk', 'pypi-adk'], 'Node.js 22 or later, https://nodejs.org'],
  ['npm', ['npm-runtime', 'npm-adk'], 'npm comes with Node.js'],
  ['uv', ['pypi-runtime', 'pypi-adk'], 'https://docs.astral.sh/uv'],
  [process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'), ['pypi-runtime', 'pypi-adk'], 'Python 3.11 or later'],
  ['javac', ['maven-runtime'], 'a JDK 17 or later'],
  ['mvn', ['maven-runtime'], 'https://maven.apache.org'],
  ['gpg', ['maven-runtime'], 'https://gnupg.org'],
  [DOTNET, ['nuget-runtime'], '.NET SDK 8 or later (DOTNET_ROOT names its folder)'],
]
export const missingFor = (libraries: readonly Library[], which: (program: string) => string | null = (program) => Bun.which(program)): string[] =>
  PROGRAMS.filter(([program, needs]) => libraries.some(({ id }) => needs.includes(id)) && which(program) === null && !existsSync(program)).map(([program, , from]) => `${program} is not on this machine: ${from}`)

const kilobytes = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** The files of an earlier build: `<folder>/<id of the library>/…`. */
export function filesFrom(folder: string, libraries: readonly Library[]): FilesOf {
  return new Map(libraries.map((library) => {
    const own = join(folder, library.id)
    if (!existsSync(own)) throw new Error(`${own} is not there: build the libraries first (--out)`)
    return [library, readdirSync(own).sort().map((name) => join(own, name))]
  }))
}

/** One line for each library, which grows while its steps are done. */
export interface Row {
  library: Library
  files: string[]
  done: string[]
  problems: string[]
  size: { packed: number; unpacked: number } | null
  tried?: Tried
}
const isGood = ({ problems }: Row): boolean => problems.length === 0

/** Builds them, or takes what is built, and looks at every file as the registry does. */
export async function buildAll(libraries: readonly Library[], version: Version, { out, from }: { out: string; from?: string }): Promise<Row[]> {
  const built = from === undefined ? null : filesFrom(from, libraries)
  return Promise.all(libraries.map(async (library): Promise<Row> => {
    const row: Row = { library, files: built?.get(library) ?? [], done: [], problems: [], size: null }
    try {
      if (built === null) row.files = await buildLibrary(library, version, join(out, library.id))
      row.done.push('built')
      const packed = readPacked(row.files)
      row.size = { packed: packed.reduce((sum, { bytes }) => sum + bytes.length, 0), unpacked: Math.max(...packed.map(unpackedSize)) }
      row.problems.push(...checkLibrary(library, version, packed).map(({ file, problem }) => `${file}: ${problem}`))
      if (isGood(row)) row.done.push('checked')
    } catch (error) {
      row.problems.push((error as Error).message)
    }
    return row
  }))
}

const STANDINGS: Record<Standing['is'], string | null> = {
  free: null, new: null,
  same: 'is there already, with these very files. A version is published once',
  other: 'is there already, with something else in it. A version never changes: take the next one',
  partly: 'is there already, and some of its files are missing',
  taken: 'belongs to somebody else',
}

/** What the real registries have. It only reads. */
export async function askPublic(rows: Row[], version: Version, places: Places = PUBLIC): Promise<string[]> {
  const notAsked: string[] = []
  await Promise.all(rows.map(async (row) => {
    const { library } = row
    try {
      const why = STANDINGS[(await standingOf(library, version, row.files, places)).is]
      if (why !== null) row.problems.push(`${library.name} ${versionAt(library.registry, version)} at ${REGISTRY_NAMES[library.registry]}: it ${why}`)
    } catch (error) {
      notAsked.push(`${REGISTRY_NAMES[library.registry]} was not asked whether ${library.name} ${version.text} is free: ${(error as Error).message}`)
    }
  }))
  return notAsked
}

/** The registries on this machine, with a key for the signatures that is made for this run. */
export async function startLocal(folder: string, version: Version, options: MadeUpOptions = {}): Promise<{ registries: MadeUpRegistries; places: Places; keys: Keys; env: Record<string, string | undefined> }> {
  const registries = startRegistries({ run: goodRun(version.text), ...options })
  const keys: Keys = { maven: registries.shared.centralToken, nugetUser: registries.shared.nugetUser }
  if (Bun.which('gpg')) {
    const home = join(folder, 'keys')
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const gpg = (...args: string[]): Promise<string> => run(['gpg', '--homedir', gpgPath(home), '--batch', '--passphrase', '', ...args], { cwd: folder })
    await gpg('--quick-gen-key', 'Dry run <libraries@nexgile.test>', 'ed25519', 'sign', '1d')
    keys.gpgKey = await gpg('--armor', '--export-secret-keys')
    // its agent would stay after the run
    Bun.spawnSync(['gpgconf', '--homedir', gpgPath(home), '--kill', 'all'], { stdout: 'ignore', stderr: 'ignore' })
    registries.central.keyring = home
  }
  return { registries, places: placesAt(registries.address), keys, env: { ...process.env, ...registries.github.environment(registries.address) } }
}

/** The command line of this build: Python has none of its own. */
async function commandLineOf(rows: readonly Row[], folder: string): Promise<string> {
  const file = join(folder, 'command', 'nexgile-agents.mjs')
  mkdirSync(join(folder, 'command'))
  const [archive] = rows.find(({ library }) => library.id === 'npm-adk')?.files ?? []
  const inside = archive && untar(Bun.gunzipSync(new Uint8Array(readFileSync(archive)))).get('package/dist/nexgile-agents.mjs')
  if (inside) writeFileSync(file, inside)
  else await buildCommand(join(folder, 'command'))
  return file
}

export interface DryRunOptions {
  libraries?: readonly Library[]
  version: Version
  /** Where the files stay. Without it nothing stays. */
  out?: string
  /** Files that are built already. */
  from?: string
  world: () => Promise<ClientsWorld>
  /** The real registries, or null to ask nobody. */
  ask?: Places | null
  programs?: TryOptions['programs']
  say: Say
}

/**
 * Everything of a release but the release: builds each library, checks it like its registry does, sends it to a registry on this machine with the real
 * program of the language, installs it from there into an empty project and runs its first example. False: something is wrong with one of them.
 */
export async function dryRun({ libraries = LIBRARIES, version, out, from, world, ask = PUBLIC, programs, say }: DryRunOptions): Promise<boolean> {
  const missing = missingFor(libraries)
  if (missing.length > 0) {
    missing.forEach(say)
    return false
  }
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-libraries-'))
  const rows = await buildAll(libraries, version, { out: out ?? join(folder, 'files'), from })
  const notAsked = ask === null ? [] : await askPublic(rows, version, ask)
  const local = await startLocal(folder, version)
  const around = await world().catch((error: unknown) => {
    say(`agents:dev does not run, so no example ran: ${(error as Error).message}`)
    return null
  })
  try {
    const commandLine = libraries.some(({ id }) => id === 'pypi-adk') ? await commandLineOf(rows, folder) : ''
    await Promise.all(rows.filter(isGood).map(async (row) => {
      const { library, files } = row
      try {
        const options = { places: local.places, keys: local.keys, env: local.env, waitMs: 50 }
        if ((await publishLibrary(library, version, files, options)) !== 'sent') throw new Error('The registry on this machine had it before it was sent')
        // once more, as after a release that broke off: nothing is sent twice
        if ((await publishLibrary(library, version, files, options)) !== 'was there') throw new Error('A second run would send it once more')
        if (around === null) {
          row.problems.push('its example did not run')
          return
        }
        row.tried = await tryLibrary({ library, version, folder: join(folder, 'an empty project', library.id), from: { places: local.places }, world: around, commandLine, programs })
        row.done.push('installed', 'ran')
      } catch (error) {
        row.problems.push((error as Error).message)
      }
    }))
    const [one, other] = rows.flatMap(({ tried }) => (tried?.made ? [tried.made] : []))
    if (one && other && !Buffer.from(one).equals(other)) rows.at(-1)!.problems.push('The two kits write the same package in different bytes')
  } finally {
    await local.registries.end()
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
  report(rows, version, say)
  notAsked.forEach(say)
  say(out === undefined ? 'nothing was published' : `nothing was published. The files are in ${out}`)
  return rows.every(isGood)
}

export function report(rows: readonly Row[], version: Version, say: Say): void {
  const wide = (text: string, all: readonly string[]): string => text.padEnd(Math.max(...all.map(({ length }) => length)))
  const [registries, names] = [rows.map(({ library }) => REGISTRY_NAMES[library.registry]), rows.map(({ library }) => `${library.name} ${versionAt(library.registry, version)}`)]
  for (const [index, row] of rows.entries()) {
    say(`${wide(registries[index]!, registries)}  ${wide(names[index]!, names)}  ${row.done.join(', ')}  ${isGood(row) ? 'ok' : 'NOT GOOD'}${row.size ? `  (${kilobytes(row.size.packed)}, ${kilobytes(row.size.unpacked)} unpacked)` : ''}`)
    for (const problem of row.problems) say(`  ${problem.replaceAll('\n', '\n  ')}`)
  }
}

export interface ReleaseOptions { files: FilesOf; version: Version; places?: Places; keys: Keys; env?: Record<string, string | undefined>; waitMs?: number; say: Say }

/** Sends what is not there yet, one after the other. Nothing at all goes out when a name or a version is not ours to take. False: it broke off, and the same run again sends the rest. */
export async function publishAll({ files, version, places = PUBLIC, keys, env, waitMs, say }: ReleaseOptions): Promise<boolean> {
  const standings = await Promise.all([...files].map(async ([library, own]) => [library, await standingOf(library, version, own, places)] as const))
  const wrong = standings.filter(([, { is }]) => is === 'taken' || is === 'other')
  for (const [library, { is }] of wrong) say(`${library.name} ${versionAt(library.registry, version)}: it ${STANDINGS[is]}`)
  if (wrong.length > 0) {
    say('nothing was published')
    return false
  }
  const left = [...files.keys()]
  for (const [library, own] of files) {
    const what = `${REGISTRY_NAMES[library.registry]}: ${library.name} ${versionAt(library.registry, version)}`
    try {
      const sent = await publishLibrary(library, version, own, { places, keys, env, waitMs })
      say(`${what} ${sent === 'sent' ? 'is published' : 'was there already, and was not sent again'}`)
      left.shift()
    } catch (error) {
      say(`${what} was not published: ${(error as Error).message}`)
      say(`Not published yet: ${left.map(({ name }) => name).join(', ')}. Run the same job again: it sends these, and none of the others twice.`)
      return false
    }
  }
  return true
}

/** Whether the names are free, for whoever reserves them. */
export async function namesAt(libraries: readonly Library[], version: Version, places: Places = PUBLIC): Promise<Array<{ library: Library; is: Standing['is'] }>> {
  return Promise.all(libraries.map(async (library) => ({ library, is: (await standingOf(library, version, [], places)).is })))
}
