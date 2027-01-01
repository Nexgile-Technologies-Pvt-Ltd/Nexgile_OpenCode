/** Files that somebody hands in as a link (STP-7), on a real PostgreSQL: small ones come in as a copy, large ones stay in a made-up store that is as strict as Amazon S3. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SQL } from 'bun'
import { crc32 } from 'node:zlib'
import { type FakeLargeFiles, type LargeFile, manyRows, ofBytes, startFakeLargeFiles, withFiller } from '../../../../../infra/dev/fake-large-files.ts'
import { createLinkedSystems } from '../../connectors/linked/index.ts'
import { LinkedRefused, type LinkedSystems, NotNow } from '../../contracts/index.ts'
import { StoredCaseFiles } from '../../people/case-files.ts'
import { type FileGiver, type FileRow, getRun, giveFilesToRun, sha256 } from '../../store/index.ts'
import { addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { type FileRefused, type FileRules, Files, type LinkPlaces, scannerAt, USUAL_FILE_RULES } from '../index.ts'
import { TEST_VIRUS, type TestScanner, testClamd } from '../testing/index.ts'

const [KB, MB, GB] = [1024, 1024 ** 2, 1024 ** 3]
const area = 'finance'
const MIA: FileGiver = { kind: 'person', id: 'mia' }
const KEYS = { current: 'first', keys: new Map([['first', new Uint8Array(32).fill(7)]]) }
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

let t: TestStore
let sql: SQL
let away: FakeLargeFiles
let scanner: TestScanner
const clock = new ManualClock()
const rules: { now: FileRules } = { now: USUAL_FILE_RULES }
const errors: string[] = []
const PLACES: LinkPlaces = { plans: { title: 'Store · Plans', connection: 'store', below: 'plans' }, checked: { title: 'Store · Checked', connection: 'store', below: 'plans', looksItself: true } }
let places: LinkPlaces
/** How long each pause was that the Runtime made while the store was away. */
const pauses: number[] = []
let isPatient = true
let systems: LinkedSystems
let files: Files
let cases: StoredCaseFiles

/** Each test has one of its own: a store that asks for a pause has it from all who go there. */
const line = (): LinkedSystems => {
  const { find, look, read } = createLinkedSystems({
    about: async (_, name) => (name === 'store' ? { kind: 'http', system: null, isOfPersons: false, sites: null } : null), ofApp: { reads: () => Promise.reject(new Error('Nobody asks an app.')) },
    connectionOf: async () => ({ settings: { url: away.url, sign_in: 'bearer' }, secret: away.key.replace('Bearer ', '') }),
  })
  return { find, look, read }
}
const program = (more: { patienceMs?: number } = {}): Files => new Files({
  store: t.store, keys: KEYS, clock, rulesOf: () => rules.now, onError: (error) => void errors.push(String(error)),
  links: { placesOf: () => places, systems, pause: async (ms) => { pauses.push(ms); if (!isPatient) throw new Error('The program stops.') }, ...more },
})

beforeAll(async () => {
  t = await createTestStore({ connections: 10, acquireTimeoutMs: 60_000 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  away = startFakeLargeFiles()
  scanner = await testClamd()
  systems = line()
  files = program()
  cases = new StoredCaseFiles({ store: t.store, keys: KEYS, pictures: { isOn: () => true, pages: { read: () => Promise.reject(new Error('there is no picture here')) }, linked: systems } })
})
afterAll(async () => {
  expect(errors).toEqual([])
  await Promise.all([away.stop(), scanner.close(), sql.close()])
  await t.drop()
})
beforeEach(() => {
  Object.assign(systems, line())
  places = PLACES
  rules.now = USUAL_FILE_RULES
  away.files.clear()
  away.fail([])
  away.asked.length = 0
  pauses.length = 0
  isPatient = true
})

const lay = (name: string, file: LargeFile): void => void away.files.set(`plans/${name}`, file)
const linked = async (at: string, more: { by?: FileGiver; place?: string } = {}): Promise<FileRow> => {
  const made = await files.link({ areaId: area, by: MIA, place: 'plans', at, ...more })
  if (made.kind === 'refused') throw new Error(`${made.reason}: ${made.message}`)
  return made.file
}
const reasonOf = async (work: Promise<{ kind: string } | FileRefused>): Promise<string> => {
  const made = await work
  return made.kind === 'refused' ? [(made as FileRefused).reason, (made as FileRefused).why].filter(Boolean).join(' ') : made.kind
}
const looked = async (id: string, patienceMs = 60_000, by = files): Promise<FileRow> => (await by.whenAllLookedAt(area, [id], MIA, patienceMs)).get(id)!
/** A case that has begun with the file. */
async function ofCase(file: FileRow): Promise<{ areaId: string; caseId: string }> {
  const runId = await addTestRun(t.store, area)
  const caseId = (await t.store.inArea(area, (tx) => getRun(tx, runId)))!.caseId
  expect(await t.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id: file.id, field: 'paper' }], { runId, caseId }))).toBe(true)
  return { areaId: area, caseId }
}
const objectsOf = (id: string): string[] => (existsSync(join(t.folder, area, 'files', id)) ? readdirSync(join(t.folder, area, 'files', id)) : [])

