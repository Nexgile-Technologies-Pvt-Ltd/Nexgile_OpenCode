/** Runs that begin with files (FIL-1): which files a start takes, whose they are from then on, and what of them stays when a case is forgotten. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { scannerAt, USUAL_FILE_RULES } from '../../files/index.ts'
import { TEST_VIRUS, testClamd } from '../../files/testing/index.ts'
import { StoredCaseFiles } from '../../people/index.ts'
import { findCases } from '../../record/find.ts'
import { deletePersonalData, exportCase, StoredRunRecord } from '../../record/index.ts'
import { personText } from '../../record/person-text.ts'
import { StoredJournal } from '../../runs/journal.ts'
import { type FileGiver, type FileRow, listNamedObjects, sha256 } from '../../store/index.ts'
import type { StartResult } from '../index.ts'
import { KEYS, StartsWorld, type TestArea, workflow } from './world.ts'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

const KEY: FileGiver = { kind: 'api', id: 'key-1' }
const MIA: FileGiver = { kind: 'person', id: 'mia' }
const FIELDS = `    invoice: { type: string, format: file, types: [application/pdf, "image/*"], max_bytes: 3000 }
    papers: { type: array, maxItems: 5, items: { type: string, format: file } }
    sender: { type: object, properties: { letter: { type: string, format: file } } }
`
const withFiles = (change: Parameters<typeof workflow>[0] = {}) => workflow({ more: FIELDS, ...change })
beforeEach(async () => {
  area = await world.area()
  area.fileRules = USUAL_FILE_RULES
})

const PDF = (text = 'made up'): Uint8Array => new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Note (${text}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
async function handIn(bytes: Uint8Array = PDF(), { name = 'invoice.pdf', by = KEY, looks = true }: { name?: string; by?: FileGiver; looks?: boolean } = {}): Promise<FileRow> {
  const begun = await area.files.begin({ areaId: area.id, by, name, size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  const received = await area.files.receive({ areaId: area.id, id: begun.file.id, by, from: 0, bytes: (async function* () { yield bytes })() })
  if (received.kind === 'refused') throw new Error(received.message)
  return looks ? area.files.whenLookedAt(area.id, received.file, 10_000) : received.file
}
const saidOf = (result: StartResult) => (result.kind === 'refused' ? [result.reason, ...(result.fields ?? []).map(({ field, code }) => `${field}: ${code}`)] : [result.isNew ? 'new' : 'known'])
const codeOf = async (input: JsonObject) => saidOf(await area.start({ order: crypto.randomUUID(), ...input }))
const fileOf = async (id: string) => ((await world.sql`select state, run_id, case_id, field, until, name, digest, data_key from files where id = ${id}`) as Array<Record<string, unknown>>)[0]
const bytesHere = (id: string): number => {
  try {
    return readdirSync(join(world.t.folder, area.id, 'files', id)).length
  } catch {
    return 0
  }
}
const given = async (file: FileRow, order = 'A-1') => {
  const runId = await area.started({ order, invoice: file.id })
  return { runId, caseId: (await area.run(runId)).caseId }
}

describe('a start with files', () => {
  test('the run gets their numbers, and from then on they belong to its case', async () => {
    await area.activate(withFiles())
    const [invoice, one, two, letter] = [await handIn(), await handIn(), await handIn(), await handIn(new TextEncoder().encode('Hello'), { name: 'letter.txt' })]
    const input = { order: 'A-1', invoice: invoice.id, papers: [one.id, two.id], sender: { letter: letter.id } }
    const runId = await area.started(input)
    const run = await area.run(runId)
    expect(run.input).toEqual({ inline: input })
    await area.program.keeper.idle()
    expect(area.program.given[0]!.input).toEqual(input)
    const rows = await Promise.all([invoice, one, two, letter].map(({ id }) => fileOf(id)))
    expect(rows.map((row) => row!.field)).toEqual(['invoice', 'papers.1', 'papers.2', 'sender.letter'])
    for (const row of rows) expect(row).toMatchObject({ state: 'ready', run_id: runId, case_id: run.caseId, until: null })
    // nothing takes them away now
    await area.clock.advance(48 * 3_600_000)
    expect(await area.files.cleanUp(area.id)).toBe(0)
  })

  test('says of each file what is wrong with it, and nothing begins', async () => {
    await area.activate(withFiles())
    const pdf = await handIn()
    expect(await codeOf({ invoice: 'invoice.pdf' })).toEqual(['input_wrong', 'invoice: file_unknown'])
    expect(await codeOf({ invoice: `file-${crypto.randomUUID()}`, papers: ['', pdf.id] })).toEqual(['input_wrong', 'invoice: file_unknown', 'papers.0: file_unknown'])
    expect(await codeOf({ invoice: (await handIn(PDF(), { by: MIA })).id })).toEqual(['input_wrong', 'invoice: file_unknown'])
    expect(await codeOf({ invoice: (await handIn(new TextEncoder().encode('Hello'), { name: 'invoice.pdf' })).id })).toEqual(['input_wrong', 'invoice: file_kind'])
    expect(await codeOf({ papers: [(await handIn(new TextEncoder().encode('MZ\u0090\u0000 a program'), { name: 'invoice.pdf' })).id] })).toEqual(['input_wrong', 'papers.0: file_kind'])
    const large = await handIn(new Uint8Array([...PDF(), ...new Uint8Array(3000)]))
    expect(await codeOf({ invoice: large.id })).toEqual(['input_wrong', 'invoice: file_too_large'])
    // it is not too large where no limit stands
    expect(await codeOf({ papers: [large.id] })).toEqual(['new'])
    const begun = await area.files.begin({ areaId: area.id, by: KEY, name: 'a.pdf', size: 10 })
    expect(await codeOf({ invoice: (begun as { file: FileRow }).file.id })).toEqual(['input_wrong', 'invoice: file_not_whole'])
    expect(await codeOf({ invoice: 7 as Json })).toEqual(['input_wrong', 'invoice: wrong_kind'])
    // whoever is a program gets no answer that anybody reads, so the operators do, without the name of a file
    const troubles = await area.troubles()
    expect(troubles).toHaveLength(1)
    expect(troubles[0]!.message).toBe('"orders.returns.from-shop" could not start a run. The input does not fit the workflow "returns". "invoice" has another type.')
    expect(await area.runs()).toBe(1)
  })

  test('all files together have at most as much as the area says of one start', async () => {
    const usual = area.fileRules
    area.fileRules = { ...USUAL_FILE_RULES, sizes: { file: 6_000, start: 10_000 } }
    await area.activate(withFiles())
    const sized = (size: number) => handIn(new Uint8Array([...PDF(), ...new Uint8Array(size - PDF().length)]))
    const [one, two, small] = [await sized(5_000), await sized(5_000), await sized(1_000)]
    expect(await codeOf({ papers: [one.id, two.id, small.id] })).toEqual(['input_wrong', 'papers.2: files_too_large'])
    expect(await codeOf({ papers: [one.id, two.id] })).toEqual(['new'])
    // the area took larger ones when it came in
    area.fileRules = { ...USUAL_FILE_RULES, sizes: { file: 900, start: null } }
    expect(await codeOf({ papers: [small.id] })).toEqual(['input_wrong', 'papers.0: file_too_large'])
    area.fileRules = usual
    expect(await codeOf({ papers: [small.id] })).toEqual(['new'])
  })

  test('exactly the limit is taken, one byte more is not', async () => {
    await area.activate(withFiles())
    const sized = (size: number) => handIn(new Uint8Array([...PDF(), ...new Uint8Array(size - PDF().length)]))
    expect(await codeOf({ invoice: (await sized(3000)).id })).toEqual(['new'])
    expect(await codeOf({ invoice: (await sized(3001)).id })).toEqual(['input_wrong', 'invoice: file_too_large'])
  })

  test('with a virus: never, and while nobody has looked: not yet', async () => {
    const clamd = await testClamd()
    area.fileRules = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', clamd.address) }
    await area.activate(withFiles())
    const virus = await handIn(new Uint8Array([...PDF(), ...TEST_VIRUS]))
    expect(virus.state).toBe('refused')
    expect(await area.start({ order: 'A-1', invoice: virus.id })).toMatchObject({ reason: 'input_wrong', fields: [{ field: 'invoice', code: 'file_refused', message: expect.stringContaining('Eicar-Test-Signature') }] })
    clamd.says = 'something else\0'
    const waiting = await handIn()
    expect(waiting.state).toBe('waiting')
    expect(saidOf(await area.start({ order: 'A-1', invoice: waiting.id }))).toEqual(['files_wait'])
    expect(await area.runs()).toBe(0)
    clamd.says = null
    expect(saidOf(await area.start({ order: 'A-1', invoice: waiting.id }))).toEqual(['new'])
    await clamd.close()
  })

  test('a file begins one run: another one hears that it is used, also when both come at once', async () => {
    await area.activate(withFiles())
    const file = await handIn()
    const both = await Promise.all([area.start({ order: 'A-1', invoice: file.id }), area.start({ order: 'A-2', invoice: file.id }), area.start({ order: 'A-3', papers: [file.id] })])
    expect(both.map((one) => saidOf(one)[0]).sort()).toEqual(['input_wrong', 'input_wrong', 'new'])
    expect(await codeOf({ papers: [file.id] })).toEqual(['input_wrong', 'papers.0: file_used'])
    // in two fields of the same start it is one file
    const twice = await handIn()
    expect(await codeOf({ invoice: twice.id, papers: [twice.id, twice.id] })).toEqual(['new'])
    expect((await fileOf(twice.id))!.field).toBe('invoice')
  })

  test('without the switch, a field for a file takes any text, as before', async () => {
    area.fileRules = null
    await area.activate(withFiles())
    expect(await codeOf({ invoice: 'invoice.pdf' })).toEqual(['new'])
  })

  test('the area hides cards, and the number of a file is none', async () => {
    area.policy = { ...DEFAULT_CONTENT_POLICY }
    await area.activate(withFiles())
    // all digits, with the sum of a card in it
    const file = await handIn()
    const number = 'file-41111111-1111-1111-8000-000000000000'
    await world.sql`update files set id = ${number}, data_key = null, key_id = null where id = ${file.id}`
    const runId = await area.started({ order: 'A-1', invoice: number, note: '4111 1111 1111 1111' })
    expect(JSON.stringify((await area.run(runId)).input)).toContain(number)
    expect(JSON.stringify((await area.run(runId)).input)).toContain('[card 1')
  })
})

describe('the same start twice is one run', () => {
  test('by the key of the case, with the same file and with the same content sent anew', async () => {
    await area.activate(withFiles({ key: '${input.invoice}' }))
    const file = await handIn()
    const runId = await area.started({ order: 'A-1', invoice: file.id })
    expect((await area.run(runId)).caseKey).toBe(sha256(PDF()))
    expect(await area.start({ order: 'A-1', invoice: file.id })).toEqual({ kind: 'started', runId, isNew: false })
    const again = await handIn()
    expect(await area.start({ order: 'A-1', invoice: again.id })).toEqual({ kind: 'started', runId, isNew: false })
    expect((await fileOf(again.id))!.run_id).toBeNull()
    expect(await area.start({ order: 'A-1', invoice: (await handIn(PDF('another'))).id })).toMatchObject({ isNew: true })
  })

  test('by an Idempotency-Key, with the same file and with the same content sent anew; another file is another input', async () => {
    await area.activate(withFiles())
    const start = (id: string) => area.start({ order: 'A-1', invoice: id }, { idempotencyKey: 'one' })
    const file = await handIn()
    const first = await start(file.id)
    expect(first).toMatchObject({ isNew: true })
    expect(await start(file.id)).toEqual({ ...first, isNew: false } as StartResult)
    expect(await start((await handIn()).id)).toEqual({ ...first, isNew: false } as StartResult)
    expect(saidOf(await start((await handIn(PDF('another'))).id))).toEqual(['other_input'])
  })

  test('by an Idempotency-Key, also when nobody had looked into the file at the first request, and when the one sent anew is gone', async () => {
    await area.activate(withFiles())
    const start = (id: string) => area.start({ order: 'A-1', invoice: id }, { idempotencyKey: 'one' })
    const file = await handIn(PDF(), { looks: false })
    expect(file.state).toBe('waiting')
    // both of them come before the look is over
    const [one, two] = await Promise.all([start(file.id), start(file.id)])
    expect([saidOf(one), saidOf(two)].toSorted()).toEqual([['known'], ['new']])
    const { runId } = one as Extract<StartResult, { kind: 'started' }>
    expect(await start(file.id)).toEqual({ kind: 'started', runId, isNew: false })
    const anew = await handIn(PDF(), { looks: false })
    expect(await start(anew.id)).toEqual({ kind: 'started', runId, isNew: false })
    expect(saidOf(await start((await handIn(PDF('another'), { looks: false })).id))).toEqual(['other_input'])
    expect(await area.files.drop(area.id, anew.id, KEY)).toEqual({ kind: 'dropped' })
    expect(await start(anew.id)).toEqual({ kind: 'started', runId, isNew: false })

    await area.end(runId)
    // the names of a case go with its data, and so do its files: nobody begins it a second time by mistake
    await deletePersonalData({ store: world.t.store, clock: area.clock, keys: KEYS, engine: { forget: async () => true } }, area.id, (await area.run(runId)).caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'The customer asked for it' })
    expect(saidOf(await start(file.id))).toEqual(['input_wrong', 'invoice: file_unknown'])
    expect(await area.runs()).toBe(1)
  })

  test('twenty at the same moment', async () => {
    await area.activate(withFiles())
    const file = await handIn()
    const all = await Promise.all(Array.from({ length: 20 }, () => area.start({ order: 'A-1', invoice: file.id }, { idempotencyKey: 'one' })))
    expect(all.filter((one) => one.kind === 'started' && one.isNew)).toHaveLength(1)
    expect(new Set(all.map((one) => (one.kind === 'started' ? one.runId : one.reason))).size).toBe(1)
    expect(await area.runs()).toBe(1)
  })
})

describe('the files of a case', () => {
  const scopeOf = async (runId: string) => {
    await area.program.keeper.idle()
    return area.program.given.find(({ scope }) => scope.runId === runId)!.scope
  }
  const newRecord = () => new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
  const begin = async (run: { runId: string }, input: JsonObject) => {
    const journal = new StoredJournal({ store: world.t.store, record: newRecord(), clock: area.clock })
    await journal.runBegins({ scope: await scopeOf(run.runId), workflow: 'returns', startedBy: { kind: 'api', id: 'key-1' }, forPerson: null, input, content: null, startedAt: area.clock.now().toISOString(), level: 1, parentRunId: null })
  }

  test('an agent of the case reads their text, and one of another case does not', async () => {
    await area.activate(withFiles())
    const files = new StoredCaseFiles({ store: world.t.store, keys: KEYS })
    const letter = await handIn(new TextEncoder().encode('The box was wet.'), { name: 'a letter without an ending' })
    const run = await area.started({ order: 'A-1', papers: [letter.id] })
    const { caseId } = await area.run(run)
    expect(await files.read({ areaId: area.id, caseId }, letter.id)).toMatchObject({ name: 'a letter without an ending', kind: 'text', parts: [{ text: 'The box was wet.' }] })
    const other = await given(await handIn(), 'A-2')
    expect(await files.read({ areaId: area.id, caseId: other.caseId }, letter.id)).toBeNull()
    expect(await files.read({ areaId: 'sales', caseId }, letter.id)).toBeNull()
    // one that no run has is nobody's
    expect(await files.read({ areaId: area.id, caseId }, (await handIn()).id)).toBeNull()
  })

  test('the record says with which files a run began, and who looked at them', async () => {
    const clamd = await testClamd()
    area.fileRules = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', clamd.address) }
    await area.activate(withFiles())
    const file = await handIn()
    const run = await given(file)
    await begin(run, { order: 'A-1', invoice: file.id })
    // a second time after a stop of the program: nothing is there twice
    await begin(run, { order: 'A-1', invoice: file.id })
    const events = await newRecord().read({ areaId: area.id, runId: run.runId, after: 0, limit: 10 })
    expect(events.map(({ event }) => event)).toEqual([
      { type: 'run.started', v: 2, workflow: 'returns', startedBy: { kind: 'api', id: 'key-1' }, input: { order: 'A-1', invoice: file.id }, headers: {} },
      { type: 'file.given', v: 2, file: file.id, field: 'invoice', name: 'invoice.pdf', mediaType: 'application/pdf', size: PDF().length, digest: sha256(PDF()), lookedBy: 'ClamAV', link: null },
    ])
    await clamd.close()
  })

  test('a copy of the case has them, a search finds their names, and a check of the object store knows their parts', async () => {
    await area.activate(withFiles())
    const file = await handIn(PDF(), { name: 'Rechnung Ada Beispiel.pdf' })
    const run = await given(file)
    const lines: JsonObject[] = []
    const saved: Uint8Array[] = []
    const copy = await exportCase({ store: world.t.store, keys: KEYS }, { areaId: area.id, caseId: run.caseId }, (line) => void lines.push(JSON.parse(line) as JsonObject), async (one, bytes) => {
      saved.push(bytes)
      return `${one.id}.pdf`
    })
    expect(copy).toMatchObject({ files: 1, lostFiles: [] })
    expect(lines.find(({ kind }) => kind === 'file')).toEqual({
      kind: 'file', runId: run.runId, id: file.id, field: 'invoice', name: 'Rechnung Ada Beispiel.pdf', type: 'application/pdf', digest: sha256(PDF()), size: PDF().length, givenBy: { kind: 'api', id: 'key-1' }, lookedBy: null,
      at: expect.any(String), savedAs: `${file.id}.pdf`,
    })
    expect(Buffer.compare(saved[0]!, PDF())).toBe(0)
    const found: string[] = []
    await findCases({ store: world.t.store, keys: KEYS }, area.id, [personText('Ada Beispiel')], { found: ({ caseId }) => void found.push(caseId), notRead: () => {} })
    expect(found).toEqual([run.caseId])
    const { named } = await area.inArea((tx) => listNamedObjects(tx, { of: 'files', after: '' }, 100))
    const [part] = readdirSync(join(world.t.folder, area.id, 'files', file.id))
    expect(named.filter(({ object }) => object.includes('/files/'))).toEqual([{ object: `${area.id}/files/${file.id}/${part}`, digest: part!, size: null }])
  })

  test('go with the personal data of the case: the bytes, the key that opens them, the name and the digest', async () => {
    await area.activate(withFiles())
    const [file, other] = [await handIn(), await handIn()]
    const [run, stays] = [await given(file), await given(other, 'A-2')]
    await begin(run, { order: 'A-1', invoice: file.id })
    await area.end(run.runId)
    const by = { actor: { kind: 'person' as const, id: 'olga' }, reason: 'The customer asked for it' }
    // without the engine, the rows are empty at once, and the bytes go with the next round
    await deletePersonalData({ store: world.t.store, clock: area.clock, keys: KEYS }, area.id, run.caseId, by)
    expect(await fileOf(file.id)).toMatchObject({ state: 'gone', name: '[deleted]', digest: null, data_key: null })
    await deletePersonalData({ store: world.t.store, clock: area.clock, keys: KEYS, engine: { forget: async () => true } }, area.id, run.caseId, by)
    expect(await fileOf(file.id)).toBeUndefined()
    expect(bytesHere(file.id)).toBe(0)
    expect(JSON.stringify(await newRecord().read({ areaId: area.id, runId: run.runId, after: 0, limit: 10 }))).not.toContain('invoice.pdf')
    expect([(await fileOf(other.id))!.state, bytesHere(other.id), (await fileOf(other.id))!.run_id]).toEqual(['ready', 1, stays.runId])
  })
})
