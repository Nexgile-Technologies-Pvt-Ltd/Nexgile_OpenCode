/**
 * What each question of the test of a model brought (CNX-2, #2010), on the page and from the command `try-models`: for the same settings they say the same,
 * whatever a model can or cannot do. Also the test of the two models of a search. With the real program and made-up vendors.
 */
import { goodAtTheTest, type MadeUpVendors, type SeenRequest, startEmbeddingVendors, startVendors, type VendorPlan } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { tryModels } from '../try-models.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const KEY = 'MARKER-71ce'
const MODELS = '/api/v1/areas/finance/models'
const PRICES = 'prices: { input: "3.00", output: "15.00" }'
interface Line {
  question: string
  state: string
  message: string | null
  ms: number | null
}

let vendors: MadeUpVendors
let embeddings: ReturnType<typeof startEmbeddingVendors>
let t: TestInstallation
let program: Program
let ada: TestCaller, otto: TestCaller, aud: TestCaller

/** One model for each way to be, so that both are asked about all of them at once. */
const SHAPE = 'The order A-17'
const PICTURE = 'Which number stands'
const about = ({ body }: SeenRequest, words: string): boolean => JSON.stringify(body).includes(words)
const WAYS: Record<string, (request: SeenRequest) => VendorPlan | null> = {
  good: () => null,
  'without-tools': (request) => (about(request, 'Call the tool') ? { kind: 'text', text: ['ready'] } : null),
  'talks-too-much': (request) => (about(request, SHAPE) ? { kind: 'text', text: ['Of course: ', '{"order":"A-17","items":3,"paid":true}'] } : null),
  'all-at-once': (request) => (about(request, SHAPE) ? { kind: 'text', text: ['{"order":"A-17","items":3,"paid":true}'] } : null),
  blind: (request) => (about(request, PICTURE) ? { kind: 'error', status: 400, code: 'invalid_request', message: 'This model does not support image input.' } : null),
  'soon-tired': (request) => (about(request, 'Call the tool') ? null : { kind: 'error', status: 429, message: 'Too many requests' }),
  'key-ends': (request) => (about(request, 'Call the tool') ? null : { kind: 'error', status: 401, message: `The key ${KEY} has expired` }),
  'no-json': () => ({ kind: 'no_json', text: '<html>Please sign in</html>' }),
  gone: () => ({ kind: 'error', status: 404, code: 'model_not_found', message: `There is no such model for the key ${KEY}` }),
  'wrong-key': () => ({ kind: 'error', status: 401, message: `The key ${KEY} is wrong` }),
}
const [first, ...others] = Object.keys(WAYS)

beforeAll(async () => {
  vendors = await startVendors()
  embeddings = startEmbeddingVendors()
  const models = `models:
  connections:
    house: { kind: openai-compatible, address: '${vendors.address}/v1', key: { env: HOUSE_KEY } }
    meanings: { kind: openai-compatible, address: '${embeddings.address}/v1', key: { env: MEANING_KEY } }
  areas:
    finance:
      main: { connection: house, model: ${first}, ${PRICES} }
${others.map((model) => `      ${model}: { connection: house, model: ${model}, ${PRICES} }`).join('\n')}
      embedding: { connection: meanings, model: text-embedding-3-small, dimensions: 512 }
      search-sorting: { connection: meanings, model: sorter }
`
  t = await createInstallation((text) => withFeatures('models', 'settings')(text) + models)
  Object.assign(t.env, { HOUSE_KEY: KEY, MEANING_KEY: 'made-up-key' })
  program = await t.start({ parts: () => [], env: { HOUSE_KEY: KEY, MEANING_KEY: 'made-up-key' } })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  aud = await addPerson(program, 'Aud', { finance: ['auditor'] })
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
  await embeddings?.close()
})
beforeEach(() => {
  vendors.reset()
  embeddings.reset()
  vendors.otherwise = (request) => WAYS[String(request.body.model)]!(request) ?? goodAtTheTest(request) ?? { kind: 'text' }
})

const pathOf = (role: string): string => `${MODELS}/roles/${role}/test`
const roleOf = async (name: string) => (await call(program, aud, 'GET', MODELS)).body.roles.find(({ role }: { role: string }) => role === name)
/** What it took is another number each time. */
const same = ({ state, message }: Pick<Line, 'state' | 'message'>) => ({ state, message })