/** An archive with these files and a film of zeros behind them, whose sum nobody can know who has not read it. */
function archiveWith(inside: Record<string, Uint8Array>): (filler: number) => { head: Uint8Array; tail: Uint8Array } {
  return (filler) => {
    const [heads, ends]: [Uint8Array[], Uint8Array[]] = [[], []]
    let at = 0
    for (const [name, bytes] of [...Object.entries(inside), ['film.mp4', null] as const]) {
      const size = bytes?.length ?? filler
      const crc = bytes ? crc32(bytes) : 0
      const [local, central] = [Buffer.alloc(30), Buffer.alloc(46)]
      local.writeUInt32LE(0x04034b50, 0)
      central.writeUInt32LE(0x02014b50, 0)
      for (const [head, from] of [[local, 4], [central, 6]] as const) {
        head.writeUInt16LE(20, from)
        head.writeUInt16LE(0x0800, from + 2)
        head.writeUInt32LE(crc, from + 10)
        head.writeUInt32LE(size, from + 14)
        head.writeUInt32LE(size, from + 18)
        head.writeUInt16LE(name.length, from + 22)
      }
      central.writeUInt16LE(20, 4)
      central.writeUInt32LE(at, 42)
      heads.push(local, utf8(name), ...(bytes ? [bytes] : []))
      ends.push(central, utf8(name))
      at += 30 + name.length + size
    }
    const [head, list] = [Buffer.concat(heads), Buffer.concat(ends)]
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(ends.length / 2, 8)
    end.writeUInt16LE(ends.length / 2, 10)
    end.writeUInt32LE(list.length, 12)
    end.writeUInt32LE(at, 16)
    return { head, tail: Buffer.concat([list, end]) }
  }
}

