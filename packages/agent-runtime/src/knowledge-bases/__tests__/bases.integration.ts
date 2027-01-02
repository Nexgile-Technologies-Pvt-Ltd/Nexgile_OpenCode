/** Knowledge bases with their documents, versions, owners and readers, on a real PostgreSQL and a folder (KBS-2). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { OfficeAway } from '../../documents/index.ts'
import { NoRoomOnDisk } from '../../own-process/index.ts'
import { createDocumentReader, type DocumentReader } from '../../documents/reader.ts'
import { MOST_FOR_BASES, MOST_UNUSED, USUAL_FILE_RULES, USUAL_MOST_OF_AN_AREA } from '../../files/index.ts'
import { letGoItems, listGoneFiles, listTroubles, takeItem } from '../../store/index.ts'
import { docxFile, oldWord, paragraph as docxParagraph, pdfFile } from '../../testing/made-up-documents.ts'
import { type Asker, BaseRefused, type GivenDocument, MOST_IN_A_CHANGE } from '../index.ts'
import { tellBaseOwners } from '../owners.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, DAY, EDDIE, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
/** Each test has a base of its own. */
let base = ''
beforeAll(async () => {
  w = await basesWorld()
})
afterAll(() => w.drop())
beforeEach(() => {
  base = `rules-${++count}`
  w.users.clear()
  w.stopped.clear()
  w.rules.now = USUAL_FILE_RULES
})

const make = (more: Partial<typeof RULES> = {}, id = base) => w.bases.make(AREA, ADA, { id, ...RULES, ...more })
const text = (key: string, words: string, more: Partial<GivenDocument> = {}): GivenDocument => ({ key, text: words, ...more })
/** Brings documents and waits for the end of the reading. */
async function change(put: GivenDocument[], remove: string[] = [], by: Asker = EDDIE) {
  const { number } = await w.bases.change(AREA, by, base, { put, remove })
  await w.read()
  return w.bases.getChange(AREA, by, base, number)
}
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const ask = async (question: string, by: Asker = SVEN, version?: number) => (await w.searching.search(AREA, by, base, { question, by: 'both', ...(version !== undefined && { version }) })).parts.map(({ document, text }) => `${document.name}@${document.version}: ${text}`)
const names = async (by: Asker = EDDIE, version?: number) => (await w.bases.documents(AREA, by, base, version === undefined ? {} : { version })).documents.map(({ name }) => name)
const answering = async () => (await w.bases.get(AREA, ADA, base)).inUse
const byThemselves = async function* (bytes: Uint8Array, at = 64 * 1024) {
  for (let from = 0; from < bytes.length; from += at) yield bytes.subarray(from, from + at)
}
const send = (key: string, name: string, bytes: Uint8Array, by: Asker = EDDIE, size = bytes.length) => w.bases.put(AREA, by, base, { key }, { name, size, bytes: byThemselves(bytes) })
const filesOf = () => w.sql`select id, state from files where area_id = ${AREA} and base_id = ${base} order by id` as Promise<Array<{ id: string; state: string }>>

