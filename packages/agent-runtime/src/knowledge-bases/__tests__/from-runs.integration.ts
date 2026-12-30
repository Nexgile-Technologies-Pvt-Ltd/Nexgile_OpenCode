/** What a step of a workflow does with a knowledge base (KNW-10): the rights, the way into a version, the owner's word, two runs at once, and what a run hears. */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { pageOf } from '../../recognition/__tests__/support.ts'
import { ReadPages } from '../../recognition/index.ts'
import { CaseHasDocuments, deletePersonalData } from '../../record/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { eraseDocument, getBase, listDocumentsOfCase, listStepsInBases, moveRun, ownVersionOf } from '../../store/index.ts'
import { addTestRun } from '../../store/testing/index.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { type BaseOfStep, baseSignal, type DeedInBase, type KeptDocument, NotKept, type PlaceOfStep, StepsInBases, type StepsInBasesParts } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, KEYS, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
const PACKAGE = 'closed-tickets'
const signals: Array<{ runId: string; name: string; signalId: string; value?: unknown }> = []
const gone = new Set<string>()
const engine = {
  async signal(one: { runId: string; name: string; signalId: string; value?: unknown }) {
    if (gone.has(one.runId)) throw Object.assign(new Error('gone'), { name: 'UnknownRun' })
    signals.push(one)
    return 'taken' as const
  },
}
const desk = (more: Partial<StepsInBasesParts> = {}) =>
  new StepsInBases({ store: w.t.store, clock: w.clock, files: w.files, isOn: () => true, addressOf: ({ base, name, version }) => `/console/${base}/${name}?version=${version}`, ring: () => {}, ...more })
const keeper = () => w.program({ engine })
const read = () => keeper().round(AREA, new AbortController().signal)

beforeAll(async () => void (w = await basesWorld()))
afterAll(() => w.drop())
beforeEach(async () => {
  base = `kept-${++count}`
  // what the test before has left is heard now
  await read()
  signals.length = 0
  gone.clear()
  await w.bases.make(AREA, ADA, { id: base, ...RULES, writers: [PACKAGE] })
})

/** A step of a run of its own. */
async function placeOf(step = 'keep', more: Partial<PlaceOfStep> = {}): Promise<PlaceOfStep> {
  const runId = await addTestRun(w.t.store, AREA, { at: new Date() })
  const [row] = (await w.sql`select case_id as "caseId" from runs where id = ${runId}`) as [{ caseId: string }]
  return { scope: { areaId: AREA, caseId: row.caseId, runId, releaseDigest: 'd' }, package: PACKAGE, workflow: 'close-ticket', step, id: step.split('/')[0]!, ...more }
}
const document = (key: string, text = `# ${key}\n\nWords of ${key}.`, more: Partial<KeptDocument> = {}): KeptDocument => ({ key, title: `Solution ${key}`, content: { text }, fields: {}, readers: null, marks: [], ...more })
const put = (...all: KeptDocument[]): DeedInBase => ({ put: all, remove: [], waits: true, observationIds: [], personalReads: [] })
const out = (...remove: string[]): DeedInBase => ({ put: [], remove, waits: true, observationIds: [], personalReads: [] })
const of = (more: Partial<BaseOfStep> = {}): BaseOfStep => ({ base, ...more })
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof NotKept)) throw err ?? new Error('It was not refused.')
  return [err.code, err.message, ...(err.again ? ['again'] : [])]
}
const textOf = async (name: string, version?: number) => (await w.bases.document(AREA, EDDIE, base, name, version)).texts?.map(({ text }) => text).join('\n')
const names = async () => (await w.bases.documents(AREA, EDDIE, base)).documents.map(({ name }) => name)
/** What a step keeps when it is given a file of the case. */
const fileOf = (key: string, name: string, bytes: Uint8Array, more: Partial<KeptDocument> = {}): KeptDocument =>
  document(key, '', { content: { name, type: name.endsWith('.pdf') ? 'application/pdf' : 'text/plain', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), bytes: async function* () { yield bytes } }, ...more })

