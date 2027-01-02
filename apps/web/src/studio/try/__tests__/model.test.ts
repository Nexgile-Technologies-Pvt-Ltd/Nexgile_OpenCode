/** What the page of a try works out by itself (STU-10): the address, what can be tried and where, the input, the names of steps, and the test made of a try. */
import { describe, expect, test } from 'bun:test'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { readPackage } from '@nexgile/agent-spec/files'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { inputOfStep } from '@nexgile/agent-spec/step-shapes'
import type { TryAsk } from '@nexgile/agent-spec/studio-link'
import { groupOf, isValid, randomFrom, valueOf } from '@nexgile/agent-spec/testing'
import { studioProjectPath } from '../../paths'
import { canBeTest, handedInOf, idFrom, testOf } from '../as-test'
import type { StudioTryFile } from '@nexgile/platform-client'
import type { GivenFile } from '../../given/given'
import { asJson, draftOf, filesInField, isKeptInput, LONGEST_TYPED, mayStayEmpty, readInput, textInField, withFilesIn, withTyped, type InputDraft } from '../input'
import { packageOfLink, placeOf, queryOf, queryOfStart, startOf } from '../place'
import { areasFor, stepToBeginAt, testsLike, thingOf, thingsOf } from '../start'
import { fieldsOfStep, endedWith, isOfInterest, namesOf, needsSomebody, tookMs, wordsOfTool } from '../steps'
import { approval, area, AT, DONE, EVERYTHING, INPUT, LATER, MODEL, OTHER, ours, question, REFUND, runtime, said, seen, START, step, tried, TRY } from './made-up'

const NONE = { open: null, again: null, step: null, chat: null }
describe('the address', () => {
  test('names the open try, or the one before the next with the step at which that begins', () => {
    expect(placeOf('')).toEqual(NONE)
    expect(placeOf(`?open=${TRY.toUpperCase()}`)).toEqual({ ...NONE, open: TRY })
    expect(placeOf(`?again=${TRY}&step=decide`)).toEqual({ ...NONE, again: TRY, step: 'decide' })
    // an open try wins, and a step belongs to a try before it
    expect(placeOf(`?open=${TRY}&again=${OTHER}&step=decide`)).toEqual({ ...NONE, open: TRY })
    expect(placeOf('?step=decide')).toEqual(NONE)
  })
  test('what somebody typed wrong is left out', () => {
    for (const wrong of ['?open=1', '?open=../../x', `?open=${TRY}x`, '?again=']) expect(placeOf(wrong), wrong).toEqual(NONE)
    for (const step of ['pay>look', 'look/2', '<b>', 'x'.repeat(101)]) expect(placeOf(`?again=${TRY}&step=${encodeURIComponent(step)}`), step).toEqual({ ...NONE, again: TRY })
  })
  test('names a conversation, or the start of one, and then nothing else', () => {
    expect(placeOf(`?chat=${TRY}`)).toEqual({ ...NONE, chat: TRY })
    expect(placeOf(`?chat=new&open=${TRY}&again=${OTHER}&step=decide`)).toEqual({ ...NONE, chat: 'new' })
    for (const wrong of ['?chat=', '?chat=NEW', '?chat=1', `?chat=${TRY}x`]) expect(placeOf(wrong), wrong).toEqual(NONE)
  })
  test('comes back as it was', () => {
    for (const place of [{ ...NONE, open: TRY }, { ...NONE, again: TRY, step: 'decide' }, NONE, { ...NONE, chat: TRY }, { ...NONE, chat: 'new' }]) {
      const path = studioProjectPath('acme-dev', TRY, 'try', queryOf(place))
      expect(placeOf(path.includes('?') ? path.slice(path.indexOf('?')) : '')).toEqual(place)
    }
  })
})

describe('the start that a link of a Runtime gives (MDL-4)', () => {
  const ASKED = { agent: 'refunds', runtime: TRY, area: 'try-out', models: ['main', 'try-medium'] }
  const search = (over: Partial<Record<'agent' | 'runtime' | 'area' | 'models', string>> = {}) => `?${new URLSearchParams({ ...queryOfStart(ASKED), ...over }).toString()}`
  test('names the agent, the Runtime, the area and the models by their roles, each once', () => {
    expect(startOf(search())).toEqual(ASKED)
    expect(startOf(search({ models: 'main,main,small', runtime: TRY.toUpperCase() }))).toEqual({ ...ASKED, models: ['main', 'small'] })
    // the page of a new conversation reads the same address
    expect(placeOf(search())).toEqual({ ...NONE, chat: 'new' })
  })
  test('is none when a part is missing, or is not what a Runtime writes', () => {
    expect(startOf('')).toBeNull()
    expect(startOf('?chat=new')).toBeNull()
    for (const over of [{ agent: '' }, { area: '' }, { models: '' }, { models: 'main,' }, { runtime: 'plant' }, { agent: '<b>' }, { area: '../x' }, { models: 'main,a b' }, { agent: 'x'.repeat(101) }]) expect(startOf(search(over)), JSON.stringify(over)).toBeNull()
  })
  test('of a link names the Runtime and the package, and nothing when one of them cannot be', () => {
    expect(packageOfLink(`?runtime=${TRY.toUpperCase()}&package=helpdesk&more=1`)).toEqual({ runtime: TRY, package: 'helpdesk' })
    for (const wrong of ['', `?runtime=${TRY}`, '?package=helpdesk', '?runtime=plant&package=helpdesk', `?runtime=${TRY}&package=`, `?runtime=${TRY}&package=Help`, `?runtime=${TRY}&package=%3Cb%3E`, `?runtime=${TRY}&package=${'a'.repeat(101)}`]) expect(packageOfLink(wrong), wrong).toBeNull()
  })
})

