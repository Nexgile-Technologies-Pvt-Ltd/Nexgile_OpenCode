/** The questions of the test of a model (CNX-2): what each answer says about the model, and what it does not. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { goodAtTheTest, startVendors, type MadeUpVendors, type SeenRequest, type VendorPlan } from '../../testing/vendors.ts'
import { askOne, localSecrets, type ModelNotice, tryOne } from '../index.ts'
import { KINDS, type Kind, madeUpEnv, MARKER, modelAt, PRICES, quickClock, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
let notices: ModelNotice[]
beforeAll(async () => void (vendors = await startVendors()))
afterAll(() => vendors.close())
beforeEach(() => {
  vendors.reset()
  notices = []
})

const isAbout = ({ body }: SeenRequest, words: string): boolean => JSON.stringify(body).includes(words)
const TOOL = 'Call the tool'
const SHAPE = 'The order A-17'
const PICTURE = 'Which number stands'

async function tried({ kind = 'chat', sees, others = {}, onlyFirst, withPrices = true }: { kind?: Kind; sees?: boolean; others?: Record<string, VendorPlan>; onlyFirst?: boolean; withPrices?: boolean } = {}) {
  vendors.otherwise = (request) => Object.entries(others).find(([words]) => isAbout(request, words))?.[1] ?? goodAtTheTest(request) ?? { kind: 'text' }
  const chosen = { connection: kind, model: modelAt(kind), ...(withPrices && { prices: PRICES }), ...(sees !== undefined && { sees }) }
  const settings = settingsOf(vendors, { main: chosen })
  const network = { fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init), secrets: [] }
  const ask = askOne({ secrets: localSecrets(madeUpEnv(vendors)), network, tell: async (notice) => void notices.push(notice), clock: quickClock(), stops: { covering: async () => null }, connectionsOf: () => settings.connections })
  const found = await tryOne(ask, 'finance', settings.connections, settings.areas.finance!.main!, { onlyFirst: onlyFirst ?? false })
  return { ...found, states: Object.fromEntries(Object.entries(found.lines).map(([question, { state }]) => [question, state])) }
}
const ALL: Record<string, 'yes' | 'no' | 'not_tested'> = { answers: 'yes', tool: 'yes', shape: 'yes', stream: 'yes', picture: 'yes' }

test.each([...KINDS])('at %s, a good model gets three questions and a yes to each line, and nobody has to say that it takes pictures', async (kind) => {
  const { states, lines, costUsd, usage } = await tried({ kind })
  expect(states).toEqual(ALL)
  expect(vendors.refused).toEqual([])
  expect(vendors.seen.filter(({ path }) => !path.includes('token'))).toHaveLength(3)
  expect(lines.picture!.message).toContain('("sees: true")')
  expect(lines.stream!.ms).toBeLessThanOrEqual(lines.shape!.ms!)
  expect(usage).toMatchObject({ output: 75, estimated: false })
  expect(Number(costUsd)).toBeGreaterThan(0)
  expect(JSON.stringify(vendors.seen.map(({ body }) => body))).not.toMatch(/finance|refund/)
})

test('what the program asks by itself is the first question alone', async () => {
  expect((await tried({ onlyFirst: true })).states).toEqual({ answers: 'yes', tool: 'yes' })
  expect(vendors.seen).toHaveLength(1)
})

test('without a price there is no cost, also not of a part', async () => {
  expect((await tried({ withPrices: false })).costUsd).toBeNull()
})

describe('pictures', () => {
  test('one that takes none by its settings is not shown one', async () => {
    const { states, lines } = await tried({ sees: false })
    expect(states).toEqual({ ...ALL, picture: 'no' })
    expect(lines.picture).toMatchObject({ message: expect.stringContaining('takes no pictures'), ms: null })
    expect(vendors.seen).toHaveLength(2)
  })
  test('one that takes them by its settings needs no hint', async () => {
    expect((await tried({ sees: true })).lines.picture).toMatchObject({ state: 'yes', message: null })
  })
  test.each<[string, VendorPlan]>([
    ['guesses', { kind: 'text', text: ['I see the number 12.'] }],
    // it is asked once more without the picture, as an agent is, and cannot know the number then
    ['is refused it', { kind: 'error', status: 400, code: 'invalid_request', message: 'This model does not support image input.' }],
  ])('one that %s cannot read them, and no operator hears of it', async (_, plan) => {
    const { states, lines } = await tried({ others: { [PICTURE]: plan } })
    expect(states).toEqual({ ...ALL, picture: 'no' })
    expect(lines.picture!.message).toMatch(/number|image/)
    expect(notices).toEqual([])
  })
})

describe('a shape', () => {
  test.each<[string, string[], RegExp]>([
    ['words around it', ['Here it is: ', '{"order":"A-17","items":3,"paid":true}'], /not one JSON value/],
    ['a field of another kind', ['{"order":"A-17",', '"items":"three","paid":true}'], /items/],
    ['a field that is missing', ['{"order":"A-17",', '"items":3}'], /paid/],
    ['nothing', [''], /empty/],
  ])('%s is no answer in a shape', async (_, text, says) => {
    const { states, lines } = await tried({ others: { [SHAPE]: { kind: 'text', text } } })
    expect(states).toMatchObject({ tool: 'yes', shape: 'no', picture: 'yes' })
    expect(lines.shape!.message).toMatch(says)
    // the answer of an agent is sent back with what the model has to do now, and a person reads only what was wrong
    expect(lines.shape!.message).not.toMatch(/Answer with|\n/)
  })
  test('in a fence it is one, as for an agent', async () => {
    expect((await tried({ others: { [SHAPE]: { kind: 'text', text: ['```json\n', '{"order":"A-17","items":3,"paid":true}', '\n```'] } } })).states).toEqual(ALL)
  })
  test('all words at once are no stream', async () => {
    const { states, lines } = await tried({ others: { [SHAPE]: { kind: 'text', text: ['{"order":"A-17","items":3,"paid":true}'] } } })
    expect(states).toEqual({ ...ALL, stream: 'no' })
    expect(lines.stream!.message).toContain('at once')
  })
})

describe('when something fails', () => {
  test('a model without tools says so, and is asked the others all the same', async () => {
    const { first, states, lines } = await tried({ others: { [TOOL]: { kind: 'text', text: ['ready'] } } })
    expect(first.kind).toBe('answer')
    expect(states).toEqual({ ...ALL, tool: 'no' })
    expect(lines.tool!.message).toContain('did not call the tool')
  })
  test('without an answer to the first question nothing else is asked, and nothing else is said', async () => {
    const { first, states, lines } = await tried({ others: { [TOOL]: { kind: 'error', status: 401, message: `The key sk-${MARKER}-chat is wrong` } } })
    expect(first).toMatchObject({ kind: 'failed', code: 'not_allowed' })
    expect(states).toEqual({ answers: 'no', shape: 'not_tested', stream: 'not_tested', picture: 'not_tested', tool: 'not_tested' })
    expect(vendors.seen).toHaveLength(1)
    expect(JSON.stringify([lines, first])).not.toContain(MARKER)
  })
  test.each([
    ['its key runs out', { kind: 'error', status: 401, message: `The key sk-${MARKER}-chat has expired` }, 'not_allowed'],
    ['somebody takes the model away', { kind: 'error', status: 404, code: 'model_not_found', message: 'There is no such model' }, 'model_gone'],
  ] as Array<[string, VendorPlan, string]>)('%s after the first question: the model cannot do its work, and what the first one cost is not forgotten', async (_what, plan, code) => {
    const { first, states, lines, costUsd } = await tried({ others: { [SHAPE]: plan, [PICTURE]: plan } })
    expect(first).toMatchObject({ kind: 'failed', code })
    expect(states).toEqual({ answers: 'no', shape: 'not_tested', stream: 'not_tested', picture: 'not_tested', tool: 'not_tested' })
    expect(Number(costUsd)).toBeGreaterThan(0)
    expect(JSON.stringify([lines, first])).not.toContain(MARKER)
  })
  test('a picture alone that is refused says nothing about the rest', async () => {
    const { first, states, lines } = await tried({ others: { [PICTURE]: { kind: 'error', status: 403, message: 'Pictures are not allowed for this project' } } })
    expect(first.kind).toBe('answer')
    expect(states).toEqual({ ...ALL, picture: 'not_tested' })
    expect(lines.picture!.message).toMatch(/./)
  })
  test('a limit of the vendor between two questions says nothing about the model', async () => {
    const limit: VendorPlan = { kind: 'error', status: 429, message: 'Too many requests' }
    const { first, states, lines } = await tried({ others: { [SHAPE]: limit, [PICTURE]: limit } })
    expect(first.kind).toBe('answer')
    expect(states).toEqual({ answers: 'yes', tool: 'yes', shape: 'not_tested', stream: 'not_tested', picture: 'not_tested' })
    expect(lines.shape!.message).toMatch(/./)
  })
})
