/** Saved knowledge bases in the browser: whole ones, those that somebody has packed again, damaged ones, and files that are something else. e2e/saved-base.e2e.ts has one that a Runtime has made. */
import { describe, expect, test } from 'bun:test'
import { deflateRawSync } from 'node:zlib'
import { isSaved, readersIn, readSaved, type SavedDocument, SavedWrong, sortedFor } from '../saved-base.ts'

type Entry = { name: string; bytes: Uint8Array; isPacked?: boolean; size?: number; isSecret?: boolean }
const text = (words: string) => new TextEncoder().encode(words)
/** An archive as a program writes it that knows the sizes before it begins. */
function zip(entries: readonly Entry[], note = ''): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = []
  const list: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const { name, bytes, isPacked = false, size = bytes.length, isSecret = false } of entries) {
    const [called, body] = [text(name), isPacked ? new Uint8Array(deflateRawSync(bytes)) : new Uint8Array(bytes)]
    const head = new DataView(new ArrayBuffer(30))
    head.setUint32(0, 0x04034b50, true)
    head.setUint16(26, called.length, true)
    // what some programs write between the name and the bytes
    head.setUint16(28, 4, true)
    const one = new DataView(new ArrayBuffer(46))
    one.setUint32(0, 0x02014b50, true)
    one.setUint16(8, isSecret ? 1 : 0, true)
    one.setUint16(10, isPacked ? 8 : 0, true)
    one.setUint32(20, body.length, true)
    one.setUint32(24, size, true)
    one.setUint16(28, called.length, true)
    one.setUint32(42, at, true)
    parts.push(new Uint8Array(head.buffer), new Uint8Array(called), new Uint8Array(4), body)
    list.push(new Uint8Array(one.buffer), new Uint8Array(called))
    at += 30 + called.length + 4 + body.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, list.reduce((sum, one) => sum + one.length, 0), true)
  end.setUint32(16, at, true)
  end.setUint16(20, text(note).length, true)
  return new Blob([...parts, ...list, new Uint8Array(end.buffer), new Uint8Array(text(note))])
}

const RULE = text('# Money back\n\nWithin 30 days.')
const ONE = { name: 'refunds', title: 'Refunds', address: null, changedOn: '2026-11-02T08:00:00.000Z', madeOn: null, fields: { team: ['service'] }, readers: ['role:hr'], class: null, file: { at: 'documents/00001 refunds.md', name: 'refunds.md', type: 'text/markdown', bytes: RULE.length, digest: 'ab' } }
const SAID = {
  kind: 'nexgile.knowledge-base', format: 1, savedAt: '2027-01-02T06:00:00.000Z', area: 'tests', version: 3,
  base: { id: 'refund-rules', title: 'Refund rules', about: 'When', labels: ['service'], examples: [], needsApproval: false, keepDays: 30, reading: null, settings: { by: 'both', length: 800, shared: 0, age: null, where: [], later: 'a setting of tomorrow' } },
  part: { after: null, to: null, documents: 1 }, whole: { documents: 1, bytes: RULE.length, hidden: 0, fromSources: 0, fromCases: 0, lost: 0 }, questions: 2, lost: [], documents: [ONE],
}
type Said = Omit<typeof SAID, 'documents'> & { documents: unknown[] }
const saved = (more: Partial<Record<keyof Said, unknown>> = {}, { folder = '', isPacked = false, others = [] as Entry[] } = {}): Blob =>
  zip([
    { name: `${folder}documents/00001 refunds.md`, bytes: RULE, isPacked }, ...others.map((one) => ({ ...one, name: `${folder}${one.name}` })),
    { name: `${folder}questions.csv`, bytes: text('question,document\r\nA?,refunds\r\n'), isPacked }, { name: `${folder}knowledge-base.json`, bytes: text(JSON.stringify({ ...SAID, ...more })), isPacked },
  ])
const problem = (...files: Blob[]) => readSaved(files).then(() => 'it was read', (error: unknown) => (error instanceof SavedWrong ? error.problem : error))

