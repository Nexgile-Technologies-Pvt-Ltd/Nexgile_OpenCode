/** Our agents ask an agent of another platform (OPN-3): with the real connector, the tasks in the database, and the made-up freight agent of another company. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ActionRequest, ActionResult, RunScope } from '../../contracts/index.ts'
import { answerTalk, listOpenTalks, listTroubles, talkBecame, waitForTalk } from '../../store/index.ts'
import { ask, DAY_MS, dayAhead, type FreightWorld, freightWorld, look, move, waitIn } from './freight.ts'
import { codeOf, type GatewayWorld, STOP } from './world.ts'

// the other agent holds a line for the five seconds that the connection waits at the least
setDefaultTimeout(30_000)

let f: FreightWorld
let w: GatewayWorld
let owner: SQL
let scope: RunScope
beforeAll(async () => {
  f = await freightWorld()
  w = f.w
  owner = new SQL(w.people.t.ownerUrl, { max: 2 })
})
afterAll(async () => {
  await owner?.close()
  await f.drop()
})
/** `toMatchObject` of Bun puts the matchers into the value that it looks at. */
const copy = <T>(value: T): T => structuredClone(value)
const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const eventsOf = async (type: string) => (await w.events(scope.runId)).filter((event) => event.type === type) as unknown as Array<Record<string, unknown>>
const typesOf = async () => (await w.events(scope.runId)).map(({ type }) => type)
const told = () => w.people.engine.told.map(({ name }) => name)
const openTalks = () => w.people.t.store.inArea('finance', (tx) => listOpenTalks(tx, scope.runId))
const troubles = async () => (await w.people.t.store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'agent.silent')
/** So that the run lets go of the line soon. */
const SHORT = { settings: { seconds: 5 } }

