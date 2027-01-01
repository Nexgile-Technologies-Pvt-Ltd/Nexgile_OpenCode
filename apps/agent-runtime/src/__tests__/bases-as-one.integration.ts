/**
 * Several knowledge bases that are searched as one, in the whole program (KNW-8, #2162): a package names a label, a base that gets the label is searched from
 * then on without a release, and each base keeps its own rights, versions and approvals.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type HandbookOptions, handbookFiles, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`

let t: TestInstallation
let program: Program
/** Olga owns the bases and is an operator, Eddie brings documents, Sven only searches, and Ada is the administrator. */
let people: Record<'olga' | 'eddie' | 'sven' | 'ada', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
  const settings = t.settings()
  program = await t.start({ search: { models: madeUpModels(madeUpVectorModel()) } }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: ['knowledge'] })) })
  people = {
    olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head'] }), eddie: await addPerson(program, 'Eddie', { finance: ['editors'] }),
    sven: await addPerson(program, 'Sven', { finance: ['clerk'] }), ada: await addPerson(program, 'Ada', { finance: ['administrator'] }),
  }
})
afterAll(() => t.drop())

const as = (who: keyof typeof people, method: string, path: string, body?: unknown) => call(program, people[who], method, path, body)
async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body.error]).toEqual([status, undefined])
  return body
}
let count = 0
async function newBase(texts: Readonly<Record<string, string>>, more: object = {}): Promise<string> {
  const id = `base-${++count}`
  await good(as('ada', 'POST', BASES, { id, title: `The ${id}`, owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'], ...more }), 201)
  for (const [name, text] of Object.entries(texts)) await good(as('eddie', 'PUT', `${BASES}/${id}/documents?name=${name}&file=${name}.md`, new Blob([text], { type: 'application/octet-stream' })))
  return id
}
const install = async (options: HandbookOptions) => good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: handbookFiles(options) })), 201)
const activate = (id: string) => as('olga', 'POST', `${AREA}/releases/${id}/activate`, { reason: 'It is tested' })
async function ask(question: string, workflow = 'ask'): Promise<{ found: Array<[base: string, text: string]>; notes: string[]; runId: string; receipt: string }> {
  const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { number: `q-${++count}`, question } }), 201)
  await until('the case is over', async () => ((run) => run.endedAt !== null && run.isSettled)((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
  const { events } = await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))
  const done = events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done')
  return { found: (done?.output ?? []).map(({ base, text }: any) => [base, text]), notes: done?.notes ?? [], runId, receipt: done?.receipt }
}

