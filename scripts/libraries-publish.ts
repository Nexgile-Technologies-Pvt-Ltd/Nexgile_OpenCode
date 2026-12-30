/**
 * `bun run libraries:publish`: the four libraries for programs and the two kits on npm, PyPI, Maven Central and NuGet (RDY-5,
 * docs/agents/publish-libraries.md).
 *
 *   bun run libraries:publish --dry-run [--version 1.8.0]     everything but the release: build, check, send to registries on this machine, install, run
 *   bun run libraries:publish --build --out <folder>          builds and checks only, and leaves the files
 *   bun run libraries:publish names                           whether the six names are free
 *   bun run libraries:publish mark-wrong 1.8.0 --reason "…"   marks a version as wrong, as far as each registry lets a program do it
 *   bun run libraries:publish note 1.8.0                      writes into the list of the Console and of Studio that every registry has it
 *   bun run libraries:publish --version 1.8.0 --from <folder> publishes. Only the workflow on GitHub can, after a person has approved it
 *
 *   --only npm-runtime,pypi-adk   some of them      --offline   does not ask the real registries      --keep   leaves agents:dev for the next run
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compareVersions, type LibraryRelease } from '../packages/agent-spec/src/program-libraries/releases.ts'
import { type ClientsWorld, startWorld } from './agent-clients/world.ts'
import { whyNot } from './libraries/gate.ts'
import { type Library, LIBRARIES, REGISTRY_NAMES, REPOSITORY, type Version, versionAt, versionOf } from './libraries/packages.ts'
import { askPublic, buildAll, dryRun, filesFrom, missingFor, namesAt, publishAll, report } from './libraries/publish.ts'
import { keysOf, markWrong, type Places, PUBLIC, standingOf } from './libraries/registries.ts'

export const RELEASES_FILE = join(REPOSITORY, 'packages/agent-spec/src/program-libraries/releases.json')

export interface Around {
  env: Record<string, string | undefined>
  say: (line: string) => void
  places: Places
  releasesFile: string
}
const AROUND: Around = { env: process.env, say: console.log, places: PUBLIC, releasesFile: RELEASES_FILE }

class WrongUse extends Error {}

const releasesIn = (file: string): LibraryRelease[] => JSON.parse(readFileSync(file, 'utf8')) as LibraryRelease[]
function writeReleases(file: string, releases: LibraryRelease[]): void {
  writeFileSync(file, `${JSON.stringify(releases.sort((one, other) => compareVersions(other.version, one.version)), null, 2)}\n`)
}

/** Without a version, a preview of the release that comes next. */
function versionFor(text: string | undefined, { env, releasesFile }: Around): Version {
  if (text !== undefined) return versionOf(text)
  const [, tag] = /^refs\/tags\/agents-v(.+)$/.exec(env.GITHUB_REF ?? '') ?? []
  if (tag !== undefined) return versionOf(tag)
  const [newest] = releasesIn(releasesFile)
  const [major, minor] = newest === undefined ? [1, -1] : newest.version.split('.').map(Number)
  return versionOf(`${major}.${minor! + 1}.0-rc.1`)
}

function chosen(only: string | undefined): readonly Library[] {
  if (only === undefined) return LIBRARIES
  const ids = only.split(',')
  const unknown = ids.filter((id) => !LIBRARIES.some((library) => library.id === id))
  if (unknown.length > 0) throw new WrongUse(`${unknown.join(', ')}: there are ${LIBRARIES.map(({ id }) => id).join(', ')}`)
  return LIBRARIES.filter(({ id }) => ids.includes(id))
}

/** An empty folder for the files, so that nothing of an earlier build goes with them. */
function emptyFolder(path: string): string {
  const folder = resolve(path)
  mkdirSync(folder, { recursive: true })
  if (readdirSync(folder).length > 0) throw new WrongUse(`${folder} is not empty`)
  return folder
}