describe('A saved knowledge base', () => {
  test('is read with everything that is said about its documents, and each file comes when it is asked for', async () => {
    const found = await readSaved([saved()])
    expect(found).toMatchObject({ area: 'tests', version: 3, total: 1, lost: [], base: { id: 'refund-rules', needsApproval: false, keepDays: 30 }, questions: { count: 2 } })
    // what this Console does not know is not sent, because the Runtime would refuse all of it
    expect(found.base.settings).toEqual({ by: 'both', length: 800, shared: 0, age: null, where: [] })
    const [{ open, ...document }] = found.documents as [SavedDocument]
    expect(document).toEqual({ name: 'refunds', title: 'Refunds', address: null, changedOn: '2026-11-02T08:00:00.000Z', madeOn: null, fields: { team: ['service'] }, readers: ['role:hr'], class: null, size: RULE.length, digest: 'ab' })
    const file = await open()
    expect([file.name, file.type.split(';')[0], await file.text()]).toEqual(['refunds.md', 'text/markdown', '# Money back\n\nWithin 30 days.'])
    expect(await found.questions.table.text()).toContain('A?,refunds')
  })

  test('is read also when a computer has opened it and packed its folder again', async () => {
    const again = saved({}, { folder: 'refund-rules-3/', isPacked: true, others: [] })
    const found = await readSaved([again])
    expect(await (await found.documents[0]!.open()).text()).toBe('# Money back\n\nWithin 30 days.')
    const mac = zip([{ name: '__MACOSX/a/._knowledge-base.json', bytes: text('x') }, { name: '__MACOSX/knowledge-base.json', bytes: text('x') }, { name: 'a/documents/00001 refunds.md', bytes: RULE }, { name: 'a/knowledge-base.json', bytes: text(JSON.stringify(SAID)) }], 'a note at the end')
    expect((await readSaved([mac])).documents).toHaveLength(1)
  })

  test('in several files is one base again, and a file that somebody chooses twice counts once', async () => {
    const two = saved({ documents: [{ ...ONE, name: 'hotels' }], whole: { ...SAID.whole, documents: 2 } })
    const one = saved({ whole: { ...SAID.whole, documents: 2 }, lost: ['gone'] })
    expect((await readSaved([one, two, one])).documents.map(({ name }) => name)).toEqual(['refunds', 'hotels'])
    expect(await readSaved([one])).toMatchObject({ total: 2, lost: ['gone'] })
    expect([await problem(one, saved({ version: 4 })), await problem(one, saved({ area: 'sales' })), await problem(one, saved({ base: { ...SAID.base, id: 'other' } }))]).toEqual(['different', 'different', 'different'])
  })
})

