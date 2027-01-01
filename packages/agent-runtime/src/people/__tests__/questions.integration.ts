/** Questions to a person on a real PostgreSQL (GTW-4): the `ask` step, what an approver asks back, and files in an answer. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Json, Question, QuestionRequest } from '../../contracts/index.ts'
import { Files, scannerAt, USUAL_FILE_RULES } from '../../files/index.ts'
import { TEST_VIRUS, testClamd, type TestScanner } from '../../files/testing/index.ts'
import { listTroubles } from '../../store/index.ts'
import { COLLECT_MS, FORM_LIMITS, InboxClockwork, type Mail, type Mailer, MOST_ASKED_BACK, PostgresQuestions } from '../index.ts'
import { HOUR, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
  await w.give('ben', 'support')
})
afterAll(() => w?.drop())

const area = { areaId: 'finance' }
const codeOf = (result: { kind: string; problem?: { code: string } }): string => result.problem?.code ?? result.kind
async function asked(change: Partial<QuestionRequest> = {}): Promise<{ runId: string; request: QuestionRequest; id: string; question: Question }> {
  const runId = await w.newRun()
  const request = reasonQuestion(w, runId, change)
  const question = await w.questions.ask(request)
  return { runId, request, question, id: question.questionId }
}
const answer = (questionId: string, person: string, sent: Json) => w.questions.answer({ ...area, questionId, person, answer: sent })
const addFile = (questionId: string, bytes: Uint8Array, change: Partial<{ person: string; field: string; name: string; type: string }> = {}) =>
  w.questions.addFile({ ...area, questionId, person: 'sam', field: 'photo', name: 'photo.jpg', type: 'image/jpeg', bytes, ...change })

describe('a question of a step', () => {
  test('is asked, answered and told to the run; who started the run may answer', async () => {
    const a = await asked()
    expect(a.question).toEqual({ questionId: a.id, request: { ...a.request, scope: expect.objectContaining({ areaId: 'finance', runId: a.runId }), people: { ...a.request.people, role: 'support' } }, state: 'open', answer: null, answeredBy: null })
    expect(await w.notices(a.id)).toEqual(['asked ben', 'asked sam'])
    const taken = await answer(a.id, 'sam', { reason: 'broken', note: ' ' })
    expect(taken).toMatchObject({ kind: 'taken', question: { state: 'answered', answer: { reason: 'broken' }, answeredBy: 'sam' } })
    expect(w.engine.told.at(-1)).toMatchObject({ runId: a.runId, name: `question:${a.id}`, signalId: `question:${a.id}:answered`, value: { state: 'answered', answer: { reason: 'broken' } } })
    const events = await w.events(a.runId)
    expect(events.map(e => [e.type, e.actor])).toEqual([['question.asked', { kind: 'system' }], ['question.answered', { kind: 'person', id: 'sam' }]])
    expect(events[1]!.details).toMatchObject({ result: 'answered', answer: { reason: 'broken' }, person: 'sam' })
    // and after a restart it is the same one
    expect(await w.questions.ask(a.request)).toEqual((taken as { question: Question }).question)
  })

  test('the first answer counts, also at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await asked()
      const both = await Promise.all([answer(a.id, 'sam', { reason: 'broken' }), answer(a.id, 'ben', { reason: 'other' })])
      expect(both.map(r => r.kind).sort()).toEqual(['late', 'taken'])
      const now = (await w.questions.get('finance', a.id))!
      for (const r of both) expect((r as { question: Question }).question).toEqual(now)
      expect((await w.sql`select count(*)::int as n from decisions where question_id = ${a.id}`)[0]).toEqual({ n: 1 })
    }
  })

  test('an answer that does not fit names each field, and the question stays open', async () => {
    const a = await asked()
    const refusal = await answer(a.id, 'sam', { reason: 'lost', more: 1 })
    expect(refusal).toMatchObject({ kind: 'refused', problem: { code: 'answer_refused', details: { problems: [{ field: 'reason', code: 'not_an_option' }, { field: 'more', code: 'unknown_field' }] } } })
    expect((await w.questions.get('finance', a.id))!.state).toBe('open')
  })

  test('not from people with another role, from another area, or for an id that nobody gave', async () => {
    const a = await asked()
    expect(codeOf(await answer(a.id, 'ada', { reason: 'broken' }))).toBe('not_asked')
    expect(codeOf(await answer(a.id, 'nobody', { reason: 'broken' }))).toBe('not_here')
    expect(codeOf(await answer('none', 'sam', { reason: 'broken' }))).toBe('not_found')
    expect(codeOf(await w.questions.answer({ areaId: 'sales', questionId: a.id, person: 'sam', answer: { reason: 'broken' } }))).toBe('not_found')
    expect(await w.questions.get('sales', a.id)).toBeNull()
  })

  test('nobody answered in time: it is over, and an answer comes too late', async () => {
    const a = await asked()
    w.clock.forward(24 * HOUR)
    expect(await answer(a.id, 'sam', { reason: 'broken' })).toMatchObject({ kind: 'late', question: { state: 'over', answer: null } })
    expect(w.engine.told.at(-1)).toMatchObject({ runId: a.runId, value: { state: 'over', answer: null } })
  })

  test('the end of the run takes it back', async () => {
    const a = await asked()
    await w.approvals.withdraw('finance', a.runId, 'The run was canceled.')
    expect(codeOf(await answer(a.id, 'sam', { reason: 'broken' }))).toBe('late')
    await w.sql`update runs set state = 'canceled', ended_at = now() where id = ${a.runId}`
    expect((await w.questions.ask({ ...a.request, requestKey: 'ask-more' })).state).toBe('withdrawn')
  })

  test('a form that nobody can fill in is a fault of the package', async () => {
    const runId = await w.newRun()
    await expect(w.questions.ask(reasonQuestion(w, runId, { form: { type: 'object', properties: {} } }))).rejects.toThrow('ask-reason: ')
  })

  test('a long question with odd characters, and a long answer, come back as they were', async () => {
    const text = `a\u0000b ${'€'.repeat(40_000)}`
    const a = await asked({ text, title: 'What is \u0000 this?' })
    expect((await w.questions.get('finance', a.id))!.request.text).toBe(text)
    const long = { reason: 'other', note: '界'.repeat(20_000) }
    await w.questions.ask(a.request)
    const forms = await answer(a.id, 'sam', long)
    expect(forms).toMatchObject({ kind: 'taken' })
    expect((await w.questions.get('finance', a.id))!.answer).toEqual(long)
  })
})

describe('a file in an answer', () => {
  test('of 50 MB', async () => {
    const a = await asked()
    const bytes = new Uint8Array(FORM_LIMITS.fileBytes)
    crypto.getRandomValues(bytes.subarray(0, 65_536))
    const added = await addFile(a.id, bytes, { name: 'C:\\photos\\box "1".jpg', type: 'image/JPEG' })
    if (added.kind !== 'taken') throw new Error(codeOf(added))
    expect(added.file).toMatchObject({ name: 'box 1.jpg', type: 'image/jpeg', size: 50 * 1024 * 1024 })
    expect(await answer(a.id, 'sam', { reason: 'broken', photo: added.file.id })).toMatchObject({ kind: 'taken', question: { answer: { photo: added.file.id } } })
    const kept = await w.t.store.objects.get(`finance/runs/${a.runId}/${added.file.digest}`)
    expect(kept !== null && Buffer.compare(kept, bytes)).toBe(0)
  }, 30_000)

  test('is refused when it is empty, too large, without a name, or for a field that takes none', async () => {
    const a = await asked()
    expect(codeOf(await addFile(a.id, new Uint8Array(0)))).toBe('file_empty')
    expect(codeOf(await addFile(a.id, new Uint8Array(FORM_LIMITS.fileBytes + 1)))).toBe('file_too_large')
    for (const name of ['', '..', '/', '\u0000']) expect(codeOf(await addFile(a.id, new Uint8Array(1), { name }))).toBe('file_name')
    expect(codeOf(await addFile(a.id, new Uint8Array(1), { field: 'note' }))).toBe('unknown_field')
    expect(codeOf(await addFile(a.id, new Uint8Array(1), { field: 'constructor' }))).toBe('unknown_field')
    expect(await w.sql`select 1 from question_files where question_id = ${a.id}`).toHaveLength(0)
  })

  test('is refused when the form names other kinds or a smaller size, and the question says what it takes', async () => {
    const details = { photo: { types: ['image/*'], maxBytes: 10 }, reason: { options: { broken: 'It is broken' } } }
    const a = await asked({ details })
    expect((await w.questions.get('finance', a.id))!.request.details).toEqual(details)
    expect(codeOf(await addFile(a.id, new Uint8Array(1), { type: 'application/pdf' }))).toBe('file_kind')
    expect(codeOf(await addFile(a.id, new Uint8Array(1), { type: '' }))).toBe('file_kind')
    expect(codeOf(await addFile(a.id, new Uint8Array(11)))).toBe('file_too_large')
    expect(await w.sql`select 1 from question_files where question_id = ${a.id}`).toHaveLength(0)
    expect((await addFile(a.id, new Uint8Array(10))).kind).toBe('taken')
  })

  test('only by who may answer, only while it is open, and only for the person who gave it', async () => {
    const a = await asked()
    expect(codeOf(await addFile(a.id, new Uint8Array(1), { person: 'ada' }))).toBe('not_asked')
    expect(codeOf(await addFile('none', new Uint8Array(1)))).toBe('not_found')
    const added = await addFile(a.id, new Uint8Array(1))
    if (added.kind !== 'taken') throw new Error(codeOf(added))
    expect(await answer(a.id, 'ben', { reason: 'broken', photo: added.file.id })).toMatchObject({ kind: 'refused', problem: { details: { problems: [{ field: 'photo', code: 'file_unknown' }] } } })
    expect((await answer(a.id, 'ben', { reason: 'broken' })).kind).toBe('taken')
    expect((await addFile(a.id, new Uint8Array(1))).kind).toBe('late')
  })

  test('a strange type is kept as bytes that nobody opens', async () => {
    const a = await asked()
    expect(await addFile(a.id, new Uint8Array(1), { type: 'text/html; charset="x"' })).toMatchObject({ file: { type: 'application/octet-stream' } })
  })
})

describe('a file in an answer, in an area that looks into its files', () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const PROGRAM = Uint8Array.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0])
  let scanner: TestScanner
  let looking: PostgresQuestions
  beforeAll(async () => {
    scanner = await testClamd()
    const files = new Files({ store: w.t.store, keys: { current: 'k', keys: new Map([['k', new Uint8Array(32)]]) }, clock: w.clock, onError: (error) => { throw error }, rulesOf: () => ({ ...USUAL_FILE_RULES, scanner: scannerAt('clamd', scanner.address) }) })
    looking = new PostgresQuestions({ ...w.deps, looksIntoFiles: (areaId) => (areaId === 'finance' ? ({ person, ...file }) => files.lookAt(areaId, { ...file, by: { kind: 'person', id: person } }) : null) })
  })
  afterAll(() => scanner?.close())
  const add = async (bytes: Uint8Array, change: Partial<{ name: string; type: string }> = {}, details: QuestionRequest['details'] = { photo: { types: ['image/*'] } }) => {
    const a = await asked({ details })
    const added = await looking.addFile({ ...area, questionId: a.id, person: 'sam', field: 'photo', name: 'box.png', type: 'image/png', bytes, ...change })
    return { added, code: codeOf(added), rows: [...(await w.sql`select type from question_files where question_id = ${a.id}`)], /** How many files lie in the store. */ kept: await w.t.store.objects.deleteUnder(`finance/runs/${a.runId}/`) }
  }

  test('its kind comes from its content, not from its name and not from what the browser says', async () => {
    expect(await add(PNG, { name: 'box', type: 'application/x-made-up' })).toMatchObject({ code: 'taken', rows: [{ type: 'image/png' }], kept: 1 })
    // a letter that is called a photo
    expect(await add(new TextEncoder().encode('Dear Ada Example'), { name: 'box.png' })).toMatchObject({ code: 'file_kind', rows: [], kept: 0 })
    // without a list of kinds everything is taken but what is dangerous
    expect(await add(new TextEncoder().encode('Dear Ada Example'), { name: 'box.png' }, {})).toMatchObject({ code: 'taken', rows: [{ type: 'text/plain' }] })
    expect(await add(PROGRAM, {}, {})).toMatchObject({ code: 'file_kind', rows: [], kept: 0 })
  })

  test('with a virus it is refused, nothing of it is kept, and the operators hear of it', async () => {
    const bytes = Buffer.concat([PNG, TEST_VIRUS])
    const { code, rows, kept, added } = await add(bytes)
    expect({ code, rows, kept }).toEqual({ code: 'file_refused', rows: [], kept: 0 })
    expect(JSON.stringify(added)).toContain('virus')
    expect(await w.t.store.inArea('finance', tx => listTroubles(tx))).toContainEqual(expect.objectContaining({ code: 'files.virus' }))
  })

  test('while the program for viruses is away no file is taken, and afterwards it is', async () => {
    scanner.says = 'stream: the list of viruses is missing ERROR\0'
    expect(await add(PNG)).toMatchObject({ code: 'file_not_looked_at', rows: [], kept: 0 })
    scanner.says = null
    expect(await add(PNG)).toMatchObject({ code: 'taken' })
  })
})

