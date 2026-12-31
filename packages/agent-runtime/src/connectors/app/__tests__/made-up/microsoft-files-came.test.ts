/**
 * The starts of SharePoint at the made-up Microsoft 365 (ACT-3, #2137): a file came into a library or was changed there, and the same for an entry of a list.
 * Each look gets what the one before has kept, as the Runtime does it.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, APP, EDDIE, microsoftWorld, MIA } from './microsoft-world.ts'

const w = microsoftWorld()
const MINUTE = 60_000
const site = 'https://fabrikam.sharepoint.com/sites/finance'
/** The number of the library "Documents". */
let DOCUMENTS = ''
const APPROVALS = `${site}/Lists/Approvals`
const adams = (path: string, text = path, more: JsonObject = {}) => w.tell('file', { in: 'Finance', path, text, by: 'adam', ...more })

beforeEach(async () => {
  await w.tell('site', { site: 'Finance', app: 'write' })
  DOCUMENTS = (await w.out('find-libraries', { site }))[0].library
})

/** Looks minute by minute, with what the look before has kept. */
function watch(start: 'file-came' | 'list-item-came', chosen: JsonObject) {
  let remembered: JsonObject | null = null
  let last = w.now()
  const look = async () => {
    const found = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start, version: '1', since: last, until: w.now(), chosen, remembered } as never)
    if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
    last = w.now()
    remembered = found.remember as JsonObject
    return found
  }
  const all: any[] = []
  return {
    all,
    kept: () => remembered as any,
    /** What so many minutes bring, one look a minute. */
    async after(minutes: number): Promise<any[]> {
      const told: any[] = []
      for (let at = 0; at < minutes; at++) {
        w.later(MINUTE)
        for (let more = true; more; ) {
          const found = await look()
          told.push(...found.entries.map(({ name, output }) => ({ ...output, id: name })))
          more = found.more === true
        }
      }
      all.push(...told)
      return told
    },
    begin: look,
  }
}
const begun = async (start: Parameters<typeof watch>[0], chosen: JsonObject) => {
  const one = watch(start, chosen)
  expect((await one.begin()).entries).toEqual([])
  return one
}
const names = (found: any[]) => found.map(({ name }) => name).sort()
const says = async (start: Parameters<typeof watch>[0], chosen: JsonObject, words: string | RegExp) => expect(watch(start, chosen).begin()).rejects.toThrow(words)

describe('a file came', () => {
  test('each new one once, when somebody has left it alone, with who and where', async () => {
    await adams('Old.docx')
    const one = await begun('file-came', { library: DOCUMENTS })
    await adams('Incoming/4711.pdf')
    expect(await one.after(1)).toEqual([])
    const [came, ...others] = await one.after(2)
    expect(others).toEqual([])
    expect(came).toMatchObject({ isNew: true, name: '4711.pdf', path: 'Incoming/4711.pdf', changedBy: ADAM, link: expect.stringContaining('https://') })
    // the file opens with what the start has given
    expect(await w.out('read-file', { file: came.file, library: came.library })).toMatchObject({ name: '4711.pdf' })
    expect(await one.after(5)).toEqual([])
  })
  test('somebody who saves again and again starts one run, not ten', async () => {
    const one = await begun('file-came', { library: DOCUMENTS, changes: true })
    for (let save = 0; save < 5; save++) {
      await adams('Offer.docx', `Version ${save}`)
      expect(await one.after(1)).toEqual([])
    }
    const [came] = await one.after(3)
    expect([came.name, came.isNew, one.all.length]).toEqual(['Offer.docx', true, 1])
    await adams('Offer.docx', 'Much later')
    const [changed] = await one.after(4)
    expect([changed.isNew, changed.id === came.id, one.all.length]).toEqual([false, false, 2])
  })
  test('with a longer rest, it waits so long', async () => {
    const one = await begun('file-came', { library: DOCUMENTS, quiet: 30 })
    await adams('Slow.docx')
    expect(await one.after(29)).toEqual([])
    expect(names(await one.after(2))).toEqual(['Slow.docx'])
  })
  test('one that was only changed counts when somebody wants it', async () => {
    await adams('Old.docx')
    w.later(5 * MINUTE)
    const [only, both] = [await begun('file-came', { library: DOCUMENTS }), await begun('file-came', { library: DOCUMENTS, changes: true })]
    w.later(5 * MINUTE)
    await adams('Old.docx', 'Changed')
    expect(await only.after(4)).toEqual([])
    expect((await both.after(1)).map(({ name, isNew }) => [name, isNew])).toEqual([['Old.docx', false]])
  })
  test('what is thrown away before anybody looks, what an office program puts beside it, and folders start nothing', async () => {
    const one = await begun('file-came', { library: DOCUMENTS })
    for (const path of ['Away.docx', 'x.tmp', '~WRL001.tmp', '.~lock.a.odt#']) await adams(path)
    const gone = (await w.out('find-files', { library: DOCUMENTS })).find(({ name }: any) => name === 'Away.docx')
    await w.out('delete-file', { file: gone.file, library: DOCUMENTS })
    await w.out('make-folder', { library: DOCUMENTS, name: 'New folder' })
    expect(await one.after(4)).toEqual([])
  })
  test('the own ones start nothing, or a workflow that puts files there would start itself again', async () => {
    const [others, all] = [await begun('file-came', { library: DOCUMENTS }), await begun('file-came', { library: DOCUMENTS, own: true })]
    await w.out('put-file', { library: DOCUMENTS, content: w.file('Mine.txt', 'x') })
    expect(await others.after(4)).toEqual([])
    expect(names(await all.after(1))).toEqual(['Mine.txt'])
  })
  test('only those that end like this, however somebody writes it', async () => {
    const all = []
    for (const ending of ['pdf', '.PDF', '*.pdf', ' pdf ']) all.push(await begun('file-came', { library: DOCUMENTS, ending }))
    for (const path of ['A.pdf', 'B.PDF', 'C.docx', 'pdf', 'D.xpdf']) await adams(path)
    w.later(3 * MINUTE)
    for (const one of all) expect(names(await one.after(1))).toEqual(['A.pdf', 'B.PDF'])
  })
})

