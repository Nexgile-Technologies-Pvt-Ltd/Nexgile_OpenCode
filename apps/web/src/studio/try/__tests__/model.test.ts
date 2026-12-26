/** What the page of a try works out by itself (STU-10): the address, what can be tried and where, the input, the names of steps, and the test made of a try. */
import { describe, expect, test } from 'bun:test'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { readPackage } from '@nexgile/agent-spec/files'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { groupOf, isValid, randomFrom, valueOf } from '@nexgile/agent-spec/testing'
import { studioProjectPath } from '../../paths'
import { canBeTest, idFrom, testOf } from '../as-test'
import { asJson, draftOf, LONGEST_TYPED, mayStayEmpty, readInput, type InputDraft } from '../input'
import { placeOf, queryOf } from '../place'
import { areasFor, inputOfStep, stepToBeginAt, thingOf, thingsOf } from '../start'
import { fieldsOfStep, endedWith, isOfInterest, namesOf, needsSomebody, tookMs, wordsOfTool } from '../steps'
import { approval, area, AT, DONE, EVERYTHING, INPUT, LATER, MODEL, OTHER, ours, question, REFUND, runtime, said, seen, START, step, tried, TRY } from './made-up'

describe('the address', () => {
  test('names the open try, or the one before the next with the step at which that begins', () => {
    expect(placeOf('')).toEqual({ open: null, again: null, step: null })
    expect(placeOf(`?open=${TRY.toUpperCase()}`)).toEqual({ open: TRY, again: null, step: null })
    expect(placeOf(`?again=${TRY}&step=decide`)).toEqual({ open: null, again: TRY, step: 'decide' })
    // an open try wins, and a step belongs to a try before it
    expect(placeOf(`?open=${TRY}&again=${OTHER}&step=decide`)).toEqual({ open: TRY, again: null, step: null })
    expect(placeOf('?step=decide')).toEqual({ open: null, again: null, step: null })
  })
  test('what somebody typed wrong is left out', () => {
    for (const wrong of ['?open=1', '?open=../../x', `?open=${TRY}x`, '?again=']) expect(placeOf(wrong), wrong).toEqual({ open: null, again: null, step: null })
    for (const step of ['pay>look', 'look/2', '<b>', 'x'.repeat(101)]) expect(placeOf(`?again=${TRY}&step=${encodeURIComponent(step)}`), step).toEqual({ open: null, again: TRY, step: null })
  })
  test('comes back as it was', () => {
    for (const place of [{ open: TRY, again: null, step: null }, { open: null, again: TRY, step: 'decide' }, { open: null, again: null, step: null }]) {
      const path = studioProjectPath('acme-dev', TRY, 'try', queryOf(place))
      expect(placeOf(path.includes('?') ? path.slice(path.indexOf('?')) : '')).toEqual(place)
    }
  })
})

