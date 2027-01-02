/**
 * SRC-10 (#913): a folder of a file share on a real file system: its files in one order over many answers, what is not read, and
 * who may open each file by its access list (which Samba made, see lists.ts).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, toNamespacedPath } from 'node:path'
import { RELAY_LIMITS, RelayItem, RelayReaders } from '@nexgile/platform-client/schemas/relay'
import type { SourceGroup, SourcePrincipal } from '@nexgile/document-systems/readers'
import type { SourceOf } from '../src/config.ts'
import { FileIndex } from '../src/files/index-store.ts'
import { filesSource } from '../src/files/source.ts'
import { walk } from '../src/files/walk.ts'
import type { Source } from '../src/sources.ts'
import { groupNumbered, listNamed, madeUpDirectory, personNumbered, sidNumbered, type MadeUpDirectory } from './lists.ts'

const [ada, ben] = [personNumbered(1101, 'ada'), personNumbered(1102, 'ben')]
const [engineers, visitors] = [groupNumbered(1201, 'Engineers'), groupNumbered(1202, 'Visitors')]
let root: string
let outside: string
let index: FileIndex
let directory: MadeUpDirectory
let listOf: Map<string, Uint8Array>
let clock: number

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relay-share-'))
  outside = mkdtempSync(join(tmpdir(), 'relay-outside-'))
  index = new FileIndex(':memory:')
  directory = madeUpDirectory([ada, ben], new Map<SourceGroup, SourcePrincipal[]>([[engineers, [ada, ben]], [visitors, [ben]]]))
  listOf = new Map()
  clock = Date.now()
})
afterEach(() => {
  index.close()
  for (const folder of [root, outside]) rmSync(folder, { recursive: true, force: true })
})

function put(path: string, text = path, list = 'one group reads', at?: Date): void {
  const place = join(root, path)
  mkdirSync(dirname(place), { recursive: true })
  writeFileSync(place, text)
  if (at) utimesSync(place, at, at)
  // Windows is asked for a file under the name that may be longer than 260 characters
  listOf.set(toNamespacedPath(place), listNamed(list))
}
const source = (over: Partial<SourceOf<'files'>> = {}, dir: MadeUpDirectory | null = directory): Source =>
  filesSource({ kind: 'files', ref: 'share', name: 'Share', path: root, permissions: 'windows', shareReaders: 'everyone', directory: 'ad', leaveOut: [], ...over }, { index, directory: dir, lists: (path) => listOf.get(path) ?? null, now: () => clock, secondLookMs: 30 })
/** Nobody may read the file any more, this account neither. Windows has no modes: there the right is denied in the list of the file. */
function close(path: string): void {
  if (process.platform === 'win32') execFileSync('icacls', [path, '/deny', '*S-1-1-0:(RD)'], { stdio: 'pipe' })
  else chmodSync(path, 0)
}
/** Everybody of the company, as a group: its people are read from the directory. */
const EVERYBODY = { kind: 'group' as const, externalId: 'company', name: null }
const never = new AbortController().signal

/** Everything, over as many answers as it takes. */
async function all(from: Source, run: string = crypto.randomUUID()): Promise<RelayItem[]> {
  const items: RelayItem[] = []
  let marker: string | null = null
  for (let i = 0; i < 100; i++) {
    const page = await from.list(marker, run, never)
    items.push(...page.items.map((item) => RelayItem.parse(item)))
    if (!page.more) return items
    marker = page.marker
  }
  throw new Error('no end')
}
const paths = (items: RelayItem[]) => items.map((i) => [...(i.folderPath ?? []), i.name].join('/'))