describe('in one folder', () => {
  test('a new file counts there, not one beside it or below it', async () => {
    await adams('Incoming/Old.pdf')
    const one = await begun('file-came', { library: DOCUMENTS, folder: 'Incoming' })
    for (const path of ['Beside.pdf', 'Incoming/New.pdf', 'Incoming/2027/Below.pdf']) await adams(path)
    expect(names(await one.after(4))).toEqual(['New.pdf'])
  })
  test('one that somebody moves in is new, one that is moved out and in again too, and a renamed one is not', async () => {
    await adams('Incoming/Old.pdf')
    await adams('Far/Moved.pdf')
    w.later(30 * MINUTE)
    const one = await begun('file-came', { library: DOCUMENTS, folder: 'Incoming' })
    const moves = (path: string, to: string) => w.tell('file', { in: 'Finance', path, to })
    await moves('Far/Moved.pdf', 'Incoming')
    expect((await one.after(3)).map(({ name, isNew, path }) => [name, isNew, path])).toEqual([['Moved.pdf', true, 'Incoming/Moved.pdf']])
    await moves('Incoming/Moved.pdf', 'Far')
    expect(await one.after(2)).toEqual([])
    const old = (await w.out('find-files', { library: DOCUMENTS, folder: 'Incoming' })).find(({ name }: any) => name === 'Old.pdf')
    await w.out('rename-file', { file: old.file, library: DOCUMENTS, name: 'Older.pdf' })
    await adams('Incoming/Older.pdf', 'Changed too')
    expect(await one.after(4)).toEqual([])
    // the Runtime knows this one by its number, so it does not start twice for the same file
    await moves('Far/Moved.pdf', 'Incoming')
    expect((await one.after(3)).map(({ id }) => id)).toEqual([one.all[0].id])
  })
  test('a folder that is not there is said at once', async () => {
    await says('file-came', { library: DOCUMENTS, folder: 'Nowhere' }, /Nowhere/)
    await says('file-came', { library: `${DOCUMENTS}x` }, /no library with this number.*find-libraries/)
  })
})

describe('Microsoft has forgotten the mark', () => {
  test('nothing that was there starts again, and what came since starts once', async () => {
    for (let at = 0; at < 30; at++) await adams(`Old ${at}.pdf`)
    w.later(10 * MINUTE)
    const [library, folder] = [await begun('file-came', { library: DOCUMENTS, changes: true }), await begun('file-came', { library: DOCUMENTS, folder: 'Incoming' }).catch(() => null)]
    expect(folder).toBeNull()
    await adams('New.pdf')
    await w.tell('sharepoint', { forget_changes: true })
    expect(names(await library.after(4))).toEqual(['New.pdf'])
    await adams('Newer.pdf')
    expect(names(await library.after(4))).toEqual(['Newer.pdf'])
  })
  test('for an entry of a list too', async () => {
    await w.tell('list_item', { list: 'Approvals', fields: { Title: 'Old' }, by: 'adam' })
    w.later(10 * MINUTE)
    const one = await begun('list-item-came', { list: APPROVALS, changes: true })
    await w.tell('list_item', { list: 'Approvals', fields: { Title: 'New' }, by: 'adam' })
    await w.tell('list', { forget_changes: true })
    expect((await one.after(4)).map(({ title }) => title)).toEqual(['New'])
  })
})

test('more files than one look tells: each comes once, none is lost', async () => {
  const one = await begun('file-came', { library: DOCUMENTS })
  for (let at = 0; at < 450; at++) await adams(`Scan ${at}.pdf`, 'x')
  await one.after(5)
  expect(new Set(one.all.map(({ name }) => name)).size).toBe(450)
  expect(one.all).toHaveLength(450)
  expect(one.kept().waits).toEqual([])
}, 60_000)