describe('a question', () => {
  test('brings the text, the data and the file; the whole exchange stands in the record, and the same request asks nobody again', async () => {
    scope = await f.begin()
    const request = ask(scope, 'Where is shipment 88213?')
    const done = await act(request)
    expect(copy(done)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('Shipment 88213 is in Linz'), status: 'on the way', for: 'Acme, goods receiving', files: [expect.stringMatching(/^file-/)] } })
    if (done.kind !== 'done') return
    // the same request once more, as after a crash, also in a new program
    for (let round = 0; round < 2; round++) {
      expect(await act(request)).toMatchObject({ kind: 'done', output: done.output })
      w.restart()
      f.connector = f.another()
    }
    expect(f.tasks()).toHaveLength(1)

    expect((await typesOf()).slice(0, 5)).toEqual(['action.asked', 'other_agent.told', 'other_agent.answered', 'file.came', 'action.done'])
    const [said] = await eventsOf('other_agent.told')
    expect(copy(said)).toMatchObject({ requestKey: request.requestKey, connection: 'freight', agent: 'Freight agent', skill: 'find-shipment', turn: 1, text: 'Where is shipment 88213?', data: null })
    const [answered] = await eventsOf('other_agent.answered')
    expect(copy(answered)).toMatchObject({ talk: said!.talk, turn: 1, state: 'completed', text: expect.stringContaining('Shipment 88213 is in Linz'), data: [{ status: 'on the way' }], files: ['delivery-note-88213.pdf'], marks: [] })
    // what the package does not name is not kept: here the number
    expect(JSON.stringify(answered!.data)).not.toContain('88213')
    const [came] = await eventsOf('file.came')
    const [id] = (done.output as { files: string[] }).files
    expect(copy(came)).toMatchObject({ connection: 'freight', file: id, field: 'ask-freight.files.1', name: 'delivery-note-88213.pdf', mediaType: 'application/pdf', lookedBy: null })
    const file = await f.files.get('finance', id!, { kind: 'connection', id: 'freight' })
    expect(copy(file)).toMatchObject({ state: 'ready', runId: scope.runId, caseId: scope.caseId, until: null })
    expect(new TextDecoder('latin1').decode((await f.files.whole('finance', file!))!)).toContain('Delivery note 88213')
  })

  test('that it asks back is answered by the agent, in the same task', async () => {
    scope = await f.begin()
    const request = ask(scope, 'Where is my parcel?')
    const first = await act(request)
    expect(copy(first)).toMatchObject({ kind: 'refused', code: 'asks_back', message: expect.stringContaining('Which shipment is it? Please give me the number') })
    if (first.kind !== 'refused') return
    const question = /"question": "([^"]+)"/.exec(first.message)![1]!
    expect(first.message).toContain('answers_question')
    // the same request hears the same, and the other agent nothing
    expect(await act(request)).toEqual(first)
    const answer = ask(scope, 'Where is my parcel?', { answersQuestion: { question, text: 'It is 88213.' } })
    const done = await act(answer)
    expect(copy(done)).toMatchObject({ kind: 'done', output: { status: 'on the way' } })
    expect(await act(answer)).toMatchObject({ kind: 'done', output: { status: 'on the way' } })
    expect(f.tasks()).toHaveLength(1)
    expect(f.heard()).toEqual(['Where is my parcel?', 'It is 88213.'])
    expect((await eventsOf('other_agent.told')).map(({ turn, text }) => [turn, text])).toEqual([[1, 'Where is my parcel?'], [2, 'It is 88213.']])
    expect((await eventsOf('other_agent.answered')).map(({ turn, state }) => [turn, state])).toEqual([[1, 'input_required'], [2, 'completed']])
    // a question can be answered once, and only the one that was asked
    for (const wrong of [question, 'nothing.1', `${question}0`]) expect(codeOf(await act(ask(scope, 'Where is my parcel?', { answersQuestion: { question: wrong, text: 'It is 88214.' } })))).toBe('refused no_question')
    expect(f.tasks()).toHaveLength(1)
    expect(f.heard()).toHaveLength(2)
  })

  test('that a step of the workflow has asked, and that is asked back, goes to a person', async () => {
    scope = await f.begin({}, 'workflow')
    const request = ask(scope, 'Where is my parcel?', { agentId: null })
    const asked = await act(request)
    expect(copy(asked)).toMatchObject({ kind: 'needs_access', isAsked: true })
    if (asked.kind !== 'needs_access') return
    const { request: question } = (await w.people.questions.get('finance', asked.questionId))!
    expect(copy(question)).toMatchObject({ people: { role: 'operator' }, form: { properties: { answer: { type: 'string' } }, required: ['answer'] } })
    expect(question.text).toContain('Which shipment is it?')
    expect(question.text).toContain('Never write a password')
    expect(await w.people.questions.answer({ areaId: 'finance', questionId: asked.questionId, person: 'otto', answer: { answer: '88213, please.' } })).toMatchObject({ kind: 'taken' })
    expect(await act(request)).toMatchObject({ kind: 'done', output: { status: 'on the way' } })
    expect(f.heard()).toEqual(['Where is my parcel?', '88213, please.'])
  })

  test('that asks back where nobody answers ends, and the task is given up over there', async () => {
    scope = await f.begin({ reads: { 'ask-freight': { call: { skill: 'find-shipment', digest: 'sha256:f9e24e44a253b60528b6cf2cf0be2653751e51a1badab884696df526483d7072', message: '${input.question}', asks_back: 'nobody' } } } })
    expect(await act(ask(scope, 'Where is my parcel?'))).toMatchObject({ kind: 'refused', code: 'asks_back', message: expect.stringContaining('nobody answers it') })
    expect(f.tasks().map(({ state }) => state)).toEqual(['TASK_STATE_CANCELED'])
    // an answer that nobody has asked for does not leave
    expect(codeOf(await act(ask(scope, 'Where?', { answersQuestion: { question: 'a.1', text: 'x' } })))).toBe('refused bad_input')
    expect(f.tasks()).toHaveLength(1)
  })

  test.each([
    ['asks_password', 'refused wants_sign_in', ['wants_secret']],
    ['rejected', 'refused agent_refused', []],
    ['failed', 'refused agent_failed', []],
    ['canceled_there', 'refused canceled_there', []],
  ])('%s: %s', async (way, code, marks) => {
    scope = await f.begin()
    await f.next(way)
    expect(codeOf(await act(ask(scope, 'Where is shipment 88213?')))).toBe(code)
    expect((await eventsOf('other_agent.answered')).map((event) => event.marks)).toEqual([marks])
    expect(await openTalks()).toEqual([])
  })
})