describe('what can be tried, and where', () => {
  test('workflows first, then each agent alone, with the form of its input', () => {
    expect(thingsOf(MODEL).map(({ kind, id, title }) => [kind, id, title])).toEqual([['workflow', 'refund', 'Refund a customer'], ['agent', 'letter-reader', 'Reads the letter of the customer']])
    expect(Object.keys(thingOf(MODEL, START)!.input.properties)).toEqual(['invoiceId', 'letter'])
    expect(thingOf(MODEL, { kind: 'agent', id: 'refund' })).toBeNull()
    expect(thingOf(MODEL, { kind: 'workflow', id: 'constructor' })).toBeNull()
  })
  test('a try begins at a step of the workflow itself, not at one inside of another and not in an agent', () => {
    expect(stepToBeginAt(MODEL, START, 'decide')?.title).toBe('Is the refund allowed?')
    for (const inner of ['book', 'refused', 'gone', 'look/2']) expect(stepToBeginAt(MODEL, START, inner), inner).toBeNull()
    expect(stepToBeginAt(MODEL, { kind: 'agent', id: 'letter-reader' }, 'decide')).toBeNull()
  })
  test('the form of a step is that of what it uses, and a step without `with` has none', () => {
    const formOf = (id: string) => { const form = inputOfStep(EVERYTHING, EVERYTHING.workflows.everything!.steps.find((one) => one.id === id)!); return form && Object.keys(form.properties) }
    expect(Object.fromEntries(['think', 'look', 'judge', 'close', 'more', 'ask', 'fork', 'both', 'every', 'again', 'rest', 'compute', 'over'].map((id) => [id, formOf(id)]))).toEqual({
      think: Object.keys(EVERYTHING.agents.helper!.input?.properties ?? {}), look: ['orderId'], judge: ['country', 'amount', 'days'], close: ['orderId', 'amount'], more: ['orderId'],
      ask: null, fork: null, both: null, every: null, again: null, rest: null, compute: null, over: null,
    })
  })
  test('only areas for tests of a connected Runtime that takes tries; every other Runtime with its reason', () => {
    const real = area({ id: 'finance', isTest: false, models: [] })
    const { ready, notReady } = areasFor({ ours: null, runtimes: [
      runtime({ areas: [real, area(), area({ id: 'try-two' })] }), runtime({ name: 'Old', takes: ['releases'] }), runtime({ name: 'Real', areas: [real] }), runtime({ name: 'Away', state: 'silent' }), runtime({ name: 'New', state: 'waiting', areas: [], takes: [] }), runtime({ name: 'Gone', state: 'taken_back' }),
    ] })
    expect(ready.map(({ runtime, area }) => [runtime, area])).toEqual([['Berlin', 'try-out'], ['Berlin', 'try-two']])
    expect(notReady.map(({ runtime, why }) => [runtime.name, why])).toEqual([['Old', 'takes_no_tries'], ['Real', 'no_test_area'], ['Away', 'silent'], ['New', 'waiting'], ['Gone', 'taken_back']])
  })
  test('the test Runtime of Nexgile is the last place; out of use it is worth a word only to somebody who has nothing else', () => {
    const places = (more: Parameters<typeof areasFor>[0]) => { const { ready, notReady } = areasFor(more); return [ready.map(({ runtime, isOurs }) => [runtime, isOurs]), notReady.map(({ runtime, why }) => [runtime.name, why])] }
    const old = runtime({ name: 'Old', takes: ['releases'] })
    expect(places({ runtimes: [runtime()], ours: ours() })).toEqual([[['Berlin', false], ['Test Runtime', true]], []])
    expect(places({ runtimes: [old], ours: ours() })).toEqual([[['Test Runtime', true]], [['Old', 'takes_no_tries']]])
    expect(places({ runtimes: [runtime(), old], ours: ours({ state: 'silent' }) })).toEqual([[['Berlin', false]], [['Old', 'takes_no_tries']]])
    expect(places({ runtimes: [old], ours: ours({ state: 'taken_back' }) })).toEqual([[], [['Old', 'takes_no_tries'], ['Test Runtime', 'ours_is_away']]])
  })
})

const FORM: ObjectData = {
  type: 'object',
  properties: {
    name: { type: 'string', title: 'Name', maxLength: 5 }, count: { type: 'integer', minimum: 1 }, price: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, ready: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' } },
    customer: { type: 'object', properties: { country: { type: 'string', enum: ['DE', 'FR'] }, note: { type: 'string' } }, required: ['country'] },
  },
  required: ['name', 'customer'],
}
const FIELDS = fieldPlaces(FORM)
const typed = (all: Record<string, string>): InputDraft => ({ as: 'fields', typed: all })
const read = (draft: InputDraft) => readInput(FORM, FIELDS, draft)