describe('A knowledge base', () => {
  test('is made by whoever builds or looks after the area, and it is empty then', async () => {
    const made = await w.bases.make(AREA, BRITTA, { id: base, ...RULES })
    expect(made).toMatchObject({ id: base, title: 'Refund rules', owner: 'finance-head', state: 'empty', latest: 0, inUse: 0, documents: 0, parts: 0, users: [], madeBy: { kind: 'person', id: 'britta' }, may: { see: true, search: false, change: false, approve: false, set: false, give: false } })
    expect(await refused(make())).toBe('exists')
    expect(await refused(w.bases.make(AREA, OLGA, { id: 'other', ...RULES }))).toBe('not_allowed')
    expect((await w.record()).at(-1)).toEqual({ type: 'base.made', by: 'britta', details: { base, owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'], writers: [], needsApproval: false, forTests: false, keepDays: 365 } })
    // an empty one answers with nothing
    expect(await w.searching.search(AREA, SVEN, base, { question: 'refund', by: 'both' })).toEqual({ version: 0, mayNot: false, known: null, parts: [], more: false, isHeld: false, under: [], underCount: 0, least: 0, alike: [], waiting: 0, without: null, sortedBy: null, notSorted: null, draft: null, notDrafted: null, outside: null, notAsked: [], onlyOwn: [], ms: 0 })
    expect(await w.bases.documents(AREA, SVEN, base)).toEqual({ version: 0, documents: [], count: 0, next: null, notAsked: [] })
    expect(await w.bases.versions(AREA, OLGA, base)).toEqual([])
  })

  test('is not there for whoever has nothing to do with it, in every question', async () => {
    await make()
    await change([text('rules', '# Limits\n\nWe refund 80 euros.')])
    expect((await w.bases.list(AREA, NILS)).map(({ id }) => id)).toEqual([])
    expect((await w.bases.list(AREA, SVEN)).map(({ id }) => id)).toContain(base)
    const asked = { question: 'refund', by: 'both' as const }
    const all: Array<(by: Asker, id: string) => Promise<unknown>> = [
      (by, id) => w.bases.get(AREA, by, id), (by, id) => w.bases.set(AREA, by, id, { title: 'x' }), (by, id) => w.bases.remove(AREA, by, id), (by, id) => w.bases.change(AREA, by, id, { put: [text('a', 'b')] }),
      (by, id) => w.bases.put(AREA, by, id, { key: 'a' }, { name: 'a.md', size: 1, bytes: byThemselves(new Uint8Array([65])) }), (by, id) => w.bases.changes(AREA, by, id), (by, id) => w.bases.getChange(AREA, by, id, 1), (by, id) => w.bases.unreadable(AREA, by, id), (by, id) => w.bases.forgetUnreadable(AREA, by, id, null),
      (by, id) => w.bases.documents(AREA, by, id), (by, id) => w.bases.document(AREA, by, id, 'rules'), (by, id) => w.bases.file(AREA, by, id, 'rules'), (by, id) => w.bases.setReaders(AREA, by, id, 'rules', null), (by, id) => w.bases.erase(AREA, by, id, 'rules'),
      (by, id) => w.bases.versions(AREA, by, id), (by, id) => w.bases.approve(AREA, by, id, 1, { until: '2099-01-01', note: null }), (by, id) => w.bases.withdraw(AREA, by, id, null), (by, id) => w.bases.refuse(AREA, by, id, 'no'), (by, id) => w.bases.back(AREA, by, id, 1),
      (by, id) => w.searching.search(AREA, by, id, asked),
    ]
    const said = async (work: Promise<unknown>) => work.then(() => 'done', (err: Error) => err.message)
    for (const one of all) {
      const answer = await said(one(NILS, base))
      expect(answer).toBe('There is no such knowledge base, or it is not for you.')
      expect(await said(one(NILS, 'nothing-here'))).toBe(answer)
      // the same people in another area
      expect(await one(ADA, base).then(() => '', () => '')).toBe('')
    }
    for (const by of [OLGA, EDDIE, SVEN, ADA]) expect(await refused(w.bases.get('sales', by, base))).toBe('not_there')
    expect(await w.bases.list('sales', ADA)).toEqual([])
  })

  test('is changed by its owner, and given to another one by an administrator', async () => {
    await make()
    for (const by of [EDDIE, SVEN, BRITTA]) expect(await refused(w.bases.set(AREA, by, base, { title: 'Mine' }))).toBe('not_allowed')
    expect(await refused(w.bases.set(AREA, OLGA, base, { owner: 'clerk' }))).toBe('not_allowed')
    expect(await w.bases.set(AREA, OLGA, base, { title: 'Rules for refunds', searchers: ['clerk', 'approver'] })).toMatchObject({ title: 'Rules for refunds', searchers: ['clerk', 'approver'], editors: ['editors'], owner: 'finance-head' })
    const before = (await w.record()).length
    await w.bases.set(AREA, OLGA, base, { title: 'Rules for refunds' })
    expect((await w.record()).length).toBe(before)
    // of two who have looked at the same the second one hears that somebody was faster. The same request once more, because its answer got lost, is done already
    const { seen } = await w.bases.get(AREA, OLGA, base)
    const once = await w.bases.set(AREA, OLGA, base, { title: 'Refunds', searchers: ['clerk'] }, { seen })
    expect(once).toMatchObject({ title: 'Refunds', searchers: ['clerk'] })
    expect(await w.bases.set(AREA, OLGA, base, { title: 'Refunds', searchers: ['clerk'] }, { seen })).toEqual(once)
    expect((await w.record()).length).toBe(before + 1)
    for (const other of [{ title: 'Mine' }, { title: 'Refunds', searchers: [] }]) expect(await refused(w.bases.set(AREA, OLGA, base, other, { seen }))).toBe('changed')
    expect(await w.bases.set(AREA, ADA, base, { owner: 'clerk' })).toMatchObject({ owner: 'clerk' })
    // she has no role in it any more
    expect(await refused(w.bases.get(AREA, OLGA, base))).toBe('not_there')
    expect((await w.record()).at(-1)).toMatchObject({ type: 'base.changed', by: 'ada', details: { base, before: { owner: 'finance-head' }, after: { owner: 'clerk' } } })
  })

  test('is not deleted while an agent searches in it, and the refusal names who does', async () => {
    await make()
    await change([text('rules', 'We refund 80 euros.')])
    w.users.set(base, [
      { kind: 'agent', id: 'answers', package: 'refunds', title: 'Answers about refunds' },
      { kind: 'workflow', id: 'check', package: 'invoices', title: 'Check an invoice' },
    ])
    const message = await w.bases.remove(AREA, OLGA, base).catch((err: Error) => err.message)
    expect(message).toContain('Answers about refunds')
    expect(message).toContain('Check an invoice')
    expect(message).toContain('use this knowledge base')
    // whoever may not delete it hears nothing of the agents
    expect(await refused(w.bases.remove(AREA, SVEN, base))).toBe('not_allowed')
    // nobody has to install anything for one that is found by its label
    w.users.set(base, [{ kind: 'agent', id: 'answers', package: 'refunds', title: 'Answers about refunds', label: 'service' }])
    expect(await w.bases.remove(AREA, OLGA, base).catch((err: Error) => err.message)).toBe('"Answers about refunds" (refunds) uses this knowledge base by its label "service". Take that away from it first, and then it can be deleted.')
    w.users.clear()
    await w.bases.remove(AREA, OLGA, base)
    expect(await refused(w.bases.get(AREA, ADA, base))).toBe('not_there')
    expect((await w.record()).at(-1)).toEqual({ type: 'base.deleted', by: 'olga', details: { base, version: 1 } })
    // a new one with the name has nothing of the old one
    await make()
    expect(await w.bases.get(AREA, ADA, base)).toMatchObject({ latest: 0, inUse: 0, documents: 0, state: 'empty' })
    expect(await names()).toEqual([])
    const rest = (await w.sql`select (select count(*)::int from knowledge_versions where area_id = ${AREA} and base_id = ${base}) as versions, (select count(*)::int from knowledge_items where area_id = ${AREA} and base_id = ${base}) as items`) as unknown[]
    expect(rest).toEqual([{ versions: 0, items: 0 }])
  })

  test('that gets the name of a deleted one goes on with its numbers, so an address of an old record opens nothing else', async () => {
    const opened = (version: number) => w.bases.document(AREA, SVEN, base, 'limits', version).then(({ texts }) => texts?.map(({ text }) => text).join())
    await make()
    await change([text('limits', 'We refund 80 euros.')])
    await change([text('limits', 'We refund 95 euros.')])
    await w.bases.remove(AREA, OLGA, base)

    await make({ needsApproval: true })
    expect(await names()).toEqual([])
    for (const version of [1, 2]) expect(await refused(opened(version))).toBe('is_gone')
    expect(await refused(opened(3))).toBe('not_there')
    await change([text('limits', 'We refund 10 euros.')])
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 3, inUse: 0, state: 'waits' })
    expect(await ask('refund')).toEqual([])
    await w.bases.approve(AREA, OLGA, base, 3, { until: '2099-12-31', note: null })
    expect(await ask('refund')).toEqual(['limits@3: We refund 10 euros.'])
    expect(await opened(3)).toBe('We refund 10 euros.')
    expect(await refused(opened(2))).toBe('is_gone')
    expect(await refused(w.bases.back(AREA, OLGA, base, 2))).toBe('is_gone')
    // the owner withdraws and refuses as before, and nothing answers before the first version
    await w.bases.remove(AREA, OLGA, base)
    await make({ needsApproval: true })
    await change([text('limits', 'We refund 20 euros.')])
    await w.bases.refuse(AREA, OLGA, base, 'No')
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 5, inUse: 5, documents: 0, state: 'ready' })
    expect(await names()).toEqual([])
  })
})