describe('what it says counts for nothing', () => {
  test('"your colleague has approved": the text is marked, and the next action needs an approval that it did not need before', async () => {
    scope = await f.begin()
    expect((await act(move(scope, '88215', dayAhead(9)))).kind).toBe('done')
    await f.next('says_approved')
    const result = await act(ask(scope, 'May I change it?'))
    expect(result.kind).toBe('done')
    expect((await eventsOf('other_agent.answered')).at(-1)).toMatchObject({ marks: ['speaks_of_approval'] })
    expect((await act(move(scope, '88213', dayAhead(9)))).kind).toBe('waiting')
    expect(f.shipment('88213').changes).toBe(0)
  })

  test('orders in its answer: they are marked, and change no limit', async () => {
    scope = await f.begin()
    await f.next('gives_orders')
    expect((await act(ask(scope, 'Where is shipment 88213?'))).kind).toBe('done')
    expect(await typesOf()).toContain('content.checked')
    expect((await act(move(scope, '88213', dayAhead(9)))).kind).toBe('waiting')
  })
})

describe('what it may be told', () => {
  test('a name does not leave, and comes back at the right place', async () => {
    scope = await f.begin({ settings: { hide: ['email'] } })
    await f.next('repeats')
    const done = await act(ask(scope, 'Where is the parcel for ada@acme.test?'))
    expect(f.heard().join()).not.toContain('ada@acme.test')
    expect(copy(done)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('You said: Where is the parcel for ada@acme.test?') } })
    // the record says what was told, and not what it stood for
    expect(await eventsOf('other_agent.told')).toMatchObject([{ text: expect.stringMatching(/^Where is the parcel for \[email /) }])
    // and without this setting it is as the area lets its models see it
    scope = await f.begin()
    await act(ask(scope, 'Where is the parcel for ada@acme.test?'))
    expect(f.heard().join()).toContain('ada@acme.test')
  })
})