describe('What is none, or is damaged, is not taken in at all', () => {
  test('another file, another archive, and one that a newer Runtime has made', async () => {
    expect([await problem(new Blob([])), await problem(new Blob(['%PDF-1.7'])), await problem(zip([{ name: 'a.txt', bytes: RULE }])), await problem(saved({ kind: 'nexgile.agent' })), await problem()]).toEqual(['not_one', 'not_one', 'not_one', 'not_one', 'not_one'])
    expect([await problem(saved({ format: 2 })), await problem(saved({ format: '1' }))]).toEqual(['newer', 'newer'])
  })

  test('one that broke off on its way', async () => {
    const whole = saved()
    for (const part of [0.3, 0.7, 0.95]) expect(['not_one', 'damaged']).toContain(await problem(whole.slice(0, Math.floor(whole.size * part))) as string)
    // its beginning is missing, and its list is there
    expect(await problem(whole.slice(40))).toBe('damaged')
  })

  test.each([
    ['nobody says who may read a document', { ...ONE, readers: undefined }],
    ['its readers are none', { ...ONE, readers: [] }],
    ['its readers are no readers', { ...ONE, readers: ['everybody'] }],
    ['its readers are those of another system', { ...ONE, readers: ['there:x:group-1'] }],
    ['its readers are a word', { ...ONE, readers: 'role:hr' }],
    ['it has no name', { ...ONE, name: '' }],
    ['its file is not in it', { ...ONE, file: { ...ONE.file, at: 'documents/00002 x.md' } }],
    ['its file has another length', { ...ONE, file: { ...ONE.file, bytes: 3 } }],
    ['its fields are no fields', { ...ONE, fields: { team: 'service' } }],
    ['its class is a number', { ...ONE, class: 7 }],
    ['it is nothing', null],
  ])('one in which %s', async (_what, document) => expect(await problem(saved({ documents: [document] }))).toBe('damaged'))

  test('a packed document that becomes larger than it says, or another one, does not come', async () => {
    const large = zip([{ name: 'documents/00001 refunds.md', bytes: new Uint8Array(5_000_000), isPacked: true, size: RULE.length }, { name: 'knowledge-base.json', bytes: text(JSON.stringify(SAID)) }])
    const { documents: [document] } = await readSaved([large])
    expect(await document!.open().catch((error: SavedWrong) => error.problem)).toBe('damaged')
    const secret = zip([{ name: 'documents/00001 refunds.md', bytes: RULE, isSecret: true }, { name: 'knowledge-base.json', bytes: text(JSON.stringify(SAID)) }])
    expect(await (await readSaved([secret])).documents[0]!.open().catch((error: SavedWrong) => error.problem)).toBe('damaged')
  })

  test('and a base in which nobody can read whether the owner approves each version asks for it', async () => {
    expect((await readSaved([saved({ base: { ...SAID.base, needsApproval: undefined } })])).base.needsApproval).toBe(true)
  })
})

describe('Whether a file is one', () => {
  test('says the list in it, and only for an archive', async () => {
    const as = (bytes: Blob, name: string) => isSaved(new File([bytes], name))
    expect([await as(saved(), 'rules.zip'), await as(saved({}, { folder: 'rules/' }), 'Rules.ZIP'), await as(saved(), 'rules.pdf'), await as(zip([{ name: 'a.txt', bytes: RULE }]), 'a.zip'), await as(new Blob(['no archive']), 'b.zip'), await as(zip([{ name: 'a/b/knowledge-base.json', bytes: RULE }]), 'c.zip')]).toEqual([true, true, false, false, false, false])
  })
})

describe('What comes of it', () => {
  const of = (name: string, readers: 'all' | string[], ofClass: string | null = null): SavedDocument => ({ name, title: name, address: null, changedOn: null, madeOn: null, fields: {}, readers, class: ofClass, size: 1, digest: null, open: async () => new File([], name) })
  const sorted = (documents: SavedDocument[], there: Array<[string, string[]]> = [], classes: string[] = []) => {
    const found = sortedFor({ documents }, classes.map((id) => ({ id })) as never, new Map(there))
    return [found.documents.map(({ name, readers }) => [name, readers]), found.ofClass.map(({ name }) => name), found.ofOthers.map(({ name }) => name)]
  }
  test('nobody may read more than before, neither there nor here', () => {
    expect(sorted([of('a', 'all'), of('b', ['role:hr']), of('c', ['role:hr', 'role:board']), of('d', ['role:hr'])], [['a', ['role:board']], ['c', ['role:board', 'person:1']], ['d', ['role:board']]])).toEqual([
      [['a', ['role:board']], ['b', ['role:hr']], ['c', ['role:board']]], [], ['d'],
    ])
  })
  test('a document with the rights of another system stays as it is here', () => expect(sorted([of('a', 'all')], [['a', ['there:x:1']]])).toEqual([[], [], ['a']]))
  test('a class that has no rules here keeps its document out', () => expect(sorted([of('a', 'all', 'protected'), of('b', 'all', 'official'), of('c', 'all')], [], ['official'])).toEqual([[['b', 'all'], ['c', 'all']], ['a'], []]))
  test('roles and people are counted once', () => expect(readersIn([of('a', 'all'), of('b', ['role:hr', 'person:1']), of('c', ['person:1', 'person:2', 'role:board'])])).toEqual({ documents: 2, roles: ['board', 'hr'], people: 2 }))
})