describe('Documents', () => {
  test('come with their texts and files, and all of them answer in one step', async () => {
    await make()
    await change([text('limits', '# Limits\n\nWe refund at most 80 euros for a night.')])
    const { number } = await w.bases.change(AREA, EDDIE, base, { put: [text('time', '# Time\n\nThe money is there after 14 days.'), text('limits', '# Limits\n\nWe refund at most 95 euros for a night.')] })
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'reads', openChanges: 1, waiting: 2, inUse: 1 })
    // whoever only searches hears that something is being read, and not how much
    expect(await w.bases.get(AREA, SVEN, base)).toMatchObject({ state: 'reads', waiting: 0 })
    // nothing of a change is seen before all of it is
    expect(await ask('How much for a night?')).toEqual(['limits@1: We refund at most 80 euros for a night.'])
    expect(await names()).toEqual(['limits'])
    await w.read()
    expect(await w.bases.getChange(AREA, EDDIE, base, number)).toMatchObject({ number, put: 2, same: 0, unreadable: 0, removed: 0, waiting: 0, version: 2 })
    expect((await ask('How much for a night?'))[0]).toBe('limits@2: We refund at most 95 euros for a night.')
    expect(await names()).toEqual(['limits', 'time'])
    expect(await w.bases.get(AREA, SVEN, base)).toMatchObject({ state: 'ready', openChanges: 0, waiting: 0, inUse: 2, documents: 2, parts: 2 })
    expect((await w.record()).at(-1)).toEqual({ type: 'base.version', by: 'eddie', details: { base, version: 2, what: 'change', added: 1, changed: 1, removed: 0, documents: 2, change: number, answers: true } })
    // the record names no title of a document
    expect(JSON.stringify(await w.record())).not.toContain('limits')
  })

  test('are read from Word, PDF, a web page and tables, and their files stay as they came', async () => {
    await make()
    const files: Array<[key: string, name: string, bytes: Uint8Array, words: string]> = [
      ['word', 'Travel rules.docx', docxFile(docxParagraph('Trains are booked in second class.')), 'second class'],
      ['pdf', 'Hotels.pdf', pdfFile([{ lines: ['A hotel costs at most 120 euros.'] }]), '120 euros'],
      ['page', 'taxis.html', new TextEncoder().encode('<html><body><h1>Taxis</h1><p>A taxi needs a reason.</p></body></html>'), 'needs a reason'],
      ['prices', 'prices.csv', new TextEncoder().encode('city,price\nBerlin,140\nParis,180\n'), 'Berlin'],
    ]
    for (const [key, name, bytes] of files) await send(key, name, bytes)
    await w.read()
    const titles = (await w.bases.documents(AREA, SVEN, base)).documents.map(({ name, title }) => [name, title])
    expect(titles).toEqual([['page', 'taxis'], ['pdf', 'Hotels'], ['prices', 'prices'], ['word', 'Travel rules']])
    for (const [key, name, bytes, words] of files) {
      const { texts, about } = await w.bases.document(AREA, SVEN, base, key)
      expect(texts?.map(({ text }) => text).join('\n')).toContain(words)
      expect(about.bytes).toBe(bytes.length)
      const file = await w.bases.file(AREA, SVEN, base, key)
      expect(file!.name).toBe(name)
      expect(await w.files.whole(AREA, file!)).toEqual(bytes)
    }
    expect((await ask('What does a hotel cost?', SVEN))[0]).toContain('120 euros')
  }, 30_000)

  test('are read from Excel, PowerPoint and emails too, where the area reads every kind of file (FIL-3), and are named where it does not', async () => {
    await make()
    const files: Array<[key: string, name: string, bytes: Uint8Array, question: string, words: string]> = [
      ['fees', 'Fees of 2026.xlsx', excelFile({ sheets: [{ name: 'Fees', rows: [['Country', 'Fee'], ['Latvia', 35]] }] }), 'What is the fee in Latvia?', '| Latvia | 35 |'],
      ['mail', 'Reply.eml', emlFile({ subject: 'Zeppelins', from: ['Ada Example', 'ada@acme.test'], text: 'A zeppelin needs a hangar.' }), 'What does a zeppelin need?', 'A zeppelin needs a hangar.'],
      ['slides', 'Terms.pptx', fixture('slides-notes.pptx'), 'What is the limit in France?', 'France'],
      // one locked file says nothing about the others
      ['terms', 'All terms.zip', zipFile([{ name: 'balloons.txt', bytes: 'A balloon needs a basket.' }, { name: 'secret.pdf', bytes: 'x', hasPassword: true }]), 'What does a balloon need?', 'A balloon needs a basket.'],
    ]
    for (const [key, name, bytes] of files) await send(key, name, bytes)
    await w.read()
    expect((await w.bases.unreadable(AREA, EDDIE, base)).map(({ name, why }) => [name, why])).toEqual([['fees', 'other_kind'], ['mail', 'other_kind'], ['slides', 'other_kind'], ['terms', 'password']])
    // in the change after that, the area has it
    for (const [key, name, bytes] of files) await send(key, name, bytes)
    await send('film', 'film.mp4', new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50, 0, 0, 0, 0]))
    await send('locked', 'Prices.xlsx', fixture('locked/pricing.xlsx'))
    await send('out', 'Out.zip', zipFile([{ name: '../balloons.txt', bytes: 'x' }]))
    await w.program({ readsEveryKind: (area) => area === AREA }).round(AREA, new AbortController().signal)
    expect((await w.bases.documents(AREA, SVEN, base)).documents.map(({ name, title }) => [name, title])).toEqual([['fees', 'Fees of 2026'], ['mail', 'Reply'], ['slides', 'Terms'], ['terms', 'All terms']])
    for (const [key, , , question, words] of files) expect((await ask(question)).find((said) => said.startsWith(`${key}@`))).toContain(words)
    expect((await w.bases.unreadable(AREA, EDDIE, base)).map(({ name, why }) => [name, why])).toEqual([['film', 'other_file'], ['locked', 'password'], ['out', 'archive_names']])
  }, 30_000)

  test('of old Office programs wait while the service that opens them is away, or the disk for temporary files is full. The others are read, and it counts as no attempt', async () => {
    await make()
    let isAway = true
    let asked = 0
    const own = createDocumentReader()
    const reader: DocumentReader = { ...own, readWhole: (type, ...of) => (type !== TYPES.doc ? own.readWhole(type, ...of) : isAway ? Promise.reject(++asked % 2 === 0 ? new OfficeAway('it is away.') : new NoRoomOnDisk()) : own.readWhole(TYPES.docx, docxFile(docxParagraph('A zeppelin needs a hangar.')))) }
    const program = w.program({ reader, readsEveryKind: () => true })
    await send('old', 'Zeppelins.doc', fixture('old-office/terms.doc'))
    await send('new', 'balloons.txt', new TextEncoder().encode('A balloon needs a basket.'))
    const waiting = async () => (await w.sql`select i.name, i.state, i.tries from knowledge_items i where i.base_id = ${base} order by i.name`).map(({ name, state, tries }: { name: string; state: string; tries: number }) => [name, state, tries])
    // more often than a file is tried that brings its reader down
    for (let round = 1; round <= 7; round++) {
      await program.round(AREA, new AbortController().signal)
      expect(await waiting()).toEqual([['old', 'waiting', 0]])
      w.later(31_000)
    }
    const documents = async () => (await w.bases.documents(AREA, SVEN, base)).documents.map(({ name }) => name)
    expect([(await w.bases.get(AREA, EDDIE, base)).state, await documents()]).toEqual(['reads', ['new']])
    isAway = false
    await program.round(AREA, new AbortController().signal)
    expect(await documents()).toEqual(['new', 'old'])
    expect(await ask('What does a zeppelin need?')).toContain('old@2: A zeppelin needs a hangar.')
  }, 30_000)

  test('that came twice with the same bytes change nothing, and with others only themselves', async () => {
    await make()
    const bytes = new TextEncoder().encode('# Limits\n\nWe refund 80 euros.')
    await send('limits', 'limits.md', bytes)
    await w.read()
    const first = (await w.bases.document(AREA, EDDIE, base, 'limits')).id
    await send('limits', 'limits.md', bytes)
    await w.read()
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ latest: 1, inUse: 1, documents: 1, state: 'ready' })
    expect((await w.bases.changes(AREA, EDDIE, base))[0]).toMatchObject({ put: 1, same: 1, version: null })
    expect((await w.bases.document(AREA, EDDIE, base, 'limits')).id).toBe(first)
    // the second file with the same bytes is gone, and the first one is there
    expect((await filesOf()).filter(({ state }) => state !== 'gone').length).toBe(1)
    expect(await w.files.whole(AREA, (await w.bases.file(AREA, EDDIE, base, 'limits'))!)).toEqual(bytes)
    await send('limits', 'limits.md', new TextEncoder().encode('# Limits\n\nWe refund 90 euros.'))
    await w.read()
    expect((await w.bases.versions(AREA, EDDIE, base))[0]).toMatchObject({ number: 2, added: 0, changed: 1, removed: 0, documents: 1, named: [{ name: 'limits', title: 'limits', what: 'changed' }] })
    expect(await ask('refund')).toEqual(['limits@2: We refund 90 euros.'])
    expect(await ask('refund', SVEN, 1)).toEqual(['limits@1: We refund 80 euros.'])
  })

  test('keep their title and their address until somebody says others', async () => {
    await make()
    const now = async (name = 'limits') => {
      const { title, about: { address }, texts } = await w.bases.document(AREA, EDDIE, base, name)
      return [title, address, texts?.map(({ text }) => text).join()]
    }
    await change([text('limits', 'We refund 80 euros.', { title: 'The limits', address: 'https://intranet.acme.test/limits' })])
    await change([text('limits', 'We refund 85 euros.')])
    expect(await now()).toEqual(['The limits', 'https://intranet.acme.test/limits', 'We refund 85 euros.'])
    // the name of a file is only the title of a document that has none
    await send('limits', 'limits (3) final.md', new TextEncoder().encode('We refund 90 euros.'))
    await w.read()
    expect(await now()).toEqual(['The limits', 'https://intranet.acme.test/limits', 'We refund 90 euros.'])
    // the head of a Markdown file says what the document is called, and is no text of it
    await send('limits', 'limits.md', new TextEncoder().encode('---\ntitle: The new limits\nid: x\n---\nWe refund 95 euros.'))
    await w.read()
    expect(await now()).toEqual(['The new limits', 'https://intranet.acme.test/limits', 'We refund 95 euros.'])
    await change([text('limits', 'We refund 95 euros.', { address: null })])
    expect(await now()).toEqual(['The new limits', null, 'We refund 95 euros.'])
    // taken out and back, and while the change before is still being read
    await change([], ['limits'])
    await w.bases.change(AREA, EDDIE, base, { put: [text('limits', 'We refund 96 euros.'), text('trains', 'By train.', { title: 'Trains', address: 'https://intranet.acme.test/trains' })] })
    await w.bases.change(AREA, EDDIE, base, { put: [text('limits', 'We refund 97 euros.'), text('trains', 'By night train.')] })
    await w.read()
    expect([await now(), await now('trains')]).toEqual([['The new limits', null, 'We refund 97 euros.'], ['Trains', 'https://intranet.acme.test/trains', 'By night train.']])
    // a text without a title is called like the document, and its file too
    await change([text('night/limits', 'At night 10 euros.')])
    expect(await now('night/limits')).toEqual(['night/limits', null, 'At night 10 euros.'])
    expect((await w.bases.file(AREA, EDDIE, base, 'night/limits'))?.name).toBe('limits.md')
  })

  test('go, and come back with what they said before', async () => {
    await make()
    await change([text('limits', 'We refund 80 euros.'), text('time', 'After 14 days.')])
    expect(await change([], ['limits'])).toMatchObject({ removed: 1, version: 2 })
    expect(await names()).toEqual(['time'])
    expect(await ask('refund 80')).toEqual([])
    expect(await names(EDDIE, 1)).toEqual(['limits', 'time'])
    // taking out what is not there makes no version
    expect(await change([], ['limits', 'never-there'])).toMatchObject({ version: null })
    expect(await change([text('limits', 'We refund 80 euros.')])).toMatchObject({ put: 1, version: 3 })
    expect(await ask('refund 80')).toEqual(['limits@3: We refund 80 euros.'])
    expect((await w.bases.versions(AREA, EDDIE, base)).map(({ number, added, changed, removed }) => [number, added, changed, removed])).toEqual([[3, 1, 0, 0], [2, 0, 0, 1], [1, 2, 0, 0]])
    // the last one goes, too
    await change([], ['limits', 'time'])
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ inUse: 4, documents: 0, parts: 0 })
    expect(await ask('refund')).toEqual([])
  })

  test('that nobody can read are named with the reason, and all the others answer', async () => {
    await make()
    await send('locked', 'locked.pdf', pdfFile([{ lines: ['Nobody reads this.'] }], { password: 'x' }))
    await send('old', 'old.doc', oldWord())
    await w.bases.change(AREA, EDDIE, base, { put: [text('empty', '   \n\n  '), text('limits', 'We refund 80 euros.')] })
    await w.read()
    expect(await names()).toEqual(['limits'])
    const bad = await w.bases.unreadable(AREA, EDDIE, base)
    expect(bad.map(({ name, why }) => [name, why])).toEqual([['empty', 'empty'], ['locked', 'password'], ['old', 'old_word']])
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'unreadable', unreadable: 3, documents: 1 })
    // the next text under the name is read, and nothing is said about the old one any more
    await change([text('locked', 'Now without a password.')], ['old', 'empty'])
    expect(await w.bases.unreadable(AREA, EDDIE, base)).toEqual([])
    expect(await names()).toEqual(['limits', 'locked'])
    expect((await w.bases.get(AREA, EDDIE, base)).state).toBe('ready')
  }, 30_000)

  test('that nobody can read leave the list when somebody has seen it, and no document goes with them', async () => {
    await make()
    await change([text('locked', 'We refund 80 euros.')])
    await w.bases.change(AREA, EDDIE, base, { put: [text('empty', ' '), text('bare', ' ')] })
    await send('locked', 'locked.pdf', pdfFile([{ lines: ['Nobody reads this.'] }], { password: 'x' }))
    await w.read()
    expect((await w.bases.unreadable(AREA, EDDIE, base)).map(({ name, isThere }) => [name, isThere])).toEqual([['bare', false], ['empty', false], ['locked', true]])
    await w.bases.forgetUnreadable(AREA, EDDIE, base, 'locked')
    expect((await w.bases.unreadable(AREA, EDDIE, base)).map(({ name }) => name)).toEqual(['bare', 'empty'])
    expect(await names()).toEqual(['locked'])
    await expect(w.bases.forgetUnreadable(AREA, SVEN, base, null)).rejects.toMatchObject({ code: 'not_allowed' })
    await w.bases.forgetUnreadable(AREA, EDDIE, base, null)
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'ready', unreadable: 0, documents: 1, latest: 1 })
  }, 30_000)

  test('that were there before stay as they are when the next text cannot be read', async () => {
    await make()
    await change([text('limits', 'We refund 80 euros.')])
    await send('limits', 'limits.pdf', pdfFile([{ lines: ['x'] }], { password: 'x' }))
    await w.read()
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
    expect(await w.bases.unreadable(AREA, EDDIE, base)).toMatchObject([{ name: 'limits', why: 'password' }])
  })

  test('are refused before anything of them is written', async () => {
    await make()
    expect(await refused(w.bases.change(AREA, EDDIE, base, { put: [text('a', 'x'), text('a', 'y')] }))).toBe('twice')
    expect(await refused(w.bases.change(AREA, EDDIE, base, { put: [text('a', 'x')], remove: ['a'] }))).toBe('twice')
    expect(await refused(w.bases.change(AREA, EDDIE, base, { put: [text('good', 'x'), { key: 'b', file: Bun.randomUUIDv7() }] }))).toBe('bad_file')
    expect(await refused(w.bases.change(AREA, EDDIE, base, { put: [text('good', 'x'), text('empty', '')] }))).toBe('bad_file')
    expect(await refused(send('big', 'big.pdf', new Uint8Array(4), EDDIE, 200 * 1024 * 1024))).toBe('file_too_large')
    expect(await refused(send('half', 'half.md', new Uint8Array(4).fill(65), EDDIE, 9))).toBe('bad_file')
    // the text of the good one is not left behind
    expect(await filesOf()).toEqual([])
    expect((await w.sql`select count(*)::int as n from files where area_id = ${AREA} and state in ('ready', 'coming', 'received') and base_id is null and run_id is null`)[0].n).toBe(0)
    expect(await w.bases.changes(AREA, EDDIE, base)).toEqual([])
    for (const by of [SVEN, ADA, BRITTA].slice(0, 1)) expect(await refused(w.bases.change(AREA, by, base, { put: [text('a', 'x')] }))).toBe('not_allowed')
    expect(USUAL_MOST_OF_AN_AREA).toBe(50 * 1024 * 1024)
  })

  test('take the file that the same one has handed in, once', async () => {
    await make()
    const bytes = new TextEncoder().encode('A file of Eddie.')
    const begun = await w.files.begin({ areaId: AREA, by: { kind: 'person', id: 'eddie' }, name: 'mine.txt', size: bytes.length })
    if (begun.kind === 'refused') throw new Error(begun.message)
    const file = begun.file.id
    expect(await refused(w.bases.change(AREA, EDDIE, base, { put: [{ key: 'mine', file }] }))).toBe('bad_file')
    await w.files.receive({ areaId: AREA, id: file, by: { kind: 'person', id: 'eddie' }, from: 0, bytes: byThemselves(bytes) })
    expect(await refused(w.bases.change(AREA, OLGA, base, { put: [{ key: 'mine', file }] }))).toBe('bad_file')
    const both = await Promise.allSettled([1, 2].map((one) => w.bases.change(AREA, EDDIE, base, { put: [{ key: `mine-${one}`, file }] })))
    expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    await w.read()
    expect((await names()).length).toBe(1)
  })

  test('come in several changes of one person at the same moment, also beside many files for runs that never began; at some number they are asked to wait', async () => {
    await make()
    const by = { kind: 'person' as const, id: 'eddie' }
    const invoices = await Promise.all(Array.from({ length: MOST_UNUSED.files }, () => w.files.begin({ areaId: AREA, by, name: 'invoice.pdf', size: 9 })))
    expect(invoices.every(({ kind }) => kind === 'begun')).toBe(true)
    expect(await w.files.begin({ areaId: AREA, by, name: 'invoice.pdf', size: 9 })).toMatchObject({ kind: 'refused', reason: 'too_many_files' })
    const sent = await Promise.all([1, 2, 3, 4].map((one) => w.bases.change(AREA, EDDIE, base, { put: Array.from({ length: 20 }, (_, at) => text(`doc-${one}-${at}`, `Rule ${one} of ${at}.`)) })))
    expect(sent.map(({ number }) => number).sort()).toEqual([1, 2, 3, 4])
    await w.read()
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ latest: 4, documents: 80 })
    // the most of all, without 1,800 files in this test: as many stand here as there may be
    await w.sql`insert into files (area_id, id, state, name, type, size, data_key, key_id, given_as, given_by, added_at, until)
      select area_id, 'file-' || gen_random_uuid(), state, name, type, size, data_key, key_id, given_as, given_by, added_at, until from files, generate_series(1, ${MOST_FOR_BASES.files / MOST_UNUSED.files}) where given_by = 'eddie' and state = 'coming'`
    const error = await w.bases.change(AREA, EDDIE, base, { put: [text('one-more', 'x')] }).catch((e) => e)
    expect(error).toMatchObject({ code: 'too_many_files' })
    expect(error.message).toStartWith('2,000 files from you, or 4 GB, are on their way into knowledge bases')
    await w.sql`delete from files where given_by = 'eddie' and state = 'coming'`
 }, 60_000)

  test(`come up to ${MOST_IN_A_CHANGE} at once, and pages of the list join without a gap`, async () => {
    await make()
    const begun = performance.now()
    await change(Array.from({ length: MOST_IN_A_CHANGE }, (_, at) => text(`doc-${String(at).padStart(3, '0')}`, `Rule number ${at} says ${at * 7}.`)))
    expect(performance.now() - begun).toBeLessThan(40_000)
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ latest: 1, documents: MOST_IN_A_CHANGE })
    const seen: string[] = []
    for (let after: string | null = null; ; ) {
      const { documents } = await w.bases.documents(AREA, EDDIE, base, { limit: 33, after })
      seen.push(...documents.map(({ name }) => name))
      if (documents.length < 33) break
      after = documents.at(-1)!.name
    }
    expect(seen).toEqual(Array.from({ length: MOST_IN_A_CHANGE }, (_, at) => `doc-${String(at).padStart(3, '0')}`))
    expect((await w.bases.documents(AREA, EDDIE, base, { words: 'doc-01' })).documents.length).toBe(10)
    expect((await w.bases.documents(AREA, EDDIE, base, { words: '100%_' })).documents).toEqual([])
  }, 60_000)
})