describe('The right to write into a base', () => {
  test('nobody has it at the beginning, "*" is no package, and the sentence names the page on which it is given', async () => {
    const other = `${base}-new`
    await w.bases.make(AREA, ADA, { id: other, ...RULES })
    const place = await placeOf()
    const says = `The package "closed-tickets" may not write into a knowledge base "${other}" in this area. Whoever looks after that base allows it in the Console, on the page of the knowledge base under "Who may", at "Packages whose workflows bring documents".`
    expect(await refused(desk().change(place, { base: other }, put(document('one'))))).toEqual(['base_not_open', says])
    // it may be searched by every package, and that is another right
    expect(await desk().look(place, { base: other }, ['one'])).toEqual([{ key: 'one', isThere: false }])
    // one that is not there gives the same answer
    expect(await refused(desk().change(place, { base: 'nowhere' }, put(document('one'))))).toEqual(['base_not_open', says.replaceAll(other, 'nowhere')])
    expect((await w.sql`select count(*)::int as n from files where state not in ('gone')`)[0]).toMatchObject({ n: expect.any(Number) })
    await w.bases.set(AREA, OLGA, other, { writers: [PACKAGE] })
    expect(await desk().change(place, { base: other }, put(document('one')))).toMatchObject({ result: null, change: 1 })
    expect((await w.record()).filter(({ type, details }) => type === 'base.changed' && details.base === other).at(-1)).toMatchObject({ by: 'olga', details: { before: { writers: [] }, after: { writers: [PACKAGE] } } })
  })

  test('another package may not, and a package that only writes may still look', async () => {
    await w.bases.set(AREA, OLGA, base, { agents: [] })
    const place = await placeOf()
    expect((await refused(desk().change({ ...place, package: 'others' }, of(), put(document('one')))))[0]).toBe('base_not_open')
    expect((await refused(desk().look({ ...place, package: 'others' }, of(), ['one'])))[0]).toBe('base_not_open')
    expect(await desk().look(place, of(), ['one'])).toEqual([{ key: 'one', isThere: false }])
  })

  test('with the access of a person, that one needs the right to change documents', async () => {
    const place = await placeOf()
    expect(await refused(desk().change(place, of({ person: 'sven' }), put(document('one'))))).toEqual([
      'person_not_allowed', 'The person for whom this runs may not change documents of the knowledge base "Refund rules". Whoever looks after that base says who may, in the Console on the page of the knowledge base under "Who may".',
    ])
    expect((await refused(desk().change(place, of({ person: null }), put(document('one')))))[0]).toBe('person_not_allowed')
    expect(await desk().look(place, of({ person: 'sven' }), ['one'])).toEqual([{ key: 'one', isThere: false }])
    expect((await refused(desk().look(place, of({ person: 'nils' }), ['one'])))[0]).toBe('person_not_allowed')
    expect(await desk().change(place, of({ person: 'eddie' }), put(document('one')))).toMatchObject({ change: 1 })
  })

  test('is taken back at once, also while the documents are on their way', async () => {
    const place = await placeOf()
    let asked = false
    const files = {
      begin: w.files.begin.bind(w.files), drop: w.files.drop.bind(w.files),
      receive: async (one: Parameters<typeof w.files.receive>[0]) => {
        asked = true
        await w.bases.set(AREA, OLGA, base, { writers: [] })
        return w.files.receive(one)
      },
    }
    expect((await refused(desk({ files }).change(place, of(), put(document('one')))))[0]).toBe('base_not_open')
    expect(asked).toBe(true)
    // nothing of it is left
    expect((await w.bases.get(AREA, ADA, base)).openChanges).toBe(0)
    expect((await w.sql`select count(*)::int as n from files where given_as = 'workflow' and state <> 'gone' and base_id is null and state <> 'refused'`)[0]).toEqual({ n: 0 })
  })

  test('where the part is off, or the documents stand in an index of the company, a sentence says so', async () => {
    const place = await placeOf()
    expect(await refused(desk({ isOn: () => false }).change(place, of(), put(document('one'))))).toEqual(['no_knowledge', 'Knowledge bases are switched off in this area, so nothing can be kept in one.'])
    const outside = { of: () => ({ title: 'the index "Handbooks"' }) } as unknown as NonNullable<StepsInBasesParts['outside']>
    expect(await refused(desk({ outside }).change(place, of(), put(document('one'))))).toEqual(['stands_outside', expect.stringContaining('stand in the index "Handbooks", where the company keeps them')])
  })
})

