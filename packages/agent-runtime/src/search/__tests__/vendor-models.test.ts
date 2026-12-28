/** The models of vendors that make vectors (#1994), against made-up vendors that refuse what the real ones refuse. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { systemClock } from '../../clock/index.ts'
import type { Fetch } from '../../http/index.ts'
import { readModelSettings } from '../../models/index.ts'
import { localSecrets } from '../../secrets/local.ts'
import { type EmbeddingVendors, startEmbeddingVendors } from '../../testing/index.ts'
import { createVectorModels, VectorProblem, type VectorModel } from '../index.ts'

let vendors: EmbeddingVendors
beforeAll(() => {
  vendors = startEmbeddingVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const env = (): Record<string, string> => ({
  KEY: 'made-up-key', WRONG: 'another-key', AWS_ID: 'MADEUP', AWS_SECRET: 'made-up-secret',
  GOOGLE: JSON.stringify({ client_email: 'runtime@example.test', private_key_id: 'x', private_key: privateKey, token_uri: `${vendors.address}/token` }),
})
const key = { env: 'KEY' }
const connections = () => {
  const { address } = vendors
  return {
    openai: { kind: 'openai-compatible', address: `${address}/v1`, key },
    wrong: { kind: 'openai-compatible', address: `${address}/v1`, key: { env: 'WRONG' } },
    missing: { kind: 'openai-compatible', address: `${address}/v1`, key: { env: 'NOT_THERE' } },
    nobody: { kind: 'openai-compatible', address: 'http://127.0.0.1:9/v1', key: 'none' },
    azure: { kind: 'azure-openai', address, key },
    'azure-old': { kind: 'azure-openai', address, key, apiVersion: '2024-10-21' },
    vertex: { kind: 'google-vertex', project: 'made-up', location: 'europe-west4', address, access: { serviceAccount: { env: 'GOOGLE' } } },
    bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: { key } },
    'bedrock-signed': { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_SECRET' } } },
    'bedrock-wrong': { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'WRONG' } } },
    'bedrock-machine': { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: 'machine' },
  }
}
function modelsWith(embedding: Record<string, unknown>) {
  const reading = readModelSettings({ connections: connections(), areas: { finance: { embedding } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return createVectorModels({ connectionsOf: () => reading.settings.connections, choiceOf: (area) => reading.settings.areas[area]?.embedding, secrets: localSecrets(env()), network: { fetch: fetch as Fetch } as never, clock: systemClock })
}
const modelOf = (embedding: Record<string, unknown>): VectorModel => modelsWith(embedding).of('finance')!.model
const never = new AbortController().signal
const problemOf = async (work: Promise<unknown>): Promise<VectorProblem> => {
  const err = await work.then(() => null, (reason: unknown) => reason)
  if (!(err instanceof VectorProblem)) throw new Error(`no VectorProblem: ${String(err)}`)
  return err
}
const lengthOf = (vector: Float32Array): number => Math.hypot(...vector)

const ALL = [
  ['openai', { connection: 'openai', model: 'text-embedding-3-large', dimensions: 1024 }, 1024],
  ['openai without a size', { connection: 'openai', model: 'text-embedding-3-small' }, 1536],
  ['azure', { connection: 'azure', model: 'deployment', knownAs: 'text-embedding-3-large', dimensions: 256 }, 256],
  ['azure with a version', { connection: 'azure-old', model: 'deployment' }, 1536],
  ['vertex', { connection: 'vertex', model: 'gemini-embedding-001', dimensions: 768 }, 768],
  ['vertex, five texts at once', { connection: 'vertex', model: 'text-multilingual-embedding-002', dimensions: 512 }, 512],
  ['vertex, the way of the newer models', { connection: 'vertex', model: 'gemini-embedding-2', dimensions: 1536 }, 1536],
  ['titan', { connection: 'bedrock', model: 'amazon.titan-embed-text-v2:0', dimensions: 512 }, 512],
  ['titan 1', { connection: 'bedrock', model: 'amazon.titan-embed-text-v1' }, 1536],
  ['titan, signed', { connection: 'bedrock-signed', model: 'amazon.titan-embed-text-v2:0' }, 1024],
  ['cohere 4', { connection: 'bedrock', model: 'eu.cohere.embed-v4:0', dimensions: 1024 }, 1024],
  ['cohere 3, signed', { connection: 'bedrock-signed', model: 'cohere.embed-multilingual-v3' }, 1024],
] as const

describe.each(ALL)('%s', (_name, choice, numbers) => {
  test('gives a vector for a question and for each text, in their order and with the length 1', async () => {
    const model = modelOf(choice)
    const question = (await model.question('Wie lange dauert die Erstattung?', never))!
    expect(question).toHaveLength(numbers)
    expect(lengthOf(question)).toBeCloseTo(1, 5)
    const texts = ['We refund within 14 days.', 'Everyone has 25 days of holiday.', 'An outage is announced.', 'Shipping takes a day.', 'The price is on the page.'].slice(0, model.atOnce).map((text) => ({ heading: 'Handbook\nRules', text }))
    const { vectors, tokens } = await model.passages(texts, never)
    expect(vendors.refused).toEqual([])
    expect(vectors).toHaveLength(texts.length)
    expect(tokens).toBeGreaterThan(0)
    const likeness = vectors.map((vector) => vector!.reduce((sum, n, i) => sum + n * question[i]!, 0))
    // the first one is about the same as the question
    expect(likeness.indexOf(Math.max(...likeness))).toBe(0)
    for (const vector of vectors) expect(lengthOf(vector!)).toBeCloseTo(1, 5)
    expect(model).toMatchObject({ isHere: false, least: null })
  })

  test('takes as many texts, and as long ones, as this program sends', async () => {
    const model = modelOf(choice)
    const { vectors } = await model.passages(Array.from({ length: model.atOnce }, (_, i) => ({ heading: `${'A long title '.repeat(40)}\nPage ${i}`, text: 'word '.repeat(320) })), never)
    expect(vendors.refused).toEqual([])
    expect(vectors).toHaveLength(model.atOnce)
  })
})

describe('what a vendor answers', () => {
  const choice = { connection: 'openai', model: 'text-embedding-3-small' }
  const ask = (more: Record<string, unknown> = {}) => problemOf(modelOf({ ...choice, ...more }).question('A question that nobody may repeat', never))

  test('with an error becomes a sentence that says what to do, without the question and without a key', async () => {
    vendors.plan(Response.json({ error: { code: 'rate_limit_exceeded', message: 'A question that nobody may repeat' } }, { status: 429, headers: { 'retry-after': '17' } }))
    const busy = await ask()
    expect(busy).toMatchObject({ code: 'too_many', retryAfterMs: 17_000, message: 'The model "text-embedding-3-small" of the connection "openai" takes no more requests for now. It answered 429 (rate_limit_exceeded).' })
    const codes: Array<[number, string]> = [[400, 'bad_request'], [401, 'not_allowed'], [403, 'not_allowed'], [404, 'model_gone'], [408, 'away'], [500, 'away'], [503, 'away'], [307, 'bad_request']]
    for (const [status, code] of codes) {
      vendors.plan(new Response(JSON.stringify({ message: 'A question that nobody may repeat, made-up-key' }), { status, headers: { location: 'http://127.0.0.1:9' } }))
      const problem = await ask()
      expect({ status, code: problem.code }).toEqual({ status, code: code as never })
      expect(problem.message).not.toMatch(/nobody may repeat|made-up-key|127\.0\.0\.1/)
    }
  })

  test('that is no vector is a bad answer', async () => {
    const bodies = ['no JSON', '{}', '{"data":[]}', '{"data":[{"index":0,"embedding":[]}]}', '{"data":[{"index":0,"embedding":["a"]}]}', '{"data":[{"index":0,"embedding":[1]},{"index":1,"embedding":[1]}]}', `{"data":[{"index":0,"embedding":[${'1,'.repeat(4000)}1]}]}`]
    for (const body of bodies) {
      vendors.plan(new Response(body))
      expect({ body: body.slice(0, 60), code: (await ask()).code }).toEqual({ body: body.slice(0, 60), code: 'bad_answer' })
    }
    // only zeros have no direction: the text is found by its words, and nobody asks again and again
    vendors.plan(Response.json({ data: [{ index: 0, embedding: [0, 0, 0] }] }))
    expect(await modelOf(choice).question('x', never)).toBeNull()
  })

  test('when nobody is there, the connection breaks, or the key is wrong or missing', async () => {
    expect(await ask({ connection: 'nobody' })).toMatchObject({ code: 'away', message: 'There is no connection to the model "text-embedding-3-small" of the connection "nobody".' })
    expect((await ask({ connection: 'wrong' })).code).toBe('not_allowed')
    const missing = await ask({ connection: 'missing' })
    expect(missing.code).toBe('not_allowed')
    expect(missing.message).toContain('NOT_THERE')
    vendors.reset()
    expect((await problemOf(modelOf({ connection: 'bedrock-signed', model: 'made-up.nothing' }).question('', never))).code).toBe('bad_request')
  })

  test('to a machine: Bedrock takes the role of the container, and says what to look at when there is none', async () => {
    const names = ['AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_AUTHORIZATION_TOKEN', 'AWS_EC2_METADATA_DISABLED', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE']
    const before = names.map((name) => [name, process.env[name]] as const)
    const machine = (given: Record<string, string>) => {
      for (const name of names) delete process.env[name]
      Object.assign(process.env, { AWS_EC2_METADATA_DISABLED: 'true', AWS_CONFIG_FILE: '/dev/null', AWS_SHARED_CREDENTIALS_FILE: '/dev/null', ...given })
    }
    try {
      machine({ AWS_CONTAINER_CREDENTIALS_FULL_URI: `${vendors.address}/role`, AWS_CONTAINER_AUTHORIZATION_TOKEN: 'made-up-pod' })
      expect(await modelOf({ connection: 'bedrock-machine', model: 'amazon.titan-embed-text-v2:0' }).question('x', never)).toHaveLength(1024)
      expect(vendors.seen.at(-1)!.headers.get('x-amz-security-token')).toBe('made-up-session')
      machine({})
      const problem = await problemOf(modelOf({ connection: 'bedrock-machine', model: 'amazon.titan-embed-text-v2:0' }).question('x', never))
      expect(problem.code).toBe('not_allowed')
      expect(problem.message).toMatch(/^this machine has no identity in AWS \(\w+\)\. Look at "models\.connections\.bedrock-machine\.access" in the settings\.$/)
    } finally {
      for (const [name, value] of before) if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    expect((await problemOf(modelOf({ connection: 'bedrock-wrong', model: 'amazon.titan-embed-text-v2:0' }).question('x', never))).code).toBe('not_allowed')
  })

  test('after somebody stopped is the stop, and no problem of the model', async () => {
    const over = new AbortController()
    over.abort(new Error('stopped'))
    await expect(modelOf(choice).question('x', over.signal)).rejects.toThrow('stopped')
  })
})

describe('the model of an area', () => {
  test('is known by its vendor, its name and its size: two of them are never mixed', () => {
    const names = ALL.map(([, choice]) => modelOf(choice).name)
    expect(new Set(names).size).toBe(names.length)
    expect(modelOf({ connection: 'bedrock', model: 'amazon.titan-embed-text-v2:0' }).name).toBe(modelOf({ connection: 'bedrock-signed', model: 'amazon.titan-embed-text-v2:0' }).name)
    expect(modelOf({ connection: 'azure', model: 'my-deployment', knownAs: 'text-embedding-3-large', dimensions: 256 }).name).toBe(modelOf(ALL[2][1]).name)
    expect(modelOf({ connection: 'openai', model: 'a', dimensions: 256 }).name).not.toBe(modelOf({ connection: 'openai', model: 'a', dimensions: 512 }).name)
  })

  test('can be asked again after the settings name another one, while its connection leads to the same place', () => {
    const models = modelsWith({ connection: 'openai', model: 'new' })
    const { model, uses } = modelsWith({ connection: 'openai', model: 'old' }).of('finance')!
    expect(models.again('finance', model.name, uses)?.name).toBe(model.name)
    expect(models.again('finance', model.name, { ...uses, connection: 'nobody' })).toBeNull()
    expect(models.again('finance', model.name, { ...uses, connection: 'not there' })).toBeNull()
    expect(models.of('sales')).toBeNull()
    expect(models.of('constructor')).toBeNull()
  })

  test('says to models that want it what a text is for', async () => {
    const model = modelOf({ connection: 'openai', model: 'intfloat/multilingual-e5-large' })
    await model.question('How long?', never)
    await model.passages([{ heading: 'Rules', text: 'Two days.' }], never)
    expect(vendors.seen.map(({ body }) => body.input)).toEqual([['query: How long?'], ['passage: Rules\nTwo days.']])
  })
})