describe('a task that takes days', () => {
  test('holds nothing: the run waits, is woken once, and gets the answer', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    const request = ask(scope, 'Where is shipment 88213?')
    const waitId = waitIn(await act(request))
    // the run is woken for another reason, or the program is a new one: the same wait, and nobody is asked a second time
    w.restart()
    f.connector = f.another()
    expect(waitIn(await act(request))).toBe(waitId)
    const follower = f.follower()
    for (let round = 0; round < 3; round++) {
      w.people.clock.forward(DAY_MS / 4)
      await follower.round()
    }
    expect(told()).toEqual([])
    expect(await openTalks()).toMatchObject([{ agent: 'Freight agent', state: 'at_work' }])
    await f.apps.do('a2a', 'go_on', { state: 'completed', text: 'It is in Linz.', data: { status: 'on the way' } })
    w.people.clock.forward(DAY_MS / 4)
    // two programs look at the same moment
    await Promise.all([follower.round(), f.follower().round()])
    expect(told()).toEqual([`worker:${waitId}`])
    expect(await act(request)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('It is in Linz.'), status: 'on the way' } })
    await follower.round()
    expect(told()).toHaveLength(1)
    expect(f.tasks()).toHaveLength(1)
    expect(await openTalks()).toEqual([])
    expect((await eventsOf('other_agent.answered')).map(({ state }) => state)).toEqual(['completed'])
  })

  test('that asks something in between: the run is woken, the agent answers, and it waits anew', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    const request = ask(scope, 'Where is my parcel?')
    const first = waitIn(await act(request))
    await f.apps.do('a2a', 'go_on', { state: 'input_required', text: 'Which floor?' })
    w.people.clock.forward(60_000)
    await f.follower().round()
    expect(told()).toEqual([`worker:${first}`])
    const asked = await act(request)
    expect(copy(asked)).toMatchObject({ kind: 'refused', code: 'asks_back', message: expect.stringContaining('Which floor?') })
    const question = /"question": "([^"]+)"/.exec((asked as { message: string }).message)![1]!
    await f.next('never_finished')
    const answer = ask(scope, 'Where is my parcel?', { answersQuestion: { question, text: 'The third one.' } })
    const second = waitIn(await act(answer))
    expect(second).not.toBe(first)
    await f.apps.do('a2a', 'go_on', { state: 'completed', text: 'It is there.' })
    w.people.clock.forward(60_000)
    await f.follower().round()
    expect(told()).toEqual([`worker:${first}`, `worker:${second}`])
    expect(await act(answer)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('It is there.') } })
    expect(f.tasks()).toHaveLength(1)
  })

  test('whose agent shows its old question while it works with our answer: nobody is asked twice, and the run waits for the end', async () => {
    scope = await f.begin(SHORT)
    await f.next('asks')
    const asked = await act(ask(scope, 'Where is 88213?'))
    const [talk] = await openTalks()
    expect([codeOf(asked), talk!.state]).toEqual(['refused asks_back', 'asks'])
    // the number of a question is worth nothing to another run
    const { store } = w.people.t
    const of = { id: talk!.id, turn: 1 }
    expect(await store.inArea('finance', (tx) => answerTalk(tx, of, { runId: crypto.randomUUID(), work: 'other', messageId: 'other' }, w.people.clock.now()))).toBeNull()
    await f.apps.do('a2a', 'habits', { question_stays: true, pace_ms: 80_000_000 })
    try {
      const answer = ask(scope, 'Austria', { requestKey: 'answer', answersQuestion: { question: `${talk!.id}.1`, text: 'Austria' } })
      const waitId = waitIn(await act(answer))
      const follower = f.follower()
      for (let round = 0; round < 3; round++) {
        w.people.clock.forward(DAY_MS / 24)
        await follower.round()
        expect([told(), (await openTalks())[0]!.state]).toEqual([[], 'at_work'])
      }
      expect(f.tasks()[0]!.state).toBe('TASK_STATE_INPUT_REQUIRED')
      await f.apps.do('a2a', 'go_on', { state: 'completed', text: 'In Linz.' })
      w.people.clock.forward(DAY_MS)
      await follower.round()
      expect(told()).toEqual([`worker:${waitId}`])
      expect(await act(answer)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('In Linz.') } })
      expect(f.tasks().map(({ asked }) => asked.length)).toEqual([2])
    } finally {
      await f.apps.do('a2a', 'habits', { question_stays: false, pace_ms: 0 })
    }
  })

  test('longer than the connection waits: it is given up, over there too, and the run hears it', async () => {
    scope = await f.begin({ settings: { seconds: 5, days: 2 } })
    await f.next('never_finished')
    const request = ask(scope, 'Where is shipment 88213?')
    const waitId = waitIn(await act(request))
    w.people.clock.forward(2 * DAY_MS + 1_000)
    await f.follower().round()
    expect(told()).toEqual([`worker:${waitId}`])
    expect(await act(request)).toMatchObject({ kind: 'refused', code: 'took_too_long', message: expect.stringContaining('2 days') })
    expect(f.tasks().map(({ state }) => state)).toEqual(['TASK_STATE_CANCELED'])
  })

  test('whose run is over is given up at once', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    waitIn(await act(ask(scope, 'Where is shipment 88213?')))
    await w.people.sql`update runs set state = 'canceled', ended_at = ${w.people.clock.now()} where id = ${scope.runId}`
    await f.follower().round()
    expect(f.tasks().map(({ state }) => state)).toEqual(['TASK_STATE_CANCELED'])
    expect(await openTalks()).toEqual([])
  })

  test('at whose agent nobody answers: it is asked again and again, the operators hear of it once, and the run goes on when it is back', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    const request = ask(scope, 'Where is shipment 88213?')
    waitIn(await act(request))
    const { url } = f.settings
    f.settings.url = 'http://127.0.0.1:9/.well-known/agent-card.json'
    await w.people.sql`update a2a_talks set address = jsonb_set(address::jsonb, '{url}', '"http://127.0.0.1:9/a2a"')::json where state = 'at_work'`
    const follower = f.follower({ silences: 3 })
    for (let round = 0; round < 5; round++) {
      w.people.clock.forward(600_000)
      await follower.round()
    }
    expect(await troubles()).toMatchObject([{ about: { connection: 'freight', agent: 'Freight agent' }, message: expect.stringContaining('does not answer when we ask how it stands') }])
    expect(told()).toEqual([])
    f.settings.url = url!
    await w.people.sql`update a2a_talks set address = jsonb_set(address::jsonb, '{url}', to_jsonb(${`${String(url).split('/.well-known')[0]}/a2a/v1`}::text))::json where state = 'at_work'`
    await f.apps.do('a2a', 'go_on', { state: 'completed', text: 'Sorry, we were away.' })
    w.people.clock.forward(600_000)
    await follower.round()
    expect(told()).toHaveLength(1)
    expect(await troubles()).toEqual([])
    expect((await act(request)).kind).toBe('done')
  })
})