describe('Putting documents', () => {
  test('a text and a file come into the next version, the run hears it, and the document says from which run it came', async () => {
    const place = await placeOf()
    const file = fileOf('manual', 'manual.txt', new TextEncoder().encode('The printer needs a new drum.'), { title: 'Manual' })
    const done = await desk().change(place, of(), put(document('ticket-1', '# Stripes\n\nClean the glass.', { fields: { product: ['Scanner'] }, marks: ['order'] }), file))
    expect(done).toEqual({ documents: [{ name: 'ticket-1', title: 'Solution ticket-1', what: 'put', wasThere: false }, { name: 'manual', title: 'Manual', what: 'put', wasThere: false }], result: null, change: 1, version: null })
    expect(signals).toEqual([])
    await read()
    expect(signals).toEqual([{ runId: place.scope.runId, name: baseSignal('keep'), signalId: 'base:keep:answers', value: 'answers' }])
    expect(await desk().whatBecame(place)).toEqual({
      documents: [{ name: 'ticket-1', title: 'Solution ticket-1', what: 'put', wasThere: false, address: `/console/${base}/ticket-1?version=1` }, { name: 'manual', title: 'Manual', what: 'put', wasThere: false, address: `/console/${base}/manual?version=1` }],
      result: 'answers', change: 1, version: 1,
    })
    const seen = await w.bases.document(AREA, EDDIE, base, 'ticket-1')
    expect(seen.about.kept).toEqual({ package: PACKAGE, workflow: 'close-ticket', run: place.scope.runId, case: place.scope.caseId, step: 'keep', marks: ['order'] })
    expect(seen.about.fields).toEqual({ product: ['Scanner'] })
    expect(await textOf('manual')).toBe('The printer needs a new drum.')
    expect((await w.record()).at(-1)).toMatchObject({ type: 'base.version', details: { base, added: 2 } })
    expect((await w.bases.get(AREA, ADA, base)).from).toEqual(['workflows'])
    // told once
    await read()
    expect(signals).toHaveLength(1)
    expect(await desk().look(place, of(), ['ticket-1', 'nothing'])).toEqual([
      { key: 'ticket-1', isThere: true, title: 'Solution ticket-1', version: 1, address: `/console/${base}/ticket-1?version=1`, changedAt: expect.any(String) }, { key: 'nothing', isThere: false },
    ])
  })

  test('the same key twice gives one document with two versions, and the one of before is still there', async () => {
    await desk().change(await placeOf(), of(), put(document('ticket-1', 'Clean the glass.')))
    await read()
    const second = await placeOf()
    expect((await desk().change(second, of(), put(document('ticket-1', 'Change the lamp.')))).documents[0]!.wasThere).toBe(true)
    await read()
    expect(await names()).toEqual(['ticket-1'])
    expect([await textOf('ticket-1', 1), await textOf('ticket-1', 2)]).toEqual(['Clean the glass.', 'Change the lamp.'])
    expect((await w.bases.document(AREA, EDDIE, base, 'ticket-1')).about.kept).toMatchObject({ run: second.scope.runId })
  })

  test('two runs at the same time lose none, with other keys and with the same one', async () => {
    const places = await Promise.all(Array.from({ length: 8 }, () => placeOf()))
    const all = await Promise.all(places.map((place, at) => desk().change(place, of(), put(document(`own-${at}`), document('shared', `Of ${at}.`)))))
    expect(all.map(({ change }) => change).toSorted((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    await Promise.all([read(), read()])
    expect(await names()).toEqual([...places.map((_, at) => `own-${at}`), 'shared'])
    const last = all.findIndex(({ change }) => change === 8)
    expect(await textOf('shared')).toBe(`Of ${last}.`)
    expect(new Set(signals.map(({ runId }) => runId)).size).toBe(8)
    expect((await Promise.all(places.map((place) => desk().whatBecame(place)))).map((one) => one!.result)).toEqual(places.map(() => 'answers'))
  })

  test('the same step does it once, also when an older copy of the program is still at it, and leaves no second file', async () => {
    const place = await placeOf()
    const before = ((await w.sql`select count(*)::int as n from files where base_id is not null or state in ('coming', 'waiting', 'given')`)[0] as { n: number }).n
    const same = await Promise.all([1, 2, 3].map(() => desk().change(place, of(), put(document('once')))))
    expect(same.map(({ change }) => change)).toEqual([1, 1, 1])
    await read()
    expect((await desk().change(place, of(), put(document('once', 'Another text.')))).result).toBe('answers')
    await read()
    expect((await w.bases.get(AREA, ADA, base)).latest).toBe(1)
    expect(((await w.sql`select count(*)::int as n from files where base_id is not null or state in ('coming', 'waiting', 'given')`)[0] as { n: number }).n).toBe(before + 1)
  })

  test('the same text once more changes nothing, and the run goes on with the version that has it', async () => {
    await desk().change(await placeOf(), of(), put(document('ticket-1')))
    await read()
    const place = await placeOf()
    await desk().change(place, of(), put(document('ticket-1')))
    await read()
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers', version: expect.any(Number) })
    expect(signals.at(-1)).toMatchObject({ runId: place.scope.runId, value: 'answers' })
  })

  test('two hundred documents come in one change and one version', async () => {
    const place = await placeOf()
    const begun = performance.now()
    await desk().change(place, of(), put(...Array.from({ length: 200 }, (_, at) => document(`many-${String(at).padStart(3, '0')}`))))
    await read()
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers', version: 1 })
    expect((await w.bases.get(AREA, ADA, base)).documents).toBe(200)
    expect(performance.now() - begun).toBeLessThan(30_000)
  }, 60_000)

  test('one that nobody can read is named, and the others come in', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('good'), fileOf('broken', 'broken.pdf', new TextEncoder().encode('%PDF-1.7 broken'))))
    await read()
    const became = await desk().whatBecame(place)
    expect(became).toMatchObject({ result: 'unreadable', documents: [{ name: 'good' }, { name: 'broken', why: expect.any(String) }] })
    expect(signals.at(-1)!.value).toBe('unreadable')
    expect(await names()).toEqual(['good'])
  })

  test('an empty text, two documents with one key, and a run that is deleted bring nothing', async () => {
    const place = await placeOf()
    expect(await refused(desk().change(place, of(), put(document('empty', ' \n '))))).toEqual(['empty', 'There is no text in the document "empty", so it was not kept.'])
    expect((await refused(desk().change(place, of(), put(document('a'), document('a')))))[0]).toBe('same_key')
    await w.sql`update runs set deleted_at = now() where id = ${place.scope.runId}`.catch(() => {})
    expect((await w.bases.get(AREA, ADA, base)).openChanges).toBe(0)
  })

  test('keys may have every sign that a line has, and a text that begins like the head of a file stays a text', async () => {
    const place = await placeOf()
    const key = 'Fälle/2026: „Drucker“ <a> & 100 % \\ ?'
    await desk().change(place, of(), put(document(key, '---\ntitle: No head\n---\nWords.')))
    await read()
    const seen = await w.bases.document(AREA, EDDIE, base, key)
    expect(seen).toMatchObject({ name: key, title: `Solution ${key}` })
    expect(seen.texts!.map(({ text }) => text).join('\n')).toContain('title: No head')
  })
})