describe('an approver asks back', () => {
  const ask = async () => {
    const runId = await w.newRun()
    return (await w.approvals.ask(refundRequest(w, runId))).approvalId
  }
  const askBack = (approvalId: string, person: string, question: string) => w.approvals.askBack({ ...area, approvalId, person, question })
  const about = async (approvalId: string): Promise<string[]> => ((await w.sql`select id from questions where about_approval = ${approvalId} order by created_at, id`) as Array<{ id: string }>).map(q => q.id)

  test('who started it answers, the approver hears it, and it is a part of what the approver saw', async () => {
    const approvalId = await ask()
    expect((await askBack(approvalId, 'ada', ' Is there a photo? ')).kind).toBe('taken')
    const [questionId] = await about(approvalId)
    expect(await w.notices(questionId!)).toEqual(['asked sam'])
    // nobody else
    expect(codeOf(await answer(questionId!, 'ben', { text: 'Yes.' }))).toBe('not_asked')
    expect((await answer(questionId!, 'sam', { text: 'Yes, two.' })).kind).toBe('taken')
    expect(await w.notices(approvalId)).toEqual(['asked ada', 'asked ben'])
    expect(await w.notices(questionId!)).toEqual(['answered ada', 'asked sam'])
    // the run does not wait for this one
    expect(w.engine.told.some(s => s.name === `question:${questionId}`)).toBe(false)
    await w.approvals.decide({ ...area, approvalId, person: 'ada', answer: 'yes', reason: null })
    const [row] = await w.sql`select saw from decisions where approval_id = ${approvalId} and answer = 'yes'`
    expect(row.saw).toEndWith('Asked back by Ada: Is there a photo?\n  Sam: Yes, two.')
  })

  test('the approver hears of the second answer too, after the email about the first one', async () => {
    const approvalId = await ask()
    const sent: Mail[] = []
    const mailer: Mailer = { send: async mail => void sent.push(mail), check: async () => {}, close: async () => {} }
    const clockwork = new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: { mailer, address: 'https://agents.example.com' } })
    const toAda = async () => {
      sent.length = 0
      w.clock.forward(COLLECT_MS + 1)
      while ((await clockwork.round()).mails > 0);
      return sent.filter(({ to }) => to === 'ada@acme.test').flatMap(({ text }) => text.split('\n\n').filter(part => part.includes(approvalId)).map(part => part.split('\n')[0]))
    }
    expect(await toAda()).toEqual(['An approval waits for you.'])
    for (const question of ['Is there a photo?', 'And of the back?']) {
      await askBack(approvalId, 'ada', question)
      await answer((await about(approvalId)).at(-1)!, 'sam', { text: 'Yes.' })
      expect(await toAda()).toEqual(['Your question was answered. The approval still waits for you.'])
      expect(await toAda()).toEqual([])
    }
  })

  test('the decision may come before the answer, which is not needed any more then', async () => {
    const approvalId = await ask()
    await askBack(approvalId, 'ada', 'Is there a photo?')
    await w.approvals.decide({ ...area, approvalId, person: 'ben', answer: 'yes', reason: null })
    const [questionId] = await about(approvalId)
    expect(codeOf(await answer(questionId!, 'sam', { text: 'Yes.' }))).toBe('late')
    expect((await w.sql`select saw from decisions where approval_id = ${approvalId} and answer = 'yes'`)[0].saw).toEndWith('Is there a photo?\n  No answer yet.')
    expect(codeOf(await askBack(approvalId, 'ada', 'And now?'))).toBe('late')
  })

  test('the operators, when a schedule started the run', async () => {
    const runId = await w.newRun()
    const { approvalId } = await w.approvals.ask(refundRequest(w, runId, { excluded: [] }))
    await askBack(approvalId, 'ada', 'Why today?')
    const [questionId] = await about(approvalId)
    expect(await w.notices(questionId!)).toEqual(['asked otto'])
    expect((await answer(questionId!, 'otto', { text: 'It is the last day of the month.' })).kind).toBe('taken')
  })

  test('not by others, not without words, and not without an end', async () => {
    const approvalId = await ask()
    expect(codeOf(await askBack(approvalId, 'otto', 'Why?'))).toBe('not_asked')
    expect(codeOf(await askBack(approvalId, 'sam', 'Why?'))).toBe('own')
    expect(codeOf(await askBack(approvalId, 'ada', '  '))).toBe('question_missing')
    expect(codeOf(await askBack(approvalId, 'ada', 'x'.repeat(2_001)))).toBe('too_long')
    for (let i = 0; i < MOST_ASKED_BACK; i++) expect((await askBack(approvalId, 'ada', `Question ${i}`)).kind).toBe('taken')
    expect(codeOf(await askBack(approvalId, 'ada', 'One more'))).toBe('too_many_questions')
    // the clock goes on
    w.clock.forward(96 * HOUR + 1)
    expect((await w.approvals.decide({ ...area, approvalId, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
  })

  test('the answer and the decision at the same moment do not wait for each other', async () => {
    for (let round = 0; round < 8; round++) {
      const approvalId = await ask()
      await askBack(approvalId, 'ada', 'Is there a photo?')
      const [questionId] = await about(approvalId)
      const [said, decided] = await Promise.all([answer(questionId!, 'sam', { text: 'Yes.' }), w.approvals.decide({ ...area, approvalId, person: 'ben', answer: 'yes', reason: null })])
      expect(decided.kind).toBe('taken')
      expect(['taken', 'late']).toContain(said.kind)
    }
  })
})
