/** The command `try-models`, against made-up vendors on this machine. */
import { type ConnectionSettings, type ModelChoice, PRICE_LIST, pricesFor } from '@nexgile/agent-runtime/models'
import { goodAtTheTest, type MadeUpVendors, type SeenRequest, startEmbeddingVendors, startVendors, type VendorPlan } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../main.ts'
import { ENV, SOUND } from './sound-settings.ts'

let vendors: MadeUpVendors
let folder: string
beforeAll(async () => {
  vendors = await startVendors()
  folder = mkdtempSync(join(tmpdir(), 'try-models-'))
})
afterAll(async () => {
  await vendors.close()
  rmSync(folder, { recursive: true, force: true })
})
beforeEach(() => vendors.reset())

const isForTool = ({ body }: Pick<SeenRequest, 'body'>): boolean => JSON.stringify(body).includes('Call the tool')
/** Every model can do everything, but for what is said of it. */
const allGood = (but: (model: string, request: SeenRequest) => VendorPlan | null = () => null): void => {
  vendors.otherwise = (request) => but(String(request.body.model), request) ?? goodAtTheTest(request) ?? { kind: 'text' }
}
const LINES = [
  expect.stringMatching(/^ {7}answers in a shape: yes, \d+\.\d seconds$/),
  expect.stringMatching(/^ {7}sends its words while it writes them: yes, \d+\.\d seconds$/),
  expect.stringMatching(/^ {7}reads a picture: yes, \d+\.\d seconds\. .*"sees: true"/),
]

const PRICES = 'prices: { input: "3.00", output: "15.00" }'
async function tryModels(areas: string, env: Record<string, string> = { CLAUDE_KEY: 'MARKER-key' }, connections = '', area = ''): Promise<{ code: number; out: string[]; err: string[] }> {
  const path = join(folder, 'runtime.yaml')
  const models = areas && `models:
  connections:
    claude: { kind: anthropic, address: '${vendors.address}', key: { env: CLAUDE_KEY } }
    own: { kind: openai-compatible, address: '${vendors.address}/v1', key: none }
${connections}  areas:
${areas}`
  writeFileSync(path, SOUND.replace('    name: Finance\n', `    name: Finance\n${area}`) + models)
  const [out, err]: [string[], string[]] = [[], []]
  const code = await main(['try-models', '--settings', path], { out: (text) => out.push(text), err: (text) => err.push(text) }, { ...ENV, ...env })
  return { code, out, err }
}

test('each model is asked once, however many roles it has, and a tool call, the version and the cost are told', async () => {
  allGood((model, request) => (model === 'small' ? { kind: 'text', text: [isForTool(request) ? 'ready' : 'I do not know'] } : null))
  const { code, out, err } = await tryModels(`    finance:
      main: { connection: claude, model: big, ${PRICES} }
      reserve: { connection: own, model: small }
    sales:
      main: { connection: claude, model: big, ${PRICES} }
`)
  expect({ code, err }).toEqual({ code: 0, err: [] })
  expect(vendors.seen).toHaveLength(6)
  expect(out).toEqual([
    expect.stringMatching(/^ok {5}big on "claude" \(finance\.main, sales\.main\): answers and calls tools\. made-up-1-20260930, \d+\.\d seconds, 3000 tokens in and 75 out, 0\.\d+ US dollars$/),
    '       price: 3.00 in and 15.00 out, in US dollars for one million tokens (settings file)',
    ...LINES,
    expect.stringMatching(/^ok {5}small on "own" \(finance\.reserve\): answers, and did not call the tool .* its price is not known: write "prices" for it$/),
    expect.stringMatching(/^ {7}answers in a shape: no\. .*not one JSON value/),
    expect.stringMatching(/^ {7}sends its words while it writes them: no\. /),
    expect.stringMatching(/^ {7}reads a picture: no\. /),
  ])
})

test('each price of a model is told with the place where it comes from, also a price of 0 and two for the same model', async () => {
  allGood()
  const { code, out, err } = await tryModels(`    finance:
      main: { connection: claude, model: claude-haiku-4-5, prices: { input: "0", output: "0" } }
      judge: { connection: claude, model: claude-haiku-4-5, prices: { input: "0", output: "0", cacheRead: "0" } }
    sales:
      main: { connection: claude, model: claude-haiku-4-5 }
`)
  expect({ code, err }).toEqual({ code: 0, err: [] })
  const { input, output } = (await pricesFor({ kind: 'anthropic', address: 'https://api.anthropic.com' } as ConnectionSettings, { connection: 'claude', model: 'claude-haiku-4-5' } as ModelChoice)).prices!
  expect(out.filter((line) => line.includes(' price: '))).toEqual([
    '       price: 0 in and 0 out, in US dollars for one million tokens (settings file)',
    `       price: ${input} in and ${output} out, in US dollars for one million tokens (list of ${PRICE_LIST.day})`,
  ])
})

