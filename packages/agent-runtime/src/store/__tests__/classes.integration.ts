/** The class of a case (GRD-3): it goes up by itself, down by two people, along with a run that begins another one, and PostgreSQL keeps its rows from whoever may not see them. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  addRun, askLowerClass, asRuntime, asViewer, classesOfCases, classOfRun, endClassChange, getClassChange, getRun, hiddenClasses, listClassChanges, listClassMarks, listRaisings, listRuns, lowerClass, raiseClass, setFileClass, takeCase, type ClassMark, type Store,
} from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let test_: TestStore
let store: Store
let owner: SQL
let releaseId: string
const [FILE_A, FILE_B] = [`file-${Bun.randomUUIDv7()}`, `file-${Bun.randomUUIDv7()}`]
const at = new Date('2026-12-02T10:00:00Z')
beforeAll(async () => {
  test_ = await createTestStore()
  store = test_.store
  owner = new SQL(test_.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(store, 'finance')
})
afterAll(async () => {
  await owner.close()
  await test_.drop()
})

const mark = (one: ClassMark['class'], rank: number, name: string = crypto.randomUUID(), more: Partial<ClassMark> = {}): ClassMark => ({ mark: name, class: one, rank, source: 'text', ...more })
const PROTECTED = (name?: string, more?: Partial<ClassMark>) => mark('protected', 3, name, more)
const OFFICIAL = (name?: string) => mark('official', 1, name)
const caseOf = async (run: string): Promise<string> => (await store.inArea('finance', (tx) => classOfRun(tx, run)))!.caseId
const newCase = async (): Promise<{ run: string; id: string }> => {
  const run = await addTestRun(store, 'finance', { releaseId })
  return { run, id: await caseOf(run) }
}
const classNow = async (id: string) => (await store.inArea('finance', (tx) => classesOfCases(tx, [id]))).get(id) ?? null
const raise = (id: string, one: ClassMark) => store.inArea('finance', (tx) => raiseClass(tx, id, one, at))
/** A run that `parent` begins, for a case of its own. */
async function child(parent: string, runId: string = Bun.randomUUIDv7()): Promise<{ run: string; id: string }> {
  await store.inArea('finance', async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'other', key: runId, caseId: Bun.randomUUIDv7(), runId, until: new Date(at.getTime() + 1000), at })
    await addRun(tx, { id: runId, caseId, releaseId, package: 'refunds', workflow: 'other', state: 'running', parentRunId: parent, startedBy: { kind: 'workflow', id: parent }, input: { inline: {} }, deadlineAt: at, at })
  })
  return { run: runId, id: await caseOf(runId) }
}
const viewer = (...classes: Array<ClassMark['class'] | null>) => ({ hidden: hiddenClasses([['finance', classes]]) })

describe('the class of a case', () => {
  test('goes up, and never down by itself', async () => {
    const { id, run } = await newCase()
    expect(await classNow(id)).toBeNull()
    for (const one of [OFFICIAL('a'), PROTECTED('b'), OFFICIAL('c')]) await raise(id, one)
    expect(await store.inArea('finance', (tx) => listRaisings(tx, id))).toMatchObject([{ mark: 'a', class: 'official', before: null }, { mark: 'b', class: 'protected', before: 'official' }])
    expect(await classNow(id)).toBe('protected')
    expect(await store.inArea('finance', (tx) => classOfRun(tx, run))).toEqual({ caseId: id, class: 'protected' })
  })

  test('two documents say theirs at the same moment, in any order: the higher one holds', async () => {
    const { id } = await newCase()
    await Promise.all(Array.from({ length: 12 }, (_, i) => raise(id, i === 7 ? PROTECTED() : OFFICIAL())))
    expect(await classNow(id)).toBe('protected')
  })

  test('the same text says it once, and the reasons do not grow without end', async () => {
    const { id } = await newCase()
    for (let i = 0; i < 3; i++) await raise(id, OFFICIAL('the same'))
    expect(await store.inArea('finance', (tx) => listClassMarks(tx, id))).toHaveLength(1)
    for (let i = 0; i < 60; i++) await raise(id, OFFICIAL())
    expect(await store.inArea('finance', (tx) => listClassMarks(tx, id))).toHaveLength(50)
    // and a higher one is heard all the same
    await raise(id, PROTECTED())
    expect((await store.inArea('finance', (tx) => listClassMarks(tx, id)))[0]).toMatchObject({ class: 'protected', source: 'text', isSetAside: false })
  })

  test('goes along with a run that begins another one, and back with what that one gives', async () => {
    const above = await newCase()
    await raise(above.id, OFFICIAL())
    const below = await child(above.run)
    expect(await classNow(below.id)).toBe('official')
    const deepest = await child(below.run)
    // from the deepest up to the first, and down again to one that still works
    const other = await child(above.run)
    const strange = await newCase()
    await raise(deepest.id, PROTECTED())
    for (const { id } of [above, below, deepest, other]) expect(await classNow(id)).toBe('protected')
    expect(await classNow(strange.id)).toBeNull()
    expect(await store.inArea('finance', (tx) => listClassMarks(tx, above.id))).toContainEqual(expect.objectContaining({ class: 'protected', source: 'run', sourceId: deepest.id }))
  })

  test('a file that comes into a case brings its class along, and so does one whose class is read there', async () => {
    const [first, second] = [await newCase(), await newCase()]
    const add = (id: string, of: { run: string; id: string } | null, isProtected: boolean) => owner`
      insert into files (area_id, id, state, name, type, size, digest, given_as, given_by, added_at, until, run_id, case_id, class, class_rank, class_from)
      values ('finance', ${id}, 'ready', 'a.pdf', 'application/pdf', 1, ${'a'.repeat(64)}, 'person', 'person-1', ${at}, ${of ? null : at}, ${of?.run ?? null}, ${of?.id ?? null}, ${isProtected ? 'protected' : null}, ${isProtected ? 3 : null}, ${isProtected ? 'text' : null})`
    await add(FILE_A, null, true)
    await add(FILE_B, second, false)
    await owner`update files set case_id = ${first.id}, run_id = ${first.run}, until = null where id = ${FILE_A}`
    expect(await classNow(first.id)).toBe('protected')
    expect(await classNow(second.id)).toBeNull()
    expect(await store.inArea('finance', (tx) => setFileClass(tx, FILE_B, { class: 'secret', rank: 4, from: 'not_read' }))).toBe(true)
    expect(await store.inArea('finance', (tx) => listClassMarks(tx, second.id))).toMatchObject([{ class: 'secret', source: 'not_read', sourceId: FILE_B }])
  })

  test('one area says nothing in another one', async () => {
    const { id } = await newCase()
    await store.inArea('sales', (tx) => raiseClass(tx, id, PROTECTED(), at))
    expect(await classNow(id)).toBeNull()
  })
})

