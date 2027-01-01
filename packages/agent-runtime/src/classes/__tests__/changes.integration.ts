/** What people say about a class (GRD-3): one person raises it, two lower it, and the record of the run has every word of it. */
import type { ClassRules } from '@nexgile/agent-spec/classes'
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { type RuntimeKeys, StoredRunRecord } from '../../record/index.ts'
import { StoredJournal } from '../../runs/index.ts'
import { addRun, asViewer, classesOfCases, classesOfFiles, classOfRun, findClassPrint, getRelease, getRun, hiddenClasses, type Store, takeCase } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ClassChanges, ClassDesk, isClassProblem } from '../index.ts'

const KEYS: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const RULES: ClassRules = { scheme: 'pspf', rules: [{ from: 'protected', roles: ['case-officer'], models: { connections: ['own-au'] }, systems: [] }] }
const clock = { now: () => new Date('2026-12-02T10:00:00Z') }

let t: TestStore
let store: Store
let owner: SQL
let releaseId: string
let rules: ClassRules[] = [RULES]
let desk: ClassDesk
let changes: ClassChanges
let journal: StoredJournal
let record: StoredRunRecord
let scope: RunScope
beforeAll(async () => {
  t = await createTestStore()
  store = t.store
  owner = new SQL(t.ownerUrl, { max: 2 })
  releaseId = await addTestRelease(store, 'finance')
  record = new StoredRunRecord({ store, clock: clock as never, keys: KEYS })
  desk = new ClassDesk({ store, clock: clock as never, keys: KEYS, rulesOf: () => rules })
  changes = new ClassChanges({ store, clock: clock as never, record, classes: desk })
  journal = new StoredJournal({ store, record, clock, hasClasses: (area) => desk.isOn(area) })
})
afterAll(async () => {
  await owner.close()
  await t.drop()
})

const scopeOf = async (runId: string): Promise<RunScope> => ({
  areaId: 'finance', runId, caseId: (await store.inArea('finance', (tx) => classOfRun(tx, runId)))!.caseId, releaseDigest: (await store.inArea('finance', (tx) => getRelease(tx, releaseId)))!.digest,
})
beforeEach(async () => {
  rules = [RULES]
  scope = await scopeOf(await addTestRun(store, 'finance', { releaseId }))
})

const now = async (caseId = scope.caseId) => (await store.inArea('finance', (tx) => classesOfCases(tx, [caseId]))).get(caseId) ?? null
const events = async (runId = scope.runId): Promise<RunEvent[]> => (await record.read({ areaId: 'finance', runId, after: 0, limit: 500 })).map(({ event }) => event as RunEvent)
const ofClass = async (runId = scope.runId) => (await events(runId)).filter(({ type }) => type.startsWith('case.class'))
/** What the case has read says it. */
const marked = (mark = 'the letter', to: 'protected' | 'secret' = 'protected', caseId = scope.caseId) => desk.raise('finance', caseId, { class: to, source: 'text', mark })
async function addFile({ runId, caseId } = scope, to: 'protected' | 'secret' = 'protected', from = 'text'): Promise<string> {
  const id = `file-${Bun.randomUUIDv7()}`
  await owner`
    insert into files (area_id, id, state, name, type, size, digest, given_as, given_by, added_at, run_id, case_id, class, class_rank, class_from)
    values ('finance', ${id}, 'ready', 'letter.pdf', 'application/pdf', 1, ${crypto.randomUUID().replaceAll('-', '').padEnd(64, '0')}, 'person', 'mia', ${clock.now()}, ${runId}, ${caseId}, ${to}, ${to === 'secret' ? 4 : 3}, ${from})`
  await owner`insert into class_prints (area_id, source_id, print, class, rank) values ('finance', ${id}, ${`print of ${id}`}, ${to}, ${to === 'secret' ? 4 : 3})`
  return id
}
const ask = (more: Partial<Parameters<ClassChanges['ask']>[2]> & { fileId?: string } = {}) => {
  const { fileId, ...rest } = more
  return changes.ask('finance', { runId: scope.runId, fileId }, { from: 'protected', to: 'official', reason: 'The letter was published.', person: 'mia', ...rest })
}
const asked = async (more: Parameters<typeof ask>[0] = {}): Promise<string> => {
  const answer = await ask(more)
  if (isClassProblem(answer)) throw new Error(`it was not asked: ${answer.problem}`)
  return answer.change.id
}
const decide = (id: string, decision: 'approved' | 'rejected' | 'withdrawn' = 'approved', person = 'noah', note: string | null = null) => changes.decide('finance', id, { decision, person, note })