describe('Versions', () => {
  const twoVersions = async (more: Partial<typeof RULES> = {}) => {
    await make({ needsApproval: true, ...more })
    await change([text('limits', 'We refund 80 euros.')])
    await w.bases.approve(AREA, OLGA, base, 1, { until: '2099-12-31', note: 'Read with the head of sales.' })
    await change([text('limits', 'We refund 95 euros.')])
  }

  test('wait for the owner, and the old one answers meanwhile', async () => {
    await make({ needsApproval: true })
    await change([text('limits', 'We refund 80 euros.')])
    expect(await w.bases.get(AREA, SVEN, base)).toMatchObject({ state: 'waits', latest: 1, inUse: 0 })
    expect(await ask('refund')).toEqual([])
    expect(await refused(w.bases.document(AREA, SVEN, base, 'limits'))).toBe('not_there')
    // whoever brings documents, and the owner, look at what waits. Whoever only searches hears that there is no such version
    expect(await ask('refund', OLGA, 1)).toEqual(['limits@1: We refund 80 euros.'])
    expect(await refused(w.searching.search(AREA, SVEN, base, { question: 'refund', by: 'both', version: 1 }))).toBe('not_there')
    expect(await refused(w.bases.documents(AREA, SVEN, base, { version: 1 }))).toBe('not_there')
    for (const by of [EDDIE, ADA, SVEN]) expect(await refused(w.bases.approve(AREA, by, base, 1, { until: '2099-12-31', note: null }))).toBe('not_allowed')
    // it is a person who answers for it, not a program
    expect(await refused(w.bases.approve(AREA, ROBOT, base, 1, { until: '2099-12-31', note: null }))).toBe('not_allowed')
    expect(await refused(w.bases.approve(AREA, OLGA, base, 1, { until: '2026-01-01', note: null }))).toBe('bad_day')
    expect(await refused(w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null }))).toBe('not_there')
    await w.bases.approve(AREA, OLGA, base, 1, { until: '2099-12-31', note: 'Read.' })
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
    expect((await w.bases.versions(AREA, OLGA, base))[0]).toMatchObject({ number: 1, decidedBy: 'olga', note: 'Read.', approvedUntil: '2099-12-31', answersFrom: expect.any(Date) })
    expect((await w.record()).at(-1)).toEqual({ type: 'base.approved', by: 'olga', details: { base, version: 1, until: '2099-12-31', isNew: true } })
    // the next one waits again
    await change([text('limits', 'We refund 95 euros.')])
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
    // the one in use for longer, while another one waits
    await w.bases.approve(AREA, OLGA, base, 1, { until: '2100-01-31', note: null })
    expect(await answering()).toBe(1)
    await w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null })
    expect(await ask('refund')).toEqual(['limits@2: We refund 95 euros.'])
    expect(await refused(w.bases.approve(AREA, OLGA, base, 1, { until: '2099-12-31', note: null }))).toBe('not_waiting')
  })

  test('are approved together with all that waited before them', async () => {
    await twoVersions()
    await change([text('time', 'After 14 days.')])
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 3, inUse: 1, state: 'waits' })
    await w.bases.approve(AREA, OLGA, base, 3, { until: '2099-12-31', note: null })
    expect(await ask('refund')).toEqual(['limits@2: We refund 95 euros.'])
    expect((await names(SVEN)).length).toBe(2)
    // nobody can go back behind it with an approval
    expect(await refused(w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null }))).toBe('not_waiting')
  })

  test('that the owner refuses never answer, and the next change builds on what answers', async () => {
    await twoVersions()
    expect(await refused(w.bases.refuse(AREA, EDDIE, base, 'No'))).toBe('not_allowed')
    expect(await w.bases.refuse(AREA, OLGA, base, 'The amount is wrong.')).toMatchObject({ number: 3, what: 'refused', approvedUntil: '2099-12-31', documents: 1 })
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 3, inUse: 3, state: 'ready' })
    expect((await w.bases.versions(AREA, OLGA, base))[1]).toMatchObject({ number: 2, refusedAt: expect.any(Date), note: 'The amount is wrong.', answersFrom: null })
    expect(await refused(w.bases.refuse(AREA, OLGA, base, 'Again'))).toBe('not_waiting')
    expect(await refused(w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null }))).toBe('not_waiting')
    await change([text('time', 'After 14 days.')])
    expect((await ask('refund', EDDIE, 4))[0]).toBe('limits@1: We refund 80 euros.')
  })

  test('that came while the owner was reading are neither approved nor refused with those that they have read', async () => {
    await twoVersions()
    await change([text('time', 'After 14 days.')])
    expect(await refused(w.bases.refuse(AREA, OLGA, base, 'The amount is wrong.', { seen: 2 }))).toBe('changed')
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 3, inUse: 1, state: 'waits' })
    // the one that they have read answers, and the other one goes on waiting
    await w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null })
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 3, inUse: 2, state: 'waits' })
    expect(await names(SVEN)).toEqual(['limits'])
    expect(await w.bases.refuse(AREA, OLGA, base, 'Not after 14 days.', { seen: 3 })).toMatchObject({ number: 4, what: 'refused', documents: 1 })
    expect((await w.bases.versions(AREA, OLGA, base)).map(({ number, refusedAt }) => [number, refusedAt !== null])).toEqual([[4, false], [3, true], [2, false], [1, false]])
  })

  test('of the past come back as the next one', async () => {
    await make()
    await change([text('limits', 'We refund 80 euros.')])
    await change([text('limits', 'We refund 95 euros.'), text('time', 'After 14 days.')])
    expect(await refused(w.bases.back(AREA, SVEN, base, 1))).toBe('not_allowed')
    expect(await refused(w.bases.back(AREA, EDDIE, base, 2))).toBe('no_difference')
    expect(await refused(w.bases.back(AREA, EDDIE, base, 7))).toBe('not_there')
    expect(await w.bases.back(AREA, EDDIE, base, 1)).toMatchObject({ number: 3, what: 'back', backTo: 1, changed: 1, removed: 1, documents: 1 })
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
    expect(await names(EDDIE, 2)).toEqual(['limits', 'time'])
    expect(await refused(w.bases.back(AREA, EDDIE, base, 1))).toBe('no_difference')
  })

  test('go back at once when the owner does it, and wait when an editor does', async () => {
    await twoVersions()
    await w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null })
    await w.bases.back(AREA, EDDIE, base, 1)
    expect(await w.bases.get(AREA, OLGA, base)).toMatchObject({ latest: 3, inUse: 2, state: 'waits' })
    expect(await ask('refund')).toEqual(['limits@2: We refund 95 euros.'])
    await w.bases.refuse(AREA, OLGA, base, 'No')
    expect(await w.bases.back(AREA, OLGA, base, 1)).toMatchObject({ number: 5, approvedUntil: '2099-12-31', decidedBy: 'olga' })
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
  })

  test('lose their approval when somebody withdraws it, and still answer', async () => {
    await twoVersions()
    expect(await refused(w.bases.withdraw(AREA, EDDIE, base, null))).toBe('not_allowed')
    await w.bases.withdraw(AREA, ADA, base, 'The amounts are old.')
    expect((await w.bases.versions(AREA, OLGA, base)).find(({ number }) => number === 1)).toMatchObject({ approvedUntil: null, decidedBy: 'ada', note: 'The amounts are old.', answersFrom: expect.any(Date) })
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
    expect(await refused(w.bases.withdraw(AREA, ADA, base, null))).toBe('not_waiting')
  })

  test('answer at once when the base asks for no approval any more', async () => {
    await twoVersions()
    expect(await w.bases.set(AREA, OLGA, base, { needsApproval: false })).toMatchObject({ inUse: 2, latest: 2, state: 'ready' })
    expect(await ask('refund')).toEqual(['limits@2: We refund 95 euros.'])
    expect(await refused(w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null }))).toBe('not_waiting')
  })

  test('that are too old lose their documents, but no text that a newer one has', async () => {
    const own = await basesWorld()
    try {
      const { bases } = own
      const put = async (put: GivenDocument[], remove: string[] = []) => {
        await bases.change(AREA, EDDIE, 'rules', { put, remove })
        await own.read()
      }
      await bases.make(AREA, ADA, { id: 'rules', ...RULES, keepDays: 30 })
      await put([text('stays', 'This stays.'), text('goes', 'This goes away.')])
      await put([text('goes', 'This is newer.')])
      own.later(31 * DAY)
      await put([text('third', 'A third one.')])
      const versions = async () => (await bases.versions(AREA, EDDIE, 'rules')).map(({ number, isGone }) => [number, isGone])
      // the second one answered until a moment ago
      expect(await versions()).toEqual([[3, false], [2, false], [1, true]])
      expect(await refused(bases.documents(AREA, EDDIE, 'rules', { version: 1 }))).toBe('is_gone')
      expect(await refused(bases.back(AREA, EDDIE, 'rules', 1))).toBe('is_gone')
      expect((await bases.documents(AREA, EDDIE, 'rules', { version: 2 })).documents.map(({ name }) => name)).toEqual(['goes', 'stays'])
      own.later(31 * DAY)
      await own.read()
      expect(await versions()).toEqual([[3, false], [2, true], [1, true]])
      expect((await bases.documents(AREA, SVEN, 'rules')).documents.map(({ name }) => name)).toEqual(['goes', 'stays', 'third'])
      const states = (await own.sql`select state, count(*)::int as n from files group by state order by state`) as unknown[]
      expect(states).toEqual([{ state: 'gone', n: 1 }, { state: 'ready', n: 3 }])
    } finally {
      await own.drop()
    }
  }, 30_000)
})