describe('the list', () => {
  test('holds each file once, with its folders, its size and its time', async () => {
    const at = new Date('2026-03-04T05:06:07.000Z')
    put('Plan für Ulm.md', '# Plan', 'one group reads', at)
    put('Süd/Halle 3/Aufmaß 📐.txt', 'twelve bytes')
    mkdirSync(join(root, 'empty folder'))
    const items = await all(source())
    expect(paths(items)).toEqual(['Plan für Ulm.md', 'Süd/Halle 3/Aufmaß 📐.txt'])
    expect(items[0]).toMatchObject({ sizeBytes: 6, modifiedAt: at.toISOString(), version: `${at.getTime()}-6`, url: null, contentType: expect.stringContaining('markdown') })
  })

  test('is in the order of the paths, so a place in it is one after a restart too', async () => {
    const made = ['a/z.txt', 'a.txt', 'a b/x.txt', 'a-b.txt', 'a/b/c.txt', 'a/b.txt', 'B.txt', 'ä.txt', 'a/a/a/a.txt', 'zz/1.txt', 'zz/10.txt', 'zz/2.txt']
    for (const path of made) put(path)
    for (const limit of [1, 2, 3, 5, 50]) {
      const found: string[] = []
      let after: string | null = null
      for (;;) {
        const page = await walk(root, after, { limit, isLeftOut: () => false, deadline: Infinity, signal: never, now: Date.now })
        found.push(...page.files.map((f) => f.path))
        after = page.last
        if (!page.more) break
      }
      expect(found).toEqual(made.toSorted())
    }
  })

  test('goes on although files and folders came and went between two answers', async () => {
    for (let i = 0; i < 10; i++) put(`f${i}/x.txt`)
    const opts = { limit: 4, isLeftOut: () => false, deadline: Infinity, signal: never, now: Date.now }
    const first = await walk(root, null, opts)
    expect(first).toMatchObject({ last: 'f3/x.txt', more: true })
    rmSync(join(root, 'f3'), { recursive: true })
    rmSync(join(root, 'f5'), { recursive: true })
    put('f1/new.txt')
    put('f4/a.txt')
    const second = await walk(root, first.last, opts)
    expect(second.files.map((f) => f.path)).toEqual(['f4/a.txt', 'f4/x.txt', 'f6/x.txt', 'f7/x.txt'])
  })

  test('ends early when it takes long, and never without a file', async () => {
    for (let i = 0; i < 5; i++) put(`${i}.txt`)
    const page = await walk(root, null, { limit: 100, isLeftOut: () => false, deadline: 0, signal: never, now: () => 1 })
    expect(page).toMatchObject({ files: [{ path: '0.txt' }], more: true })
  })

  test(`has at most ${RELAY_LIMITS.itemsPerList} files an answer`, async () => {
    for (let i = 0; i < RELAY_LIMITS.itemsPerList + 3; i++) writeFileSync(join(root, `${i}.txt`), 'x')
    const page = await source().list(null, 'run', never)
    expect([page.items.length, page.more]).toEqual([RELAY_LIMITS.itemsPerList, true])
    expect(await all(source())).toHaveLength(RELAY_LIMITS.itemsPerList + 3)
  })

  test('leaves out what programs leave behind, and the folders that the file names', async () => {
    for (const path of ['~$Plan.docx', '.~lock.Plan.odt#', 'Thumbs.db', 'desktop.ini', '.DS_Store', '._Plan.docx', 'x.tmp', '$RECYCLE.BIN/S-1/x.txt', 'System Volume Information/x', '~snapshot/hourly/Plan.txt', 'Private/x.txt', 'Süd/Private/y.txt', 'Süd/Old/z.txt', 'Plan.txt', '~Plan.txt']) put(path)
    expect(paths(await all(source({ leaveOut: ['\\private\\', 'Süd/OLD'] })))).toEqual(['Plan.txt', 'Süd/Private/y.txt', '~Plan.txt'])
  })

  test('does not follow links, so nothing outside the folder is in it', async () => {
    put('Plan.txt')
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(outside, join(root, 'elsewhere'))
    symlinkSync(join(outside, 'secret.txt'), join(root, 'secret.txt'))
    symlinkSync(root, join(root, 'round'))
    expect(paths(await all(source()))).toEqual(['Plan.txt'])
  })

  test('an empty file is in it and is not copied', async () => {
    put('empty.txt', '')
    expect(await all(source())).toMatchObject([{ name: 'empty.txt', leftOut: 'empty_file' }])
  })

  test('of a folder that was never filled is empty; of one that is empty now it is no list, because a share that is not mounted looks so', async () => {
    expect(await all(source())).toEqual([])
    put('Plan.txt')
    await all(source())
    unlinkSync(join(root, 'Plan.txt'))
    await expect(source().list(null, 'x', never)).rejects.toMatchObject({ code: 'unavailable' })
    rmSync(root, { recursive: true })
    await expect(source().list(null, 'x', never)).rejects.toMatchObject({ code: 'unavailable' })
  })

  test('names a renamed file by the id it had, and a replaced one by that of its path', async () => {
    put('Plan.txt')
    put('Notes.txt')
    const before = new Map((await all(source())).map((i) => [i.name, i.externalId]))
    renameSync(join(root, 'Plan.txt'), join(root, 'Plan 2.txt'))
    writeFileSync(join(root, 'next'), 'new text')
    renameSync(join(root, 'next'), join(root, 'Notes.txt'))
    const after = new Map((await all(source())).map((i) => [i.name, i.externalId]))
    expect(after.get('Plan 2.txt')).toBe(before.get('Plan.txt')!)
    expect(after.get('Notes.txt')).toBe(before.get('Notes.txt')!)
  })

  test('names a file whose name is only spelled in another way by the id it had', async () => {
    put('plan.txt')
    const [before] = await all(source())
    renameSync(join(root, 'plan.txt'), join(root, 'Plan.txt'))
    expect(await all(source())).toMatchObject([{ name: 'Plan.txt', externalId: before!.externalId }])
  })

  test('two names of one file are two files', async () => {
    put('a.txt')
    linkSync(join(root, 'a.txt'), join(root, 'b.txt'))
    expect(new Set((await all(source())).map((i) => i.externalId)).size).toBe(2)
  })
})