/** 0: all of it is good. 1: something is not. 2: wrong use. */
export async function librariesPublish(args: string[], around: Around = AROUND): Promise<number> {
  const { say, env, places, releasesFile } = around
  try {
    const { values: flags, positionals: [what, ofVersion, ...more] } = parseArgs({
      args, allowPositionals: true,
      options: { 'dry-run': { type: 'boolean' }, build: { type: 'boolean' }, version: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' }, from: { type: 'string' }, reason: { type: 'string' }, offline: { type: 'boolean' }, keep: { type: 'boolean' } },
    })
    if (more.length > 0) throw new WrongUse(`"${more.join(' ')}" is too much`)
    const libraries = chosen(flags.only)

    if (what === 'names') {
      const says = { free: 'is free', new: 'is ours', same: 'is ours', partly: 'is ours', other: 'is ours', taken: 'belongs to somebody else' } as const
      for (const { library, is } of await namesAt(libraries, versionFor(flags.version, around), places)) {
        // Maven Central has no names but the groups, and a group belongs to whoever proves the domain
        say(`${REGISTRY_NAMES[library.registry]}: ${library.name} ${library.registry === 'maven' ? `goes with the domain ${library.name.split(':')[0]!.split('.').reverse().join('.')}` : says[is]}`)
      }
      return 0
    }
    if (what === 'mark-wrong') {
      if (ofVersion === undefined || !flags.reason) throw new WrongUse('Which version, and why? mark-wrong 1.8.0 --reason "It loses files"')
      const version = versionOf(ofVersion)
      const keys = flags['dry-run'] ? {} : keysOf(env)
      for (const library of libraries) {
        const { isMarked, says } = await markWrong(library, version, flags.reason, { places, keys })
        say(`${REGISTRY_NAMES[library.registry]}: ${library.name} ${versionAt(library.registry, version)} ${isMarked ? 'is marked as wrong' : 'is not marked'}: ${says}`)
      }
      if (flags['dry-run']) return 0
      const releases = releasesIn(releasesFile)
      const release = releases.find((one) => one.version === version.text)
      if (!release) say(`${version.text} is not in our own list, so no page shows it`)
      else {
        release.wrong = flags.reason
        writeReleases(releasesFile, releases)
        say(`Our own list says it too: commit ${releasesFile}`)
      }
      return 0
    }
    if (what === 'note') {
      if (ofVersion === undefined) throw new WrongUse('Which version? note 1.8.0')
      const version = versionOf(ofVersion)
      if (version.isPreview) throw new WrongUse(`${version.text} is only for trying: no page offers it`)
      const lacking = (await Promise.all(LIBRARIES.map(async (library) => ((await standingOf(library, version, [], places)).is === 'same' ? null : `${REGISTRY_NAMES[library.registry]} does not have ${library.name} ${versionAt(library.registry, version)}`)))).filter((one) => one !== null)
      lacking.forEach(say)
      if (lacking.length > 0) return 1
      const releases = releasesIn(releasesFile)
      if (!releases.some((one) => one.version === version.text)) writeReleases(releasesFile, [...releases, { version: version.text }])
      say(`Every registry has ${version.text}. Commit ${releasesFile}, and the pages show the one line`)
      return 0
    }
    if (what !== undefined) throw new WrongUse(`"${what}": there are names, mark-wrong and note`)

    const version = versionFor(flags.version, around)
    const from = flags.from === undefined ? undefined : resolve(flags.from)
    if (from !== undefined && !existsSync(from)) throw new WrongUse(`${from} is not there`)

    if (flags.build) {
      if (flags.out === undefined) throw new WrongUse('Where to? --build --out <folder>')
      const missing = missingFor(libraries)
      missing.forEach(say)
      if (missing.length > 0) return 1
      const rows = await buildAll(libraries, version, { out: emptyFolder(flags.out) })
      const notAsked = flags.offline ? [] : await askPublic(rows, version, places)
      report(rows, version, say)
      notAsked.forEach(say)
      say('nothing was published')
      return rows.every(({ problems }) => problems.length === 0) ? 0 : 1
    }
    if (flags['dry-run']) {
      let world: Promise<ClientsWorld> | null = null
      try {
        return (await dryRun({ libraries, version, ...(flags.out !== undefined && { out: emptyFolder(flags.out) }), ...(from !== undefined && { from }), world: () => (world ??= startWorld(() => {}, flags.keep)), ask: flags.offline ? null : places, say })) ? 0 : 1
      } finally {
        await (world as Promise<ClientsWorld> | null)?.then((one) => one.end(flags.keep), () => {})
      }
    }

    // the real thing
    if (from === undefined || flags.version === undefined) throw new WrongUse('What it does without publishing: --dry-run. To publish, the workflow says --version and --from')
    const against = await whyNot(version, env)
    if (against.length > 0) {
      against.forEach(say)
      say('nothing was published')
      return 1
    }
    const files = filesFrom(from, libraries)
    // once more, because what goes out now stays for ever
    const rows = await buildAll(libraries, version, { out: from, from })
    if (rows.some(({ problems }) => problems.length > 0)) {
      report(rows, version, say)
      say('nothing was published')
      return 1
    }
    return (await publishAll({ files, version, places, keys: keysOf(env), env, say })) ? 0 : 1
  } catch (error) {
    if (!(error instanceof WrongUse) && (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') !== true) throw error
    say((error as Error).message)
    return 2
  }
}

if (import.meta.main) process.exit(await librariesPublish(Bun.argv.slice(2)))
