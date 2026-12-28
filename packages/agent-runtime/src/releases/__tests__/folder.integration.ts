/** The folder whose releases are installed by themselves (RTM-6), with files on the disk and a PostgreSQL of this machine. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { appendFile, mkdir, mkdtemp, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { getActiveRelease, listAreaEvents, listReleases, listTroubles, noteTrouble, StoreError, type AreaTx } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { ALLOWED_MEANWHILE_MS, COPYING_MS, LOOK_EVERY_MS } from '../folder.ts'
import { LARGEST_RELEASE, ReleaseFolder, StoredReleases } from '../index.ts'
import { type TestKey, testKey, testRelease } from '../testing/index.ts'

let t: TestStore
let sql: SQL
let key: TestKey
let whole: Uint8Array
let area: string
let folder: string
let clock: ManualClock
let releases: StoredReleases
let lines: string[]
let count = 0

const NAME = 'refund-1.0.0.release.tar.gz'
const at = (name: string) => join(folder, name)
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
/** As a program makes it at its start. */
const watching = (into: Pick<StoredReleases, 'install'> = releases) => {
  const say = (event: string, fields: object) => void lines.push([event, ...Object.entries(fields).filter(([name]) => name === 'file' || name === 'reason' || name === 'code').map(([, value]) => String(value))].join(' '))
  return new ReleaseFolder({ areaId: area, folder, releases: into, clock, log: { info: say, warn: say } })
}
/** As the program looks: again and again, a few seconds apart. */
async function looks(one: ReleaseFolder, ms: number): Promise<void> {
  for (let passed = 0; passed <= ms; passed += LOOK_EVERY_MS) {
    await one.look()
    await clock.advance(LOOK_EVERY_MS)
  }
}
const versions = async () => (await inArea((tx) => listReleases(tx))).map(({ version }) => version).sort()
const events = async () => (await inArea((tx) => listAreaEvents(tx, { limit: 200 }))).reverse().map(({ type, details }) => [type, details.from, details.reason].filter(Boolean).join(' '))
const troubles = async () => (await inArea((tx) => listTroubles(tx))).map(({ code, about, times }) => ({ code, file: about.file, times }))

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 2 })
  key = await testKey()
  whole = await testRelease(key)
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  area = `folder-${++count}`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
  folder = await mkdtemp(join(tmpdir(), 'releases-'))
  clock = new ManualClock()
  lines = []
  releases = new StoredReleases({ store: t.store, clock, keys: [key.trust], models: () => ({ main: 'made-up' }), isForTests: () => false })
})
afterEach(() => rm(folder, { recursive: true, force: true }))

test('a file that came to rest is installed at the second look, and does not become active', async () => {
  await writeFile(at(NAME), whole)
  const one = watching()
  await one.look()
  expect(await versions()).toEqual([])
  await one.look()
  const [release] = await inArea((tx) => listReleases(tx))
  expect({ ...release }).toMatchObject({ version: '1.0.0', state: 'installed', installedBy: `folder:${NAME}` })
  expect(await inArea((tx) => getActiveRelease(tx, 'refund'))).toBeNull()
  await looks(one, 60_000)
  expect(await events()).toEqual([`release.installed ${NAME}`])
  expect(lines).toEqual([`release_installed ${NAME}`])
})

test('a file that is still being copied waits, and leaves no word of it when it is there', async () => {
  const one = watching()
  const part = Math.ceil(whole.length / 5)
  for (let from = 0; from < whole.length; from += part) {
    // each part hangs for a while: size and time stay the same between the looks
    await appendFile(at(NAME), whole.subarray(from, from + part))
    if (from + part < whole.length) await looks(one, 20_000)
    expect(await versions()).toEqual([])
  }
  await looks(one, LOOK_EVERY_MS)
  expect(await versions()).toEqual(['1.0.0'])
  expect(await events()).toEqual([`release.installed ${NAME}`])
  expect(await troubles()).toEqual([])
})

test('a copy that hangs for minutes is refused once, also after new starts, and is installed when the rest came', async () => {
  await writeFile(at(NAME), whole.subarray(0, 900))
  await looks(watching(), COPYING_MS * 2)
  expect(await events()).toEqual([`release.refused ${NAME} not_a_release`])
  expect(await troubles()).toEqual([{ code: 'release.refused', file: NAME, times: 1 }])
  // an operator took note of it, and the program starts anew
  const [trouble] = await inArea((tx) => listTroubles(tx))
  expect(trouble!.message).toStartWith(`The file "${NAME}" in the folder for releases is not installed. `)
  await inArea((tx) => noteTrouble(tx, trouble!.id, { by: 'olga', at: clock.now(), times: 1 }))
  const again = watching()
  await looks(again, COPYING_MS * 2)
  expect(await troubles()).toEqual([])
  expect(await events()).toHaveLength(1)

  await writeFile(at(NAME), whole)
  await looks(again, LOOK_EVERY_MS)
  expect(await events()).toEqual([`release.refused ${NAME} not_a_release`, `release.installed ${NAME}`])
})