describe('a lower class', () => {
  test('what has said the higher one says nothing any more, and something new does', async () => {
    const { id } = await newCase()
    await raise(id, OFFICIAL())
    await raise(id, PROTECTED('the letter', { source: 'file', sourceId: 'file-1' }))
    const asked = await store.inArea('finance', (tx) => askLowerClass(tx, { id: 'change-1', of: { caseId: id }, runId: 'run-1', from: 'protected', to: 'official', reason: 'The letter was published.', askedBy: 'person-1', at }))
    expect(asked).toMatchObject({ caseId: id, from: 'protected', to: 'official', decision: null })
    // one question at a time
    expect(await store.inArea('finance', (tx) => askLowerClass(tx, { id: 'change-2', of: { caseId: id }, runId: 'run-1', from: 'protected', to: null, reason: 'Again.', askedBy: 'person-2', at }))).toBeNull()
    expect(await store.inArea('finance', (tx) => listClassChanges(tx, 'open'))).toHaveLength(1)
    expect(await store.inArea('finance', (tx) => endClassChange(tx, 'change-1', { decision: 'approved', by: 'person-2', at }))).toBe(true)
    expect(await store.inArea('finance', (tx) => endClassChange(tx, 'change-1', { decision: 'rejected', by: 'person-3', at }))).toBe(false)
    expect(await store.inArea('finance', (tx) => lowerClass(tx, id, { to: { class: 'official', rank: 1 }, changeId: 'change-1', at }))).toBe('official')
    await raise(id, PROTECTED('the letter', { source: 'file', sourceId: 'file-1' }))
    expect(await classNow(id)).toBe('official')
    await raise(id, PROTECTED('another letter'))
    expect(await classNow(id)).toBe('protected')
  })

  test('nobody agrees to what they ask for themselves, whatever the program does', async () => {
    const { id } = await newCase()
    await raise(id, PROTECTED())
    await store.inArea('finance', (tx) => askLowerClass(tx, { id: 'change-own', of: { caseId: id }, runId: 'run-1', from: 'protected', to: null, reason: 'I want it.', askedBy: 'person-1', at }))
    await expect(store.inArea('finance', (tx) => endClassChange(tx, 'change-own', { decision: 'approved', by: 'person-1', at }))).rejects.toThrow()
    expect(await store.inArea('finance', (tx) => endClassChange(tx, 'change-own', { decision: 'withdrawn', by: 'person-1', at }))).toBe(true)
  })

  test('to none at all', async () => {
    const { id } = await newCase()
    await raise(id, PROTECTED())
    expect(await store.inArea('finance', (tx) => lowerClass(tx, id, { to: null, changeId: 'change-none', at }))).toBeNull()
    expect(await classNow(id)).toBeNull()
  })

  test('what a person wrote about it goes with the data of the case', async () => {
    const { id } = await newCase()
    await store.inArea('finance', (tx) => askLowerClass(tx, { id: 'change-gone', of: { caseId: id }, runId: 'run-1', from: 'protected', to: null, reason: 'Ms Example said so.', askedBy: 'person-1', at }))
    await owner`update cases set data_key = null, data_key_destroyed_at = now() where id = ${id}`
    expect((await store.inArea('finance', (tx) => getClassChange(tx, 'change-gone')))!.reason).toBe('[deleted]')
  })
})