describe('a higher class', () => {
  test('counts at once when a person says it, and the record has who', async () => {
    expect(await changes.raise('finance', { runId: scope.runId }, { to: 'official', person: 'mia' })).toEqual({ class: 'official' })
    expect(await changes.raise('finance', { runId: scope.runId }, { to: 'protected', person: 'noah' })).toEqual({ class: 'protected' })
    // the button pressed twice
    expect(await changes.raise('finance', { runId: scope.runId }, { to: 'protected', person: 'noah' })).toEqual({ class: 'protected' })
    expect(await now()).toBe('protected')
    expect(await ofClass()).toEqual([
      { type: 'case.classed', v: 1, class: 'official', before: null, because: 'person', source: 'mia' }, { type: 'case.classed', v: 1, class: 'protected', before: 'official', because: 'person', source: 'noah' },
    ])
  })

  test('two people at the same moment: the higher one holds', async () => {
    await Promise.all([changes.raise('finance', { runId: scope.runId }, { to: 'protected', person: 'mia' }), changes.raise('finance', { runId: scope.runId }, { to: 'secret', person: 'noah' })])
    expect(await now()).toBe('secret')
  })

  test('nobody lowers one with it', async () => {
    await marked()
    expect(await changes.raise('finance', { runId: scope.runId }, { to: 'official', person: 'mia' })).toMatchObject({ problem: 'not_usable', field: 'class' })
    expect(await now()).toBe('protected')
  })

  test('of a file goes to its case, also after two people have set aside what the file said', async () => {
    const file = await addFile()
    await decide(await asked({ fileId: file }))
    expect(await now()).toBe('official')
    expect(await changes.raise('finance', { runId: scope.runId, fileId: file }, { to: 'protected', person: 'mia' })).toEqual({ class: 'protected' })
    expect(await now()).toBe('protected')
    expect(await store.inArea('finance', (tx) => classesOfFiles(tx, [file]))).toMatchObject([{ class: 'protected', classFrom: 'person' }])
  })

  test('can hide the case from whoever has said it, and is said all the same', async () => {
    const viewer = { hidden: hiddenClasses([['finance', ['protected', 'secret', 'top-secret']]]) }
    expect(await asViewer(viewer, () => changes.raise('finance', { runId: scope.runId }, { to: 'protected', person: 'mia' }))).toEqual({ class: 'protected' })
    expect(await asViewer(viewer, () => store.inArea('finance', (tx) => getRun(tx, scope.runId)))).toBeNull()
    // from then on there is no such run for them, whatever they try
    const { problem } = { problem: 'gone' }
    expect(await asViewer(viewer, () => changes.of('finance', scope.runId))).toBeNull()
    expect(await asViewer(viewer, () => changes.raise('finance', { runId: scope.runId }, { to: 'secret', person: 'mia' }))).toEqual({ problem } as never)
    expect(await asViewer(viewer, () => ask())).toEqual({ problem } as never)
    const id = await asked()
    expect(await asViewer(viewer, () => decide(id))).toEqual({ problem } as never)
    expect(await asViewer(viewer, () => changes.open('finance'))).toEqual({ changes: [], more: false })
    expect(await now()).toBe('protected')
  })

  test('is one of the scheme of the area, and none where the area has no rules', async () => {
    expect(changes.choices('finance')).toEqual(['unofficial', 'official', 'official-sensitive', 'protected', 'secret', 'top-secret'])
    rules = []
    expect(changes.choices('finance')).toEqual([])
    expect(await changes.raise('finance', { runId: scope.runId }, { to: 'protected', person: 'mia' })).toEqual({ problem: 'off' })
    expect(await ask()).toEqual({ problem: 'off' })
  })

  test('there is no run or file of another area or another case', async () => {
    const other = await scopeOf(await addTestRun(store, 'finance', { releaseId }))
    const file = await addFile(other)
    for (const where of [{ runId: 'nobody' }, { runId: scope.runId, fileId: file }, { runId: scope.runId, fileId: 'nothing' }]) expect(await changes.raise('finance', where, { to: 'secret', person: 'mia' })).toEqual({ problem: 'gone' })
    expect(await changes.raise('sales', { runId: scope.runId }, { to: 'secret', person: 'mia' })).toEqual({ problem: 'gone' })
    expect(await now(other.caseId)).toBe('protected')
  })
})

