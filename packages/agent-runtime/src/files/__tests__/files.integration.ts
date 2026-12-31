/** Files that come in to begin a run, on a real PostgreSQL and a folder: in parts, over lines that break, with a look into each of them. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SQL } from 'bun'
import { FolderObjects, giveFilesToRun, listTroubles, sha256, StoreError, type FileGiver, type FileRow } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { type FileRefused, Files, type FilesOptions, type FileRules, MOST_OF_A_FILE, scannerAt, USUAL_FILE_RULES, USUAL_MOST_OF_AN_AREA } from '../index.ts'
import { TEST_VIRUS, type TestScanner, testClamd } from '../testing/index.ts'

const HOUR = 3_600_000
const area = 'finance'
const MIA: FileGiver = { kind: 'person', id: 'mia' }
const keysOf = (current: string, ...bytes: Array<[string, number]>) => ({ current, keys: new Map(bytes.map(([name, byte]) => [name, new Uint8Array(32).fill(byte)])) })

let t: TestStore
let sql: SQL
let scanner: TestScanner
const clock = new ManualClock()
const rules: { now: FileRules } = { now: USUAL_FILE_RULES }
const errors: string[] = []
/** One program. Several of them have the store together. */
const program = (change: Partial<FilesOptions> = {}): Files =>
  new Files({ store: t.store, keys: keysOf('first', ['first', 7]), clock, rulesOf: () => rules.now, onError: (error) => void errors.push(String(error)), ...change })
let files: Files

beforeAll(async () => {
  t = await createTestStore({ connections: 10, acquireTimeoutMs: 60_000 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  scanner = await testClamd()
  files = program()
})
afterAll(async () => {
  expect(errors).toEqual([])
  expect(scanner.wrong).toEqual([])
  await scanner.close()
  await sql.close()
  await t.drop()
})
/** The rules of the area while `work` goes on. */
async function under<T>(change: Partial<FileRules>, work: () => Promise<T>): Promise<T> {
  rules.now = { ...USUAL_FILE_RULES, ...change }
  try {
    return await work()
  } finally {
    rules.now = USUAL_FILE_RULES
  }
}
const scanned = <T>(work: () => Promise<T>) => under({ scanner: scannerAt('clamd', scanner.address) }, work)

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')
/** A PDF as far as its signs go, with bytes in it that never repeat. */
function pdf(size: number, seed = 1): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let at = 0, one = seed; at < size; at++) bytes[at] = one = (one * 1_103 + 12_345) % 255
  bytes.set(PDF.subarray(0, 9))
  bytes.set(Buffer.from('\n%%EOF\n'), size - 7)
  return bytes
}
async function* pieces(bytes: Uint8Array, size = 65_536): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
}
async function* breaking(bytes: Uint8Array, after: number): AsyncGenerator<Uint8Array> {
  yield* pieces(bytes.subarray(0, after))
  throw new Error('The line broke.')
}
const begun = async (size: number, change: Partial<Parameters<Files['begin']>[0]> = {}, by = files): Promise<FileRow> => {
  const result = await by.begin({ areaId: area, by: MIA, name: 'invoice.pdf', type: 'application/pdf', size, ...change })
  if (result.kind === 'refused') throw new Error(result.message)
  return result.file
}
const receive = (file: { id: string }, bytes: AsyncIterable<Uint8Array>, from = 0, by = files) => by.receive({ areaId: area, id: file.id, by: MIA, from, bytes })
/** A file that has come in and was looked at. */
async function handedIn(bytes: Uint8Array, change: Partial<Parameters<Files['begin']>[0]> = {}): Promise<FileRow> {
  const file = await begun(bytes.length, change)
  const result = await files.receive({ areaId: area, id: file.id, by: change.by ?? MIA, from: 0, bytes: pieces(bytes) })
  if (result.kind === 'refused') throw new Error(result.message)
  return files.whenLookedAt(area, result.file, 10_000)
}
const problemOf = (result: { kind: string }): string => (result as FileRefused).reason ?? result.kind
const bytesHere = (id: string): string[] => {
  try {
    return readdirSync(join(t.folder, area, 'files', id))
  } catch {
    return []
  }
}
const rowOf = async (id: string) => ((await sql`select * from files where id = ${id}`) as Array<Record<string, unknown>>)[0]