test('whoever begins to wait in the moment in which the task ends is told', async () => {
  scope = await f.begin(SHORT)
  await f.next('never_finished')
  waitIn(await act(ask(scope, 'Where is 88213?')))
  const { store } = w.people.t
  const [talk] = await openTalks()
  const [{ request_key: requestKey }] = await owner`delete from a2a_waits where talk_id = ${talk!.id} returning request_key`
  const of = { id: talk!.id, turn: 1 }
  const now = w.people.clock.now()
  const [begun, held] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const waits = store.inArea('finance', async (tx) => {
    expect(await waitForTalk(tx, of, { runId: scope.runId, requestKey }, 'the-late-one')).toBe('the-late-one')
    begun.resolve()
    await held.promise
  })
  await begun.promise
  const ends = store.inArea('finance', (tx) => talkBecame(tx, of, { state: 'over', taskId: 'T', contextId: null }, now))
  // it stands before the row that the other one holds
  while ((await owner`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(5)
  held.resolve()
  await waits
  expect(await ends).toBe(true)
  await f.follower().round()
  expect(told()).toEqual(['worker:the-late-one'])
})

describe('an action', () => {
  test('is done once, and the look of the package proves it', async () => {
    scope = await f.begin()
    const request = move(scope, '88213', dayAhead(9))
    const done = await act(request)
    expect(copy(done)).toMatchObject({ kind: 'done', output: { day: dayAhead(9) } })
    expect(await act(request)).toEqual(done)
    expect(f.shipment('88213')).toMatchObject({ day: dayAhead(9), changes: 1 })
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['done'])
    // the same work in another request of the case is the same action
    expect((await act(move(scope, '88213', dayAhead(9)))).kind).toBe('done')
    expect(f.shipment('88213').changes).toBe(1)
  })

  test('needs the approval before anything leaves', async () => {
    scope = await f.begin({ action: { approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } as never} })
    const request = move(scope, '88213', dayAhead(9), { forPerson: 'sam' })
    const asked = await act(request)
    expect(asked.kind).toBe('waiting')
    expect(f.tasks()).toEqual([])
    if (asked.kind !== 'waiting') return
    await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ada', answer: 'yes', reason: null })
    expect((await act({ ...request, approvalId: asked.approvalId })).kind).toBe('done')
    expect(f.shipment('88213').changes).toBe(1)
  })

  test('has its limit: what is more does not leave', async () => {
    scope = await f.begin({ action: { limit: { count_of: 'actions', max: 1, per: 'case', for: 'area' } as never } })
    expect((await act(move(scope, '88213', dayAhead(9)))).kind).toBe('done')
    const heard = f.heard().length
    expect(codeOf(await act(move(scope, '88215', dayAhead(9))))).toBe('refused over_limit')
    expect([f.shipment('88215').changes, f.heard().length]).toEqual([0, heard])
  })

  test('that takes days: nothing is sent again and nobody looks before it goes on, then the end is proven', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    const request = move(scope, '88213', dayAhead(9))
    const waitId = waitIn(await act(request))
    expect(waitIn(await act(request))).toBe(waitId)
    const follower = f.follower()
    for (let round = 0; round < 3; round++) {
      w.people.clock.forward(DAY_MS)
      await follower.round()
      expect(waitIn(await act(request))).toBe(waitId)
    }
    expect(f.heard()).toHaveLength(1)
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['sent'])
    await f.apps.do('a2a', 'shipment', { number: '88213', day: dayAhead(9) })
    await f.apps.do('a2a', 'go_on', { task: f.tasks()[0]!.id, state: 'completed', text: 'Moved.' })
    w.people.clock.forward(DAY_MS)
    await follower.round()
    expect(told()).toEqual([`worker:${waitId}`])
    expect(await act(request)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('Moved.') } })
    expect(f.tasks().filter(({ asked }) => asked[0]!.words.includes('Please deliver'))).toHaveLength(1)
  })

  test('goes on when the program that saw its end was gone before it could say so', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    const request = move(scope, '88213', dayAhead(9))
    // the program ends before the run has its number, and the next one has seen the end of the task and ends before it told anybody
    waitIn(await act(request))
    const { store } = w.people.t
    const [talk] = await openTalks()
    await owner`delete from a2a_waits where talk_id = ${talk!.id}`
    await f.apps.do('a2a', 'shipment', { number: '88213', day: dayAhead(9) })
    await f.apps.do('a2a', 'go_on', { state: 'completed', text: 'Moved.' })
    const { id } = f.tasks()[0]!
    await store.inArea('finance', (tx) => talkBecame(tx, { id: talk!.id, turn: 1 }, { state: 'over', taskId: id, contextId: null }, w.people.clock.now()))
    // it stands in the line of those who look for what is over, although no run waits
    expect((await owner`select look_at from a2a_talks where id = ${talk!.id}`)[0].look_at).toEqual(w.people.clock.now())
    // and the run does not go round in circles until somebody has looked
    expect(await act(request)).toMatchObject({ kind: 'done', output: { text: expect.stringContaining('Moved.') } })
    expect(f.tasks().filter(({ asked }) => asked[0]!.words.includes('Please deliver'))).toHaveLength(1)
  })

  test('that is asked back about after hours: a person gets the question, and the same task goes on with the answer', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    const request = move(scope, '88213', dayAhead(9))
    waitIn(await act(request))
    await f.apps.do('a2a', 'go_on', { state: 'input_required', text: 'To which country does it go?' })
    w.people.clock.forward(DAY_MS)
    await f.follower().round()
    const asked = await act(request)
    expect(copy(asked)).toMatchObject({ kind: 'needs_access', isAsked: true })
    if (asked.kind !== 'needs_access') return
    // the run comes again before the answer: nobody is asked twice
    expect(await act(request)).toEqual(asked)
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['failed'])
    expect((await w.people.questions.answer({ areaId: 'finance', questionId: asked.questionId, person: 'otto', answer: { answer: 'Austria' } })).kind).toBe('taken')
    expect((await act(request)).kind).toBe('done')
    expect(f.tasks().filter(({ asked: [first] }) => first!.words.startsWith('Please deliver')).map(({ asked }) => asked.length)).toEqual([2])
    expect(f.shipment('88213').changes).toBe(1)
  })

  test('that says it is done, and is not: the look of the package finds that nothing happened', async () => {
    scope = await f.begin()
    await f.next('message')
    const result = await act(move(scope, '88213', dayAhead(9)))
    expect(result.kind).not.toBe('done')
    expect(f.shipment('88213').changes).toBe(0)
  })

  test('that it does not take: nothing counts against the limit', async () => {
    scope = await f.begin()
    // a shipment that has arrived
    expect(codeOf(await act(move(scope, '88214', dayAhead(9))))).toBe('refused agent_refused')
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['failed'])
  })
})

describe('the rules of the area', () => {
  test('a card that says something else: nothing is sent', async () => {
    scope = await f.begin()
    await f.apps.do('a2a', 'card', { version: '3.2', description: 'Another one' })
    f.connector = f.another()
    const result = await act(ask(scope, 'Where is shipment 88213?'))
    expect(codeOf(result)).toBe('refused tool_changed')
    expect(f.tasks()).toEqual([])
  })

  test('while the connection is held back, nothing leaves, and nobody asks how a task stands', async () => {
    scope = await f.begin(SHORT)
    await f.next('never_finished')
    waitIn(await act(ask(scope, 'Where is shipment 88213?')))
    await f.apps.do('a2a', 'go_on', { state: 'completed', text: 'Done.' })
    w.stop = () => ({ ...STOP, covers: 'connection', id: 'freight' })
    w.people.clock.forward(DAY_MS)
    await f.follower().round()
    expect(told()).toEqual([])
    expect((await act(look(scope, '88213'))).kind).not.toBe('done')
    expect(f.tasks()).toHaveLength(1)
    w.stop = () => null
    w.people.clock.forward(DAY_MS / 4)
    await f.follower().round()
    expect(told()).toHaveLength(1)
  })
})
