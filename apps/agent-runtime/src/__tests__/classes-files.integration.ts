/** What people and workflows say themselves of a class (GRD-3): with a file that somebody hands in, with a start, and in the file of a workflow (`case.class`). */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type ClassesWorld, openClassesWorld, protectedLetter, SECRET } from './classes-world.ts'
import { LETTER_FILES } from './letter-out.ts'
import { activate } from './orders.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const FIELDS = '{ type: object, properties: { number: { type: string, maxLength: 100 }, marking: { type: string, maxLength: 100 }, letter: { type: string, format: file } }, required: [number] }'
const workflow = (id: string, ofCase: string, steps = '  - { id: rest, title: Wait a day, kind: wait, for: 1d }') => ({ [`workflows/${id}.yaml`]: `id: ${id}
title: Take a letter with ${id}
time_zone: Europe/Berlin
case: { key: "\${input.number}"${ofCase} }
triggers: [{ id: ${id}-by-hand, kind: manual }]
input: ${FIELDS}
deadline: 2d
steps:
${steps}
` })
const FILES = {
  ...LETTER_FILES, ...workflow('take', ''), ...workflow('always', ', class: protected'), ...workflow('as-said', ', class: "${input.marking}"'),
  ...workflow('above', '', '  - { id: below, title: Give it on, kind: workflow, workflow: always, with: { number: "${input.number}" } }'),
}

/** Its own model, connection and agent are not there in the other area, and no workflow here needs them. */
const OF_SALES = {
  ...Object.fromEntries(Object.entries(FILES).filter(([path]) => /take|always|as-said|above/.test(path))),
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A letter\nworkflow: take\ninput: { number: L-1 }\nmust: true\nexpect: { state: waiting }\n',
}
let w: ClassesWorld
/** Works in the area `sales`, which has the same package and no rules for classes. */
let sam: TestCaller
beforeAll(async () => {
  w = await openClassesWorld({ files: FILES, settings: (text) => text.replaceAll('organization_rules', 'files, organization_rules') })
  await activate(w.program, OF_SALES, 'sales')
  sam = await addPerson(w.program, 'Sam', { sales: ['operator', 'case-officer'] })
})
afterAll(() => w?.stop())