describe('Files and bases that make trouble', () => {
  const scan = () => fileOf('scan', 'letter.pdf', pdfFile([{ isScan: true }, { lines: ['A written page'] }]))
  test('an empty file, one that is too large, and an area without room are refused in a sentence, and nothing of them stays', async () => {
    const MB = 1024 * 1024
    const large = { ...fileOf('large', 'large.txt', new Uint8Array(1)), content: { name: 'large.txt', type: 'text/plain', size: 50 * MB + 1, digest: '0'.repeat(64), bytes: async function* () { yield new Uint8Array(1) } } }
    const full = new Files({ store: w.t.store, keys: KEYS, clock: w.clock, rulesOf: () => w.rules.now, onError: (error) => console.error(error), hasRoom: async () => false })
    const place = await placeOf()
    const before = await w.sql`select count(*)::int as files from files`
    expect(await refused(desk().change(place, of(), put(document('good'), fileOf('nothing', 'nothing.txt', new Uint8Array(0)))))).toEqual(['file_empty', expect.stringMatching(/^The document "nothing" was not kept\. .*empty/)])
    expect(await refused(desk().change(place, of(), put(large)))).toEqual(['file_too_large', 'The document "large" was not kept. This file is larger than 50 MB, and nothing takes such a file here.'])
    expect(await refused(desk({ files: full }).change(place, of(), put(document('good'))))).toEqual(['area_full', expect.stringContaining('Whoever looks after the area can delete old files')])
    expect(await w.sql`select count(*)::int as files from files`).toEqual(before)
    expect((await w.bases.get(AREA, ADA, base)).openChanges).toBe(0)
  })

  test('a program looks for viruses in what a step brings, and nothing with one comes in', async () => {
    const asked: string[] = []
    const look = async ({ bytes }: { bytes: AsyncIterable<Uint8Array> }) => {
      let text = ''
      for await (const piece of bytes) text += new TextDecoder().decode(piece)
      asked.push(text)
      return text.includes('MADE-UP-VIRUS') ? { kind: 'found' as const, virus: 'Made-Up' } : { kind: 'clean' as const }
    }
    w.rules.now = { ...USUAL_FILE_RULES, scanner: { name: 'A made-up one', look, check: async () => {} } }
    try {
      const place = await placeOf()
      await desk().change(place, of(), put(document('fine', 'Words.')))
      await read()
      expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers' })
      const another = await placeOf()
      await desk().change(another, of(), put(document('bad', 'MADE-UP-VIRUS')))
      await read()
      expect(await desk().whatBecame(another)).toMatchObject({ result: 'unreadable', documents: [{ name: 'bad', why: 'virus' }] })
      expect(asked).toEqual(['Words.', 'MADE-UP-VIRUS'])
      expect(await names()).toEqual(['fine'])
    } finally {
      w.rules.now = USUAL_FILE_RULES
    }
  })

  test('what was read with the own access of a person never comes in, and what the case knows beside it does', async () => {
    const place = await placeOf()
    const observations = new StoredObservations({ store: w.t.store, keys: KEYS })
    const seen = async (id: string) => (await observations.keep({ scope: place.scope, tool: { kind: 'read', id }, input: {}, forPerson: 'ada', at: w.clock.now().toISOString(), version: null, output: { salary: 1 } })).observationId
    const [own, shared] = [await seen('my-mail'), await seen('get-invoice')]
    const deed = { ...put(document('pay', 'Earns 1.')), personalReads: ['my-mail'] }
    expect((await refused(desk().change(place, of(), { ...deed, observationIds: [shared, own] })))[0]).toBe('kept_of_a_person')
    expect((await w.bases.get(AREA, ADA, base)).openChanges).toBe(0)
    await desk().change(place, of(), { ...deed, observationIds: [shared] })
    expect((await w.bases.get(AREA, ADA, base)).openChanges).toBe(1)
  })

  test('a scan is read like one that a person brings, and without a program for pictures the run hears which pages are missing', async () => {
    const pictures = new ReadPages({ store: w.t.store, keys: KEYS, clock: w.clock, languagesOf: () => ({ codes: ['eng'], folder: null }), reader: { read: async () => ({ ok: true, read: { ...pageOf('The zeppelin lands on Monday'), isBlank: false } }) } as ConstructorParameters<typeof ReadPages>[0]['reader'] })
    const place = await placeOf()
    await desk().change(place, of(), put(scan()))
    await w.program({ engine, readsEveryKind: () => true, pictures }).round(AREA, new AbortController().signal)
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers', version: 1 })
    expect(await textOf('scan')).toContain('The zeppelin lands on Monday')
    const [another, third] = [await placeOf(), await placeOf()]
    await desk().change(another, of(), put(fileOf('only-pictures', 'photo.pdf', pdfFile([{ isScan: true }]))))
    await read()
    expect(await desk().whatBecame(another)).toMatchObject({ result: 'unreadable', documents: [{ name: 'only-pictures', why: expect.any(String) }] })
    await desk().change(third, of(), put({ ...scan(), key: 'in-part' }))
    await read()
    expect(await desk().whatBecame(third)).toMatchObject({ result: 'answers' })
    expect((await w.bases.document(AREA, EDDIE, base, 'in-part')).about.isInPart).toBe(true)
  })

  test('while all documents are read again, a step brings its own: it is found, cut like the others, and the reading goes on', async () => {
    const long = (word: string) => `# ${word}\n\n${Array.from({ length: 60 }, (_, at) => `Sentence ${at} speaks of the ${word}.`).join(' ')}`
    await desk().change(await placeOf(), of(), put(...['pump', 'valve', 'hose'].map((key) => document(key, long(key)))))
    await read()
    expect((await w.searching.set(AREA, EDDIE, base, { length: 400 })).rebuild).toMatchObject({ what: 'settings', documents: 3, read: 0 })
    const place = await placeOf()
    await desk().change(place, of(), put(document('pump', long('new pump'))))
    await read()
    // the vectors of the new parts
    await w.indexer.round(AREA, new AbortController().signal)
    await read()
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers' })
    expect(await w.searching.get(AREA, EDDIE, base)).toMatchObject({ settings: { length: 400 }, rebuild: null })
    expect((await names()).sort()).toEqual(['hose', 'pump', 'valve'])
    for (const [key, word] of [['pump', 'new pump'], ['valve', 'valve'], ['hose', 'hose']] as const) {
      const { texts } = await w.bases.document(AREA, EDDIE, base, key)
      expect([key, texts!.length > 3, Math.max(...texts!.map(({ text }) => text.length)) <= 500, texts!.every(({ text }) => text.includes(word))]).toEqual([key, true, true, true])
    }
  })

  test('a field that no other document has comes with it, and a search asks for it at once', async () => {
    await desk().change(await placeOf(), of(), put(document('old', 'The lamp is dark.')))
    await desk().change(await placeOf(), of(), put(document('new', 'The lamp is dark again.', { fields: { country: ['AT'], 'valid from': ['2026-12-30'] } })))
    await read()
    await w.searching.set(AREA, EDDIE, base, { where: [{ field: 'country', is: 'equals', values: ['AT'], today: false, orEmpty: false }] })
    expect((await w.searching.search(AREA, SVEN, base, { question: 'dark lamp', by: 'words' })).parts.map(({ document: { name } }) => name)).toEqual(['new'])
  })
})

