/** The model that reads what was found once more (KBS-4): of a vendor, against made-up ones that refuse what the real ones refuse, and the small one on this machine. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Finder, wordsOf } from '@nexgile/agent-spec/documents'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { systemClock } from '../../clock/index.ts'
import type { Fetch } from '../../http/index.ts'
import { readModelSettings } from '../../models/index.ts'
import { localSecrets } from '../../secrets/local.ts'
import { type EmbeddingVendors, startEmbeddingVendors } from '../../testing/index.ts'
import { createVectorModels, type VectorModelsParts } from '../models.ts'
import { pieceFor, type SortingModel } from '../sorting.ts'
import { VectorProblem } from '../vectors.ts'

let vendors: EmbeddingVendors
const folder = mkdtempSync(join(tmpdir(), 'nexgile-sorting-'))
beforeAll(() => {
  vendors = startEmbeddingVendors()
})
afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await vendors.close()
})
beforeEach(() => vendors.reset())

const never = new AbortController().signal
const key = { env: 'KEY' }
const connections = () => ({
  own: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key, labels: ['eu'] },
  wrong: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'WRONG' } },
  missing: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'NOT_THERE' } },
  nobody: { kind: 'openai-compatible', address: 'http://127.0.0.1:9/v1', key: 'none' },
  bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', address: vendors.address, access: { key } },
  'bedrock-signed': { kind: 'amazon-bedrock', region: 'eu-central-1', address: vendors.address, access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_SECRET' } } },
  azure: { kind: 'azure-openai', address: vendors.address, key },
  here: { kind: 'on-this-machine', folder: join(folder, 'granite') },
})
const modelsWith = (roles: Record<string, unknown>, more: Partial<VectorModelsParts> = {}) => {
  const reading = readModelSettings({ connections: connections(), areas: { finance: roles } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const { settings } = reading
  return createVectorModels({
    connectionsOf: () => settings.connections, choiceOf: (area) => settings.areas[area]?.embedding, sortingChoiceOf: (area) => settings.areas[area]?.['search-sorting'],
    secrets: localSecrets({ KEY: 'made-up-key', WRONG: 'another-key', AWS_ID: 'MADEUP', AWS_SECRET: 'made-up-secret' }), network: { fetch: fetch as Fetch } as never, clock: systemClock, ...more,
  })
}
const sorterOf = (sorting: Record<string, unknown>): SortingModel => modelsWith({ 'search-sorting': sorting }).sorting('finance')!
const problemOf = async (work: Promise<unknown>): Promise<VectorProblem> => {
  const err = await work.then(() => null, (reason: unknown) => reason)
  if (!(err instanceof VectorProblem)) throw new Error(`no VectorProblem: ${String(err)}`)
  return err
}
const TEXTS = ['The price of a towel.', 'A refund for the night.', 'The delivery of a parcel.']

describe('A model of a vendor', () => {
  for (const [name, choice] of [['a server of one\'s own', { connection: 'own', model: 'reader-1' }], ['Bedrock', { connection: 'bedrock', model: 'cohere.rerank-v3-5:0' }], ['Bedrock, signed', { connection: 'bedrock-signed', model: 'cohere.rerank-v3-5:0' }]] as const) {
    test(`${name}: gives a number for each text in the order of the texts, with one request`, async () => {
      const scores = await sorterOf(choice).scores('reimbursement', TEXTS, never)
      expect(vendors.refused).toEqual([])
      expect(vendors.seen).toHaveLength(1)
      expect(scores).toHaveLength(3)
      expect(scores.indexOf(Math.max(...scores))).toBe(1)
    })
  }

  test('is not there for an area that the rules of the organisation keep from it, and one on this machine asks them too', () => {
    const asked: unknown[] = []
    const whyNot: VectorModelsParts['whyNot'] = ({ model, knownAs }, { kind }, at) => (asked.push([model, knownAs, kind, at]), kind === 'on-this-machine' ? null : 'The rules of the organization do not allow it.')
    expect(modelsWith({ 'search-sorting': { connection: 'own', model: 'reader-1', knownAs: 'reader-large' } }, { whyNot }).sorting('finance')).toBeNull()
    expect(modelsWith({ embedding: { connection: 'here', model: 'granite-embedding-311m-multilingual-r2' } }, { whyNot, sortsHere: { command: ['never'] } }).sorting('finance')).not.toBeNull()
    expect(asked).toEqual([['reader-1', 'reader-large', 'openai-compatible', { areaId: 'finance', name: 'own' }], ['granite-embedding-311m-multilingual-r2', undefined, 'on-this-machine', { areaId: 'finance', name: 'here' }]])
  })

  test('says who it is, what holds for it, and how much it reads', () => {
    const one = sorterOf({ connection: 'own', model: 'reader-1' })
    expect(one).toMatchObject({ name: `${new URL(vendors.address).host}/reader-1`, isHere: false, labels: ['eu'], reads: 50, letters: null })
    // two areas with the same model have one together
    const models = modelsWith({ 'search-sorting': { connection: 'own', model: 'reader-1' } })
    expect(models.sorting('finance')).toBe(models.sorting('finance'))
  })

  test('that refuses, or does not answer, is a problem that says no text and no key', async () => {
    const at = async (connection: string, answer?: Response) => {
      if (answer) vendors.plan(answer)
      const { code, message } = await problemOf(sorterOf({ connection, model: 'reader-1' }).scores('secret question', ['secret text'], never))
      expect(message).not.toMatch(/secret|made-up-key|another-key/)
      return code
    }
    expect([await at('wrong'), await at('missing'), await at('nobody')]).toEqual(['not_allowed', 'not_allowed', 'away'])
    expect([await at('own', new Response('', { status: 503 })), await at('own', new Response('', { status: 404 })), await at('own', new Response('no json'))]).toEqual(['away', 'model_gone', 'bad_answer'])
  })

  test('that forgets a text, names one that is not there, or says no number gives no order', async () => {
    for (const results of [undefined, [], [{ index: 0, relevance_score: 0.5 }], [{ index: 0, relevance_score: 0.5 }, { index: 7, relevance_score: 1 }], [{ index: 0, relevance_score: 0.5 }, { index: 1, relevance_score: 'high' }], [{ index: '0', relevance_score: 1 }, { index: 1, relevance_score: 1 }]]) {
      vendors.plan(Response.json({ results }))
      expect((await problemOf(sorterOf({ connection: 'own', model: 'reader-1' }).scores('q', ['a', 'b'], never))).code).toBe('bad_answer')
    }
  })

  test('is asked no longer when nobody waits any more', async () => {
    const over = AbortSignal.abort(new Error('over'))
    expect(await sorterOf({ connection: 'own', model: 'reader-1' }).scores('q', ['a'], over).then(() => null, (err: Error) => err.message)).toBe('over')
  })

  test('that cannot sort is no choice for this role', () => {
    const reading = readModelSettings({ connections: connections(), areas: { finance: { 'search-sorting': { connection: 'azure', model: 'x' } } } })
    expect(reading.ok).toBe(false)
  })
})

describe('The model on this machine', () => {
  /** Files that only have to be there, and a program that answers in their place. */
  const program = join(folder, 'program.ts')
  const put = (name: string) => {
    mkdirSync(join(folder, name), { recursive: true })
    for (const file of ['model.onnx', 'tokenizer.json']) writeFileSync(join(folder, name, file), '')
  }
  const embedding = { connection: 'here', model: 'granite-embedding-311m-multilingual-r2' }

  test('comes with the one that makes vectors, when its files lie beside it, and nobody names it', async () => {
    put('granite')
    expect(modelsWith({ embedding }).sorting('finance')).toBeNull()
    put('hs-rerank-1')
    writeFileSync(program, `
      process.stdout.write(JSON.stringify({ ready: true }) + '\\n')
      for await (const line of console) { const { id, question, texts } = JSON.parse(line); process.stdout.write(JSON.stringify(question === 'none' ? { id, error: 'x' } : { id, scores: texts.map((one: string) => Number(one)) }) + '\\n'); if (question === 'die') process.exit(1) }`)
    const models = modelsWith({ embedding }, { sortsHere: { command: [process.execPath, program], freeBytes: () => 4e9 } })
    const one = models.sorting('finance')!
    expect(one).toMatchObject({ name: 'hs-rerank-1', isHere: true, labels: [], reads: 10 })
    expect(await one.scores('q', ['0.1', '0.8'], never)).toEqual([0.1, 0.8])
    expect((await problemOf(one.scores('none', ['1'], never))).code).toBe('bad_answer')
    expect(await one.scores('die', ['1'], never)).toEqual([1])
    await Bun.sleep(100)
    expect(await one.scores('q', ['1'], never)).toEqual([1])
    await models.close()
    expect((await problemOf(one.scores('q', ['1'], never))).code).toBe('away')
    // an area whose vectors come from a vendor has no model here, and one that names a role has the one that it names
    expect(modelsWith({ embedding: { connection: 'own', model: 'text-embedding-3-small' } }).sorting('finance')).toBeNull()
    expect(modelsWith({ embedding, 'search-sorting': { connection: 'own', model: 'reader-1' } }).sorting('finance')).toMatchObject({ isHere: false })
    expect(modelsWith({ embedding }).sorting('sales')).toBeNull()
  })
})

describe('What it reads of a long part', () => {
  const LONG = `${'The hotel has a garden and a pool. '.repeat(20)}A refund for the night is paid within 14 days. ${'Breakfast is served until ten. '.repeat(20)}`
  test('is the piece with the words of the question, and never more than it can read', () => {
    const piece = pieceFor(new Finder(wordsOf('refund night')), LONG, 200)
    expect(piece).toContain('A refund for the night is paid within 14 days.')
    expect(piece.length).toBeLessThanOrEqual(200)
  })
  test('is its beginning when no word of the question is in it, and all of a short one', () => {
    expect(pieceFor(new Finder(wordsOf('Erstattung')), LONG, 200)).toStartWith('The hotel has a garden')
    expect(pieceFor(new Finder(wordsOf('x')), 'Short.', 200)).toBe('Short.')
  })
  test('is cut hard when one sentence is longer than that, and there is always one', () => {
    expect(pieceFor(new Finder(wordsOf('x')), 'a'.repeat(1_000), 200)).toBe('a'.repeat(200))
    for (const text of [' '.repeat(300), '\n'.repeat(300), '。'.repeat(300)]) expect(pieceFor(new Finder(wordsOf('x')), text, 200).length).toBeLessThanOrEqual(200)
  })
})