describe('a file comes in', () => {
  test('in parts, and is there as it was sent, with its kind, its size and its digest', async () => {
    const bytes = pdf(3_300_000)
    const file = await begun(bytes.length, { digest: sha256(bytes), type: 'image/png' })
    expect(file).toMatchObject({ state: 'coming', name: 'invoice.pdf', type: 'image/png', size: bytes.length, received: 0, until: new Date(clock.now().getTime() + 24 * HOUR), runId: null })
    const result = await receive(file, pieces(bytes))
    expect(result).toMatchObject({ kind: 'received', file: { state: 'waiting', received: bytes.length } })
    const ready = await files.whenLookedAt(area, (result as { file: FileRow }).file, 10_000)
    expect(ready).toMatchObject({ state: 'ready', type: 'application/pdf', digest: sha256(bytes), hasPassword: false, lookedBy: null, why: null, parts: [{ size: 1_048_576 }, { size: 1_048_576 }, { size: 1_048_576 }, { size: 154_272 }] })
    expect(Buffer.compare((await files.whole(area, ready))!, bytes)).toBe(0)
  })

  test('nobody who has the folder, the database or both reads a word of it', async () => {
    const words = 'The sum of this made-up invoice is 4711 euros.'
    const file = await handedIn(new TextEncoder().encode(words), { name: 'sum.txt' })
    expect(file).toMatchObject({ state: 'ready', type: 'text/plain' })
    const [part] = bytesHere(file.id)
    const kept = readFileSync(join(t.folder, area, 'files', file.id, part!))
    expect(kept.includes('invoice')).toBe(false)
    const row = await rowOf(file.id)
    expect(Buffer.from(row!.data_key as Uint8Array).length).toBeGreaterThan(40)
    // and a part does not open at another place, nor in another file
    const other = await handedIn(new TextEncoder().encode(words), { name: 'sum.txt' })
    const objects = new FolderObjects(t.folder)
    await objects.put(`${area}/files/${other.id}/${bytesHere(other.id)[0]}`, new Uint8Array(kept))
    expect(await files.whole(area, other)).toBeNull()
  })

  test('a line that breaks loses nothing: the sender goes on behind what is here', async () => {
    const bytes = pdf(2_500_000, 5)
    const file = await begun(bytes.length)
    await expect(receive(file, breaking(bytes, 1_500_000))).rejects.toThrow('The line broke.')
    expect(await files.get(area, file.id, MIA)).toMatchObject({ state: 'coming', received: 1_500_000 })
    // a little too far back, or too far on, is no place to go on
    for (const from of [0, 1_499_999, 1_500_001]) expect(await receive(file, pieces(bytes.subarray(from)), from)).toMatchObject({ kind: 'refused', reason: 'other_place', received: 1_500_000 })
    await expect(receive(file, breaking(bytes.subarray(1_500_000), 0), 1_500_000)).rejects.toThrow('The line broke.')
    expect(await receive(file, pieces(bytes.subarray(1_500_000)), 1_500_000)).toMatchObject({ kind: 'received', file: { received: bytes.length } })
    const ready = await files.whenLookedAt(area, (await files.get(area, file.id, MIA))!, 10_000)
    expect(ready.digest).toBe(sha256(bytes))
    // the answer to the last part was lost, and it is sent once more
    expect(await receive(file, pieces(bytes.subarray(1_500_000)), 1_500_000)).toMatchObject({ kind: 'received', file: { state: 'ready' } })
  })

  test.each(['full', 'unreachable'] as const)('the store of the bytes is %s in the middle: the parts that are here stay, and the sender goes on behind them', async (code) => {
    const bytes = pdf(4_500_000, 7)
    const file = await begun(bytes.length)
    const [objects, parts] = [t.store.objects, [] as string[]]
    const put = objects.put.bind(objects)
    objects.put = (key, sealed, digest) => {
      if (parts.length === 2) return Promise.reject(new StoreError(code, 'Nothing was written.'))
      parts.push(key)
      return put(key, sealed, digest)
    }
    try {
      // it may come once more while nothing changed: nothing is lost by that either
      for (const from of [0, 2 * 1_048_576]) await expect(receive(file, pieces(bytes.subarray(from)), from)).rejects.toMatchObject({ name: 'StoreError', code })
    } finally {
      objects.put = put
    }
    expect(await files.get(area, file.id, MIA)).toMatchObject({ state: 'coming', received: 2 * 1_048_576 })
    expect(bytesHere(file.id).length).toBe(2)
    expect(await receive(file, pieces(bytes.subarray(2 * 1_048_576)), 2 * 1_048_576)).toMatchObject({ kind: 'received', file: { received: bytes.length } })
    expect(await files.whenLookedAt(area, (await files.get(area, file.id, MIA))!, 10_000)).toMatchObject({ state: 'ready', digest: sha256(bytes) })
  })

  test('two lines with the same file: it is there once, and right', async () => {
    const bytes = pdf(3_000_000, 9)
    const file = await begun(bytes.length)
    const results = await Promise.all([receive(file, pieces(bytes)), receive(file, pieces(bytes), 0, program()), receive(file, pieces(bytes))])
    expect(results.filter((one) => one.kind === 'received').length).toBeGreaterThanOrEqual(1)
    for (const one of results) if (one.kind === 'refused') expect(one.reason).toBe('other_place')
    const ready = await files.whenLookedAt(area, (await files.get(area, file.id, MIA))!, 10_000)
    expect([ready.state, ready.digest]).toEqual(['ready', sha256(bytes)])
  })

  test('0 bytes, exactly the limit, one byte more', async () => {
    expect(problemOf(await files.begin({ areaId: area, by: MIA, name: 'a.pdf', size: 0 }))).toBe('file_empty')
    expect(problemOf(await files.begin({ areaId: area, by: MIA, name: 'a.pdf', size: USUAL_MOST_OF_AN_AREA + 1 }))).toBe('file_too_large')
    const largest = await handedIn(pdf(USUAL_MOST_OF_AN_AREA), { size: USUAL_MOST_OF_AN_AREA })
    expect([largest.state, largest.parts.length]).toEqual(['ready', 50])
    const bytes = pdf(2_000)
    const file = await begun(bytes.length)
    expect(await receive(file, pieces(pdf(2_001)))).toMatchObject({ kind: 'refused', reason: 'more_than_said', message: 'More bytes came than the 2000 that were said at the beginning. Begin with a new file.' })
    const short = await begun(bytes.length)
    expect(await receive(short, pieces(bytes.subarray(0, 1_999)))).toMatchObject({ kind: 'received', file: { state: 'coming', received: 1_999 } })
  }, 60_000)

  test('an area can take files of 100 MB, and none that is larger by a byte', async () => {
    await under({ sizes: { file: MOST_OF_A_FILE, start: null } }, async () => {
      expect(await files.begin({ areaId: area, by: MIA, name: 'a.pdf', size: MOST_OF_A_FILE + 1 })).toMatchObject({ kind: 'refused', reason: 'file_too_large', message: 'This file is larger than 100 MB, and nothing takes such a file here.' })
      const largest = await handedIn(pdf(MOST_OF_A_FILE), { size: MOST_OF_A_FILE })
      expect([largest.state, largest.type, largest.parts.length]).toEqual(['ready', 'application/pdf', 100])
    })
  }, 60_000)

  test('an area can take less than usual from people, programs, events and for its knowledge bases, and what a run at work gets still comes in', async () => {
    await under({ sizes: { file: 10_000_000, start: null } }, async () => {
      const begins = (by: FileGiver, size: number, forBase = false) => files.begin({ areaId: area, by, name: 'a.pdf', size, forBase }).then(problemOf)
      for (const by of [MIA, { kind: 'api', id: 'key-less' }, { kind: 'event', id: 'orders' }] as FileGiver[]) expect([by.kind, await begins(by, 10_000_000), await begins(by, 10_000_001)]).toEqual([by.kind, 'begun', 'file_too_large'])
      expect(await begins(MIA, 10_000_001, true)).toBe('file_too_large')
      const connection: FileGiver = { kind: 'connection', id: 'shop' }
      expect([await begins(connection, USUAL_MOST_OF_AN_AREA), await begins(connection, USUAL_MOST_OF_AN_AREA + 1)]).toEqual(['begun', 'file_too_large'])
    })
  })

  test('a sender who does not know the size says where it ends', async () => {
    const file = await begun(1_000_000)
    const end = (bytes: Uint8Array, id = file.id) => files.receive({ areaId: area, id, by: MIA, from: 0, bytes: pieces(bytes), isEnd: true })
    expect(await end(PDF)).toMatchObject({ kind: 'received', file: { state: 'waiting', size: PDF.length, received: PDF.length } })
    const empty = await begun(1_000_000)
    expect(problemOf(await end(new Uint8Array(0), empty.id))).toBe('file_empty')
    expect(await rowOf(empty.id)).toBeUndefined()
  })

  test('a name with slashes, dots, emoji, 300 characters and signs that turn the writing', async () => {
    const nameOf = async (name: string) => (await begun(10, { name })).name
    expect(await nameOf('C:\\papers\\Rechnung März 🧾.pdf')).toBe('Rechnung März 🧾.pdf')
    expect(await nameOf('../../etc/passwd')).toBe('passwd')
    expect(await nameOf('فاتورة <b>1</b>.pdf')).toBe('b>.pdf')
    expect(await nameOf('invoice\u202efdp.exe\u0000"')).toBe('invoicefdp.exe')
    const long = await nameOf(`${'🧾'.repeat(300)}.pdf`)
    expect([[...long].length, long.endsWith('🧾….pdf')]).toEqual([200, true])
    for (const name of ['', ' ', '..', 'folder/', '\u0000']) expect(problemOf(await files.begin({ areaId: area, by: MIA, name, size: 10 }))).toBe('file_name')
  })
})