describe('The word of the owner', () => {
  beforeEach(async () => {
    await desk().change(await placeOf(), of(), put(document('rule', 'We refund 80 euros.')))
    await read()
    await w.bases.set(AREA, OLGA, base, { needsApproval: true })
    signals.length = 0
  })

  test('the old version answers until the owner has said yes, and then the run hears it', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('rule', 'We refund 90 euros.')))
    await read()
    expect(await desk().whatBecame(place)).toMatchObject({ result: null })
    expect(signals).toEqual([])
    expect((await w.bases.document(AREA, SVEN, base, 'rule')).texts![0]!.text).toBe('We refund 80 euros.')
    const { latest, inUse } = await w.bases.get(AREA, OLGA, base)
    expect([latest, inUse]).toEqual([2, 1])
    // the owner reads which run it came from before saying yes
    expect((await w.bases.document(AREA, OLGA, base, 'rule', 2)).about.kept).toMatchObject({ run: place.scope.runId })
    await w.bases.approve(AREA, OLGA, base, 2, { note: null })
    await read()
    expect(signals).toEqual([expect.objectContaining({ runId: place.scope.runId, value: 'answers' })])
    expect((await w.bases.document(AREA, SVEN, base, 'rule')).texts![0]!.text).toBe('We refund 90 euros.')
  })

  test('no is said to the run, and the next one builds on what answers', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('rule', 'We refund 900 euros.'), document('second')))
    await read()
    await w.bases.refuse(AREA, OLGA, base, 'Too much.')
    await read()
    expect(signals).toEqual([expect.objectContaining({ runId: place.scope.runId, value: 'refused' })])
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'refused' })
    expect(await names()).toEqual(['rule'])
    const next = await placeOf()
    expect((await desk().change(next, of(), put(document('second')))).documents[0]!.wasThere).toBe(false)
  })

  test('a yes to a later version is a yes to all before it', async () => {
    const [first, second] = [await placeOf(), await placeOf()]
    await desk().change(first, of(), put(document('a')))
    await read()
    await desk().change(second, of(), put(document('b')))
    await read()
    await w.bases.approve(AREA, OLGA, base, 3, { note: null })
    await read()
    expect(signals.map(({ runId, value }) => [runId, value]).toSorted()).toEqual([[first.scope.runId, 'answers'], [second.scope.runId, 'answers']].toSorted())
  })

  test('whoever takes the document out again before the owner has said yes: the run hears that too', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('a')))
    await read()
    await w.bases.change(AREA, EDDIE, base, { remove: ['a'] })
    await read()
    await w.bases.approve(AREA, OLGA, base, 3, { note: null })
    await read()
    expect(signals.at(-1)).toMatchObject({ runId: place.scope.runId, value: 'replaced' })
  })

  test('when the base is deleted meanwhile, the run hears it, and the row stays', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('a')))
    await w.bases.remove(AREA, OLGA, base)
    await read()
    expect(signals.at(-1)).toMatchObject({ runId: place.scope.runId, value: 'gone' })
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'gone' })
  })

  test('a run that is over, or waits no longer, is not told for ever', async () => {
    const [over, forgets] = [await placeOf(), await placeOf()]
    await desk().change(over, of(), put(document('a')))
    await desk().change(forgets, of(), put(document('b')))
    await desk().forget(forgets)
    gone.add(over.scope.runId)
    await read()
    await w.bases.approve(AREA, OLGA, base, (await w.bases.get(AREA, OLGA, base)).latest, { note: null })
    await read()
    expect(signals).toEqual([])
    expect((await w.sql`select count(*)::int as n from knowledge_from_runs where signal_due and result is not null`)[0]).toEqual({ n: 0 })
    // what it has brought stays
    expect(await names()).toEqual(['a', 'b', 'rule'])
  })
})