describe('who sees it', () => {
  test('a case of such a class is not there for them, and the others are', async () => {
    const [secret, open] = [await newCase(), await newCase()]
    await raise(secret.id, PROTECTED())
    const look = (run: string) => store.inArea('finance', (tx) => getRun(tx, run))
    await asViewer(viewer('protected', 'secret'), async () => {
      expect(await look(secret.run)).toBeNull()
      expect((await look(open.run))?.id).toBe(open.run)
      const { runs } = { runs: await store.inArea('finance', (tx) => listRuns(tx, { limit: 200 })) }
      expect(runs.some(({ id }) => id === secret.run)).toBe(false)
      expect(runs.some(({ id }) => id === open.run)).toBe(true)
      // the work of the Runtime needs it
      expect((await asRuntime(() => look(secret.run)))?.id).toBe(secret.run)
    })
    await asViewer(viewer('secret'), async () => expect((await look(secret.run))?.id).toBe(secret.run))
    // of another area it says nothing
    await asViewer({ hidden: hiddenClasses([['sales', ['protected']]]) }, async () => expect((await look(secret.run))?.id).toBe(secret.run))
    // and a case without a class can be hidden too
    await asViewer(viewer(null), async () => {
      expect(await look(open.run)).toBeNull()
      expect((await look(secret.run))?.id).toBe(secret.run)
    })
    expect((await look(secret.run))?.id).toBe(secret.run)
  })

  test('they change nothing in it either', async () => {
    const { run, id } = await newCase()
    await raise(id, PROTECTED())
    await asViewer(viewer('protected'), () => store.inArea('finance', async (tx) => {
      const { sqlOf } = await import('../internal.ts')
      expect(await sqlOf(tx)`update runs set subject = 'changed' where area_id = 'finance' and id = ${run} returning id`).toHaveLength(0)
    }))
  })

  test('what began with a request goes on after its answer', async () => {
    const { run, id } = await newCase()
    await raise(id, PROTECTED())
    const seen = { ...viewer('protected'), isOver: false }
    await asViewer(seen, async () => {
      expect(await store.inArea('finance', (tx) => getRun(tx, run))).toBeNull()
      seen.isOver = true
      expect((await store.inArea('finance', (tx) => getRun(tx, run)))?.id).toBe(run)
    })
  })

  /** A table that names a case, a run or something of one, and that anybody sees all the same. Each has its reason. */
  const FOR_EVERYBODY: Record<string, string> = {
    case_classes: 'the policies read it: a class and no word of the case',
    budgets: 'sums of money', budget_calls: 'sums of money', budget_rests: 'sums of money', budget_runs: 'sums of money', budget_turns: 'sums of money', usage_runs: 'sums of money and tokens',
    connection_waits: 'which connection a run waits for: whoever repairs it need not see the case', run_uses: 'how often a tool was used',
    record_list_runs: 'digests alone: whoever checks a signed list needs all of them', schedule_calls: 'when a clock called and what came back as a status', rule_finds: 'how often a rule has found something',
    a2a_contexts: 'which address belongs to which conversation', access_questions: 'which connection a person is asked for', recovery_questions: 'what the Runtime asks after a restore',
    agent_memory_kind_jobs: 'its step is one of the job', agent_memory_looks: 'its step is one of the look', person_tours: 'its step is one of a tour',
    public_talks: 'which visitor a conversation belongs to: the visitor is a number', public_questions: 'whether an answer had anything', public_proofs: 'digests of what a visitor has proven',
    knowledge_marks: 'its question is one of a test of the search', knowledge_measured: 'the same', knowledge_group_measured: 'the same', knowledge_rereads: 'what a program still has to read', knowledge_source_pages: 'which pages a website has',
    things_done: 'a digest with a key, and how many runs came before', start_rounds: 'the same', letters_in: 'digests with a key alone, of a letter and of who wrote it', letters_waiting: 'digests with a key alone, of who wrote a letter and of the numbers in it',
    outside_documents: 'which documents an index of the company has', run_file_parts: 'encrypted for whoever asked for the file', search_work: 'what a program still has to read', talks_outside: 'what a memory service still has to be told',
  }
  test('PostgreSQL holds it for every table that names a case, a run, a conversation, a request, a file or a document', async () => {
    const rows = (await owner`
      select distinct c.relname as name, exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'who_sees_it' and not p.polpermissive and p.polroles = '{0}') as "isHeld"
      from pg_class c join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and (c.relname = 'cases' or a.attname in ('case_id', 'run_id', 'conversation_id', 'approval_id', 'question_id', 'document_id', 'file_id', 'piece_id', 'step'))
      order by 1`) as Array<{ name: string; isHeld: boolean }>
    expect(rows.length).toBeGreaterThan(80)
    expect(rows.filter(({ isHeld }) => !isHeld).map(({ name }) => name).toSorted()).toEqual(Object.keys(FOR_EVERYBODY).toSorted())
  })
})