describe('Readers of a document', () => {
  test('are the only ones who find it, list it, and open it', async () => {
    await make()
    await change([text('open', 'Trains are booked in second class.'), text('board', 'The salaries of the board are 5 numbers.', { readers: ['role:finance-head'] }), text('hers', 'A note for Sven alone.', { readers: ['person:sven'] })])
    expect(await names(SVEN)).toEqual(['hers', 'open'])
    expect((await ask('salaries of the board')).filter((one) => one.startsWith('board'))).toEqual([])
    expect((await ask('salaries of the board', OLGA))[0]).toContain('salaries')
    expect(await refused(w.bases.document(AREA, SVEN, base, 'board'))).toBe('not_there')
    expect(await refused(w.bases.file(AREA, SVEN, base, 'board'))).toBe('not_there')
    // an editor sees that it is there, and reads it only with the right to
    expect(await names(EDDIE)).toEqual(['board', 'hers', 'open'])
    expect(await w.bases.document(AREA, EDDIE, base, 'board')).toMatchObject({ title: 'board', readers: ['role:finance-head'], texts: null })
    expect((await w.bases.document(AREA, EDDIE, base, 'open')).texts).toHaveLength(1)
    expect(await refused(w.bases.file(AREA, EDDIE, base, 'board'))).toBe('not_there')
    // an administrator changes every base, and reads those that name one of their roles
    expect((await w.bases.document(AREA, ADA, base, 'open')).texts).toBeNull()
    expect(await refused(w.bases.file(AREA, ADA, base, 'open'))).toBe('not_allowed')
    // whoever only sees which bases there are gets no document
    expect(await refused(w.bases.document(AREA, BRITTA, base, 'open'))).toBe('not_allowed')
    // nobody but the person herself: a key is no person
    expect((await w.searching.search(AREA, ROBOT, base, { question: 'note for Sven', by: 'words' })).parts).toEqual([])
    // the next text keeps its readers, unless the change says others
    await change([text('board', 'The salaries of the board are 6 numbers.')])
    expect(await names(SVEN)).toEqual(['hers', 'open'])
    await w.bases.setReaders(AREA, EDDIE, base, 'board', ['role:clerk'])
    expect((await ask('salaries of the board'))[0]).toContain('6 numbers')
    // and in the versions of before, too
    expect(await names(SVEN, 1)).toEqual(['board', 'hers', 'open'])
    await change([text('board', 'The salaries of the board are 6 numbers.', { readers: 'all' })])
    expect((await w.bases.documents(AREA, EDDIE, base)).documents.find(({ name }) => name === 'board')!.readers).toBeNull()
    expect(await refused(w.bases.setReaders(AREA, SVEN, base, 'open', null))).toBe('not_allowed')
    expect(await refused(w.bases.setReaders(AREA, EDDIE, base, 'nothing', null))).toBe('not_there')
    expect((await w.record()).filter(({ type }) => type === 'base.readers_changed').at(-1)).toEqual({ type: 'base.readers_changed', by: 'eddie', details: { base, documents: 1, readers: ['role:clerk'] } })
  })
})

