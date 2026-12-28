/** Temperature and top-p (MDL-2): each vendor gets them where it reads them, and a model that does not take them is asked without. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { LeftOutValue, ModelAnswer, ModelRequest } from '../../contracts/index.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { readModelSettings, valuesOf } from '../index.ts'
import { connections, KINDS, makeClient, modelAt, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => void (vendors = await startVendors()))
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

type Loose = Record<string, unknown>
/** What a vendor got, wherever it reads it. */
function sent(at = -1): { temperature: unknown; topP: unknown } {
  const body = vendors.seen.filter(({ path }) => !path.startsWith('/token')).at(at)!.body
  const group = (body.inferenceConfig ?? body.generationConfig ?? body) as Loose
  return { temperature: group.temperature, topP: group.topP ?? group.top_p }
}
const call = async (choice: Loose, more: Partial<ModelRequest> = {}) => (await makeClient(vendors, settingsOf(vendors, { main: { prices: PRICES, ...choice } })).client.call(request(more))) as Extract<ModelAnswer, { kind: 'answer' }>

describe.each(KINDS.map((kind) => [kind]))('%s', (kind) => {
  test('gets both, and neither when nobody asks for them', async () => {
    expect((await call({ connection: kind, model: modelAt(kind, 'made-up'), temperature: 0.2, topP: 0.9 })).kind).toBe('answer')
    expect(sent()).toEqual({ temperature: 0.2, topP: 0.9 })
    await call({ connection: kind, model: modelAt(kind, 'made-up') })
    expect(sent()).toEqual({ temperature: undefined, topP: undefined })
    expect(vendors.refused).toEqual([])
  })

  test('gets a zero as a zero', async () => {
    await call({ connection: kind, model: modelAt(kind, 'made-up'), temperature: 0, topP: 0 })
    expect(sent()).toEqual({ temperature: 0, topP: 0 })
  })
})