describe('a lower class', () => {
  test('holds when another person has agreed, and not before', async () => {
    await marked()
    const id = await asked()
    expect(await now()).toBe('protected')
    expect(await decide(id, 'approved', 'mia')).toEqual({ problem: 'own' })
    expect(await decide(id, 'withdrawn', 'noah')).toEqual({ problem: 'not_yours' })
    expect(await now()).toBe('protected')
    expect(await decide(id, 'approved', 'noah', 'It is on our page.')).toMatchObject({ change: { decision: 'approved', decidedBy: 'noah', note: 'It is on our page.' } })
    expect(await now()).toBe('official')
    expect((await ofClass()).slice(-2)).toEqual([
      { type: 'case.class_asked', v: 1, change: id, file: null, before: 'protected', class: 'official', person: 'mia', reason: 'The letter was published.' },
      { type: 'case.class_decided', v: 1, change: id, file: null, before: 'protected', class: 'official', decision: 'approved', askedBy: 'mia', person: 'noah', note: 'It is on our page.' },
    ])
    // what they have set aside says nothing any more, and something new does
    await marked()
    expect(await now()).toBe('official')
    await marked('another letter')
    expect(await now()).toBe('protected')
  })

  test('needs a reason', async () => {
    await marked()
    for (const reason of ['', '   ', 'x'.repeat(2_001)]) expect(await ask({ reason })).toMatchObject({ problem: 'not_usable', field: 'reason' })
    expect(await ask({ reason: 'x'.repeat(2_000) })).toMatchObject({ change: { decision: null } })
  })

  test('is lower than the one that the case has now, which the person has seen', async () => {
    expect(await ask()).toEqual({ problem: 'changed' })
    await marked()
    expect(await ask({ to: 'secret' })).toMatchObject({ problem: 'not_usable', field: 'class' })
    expect(await ask({ to: 'protected' })).toMatchObject({ problem: 'not_usable', field: 'class' })
    expect(await ask({ from: 'secret', to: 'official' })).toEqual({ problem: 'changed' })
  })

  test('is asked for once: the same question twice is one, and another one waits', async () => {
    await marked()
    const [first, second] = await Promise.all([ask(), ask()])
    expect(first).toEqual(second)
    expect(await ask({ to: null })).toEqual({ problem: 'open' })
    expect(await ask({ person: 'noah' })).toEqual({ problem: 'open' })
    expect((await ofClass()).filter(({ type }) => type === 'case.class_asked')).toHaveLength(1)
    expect((await changes.open('finance')).changes.filter(({ runId }) => runId === scope.runId)).toHaveLength(1)
  })

  test('of more than 200 the newest stand there, and that there are more', async () => {
    const more = async (from: number, to: number) => void (await owner`
      insert into class_changes (area_id, id, case_id, run_id, from_class, to_class, reason, asked_by, asked_at)
      select 'finance', 'many-' || n, 'many-' || n, ${scope.runId}, 'protected', 'official', 'It was published.', 'mia', ${clock.now()}::timestamptz + interval '1 day' + n * interval '1 second' from generate_series(${from}::int, ${to}::int) n`)
    const { changes: before } = await changes.open('finance')
    try {
      await more(before.length + 1, 200)
      expect(await changes.open('finance')).toMatchObject({ changes: { length: 200 }, more: false })
      await more(201, 201)
      const now = await changes.open('finance')
      expect([now.changes.length, now.changes[0]!.id, now.more]).toEqual([200, 'many-201', true])
    } finally {
      await owner`delete from class_changes where id like 'many-%'`
    }
  })

  test('two people decide at the same moment: one of them is told', async () => {
    await marked()
    const id = await asked()
    const answers = await Promise.all([decide(id, 'approved', 'noah'), decide(id, 'rejected', 'olga')])
    expect(answers.filter((one) => isClassProblem(one))).toEqual([{ problem: 'closed' }])
    expect((await ofClass()).filter(({ type }) => type === 'case.class_decided')).toHaveLength(1)
    // the same answer of the same person once more is the same answer
    const row = (await changes.about('finance', id))!
    expect(await decide(id, row.decision as 'approved', row.decidedBy!)).toEqual({ change: row })
  })

  test('nobody agrees any more when a higher class has come in the meantime', async () => {
    await marked()
    const id = await asked()
    await marked('a letter with more in it', 'secret')
    expect(await decide(id)).toEqual({ problem: 'changed' })
    expect(await now()).toBe('secret')
    expect(await changes.about('finance', id)).toMatchObject({ decision: 'outdated', decidedBy: null })
    expect((await ofClass()).at(-1)).toMatchObject({ type: 'case.class_decided', decision: 'outdated', person: null })
    // and a person who gives a higher one ends the question at once
    const next = await asked({ from: 'secret' })
    await changes.raise('finance', { runId: scope.runId }, { to: 'top-secret', person: 'olga' })
    expect(await changes.about('finance', next)).toMatchObject({ decision: 'outdated' })
  })

  test('a no and a question that was taken back change nothing, and then somebody can ask again', async () => {
    await marked()
    expect(await decide(await asked(), 'rejected', 'noah', 'It is not published.')).toMatchObject({ change: { decision: 'rejected' } })
    expect(await decide(await asked(), 'withdrawn', 'mia')).toMatchObject({ change: { decision: 'withdrawn' } })
    expect(await now()).toBe('protected')
    await decide(await asked({ to: null }))
    expect(await now()).toBeNull()
  })

  test('of a case waits for its files, and a file takes along what it has said', async () => {
    const file = await addFile()
    expect(await now()).toBe('protected')
    expect(await ask()).toEqual({ problem: 'files_first' })
    await decide(await asked({ fileId: file, to: null }))
    expect(await store.inArea('finance', (tx) => classesOfFiles(tx, [file]))).toMatchObject([{ class: null }])
    // no part of it is known any more
    expect(await store.inArea('finance', (tx) => findClassPrint(tx, [`print of ${file}`]))).toBeNull()
    expect(await now()).toBeNull()
  })

  test('of one file leaves what another one says', async () => {
    const [first, second] = [await addFile(), await addFile(scope, 'secret', 'not_read')]
    await decide(await asked({ fileId: second, from: 'secret', to: 'official' }))
    expect(await now()).toBe('protected')
    await decide(await asked({ fileId: first }))
    expect(await now()).toBe('official')
  })

  test('of a file that came while somebody was asked about the case', async () => {
    await marked()
    const id = await asked()
    await addFile()
    expect(await decide(id)).toEqual({ problem: 'files_first' })
    expect(await now()).toBe('protected')
  })

  test('of a case waits for the runs that it has begun', async () => {
    const [runId, at] = [Bun.randomUUIDv7(), clock.now()]
    await store.inArea('finance', async (tx) => {
      const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'other', key: runId, caseId: Bun.randomUUIDv7(), runId, until: new Date(at.getTime() + 1000), at })
      await addRun(tx, { id: runId, caseId, releaseId, package: 'refunds', workflow: 'other', state: 'running', parentRunId: scope.runId, startedBy: { kind: 'workflow', id: scope.runId }, input: { inline: {} }, deadlineAt: at, at })
    })
    const below = await scopeOf(runId)
    await marked('what it has read', 'protected', below.caseId)
    expect(await now()).toBe('protected')
    expect(await ask()).toEqual({ problem: 'runs_first' })
    const answer = await changes.ask('finance', { runId }, { from: 'protected', to: 'official', reason: 'It is published.', person: 'mia' })
    await decide((answer as { change: { id: string } }).change.id)
    await decide(await asked())
    expect([await now(), await now(below.caseId)]).toEqual(['official', 'official'])
  })

  test('a question is answered also where the area has no rules any more', async () => {
    await marked()
    const id = await asked()
    rules = []
    expect(await decide(id, 'withdrawn', 'mia')).toMatchObject({ change: { decision: 'withdrawn' } })
  })
})