test('those of a list are asked too, each with its place and with the values of the role, and a value that one does not take is named', async () => {
  allGood((model, { body }) => (model === 'second' && body.temperature !== undefined ? { kind: 'error', status: 400, code: 'unsupported_value', message: "Unsupported value: 'temperature' does not support 0.4 with this model." } : null))
  const { code, out } = await tryModels(`    finance:
      main: { connection: own, model: first, temperature: 0.4, next: [{ connection: own, model: second }] }
`, undefined, undefined, '    features: [models]\n')
  expect(code).toBe(0)
  expect(vendors.seen.map(({ body }) => [body.model, body.temperature])).toEqual([['first', 0.4], ['first', 0.4], ['first', 0.4], ['second', 0.4], ['second', undefined], ['second', undefined], ['second', undefined]])
  expect(out[0]).toMatch(/^ok {5}first on "own" \(finance\.main\): answers and calls tools\. /)
  expect(out[4]).toMatch(/^ok {5}second on "own" \(finance\.main, number 2\): answers and calls tools\. .*\. It does not take temperature, so that is left out$/)
})

test('one that does not answer is told with its reason and without its key, and the others are asked all the same', async () => {
  vendors.plan({ kind: 'error', status: 401, message: 'The key MARKER-key is wrong' })
  const { code, out } = await tryModels(`    finance:
      main: { connection: claude, model: big }
      reserve: { connection: own, model: small }
`)
  expect(code).toBe(1)
  expect(out[0]).toMatch(/^FAILED big on "claude" \(finance\.main\): .*\(not_allowed\)$/)
  expect(out[1]).toStartWith('ok     small on "own"')
  expect(out.join('\n')).not.toContain('MARKER')
})

test('a model for the search by meaning makes the vectors of two texts, and one without its files says which folder is empty', async () => {
  const embeddings = startEmbeddingVendors()
  try {
    const { code, out } = await tryModels(`    finance:
      embedding: { connection: vectors, model: text-embedding-3-small, dimensions: 512 }
    sales:
      embedding: { connection: here, model: granite-embedding-311m-multilingual-r2 }
`, { CLAUDE_KEY: 'x', VECTORS_KEY: 'made-up-key' }, `    vectors: { kind: openai-compatible, address: '${embeddings.address}/v1', key: { env: VECTORS_KEY } }\n    here: { kind: on-this-machine, folder: ./no-files }\n`)
    expect(code).toBe(1)
    expect(out).toEqual([
      expect.stringMatching(/^ok {5}text-embedding-3-small on "vectors" \(finance\.embedding\): makes vectors of 512 numbers\. A question and its answer in another language have the likeness 0\.\d\d\. \d+\.\d seconds, 7 tokens for one text$/),
      'FAILED granite-embedding-311m-multilingual-r2 on "here" (sales.embedding): The files of the model "granite-embedding-311m-multilingual-r2" are not in the folder that the settings name. (not_there)',
    ])
    expect(embeddings.refused).toEqual([])
  } finally {
    await embeddings.close()
  }
})

test('a model that sorts puts the answer first, and one with the name of a model that writes is asked in its own way', async () => {
  const embeddings = startEmbeddingVendors()
  try {
    allGood()
    const roles = `    finance:
      main: { connection: own, model: reader }
      search-sorting: { connection: sorts, model: reader }
    sales:
      search-sorting: { connection: own, model: reader }
`
    const connections = `    sorts: { kind: openai-compatible, address: '${embeddings.address}/v1', key: { env: SORTS_KEY } }\n    here: { kind: on-this-machine, folder: ./no-files }\n`
    const { code, out } = await tryModels(roles, { CLAUDE_KEY: 'x', SORTS_KEY: 'made-up-key' }, connections)
    expect(code).toBe(1)
    expect(out[0]).toStartWith('ok     reader on "own" (finance.main): answers and calls tools.')
    expect(out[4]).toMatch(/^ok {5}reader on "sorts" \(finance\.search-sorting\): sorts texts, and put the answer to a question in another language first\. \d+\.\d seconds$/)
    expect(out[5]).toMatch(/^FAILED reader on "own" \(sales\.search-sorting\): /)
    const here = await tryModels('    sales:\n      search-sorting: { connection: here, model: hs-rerank-1 }\n', { CLAUDE_KEY: 'x', SORTS_KEY: 'x' }, connections)
    expect(here.out).toEqual(['FAILED hs-rerank-1 on "here" (sales.search-sorting): Its files are not in the folder beside the one that the settings name: docs/agents/search.md says how they come there. (not_there)'])
    expect(embeddings.refused).toEqual([])
  } finally {
    await embeddings.close()
  }
})

test('a key that is not there, and settings without a model', async () => {
  const missing = await tryModels('    finance:\n      main: { connection: claude, model: big }\n', {})
  expect(missing.code).toBe(1)
  expect(missing.out[0]).toContain('The variable CLAUDE_KEY is empty or not set.')
  expect(vendors.seen).toEqual([])
  expect(await tryModels('')).toMatchObject({ code: 1, err: [expect.stringContaining('name no model')] })
})
