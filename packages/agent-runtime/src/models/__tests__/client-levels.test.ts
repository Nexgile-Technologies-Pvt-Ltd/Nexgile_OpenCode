/** The models of the levels of a role (MDL-3): when they answer for it at all, which one answers with which values, and what the model of the role would have cost. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, Stop } from '../../contracts/index.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { connections, makeClient, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => void (vendors = await startVendors()))
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const CHEAP = { input: '0.10', output: '0.40' }
const easy = { connection: 'chat', model: 'made-up-small', prices: CHEAP }
const hard = { connection: 'chat', model: 'made-up-huge', prices: { input: '9.00', output: '30.00' } }
const decides = { connection: 'chat', model: 'made-up-tiny', prices: { input: '0.05', output: '0.10' } }
type Levels = Record<string, unknown>
/** The role `main` with these levels. The other roles are there so that the connection is, and a reserve. */
const settings = (levels: Levels | null = { easy }, main: Record<string, unknown> = {}, labelled: Array<'anthropic' | 'chat'> = []) => settingsOf(vendors, {
  main: { connection: 'anthropic', model: 'made-up-main', prices: PRICES, thinking: 'low', ...main, ...(levels && { levels }) },
  reserve: { connection: 'chat', model: 'made-up-reserve', prices: CHEAP },
}, Object.fromEntries(labelled.map((name) => [name, { ...connections(vendors)[name], labels: ['eu-only'] }])))
const QUESTION = { areaId: 'finance', releaseDigest: 'sha256:made-up', role: 'main', agentId: 'answers' }
const proved = { levelsTested: async () => true, reserveTested: async () => true }
type Answered = Extract<ModelAnswer, { kind: 'answer' }>

describe('whether a role has levels for an agent', () => {
  const ask = (made: ReturnType<typeof makeClient>, more: Partial<typeof QUESTION> = {}) => made.client.levelsFor!({ ...QUESTION, ...more })

  test('it has when a person has chosen a model, and the release has shown that its answers stay good', async () => {
    const asked: unknown[] = []
    const made = makeClient(vendors, settings(), { levelsTested: async (question) => (asked.push(question), true) })
    expect(await ask(made)).toEqual({ hasHard: false, sureFrom: 0.8 })
    expect(asked).toMatchObject([{ areaId: 'finance', releaseDigest: 'sha256:made-up', role: 'main', choice: { model: 'made-up-main', levels: { easy: { model: 'made-up-small' }, mayFall: 1 } } }])
    expect(await ask(makeClient(vendors, settings({ easy, hard, sureFrom: 0.95 }), proved))).toEqual({ hasHard: true, sureFrom: 0.95 })
    // to ask costs nothing
    expect(vendors.seen).toHaveLength(0)
  })

  test.each([
    ['nobody has chosen one', null, {}, {}],
    ['it is switched off', { easy, on: false }, {}, {}],
    ['it is not for this agent', { easy, notFor: ['answers'] }, {}, {}],
    ['the cheaper model has no price', { easy: { connection: 'chat', model: 'made-up-small' } }, {}, {}],
    ['the model for hard requests has no price', { easy, hard: { connection: 'chat', model: 'made-up-huge' } }, {}, {}],
    ['the model of the role has no price', { easy }, { prices: undefined }, {}],
    ['its tests say no', { easy }, {}, { levelsTested: async () => false }],
    ['nobody looks at the tests', { easy }, {}, { levelsTested: undefined }],
  ] as Array<[string, Levels | null, Record<string, unknown>, Partial<typeof proved>]>)('it has none when %s', async (_why, levels, main, parts) => {
    expect(await ask(makeClient(vendors, settings(levels, main), { ...proved, ...parts }))).toBeNull()
  })

  test('another agent, another role and another area have their own answer', async () => {
    const made = makeClient(vendors, settings({ easy, notFor: ['refund-booker'] }), proved)
    expect(await ask(made, { agentId: 'refund-booker' })).toBeNull()
    expect(await ask(made)).not.toBeNull()
    expect(await ask(made, { role: 'reserve' })).toBeNull()
    expect(await ask(made, { role: 'nobody' })).toBeNull()
    expect(await ask(made, { areaId: 'sales' })).toBeNull()
  })

  test('a vendor without a label that the agent asks for gets nothing, and so the role has no levels for it', async () => {
    const asked = { ...QUESTION, labels: ['eu-only'] }
    expect(await makeClient(vendors, settings({ easy }, {}, ['anthropic']), proved).client.levelsFor!(asked)).toBeNull()
    expect(await makeClient(vendors, settings({ easy }, {}, ['anthropic', 'chat']), proved).client.levelsFor!(asked)).not.toBeNull()
  })
})

