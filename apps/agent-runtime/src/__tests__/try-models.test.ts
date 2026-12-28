/** The command `try-models`, against made-up vendors on this machine. */
import { startEmbeddingVendors, startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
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

const PRICES = 'prices: { input: "3.00", output: "15.00" }'
async function tryModels(areas: string, env: Record<string, string> = { CLAUDE_KEY: 'MARKER-key' }, connections = ''): Promise<{ code: number; out: string[]; err: string[] }> {
  const path = join(folder, 'runtime.yaml')
  const models = areas && `models:
  connections:
    claude: { kind: anthropic, address: '${vendors.address}', key: { env: CLAUDE_KEY } }
    own: { kind: openai-compatible, address: '${vendors.address}/v1', key: none }
${connections}  areas:
${areas}`
  writeFileSync(path, SOUND + models)
  const [out, err]: [string[], string[]] = [[], []]
  const code = await main(['try-models', '--settings', path], { out: (text) => out.push(text), err: (text) => err.push(text) }, { ...ENV, ...env })
  return { code, out, err }
}

test('each model is asked once, however many roles it has, and a tool call, the version and the cost are told', async () => {
  vendors.plan({ kind: 'tool', name: 'note', input: '{"word":"ready"}' }, { kind: 'text' })
  const { code, out, err } = await tryModels(`    finance:
      main: { connection: claude, model: big, ${PRICES} }
      reserve: { connection: own, model: small }
    sales:
      main: { connection: claude, model: big, ${PRICES} }
`)
  expect({ code, err }).toEqual({ code: 0, err: [] })
  expect(vendors.seen).toHaveLength(2)
  expect(out).toEqual([
    expect.stringMatching(/^ok {5}big on "claude" \(finance\.main, sales\.main\): answers and calls tools\. made-up-1-20260930, \d+\.\d seconds, 1000 tokens in and 25 out, 0\.\d+ US dollars$/),
    expect.stringMatching(/^ok {5}small on "own" \(finance\.reserve\): answers, and did not call the tool .* its price is not known: write "prices" for it$/),
  ])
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

test('a key that is not there, and settings without a model', async () => {
  const missing = await tryModels('    finance:\n      main: { connection: claude, model: big }\n', {})
  expect(missing.code).toBe(1)
  expect(missing.out[0]).toContain('The variable CLAUDE_KEY is empty or not set.')
  expect(vendors.seen).toEqual([])
  expect(await tryModels('')).toMatchObject({ code: 1, err: [expect.stringContaining('name no model')] })
})