describe('a package that names a label', () => {
  test('waits for a base with it, finds in all that have it, and in one that gets it later without a release', async () => {
    const { release, missingBases } = await install({ group: { label: 'service' } })
    expect(missingBases).toEqual([{ base: 'service', connections: ['papers'], why: 'no_label' }])
    expect(await activate(release.id)).toMatchObject({ status: 409, body: { error: { reason: 'missing_bases', message: expect.stringContaining('"service"') } } })

    const refunds = await newBase({ limits: 'The refund is 80 euros for a night.' }, { labels: ['service'] })
    const shops = await newBase({ shops: 'The refund in a shop is 20 euros.' })
    expect(await good(activate(release.id))).not.toHaveProperty('missingBases')
    const first = await ask('How much is the refund?')
    expect(first).toMatchObject({ found: [[`The ${refunds}`, 'The refund is 80 euros for a night.']], notes: [`Read in "${refunds}" (version 1).`] })

    await good(as('olga', 'PATCH', `${BASES}/${shops}`, { labels: ['service', 'trade'] }))
    const next = await ask('How much is the refund?')
    expect(next.found.toSorted()).toEqual([[`The ${refunds}`, 'The refund is 80 euros for a night.'], [`The ${shops}`, 'The refund in a shop is 20 euros.']])
    expect(next.notes[0]).toContain(`"${shops}" (version 1)`)

    // whoever looks after a base sees who comes to it by its label, and it is not deleted under their feet
    expect((await good(as('olga', 'GET', `${BASES}/${shops}`))).users).toEqual([{ package: 'handbook', kind: 'workflow', id: 'ask', title: 'Ask the handbook', label: 'service' }])
    expect((await as('olga', 'DELETE', `${BASES}/${shops}`)).body.error.message).toContain('by its label "service"')
    await good(as('olga', 'PATCH', `${BASES}/${shops}`, { labels: ['trade'] }))
    expect((await as('olga', 'DELETE', `${BASES}/${shops}`)).status).toBe(204)
    expect((await ask('How much is the refund?')).found).toHaveLength(1)
    // a base with the label that is open to another package only is none for this one
    await good(as('olga', 'PATCH', `${BASES}/${refunds}`, { agents: ['invoices'] }))
    expect((await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).missingBases).toEqual([{ base: 'service', connections: ['papers'], why: 'no_label' }])
    expect((await good(as('olga', 'GET', `${BASES}/${refunds}`))).users).toEqual([])
  })

  test('a package that names several bases says each one that is missing', async () => {
    const there = await newBase({ a: 'The refund is 10 euros.' })
    const later = `later-${count}`
    const { release, missingBases } = await install({ group: { bases: [there, later] }, name: 'several' })
    expect(missingBases).toEqual([{ base: later, connections: ['papers'], why: 'not_there' }])
    expect((await activate(release.id)).status).toBe(409)
    await good(as('ada', 'POST', BASES, { id: later, title: 'Later', owner: 'finance-head', agents: ['several'] }), 201)
    expect(await good(activate(release.id))).not.toHaveProperty('missingBases')
    // the empty one is no reason to find nothing
    expect((await ask('How much is the refund?', 'ask-several')).found).toEqual([[`The ${there}`, 'The refund is 10 euros.']])
  })

  test('and who finds nothing in one of them, though they find something in the others (#2211)', async () => {
    const open = await newBase({ a: 'The refund is 10 euros.' })
    const [shut, name] = [`shut-${count}`, `partly-${count}`]
    const { release, missingBases } = await install({ group: { bases: [open, shut] }, access: 'person', openTo: ['clerk', 'visitor'], name })
    const lacks = (base: string, why: string, ...roles: string[]) => ({ base, connections: ['papers'], why, roles })
    // whoever makes the missing one hears who will need the right
    expect(missingBases).toEqual(expect.arrayContaining([lacks(shut, 'not_there', 'clerk', 'visitor')]))
    await good(as('ada', 'POST', BASES, { id: shut, title: 'What we give away', owner: 'finance-head', agents: ['*'] }), 201)
    // a visitor searches in none of them, and a clerk in one of the two. Neither stops an activation: here only the model does
    expect((await activate(release.id)).body.error.reason).toBe('missing_models')
    const said = (await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).missingBases
    expect(said).toHaveLength(3)
    expect(said).toEqual(expect.arrayContaining([lacks(open, 'not_for_them', 'visitor'), lacks(shut, 'not_for_them', 'visitor'), lacks(shut, 'not_in_all', 'clerk')]))
    await good(as('ada', 'PATCH', `${BASES}/${shut}`, { searchers: ['clerk'] }))
    await good(as('ada', 'PATCH', `${BASES}/${open}`, { searchers: ['clerk', 'visitor'] }))
    expect((await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).missingBases).toEqual([lacks(shut, 'not_in_all', 'visitor')])
    await good(as('ada', 'PATCH', `${BASES}/${shut}`, { searchers: ['clerk', 'visitor'] }))
    expect(await good(as('olga', 'GET', `${AREA}/releases/${release.id}`))).not.toHaveProperty('missingBases')
  })
})