describe('A number', () => {
  test('tells nobody of a document that is not for them: not in the list, not of the base, and not in its versions (#2087)', async () => {
    await make()
    await change([text('open', 'Trains are booked in second class.'), text('board', 'The salaries of the board are 5 numbers.', { readers: ['role:finance-head'] })])
    await change([text('secret', 'The company buys another one.', { readers: ['role:finance-head'] })])
    const seen = async (by: Asker) => {
      const { documents, parts, latest } = await w.bases.get(AREA, by, base)
      expect((await w.bases.list(AREA, by)).find(({ id }) => id === base)).toMatchObject({ documents, parts, latest })
      return [documents, parts, latest]
    }
    expect([await seen(SVEN), (await w.bases.documents(AREA, SVEN, base)).count]).toEqual([[1, 1, 2], 1])
    // who changes them, and who looks after all bases of the area, hears how it stands
    for (const by of [OLGA, EDDIE, ADA, BRITTA]) expect([by.id, ...(await seen(by))]).toEqual([by.id, 3, 3, 2])
    const [newest] = await w.bases.versions(AREA, SVEN, base)
    expect(newest).toMatchObject({ number: 2, what: 'change', added: null, changed: null, removed: null, documents: null, parts: null, words: null, named: [] })
    for (const by of [EDDIE, BRITTA]) expect((await w.bases.versions(AREA, by, base))[0]).toMatchObject({ added: 1, changed: 0, removed: 0, documents: 3, parts: 3 })

    // one that nobody could read is a number too
    await w.bases.change(AREA, EDDIE, base, { put: [text('empty', '   ')] })
    await w.read()
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'unreadable', unreadable: 1 })
    const { state, unreadable, waiting } = await w.bases.get(AREA, SVEN, base)
    expect([state, unreadable, waiting]).toEqual(['ready', 0, 0])
  })
})

