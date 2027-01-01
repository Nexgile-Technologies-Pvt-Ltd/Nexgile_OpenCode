/** The connections of the settings in the program: in the database without their secrets, and used by its gateway against Ledgerly. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { RunScope, ToolCall } from '@nexgile/agent-runtime/contracts'
import { sealSecret } from '@nexgile/agent-runtime/secrets'
import { listConnectionRows, listConnections, listSecrets, putConnection, putSecret, type AreaTx } from '@nexgile/agent-runtime/store'
import { addTestRun, openConnections } from '@nexgile/agent-runtime/store/testing'
import { madeUpVault } from '@nexgile/agent-runtime/testing'
import { WorkerConnector } from '@nexgile/agent-runtime/workers'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { ConnectionsNow, createConnectors } from '../connectors-part.ts'
import type { Program } from '../program.ts'
import type { Runtime } from '../runtime.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
let business: FakeBusiness
let t: TestInstallation
let running: Program | undefined
beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  await writeFile(join(t.folder, 'ledger-key'), `${DEV_LEDGERLY.apiKeys.clerk}\n`)
})
afterEach(async () => {
  await running?.stop()
  running = undefined
  t.lines.length = 0
})
afterAll(async () => {
  await t.drop()
  await business.stop()
})

const LEDGERLY = () => `      ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { file: ./ledger-key } }\n`
const TOOLS = '      tools: { kind: mcp, settings: { url: https://tools.example.com/mcp, sign_in: bearer }, secret: { env: TOOLS_TOKEN } }\n'
/** Without the engine, of which one process can have only one. */
const start = async (connections: string, env: Record<string, string> = {}, more = ''): Promise<Runtime> => {
  await running?.stop()
  const settings = t.settings((text) => text.replace('  sales:\n', `    connections:\n${connections}  sales:\n`).concat(more))
  running = await t.start({ parts: ({ actions }) => [actions], env }, settings)
  return running.runtime
}
const rows = ({ store }: Runtime, area = 'finance') => store.inArea(area, async (tx: AreaTx) => ({ connections: await listConnectionRows(tx), secrets: await listSecrets(tx) }))

const INVOICE: Omit<ToolCall, 'areaId'> = {
  connection: 'ledgerly',
  operation: { method: 'GET', path: '/invoices/{id}' },
  input: { id: 'inv-1001' },
  outputSchema: { type: 'object', properties: { total: { type: 'string' } }, required: ['total'] },
  forPerson: null,
  attemptId: null,
  key: null,
  expectVersion: null,
  timeoutMs: 10_000,
}
async function invoice({ connectors }: Pick<Runtime, 'connectors'>, areaId = 'finance'): Promise<string> {
  const connector = await connectors.of(areaId, 'ledgerly')
  if (!connector) return 'no connection'
  const outcome = await connector.read({ ...INVOICE, areaId })
  return outcome.kind === 'done' ? JSON.stringify(outcome.output) : `${outcome.kind} ${outcome.code}`
}

test('the database has the settings and where each secret is, and never a secret', async () => {
  const first = await rows(await start(LEDGERLY() + TOOLS, { TOOLS_TOKEN: 'made-up-token-of-tools' }))
  expect(first.connections).toMatchObject([
    { name: 'ledgerly', kind: 'http', settings: { url: business.urls.ledgerly, sign_in: { header: 'X-Api-Key' } }, secret: 'ledgerly', changedBy: 'settings' },
    { name: 'tools', kind: 'mcp', settings: { url: 'https://tools.example.com/mcp', sign_in: 'bearer' }, secret: 'tools', changedBy: 'settings' },
  ])
  expect(first.secrets).toMatchObject([{ name: 'ledgerly', source: 'file', reference: join(t.folder, 'ledger-key'), version: 1 }, { name: 'tools', source: 'environment', reference: 'TOOLS_TOKEN', version: 1 }])
  const kept = JSON.stringify([await t.owner`select * from connections`, await t.owner`select * from secrets`, t.lines])
  for (const secret of [DEV_LEDGERLY.apiKeys.clerk, 'made-up-token-of-tools']) expect(kept).not.toContain(secret)
  expect(await rows(running!.runtime, 'sales')).toEqual({ connections: [], secrets: [] })

  // the same settings change nothing: no new version, and no other time
  const { store } = await start(LEDGERLY() + TOOLS, { TOOLS_TOKEN: 'made-up-token-of-tools' })
  expect(await rows(running!.runtime)).toEqual(first)
  // what the program works with is the same, and the log has nothing to say about a row
  expect(await store.inArea('finance', (tx) => listConnections(tx))).toEqual(first.connections)
  expect(t.lines.filter(({ event }) => event === 'connection_is_not_as_set')).toEqual([])
})