const askIn = (area: string, method: string, path: string, body?: unknown, who: TestCaller = w.people.otto) => call(w.program, who, method, `/api/v1/areas/${area}${path}`, body)
const handIn = (words: string | Uint8Array, more: Record<string, string> = {}, who: TestCaller = w.people.otto, area = 'finance') =>
  askIn(area, 'POST', `/files?${new URLSearchParams({ name: 'letter.txt', ...more })}`, new Blob([words as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), who)
const start = (workflow: string, input: object, more: object = {}, who: TestCaller = w.people.otto, area = 'finance') => askIn(area, 'POST', `/workflows/${workflow}/runs`, { input: { number: crypto.randomUUID(), ...input }, ...more }, who)
const classOf = async (run: string) => (await w.ask('GET', `/runs/${run}/class`, undefined, w.people.cara)).body
const sees = async (run: string, who: TestCaller) => (await w.ask('GET', `/runs/${run}`, undefined, who)).status

describe('a file that somebody hands in', () => {
  test('is theirs until a case has it, also when they may not see its class, and then it belongs to those who may', async () => {
    const { status, body } = await handIn(protectedLetter())
    expect([status, body.state, body.name]).toEqual([201, 'ready', 'letter.txt'])
    // whoever sent it asks how it goes, and has it already
    expect((await w.ask('GET', `/files/${body.id}`)).body).toMatchObject({ id: body.id, state: 'ready' })
    expect((await w.ask('GET', `/files/${body.id}/content`)).status).toBe(200)
    // nobody else has ever seen a file that is in no case
    expect((await w.ask('GET', `/files/${body.id}`, undefined, w.people.cara)).status).toBe(404)
    const { status: begun, body: run } = await start('take', { letter: body.id })
    expect([begun, run.isSeen]).toEqual([201, false])
    expect(await classOf(run.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ id: body.id, class: { id: 'protected' }, from: 'text' }] })
    expect([await sees(run.runId, w.people.otto), await sees(run.runId, w.people.cara)]).toEqual([404, 200])
    for (const path of ['', '/content']) expect([path, (await w.ask('GET', `/files/${body.id}${path}`)).status]).toEqual([path, 404])
    // nor can it go into a second run, or away
    expect((await start('take', { letter: body.id })).status).toBe(400)
    expect((await w.ask('DELETE', `/files/${body.id}`)).status).toBe(404)
  })

  test('can be taken away again before a case has it', async () => {
    const { body } = await handIn(protectedLetter('Another letter.'))
    expect((await w.ask('DELETE', `/files/${body.id}`)).status).toBeLessThan(300)
    expect((await w.ask('GET', `/files/${body.id}`)).status).toBe(404)
  })

  test('has the class that they say, and a marking in it says a higher one', async () => {
    const plain = await handIn(`A letter without a marking about ${SECRET}.`, { class: 'protected' })
    const { body: run } = await start('take', { letter: plain.body.id })
    expect(await classOf(run.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ class: { id: 'protected' }, from: 'person' }] })
    const higher = await handIn(protectedLetter('It says more than the person.'), { class: 'official' })
    const { body: second } = await start('take', { letter: higher.body.id })
    expect(await classOf(second.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ from: 'text' }] })
    // a class below the first rule keeps nothing back, and stands there
    const low = await handIn('A letter for the noticeboard.', { class: 'official' })
    const { body: third } = await start('take', { letter: low.body.id })
    expect(await classOf(third.runId)).toMatchObject({ class: { id: 'official' }, files: [{ class: { id: 'official' }, from: 'person' }] })
    expect(await sees(third.runId, w.people.otto)).toBe(200)
  })

  test('that nobody can read has the highest class of the rules, but for what a person says', async () => {
    const dark = () => crypto.getRandomValues(new Uint8Array(4_000))
    const silent = await handIn(dark(), { name: 'scan.bin' })
    const { body: run } = await start('take', { letter: silent.body.id })
    expect(await classOf(run.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ from: 'not_read' }] })
    const said = await handIn(dark(), { name: 'scan.bin', class: 'official' })
    const { body: second } = await start('take', { letter: said.body.id })
    expect(await classOf(second.runId)).toMatchObject({ class: { id: 'official' }, files: [{ from: 'person' }] })
  })

  test('keeps the class of a copy, whatever they say', async () => {
    const words = `The same bytes twice, about ${SECRET}, as they came with the mail of Monday.`
    const first = await handIn(words, { class: 'protected' })
    await start('take', { letter: first.body.id })
    const copy = await handIn(words, { class: 'official' })
    const { body: run } = await start('take', { letter: copy.body.id })
    expect(await classOf(run.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ from: 'copy' }] })
  })

  test('with a word that is no class, or in an area without rules, is refused', async () => {
    for (const [bad, message] of [['geheim', undefined], ['PROTECTED', undefined]] as const) expect([bad, (await handIn('Hello', { class: bad })).status, message]).toEqual([bad, 400, message])
    const { status, body } = await handIn('Hello', { class: 'protected' }, sam, 'sales')
    expect([status, body.error.fields]).toEqual([400, [{ field: 'class', message: 'cannot be said: this area has no rules for classes of information' }]])
    // without a word all is as before there
    expect((await handIn(protectedLetter(), {}, sam, 'sales')).status).toBe(201)
  })
})

