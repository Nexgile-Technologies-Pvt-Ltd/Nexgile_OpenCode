/** The models of the settings in the running program: made-up vendors on this machine, a key that nobody may see, and what operators are told. */
import type { ModelRequest } from '@nexgile/agent-runtime/contracts'
import type { PartInput } from '@nexgile/agent-spec/test-report'
import { madeUpPart, refundFiles } from '@nexgile/agent-runtime/releases/testing'
import { addStop, getRelease } from '@nexgile/agent-runtime/store'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'

const MARKER = 'MARKER-77c1'
let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let operator: TestCaller
let other: TestCaller
/** Everything that the API said. */
let said = ''

const PRICES = 'prices: { input: "3.00", output: "15.00" }'
const models = () => `models:
  connections:
    claude: { kind: anthropic, address: '${vendors.address}', key: { file: ./claude-key } }
    gpt: { kind: openai-compatible, address: '${vendors.address}/v1', key: { env: GPT_KEY } }
  areas:
    finance:
      main: { connection: claude, model: made-up/main:1, ${PRICES} }
      judge: { connection: gpt, model: made-up-judge, ${PRICES} }
`
beforeAll(async () => {
  vendors = await startVendors()
  t = await createInstallation((text) => text + models())
  await writeFile(join(t.folder, 'claude-key'), `${MARKER}-one\n`)
  program = await t.start({ env: {} })
  operator = await addPerson(program, 'Otto', { finance: ['operator'] })
  other = await addPerson(program, 'Ada', { sales: ['operator'] })
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
})
beforeEach(() => vendors.reset())

const ask = (more: Partial<ModelRequest> = {}) =>
  program.runtime.models.call({ areaId: 'finance', releaseDigest: 'made-up', role: 'main', instructions: 'You answer in one sentence.', messages: [{ role: 'user', text: 'Say hello.' }], tools: [], maxOutputTokens: 1_000, ...more })
const troubles = async (who: TestCaller = operator, area = 'finance', query = '') => {
  const answer = await call(program, who, 'GET', `/api/v1/areas/${area}/troubles${query}`)
  said += JSON.stringify(answer.body)
  return answer
}
const note = (id: string, times: number) => call(program, operator, 'POST', `/api/v1/areas/finance/troubles/${id}/note`, { times })

test('a role of an area is answered by the model that the settings name, and a changed key file counts for the next call', async () => {
  expect(await ask()).toMatchObject({ kind: 'answer', model: { connection: 'claude', model: 'made-up/main:1' } })
  expect(vendors.seen.at(-1)!.headers['x-api-key']).toBe(`${MARKER}-one`)
  await writeFile(join(t.folder, 'claude-key'), `${MARKER}-two`)
  await ask()
  expect(vendors.seen.at(-1)!.headers['x-api-key']).toBe(`${MARKER}-two`)
  // The other area has no model of its own, and never gets the one of finance
  expect(await ask({ areaId: 'sales' })).toMatchObject({ kind: 'failed', code: 'not_set_up' })
})

test('a model that its vendor took away is one entry for the operators of this area, until somebody has seen it', async () => {
  vendors.plan({ kind: 'error', status: 404, code: 'not_found_error', message: `No model for ${MARKER}-two` })
  expect(await ask()).toMatchObject({ kind: 'failed', code: 'model_gone' })
  const { status, body } = await troubles()
  expect(status).toBe(200)
  expect(body).toEqual({
    troubles: [{
      id: expect.any(String), code: 'model.model_gone', about: { connection: 'claude', model: 'made-up/main:1' }, message: expect.stringContaining('made-up/main:1'), firstAt: expect.any(String), lastAt: expect.any(String),
      times: 1, notedBy: null, notedAt: null, person: null, severity: null,
    }],
    more: false,
  })
  expect((await troubles(other, 'sales')).body.troubles).toMatchObject([{ code: 'model.not_set_up', about: { role: 'main' } }])
  expect((await troubles(other)).status).toBe(404)

  const [{ id }] = body.troubles as [{ id: string }]
  // Somebody who saw an older number has not seen that it happened again
  expect((await note(id, 2)).status).toBe(409)
  expect((await note(id, 1)).status).toBe(204)
  expect((await note(id, 1)).status).toBe(409)
  expect((await note('nothing', 1)).status).toBe(409)
  expect((await troubles()).body.troubles).toEqual([])
  expect((await troubles(operator, 'finance', '?withNoted=true')).body.troubles).toMatchObject([{ id, notedBy: operator.id }])
})