test('what changed in the settings changes, what they no longer name goes, and what somebody else put there stays', async () => {
  const { store } = await start(LEDGERLY() + TOOLS)
  const at = new Date('2026-12-04T10:00:00Z')
  await store.inArea('finance', async (tx) => {
    await putSecret(tx, { name: 'crm', source: 'vault', reference: 'kv/crm', by: 'olivia', at })
    await putSecret(tx, { name: 'spare', source: 'vault', reference: 'kv/spare', by: 'olivia', at })
    await putConnection(tx, { name: 'crm', kind: 'servicenow', settings: {}, secret: 'crm', by: 'olivia', at })
  })
  const before = await rows(running!.runtime)

  const after = await rows(await start(TOOLS.replace('sign_in: bearer', 'sign_in: { header: X-Token }').replace('TOOLS_TOKEN', 'OTHER_TOKEN')))
  expect(after.connections).toMatchObject([{ name: 'crm', changedBy: 'olivia' }, { name: 'tools', settings: { sign_in: { header: 'X-Token' } } }])
  expect(after.connections[0]).toEqual(before.connections[0]!)
  expect(after.secrets).toMatchObject([{ name: 'crm' }, { name: 'spare' }, { name: 'tools', reference: 'OTHER_TOKEN', version: 2 }])
  expect(t.lines.filter(({ event }) => event === 'connections_removed')).toMatchObject([{ level: 'warn', area: 'finance', connections: 'ledgerly' }])
  expect(await invoice(running!.runtime)).toBe('no connection')

  // a connection that signs in with nothing any more leaves no secret behind
  const none = await rows(await start('      tools: { kind: mcp, settings: { url: https://tools.example.com/mcp, sign_in: none } }\n'))
  expect(none.connections.find(({ name }) => name === 'tools')).toMatchObject({ secret: null })
  expect(none.secrets.map(({ name }) => name)).toEqual(['crm', 'spare'])
})

test('a secret is read for each call: one that is missing stops the connection and not the program', async () => {
  const runtime = await start(LEDGERLY() + TOOLS)
  expect(t.lines.filter(({ event }) => event === 'connection_secret_missing')).toMatchObject([{ level: 'warn', field: 'areas.finance.connections.tools.secret', why: 'The variable "TOOLS_TOKEN" is not set.' }])
  expect(await invoice(runtime)).toBe('{"total":"480.00"}')
  // the connection belongs to one area
  expect(await invoice(runtime, 'sales')).toBe('no connection')

  const file = join(t.folder, 'ledger-key')
  await writeFile(file, 'made-up-old-key')
  expect(await invoice(runtime)).toBe('refused sign_in_needed')
  await rm(file)
  expect(await invoice(runtime)).toBe('not_sent no_settings')
  await writeFile(file, DEV_LEDGERLY.apiKeys.clerk)
  expect(await invoice(runtime)).toBe('{"total":"480.00"}')
})

test('a secret that an administrator gives is used at once, and the place of before holds no more', async () => {
  await start(LEDGERLY())
  const runtime = await start(LEDGERLY().replace(/secret: .*\}/, 'secret: stored }'))
  const kept = await rows(runtime)
  expect(kept.connections.find(({ name }) => name === 'ledgerly')).toMatchObject({ secret: 'ledgerly' })
  expect(kept.secrets.map(({ name }) => name)).not.toContain('ledgerly')
  expect(t.lines.filter(({ event }) => event === 'connection_secret_missing')).toMatchObject([{ why: 'The area has no secret "ledgerly".' }])
  expect(await invoice(runtime)).toBe('not_sent no_settings')
  const give = (value: string) => runtime.store.inArea('finance', (tx) => putSecret(tx, { name: 'ledgerly', source: 'stored', ...sealSecret(runtime.settings.encryptionKeys, ['secret', 'finance', 'ledgerly'], value), by: 'olivia', at: new Date('2026-12-04T10:00:00Z') }))
  await give(DEV_LEDGERLY.apiKeys.clerk)
  expect(await invoice(runtime)).toBe('{"total":"480.00"}')
  await give('made-up-old-key')
  expect(await invoice(runtime)).toBe('refused sign_in_needed')
  await give(DEV_LEDGERLY.apiKeys.clerk)

  // the next start keeps it, and settings that name a place win again
  expect(await invoice(await start(LEDGERLY().replace(/secret: .*\}/, 'secret: stored }')))).toBe('{"total":"480.00"}')
  expect((await rows(await start(LEDGERLY()))).secrets.find(({ name }) => name === 'ledgerly')).toMatchObject({ source: 'file', keyId: null, changedBy: 'settings' })
})

test('a secret can lie in a key service', async () => {
  const vault = madeUpVault()
  vault.secrets['finance/ledger']!.key = DEV_LEDGERLY.apiKeys.clerk
  await vault.service.open()
  const runtime = await start(LEDGERLY().replace(/secret: .*\}/, 'secret: { vault: kv/finance/ledger#key } }'), { VAULT_TOKEN: 't-root' }, `secrets:\n  vault: { address: '${vault.service.url}', access: { token: { env: VAULT_TOKEN } } }\n`)
  expect(vault.service.asked).toEqual([])
  expect(await invoice(runtime)).toBe('{"total":"480.00"}')
  await vault.service.close()
})