describe('labels and examples of questions', () => {
  test('are set by the owner, stand in the list for everybody who sees the base, and are kept once and in order', async () => {
    const base = await newBase({}, { labels: ['travel', 'service', 'travel'], examples: ['  How long is my notice? ', 'Who pays the train?', 'Who pays the train?'] })
    const got = await good(as('sven', 'GET', `${BASES}/${base}`))
    expect([got.labels, got.examples]).toEqual([['service', 'travel'], ['How long is my notice?', 'Who pays the train?']])
    expect((await good(as('sven', 'GET', BASES))).bases.find(({ id }: any) => id === base)).toMatchObject({ labels: ['service', 'travel'] })
    expect((await as('eddie', 'PATCH', `${BASES}/${base}`, { labels: [] })).status).toBe(403)
    const { seen } = await good(as('olga', 'PATCH', `${BASES}/${base}`, { examples: [] }))
    expect(await good(as('olga', 'GET', `${BASES}/${base}`))).toMatchObject({ labels: ['service', 'travel'], examples: [] })
    await good(as('ada', 'PATCH', `${BASES}/${base}`, { labels: ['trade'], seen }))
    // Olga still has the page open from before
    expect(await as('olga', 'PATCH', `${BASES}/${base}`, { labels: ['service'], seen })).toMatchObject({ status: 409 })
  })

  test('exactly the limit is taken, and one more is refused', async () => {
    const base = await newBase({})
    const some = (how: number, what: (at: number) => string) => Array.from({ length: how }, (_, at) => what(at))
    await good(as('olga', 'PATCH', `${BASES}/${base}`, { labels: some(10, (at) => `l-${at}`), examples: some(10, (at) => `${at}`.padEnd(300, 'x')) }))
    for (const body of [{ labels: some(11, (at) => `l-${at}`) }, { examples: some(11, (at) => `${at}`) }, { examples: ['x'.repeat(301)] }, { examples: [' '] }, { labels: ['Two words'] }, { labels: ['l'.repeat(64)] }, { labels: [''] }]) {
      expect([body, (await as('olga', 'PATCH', `${BASES}/${base}`, body)).status]).toEqual([body, 400])
    }
  })
})