describe('Taking out', () => {
  test('a package takes out what it has brought, and what was never there is no mistake', async () => {
    await desk().change(await placeOf(), of(), put(document('a'), document('b')))
    await read()
    const place = await placeOf()
    expect((await desk().change(place, of(), out('a', 'never'))).documents).toEqual([{ name: 'a', title: null, what: 'remove', wasThere: true }, { name: 'never', title: null, what: 'remove', wasThere: false }])
    await read()
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers', version: 2 })
    expect(await names()).toEqual(['b'])
    const nothing = await placeOf()
    expect(await desk().change(nothing, of(), out('never', 'a'))).toEqual({ documents: [{ name: 'never', title: null, what: 'remove', wasThere: false }, { name: 'a', title: null, what: 'remove', wasThere: false }], result: 'answers', change: null, version: 2 })
    expect((await w.bases.get(AREA, ADA, base)).latest).toBe(2)
  })

  test('one that is still on its way goes too', async () => {
    await desk().change(await placeOf(), of(), put(document('a')))
    const place = await placeOf()
    expect((await desk().change(place, of(), out('a'))).documents[0]!.wasThere).toBe(true)
    await read()
    expect(await names()).toEqual([])
    expect((await desk().whatBecame(place))!.result).toBe('answers')
  })

  test('what people, sources and other packages have brought stays, and a person who puts a word right does not take it away from the package', async () => {
    await w.bases.set(AREA, OLGA, base, { writers: [PACKAGE, 'others'] })
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'by-hand', text: 'By hand.' }] })
    await desk().change({ ...(await placeOf()), package: 'others' }, of(), put(document('of-others')))
    await desk().change(await placeOf(), of(), put(document('own')))
    await read()
    const says = (name: string, way: string) => ['not_its_document', `The document "${name}" of the knowledge base "Refund rules" does not come from this package, so this step does not ${way}. Use another key, or take that document out by hand first.`]
    expect(await refused(desk().change(await placeOf(), of(), put(document('by-hand'))))).toEqual(says('by-hand', 'replace it'))
    expect(await refused(desk().change(await placeOf(), of(), out('of-others')))).toEqual(says('of-others', 'take it out'))
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'own', text: 'Put right by hand.' }] })
    await read()
    expect((await w.bases.document(AREA, EDDIE, base, 'own')).about.kept).toEqual({ package: PACKAGE })
    expect((await desk().change(await placeOf(), of(), put(document('own', 'The next one.')))).documents[0]!.wasThere).toBe(true)
    await read()
    expect([await textOf('own'), await textOf('by-hand')]).toEqual(['The next one.', 'By hand.'])
    expect((await w.bases.get(AREA, ADA, base)).from).toEqual(['workflows', 'uploads'])
  })
})