describe('who may do what with a file', () => {
  test('only who gave it: not another person, not a key with the same number, not another area', async () => {
    const file = await handedIn(PDF)
    for (const by of [{ kind: 'person', id: 'ben' }, { kind: 'api', id: 'mia' }, { kind: 'event', id: 'mia' }] as const) {
      expect(await files.get(area, file.id, by)).toBeNull()
      expect(problemOf(await files.receive({ areaId: area, id: file.id, by, from: 0, bytes: pieces(PDF) }))).toBe('file_unknown')
      expect(problemOf(await files.drop(area, file.id, by))).toBe('file_unknown')
      expect((await files.of(area, [file.id], by)).size).toBe(0)
    }
    expect(await files.get('sales', file.id, MIA)).toBeNull()
    for (const id of ['', 'file-1', `${file.id}x`, '../finance']) expect(await files.get(area, id, MIA)).toBeNull()
    expect([...(await files.of(area, [file.id, file.id, 'nothing'], MIA)).keys()]).toEqual([file.id])
  })

  test('nobody fills the store: at most 200 unused files and 2 GB, counted for each giver alone, also when they come at once', async () => {
    const by: FileGiver = { kind: 'api', id: 'key-full' }
    const many = await Promise.all(Array.from({ length: 205 }, () => files.begin({ areaId: area, by, name: 'a.pdf', size: 1 })))
    expect(many.filter((one) => one.kind === 'begun').length).toBe(200)
    expect(many.find((one) => one.kind === 'refused')).toMatchObject({ reason: 'too_many_files' })
    expect(problemOf(await files.begin({ areaId: area, by: MIA, name: 'a.pdf', size: 1 }))).toBe('begun')
    const large: FileGiver = { kind: 'api', id: 'key-large' }
    const sizes = await Promise.all(Array.from({ length: 41 }, () => files.begin({ areaId: area, by: large, name: 'a.pdf', size: USUAL_MOST_OF_AN_AREA })))
    expect(sizes.filter((one) => one.kind === 'begun').length).toBe(40)
    // one that goes makes room
    const { file } = many.find((one) => one.kind === 'begun') as { file: FileRow }
    expect(problemOf(await files.drop(area, file.id, by))).toBe('dropped')
    expect(problemOf(await files.begin({ areaId: area, by, name: 'a.pdf', size: 1 }))).toBe('begun')
    // whoever has 200 of them for runs can still bring documents to a knowledge base
    expect(problemOf(await files.begin({ areaId: area, by, name: 'a.pdf', size: 1 }))).toBe('too_many_files')
    expect(problemOf(await files.begin({ areaId: area, by, name: 'a.pdf', size: 1, forBase: true }))).toBe('begun')
  })
})