describe('the input', () => {
  test('of fields becomes values of their kinds, and an empty field is not there', () => {
    expect(read(typed({ name: 'Lamp', count: ' 3 ', price: '12.50', day: '2027-02-15', ready: 'false', tags: '["a"]', 'customer.country': 'DE', 'customer.note': '  ' }))).toEqual({
      ok: true, input: { name: 'Lamp', count: 3, price: '12.50', day: '2027-02-15', ready: false, tags: ['a'], customer: { country: 'DE' } },
    })
  })
  test('says at each field what is wrong: missing, of another kind, or what the form of the package refuses', () => {
    const wrong = (draft: InputDraft) => { const given = read(draft); return given.ok ? null : [Object.fromEntries(given.fields), given.other] }
    expect(wrong(typed({}))).toEqual([{ name: { why: 'missing' }, 'customer.country': { why: 'missing' } }, []])
    expect(wrong(typed({ name: 'a', 'customer.country': 'DE', count: 'three', tags: '{}' }))).toEqual([{ count: { why: 'kind' }, tags: { why: 'kind' } }, []])
    const [fields, other] = wrong(typed({ name: 'too long', count: '0', 'customer.country': 'DE' })) as [Record<string, { text: string }>, unknown[]]
    expect(Object.keys(fields).sort()).toEqual(['count', 'name'])
    expect(fields.name!.text.length).toBeGreaterThan(5)
    expect(other).toEqual([])
  })
  test('of JSON: a mistake, something that is no group, and what does not fit with its place', () => {
    const wrong = (text: string) => { const given = read({ as: 'json', text }); return given.ok ? null : given.other }
    expect(wrong('{"name": ')).toEqual([{ why: 'not_json' }])
    for (const text of ['[]', '1', 'null', '"x"']) expect(wrong(text), text).toEqual([{ why: 'no_group' }])
    expect(wrong('{"name":"a","customer":{"country":"IT"}}')).toEqual([{ text: expect.stringMatching(/^customer\.country: /) }])
    expect(wrong('{"name":"a","customer":{"country":"DE"},"tags":[1]}')).toEqual([{ text: expect.stringMatching(/^tags\.0: /) }])
    expect(read({ as: 'json', text: '{"name":"a","customer":{"country":"DE"}}' })).toEqual({ ok: true, input: { name: 'a', customer: { country: 'DE' } } })
  })
  test('of an earlier try stands in the fields, or as JSON when they cannot hold it, or as a file when it is long', () => {
    const value = { name: 'Lamp', count: 3, ready: true, tags: ['a', 'b'], customer: { country: 'DE' } }
    const draft = draftOf(FIELDS, value, 'before')
    expect(draft).toEqual(typed({ name: 'Lamp', count: '3', ready: 'true', tags: '["a","b"]', 'customer.country': 'DE' }))
    expect(read(draft)).toEqual({ ok: true, input: value })
    // a value that no field shows, an empty text and a null would be lost without a word
    for (const lost of [{ ...value, more: 1 }, { ...value, name: '' }, { ...value, day: null }, [1]]) expect(draftOf(FIELDS, lost, 'before'), JSON.stringify(lost)).toEqual({ as: 'json', text: JSON.stringify(lost, null, 2) })
    const long = { ...value, name: 'x'.repeat(LONGEST_TYPED) }
    expect(draftOf(FIELDS, long, 'before')).toEqual({ as: 'file', name: 'before', bytes: JSON.stringify(long, null, 2).length, value: long })
    expect(draftOf(FIELDS, undefined, 'before')).toEqual(typed({}))
  })
  test('has null in a field that has to be there, may be null and is empty, and the page says that it can stay empty', () => {
    const text = { type: 'string' } as const
    const country: ObjectData = { type: 'object', properties: { code: text, note: { ...text, nullable: true } }, required: ['code', 'note'] }
    const schema: ObjectData = { type: 'object', properties: { id: text, manager: { ...text, nullable: true }, from: country, to: { ...country, nullable: true }, over: country }, required: ['id', 'manager', 'from', 'to'] }
    const fields = fieldPlaces(schema)
    const given = (all: Record<string, string>) => readInput(schema, fields, typed(all))
    expect(given({ id: 'a', 'from.code': 'DE' })).toEqual({ ok: true, input: { id: 'a', manager: null, from: { code: 'DE', note: null }, to: null } })
    expect(given({ id: 'a', manager: 'Ada', 'from.code': 'DE', 'to.code': 'FR', 'over.code': 'IT' })).toEqual({
      ok: true, input: { id: 'a', manager: 'Ada', from: { code: 'DE', note: null }, to: { code: 'FR', note: null }, over: { code: 'IT', note: null } },
    })
    expect(given({ id: 'a' })).toEqual({ ok: false, fields: new Map([['from.code', { why: 'missing' }]]), other: [] })
    expect(fields.filter(({ id }) => !mayStayEmpty(schema, id)).map(({ id }) => id)).toEqual(['id', 'from.code'])
  })
  test('of an earlier try goes out as it came in, whatever its form is', () => {
    let inFields = 0
    for (let seed = 1; seed <= 3_000; seed++) {
      const random = randomFrom(seed)
      const schema = groupOf(random, 3)
      const value = valueOf(schema, random)
      if (!isValid(schema, value)) continue
      const fields = fieldPlaces(schema)
      const draft = draftOf(fields, value, 'before')
      if (draft.as === 'fields') inFields++
      expect([seed, readInput(schema, fields, draft)]).toEqual([seed, { ok: true, input: value as never }])
      expect([seed, JSON.parse(asJson(fields, draft))]).toEqual([seed, value])
    }
    expect(inFields).toBeGreaterThan(1_500)
    // 1.234 can be two amounts for a person, and the fields say which one it is
    const weight: ObjectData = { type: 'object', properties: { weight: { type: 'string', format: 'decimal' }, note: { type: 'string' } } }
    const again = draftOf(fieldPlaces(weight), { weight: '1.234', note: '1.234' }, 'before')
    expect([again, readInput(weight, fieldPlaces(weight), again)]).toEqual([typed({ weight: '1.2340', note: '1.234' }), { ok: true, input: { weight: '1.2340', note: '1.234' } }])
    // a text of one space is a text, and an empty field would lose it
    expect(draftOf(FIELDS, { name: ' ' }, 'before').as).toBe('json')
  })
  test('goes from the fields to JSON without what does not fit', () => {
    expect(JSON.parse(asJson(FIELDS, typed({ name: 'Lamp', count: 'three', 'customer.country': 'DE' })))).toEqual({ name: 'Lamp', customer: { country: 'DE' } })
    expect(asJson(FIELDS, { as: 'json', text: '{ not yet' })).toBe('{ not yet')
  })
})