describe('what can be tried, and where', () => {
  test('the tests that begin with the same, and no conversation', () => {
    const [one] = Object.values(MODEL.tests).filter(({ workflow }) => workflow === 'refund')
    const talk = { ...one!, id: 'talks', workflow: undefined, agent: 'letter-reader', input: {}, talk: [{ says: 'Hello' }] } as unknown as typeof one
    const alone = { ...one!, id: 'alone', workflow: undefined, agent: 'letter-reader', input: { letter: 'It broke.' } } as unknown as typeof one
    const nothing = { ...one!, id: 'nothing', workflow: undefined, agent: 'letter-reader', input: {} } as unknown as typeof one
    const model = { ...MODEL, tests: { ...MODEL.tests, talks: talk!, alone: alone!, nothing: nothing! } }
    const like = testsLike(model, { kind: 'workflow', id: 'refund' })
    expect(like.length).toBeGreaterThan(1)
    expect(like.every(({ workflow }) => workflow === 'refund')).toBe(true)
    expect(testsLike(model, { kind: 'agent', id: 'letter-reader' }).map(({ id }) => id)).toContain('alone')
    for (const id of ['talks', 'nothing']) expect(testsLike(model, { kind: 'agent', id: 'letter-reader' }).map((test) => test.id)).not.toContain(id)
    expect(testsLike(model, { kind: 'step', id: 'refund' }), 'no test tests a step alone').toEqual([])
    // each of them can be started as it is
    for (const { id, input } of like) {
      const schema = MODEL.workflows.refund!.input
      expect(readInput(schema, fieldPlaces(schema), draftOf(schema, fieldPlaces(schema), input, '')).ok, id).toBe(true)
    }
  })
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
    expect(Object.fromEntries(['think', 'look', 'judge', 'close', 'more', 'ask', 'fork', 'both', 'every', 'again', 'rest', 'compute', 'better', 'shared', 'over'].map((id) => [id, formOf(id)]))).toEqual({
      think: Object.keys(EVERYTHING.agents.helper!.input?.properties ?? {}), look: ['orderId'], judge: ['country', 'amount', 'days'], close: ['orderId', 'amount'], more: ['orderId'],
      ask: null, fork: null, both: null, every: null, again: null, rest: null, compute: null, over: null,
      // their agent gets what stands in `with`, as that of a step `agent` does
      better: ['orderId', 'photo'], shared: ['orderId', 'photo'],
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
  test('a Runtime of another unit is no place for this project, and says why', () => {
    const [ours_, theirs] = [runtime(), runtime({ name: 'Asia' })]
    const { ready, notReady } = areasFor({ ours: ours(), runtimes: [theirs, ours_] }, (one) => one === theirs)
    expect(ready.map(({ runtime }) => runtime)).toEqual(['Berlin', 'Test Runtime'])
    expect(notReady.map(({ runtime, why }) => [runtime.name, why])).toEqual([['Asia', 'other_unit']])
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
      ok: true, input: { name: 'Lamp', count: 3, price: '12.50', day: '2027-02-15', ready: false, tags: ['a'], customer: { country: 'DE' } }, files: [],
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
    // each digit of a long number comes along, so that the run is about the order that somebody meant
    const order: ObjectData = { type: 'object', properties: { order: { type: 'string' }, pieces: { type: 'integer' } }, required: [] }
    expect(readInput(order, fieldPlaces(order), { as: 'json', text: '{"order":1234567890123456789}' })).toMatchObject({ ok: true, input: { order: '1234567890123456789' } })
    expect(readInput(order, fieldPlaces(order), { as: 'json', text: '{"pieces":1234567890123456789}' })).toMatchObject({ ok: false, other: [{ text: expect.stringContaining('not 1234567890123456789') }] })
    expect(read({ as: 'json', text: '{"name":"a","customer":{"country":"DE"}}' })).toEqual({ ok: true, input: { name: 'a', customer: { country: 'DE' } }, files: [] })
  })
  test('of an earlier try stands in the fields, or as JSON when they cannot hold it, or as a file when it is long', () => {
    const value = { name: 'Lamp', count: 3, ready: true, tags: ['a', 'b'], customer: { country: 'DE' } }
    const draft = draftOf(FORM, FIELDS, value, 'before')
    expect(draft).toEqual(typed({ name: 'Lamp', count: '3', ready: 'true', tags: '["a","b"]', 'customer.country': 'DE' }))
    expect(read(draft)).toEqual({ ok: true, input: value, files: [] })
    // a value that no field shows, an empty text and a null would be lost without a word
    for (const lost of [{ ...value, more: 1 }, { ...value, name: '' }, { ...value, day: null }, [1]]) expect(draftOf(FORM, FIELDS, lost, 'before'), JSON.stringify(lost)).toEqual({ as: 'json', text: JSON.stringify(lost, null, 2) })
    const long = { ...value, name: 'x'.repeat(LONGEST_TYPED) }
    expect(draftOf(FORM, FIELDS, long, 'before')).toEqual({ as: 'file', name: 'before', bytes: JSON.stringify(long, null, 2).length, value: long })
    expect(draftOf(FORM, FIELDS, undefined, 'before')).toEqual(typed({}))
  })
  test('has null in a field that has to be there, may be null and is empty, and the page says that it can stay empty', () => {
    const text = { type: 'string' } as const
    const country: ObjectData = { type: 'object', properties: { code: text, note: { ...text, nullable: true } }, required: ['code', 'note'] }
    const schema: ObjectData = { type: 'object', properties: { id: text, manager: { ...text, nullable: true }, from: country, to: { ...country, nullable: true }, over: country }, required: ['id', 'manager', 'from', 'to'] }
    const fields = fieldPlaces(schema)
    const given = (all: Record<string, string>) => readInput(schema, fields, typed(all))
    expect(given({ id: 'a', 'from.code': 'DE' })).toEqual({ ok: true, input: { id: 'a', manager: null, from: { code: 'DE', note: null }, to: null }, files: [] })
    expect(given({ id: 'a', manager: 'Ada', 'from.code': 'DE', 'to.code': 'FR', 'over.code': 'IT' })).toEqual({
      ok: true, input: { id: 'a', manager: 'Ada', from: { code: 'DE', note: null }, to: { code: 'FR', note: null }, over: { code: 'IT', note: null } }, files: [],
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
      const draft = draftOf(schema, fields, value, 'before')
      if (draft.as === 'fields') inFields++
      expect([seed, readInput(schema, fields, draft)]).toEqual([seed, { ok: true, input: value as never, files: [] }])
      expect([seed, JSON.parse(asJson(schema, fields, draft))]).toEqual([seed, value])
    }
    expect(inFields).toBeGreaterThan(1_500)
    // 1.234 can be two amounts for a person, and the fields say which one it is
    const weight: ObjectData = { type: 'object', properties: { weight: { type: 'string', format: 'decimal' }, note: { type: 'string' } } }
    const again = draftOf(weight, fieldPlaces(weight), { weight: '1.234', note: '1.234' }, 'before')
    expect([again, readInput(weight, fieldPlaces(weight), again)]).toEqual([typed({ weight: '1.2340', note: '1.234' }), { ok: true, input: { weight: '1.2340', note: '1.234' }, files: [] }])
    // a text of one space is a text, and an empty field would lose it
    expect(draftOf(FORM, FIELDS, { name: ' ' }, 'before').as).toBe('json')
  })
  test('goes from the fields to JSON without what does not fit', () => {
    expect(JSON.parse(asJson(FORM, FIELDS, typed({ name: 'Lamp', count: 'three', 'customer.country': 'DE' })))).toEqual({ name: 'Lamp', customer: { country: 'DE' } })
    expect(asJson(FORM, FIELDS, { as: 'json', text: '{ not yet' })).toBe('{ not yet')
    expect(JSON.parse(asJson(FORM, FIELDS, { as: 'file', name: 'before', bytes: 9, value: { name: 'Lamp' } }))).toEqual({ name: 'Lamp' })
  })
})

describe('an input with files', () => {
  const file = (more: object = {}) => ({ type: 'string', format: 'file', ...more }) as const
  const schema = {
    type: 'object', properties: { subject: { type: 'string' }, letter: file({ types: ['application/pdf', 'text/*'], max_bytes: 1_000 }), order: { type: 'object', properties: { photos: { type: 'array', items: file({ types: ['image/*'] }), maxItems: 2 } } } }, required: ['letter'],
  } as unknown as ObjectData
  const fields = fieldPlaces(schema)
  const KEPT = { id: OTHER, name: 'letter.pdf', type: 'application/pdf', bytes: 900, addedAt: AT, addedBy: null, goneAt: LATER }
  const here = { kept: [KEPT] }
  const draft = (files: Record<string, readonly GivenFile[]>, typed: Record<string, string> = {}): InputDraft => ({ as: 'fields', typed, files })
  const wrongIn = (given: ReturnType<typeof readInput>) => (given.ok ? null : [Object.fromEntries([...given.fields].map(([id, wrong]) => [id, 'file' in wrong ? ('why' in wrong.file ? wrong.file.why : wrong.file) : wrong])), given.other])

  test('goes as the values and the files beside them, each at its place', () => {
    expect(readInput(schema, fields, draft({ letter: [{ name: 'letter.pdf', file: OTHER }], 'order.photos': [{ name: 'a.jpg' }, { name: 'b.png' }] }, { subject: 'Broken' }), here)).toEqual({
      ok: true, input: { subject: 'Broken', order: { photos: [] } }, files: [{ path: ['letter'], name: 'letter.pdf', file: OTHER }, { path: ['order', 'photos', 0], name: 'a.jpg' }, { path: ['order', 'photos', 1], name: 'b.png' }],
    })
  })
  test('says at its field what is wrong: none, too many, another kind, and one that is gone', () => {
    expect(wrongIn(readInput(schema, fields, draft({}), here))).toEqual([{ letter: { why: 'missing' } }, []])
    expect(wrongIn(readInput(schema, fields, draft({ letter: [{ name: 'a.zip' }], 'order.photos': [{ name: 'a.jpg' }, { name: 'b.jpg' }, { name: 'c.jpg' }] }), here))).toEqual([{ letter: 'kind', 'order.photos': { text: expect.stringMatching(/2/) } }, []])
    expect(wrongIn(readInput(schema, fields, draft({ letter: [{ name: 'letter.pdf', file: TRY }] }), here))).toEqual([{ letter: 'gone' }, []])
    // the service still says so when nobody knows the list
    expect(readInput(schema, fields, draft({ letter: [{ name: 'letter.pdf', file: TRY }] }), { kept: null }).ok).toBe(true)
  })
  test('of JSON: a file is its name and its text, a text alone is a file, and what is wrong names its place', () => {
    const of = (value: object) => readInput(schema, fields, { as: 'json', text: JSON.stringify(value) }, here)
    expect(of({ letter: { name: 'a.pdf', text: 'Broken.' } })).toEqual({ ok: true, input: {}, files: [{ path: ['letter'], name: 'a.pdf', text: 'Broken.' }] })
    expect(of({ letter: 'Broken.' })).toEqual({ ok: true, input: {}, files: [{ path: ['letter'], name: 'letter.txt', text: 'Broken.' }] })
    expect(wrongIn(of({ letter: 7 }))).toEqual([{}, [{ text: expect.stringMatching(/^letter: /) }]])
    expect(of({ letter: { name: 'a.zip' } })).toMatchObject({ ok: false, other: [{ file: { why: 'kind', name: 'a.zip' } }] })
  })
  test('in an area that takes none is its text, as before', () => {
    expect(readInput(schema, fields, draft({ letter: [{ name: 'a.pdf', text: 'Broken.' }] }), 'texts')).toEqual({ ok: true, input: { letter: 'Broken.' }, files: [] })
    expect(readInput(schema, fields, typed({ letter: 'Broken.' }), 'texts')).toEqual({ ok: true, input: { letter: 'Broken.' }, files: [] })
    // only its name is known here
    expect(wrongIn(readInput(schema, fields, draft({ letter: [{ name: 'letter.pdf', file: OTHER }] }), 'texts'))).toEqual([{ letter: { why: 'missing' } }, []])
    const asFile: InputDraft = { as: 'json', text: '{ "letter": { "name": "a.pdf", "text": "Broken." } }' }
    expect(readInput(schema, fields, asFile, 'texts')).toEqual({ ok: true, input: { letter: 'Broken.' }, files: [] })
    expect(readInput(schema, fields, asFile).ok).toBe(false)
    // the switch is off: a field for a file is one for a text
    expect(readInput(schema, fields, typed({ letter: 'Broken.' }))).toEqual({ ok: true, input: { letter: 'Broken.' }, files: [] })
  })
  test('the text of another area becomes a file, and the file its text, without a word lost', () => {
    const text = typed({ letter: 'Broken.' }) as Extract<InputDraft, { as: 'fields' }>
    expect(filesInField(text, 'letter')).toEqual([{ name: 'letter.txt', text: 'Broken.' }])
    expect(readInput(schema, fields, text, here)).toEqual({ ok: true, input: {}, files: [{ path: ['letter'], name: 'letter.txt', text: 'Broken.' }] })
    const file = withFilesIn(text, 'letter', [{ name: 'a.pdf', text: 'Broken lamp.' }]) as typeof text
    expect([textInField(file, 'letter'), textInField(withTyped(file, 'letter', 'New.') as typeof text, 'letter'), filesInField(withTyped(file, 'letter', 'New.') as typeof text, 'letter')]).toEqual(['Broken lamp.', 'New.', [{ name: 'letter.txt', text: 'New.' }]])
    expect(filesInField(withFilesIn(file, 'letter', []) as typeof text, 'letter')).toEqual([])
  })
  test('of an earlier try stands in its fields again, also a long one, and as JSON when something else does not fit', () => {
    const one = { name: 'a.pdf', text: 'Broken.' }
    const long = { ...one, text: 'x'.repeat(LONGEST_TYPED) }
    expect(draftOf(schema, fields, { subject: 'Broken', letter: long }, 'before')).toEqual(draft({ letter: [long] }, { subject: 'Broken' }))
    // without the file, the rest is as long as a page can hold, or one letter longer
    const subject = 'x'.repeat(LONGEST_TYPED - JSON.stringify({ subject: '' }).length)
    expect([subject, `${subject}x`].map((words) => draftOf(schema, fields, { subject: words, letter: one }, 'before').as)).toEqual(['fields', 'file'])
    // what looks like a file in a field for a text is none
    expect(draftOf(schema, fields, { subject: { name: 'a.pdf' }, letter: one }, 'before').as).toBe('json')
    const value = { subject: 'Broken', letter: one, order: { photos: [{ name: 'a.jpg', file: OTHER }] } }
    const again = draftOf(schema, fields, value, 'before')
    expect(again).toEqual(draft({ letter: [one], 'order.photos': [{ name: 'a.jpg', file: OTHER }] }, { subject: 'Broken' }))
    expect(readInput(schema, fields, again, { kept: null })).toMatchObject({ ok: true, input: { subject: 'Broken' }, files: [{ path: ['letter'] }, { path: ['order', 'photos', 0], file: OTHER }] })
    expect(JSON.parse(asJson(schema, fields, again, here))).toEqual(value)
    expect(draftOf(schema, fields, { letter: { name: 'a.pdf' }, more: 1 }, 'before')).toEqual({ as: 'json', text: JSON.stringify({ letter: { name: 'a.pdf' }, more: 1 }, null, 2) })
  })
  test('that nobody has sent yet is taken back only when it is one', () => {
    expect([draft({ letter: [{ name: 'a.pdf' }] }), typed({ a: 'b' }), { as: 'json', text: '{' }].map(isKeptInput)).toEqual([true, true, true])
    for (const odd of [{ as: 'fields', typed: {}, files: [] }, { as: 'fields', typed: {}, files: { letter: 'a' } }, { as: 'fields', typed: {}, files: { letter: [{ name: 1 }] } }, { as: 'fields', typed: { a: 1 } }]) expect(isKeptInput(odd), JSON.stringify(odd)).toBe(false)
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
    const inEverything = (id: string) => fieldsOfStep(EVERYTHING, { step: EVERYTHING.workflows.everything!.steps.find((one) => one.id === id)!, agent: null }).output.map(({ id }) => id).filter((id) => !/^(best|result)\.(?!text$)/.test(id))
    // what the step gives, and not what its agent answers each time
    expect(inEverything('better')).toEqual(['best.text', 'score', 'most', 'stopped', 'answers'])
    expect(inEverything('shared')).toEqual(['result.text', 'complete', 'missing', 'stopped', 'rounds', 'jobs'])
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
  const made = (more: Parameters<typeof seen>[0] = {}, title = 'Lamp arrived broken') => testOf(REFUND.package, seen({ try: tried(DONE), steps: STEPS, said: [yes], ...more }), { input: INPUT, files: [] }, title, () => null)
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
    expect(one.hasInnerSteps).toBe(false)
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
    // one that is asked in the moment in which the first one was answered did not wait beside it
    expect(notes(asked('ask-finance/2', 0, 1), asked('ask-finance/1', 1, 2))).toEqual(['ask-finance/2', 'ask-finance/1'])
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
  test('says of everybody who was asked in vain that nobody answers, at the place where the time for it was over', () => {
    const at = (second: number) => new Date(Date.parse(AT) + second * 1_000).toISOString()
    const asked = (key: string, id: string, from: number, to: number | null, state: TryAsk['state']): Parameters<typeof step>[0] => ({ key, id, kind: 'ask', startedAt: at(from), endedAt: to === null ? null : at(to), asks: [question({}, {}, { id: key, role: 'finance-lead', state })] })
    const answersIn = (state: 'done' | 'failed' | 'overdue', asks: ReturnType<typeof asked>[], words: ReturnType<typeof said>[] = []) =>
      testIn(made({ try: tried({ ...DONE, state }), steps: asks.map(step), said: words })).package.model.tests['lamp-arrived-broken']!.answers?.map((one) => `${one.step} ${one.by} ${one.answer ?? String(one.value!.note)}`)
    const says = (ask: string) => said(1, { do: 'answer', ask, answer: { note: ask } })

    expect(answersIn('failed', [asked('ask-finance', 'ask-finance', 0, 3, 'over')])).toEqual(['ask-finance role:finance-lead none'])
    // one after the other, and beside each other in the order of the list
    expect(answersIn('done', [asked('ask-finance/1', 'ask-finance', 0, 3, 'over'), asked('ask-finance/2', 'ask-finance', 3, 4, 'answered')], [says('ask-finance/2')])).toEqual(['ask-finance role:finance-lead none', 'ask-finance role:finance-lead ask-finance/2'])
    expect(answersIn('done', [asked('ask-finance/1', 'ask-finance', 0, 2, 'answered'), asked('ask-finance/2', 'ask-finance', 0, 1, 'over')], [says('ask-finance/1')])).toEqual(['ask-finance role:finance-lead ask-finance/1', 'ask-finance role:finance-lead none'])
    // the time of the run was over first, or somebody else has ended it
    expect(answersIn('overdue', [asked('ask-finance', 'ask-finance', 0, null, 'withdrawn')])).toEqual(['ask-finance role:finance-lead none'])
    expect(answersIn('failed', [asked('book', 'book', 0, 2, 'answered'), asked('ask-finance', 'ask-finance', 1, null, 'withdrawn')], [says('book')])).toEqual(['book role:finance-lead book', 'ask-finance role:finance-lead none'])
    const inner = (code: string): Parameters<typeof step>[0] => ({ key: 'pay/1', id: 'pay', kind: 'workflow', state: 'failed', endedAt: at(9), problem: { code, message: 'It ended.' } })
    const asking = asked('pay/1>ask-finance', 'ask-finance', 0, null, 'withdrawn')
    expect([answersIn('done', [inner('run_overdue'), asking]), answersIn('done', [inner('run_failed'), asking]), answersIn('done', [inner('run_overdue'), { ...asking, key: 'pay/10>ask-finance' }])]).toEqual([['ask-finance role:finance-lead none'], undefined, undefined])
    // taken back before the run stood still
    expect(answersIn('failed', [asked('book', 'book', 0, 1, 'answered'), asked('ask-finance', 'ask-finance', 1, null, 'withdrawn')], [says('book')])).toEqual(['book role:finance-lead book'])
    expect(answersIn('failed', [asked('ask-finance', 'ask-finance', 1, null, 'withdrawn')])).toBeUndefined()
  })
  test('has the yes of the first of two people, and that the second one said nothing', () => {
    const both = (given: number, state: TryAsk['state']) => testIn(made({ try: tried({ ...DONE, state: 'overdue' }), steps: [step({ key: 'book', kind: 'action', asks: [approval({ needed: 2, given }, { state })] })] })).package.model.tests['lamp-arrived-broken']!.answers!.map(({ answer }) => answer)
    expect(both(1, 'over')).toEqual(['yes', 'none'])
    expect(both(1, 'withdrawn')).toEqual(['yes', 'none'])
    // both had said yes when the time of the run was over
    expect(both(2, 'withdrawn')).toEqual(['yes'])
  })
  test('of a failed one says so, and an action that was refused was not done', () => {
    const { expect: expected } = testIn(made({ try: tried({ ...DONE, state: 'failed' }), said: [], steps: [step({ key: 'book', state: 'failed', tools: [{ key: 'b', kind: 'action', id: 'book-refund', input: { value: {} }, state: 'refused', output: null, problem: null }] })] })).package.model.tests['lamp-arrived-broken']!
    expect(expected).toEqual({ state: 'failed' })
  })
  test('of an agent alone names the agent', () => {
    const { package: { model } } = testIn(made({ try: tried({ ...DONE, start: { kind: 'agent', id: 'letter-reader' } }), steps: [step({ key: 'agent', id: 'letter-reader', kind: 'agent' })], said: [] }))
    expect(model.tests['lamp-arrived-broken']).toMatchObject({ agent: 'letter-reader', input: INPUT, expect: { state: 'done' } })
  })
  test('gives a file in its input: with the text that the person wrote, because the area took no file', () => {
    const agent = REFUND.package.model.agents['letter-reader']!
    const takesFile = { ...REFUND.package, model: { ...MODEL, agents: { ...MODEL.agents, 'letter-reader': { ...agent, input: { ...agent.input!, properties: { letter: { type: 'string', format: 'file' } } } } } } } as typeof REFUND.package
    const of = (input: object) => testOf(takesFile, seen({ try: tried({ ...DONE, start: { kind: 'agent', id: 'letter-reader' } }), said: [] }), { input, files: [] }, 'A letter', () => null)
    expect(testIn(of({ letter: 'The lamp arrived broken.' })).package.model.tests['a-letter']!.input as object).toEqual({ letter: { name: 'letter.txt', text: 'The lamp arrived broken.' } })
    expect(testIn(of({ letter: { name: 'letter.pdf', text: 'Broken.' } })).package.model.tests['a-letter']!.input as object).toEqual({ letter: { name: 'letter.pdf', text: 'Broken.' } })
  })
  test('with files: a made-up one as it is, one that was handed in as somebody says, and out of nothing when nobody did', () => {
    const agent = MODEL.agents['letter-reader']!
    const file = { type: 'string', format: 'file' } as const
    const pack = { ...REFUND.package, model: { ...MODEL, agents: { ...MODEL.agents, 'letter-reader': { ...agent, input: { type: 'object', properties: { letter: file, photos: { type: 'array', items: file } } } } } } } as unknown as typeof REFUND.package
    const files = [{ path: ['letter'], name: 'letter.pdf', text: 'The lamp arrived broken.' }, { path: ['photos', 0], name: 'real.jpg', file: OTHER }, { path: ['photos', 1], name: 'b.jpg' }]
    const all = seen({ try: tried({ ...DONE, start: { kind: 'agent', id: 'letter-reader' } }), said: [] })
    const inputOf = (kept: Parameters<typeof testOf>[4]) => testIn(testOf(pack, all, { input: { photos: [] }, files }, 'A letter', kept)).package.model.tests['a-letter']!.input as object
    expect(inputOf(() => null)).toEqual({ letter: { name: 'letter.pdf', text: 'The lamp arrived broken.' }, photos: [{ name: 'b.jpg' }] })
    expect(inputOf((id) => (id === OTHER ? { name: 'real.jpg' } : null))).toEqual({ letter: { name: 'letter.pdf', text: 'The lamp arrived broken.' }, photos: [{ name: 'real.jpg' }, { name: 'b.jpg' }] })
    // nothing of the file stands in the package that nobody took in
    const { text } = testOf(pack, all, { input: { photos: [] }, files }, 'A letter', () => null)
    expect(text.ok && text.text).not.toMatch(/real|0000-0000/)
  })
  test('with the file of an answer, and each handed-in file is asked about once', () => {
    const ask = question({}, {}, { id: 'ask-2', role: 'role:finance-lead', state: 'answered' })
    const files = [{ path: ['proof'], name: 'proof.pdf', file: OTHER }]
    // what the service says about a file: which one of Studio it is
    const gave = (number: number, answer: Record<string, string>, files: StudioTryFile[], more: object = {}) => ({ ...said(number, { do: 'answer', ask: 'ask-2', answer }, more), what: { do: 'answer', ask: 'ask-2', answer, files } as const })
    const all = seen({ try: tried(DONE), steps: [step({ key: 'ask-finance', kind: 'ask', asks: [ask] })], said: [gave(1, { note: 'We call' }, files), gave(2, {}, [{ path: ['proof'], name: 'no.pdf', file: TRY }], { problem: 'It does not fit.' })] })
    expect(handedInOf(all, [{ path: ['a'], name: 'proof.pdf', file: OTHER }, { path: ['b'], name: 'made.pdf', text: 'x' }])).toEqual([{ id: OTHER, name: 'proof.pdf' }])
    const answers = (kept: Parameters<typeof testOf>[4]) => { const { text } = testOf(REFUND.package, all, { input: INPUT, files: [] }, 'Paid later', kept); return text.ok ? text.text : text.problem }
    expect(answers(() => null)).not.toContain('proof')
    expect(answers(() => ({ name: 'proof.pdf', text: 'Paid.' }))).toMatch(/proof:\s*\{?\s*name: proof\.pdf,?\s*text: Paid\./)
    expect(answers(() => ({ name: 'proof.pdf' }))).toMatch(/proof:\s*\{?\s*name: proof\.pdf\s*(?!.*text:)/)
  })
  describe('for whose steps events came', () => {
    const at = (second: number) => new Date(Date.parse(AT) + second * 1_000).toISOString()
    const file = { type: 'string', format: 'file' }
    const wait = { id: 'came', title: 'It came', kind: 'wait', event: 'parcel-came', key: '${item}', deadline: '3d', output: { type: 'object', properties: { weight: { type: 'integer' }, slip: file } } }
    const steps = [
      { id: 'parcels', title: 'Each', kind: 'each', items: '${input.parcels}', at_once: 2, max: 5, steps: [{ id: 'note', title: 'Note', kind: 'ask' }, wait] },
      { id: 'told', title: 'Told', kind: 'wait', event: 'told', key: 'a', deadline: '1d' }, { id: 'rest', title: 'Rest', kind: 'wait', for: '2d' }, { id: 'pay', title: 'Pay', kind: 'workflow', workflow: 'inner' },
    ]
    const pack = { ...REFUND.package, model: { ...MODEL, workflows: { refund: { ...MODEL.workflows.refund!, steps }, inner: { ...MODEL.workflows.refund!, id: 'inner', steps: [{ ...wait, id: 'paid' }] } } } } as unknown as typeof REFUND.package
    const waited = (key: string, id: string, from: number, to: number | null, more: object = {}) => step({ key, id, kind: 'wait', startedAt: at(from), endedAt: to === null ? null : at(to), ...more })
    const goOn = (number: number, key: string, brings?: Record<string, unknown>, files?: StudioTryFile[], problem: string | null = null) => ({ ...said(number, { do: 'go_on', step: key }, { problem }), what: { do: 'go_on', step: key, ...(brings && { brings }), ...(files && { files }) } as const })
    const of = (all: ReturnType<typeof waited>[], words: ReturnType<typeof goOn>[], kept: Parameters<typeof testOf>[4] = () => null) => testOf(pack, seen({ try: tried(DONE), steps: all, said: words }), { input: INPUT, files: [] }, 'Parcels', kept)
    const events = (...asked: Parameters<typeof of>) => testIn(of(...asked)).package.model.tests.parcels!.events

    test('has what the person let them bring, in the order of the list, and nothing of a time', () => {
      const all = [waited('came/2', 'came', 0, 1), waited('came/1', 'came', 0, 2), waited('told', 'told', 3, 4), waited('rest', 'rest', 4, 5)]
      const words = [goOn(1, 'came/2', { weight: 'x' }, undefined, 'It does not fit.'), goOn(2, 'came/2', { weight: 2 }), goOn(3, 'came/1', { weight: 1 }), goOn(4, 'told'), goOn(5, 'rest')]
      expect(events(all, words)).toEqual([{ step: 'came', brings: { weight: 1 } }, { step: 'came', brings: { weight: 2 } }, { step: 'told' }])
      expect(events([waited('rest', 'rest', 4, 5)], [goOn(1, 'rest')])).toBeUndefined()
    })
    test('has a line for one that never came only before another one of the same step', () => {
      const over = { state: 'failed', problem: { code: 'no_event', message: 'It did not come.' } }
      expect(events([waited('came/1', 'came', 0, 9, over), waited('came/2', 'came', 0, 1)], [goOn(1, 'came/2', { weight: 2 })])).toEqual([{ step: 'came', after: '4d' }, { step: 'came', brings: { weight: 2 } }])
      expect(events([waited('came/1', 'came', 0, 1), waited('came/2', 'came', 0, 9, over)], [goOn(1, 'came/1', { weight: 1 })])).toEqual([{ step: 'came', brings: { weight: 1 } }])
    })
    test('has the file that came with one, and a handed-in file is asked about', () => {
      const [all, words] = [[waited('came/1', 'came', 0, 1)], [goOn(1, 'came/1', { weight: 1 }, [{ path: ['slip'], name: 'real.pdf', file: OTHER }])]]
      expect(handedInOf({ said: words }, [])).toEqual([{ id: OTHER, name: 'real.pdf' }])
      expect(events(all, words)).toEqual([{ step: 'came', brings: { weight: 1 } }])
      expect(events(all, words, () => ({ name: 'slip.pdf', text: 'Three boxes.' }))).toEqual([{ step: 'came', brings: { weight: 1, slip: { name: 'slip.pdf', text: 'Three boxes.' } } }])
    })
    test('names the step of a workflow inside, and says so', () => {
      const made = of([waited('pay>paid', 'paid', 0, 1)], [goOn(1, 'pay>paid', { weight: 1 })])
      expect([made.hasInnerSteps, testIn(made).package.model.tests.parcels!.events]).toEqual([true, [{ step: 'paid', brings: { weight: 1 } }]])
    })
    test('gives both answers and events of an item to the same item again, also when somebody went through one item after the other', () => {
      const asked = (item: number, from: number, to: number) => step({ key: `note/${item}`, id: 'note', kind: 'ask', startedAt: at(from), endedAt: at(to), asks: [question({}, {}, { id: `note-${item}`, role: 'finance-lead', state: 'answered' })] })
      const answer = (number: number, item: number) => said(number, { do: 'answer', ask: `note-${item}`, answer: { note: `of ${item}` } })
      const one = testIn(testOf(pack, seen({
        try: tried(DONE), steps: [asked(1, 0, 5), asked(2, 0, 1), waited('came/2', 'came', 1, 2), waited('came/1', 'came', 5, 6)], said: [answer(1, 2), goOn(2, 'came/2', { weight: 2 }), answer(3, 1), goOn(4, 'came/1', { weight: 1 })],
      }), { input: INPUT, files: [] }, 'Parcels', () => null)).package.model.tests.parcels!
      expect([one.answers!.map(({ value }) => value!.note), one.events!.map(({ brings }) => brings!.weight)]).toEqual([['of 1', 'of 2'], [1, 2]])
    })
  })
  test('the end and the answers of a workflow inside do not count as its own without a word', () => {
    const inner = made({ steps: [step({ key: 'pay>book', id: 'book', asks: [approval({}, { state: 'given' })] }), step({ key: 'pay>booked', id: 'booked', kind: 'end' })] })
    expect(inner.hasInnerSteps).toBe(true)
    expect(testIn(inner).package.model.tests['lamp-arrived-broken']!.expect).toEqual({ state: 'done' })
  })
  test('an answer for a helper names the step of the agent that asked it, also inside of another workflow', () => {
    // the entry of a helper has the id of its agent, and a test knows only steps
    const helped = (key: string) => made({ steps: [step({ key: key.split('/')[0]!, kind: 'agent' }), step({ key, id: 'refund-clerk', kind: 'agent', asks: [approval({}, { state: 'given' })] })] })
    for (const [key, name, isInner] of [['read-letter/refund-clerk/2', 'read-letter', false], ['pay>read-letter/refund-clerk/1', 'read-letter', true], ['pay/2>read-letter/3/refund-clerk/1/back-1', 'read-letter', true]] as const) {
      const one = helped(key)
      expect(testIn(one).package.model.tests['lamp-arrived-broken']!.answers).toEqual([{ step: name, by: 'role:finance-lead', answer: 'yes' }])
      expect(one.hasInnerSteps).toBe(isInner)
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
    expect((['waiting', 'running', 'done', 'failed', 'overdue', 'canceled', 'stopped', 'not_run'] as const).filter((state) => canBeTest({ state, start: START }))).toEqual(['done', 'failed', 'overdue'])
    expect(canBeTest({ state: 'done', start: { kind: 'step', id: 'refund', step: 'sums' } })).toBe(false)
  })
})