test('calls leave through the network of the program, with its proxy and its certificates', async () => {
  const { settings, store, secrets, network, workers, log } = await start(LEDGERLY())
  const asked: string[] = []
  const connectors = await createConnectors({ office: null, now: new ConnectionsNow(settings), settings, store, secrets, clock: systemClock, worker: new WorkerConnector(workers), log, network: { ...network, proxyOf: () => null, mayCall: () => true, fetch: (address, init) => (asked.push(String(address)), network.fetch(address, init)) } })
  expect(await invoice({ connectors })).toBe('{"total":"480.00"}')
  expect(asked).toEqual([`${business.urls.ledgerly}/invoices/inv-1001`])
  await connectors.close()
})

/** The example package in the program, with a run and its connection. */
async function exampleRun(runtime: Runtime): Promise<RunScope> {
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(running!, { files })
  const runId = await addTestRun(runtime.store, 'finance', { releaseId })
  const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as Array<Pick<RunScope, 'caseId' | 'releaseDigest'>>
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', run!.releaseDigest))!)
  return { areaId: 'finance', runId, ...run! }
}

test('the gateway books a refund of the example package in Ledgerly once, however often it is asked', async () => {
  const runtime = await start(LEDGERLY())
  const scope = await exampleRun(runtime)
  const book = (requestKey: string) => runtime.gateway.act({ scope, requestKey, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId: 'inv-1001', amount: '120.00', reason: 'broken' }, agentId: null, forPerson: null, observationIds: [] })
  const first = await book('book')
  expect(first).toMatchObject({ kind: 'done', output: { id: expect.any(String) } })
  expect(await book('book')).toEqual(first)
  expect(await book('again')).toMatchObject({ kind: 'done' })
  // allowed by the first policy in the file of the example
  const events = await runtime.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 20 })
  expect(events.flatMap(({ event }) => (event.type === 'action.done' && event.requestKey === 'book' ? [event.allowedBy] : []))).toEqual([['refund/1']])
  const { ledgerly } = business.state() as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string }> } }
  expect(ledgerly.refunds.filter(({ invoiceId }) => invoiceId === 'inv-1001')).toMatchObject([{ amount: '120.00' }])
})

test('a refund rests on the invoice that was read: while somebody else changes it in Ledgerly, it is refused, and once that is taken back it is booked', async () => {
  const runtime = await start(LEDGERLY())
  const scope = await exampleRun(runtime)
  const state = () => (business.state() as { ledgerly: { invoices: Array<{ id: string; status: string }>; refunds: Array<{ invoiceId: string; amount: string; status: string }> } }).ledgerly
  const { id: invoiceId } = state().invoices.find(({ id, status }) => status === 'paid' && !state().refunds.some((refund) => refund.invoiceId === id))!
  const byHand = async (path: string, body: object): Promise<{ id: string }> => {
    const answer = await fetch(`${business.urls.ledgerly}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'idempotency-key': Bun.randomUUIDv7() }, body: JSON.stringify(body) })
    expect(answer.ok).toBe(true)
    return (await answer.json()) as { id: string }
  }
  const act = (requestKey: string, observationIds: string[]) =>
    runtime.gateway.act({ scope, requestKey, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount: '12.00', reason: 'late' }, agentId: null, forPerson: null, observationIds })

  const seen = await runtime.gateway.act({ scope, requestKey: 'invoice', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: null, forPerson: null, observationIds: [] })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  expect(seen.output).toMatchObject({ id: invoiceId, refunded: '0.00' })
  const other = await byHand('/refunds', { invoiceId, amount: '5.00', currency: 'EUR', reason: 'other' })

  expect(await act('book', [seen.receipt])).toEqual({ kind: 'refused', code: 'data_changed', message: `This has changed since it was read: ${invoiceId} refunded. Read it again and decide again.`, changed: [seen.receipt] })
  expect(state().refunds.filter((refund) => refund.invoiceId === invoiceId)).toMatchObject([{ amount: '5.00' }])
  const events = await runtime.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 20 })
  expect(events.flatMap(({ event }) => (event.type === 'action.refused' ? [event.problem.details] : []))).toEqual([{ changes: [{ observationId: seen.receipt, record: invoiceId, field: 'refunded', isGone: false }] }])

  await byHand(`/refunds/${other.id}/cancel`, {})
  expect(await act('book', [seen.receipt])).toMatchObject({ kind: 'done' })
  expect(state().refunds.filter((refund) => refund.invoiceId === invoiceId && refund.status === 'booked')).toMatchObject([{ amount: '12.00' }])
})