describe('the names of steps', () => {
  const inEverything = namesOf(EVERYTHING, { kind: 'workflow', id: 'everything' })
  const named = (key: string, id = key.split('>').at(-1)!.split('/')[0]!) => { const { title, places, again, depth, step } = inEverything({ key, id }); return [title, places.join('.'), again, depth, step?.id ?? null] }
  test('with their item, their round and how often the run came back', () => {
    expect(named('look')).toEqual(['Look', '', 0, 0, 'look'])
    expect(named('every-look/3')).toEqual(['Look', '3', 0, 1, 'every-look'])
    expect(named('again-look/2/back-1')).toEqual(['Look', '2', 1, 1, 'again-look'])
    expect(named('left-look')).toEqual(['Look', '', 0, 1, 'left-look'])
    expect(named('sorry')).toEqual(['Sorry', '', 0, 1, 'sorry'])
    expect(named('failed')).toEqual(['Failed', '', 0, 0, 'failed'])
  })
  test('of a workflow inside of another, and of one inside of that', () => {
    expect(named('more>look')).toEqual(['Look', '', 0, 1, 'look'])
    expect(named('more>more>every-look/2/1')).toEqual(['Look', '2.1', 0, 3, 'every-look'])
  })
  test('a helper stands below the step of its agent', () => {
    expect(named('think/helper/1', 'helper')).toEqual([EVERYTHING.agents.helper!.title, '1', 0, 1, null])
    // its agent had begun anew after an error, in the second round and after the run came back to it
    expect(named('think/attempt-3/helper/2', 'helper')).toEqual([EVERYTHING.agents.helper!.title, '2', 2, 1, null])
    expect(named('more>every-look/2/back-1/attempt-2/helper/1', 'helper')).toEqual([EVERYTHING.agents.helper!.title, '1', 1, 3, null])
    expect(named('think/attempt-2/1', 'attempt-2')).toEqual(['attempt-2', '1', 0, 1, null])
    expect(named('think/attempt-2/3-way/1', '3-way')).toEqual(['3-way', '1', 1, 1, null])
  })
  test('a step that the package does not have any more keeps its id', () => {
    expect(named('was-here/2')).toEqual(['was-here', '2', 0, 0, null])
    expect(named('was-here>look')).toEqual(['look', '', 0, 1, null])
    expect(namesOf(MODEL, { kind: 'workflow', id: 'gone' })({ key: 'constructor', id: 'constructor' })).toEqual({ title: 'constructor', places: [], again: 0, depth: 0, step: null, agent: null })
  })
  test('an agent alone is its own step', () => {
    expect(namesOf(MODEL, { kind: 'agent', id: 'letter-reader' })({ key: 'agent', id: 'letter-reader' })).toEqual({ title: 'Reads the letter of the customer', places: [], again: 0, depth: 0, step: null, agent: 'letter-reader' })
  })
  test('the fields of what a step got and gave are those of the package', () => {
    const steps = Object.fromEntries(MODEL.workflows.refund!.steps.map((one) => [one.id, one]))
    const names = (id: string) => { const { input, output } = fieldsOfStep(MODEL, { step: steps[id]!, agent: null }); return [input.map(({ id }) => id), output.map(({ id }) => id)] }
    expect(names('invoice')).toEqual([['invoiceId'], ['invoiceId', 'customerId', 'amount', 'status']])
    expect(names('decide')).toEqual([['amount', 'status'], ['allowed', 'reason']])
    expect(names('read-letter')).toEqual([['invoiceId', 'letter'], ['amount', 'reason']])
    expect(names('allowed')).toEqual([[], []])
    for (const agent of [null, 'gone', 'constructor']) expect(fieldsOfStep(MODEL, { step: null, agent })).toEqual({ input: [], output: [] })
    // a helper, or an agent that is tried alone
    const { input, output } = fieldsOfStep(MODEL, { step: null, agent: 'letter-reader' })
    expect([input.map(({ id }) => id), output.map(({ id }) => id)]).toEqual(names('read-letter'))
    expect(wordsOfTool(MODEL, { kind: 'action', id: 'gone' })).toEqual({ title: 'gone', input: [], output: [] })
  })
})