describe('a model that does not take them', () => {
  test.each([
    ['chat', 'o3-mini', 3, ['temperature', 'top_p'], {}],
    ['responses', 'gpt-5.2', 3, ['temperature', 'top_p'], {}],
    ['anthropic', 'claude-sonnet-4-5', 2, ['top_p'], { temperature: 0.2 }],
    ['bedrock', 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0', 2, ['top_p'], { temperature: 0.2 }],
  ] as Array<[string, string, number, LeftOutValue[], object]>)('%s, %s: it is asked again at once without, and the answer says so', async (connection, model, requests, leftOut, gets) => {
    const settings = settingsOf(vendors, { main: { connection, model, prices: PRICES, temperature: 0.2, topP: 0.9 } })
    const { client } = makeClient(vendors, settings)
    const answer = (await client.call(request())) as Extract<ModelAnswer, { kind: 'answer' }>
    expect(answer.kind).toBe('answer')
    expect([...answer.leftOut!].sort()).toEqual(leftOut.toSorted())
    expect(vendors.seen).toHaveLength(requests)
    expect(sent()).toEqual({ temperature: undefined, topP: undefined, ...gets })
    // it is known from now on
    await client.call(request())
    expect(vendors.seen).toHaveLength(requests + 1)
  })

  test('one of which that is known is not asked with them at all', async () => {
    const answer = await call({ connection: 'anthropic', model: 'claude-opus-4-8', temperature: 0.2, topP: 0.9 })
    expect(answer.leftOut).toEqual(['temperature', 'top_p'])
    expect(vendors.seen).toHaveLength(1)
    expect(vendors.refused).toEqual([])
  })

  test('Claude while it thinks', async () => {
    const answer = await call({ connection: 'anthropic', model: 'claude-sonnet-4-5', thinking: 'low', temperature: 0.2 })
    expect(answer.leftOut).toEqual(['temperature'])
    expect(vendors.refused).toEqual([])
  })

  test('says no without them too: that was not the reason, and the next call has them again', async () => {
    const no = { kind: 'error', status: 400, message: 'The temperature of the room is too high.' } as const
    vendors.plan(no, no)
    const settings = settingsOf(vendors, { main: { connection: 'chat', model: 'made-up', prices: PRICES, temperature: 0.2 } })
    const { client } = makeClient(vendors, settings)
    expect(await client.call(request())).toMatchObject({ kind: 'failed', code: 'bad_request' })
    expect(vendors.seen).toHaveLength(2)
    await client.call(request())
    expect(sent()).toEqual({ temperature: 0.2, topP: undefined })
  })

  test('a question about temperatures that the vendor repeats is no reason', async () => {
    vendors.plan({ kind: 'error', status: 400, message: 'Cannot read "What was the temperature in Cologne yesterday at noon?"' })
    const settings = settingsOf(vendors, { main: { connection: 'chat', model: 'made-up', prices: PRICES, temperature: 0.2 } })
    const { client } = makeClient(vendors, settings)
    expect((await client.call(request({ messages: [{ role: 'user', text: 'What was the temperature in Cologne yesterday at noon?' }] }))).kind).toBe('failed')
    expect(vendors.seen).toHaveLength(1)
  })
})

describe('what an agent asks for', () => {
  const role = { temperature: 0.7, topP: 0.9 }
  const of = (kind: string) => settingsOf(vendors, { main: { connection: kind, model: modelAt(kind) } }).connections[kind]!
  test.each([
    [{}, {}, role],
    [{ temperature: 0.1 }, {}, { temperature: 0.1, topP: 0.9 }],
    [{ temperature: 0.1, topP: 0.2 }, {}, { temperature: 0.1, topP: 0.2 }],
    [{ temperature: 1.9 }, { temperature: { from: 0, to: 0.5 } }, { temperature: 0.5, topP: 0.9 }],
    [{ temperature: 0 }, { temperature: { from: 0.2, to: 0.5 } }, { temperature: 0.2, topP: 0.9 }],
    [{ topP: 0.1 }, { topP: { from: 0.5, to: 0.5 } }, { temperature: 0.7, topP: 0.5 }],
    // the range is for agents, and the value of the role was set by the same person
    [{}, { temperature: { from: 0, to: 0.5 } }, role],
  ])('%p within %p becomes %p', (asked, agentsMaySet, expected) => {
    expect(valuesOf({ model: 'a', ...role, agentsMaySet }, of('chat'), asked)).toEqual(expected)
  })

  test('is never more than its vendor takes', async () => {
    expect(valuesOf({ model: 'a' }, of('anthropic'), { temperature: 1.6 })).toEqual({ temperature: 1 })
    for (const kind of ['azure-claude', 'vertex-claude']) expect(valuesOf({ model: modelAt(kind) }, of(kind), { temperature: 1.6 })).toEqual({ temperature: 1 })
    expect(valuesOf({ model: 'mistralai/a' }, of('vertex'), { temperature: 1.6 })).toEqual({ temperature: 1.6 })
    await call({ connection: 'anthropic', model: 'made-up' }, { temperature: 1.6 })
    expect(sent()).toEqual({ temperature: 1, topP: undefined })
    await call({ connection: 'chat', model: 'made-up', temperature: 0.7 }, { temperature: 1.6 })
    expect(sent()).toEqual({ temperature: 1.6, topP: undefined })
    expect(vendors.refused).toEqual([])
  })
})

describe('the settings of a role', () => {
  const read = (main: Loose, more: Loose = {}) => readModelSettings({ connections: { ...connections(vendors), here: { kind: 'on-this-machine', folder: '/models' }, ...more }, areas: { finance: { main } } })
  const problems = (main: Loose, more: Loose = {}, role = 'main') => {
    const reading = role === 'main' ? read(main, more) : readModelSettings({ connections: { ...connections(vendors), here: { kind: 'on-this-machine', folder: '/models' } }, areas: { finance: { [role]: main } } })
    return reading.ok ? [] : reading.problems.map(({ field, message }) => `${field.replace(`models.areas.finance.${role}`, '')}: ${message}`)
  }
  const second = { connection: 'anthropic', model: 'b' }

  test('take a list of nine, and not of ten', () => {
    const list = (count: number) => Array.from({ length: count }, (_, at) => ({ connection: 'chat', model: `model-${at}` }))
    expect(problems({ connection: 'chat', model: 'a', next: list(9) })).toEqual([])
    expect(problems({ connection: 'chat', model: 'a', next: list(10) })).toEqual(['.next: has more than 9 models'])
    expect(problems({ connection: 'chat', model: 'a', next: [] })).toEqual(['.next: is empty'])
  })

  test('say which connection of the list is missing, and what stands there twice', () => {
    expect(problems({ connection: 'chat', model: 'a', next: [second, { connection: 'nowhere', model: 'c' }, second, { connection: 'chat', model: 'a' }] })).toEqual([
      '.next.1.connection: there is no connection "nowhere"',
      '.next.2: is a model that stands before it already, so both would be down at the same time',
      '.next.3: is a model that stands before it already, so both would be down at the same time',
    ])
  })

  test.each([
    [{ temperature: 2 }, []],
    [{ temperature: 2.1 }, ['.temperature: Too big: expected number to be <=2']],
    [{ temperature: -0.1 }, ['.temperature: Too small: expected number to be >=0']],
    [{ topP: 1 }, []],
    [{ topP: 1.1 }, ['.topP: Too big: expected number to be <=1']],
    [{ temperature: 1.5, next: [second] }, ['.temperature: is more than 1, the most that a connection of the kind anthropic takes. The connection "anthropic" of "next" is one of them']],
    [{ slowAfter: 5 }, ['.slowAfter: says when the next model steps in, and "next" names none']],
    [{ agentsMaySet: { temperature: { from: 0.5, to: 0.4 } } }, ['.agentsMaySet.temperature: begins above its end']],
    [{ next: [{ ...second, when: [] }] }, ['.next.0.when: names no reason']],
    [{ next: [{ ...second, when: ['away', 'away'] }] }, ['.next.0.when: names a reason twice']],
  ] as Array<[Loose, string[]]>)('%p', (more, expected) => {
    expect(problems({ connection: 'chat', model: 'a', ...more })).toEqual(expected)
  })

  test('of Anthropic end at 1, and a model that makes vectors has none of them', () => {
    expect(problems({ connection: 'anthropic', model: 'a', temperature: 1.1 })).toEqual(['.temperature: is more than 1, the most that a connection of the kind anthropic takes'])
    for (const more of [{ temperature: 0 }, { topP: 1 }, { next: [second] }, { slowAfter: 3 }]) {
      expect(problems({ connection: 'chat', model: 'a', ...more }, {}, 'embedding')).toEqual([`.${Object.keys(more)[0]}: is for models that write texts, and not for the role "embedding"`])
    }
    expect(problems({ connection: 'chat', model: 'a', next: [{ connection: 'here', model: 'granite' }] })[0]).toContain('.next.0.connection: the models on this machine write no texts')
  })

  test('a connection has labels in the words of the customer', () => {
    const labelled = (labels: unknown) => problems({ connection: 'eu', model: 'a' }, { eu: { kind: 'openai-compatible', address: 'https://models.example.test', key: 'none', labels } })
    expect(labelled(['eu', 'contract-2026'])).toEqual([])
    expect(labelled(['eu', 'eu'])[0]).toContain('has the same label twice')
    expect(labelled(['In Europe'])[0]).toContain('use small letters, digits and "-"')
  })
})