test('a key that is not there: the program starts and names the field, and the connection says so when it is needed', async () => {
  expect(t.lines.filter(({ event }) => event === 'model_key_missing')).toMatchObject([{ level: 'warn', field: 'models.connections.gpt.key', why: 'The variable GPT_KEY is empty or not set.' }])
  expect(await ask({ role: 'judge' })).toMatchObject({ kind: 'failed', code: 'not_set_up', message: expect.stringContaining('GPT_KEY') })
  expect(vendors.seen).toEqual([])
  expect((await troubles()).body.troubles).toMatchObject([{ code: 'model.not_set_up', about: { connection: 'gpt', model: 'made-up-judge' } }])
})

test('the reserve of an area answers while the main model is away, and only for a release whose tests passed with it', async () => {
  const withReserve = await t.start({ parts: () => [], env: {} }, t.settings((text) => text.replace('      judge: {', `      reserve: { connection: claude, model: made-up-small, ${PRICES} }\n      judge: {`)))
  const read = readPackage(refundFiles())
  if (!read.ok) throw new Error('The example package is broken')
  const pkg = read.package.model
  const part = (models: Record<string, string>, more = {}) => madeUpPart(pkg, models, new Date(), more)
  const install = async (parts: PartInput[]) => {
    const id = await installedRelease(withReserve, { tested: { parts } })
    return (await withReserve.runtime.store.inArea('finance', (tx) => getRelease(tx, id), 'test'))!.digest
  }
  const [main, reserve] = [part({ main: 'made-up/main:1' }), part({ main: 'made-up-small' }, { reserveFor: 'main' })]
  const answerFor = async (releaseDigest: string) => {
    vendors.reset()
    vendors.plan(...Array.from({ length: 3 }, () => ({ kind: 'error', status: 503 }) as const))
    return withReserve.runtime.models.call({ areaId: 'finance', releaseDigest, role: 'main', instructions: 'You answer in one sentence.', messages: [{ role: 'user', text: 'Say hello.' }], tools: [], maxOutputTokens: 1_000 })
  }
  expect(await answerFor(await install([main, reserve]))).toMatchObject({ kind: 'answer', model: { model: 'made-up-small' } })
  expect(await answerFor(await install([main]))).toMatchObject({ kind: 'failed' })
  expect(vendors.seen).toHaveLength(3)
  await withReserve.stop()
}, 40_000)

test('a person stops the model: nothing is sent, and the reserve would not be asked either', async () => {
  const { store, clock } = program.runtime
  await store.inArea('finance', (tx) => addStop(tx, { id: 's-1', covers: 'model', target: 'made-up/main:1', form: 'pause', reason: 'It invents invoices.', by: operator.id, at: clock.now() }))
  expect(await ask()).toMatchObject({ kind: 'failed', code: 'stopped', message: expect.stringContaining('It invents invoices.') })
  expect(vendors.seen).toEqual([])
})

test('no key and no secret of the settings is in a line of the log, in an answer of the API or in the database', async () => {
  expect(said).toContain('model_gone')
  expect(said).not.toContain(MARKER)
  expect(JSON.stringify(t.lines)).not.toContain(MARKER)
  const rows = await t.owner`select row_to_json(troubles)::text as row from troubles`
  expect(rows).toHaveLength(3)
  expect(JSON.stringify(rows)).not.toContain(MARKER)
})

test.each([
  ['a login without its proxy', "network: { proxyLogin: { env: DB_URL } }", 'network.proxyLogin: there is a login and no proxy'],
  ['a login that is not there', "network: { proxy: 'http://127.0.0.1:9', proxyLogin: { env: NOBODY_SET_THIS } }", 'network.proxyLogin: The variable NOBODY_SET_THIS is empty or not set.'],
  ['a certificate that is not there', 'network: { certificates: [./nothing.pem] }', 'network.certificates.0: the file ./nothing.pem cannot be read'],
  ['a key in place of a certificate', 'network: { certificates: [./claude-key] }', 'network.certificates.0: the file ./claude-key holds no certificate'],
])('%s ends the start before anything is opened', async (_name, network, says) => {
  const env = { ...t.env }
  const problem = await settingsError(t.start({ env }, t.settings((text) => `${text}${network}\n`)))
  expect(problem).toStartWith(`SettingsError: ${says}`)
  expect(problem).not.toContain(MARKER)
  expect(env).toEqual(t.env)
})