test('what stands open on the page, and how long a step took', () => {
  expect(needsSomebody(step({ key: 'a', state: 'waiting', waits: { for: 'time' } }))).toBe(true)
  expect(needsSomebody(step({ key: 'a', state: 'waiting', asks: [approval()] }))).toBe(true)
  expect(needsSomebody(step({ key: 'a', asks: [approval({}, { state: 'given' })] }))).toBe(false)
  expect((['running', 'waiting', 'done', 'failed', 'skipped', 'canceled', 'taken_over'] as const).filter((state) => isOfInterest(step({ key: 'a', state })))).toEqual(['running', 'failed'])
  expect(tookMs({ startedAt: AT, endedAt: LATER }, 0)).toBe(9_500)
  expect(tookMs({ startedAt: AT, endedAt: null }, Date.parse(AT) + 2_000)).toBe(2_000)
  // the clock of this computer is behind that of the Runtime
  expect(tookMs({ startedAt: AT, endedAt: null }, Date.parse(AT) - 2_000)).toBe(0)
  expect(tookMs({ startedAt: null, endedAt: null }, 0)).toBeNull()
})

test('a step that was open when the try was over goes on no more, and nobody is asked there any more', () => {
  const asked = step({ key: 'a', state: 'running', startedAt: AT, endedAt: null, asks: [approval({}, { id: 'one', state: 'given' }), approval({}, { id: 'two' })] })
  const ended = endedWith(asked, LATER)
  expect(ended).toEqual({ ...asked, state: 'canceled', endedAt: LATER, asks: [asked.asks[0]!, { ...asked.asks[1]!, state: 'withdrawn' }] })
  expect([needsSomebody(asked), needsSomebody(ended), isOfInterest(ended)]).toEqual([true, false, false])
  const waits = step({ key: 'b', state: 'waiting', startedAt: AT, endedAt: null, waits: { for: 'time' } })
  expect(endedWith(waits, null)).toEqual({ ...waits, state: 'canceled', endedAt: AT, waits: null })
  for (const state of ['done', 'failed', 'skipped', 'canceled', 'taken_over'] as const) { const one = step({ key: 'c', state }); expect(endedWith(one, LATER)).toBe(one) }
})