describe('an entry of a list came', () => {
  beforeEach(() => w.tell('site', { site: 'Finance', app: 'manage' }))
  const entry = (fields: JsonObject, more: JsonObject = {}) => w.tell('list_item', { list: 'Approvals', fields, by: 'eddie', ...more })
  test('with what stands in its columns, once, and changed ones when somebody wants them', async () => {
    await w.out('add-list-column', { list: APPROVALS, name: 'Größe', kind: 'choices', choices: ['A', 'B'] })
    const { id: old } = await entry({ Title: 'Old' })
    w.later(5 * MINUTE)
    const [fresh, both] = [await begun('list-item-came', { list: APPROVALS }), await begun('list-item-came', { list: APPROVALS, changes: true })]
    await entry({ Title: 'New', Due: '2027-04-01T07:00:00Z' })
    await entry({ Title: 'Old, changed' }, { id: old })
    const [came, ...others] = await fresh.after(4)
    expect(others).toEqual([])
    expect(came).toMatchObject({ isNew: true, title: 'New', madeBy: EDDIE, changedBy: EDDIE, fields: expect.arrayContaining([{ field: 'Title', name: 'Title', value: 'New' }]) })
    // the workflow goes on with this entry
    expect(await w.out('read-list-item', { list: came.list, item: came.item })).toMatchObject({ title: 'New' })
    expect((await both.after(1)).map(({ title, isNew }) => [title, isNew]).sort()).toEqual([['New', true], ['Old, changed', false]])
    await entry({ Title: 'Old, changed again' }, { id: old })
    expect(await fresh.after(4)).toEqual([])
    expect((await both.after(1)).map(({ title }) => title)).toEqual(['Old, changed again'])
  })
  test('folders, own entries and those that are gone again start nothing', async () => {
    const one = await begun('list-item-came', { list: APPROVALS })
    await entry({ Title: 'A folder' }, { is_folder: true })
    await w.out('make-list-item', { list: APPROVALS, more: { Title: 'Mine' } })
    const { id } = await entry({ Title: 'Gone' })
    await w.out('delete-list-item', { list: APPROVALS, item: String(id) })
    expect(await one.after(4)).toEqual([])
  })
  test('a list that is not there is said at once', () => says('list-item-came', { list: `${site}/Lists/Nothing` }, /Nothing|no list/))
})

describe('while one is read', () => {
  /** Something happens right before the first question about one file or one entry. */
  const before = (of: RegExp, what: () => Promise<unknown> | Response) => {
    let isDone = false
    w.onTheWay(async ([method, { pathname }], send) => {
      if (isDone || method !== 'GET' || !of.test(pathname)) return send()
      isDone = true
      const said = await what()
      return said instanceof Response ? said : send()
    })
  }
  const kinds = [
    ['file-came', () => ({ library: DOCUMENTS }), /\/items\/[^/]+$/, () => adams('Bill.pdf')],
    ['list-item-came', () => ({ list: APPROVALS }), /\/items\/\d+$/, () => w.tell('list_item', { list: 'Approvals', fields: { Title: 'Bill' }, by: 'adam' })],
  ] as Array<['file-came' | 'list-item-came', () => JsonObject, RegExp, () => Promise<any>]>
  test.each(kinds)('%s: one that somebody changes just now waits, and comes once', async (start, chosen, of, make) => {
    const one = await begun(start, chosen())
    const { id } = await make()
    await one.after(1)
    before(of, () => (start === 'file-came' ? adams('Bill.pdf', 'Again') : w.tell('list_item', { list: 'Approvals', id: String(id), fields: { Title: 'Again' }, by: 'adam' })))
    expect(await one.after(1)).toEqual([])
    expect(await one.after(5)).toHaveLength(1)
    expect(await one.after(5)).toEqual([])
  })
  test.each(kinds)('%s: one that is gone just now starts nothing', async (start, chosen, of, make) => {
    const one = await begun(start, chosen())
    await make()
    await one.after(1)
    before(of, () => Response.json({ error: { code: 'itemNotFound', message: 'The resource could not be found.' } }, { status: 404 }))
    expect(await one.after(5)).toEqual([])
  })
  test('half an answer of Graph is no look: the next one begins where this one began', async () => {
    const one = await begun('file-came', { library: DOCUMENTS })
    await adams('Bill.pdf')
    for (const change of [({ value: _, ...body }: any) => body, ({ '@odata.nextLink': _, '@odata.deltaLink': __, ...body }: any) => body]) {
      w.onTheWay(async ([, { pathname }], send) => { const answer = await send(); return pathname.endsWith('/delta') ? Response.json(change(await answer.json())) : answer })
      await expect(one.after(1)).rejects.toThrow(/bad_answer/)
    }
    w.onTheWay((_, send) => send())
    expect(names(await one.after(3))).toEqual(['Bill.pdf'])
  })
})

test('a folder with more than 20,000 files is too much for one look, and the whole library is not', async () => {
  await w.tell('library', { in: 'Finance', holds: 20_001 })
  await says('file-came', { library: DOCUMENTS, folder: 'Archive' }, /More than 20,000 files lie in this folder/)
  const one = await begun('file-came', { library: DOCUMENTS })
  await adams('Archive/New.pdf')
  expect(names(await one.after(3))).toEqual(['New.pdf'])
}, 60_000)