describe('a file that the area takes', () => {
  const REPORT = utf8(`# Hall 2\n\n${'The floor is dry.\n'.repeat(200_000)}`)

  test('comes in as a copy, and is as every other file from then on', async () => {
    lay('Hall 2/report.md', ofBytes(REPORT, 'text/markdown'))
    const file = await linked('Hall 2/report.md')
    expect(file).toMatchObject({ state: 'waiting', name: 'report.md', size: REPORT.length, received: 0, link: { place: 'plans', title: 'Store · Plans', connection: 'store', path: 'Hall 2/report.md', stays: false, looksItself: false } })
    const ready = await looked(file.id)
    expect(ready).toMatchObject({ state: 'ready', received: REPORT.length, digest: sha256(REPORT), type: 'text/markdown', link: { stays: false } })
    // nobody asks the store again
    away.files.clear()
    expect(sha256((await files.whole(area, ready))!)).toBe(sha256(REPORT))
    const scope = await ofCase(ready)
    expect(await cases.read(scope, file.id)).toMatchObject({ kind: 'text', parts: expect.anything() })
  })

  test('the line breaks and the store goes away: it goes on where it was, and nothing of it is fetched twice', async () => {
    lay('report.md', ofBytes(REPORT))
    const file = await linked('report.md')
    away.fail(['cut', 'cut', 'cut', 'cut', 'cut', 'cut'])
    expect(await looked(file.id)).toMatchObject({ state: 'ready', digest: sha256(REPORT) })
    const parts = away.asked.filter(({ status }) => status === 206).map(({ from }) => from)
    // the first megabyte, and then two more at once
    expect([...new Set(parts)]).toEqual([0, MB, 3 * MB])
    expect(parts.length).toBeGreaterThan(4)
  })

  test('the store stays away: the file waits, and the next question goes on behind the parts that are here', async () => {
    lay('report.md', ofBytes(REPORT))
    const file = await linked('report.md')
    // the first part comes through, and then nothing any more
    const one = systems.read
    let reads = 0
    systems.read = (by, asked, from, to, signal) => (++reads > 1 ? Promise.reject(new LinkedRefused('away', 'It gives no answer.')) : one(by, asked, from, to, signal))
    const waits = await looked(file.id, 1_500)
    expect(waits).toMatchObject({ state: 'waiting' })
    expect(waits.received).toBeGreaterThan(0)
    expect(waits.received).toBeLessThan(REPORT.length)
    expect(pauses.slice(0, 4)).toEqual([1_000, 4_000, 15_000, 40_000])
    systems.read = one
    away.asked.length = 0
    expect(await looked(file.id)).toMatchObject({ state: 'ready', digest: sha256(REPORT) })
    expect(Math.min(...away.asked.flatMap(({ from, method }) => (method === 'GET' && from !== null ? [from] : [])))).toBeGreaterThanOrEqual(waits.received - (waits.received % (64 * KB)))
  })

  test('somebody changes it over there while it comes: nobody gets a mixture of two', async () => {
    lay('report.md', ofBytes(REPORT))
    const file = await linked('report.md')
    lay('report.md', ofBytes(REPORT.toReversed()))
    expect(await looked(file.id)).toMatchObject({ state: 'refused', why: 'changed', parts: [], dataKey: null })
    expect(objectsOf(file.id)).toEqual([])
    // the sender hands it in again, and gets the one of now
    expect(await looked((await linked('report.md')).id)).toMatchObject({ state: 'ready', digest: sha256(REPORT.toReversed()) })
  })

  test('it is gone over there, or the account may not read it any more', async () => {
    lay('report.md', ofBytes(REPORT))
    const [gone, closed] = [await linked('report.md'), await linked('report.md')]
    away.files.clear()
    expect(await looked(gone.id)).toMatchObject({ state: 'refused', why: 'not_given', finding: 'not_there' })
    lay('report.md', ofBytes(REPORT))
    away.fail([403])
    expect(await looked(closed.id)).toMatchObject({ state: 'refused', why: 'not_given', finding: 'not_allowed' })
  })

  test('a system that says nothing keeps nobody waiting: the one who hands in hears it, and whoever goes away is not told that the system is away', async () => {
    lay('report.md', ofBytes(REPORT))
    away.fail(['silent'])
    const begun = performance.now()
    expect(await program({ patienceMs: 200 }).link({ areaId: area, by: MIA, place: 'plans', at: 'report.md' })).toMatchObject({ kind: 'refused', reason: 'link_away', why: 'away' })
    expect(performance.now() - begun).toBeLessThan(5_000)
    away.fail(['silent'])
    const gone = new AbortController()
    const asked = files.link({ areaId: area, by: MIA, place: 'plans', at: 'report.md', signal: gone.signal })
    await Bun.sleep(100)
    gone.abort(new Error('The page is closed.'))
    expect(await asked.catch(String)).toEqual('Error: The page is closed.')
    away.fail([])
    expect(await looked((await linked('report.md')).id)).toMatchObject({ state: 'ready' })
  })

  test('a virus in it is found as in every other file, and the row says nothing any more where it lay', async () => {
    lay('bad.txt', ofBytes(TEST_VIRUS))
    rules.now = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', scanner.address) }
    const file = await linked('bad.txt')
    expect(await looked(file.id)).toMatchObject({ state: 'refused', why: 'virus' })
    lay('good.txt', ofBytes(utf8('all is well')))
    const good = await looked((await linked('good.txt')).id)
    expect(good).toMatchObject({ state: 'ready', lookedBy: 'ClamAV' })
    expect(await files.drop(area, good.id, MIA)).toMatchObject({ kind: 'dropped' })
    const [left] = await sql<Array<{ count: number }>>`select count(*)::int as count from linked_files where file_id = ${good.id}`
    expect(left!.count).toBe(0)
  })

  test('two programs look at the same moment: one of them gets it', async () => {
    lay('report.md', ofBytes(REPORT))
    const file = await linked('report.md')
    const other = program()
    const before = away.bytesSent()
    const [one, two] = await Promise.all([looked(file.id), looked(file.id, 60_000, other)])
    // the second one says at once that somebody looks, as with every other file
    expect([one.state, two.state].sort()).toEqual(['ready', 'waiting'])
    expect(await looked(file.id)).toMatchObject({ state: 'ready', digest: sha256(REPORT) })
    expect(away.bytesSent() - before).toBeLessThan(1.5 * REPORT.length)
    await other.stop()
  })
})