test('the page and the command say the same of every model, whatever it can do', async () => {
  const out: string[] = []
  expect(await tryModels(t.settings(), { out: (text) => out.push(text), err: (text) => out.push(text) }, t.env)).toBe(1)
  const asked = vendors.seen.length
  const WORDS: Record<string, string> = { shape: 'answers in a shape', stream: 'sends its words while it writes them', picture: 'reads a picture' }
  /** The lines of the command below the first one, as the page has them. */
  const fromCommand = (model: string) => {
    const at = out.findIndex((line) => line.includes(` ${model} on "house"`))
    const more = out.slice(at + 1, out.findIndex((line, i) => i > at && /^\S/.test(line)))
    return {
      answers: out[at]!.startsWith('ok') ? 'yes' : 'no',
      tool: !out[at]!.startsWith('ok') ? 'not_tested' : out[at]!.includes('calls tools') ? 'yes' : 'no',
      ...Object.fromEntries(Object.entries(WORDS).flatMap(([question, words]) => {
        const said = more.map((line) => new RegExp(`^ {7}${words}: (yes|no|not tested)(?:, [\\d.]+ seconds)?(?:\\. (.*))?$`).exec(line)).find((found) => found)
        return said ? [[question, { state: said[1]!.replace(' ', '_'), message: said[2] ?? null }]] : []
      })),
    }
  }
  vendors.seen.length = 0
  // the price of the settings stands beside each model, on the page and here
  for (const model of Object.keys(WAYS)) {
    const at = out.findIndex((line) => line.includes(` ${model} on "house"`))
    const { price } = (await roleOf(model === first ? 'main' : model)).models[0]
    expect(price).toEqual({ input: '3.00', output: '15.00', from: 'settings', changed: null })
    expect(out[at + 1]).toBe(`       price: ${price.input} in and ${price.output} out, in US dollars for one million tokens (settings file)`)
  }
  const found: Record<string, object> = {}
  for (const model of Object.keys(WAYS)) {
    const { status, body } = await call(program, ada, 'POST', `${MODELS}/test`, { connection: 'house', model, prices: { input: '3.00', output: '15.00' } })
    expect({ model, status, state: body.state }).toEqual({ model, status: 200, state: 'over' })
    const lines: Record<string, Line> = Object.fromEntries(body.test.lines.map((line: Line) => [line.question, line]))
    const { answers, tool, ...more } = lines
    const answered = answers!.state === 'yes'
    // the command says the reason of a failure once, and not again for each question
    found[model] = { answers: answers!.state, tool: tool!.state, ...(answered && Object.fromEntries(Object.entries(more).map(([question, line]) => [question, same(line)]))) }
    expect({ model, ...fromCommand(model) }).toEqual({ model, ...(found[model] as object) } as never)
    if (!answered) expect(out.find((line) => line.includes(` ${model} on `))).toBe(`FAILED ${model} on "house" (finance.${model}): ${body.test.problem.message} (${body.test.problem.code})`)
    expect(JSON.stringify(body)).not.toContain(KEY)
  }
  expect(vendors.seen).toHaveLength(asked)
  expect(out.join('\n')).not.toContain(KEY)
  // and they are not all the same
  expect(found).toMatchObject({
    good: { answers: 'yes', tool: 'yes', shape: { state: 'yes' }, stream: { state: 'yes' }, picture: { state: 'yes' } },
    'without-tools': { answers: 'yes', tool: 'no', shape: { state: 'yes' }, picture: { state: 'yes' } },
    'talks-too-much': { tool: 'yes', shape: { state: 'no' } },
    'all-at-once': { shape: { state: 'yes' }, stream: { state: 'no' } },
    blind: { shape: { state: 'yes' }, picture: { state: 'no' } },
    'soon-tired': { answers: 'yes', tool: 'yes', shape: { state: 'not_tested' }, stream: { state: 'not_tested' }, picture: { state: 'not_tested' } },
    'key-ends': { answers: 'no', tool: 'not_tested' },
    'no-json': { answers: 'no', tool: 'not_tested' },
    gone: { answers: 'no', tool: 'not_tested' },
    'wrong-key': { answers: 'no', tool: 'not_tested' },
  })
}, 60_000)

