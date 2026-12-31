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
async function ask(question: string, workflow = 'ask'): Promise<{ found: Array<[base: string, text: string]>; notes: string[] }> {
  const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { number: `q-${++count}`, question } }), 201)
  await until('the case is over', async () => ((run) => run.endedAt !== null && run.isSettled)((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
  const { events } = await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))
  const done = events.map(({ event }: any) => event).find(({ type }: any) => type === 'action.done')
  return { found: (done?.output ?? []).map(({ base, text }: any) => [base, text]), notes: done?.notes ?? [] }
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