describe('the record of a run', () => {
  const step = (key: string) => ({ key, id: key, kind: 'read', retries: 0 }) as const
  test('says when a class came, once, before the end of the step that has brought it', async () => {
    await owner`update runs set state = 'queued' where id = ${scope.runId}`
    await marked('the start')
    await journal.runBegins({ scope, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, forPerson: null, input: {}, content: null, startedAt: clock.now().toISOString(), level: 1, passOn: {}, parentRunId: null, uses: [] } as never)
    await journal.stepBegins(scope, { ...step('look'), input: null })
    await desk.raise('finance', scope.caseId, { class: 'secret', source: 'document', mark: 'documents secret' })
    await journal.stepEnds(scope, { ...step('look'), result: 'done', output: null, problem: null, observationIds: [] })
    await journal.stepBegins(scope, { ...step('write'), input: null })
    await journal.stepEnds(scope, { ...step('write'), result: 'done', output: null, problem: null, observationIds: [] })
    await journal.runEnds(scope, { result: 'done', output: null, problem: null, observationIds: [], retries: 0 })
    expect((await events()).map((event) => (event.type === 'case.classed' ? `${event.before} to ${event.class}: ${event.because}` : event.type))).toEqual([
      'run.started', 'null to protected: text', 'step.started', 'protected to secret: document', 'step.finished', 'step.started', 'step.finished', 'run.finished',
    ])
  })

  test('says nothing where the area has no rules', async () => {
    await owner`update runs set state = 'running' where id = ${scope.runId}`
    await marked()
    rules = []
    await journal.runEnds(scope, { result: 'done', output: null, problem: null, observationIds: [], retries: 0 })
    expect((await events()).map(({ type }) => type)).toEqual(['run.finished'])
  })
})

test('the page of a case: its class, why it has it, its files and who wanted a lower one', async () => {
  await marked()
  const file = await addFile(scope, 'secret', 'not_read')
  const id = await asked({ fileId: file, from: 'secret' })
  expect(await changes.of('finance', scope.runId)).toMatchObject({
    class: 'secret', marks: [{ class: 'secret', source: 'not_read', sourceId: file, isSetAside: false }, { class: 'protected', source: 'text' }], files: [{ id: file, name: 'letter.pdf', class: 'secret', from: 'not_read' }], changes: [{ id, decision: null }],
  })
  expect(await changes.of('finance', 'nobody')).toBeNull()
  expect(await changes.of('sales', scope.runId)).toBeNull()
})
