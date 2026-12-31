/** The makers of models behind a proxy and with TLS, as the Runtime reaches them (BLD-1, #2200). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { askMaker } from '../../../packages/agent-runtime/src/models/index.ts'
import { madeUpModelsOf } from '../../../packages/agent-runtime/src/testing/made-up-makers.ts'
import { MAKER_IDS, type MakerId, makerOf, MODEL_MAKERS } from '../../../packages/agent-spec/src/model-makers/index.ts'
import { type ModelMakers, parseArgs, startModelMakers } from '../fake-model-makers.ts'
import { MODEL_MAKER_HOSTS } from '../fake-model-makers/hosts.ts'

const folder = mkdtempSync(join(tmpdir(), 'made-up-makers-'))
let running: ModelMakers
beforeAll(async () => void (running = await startModelMakers({ folder })))
afterAll(async () => {
  await running.close()
  rmSync(folder, { recursive: true, force: true })
})
/** As the network of the Runtime does it: the proxy by the name of the host, and the authority that it trusts. */
const through = ((url: string | URL | Request, init?: RequestInit) => fetch(url as string, { ...init, proxy: running.url, tls: { ca: readFileSync(join(folder, 'authority.pem'), 'utf8') } } as RequestInit)) as typeof fetch
const own = async (method: string, path: string, body?: unknown, type = 'application/json') => {
  const answer = await fetch(`${running.url}${path}`, { method, ...(body !== undefined && { headers: { 'content-type': type }, body: JSON.stringify(body) }) })
  return { status: answer.status, body: (await answer.json()) as any }
}
const listOf = (maker: MakerId, key = running.makers.keyOf(maker)) => {
  const { kind, addresses } = makerOf(maker)
  const connection = { kind, maker, address: addresses[0]!.address!, key: { kept: 'new', part: 'key' }, labels: [], firstAnswerWithin: 120, nextPieceWithin: 120 } as unknown as Parameters<typeof askMaker>[0]['connection']
  return askMaker({ name: 'new', connection, secrets: { read: async () => key }, fetch: through, signal: AbortSignal.timeout(20_000), today: '2026-12-31' })
}

test('the names are those of every maker, so nothing goes to a real one', () => {
  expect([...MODEL_MAKER_HOSTS]).toEqual([...new Set(MODEL_MAKERS.flatMap(({ addresses }) => addresses.flatMap(({ address }) => (address === null ? [] : [new URL(address).host]))))] as never)
})

test('each maker gives its list to whoever has the key that stands under /_dev, and under its real name', async () => {
  const { makers } = (await own('GET', '/_dev')).body
  expect(makers.map(({ maker }: { maker: string }) => maker)).toEqual([...MAKER_IDS])
  for (const { maker, key, models } of makers as Array<{ maker: MakerId; key: string; models: string[] }>) {
    const answer = await listOf(maker, key)
    if (answer.kind !== 'list') throw new Error(`${maker}: ${JSON.stringify(answer)}`)
    expect([maker, models.length > 0, answer.models.length > 0]).toEqual([maker, true, true])
  }
  expect(await listOf('groq', 'gsk_somebody-typed-this')).toMatchObject({ kind: 'failed', code: 'not_allowed' })
  expect(running.makers.refused).toEqual([])
})

test('its models play the agents of the examples and pass the test of a model', async () => {
  const [model] = madeUpModelsOf('groq')
  const ask = async (messages: object[], tools?: object[]) => {
    const answer = await through('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${running.makers.keyOf('groq')}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, messages, stream: true, stream_options: { include_usage: true }, ...(tools && { tools }) }) })
    return `${answer.status} ${await answer.text()}`
  }
  const note = { type: 'function', function: { name: 'note', parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } } }
  expect(await ask([{ role: 'user', content: 'Call the tool "note" with the word "ready".' }], [note])).toContain('"name":"note"')
  expect(await ask([{ role: 'user', content: 'Hello' }])).toMatch(/^200 /)
})

test('somebody can plan what goes wrong, take the list away, and make it long', async () => {
  expect((await own('POST', '/_dev/trouble', { maker: 'groq', what: ['limit'] }, 'text/plain')).status).toBe(415)
  expect((await own('POST', '/_dev/list', { maker: 'nobody' })).status).toBe(400)
  for (const what of ['limit', ['too late']]) expect((await own('POST', '/_dev/trouble', { maker: 'groq', what })).status).toBe(400)
  await own('POST', '/_dev/list', { maker: 'groq', status: 404 })
  expect(await listOf('groq')).toMatchObject({ kind: 'no_list' })
  for (const maker of ['groq', 'google-gemini', 'together', 'cohere'] as const) {
    await own('POST', '/_dev/list', { maker, more: 1_000 })
    const { models } = (await listOf(maker)) as { models: unknown[] }
    expect([maker, models.length > 900]).toEqual([maker, true])
    await own('POST', '/_dev/list', { maker })
  }
  expect(((await listOf('groq')) as { models: unknown[] }).models.length).toBeLessThan(10)
})

test('any other host is refused', async () => {
  await expect(through('https://example.com/')).rejects.toThrow()
  expect(running.refused).toContain('example.com:443')
})

test('says what is wrong with its options', () => {
  expect(parseArgs(['--keep', '/tmp/x'], {})).toEqual({ port: 4175, keep: '/tmp/x' })
  expect(() => parseArgs([], {})).toThrow('--keep')
  expect(() => parseArgs(['--port', 'x', '--keep', 'y'], {})).toThrow('--port')
  expect(() => parseArgs(['--other', 'x'], {})).toThrow('is not an option')
})