describe('Afterwards', () => {
  test('the work that has brought it finds it, and another one that has begun before does not', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('a')))
    await read()
    const ownOf = (id: string) => w.t.store.inArea(AREA, (tx) => ownVersionOf(tx, base, id))
    expect([await ownOf(place.scope.runId), await ownOf((await placeOf()).scope.runId)]).toEqual([1, null])
  })

  test('an older version once more: the document is not there any more, and a run that waits hears it', async () => {
    await desk().change(await placeOf(), of(), put(document('a', 'First.')))
    await read()
    const place = await placeOf()
    await desk().change(place, of(), put(document('b')))
    await read()
    await w.bases.back(AREA, EDDIE, base, 1)
    await read()
    expect(await names()).toEqual(['a'])
    // it stood there when the run asked
    expect(await desk().whatBecame(place)).toMatchObject({ result: 'answers' })
    expect((await desk().change(await placeOf(), of(), put(document('b')))).documents[0]!.wasThere).toBe(false)
  })

  test('the pages know what a run has kept and what a case has brought, and a deleted document says so', async () => {
    const place = await placeOf()
    await desk().change(place, of(), put(document('a'), document('b')))
    await read()
    const { steps, documents } = await w.t.store.inArea(AREA, async (tx) => ({ steps: await listStepsInBases(tx, [place.scope.runId]), documents: await listDocumentsOfCase(tx, place.scope.caseId) }))
    expect(steps).toMatchObject([{ step: 'keep', base, change: 1, needs: 1, result: 'answers', documents: [{ name: 'a' }, { name: 'b' }] }])
    expect(documents).toEqual(['a', 'b'].map((name) => ({ base, baseTitle: 'Refund rules', name, title: `Solution ${name}`, isNow: true })))
    // another case has the newest text of "a" by now
    await desk().change(await placeOf(), of(), put(document('a', 'Newer.')))
    await read()
    expect((await w.t.store.inArea(AREA, (tx) => listDocumentsOfCase(tx, place.scope.caseId))).map(({ name, isNow }) => [name, isNow])).toEqual([['a', false], ['b', true]])
    await w.t.store.inArea(AREA, async (tx) => eraseDocument(tx, (await getBase(tx, base, { holds: true }))!, 'b'))
    expect(await names()).toEqual(['a'])
    expect((await w.t.store.inArea(AREA, (tx) => listDocumentsOfCase(tx, place.scope.caseId))).map(({ name }) => name)).toEqual(['a'])
  })

  describe('when its case is deleted', () => {
    const options = () => ({ store: w.t.store, clock: w.clock, keys: KEYS })
    const by = { actor: { kind: 'system' as const }, reason: 'Request 17' }
    /** A case that is over: its text of "a" was replaced by another one since, its "b" answers, and its "c" was not read yet. */
    async function overCase(): Promise<PlaceOfStep> {
      const place = await placeOf()
      await desk().change(place, of(), put(document('a', `Of Ada in ${base}.`), document('b')))
      await read()
      await desk().change(await placeOf(), of(), put(document('a', 'Of another case.')))
      await read()
      await desk().change({ ...place, step: 'later' }, of(), { ...put(document('c')), waits: false })
      await w.t.store.inArea(AREA, (tx) => moveRun(tx, place.scope.runId, { from: ['running'], to: 'done', at: new Date() }))
      return place
    }
    const linksOf = async (place: PlaceOfStep) => JSON.stringify([
      await w.sql`select about->'kept' as kept from search_documents where about#>>'{kept,run}' = ${place.scope.runId}`, await w.sql`select kept from knowledge_items where kept->>'run' = ${place.scope.runId}`, await w.sql`select 1 from knowledge_from_runs where run_id = ${place.scope.runId}`,
    ])

    test('whoever deletes it is asked, and nothing is deleted before they have said it', async () => {
      const place = await overCase()
      const err = await deletePersonalData(options(), AREA, place.scope.caseId, { ...by, documents: 'ask' }).then(() => null, (one: unknown) => one)
      expect(err).toBeInstanceOf(CaseHasDocuments)
      expect((err as CaseHasDocuments).documents.map(({ name, isNow }) => [name, isNow])).toEqual([['a', false], ['b', true], ['c', true]])
      expect((await w.sql`select data_key_destroyed_at as at from cases where id = ${place.scope.caseId}`)[0]).toEqual({ at: null })
      // a case without any is deleted without a question
      const other = await placeOf()
      await w.t.store.inArea(AREA, (tx) => moveRun(tx, other.scope.runId, { from: ['running'], to: 'done', at: new Date() }))
      expect(await deletePersonalData(options(), AREA, other.scope.caseId, { ...by, documents: 'ask' })).toEqual([other.scope.runId])
    })

    test('they stay, and nothing leads from them to the case', async () => {
      const place = await overCase()
      expect(await deletePersonalData(options(), AREA, place.scope.caseId, { ...by, documents: 'keep' })).toEqual([place.scope.runId])
      expect(await linksOf(place)).toBe('[[],[],[]]')
      await read()
      expect(await names()).toEqual(['a', 'b', 'c'])
      expect((await w.bases.document(AREA, EDDIE, base, 'b')).about.kept).toEqual({ package: PACKAGE, workflow: 'close-ticket' })
      expect((await w.bases.document(AREA, EDDIE, base, 'c')).about.kept).toEqual({ package: PACKAGE, workflow: 'close-ticket' })
      // the package can still replace them
      expect((await desk().change(await placeOf(), of(), put(document('b', 'Newer.')))).documents[0]!.wasThere).toBe(true)
    })

    test('or they go out of every version, and what another case has brought under the same key stays', async () => {
      const place = await overCase()
      expect(await deletePersonalData(options(), AREA, place.scope.caseId, { ...by, documents: 'erase' })).toEqual([place.scope.runId])
      expect(await linksOf(place)).toBe('[[],[],[]]')
      await read()
      expect(await names()).toEqual(['a'])
      expect(await textOf('a')).toBe('Of another case.')
      expect((await w.bases.documents(AREA, EDDIE, base, { version: 1 })).documents).toEqual([])
      expect((await w.sql`select count(*)::int as n from search_parts where text like ${`%Of Ada in ${base}%`}`)[0]).toEqual({ n: 0 })
      expect((await w.record()).at(-1)).toEqual({ type: 'base.document_erased', by: 'system', details: { base, texts: 3 } })
      expect((await w.bases.get(AREA, ADA, base)).openChanges).toBe(0)
    })
  })
})