describe('a file of three gigabytes', () => {
  const BOOK = utf8('# Rules of the hall\n\nNobody smokes.\n')

  test('stays where it is: only its first and its last places are read, and it counts for nothing here', async () => {
    lay('Hall 2/measurements.csv', manyRows(3 * GB))
    const before = away.bytesSent()
    const file = await linked('Hall 2 / measurements.csv')
    expect(file).toMatchObject({ state: 'waiting', size: 3 * GB, dataKey: null, link: { stays: true } })
    expect(await looked(file.id)).toMatchObject({ state: 'ready', type: 'text/csv', digest: null, lookedBy: null, parts: [], link: { stays: true, path: 'Hall 2/measurements.csv' } })
    expect(away.bytesSent() - before).toBeLessThan(MB)
    expect(objectsOf(file.id)).toEqual([])
  })

  test('an agent gets the begin of it, and is told so', async () => {
    lay('measurements.csv', manyRows(3 * GB))
    const file = await looked((await linked('measurements.csv')).id)
    const scope = await ofCase(file)
    const before = away.bytesSent()
    const read = await cases.read(scope, file.id)
    expect(read).toMatchObject({ kind: 'text', name: 'measurements.csv' })
    if (read?.kind !== 'text') throw new Error('no text')
    expect(read.notes[0]).toBe('The file has 3.0 GB, and stays where it is. Only what stands in its first 16 MB is here.')
    expect(read.parts[0]!.text).toContain('| 0000000001 | hall 2 | 07919.25 |')
    expect(away.bytesSent() - before).toBeLessThan(17 * MB)
  }, 60_000)

  test('a step that wants all rows of it hears that they are too many', async () => {
    lay('measurements.csv', manyRows(3 * GB))
    const file = await looked((await linked('measurements.csv')).id)
    const scope = await ofCase(file)
    const before = away.bytesSent()
    const order = { table: { columns: { row: {}, value: { type: 'decimal' as const } } }, timeZone: 'UTC' }
    expect(await cases.rows(scope, file.id, order)).toMatchObject({ ok: false, code: 'too_large' })
    expect(away.bytesSent() - before).toBeLessThan(40 * MB)
  }, 60_000)

  test('of an archive, only its list and the files that somebody can read come over the line', async () => {
    lay('binder.zip', withFiller(3 * GB, archiveWith({ 'rules.md': BOOK, 'hall/plan.csv': utf8('part,pieces\nP-1,4\n') })))
    const file = await looked((await linked('binder.zip')).id)
    expect(file).toMatchObject({ state: 'ready', type: 'application/zip' })
    const scope = await ofCase(file)
    const before = away.bytesSent()
    const read = await cases.read(scope, file.id)
    if (read?.kind !== 'text') throw new Error(JSON.stringify(read))
    expect(read.parts.map(({ text }) => text).join('\n')).toContain('Nobody smokes.')
    expect(read.files?.map(({ name }) => name)).toEqual(['rules.md', 'hall/plan.csv', 'film.mp4'])
    expect(read.notes).toContain('1 file in it was not read, because it is too large or there are too many: "film.mp4".')
    expect(away.bytesSent() - before).toBeLessThan(4 * MB)
  }, 60_000)

  test('it changes over there while an agent reads it, or is gone: nobody gets what came', async () => {
    lay('binder.zip', withFiller(3 * GB, archiveWith({ 'rules.md': BOOK })))
    const file = await looked((await linked('binder.zip')).id)
    const scope = await ofCase(file)
    const one = systems.read
    systems.read = async (...args) => {
      const bytes = await one(...args)
      lay('binder.zip', withFiller(3 * GB, archiveWith({ 'rules.md': utf8('# Rules of the hall\n\nAll may smoke..\n') })))
      return bytes
    }
    expect(await cases.read(scope, file.id)).toMatchObject({ kind: 'no_text', why: 'changed_there' })
    systems.read = one
    expect(await cases.read(scope, file.id)).toMatchObject({ kind: 'no_text', why: 'changed_there' })
    away.files.clear()
    expect(await cases.read(scope, file.id)).toMatchObject({ kind: 'no_text', why: 'not_given' })
  }, 60_000)

  test('while its system is away, a step waits and nobody says that the file is lost; when it is back, the step reads', async () => {
    lay('binder.zip', withFiller(3 * GB, archiveWith({ 'rules.md': BOOK })))
    const file = await looked((await linked('binder.zip')).id)
    const scope = await ofCase(file)
    const { read } = systems
    let asked = 0
    systems.read = () => (asked++, Promise.reject(new LinkedRefused('away', '"Store" gives no answer now.')))
    const began = performance.now()
    const error = await cases.read(scope, file.id).then(() => null, (thrown: unknown) => thrown)
    // it holds its worker no longer than a line needs that breaks for a moment
    expect([NotNow.is(error), (error as Error).message, asked]).toEqual([true, '"Store" gives no answer now.', 3])
    expect(performance.now() - began).toBeLessThan(10_000)
    // a line that breaks once is no reason to wait
    systems.read = async (...args) => {
      systems.read = read
      return Promise.reject(new LinkedRefused('away', `Nothing of ${args[1].size} bytes came.`))
    }
    expect(await cases.read(scope, file.id)).toMatchObject({ kind: 'text' })
  }, 60_000)

  test('its bytes are not here for whoever needs all of them', async () => {
    lay('binder.zip', withFiller(3 * GB, archiveWith({ 'rules.md': BOOK })))
    const file = await looked((await linked('binder.zip')).id)
    expect(await files.whole(area, file)).toBeNull()
    await expect(Array.fromAsync(files.read(area, file))).rejects.toMatchObject({ name: 'FileElsewhereOnly', message: `The file ${file.id} lies in "Store · Plans", and the Runtime has only a link to it.` })
  })

  test('an area that looks for viruses takes it only from a place that looks itself', async () => {
    lay('binder.zip', withFiller(3 * GB, archiveWith({ 'rules.md': BOOK })))
    rules.now = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', scanner.address) }
    expect(await reasonOf(files.link({ areaId: area, by: MIA, place: 'plans', at: 'binder.zip' }))).toBe('link_not_looked_at')
    expect(await looked((await linked('binder.zip', { place: 'checked' })).id)).toMatchObject({ state: 'ready', lookedBy: 'Store · Checked' })
  })

  test('kinds of which a reader needs all at once are refused above what it can hold', async () => {
    const huge = (begin: Uint8Array): LargeFile => ({ size: 3 * GB, tag: '"huge"', part: (from, to) => { const bytes = new Uint8Array(to - from).fill(0x20); if (from < begin.length) bytes.set(begin.subarray(from, to)); return bytes } })
    lay('photo.png', huge(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])))
    lay('book.pdf', huge(utf8('%PDF-1.7\n')))
    for (const name of ['photo.png', 'book.pdf']) expect([name, await looked((await linked(name)).id)]).toMatchObject([name, { state: 'refused', why: 'too_large' }])
    lay('all.csv', manyRows(101 * GB))
    expect(await reasonOf(files.link({ areaId: area, by: MIA, place: 'plans', at: 'all.csv' }))).toBe('file_too_large')
  })
})

test('what is no link of this area', async () => {
  lay('report.md', ofBytes(utf8('all is well')))
  const link = (place: string, at: string) => reasonOf(files.link({ areaId: area, by: MIA, place, at }))
  expect(await link('others', 'report.md')).toBe('place_unknown')
  expect(await link('constructor', 'report.md')).toBe('place_unknown')
  expect(await link('plans', 'nothing.md')).toBe('link_refused not_there')
  expect(await link('plans', '../report.md')).toBe('link_refused not_below')
  away.fail([403])
  expect(await link('plans', 'report.md')).toBe('link_refused not_allowed')
  lay('empty.md', ofBytes(new Uint8Array()))
  expect(await link('plans', 'empty.md')).toBe('file_empty')
  // another person has no part in it
  const mine = await linked('report.md')
  expect((await files.whenAllLookedAt(area, [mine.id], { kind: 'person', id: 'ben' }, 100)).size).toBe(0)
})