describe('a test case of a try', () => {
  const STEPS = [
    step({ key: 'read-letter', kind: 'agent', output: { value: { amount: '1200.00', reason: 'broken' } } }), step({ key: 'invoice', tools: [{ key: 'r', kind: 'read', id: 'get-invoice', input: { value: {} }, state: 'done', output: null, problem: null }] }), step({ key: 'decide', kind: 'rule' }),
    step({ key: 'book', kind: 'action', asks: [approval({}, { state: 'given' })], tools: [{ key: 'b', kind: 'action', id: 'book-refund', input: { value: {} }, state: 'done', output: null, problem: null }] }), step({ key: 'booked', kind: 'end' }),
  ]
  const yes = said(1, { do: 'decide', ask: 'ask-1', answer: 'yes', reason: null })
  const made = (more: Parameters<typeof seen>[0] = {}, title = 'Lamp arrived broken') => testOf(REFUND.package, seen({ try: tried(DONE), steps: STEPS, said: [yes], ...more }), INPUT, title)
  const testIn = ({ text, path }: ReturnType<typeof made>) => { if (!text.ok) throw new Error(text.problem); return readPackage(new Map([...REFUND.package.files, [path, new TextEncoder().encode(text.text)]])) }

  test('has the same input, who answered, the end that was reached and what was done, and the package can read it', () => {
    const one = made()
    expect(one.path).toBe('tests/lamp-arrived-broken.yaml')
    const whole = testIn(one)
    expect(whole.package.model.tests['lamp-arrived-broken']).toEqual({
      id: 'lamp-arrived-broken', title: 'Lamp arrived broken', workflow: 'refund', at: '2027-03-01T08:00:00Z', input: INPUT, answers: [{ step: 'book', by: 'role:finance-lead', answer: 'yes' }],
      expect: { result: 'booked', state: 'done', actions: [{ action: 'book-refund', times: 1 }] },
    })
    expect(one.text.ok && one.text.text).toStartWith('# Made from a try in Studio. Before it can pass, say in "start"')
    expect(one.hasInnerAnswers).toBe(false)
  })
  test('of a no with its reason, an answer to a question, and nothing of what was not taken or only went on', () => {
    const ask = question({}, {}, { id: 'ask-2', role: 'role:finance-lead', state: 'answered' })
    const { answers } = testIn(made({
      try: tried({ ...DONE, state: 'failed' }), steps: [step({ key: 'book', state: 'failed', kind: 'action', asks: [approval({}, { state: 'refused' })] }), step({ key: 'ask-finance', kind: 'ask', asks: [ask] })],
      said: [said(1, { do: 'decide', ask: 'ask-1', answer: 'no', reason: 'Too much' }), said(2, { do: 'answer', ask: 'ask-2', answer: { note: 'old' } }, { problem: 'It does not fit.' }), said(3, { do: 'answer', ask: 'ask-2', answer: { note: 'We call' } }), said(4, { do: 'go_on', step: 'rest' })],
    })).package.model.tests['lamp-arrived-broken']!
    expect(answers).toEqual([{ step: 'book', by: 'role:finance-lead', answer: 'no', reason: 'Too much' }, { step: 'ask-finance', by: 'role:finance-lead', value: { note: 'We call' } }])
  })
  test('has the answers for one step in the order in which a test gives them: all that waited at one time by their place in the list, then the next', () => {
    const at = (second: number) => new Date(Date.parse(AT) + second * 1_000).toISOString()
    /** Asked and answered at these seconds. The number is that of the item and of the round. */
    const asked = (key: string, from: number, to: number | null): Parameters<typeof step>[0] => ({ key, id: 'ask-finance', kind: 'ask', startedAt: at(from), endedAt: to === null ? null : at(to), asks: [question({}, {}, { id: key, role: 'finance-lead', state: 'answered' })] })
    const notes = (...asks: ReturnType<typeof asked>[]) => {
      const inOrder = asks.toSorted((a, b) => (a.endedAt ?? 'Z').localeCompare(b.endedAt ?? 'Z'))
      return testIn(made({ steps: asks.map(step), said: inOrder.map(({ key }, index) => said(index + 1, { do: 'answer', ask: key, answer: { note: key } })) })).package.model.tests['lamp-arrived-broken']!.answers!.map(({ value }) => value!.note)
    }
    // three at once, the third one was answered first, and then the others come one by one
    expect(notes(asked('ask-finance/3', 0, 1), asked('ask-finance/10', 2, 3), asked('ask-finance/2', 0, 4), asked('ask-finance/1', 0, 5))).toEqual(['ask-finance/1', 'ask-finance/2', 'ask-finance/3', 'ask-finance/10'])
    // in a run of its own each
    expect(notes(asked('pay/10>ask-finance', 0, 1), asked('pay/9>ask-finance', 0, 2))).toEqual(['pay/9>ask-finance', 'pay/10>ask-finance'])
    // the first item asks again, which it does in a test only after all items were answered once
    expect(notes(asked('ask-finance/1/1', 0, 1), asked('ask-finance/1/2', 2, 3), asked('ask-finance/2/1', 0, 4), asked('ask-finance/3/1', 0, null))).toEqual(['ask-finance/1/1', 'ask-finance/2/1', 'ask-finance/3/1', 'ask-finance/1/2'])
  })
  test('has both answers of an approval by two people beside each other, and leaves the answers for other steps where they were', () => {
    const books = [1, 2].map((item) => step({ key: `book/${item}`, id: 'book', kind: 'action', asks: [approval({ needed: 2, given: 2 }, { id: `ask-${item}`, state: 'given' })] }))
    const other = step({ key: 'ask-finance', kind: 'ask', asks: [question({}, {}, { id: 'ask-9', role: 'finance-lead', state: 'answered' })] })
    const decide = (number: number, ask: string, answer: 'yes' | 'no') => said(number, { do: 'decide', ask, answer, reason: answer === 'no' ? 'Too much' : null })
    const { answers } = testIn(made({ steps: [...books, other], said: [decide(1, 'ask-2', 'yes'), said(2, { do: 'answer', ask: 'ask-9', answer: { note: 'We call' } }), decide(3, 'ask-1', 'yes'), decide(4, 'ask-2', 'no'), decide(5, 'ask-1', 'yes')] })).package.model.tests['lamp-arrived-broken']!
    expect(answers!.map(({ step, answer }) => [step, answer])).toEqual([['book', 'yes'], ['ask-finance', undefined], ['book', 'yes'], ['book', 'yes'], ['book', 'no']])
  })
  test('of a failed one says so, and an action that was refused was not done', () => {
    const { expect: expected } = testIn(made({ try: tried({ ...DONE, state: 'failed' }), said: [], steps: [step({ key: 'book', state: 'failed', tools: [{ key: 'b', kind: 'action', id: 'book-refund', input: { value: {} }, state: 'refused', output: null, problem: null }] })] })).package.model.tests['lamp-arrived-broken']!
    expect(expected).toEqual({ state: 'failed' })
  })
  test('of an agent alone names the agent', () => {
    const { package: { model } } = testIn(made({ try: tried({ ...DONE, start: { kind: 'agent', id: 'letter-reader' } }), steps: [step({ key: 'agent', id: 'letter-reader', kind: 'agent' })], said: [] }))
    expect(model.tests['lamp-arrived-broken']).toMatchObject({ agent: 'letter-reader', input: INPUT, expect: { state: 'done' } })
  })
  test('gives a file in its input: with the text that the person wrote, because a try takes no file', () => {
    const agent = REFUND.package.model.agents['letter-reader']!
    const takesFile = { ...REFUND.package, model: { ...MODEL, agents: { ...MODEL.agents, 'letter-reader': { ...agent, input: { ...agent.input!, properties: { letter: { type: 'string', format: 'file' } } } } } } } as typeof REFUND.package
    const of = (input: object) => testOf(takesFile, seen({ try: tried({ ...DONE, start: { kind: 'agent', id: 'letter-reader' } }), said: [] }), input, 'A letter')
    expect(testIn(of({ letter: 'The lamp arrived broken.' })).package.model.tests['a-letter']!.input as object).toEqual({ letter: { name: 'letter.txt', text: 'The lamp arrived broken.' } })
    expect(testIn(of({ letter: { name: 'letter.pdf', text: 'Broken.' } })).package.model.tests['a-letter']!.input as object).toEqual({ letter: { name: 'letter.pdf', text: 'Broken.' } })
  })
  test('the end and the answers of a workflow inside do not count as its own without a word', () => {
    const inner = made({ steps: [step({ key: 'pay>book', id: 'book', asks: [approval({}, { state: 'given' })] }), step({ key: 'pay>booked', id: 'booked', kind: 'end' })] })
    expect(inner.hasInnerAnswers).toBe(true)
    expect(testIn(inner).package.model.tests['lamp-arrived-broken']!.expect).toEqual({ state: 'done' })
  })
  test('an answer for a helper names the step of the agent that asked it, also inside of another workflow', () => {
    // the entry of a helper has the id of its agent, and a test knows only steps
    const helped = (key: string) => made({ steps: [step({ key: key.split('/')[0]!, kind: 'agent' }), step({ key, id: 'refund-clerk', kind: 'agent', asks: [approval({}, { state: 'given' })] })] })
    for (const [key, name, isInner] of [['read-letter/refund-clerk/2', 'read-letter', false], ['pay>read-letter/refund-clerk/1', 'read-letter', true], ['pay/2>read-letter/3/refund-clerk/1/back-1', 'read-letter', true]] as const) {
      const one = helped(key)
      expect(testIn(one).package.model.tests['lamp-arrived-broken']!.answers).toEqual([{ step: name, by: 'role:finance-lead', answer: 'yes' }])
      expect(one.hasInnerAnswers).toBe(isInner)
    }
  })
  test('gets a name that is free and that a file can have', () => {
    const taken = new Set(['small-refund', 'small-refund-2'])
    const id = (title: string) => idFrom(title, (one) => taken.has(one))
    expect(id('Small refund')).toBe('small-refund-3')
    expect(id('  Rückzahlung: 5 % / Café  ')).toBe('ruckzahlung-5-cafe')
    expect(id('返金')).toBe('try')
    expect(id('../../etc/passwd')).toBe('etc-passwd')
    expect(id('a'.repeat(200))).toHaveLength(50)
    expect(made({}, 'A small refund is booked: "yes"\n# no').path).toBe('tests/a-small-refund-is-booked-yes-no.yaml')
    expect(testIn(made({}, 'A "quoted" title: # &x')).package.model.tests['a-quoted-title-x']!.title).toBe('A "quoted" title: # &x')
  })
  test('only a run that came to an end of its own can be one', () => {
    expect((['waiting', 'running', 'done', 'failed', 'overdue', 'canceled', 'stopped', 'not_run'] as const).filter((state) => canBeTest({ state }))).toEqual(['done', 'failed', 'overdue'])
  })
})