describe('the page "Test a search" for several bases', () => {
  const GROUPS = `${AREA}/knowledge-groups`
  test('says which bases a label has, what each gives, and how often the known questions reach the right one', async () => {
    const label = 'house'
    const TEXTS = { doors: 'The doors close at nine.', lamps: 'The lamps are of tin.', pets: 'Pets sleep on the ground floor.', cars: 'A car costs 18 euros each night.', meals: 'Breakfast is at seven.' }
    const ids: Record<string, string> = {}
    for (const [name, text] of Object.entries(TEXTS)) ids[name] = await newBase({ rule: text }, { labels: [label], title: `About ${name}`, about: `What we say about ${name}.`, ...(name === 'meals' && { searchers: ['finance-head'] }) })
    for (const id of Object.values(ids)) await until('its document answers', async () => (await as('olga', 'GET', `${BASES}/${id}`)).body.documents === 1)
    await until('the meaning of all is there', async () => (await good(as('olga', 'POST', `${GROUPS}/search`, { in: { label }, question: 'lamps' }))).bases.every((base: any) => base.withoutMeaning === null))

    const { groups, bases, timeZone } = await good(as('sven', 'GET', GROUPS))
    expect(groups.find((group: any) => group.label === label)).toEqual({ label, packages: [], bases: ['cars', 'doors', 'lamps', 'pets'].map((name) => ids[name]) })
    expect([bases.find((base: any) => base.id === ids.lamps), bases.some((base: any) => base.id === ids.meals), typeof timeZone]).toEqual([{ id: ids.lamps, title: 'About lamps', maySearch: true, mayChange: false, maySet: false }, false, 'string'])
    const found = await good(as('olga', 'POST', `${GROUPS}/search`, { in: { label }, question: 'What about lamps?' }))
    expect([found.chosen.by, found.bases.map(({ was }: any) => was), found.bases[0].id, found.parts[0].base]).toEqual(['meaning', ['asked', 'asked', 'asked', 'asked', 'left'], ids.lamps, ids.lamps])
    expect(JSON.stringify(await good(as('sven', 'POST', `${GROUPS}/search`, { in: { label }, question: 'What about meals?' })))).not.toMatch(new RegExp(`${ids.meals}|Breakfast`))

    for (const name of ['lamps', 'pets']) await good(as('eddie', 'POST', `${BASES}/${ids[name]}/questions`, { question: `What about ${name}?`, right: [{ document: 'rule', text: null }] }), 201)
    expect(await good(as('eddie', 'GET', `${GROUPS}/measured?label=${label}`))).toEqual({ may: true, questions: 2, newest: null, complete: null })
    const { id } = await good(as('eddie', 'POST', `${GROUPS}/measurements`, { in: { label } }), 201)
    await until('it is measured', async () => (await as('eddie', 'GET', `${GROUPS}/measurements/${id}`)).body.measurement.state === 'done')
    const { newest } = await good(as('eddie', 'GET', `${GROUPS}/measured?label=${label}`))
    expect(newest).toMatchObject({ id, by: 'meaning', madeBy: { name: 'Eddie' }, total: 2, numbers: { asked: 2, right: 2, first: 2, among: 2, alone: 2 } })
    expect((await as('sven', 'GET', `${GROUPS}/measured?label=${label}`)).body).toEqual({ may: false, questions: 0, newest: null, complete: null })
    expect((await as('sven', 'GET', `${GROUPS}/measurements/${id}`)).status).toBe(404)
  })

  test('a run says what it has asked, with the versions of then and only the bases that are for whoever looks', async () => {
    const [open, board] = [await newBase({ rule: 'The windows close at nine.' }, { labels: ['windows'] }), await newBase({ rule: 'The windows of the board are of gold.' }, { labels: ['windows'], owner: 'operator', searchers: ['finance-head'], editors: ['editors'] })]
    for (const id of [open, board]) await until('its document answers', async () => (await as('ada', 'GET', `${BASES}/${id}`)).body.documents === 1)
    const { release } = await install({ group: { label: 'windows' } })
    expect((await activate(release.id)).status).toBe(200)
    const { runId, receipt, found } = await ask('windows')
    expect(found).toHaveLength(2)
    // it is over when somebody brings another document, so the versions of then are not those of today
    await good(as('eddie', 'PUT', `${BASES}/${open}/documents?name=more&file=more.md`, new Blob(['Every window has two handles.'], { type: 'application/octet-stream' })))
    expect(Object.values((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body.searches)).toEqual(['#windows'])
    expect(await good(as('olga', 'GET', `${AREA}/runs/${runId}/searches/${receipt}`))).toMatchObject({ base: null, version: null, inIndex: false, question: 'windows', group: { label: 'windows', bases: [open, board].toSorted(), versions: { [open]: 1, [board]: 1 } } })
    const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    const seen = await call(program, otto, 'GET', `${AREA}/runs/${runId}/searches/${receipt}`)
    expect([seen.status, seen.body.group ?? seen.body.error.code]).toEqual([200, { label: 'windows', bases: [board], versions: { [board]: 1 } }])
    const nora = await addPerson(program, 'Nora', { finance: ['auditor'] })
    expect((await call(program, nora, 'GET', `${AREA}/runs/${runId}`)).body.searches).toEqual({})
  })

  test('refuses a group that is none, and says how one is written', async () => {
    for (const wrong of [{}, { label: 'Not A Label' }, { bases: [] }, { label: 'house', bases: ['doors'] }, { bases: Array.from({ length: 51 }, (_, at) => `base-${at}`) }]) expect((await as('olga', 'POST', `${GROUPS}/search`, { in: wrong, question: 'lamps' })).status).toBe(400)
    for (const wrong of ['', '?label=', '?bases=', '?bases=a,,b', '?label=house&bases=doors']) expect((await as('olga', 'GET', `${GROUPS}/measured${wrong}`)).status).toBe(400)
  })

  test('an administrator says how bases are chosen, and whoever has seen something older changes nothing', async () => {
    const before = await good(as('ada', 'GET', `${GROUPS}/choosing`))
    expect(before).toMatchObject({ by: 'meaning', mostUsd: '1', mayChange: true, models: { meaning: true, model: false } })
    expect((await as('olga', 'PUT', `${GROUPS}/choosing`, { by: 'model', mostUsd: 3 })).status).toBe(403)
    expect(await good(as('ada', 'PUT', `${GROUPS}/choosing`, { by: 'model', mostUsd: 0.1, seen: before.seen }))).toMatchObject({ by: 'model', mostUsd: '0.1', changed: { by: { name: 'Ada' } } })
    expect((await as('ada', 'PUT', `${GROUPS}/choosing`, { by: 'model', mostUsd: 5, seen: before.seen })).status).toBe(409)
    for (const mostUsd of [0, -1, 1_001, '2']) expect((await as('ada', 'PUT', `${GROUPS}/choosing`, { by: 'model', mostUsd })).status).toBe(400)
  })
})