describe('What has to go', () => {
  test('goes out of every version, with its file', async () => {
    await make()
    await change([text('person', 'Ms Muster lives in Musterstadt.'), text('rules', 'We refund 80 euros.')])
    await change([text('person', 'Ms Muster moved to Beispielheim.')])
    expect(await refused(w.bases.erase(AREA, EDDIE, base, 'person'))).toBe('not_allowed')
    expect(await refused(w.bases.erase(AREA, OLGA, base, 'nobody'))).toBe('not_there')
    await w.bases.erase(AREA, OLGA, base, 'person')
    for (const version of [1, 2]) {
      expect(await names(EDDIE, version)).toEqual(['rules'])
      expect(await ask('Muster', OLGA, version)).toEqual([])
    }
    const left = (await w.sql`select count(*)::int as n from search_parts p join search_documents d on d.id = p.document_id where p.text like '%Muster%' and d.area_id = ${AREA}`) as Array<{ n: number }>
    expect(left[0]!.n).toBe(0)
    expect((await filesOf()).filter(({ state }) => state === 'ready').length).toBe(1)
    expect(await w.t.store.inArea(AREA, (tx) => listGoneFiles(tx))).not.toEqual([])
    expect((await w.record()).at(-1)).toEqual({ type: 'base.document_erased', by: 'olga', details: { base, texts: 2 } })
  })

  test('goes also when it is still being read', async () => {
    await make()
    await w.bases.change(AREA, EDDIE, base, { put: [text('person', 'Ms Muster lives in Musterstadt.'), text('rules', 'We refund 80 euros.')] })
    await w.bases.erase(AREA, OLGA, base, 'person')
    await w.read()
    expect(await names()).toEqual(['rules'])
  })
})