describe('a start', () => {
  test('gives the case the class that a person says', async () => {
    const { status, body } = await start('take', {}, { class: 'protected' })
    expect([status, body.isSeen]).toEqual([201, false])
    expect(await classOf(body.runId)).toMatchObject({ class: { id: 'protected' }, why: [{ because: 'person', name: expect.stringContaining('Otto') }] })
    const told = async () => (await w.events(body.runId)).filter(({ type }) => type === 'case.classed')
    await until('the record has it', async () => (await told()).length > 0)
    expect(await told()).toMatchObject([{ class: 'protected', before: null, because: 'person' }])
    const own = await start('take', {}, { class: 'protected' }, w.people.cara)
    expect([own.body.isSeen, await sees(own.body.runId, w.people.cara)]).toEqual([undefined, 200])
  })

  test('takes the class also from a form with a file', async () => {
    const form = new FormData()
    form.set('input', JSON.stringify({ number: crypto.randomUUID() }))
    form.set('class', 'protected')
    form.set('letter', new File(['A letter in a form.'], 'letter.txt'))
    const send = () => fetch(`${w.program.url}/api/v1/areas/finance/workflows/take/runs/with-files`, { method: 'POST', headers: w.people.otto.headers, body: form })
    const answer = await send()
    const { runId } = (await answer.json()) as { runId: string }
    expect(answer.status).toBe(201)
    expect((await classOf(runId)).class).toMatchObject({ id: 'protected' })
    form.set('class', 'geheim')
    const wrong = await send()
    expect([wrong.status, await wrong.text()]).toEqual([400, expect.stringContaining('class')])
  })

  test('tells which classes there are, and refuses one where there is none', async () => {
    const form = async (area: string, who: TestCaller) => {
      const { body } = await askIn(area, 'GET', '/starts', undefined, who)
      const { id } = body.starts.find(({ workflow }: { workflow: string }) => workflow === 'take')
      return (await askIn(area, 'GET', `/starts/${encodeURIComponent(id)}/form`, undefined, who)).body.classes
    }
    expect((await form('finance', w.people.otto)).map(({ name }: { name: string }) => name)).toEqual(['UNOFFICIAL', 'OFFICIAL', 'OFFICIAL: Sensitive', 'PROTECTED', 'SECRET', 'TOP SECRET'])
    expect(await form('sales', sam)).toEqual([])
    const { status, body } = await start('take', {}, { class: 'protected' }, sam, 'sales')
    expect([status, body.error.fields]).toEqual([400, [{ field: 'class', message: 'cannot be said: this area has no rules for classes of information' }]])
    expect((await start('take', {}, { class: 'PROTECTED' })).status).toBe(400)
  })
})

describe('a workflow', () => {
  test('says the class of its cases once for all, or takes it from the input', async () => {
    const { body: always } = await start('always', {})
    expect(await classOf(always.runId)).toMatchObject({ class: { id: 'protected' }, why: [{ because: 'workflow' }] })
    for (const [marking, wanted] of [['PROTECTED', 'protected'], ['official', 'official'], ['OFFICIAL: Sensitive', 'official-sensitive'], ['TOP SECRET', 'top-secret']] as const) {
      const { body } = await start('as-said', { marking })
      expect([marking, (await classOf(body.runId)).class?.id]).toEqual([marking, wanted])
    }
  })

  test('that gets a word which is no class holds the case back as the highest that a rule names, and one that gets none does so too', async () => {
    for (const input of [{ marking: 'geheim' }, { marking: '' }, {}]) {
      const { status, body } = await start('as-said', input)
      expect([input, status]).toEqual([input, 201])
      expect([input, (await classOf(body.runId)).class?.id]).toEqual([input, 'protected'])
    }
  })

  test('raises the case also when another one starts it', async () => {
    const { body } = await start('above', {})
    await until('the inner run has begun', async () => (await classOf(body.runId)).class?.id === 'protected')
    expect([await sees(body.runId, w.people.otto), await sees(body.runId, w.people.cara)]).toEqual([404, 200])
  })

  test('says nothing in an area without rules', async () => {
    const { status, body } = await start('always', {}, {}, sam, 'sales')
    expect(status).toBe(201)
    expect((await askIn('sales', 'GET', `/runs/${body.runId}`, undefined, sam)).status).toBe(200)
    expect((await askIn('sales', 'GET', `/runs/${body.runId}/class`, undefined, sam)).body).toMatchObject({ class: null, choices: [] })
  })
})

test('somebody of another area learns of none of it', async () => {
  const { body: file } = await handIn(protectedLetter('For nobody else.'))
  expect((await w.ask('GET', `/files/${file.id}`, undefined, sam)).status).toBe(404)
  expect((await handIn('Hello', { class: 'protected' }, sam)).status).toBe(404)
  expect((await start('take', {}, { class: 'protected' }, sam)).status).toBe(404)
})