test('what a test could not find out stays as the one before found it, with its date', async () => {
  await call(program, ada, 'POST', `${MODELS}/test`, { connection: 'house', model: 'good', prices: { input: '3.00', output: '15.00' } })
  const [{ test: before }] = (await roleOf('main')).models
  expect(before.lines.map(({ question }: Line) => question)).toEqual(['answers', 'tool', 'shape', 'stream', 'picture'])
  // now the vendor limits everything after the first question
  WAYS.good = WAYS['soon-tired']!
  try {
    const { body } = await call(program, ada, 'POST', `${MODELS}/test`, { connection: 'house', model: 'good', prices: { input: '3.00', output: '15.00' } })
    expect(body.test.lines.map(({ state }: Line) => state)).toEqual(['yes', 'yes', 'yes', 'yes', 'yes'])
    expect(body.test.lines.map(({ at }: { at: string }) => at === body.test.at)).toEqual([true, true, false, false, false])
    expect(body.test.lines.slice(2)).toEqual(before.lines.slice(2))
    expect((await roleOf('main')).models[0].test).toEqual(body.test)
  } finally {
    WAYS.good = () => null
  }
}, 30_000)

describe('the models of a search', () => {
  test('each is tested as the settings name it, and the list says how it ended', async () => {
    const vectors = await call(program, otto, 'POST', pathOf('embedding'))
    expect(vectors).toMatchObject({ status: 200, body: { state: 'over', test: { problem: null, by: { name: 'Otto' }, lines: [{ question: 'vectors', state: 'yes', message: expect.stringMatching(/^It makes vectors of 512 numbers\. .* likeness 0\.\d\d\.$/) }] } } })
    const sorts = await call(program, ada, 'POST', pathOf('search-sorting'))
    expect(sorts).toMatchObject({ status: 200, body: { state: 'over', test: { problem: null, lines: [{ question: 'sorts', state: 'yes' }] } } })
    expect((await roleOf('embedding')).models[0].test).toEqual(vectors.body.test)
    expect((await roleOf('search-sorting')).models[0].test).toEqual(sorts.body.test)
    expect(embeddings.refused).toEqual([])
  })

  test('the command says the same words', async () => {
    const out: string[] = []
    await tryModels(t.settings(), { out: (text) => out.push(text), err: (text) => out.push(text) }, t.env)
    for (const role of ['embedding', 'search-sorting']) {
      const { message } = (await roleOf(role)).models[0].test.lines[0]
      expect(out.find((line) => line.includes(`(finance.${role})`))).toContain(message.replace(/^It /, ''))
    }
  }, 60_000)

  test.each([
    ['a key that is refused', () => Response.json({ error: { message: `Incorrect API key provided: ${KEY}` } }, { status: 401 }), 'not_allowed'],
    ['an answer in a wrong form', () => new Response('<html>'), 'bad_answer'],
    ['an answer without vectors', () => Response.json({ data: [] }), 'bad_answer'],
  ])('%s is told with its reason and without the key', async (_, answer, code) => {
    embeddings.plan(answer())
    const { status, body } = await call(program, ada, 'POST', pathOf('embedding'))
    expect({ status, body }).toMatchObject({ status: 200, body: { state: 'over', test: { problem: { code }, lines: [{ question: 'vectors', state: 'no', message: body.test?.problem?.message }] } } })
    expect(JSON.stringify(body)).not.toContain(KEY)
  })

  test('a role that writes has the other test, and an area without such a model says so', async () => {
    expect((await call(program, ada, 'POST', pathOf('main'))).status).toBe(400)
    const sue = await addPerson(program, 'Sue', { sales: ['administrator'] })
    expect(await call(program, sue, 'POST', '/api/v1/areas/sales/models/roles/embedding/test')).toMatchObject({ status: 404, body: { error: { message: expect.stringContaining('"embedding"') } } })
  })

  test('who may only look is refused, and nothing is sent', async () => {
    expect((await call(program, aud, 'POST', pathOf('embedding'))).status).toBe(403)
    expect(embeddings.seen).toEqual([])
  })
})