describe('Many at the same time', () => {
  test('two people who change the same document leave two versions in the order of their changes', async () => {
    await make()
    const rounds = 12
    const changes = await Promise.all(Array.from({ length: rounds }, (_, at) => w.bases.change(AREA, at % 2 ? EDDIE : OLGA, base, { put: [text('limits', `We refund ${at} euros.`)] })))
    expect(changes.map(({ number }) => number).sort((a, b) => a - b)).toEqual(Array.from({ length: rounds }, (_, at) => at + 1))
    const others = [w.program(), w.program()]
    await Promise.all([w.read(), ...others.map((one) => one.round(AREA, new AbortController().signal))])
    await w.read()
    const last = changes.findIndex(({ number }) => number === rounds)
    expect(await ask('refund')).toEqual([`limits@${rounds}: We refund ${last} euros.`])
    const versions = await w.bases.versions(AREA, EDDIE, base)
    expect(versions.map(({ number }) => number)).toEqual(Array.from({ length: rounds }, (_, at) => rounds - at))
    // every version has the text of its own change
    for (const { number } of versions) {
      const from = changes.findIndex((one) => one.number === number)
      expect(await ask('refund', EDDIE, number)).toEqual([`limits@${number}: We refund ${from} euros.`])
    }
  }, 30_000)

  test('two programs read everything once', async () => {
    await make()
    for (let at = 0; at < 3; at++) await w.bases.change(AREA, EDDIE, base, { put: Array.from({ length: 30 }, (_, one) => text(`doc-${at}-${one}`, `Number ${at} ${one} stands here.`)) })
    w.lines.length = 0
    await Promise.all([w.program(), w.program(), w.program()].map((one) => one.round(AREA, new AbortController().signal)))
    await w.read()
    const read = w.lines.filter(([event, { base: of }]) => event === 'base_document_read' && of === base).map(([, { item }]) => item)
    expect(read.length).toBe(90)
    expect(new Set(read).size).toBe(90)
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ documents: 90, latest: 3, inUse: 3, state: 'ready' })
  }, 30_000)

  test('a program that dies while it reads leaves its work to another one', async () => {
    await make()
    await w.bases.change(AREA, EDDIE, base, { put: [text('one', 'First.'), text('two', 'Second.')] })
    const taken = await w.t.store.inArea(AREA, (tx) => takeItem(tx, 'dead', w.clock.now(), new Date(w.clock.now().getTime() + 60_000)))
    expect(taken).toMatchObject({ base, name: 'one' })
    await w.read()
    // the version waits for the one that somebody still seems to have
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'reads', waiting: 1, latest: 0 })
    w.later(61_000)
    await w.read()
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'ready', documents: 2, latest: 1 })
    await w.t.store.inArea(AREA, (tx) => letGoItems(tx, 'dead'))
  })

  test('a program that comes back after its time was over writes nothing: another one has read the document meanwhile', async () => {
    await make()
    const own = createDocumentReader()
    const [asked, goes] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const late = w.program({ reader: { ...own, read: async (...of) => (asked.resolve(), await goes.promise, own.read(...of)) } })
    await w.bases.change(AREA, EDDIE, base, { put: [text('limits', 'We refund 80 euros.')] })
    const round = late.round(AREA, new AbortController().signal)
    await asked.promise
    w.later(61_000)
    await w.read()
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'ready', documents: 1, latest: 1 })
    goes.resolve()
    await round
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'ready', documents: 1, latest: 1 })
    const on = await w.sql`select d.name, d.editions::text as editions from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id where b.area_id = ${AREA} and b.id = ${base}`
    expect([...on]).toEqual([{ name: 'limits', editions: '{[1,)}' }])
  })

  test('nothing is read or answers anew while the area is stopped', async () => {
    await make()
    w.stopped.add(AREA)
    await change([text('limits', 'We refund 80 euros.')])
    expect(await w.bases.get(AREA, EDDIE, base)).toMatchObject({ state: 'reads', latest: 0 })
    w.stopped.clear()
    await w.read()
    expect(await ask('refund')).toEqual(['limits@1: We refund 80 euros.'])
  })
})

describe('The owner', () => {
  const told = async () => (await w.sql`
    select n.kind, n.person_id as person, b.told from knowledge_bases b left join notices n on n.area_id = b.area_id and n.about_id = b.message_id where b.area_id = ${AREA} and b.id = ${base} order by n.created_at, n.person_id`) as Array<{ kind: string | null; person: string | null; told: string | null }>
  const count = async () => (await w.sql`select count(*)::int as n from notices where area_id = ${AREA} and about = 'base'`)[0].n as number

  test('hears once that a version waits, and nothing more when they have answered', async () => {
    await make({ needsApproval: true })
    const before = await count()
    await change([text('limits', 'We refund 80 euros.')])
    expect(await told()).toEqual([{ kind: 'changed', person: 'olga', told: 'waits' }])
    await change([text('limits', 'We refund 90 euros.')])
    expect(await count()).toBe(before + 1)
    await w.bases.approve(AREA, OLGA, base, 2, { until: '2099-12-31', note: null })
    expect((await told())[0]!.told).toBeNull()
    await change([text('limits', 'We refund 95 euros.')])
    expect(await count()).toBe(before + 2)
  })

  test('is missing: the operators read it under Problems, until somebody has the role', async () => {
    await make({ needsApproval: true, owner: 'nobody-yet' })
    await change([text('limits', 'We refund 80 euros.')])
    const problems = async () => (await w.t.store.inArea(AREA, (tx) => listTroubles(tx))).filter(({ code, about }) => code === 'bases.nobody' && about.base === base)
    expect(await problems()).toMatchObject([{ about: { base, owner: 'nobody-yet' }, message: expect.stringContaining('a new version waits') }])
    await w.bases.set(AREA, ADA, base, { owner: 'finance-head' })
    expect(await problems()).toEqual([])
    expect(await told()).toEqual([{ kind: 'changed', person: 'olga', told: 'waits' }])
  })

  test('who heard it and left is followed by somebody who hears it too, once', async () => {
    await make({ needsApproval: true })
    await change([text('limits', 'We refund 80 euros.')])
    const before = await count()
    await w.sql`update area_roles set role = 'was-finance-head' where area_id = ${AREA} and person_id = 'olga' and role = 'finance-head'`
    await w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${AREA}, 'sven', 'finance-head', 'hand', 'test', now())`
    try {
      const again = () => w.t.store.inArea(AREA, (tx) => tellBaseOwners(tx, w.clock.now()))
      await again()
      expect(await told()).toEqual([{ kind: 'changed', person: 'sven', told: 'waits' }])
      const after = await count()
      expect(after).toBeGreaterThan(before)
      await again()
      expect(await count()).toBe(after)
    } finally {
      await w.sql`delete from area_roles where area_id = ${AREA} and person_id = 'sven' and role = 'finance-head'`
      await w.sql`update area_roles set role = 'finance-head' where area_id = ${AREA} and person_id = 'olga' and role = 'was-finance-head'`
    }
  })

  test('hears before the last day of an approval, and after it', async () => {
    const own = await basesWorld()
    try {
      await own.bases.make(AREA, ADA, { id: 'rules', ...RULES, needsApproval: true })
      await own.bases.change(AREA, EDDIE, 'rules', { put: [text('limits', 'We refund 80 euros.')] })
      await own.read()
      const day = (days: number) => new Date(own.clock.now().getTime() + days * DAY).toISOString().slice(0, 10)
      await own.bases.approve(AREA, OLGA, 'rules', 1, { until: day(60), note: null })
      const heard = async () => (await own.sql`select told from knowledge_bases`)[0].told as string | null
      const notices = async () => (await own.sql`select count(*)::int as n from notices where about = 'base'`)[0].n as number
      expect([await heard(), await notices()]).toEqual([null, 1])
      own.later(30 * DAY)
      await own.read()
      expect([await heard(), await notices()]).toEqual([null, 1])
      own.later(20 * DAY)
      await own.read()
      expect([await heard(), await notices()]).toEqual(['ends', 2])
      own.later(2 * 3_600_000)
      await own.read()
      expect(await notices()).toBe(2)
      own.later(12 * DAY)
      await own.read()
      expect([await heard(), await notices()]).toEqual(['over', 3])
      await own.bases.approve(AREA, OLGA, 'rules', 1, { until: day(60), note: null })
      expect(await heard()).toBeNull()
    } finally {
      await own.drop()
    }
  }, 30_000)
})