describe('the look into a file', () => {
  test('a virus: refused, its bytes are gone, and the record, the operators and the sender know it', () => scanned(async () => {
    const bytes = pdf(1_300_000, 3)
    bytes.set(TEST_VIRUS, 1_200_000)
    const file = await handedIn(bytes)
    expect(file).toMatchObject({ state: 'refused', why: 'virus', finding: 'Eicar-Test-Signature', lookedBy: 'ClamAV', digest: sha256(bytes), parts: [], dataKey: null })
    expect(bytesHere(file.id)).toEqual([])
    const [event] = (await sql`select type, actor_kind, actor_id, details from area_events where area_id = ${area} and type = 'file.refused'`) as Array<Record<string, unknown>>
    expect(event).toEqual({ type: 'file.refused', actor_kind: 'person', actor_id: 'mia', details: { file: file.id, why: 'virus', found: 'Eicar-Test-Signature', digest: sha256(bytes), lookedBy: 'ClamAV' } })
    const troubles = await t.store.inArea(area, (tx) => listTroubles(tx))
    expect(troubles.filter(({ code }) => code === 'files.virus')).toMatchObject([{ about: { file: file.id }, times: 1 }])
    expect(JSON.stringify([event, troubles])).not.toContain('invoice.pdf')
  }))

  test('a clean one says who looked, and what arrives there is the file', () => scanned(async () => {
    const bytes = pdf(1_100_000, 4)
    const file = await handedIn(bytes)
    expect(file).toMatchObject({ state: 'ready', lookedBy: 'ClamAV' })
    expect(Buffer.compare(scanner.seen.at(-1)!, bytes)).toBe(0)
  }))

  test('another file than the one that its sender meant, and one that is two kinds at once', async () => {
    expect(await handedIn(PDF, { digest: sha256('another file') })).toMatchObject({ state: 'refused', why: 'changed', digest: sha256(PDF) })
    const both = Buffer.concat([Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1'), Buffer.alloc(20), PDF])
    const file = await handedIn(new Uint8Array(both), { name: 'photo.gif' })
    expect(file).toMatchObject({ state: 'refused', why: 'two_kinds', type: 'image/gif', finding: 'application/pdf' })
    expect(bytesHere(file.id)).toEqual([])
  })

  test('a file that the program for viruses does not take is refused with its words', () => scanned(async () => {
    scanner.says = 'INSTREAM size limit exceeded. ERROR\0'
    try {
      expect(await handedIn(PDF)).toMatchObject({ state: 'refused', why: 'not_taken', finding: expect.stringContaining('StreamMaxLength') })
    } finally {
      scanner.says = null
    }
  }))

  test('the program for viruses is away: files wait, and go on when it is back', async () => {
    const away = await testClamd()
    await away.close()
    const file = await under({ scanner: scannerAt('clamd', away.address) }, async () => {
      const waiting = await handedIn(PDF)
      expect(waiting).toMatchObject({ state: 'waiting', received: PDF.length })
      // asking again tries again
      expect(await files.whenLookedAt(area, waiting, 10_000)).toMatchObject({ state: 'waiting' })
      const [trouble] = (await t.store.inArea(area, (tx) => listTroubles(tx))).filter(({ code }) => code === 'files.scanner_away')
      expect(trouble).toMatchObject({ times: 1, message: expect.stringContaining('Files wait until it does.') })
      return waiting
    })
    await scanned(async () => expect(await files.whenLookedAt(area, file, 10_000)).toMatchObject({ state: 'ready', lookedBy: 'ClamAV' }))
    expect((await t.store.inArea(area, (tx) => listTroubles(tx))).filter(({ code }) => code === 'files.scanner_away')).toEqual([])
  })

  test('or the area refuses them', async () => {
    const away = await testClamd()
    await away.close()
    await under({ scanner: scannerAt('clamd', away.address), whenAway: 'refuse' }, async () => {
      const file = await handedIn(PDF)
      expect(file).toMatchObject({ state: 'refused', why: 'not_looked_at', lookedBy: null })
      expect(bytesHere(file.id)).toEqual([])
    })
    await scanned(async () => void (await handedIn(PDF)))
  })

  test('bytes that are gone from the object store, or were changed there', async () => {
    const file = await begun(PDF.length)
    await receive(file, pieces(PDF))
    await new FolderObjects(t.folder).put(`${area}/files/${file.id}/${bytesHere(file.id)[0]}`, new Uint8Array(40))
    expect(await files.whenLookedAt(area, (await files.get(area, file.id, MIA))!, 10_000)).toMatchObject({ state: 'refused', why: 'lost' })
  })

  test('two programs look at the same file: it happens once', () => scanned(async () => {
    const before = scanner.seen.length
    const file = await begun(PDF.length)
    const { file: waiting } = (await receive(file, pieces(PDF))) as { file: FileRow }
    const others = [files, program(), program(), files]
    const seen = await Promise.all(others.map((one) => one.whenLookedAt(area, waiting, 10_000)))
    expect(seen.some(({ state }) => state === 'ready')).toBe(true)
    expect((await files.get(area, file.id, MIA))!.state).toBe('ready')
    expect(scanner.seen.length - before).toBe(1)
  }))

  test('a program that died in the middle of a look: another one does it 30 seconds later, and not before', async () => {
    const file = await begun(PDF.length)
    const { file: waiting } = (await receive(file, pieces(PDF))) as { file: FileRow }
    await sql`update files set busy_until = ${new Date(clock.now().getTime() + 30_000)} where id = ${file.id}`
    expect(await files.whenLookedAt(area, waiting, 10_000)).toMatchObject({ state: 'waiting' })
    await clock.advance(30_000)
    expect(await files.whenLookedAt(area, waiting, 10_000)).toMatchObject({ state: 'ready' })
  })
})

describe('what nobody uses goes', () => {
  test('24 hours after the last byte, with its bytes; one of a run stays', async () => {
    const own = new Files({ store: t.store, keys: keysOf('first', ['first', 7]), clock, rulesOf: () => ({ ...USUAL_FILE_RULES, keepUnusedMs: 2 * HOUR }), onError: (error) => void errors.push(String(error)) })
    const [old, coming, used] = [await handedIn(PDF), await begun(PDF.length), await handedIn(PDF)]
    const releaseId = await addTestRelease(t.store, area)
    const runId = await addTestRun(t.store, area, { releaseId })
    const [{ case_id: caseId }] = (await sql`select case_id from runs where id = ${runId}`) as [{ case_id: string }]
    expect(await t.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id: used.id, field: 'invoice' }], { runId, caseId }))).toBe(true)
    expect(await t.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id: used.id, field: 'invoice' }], { runId, caseId }))).toBe(false)
    expect(problemOf(await files.drop(area, used.id, MIA))).toBe('file_used')

    await clock.advance(23 * HOUR)
    await own.receive({ areaId: area, id: coming.id, by: MIA, from: 0, bytes: pieces(PDF.subarray(0, 10)) })
    await clock.advance(1 * HOUR)
    await files.cleanUp(area)
    expect(await rowOf(old.id)).toBeUndefined()
    expect(bytesHere(old.id)).toEqual([])
    // its last byte came an hour ago
    expect((await files.get(area, coming.id, MIA))!.received).toBe(10)
    await clock.advance(1 * HOUR)
    await files.cleanUp(area)
    expect(await rowOf(coming.id)).toBeUndefined()
    expect(await files.get(area, used.id, MIA)).toMatchObject({ state: 'ready', runId, caseId, field: 'invoice', until: null })
    expect(bytesHere(used.id).length).toBe(1)
  })

  test('a deletion that was stopped in the middle goes on', async () => {
    const file = await handedIn(PDF)
    await sql`update files set state = 'gone', data_key = null, key_id = null where id = ${file.id}`
    expect(await files.get(area, file.id, MIA)).toBeNull()
    await files.cleanUp(area)
    expect(await rowOf(file.id)).toBeUndefined()
    expect(bytesHere(file.id)).toEqual([])
  })
})