test('a release of a key that nobody trusts is refused at once, and the next file goes on', async () => {
  await writeFile(at('a.tar.gz'), await testRelease(await testKey('Somebody'), { version: '0.9.0' }))
  await writeFile(at(NAME), whole)
  await looks(watching(), LOOK_EVERY_MS)
  expect(await events()).toEqual(['release.refused a.tar.gz unknown_key', `release.installed ${NAME}`])
  expect(lines).toEqual(['release_refused a.tar.gz unknown_key', `release_installed ${NAME}`])
})

test('only files that are releases by their name are read, also through a link', async () => {
  await writeFile(at('readme.txt'), 'hello')
  await writeFile(at(`.${NAME}.Xy12.tar.gz`), 'on its way')
  await mkdir(at('old.tar.gz'))
  await mkdir(at('..data'))
  await writeFile(join(at('..data'), NAME), whole)
  await symlink(join('..data', NAME), at(NAME))
  await symlink('nowhere', at('gone.tar.gz'))
  await looks(watching(), COPYING_MS * 2)
  expect(await events()).toEqual([`release.installed ${NAME}`])
  expect(await troubles()).toEqual([])
})

test('another file under the same name is looked at, and one that was taken away and came back too', async () => {
  await writeFile(at(NAME), whole)
  const one = watching()
  await looks(one, LOOK_EVERY_MS)
  await writeFile(at('next'), await testRelease(key, { version: '1.1.0' }))
  await rename(at('next'), at(NAME))
  await looks(one, LOOK_EVERY_MS)
  expect(await versions()).toEqual(['1.0.0', '1.1.0'])
  await rm(at(NAME))
  await looks(one, LOOK_EVERY_MS)
  await writeFile(at(NAME), whole)
  await looks(one, LOOK_EVERY_MS)
  expect(await events()).toHaveLength(2)
})

test('a file larger than any release is refused without reading all of it', async () => {
  await writeFile(at('disk.tar.gz'), '')
  await truncate(at('disk.tar.gz'), LARGEST_RELEASE * 40)
  let most = 0
  await looks(watching({ install: (input) => ((most = Math.max(most, input.archive.length)), releases.install(input)) }), COPYING_MS + LOOK_EVERY_MS)
  expect(most).toBe(LARGEST_RELEASE + 1)
  expect(await events()).toEqual(['release.refused disk.tar.gz not_a_release'])
})

test('two programs that watch one folder install it once and refuse it once', async () => {
  await writeFile(at('a.tar.gz'), await testRelease(await testKey('Somebody')))
  await writeFile(at(NAME), whole)
  const both = [watching(), watching()]
  for (let i = 0; i < 2; i++) await Promise.all(both.map((one) => one.look()))
  expect((await events()).sort()).toEqual([`release.installed ${NAME}`, 'release.refused a.tar.gz unknown_key'])
})

test('a folder or a database that is away is said once, and the files are installed when it is back', async () => {
  await writeFile(at(NAME), whole)
  await rename(folder, `${folder}-away`)
  let isAway = true
  const one = watching({ install: (input) => (isAway ? Promise.reject(new StoreError('unreachable', 'away')) : releases.install(input)) })
  const over = new AbortController()
  const running = one.run(over.signal)
  /** Lets the round that has begun come to its end, and starts the next one. */
  const round = async () => {
    while (clock.open === 0) await Bun.sleep(1)
    await clock.advance(LOOK_EVERY_MS)
  }
  for (let i = 0; i < 3; i++) await round()
  await rename(`${folder}-away`, folder)
  for (let i = 0; i < 4; i++) await round()
  while (clock.open === 0) await Bun.sleep(1)
  expect(lines).toEqual(['releases_folder_not_read ENOENT', 'releases_folder_read_again', 'releases_folder_not_read unreachable'])
  isAway = false
  await round()
  while (clock.open === 0) await Bun.sleep(1)
  expect(lines.slice(3)).toEqual([`release_installed ${NAME}`, 'releases_folder_read_again'])
  over.abort()
  await running
  expect(await versions()).toEqual(['1.0.0'])
})

test('a release with scripts is installed as soon as code may run in the area, and is refused once until then (SBX-2)', async () => {
  let why: string | null = 'No code may run here.'
  const into = new StoredReleases({ store: t.store, clock, keys: [key.trust], models: () => ({ main: 'made-up' }), isForTests: () => false, whyNoCode: async () => why })
  await writeFile(at(NAME), await testRelease(key, { add: { 'scripts/count.py': 'def run(input):\n    return 1\n' } }))
  const one = watching(into)
  await looks(one, 3 * ALLOWED_MEANWHILE_MS)
  expect(await versions()).toEqual([])
  expect(lines).toEqual([`release_refused ${NAME} code_not_allowed`])
  expect(await events()).toEqual([`release.refused ${NAME} code_not_allowed`])
  expect(await troubles()).toEqual([{ code: 'release.refused', file: NAME, times: 1 }])
  why = null
  await looks(one, ALLOWED_MEANWHILE_MS)
  expect(await versions()).toEqual(['1.0.0'])
  expect(lines.at(-1)).toStartWith(`release_installed ${NAME}`)
})