describe('a call with a level', () => {
  test('goes to the model of that level, at its price, and says what the model of the role takes for the same tokens', async () => {
    const { client } = makeClient(vendors, settings({ easy, hard, decides }), proved)
    const answers = []
    for (const level of [undefined, 'easy', 'hard', 'decides'] as const) answers.push((await client.call(request({ ...(level && { level }) }))) as Answered)
    expect(answers.map(({ model }) => model.model)).toEqual(['made-up-main', 'made-up-small', 'made-up-huge', 'made-up-tiny'])
    // 600 tokens are read, 400 of the 1,000 come from what the vendor kept, and 25 are written
    const at = ([input, output, cached]: [number, number, number]) => (600 * input + 400 * cached + 25 * output) / 1e6
    expect(answers.map(({ costUsd }) => Number(costUsd))).toEqual([at([3, 15, 0.3]), at([0.1, 0.4, 0.1]), at([9, 30, 9]), at([0.05, 0.1, 0.05])].map((usd) => expect.closeTo(usd, 9)))
    // without a level nothing is said about it. What says how hard a request is, nobody would have asked the model of the role
    expect(answers.map(({ normalUsd }) => normalUsd)).toEqual([undefined, answers[0]!.costUsd, answers[0]!.costUsd, '0'])
  })

  test('without a model of its own, the cheaper one says how hard a request is', async () => {
    const { client } = makeClient(vendors, settings(), proved)
    expect((await client.call(request({ level: 'decides' }))).model?.model).toBe('made-up-small')
  })

  test('nothing steps in for it: whoever asked goes back to the role', async () => {
    vendors.plan(...Array.from({ length: 6 }, () => ({ kind: 'error', status: 503 }) as const))
    const answer = await makeClient(vendors, settings(), proved).client.call(request({ level: 'easy' }))
    expect(answer).toMatchObject({ kind: 'failed', code: 'server_error', costUsd: '0' })
    expect(new Set(vendors.seen.map(({ body }) => body.model))).toEqual(new Set(['made-up-small']))
  })

  test('a person who stops the cheaper model stops nothing else', async () => {
    const { client } = makeClient(vendors, settings(), { ...proved, stop: ({ model }) => (model === 'made-up-small' ? { stopId: 's-1', form: 'pause', by: 'Olga', reason: 'Too many mistakes', allowsReserve: true } as Stop : null) })
    expect(await client.call(request({ level: 'easy' }))).toMatchObject({ kind: 'failed', code: 'stopped' })
    expect((await client.call(request())).model?.model).toBe('made-up-main')
    expect(vendors.seen).toHaveLength(1)
  })

  test('a level that nobody has set is no model at all, and never the one of the role', async () => {
    expect(await makeClient(vendors, settings(), proved).client.call(request({ level: 'hard' }))).toMatchObject({ kind: 'failed' })
    expect(await makeClient(vendors, settings(null), proved).client.call(request({ level: 'easy' }))).toMatchObject({ kind: 'failed' })
    expect(vendors.seen).toHaveLength(0)
  })
})