describe('an original', () => {
  const idOf = async (from: Source, name: string) => (await all(from)).find((i) => i.name === name)!.externalId
  const textOf = async (from: Source, externalId: string) => {
    const { body, ...rest } = await from.read({ externalId, version: null }, never)
    return { text: await new Response(body).text(), ...rest }
  }

  test('is read by its id, with the version of what is read', async () => {
    put('Plan.txt', 'first')
    const id = await idOf(source(), 'Plan.txt')
    const at = new Date('2026-05-05T10:00:00.000Z')
    put('Plan.txt', 'second text', 'one group reads', at)
    expect(await textOf(source(), id)).toEqual({ text: 'second text', version: `${at.getTime()}-11`, modifiedAt: at.toISOString() })
  })

  test('that somebody still writes is no half document: it is left for the next run, before its bytes and in the middle of them', async () => {
    const line = 'A line of the report.\n'
    put('Report.txt', line.repeat(1_000))
    const id = await idOf(source(), 'Report.txt')
    const growing = setInterval(() => appendFileSync(join(root, 'Report.txt'), line), 3)
    try {
      await expect(textOf(source(), id)).rejects.toMatchObject({ code: 'being_edited' })
    } finally {
      clearInterval(growing)
    }
    const { body } = await source().read({ externalId: id, version: null }, never)
    appendFileSync(join(root, 'Report.txt'), line)
    await expect(new Response(body).text()).rejects.toMatchObject({ code: 'being_edited' })
    // nobody writes any more
    const { text, version } = await textOf(source(), id)
    expect([text.length % line.length, version?.endsWith(`-${text.length}`)]).toEqual([0, true])
  })

  test('that was changed long ago is read at once, and a clock there that goes ahead holds nothing up for long', async () => {
    put('Plan.txt', 'plan', 'one group reads', new Date(clock - 3_600_000))
    put('Ahead.txt', 'ahead', 'one group reads', new Date(clock + 7_200_000))
    const [plan, ahead] = [await idOf(source(), 'Plan.txt'), await idOf(source(), 'Ahead.txt')]
    expect((await textOf(source(), ahead)).text).toBe('ahead')
    const from = filesSource({ kind: 'files', ref: 'share', name: 'Share', path: root, permissions: 'none', leaveOut: [] } as never, { index, directory: null, lists: () => null, now: () => clock, secondLookMs: 60_000 })
    expect((await textOf(from, plan)).text).toBe('plan')
  })

  test('is not there for an id that no list named, or when it is gone', async () => {
    put('Plan.txt')
    const id = await idOf(source(), 'Plan.txt')
    for (const other of ['Plan.txt', '../../etc/passwd', '/etc/passwd', 'x'.repeat(40), '']) await expect(source().read({ externalId: other, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
    unlinkSync(join(root, 'Plan.txt'))
    await expect(source().read({ externalId: id, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('is not read through a link that was put in its place, or in the place of its folder', async () => {
    put('Plan.txt')
    put('Süd/Notes.txt')
    const items = await all(source())
    writeFileSync(join(outside, 'Notes.txt'), 'secret')
    unlinkSync(join(root, 'Plan.txt'))
    symlinkSync(join(outside, 'Notes.txt'), join(root, 'Plan.txt'))
    rmSync(join(root, 'Süd'), { recursive: true })
    symlinkSync(outside, join(root, 'Süd'))
    for (const { externalId } of items) await expect(source().read({ externalId, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
  })

  test.skipIf(process.getuid?.() === 0)('that the account may not read is blocked, and the others go on', async () => {
    put('Plan.txt')
    const id = await idOf(source(), 'Plan.txt')
    close(join(root, 'Plan.txt'))
    await expect(source().read({ externalId: id, version: null }, never)).rejects.toMatchObject({ code: 'blocked' })
  })
})

describe('who may open a file', () => {
  const readersOf = async (from: Source, wide = true, groups: Array<{ externalId: string; name: string | null }> = []) => {
    const items = await all(from)
    const read = RelayReaders.parse(await from.readers({ items: items.map(({ externalId }) => ({ externalId, attachedTo: null })), groups, wide }, never))
    return { byName: Object.fromEntries(items.map((i) => [i.name, read.files.find((f) => f.externalId === i.externalId)])), ...read }
  }
  const idOf = (number: number) => `sid:${sidNumbered(number)}`

  test('is what the access list of the file says', async () => {
    put('a.txt')
    put('b.txt', 'b', 'everyone reads')
    put('c.txt', 'c', 'nobody')
    const { byName, unknownKinds } = await readersOf(source())
    expect(byName).toEqual({
      'a.txt': { externalId: expect.any(String), layers: [[{ kind: 'group', externalId: idOf(1201), name: 'Engineers' }]] },
      'b.txt': { externalId: expect.any(String), layers: [[EVERYBODY]] },
      'c.txt': { externalId: expect.any(String), layers: [[]] },
    })
    expect(unknownKinds).toEqual([])
  })

  test('is closed for a file without a list, and for one that has a kind we do not know', async () => {
    put('a.txt', 'a', 'no list')
    put('b.txt', 'b', 'an entry of an object')
    put('c.txt')
    listOf.delete(toNamespacedPath(join(root, 'c.txt')))
    const { byName, unknownKinds } = await readersOf(source())
    for (const file of Object.values(byName)) expect(file).toEqual({ externalId: expect.any(String), reason: 'unknown_kind' })
    expect(unknownKinds.toSorted()).toEqual(['access entry 5', 'no access list'])
  })

  test('needs a place in the list of the share too', async () => {
    put('a.txt', 'a', 'everyone reads')
    const { byName } = await readersOf(source({ shareReaders: ['EXAMPLE\\Visitors', 'EXAMPLE\\ada', 'EXAMPLE\\Nobody'] }))
    expect(byName['a.txt']).toMatchObject({ layers: [[EVERYBODY], [{ kind: 'group', name: 'Visitors' }, { kind: 'person', address: 'ada@example.test' }]] })
    // names that the directory does not know let nobody in
    expect((await readersOf(source({ shareReaders: ['EXAMPLE\\Nobody'] }))).byName['a.txt']).toMatchObject({ layers: [[EVERYBODY], []] })
  })

  test('the people of a group that was asked for, also of one without a person', async () => {
    put('a.txt', 'a', 'a person is denied first')
    const from = source()
    const { byName } = await readersOf(from)
    const [[group]] = (byName['a.txt'] as unknown as { layers: [[{ externalId: string }]] }).layers
    expect(group.externalId).toStartWith('but:')
    const { groups } = await readersOf(from, true, [{ externalId: group.externalId, name: null }, { externalId: idOf(1201), name: 'Engineers' }, { externalId: 'but:unknown', name: null }])
    expect(groups).toMatchObject([
      { externalId: group.externalId, members: [{ kind: 'person', address: 'ada@example.test' }] },
      { externalId: idOf(1201), members: [{ address: 'ada@example.test' }, { address: 'ben@example.test' }] },
      { externalId: 'but:unknown', members: [], problem: 'unread' },
    ])
  })

  test('asks the directory once for a group that many files name', async () => {
    for (let i = 0; i < 40; i++) put(`${i}.txt`)
    await readersOf(source())
    expect(directory.asked).toEqual([`find ${sidNumbered(1201)}`])
  })

  test('is said of no file when the directory does not answer', async () => {
    put('a.txt')
    directory.away = true
    const { files, stopped } = await readersOf(source())
    expect([files.filter((f) => 'layers' in f), stopped]).toEqual([[], 'unavailable'])
  })

  test('is not known when the file says "none"', async () => {
    put('a.txt')
    const { byName } = await readersOf(source({ permissions: 'none' }, null))
    expect(byName['a.txt']).toEqual({ externalId: expect.any(String), reason: 'no_right' })
  })
})

describe('how the share is', () => {
  test('can be read, with its readers; without them; and not at all', async () => {
    listOf.set(root, listNamed('one group reads'))
    expect(await source().check(never)).toEqual({ problem: null, readers: 'all' })
    listOf.delete(root)
    expect(await source().check(never)).toEqual({ problem: null, readers: 'none' })
    listOf.set(root, listNamed('one group reads'))
    directory.away = true
    expect(await source().check(never)).toEqual({ problem: null, readers: 'none' })
    expect(await source({}, null).check(never)).toEqual({ problem: null, readers: 'none' })
    expect(await source({ path: join(root, 'not there') }).check(never)).toEqual({ problem: 'places_closed', readers: 'none' })
  })
})
