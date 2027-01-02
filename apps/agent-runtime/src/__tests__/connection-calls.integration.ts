/** The calls of a day that a system takes for the whole company (docs/agents/connections.md#the-calls-of-a-day): counted over HTTP, with a limit that the settings give. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionResult } from '@nexgile/agent-runtime/contracts'
import { activateRelease, getActiveRelease, listTroubles } from '@nexgile/agent-runtime/store'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const FOLDER = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const EXAMPLE = new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, file)))]))
const AREA = '/api/v1/areas/finance'
const HOUR = 3_600_000

let business: FakeBusiness
let t: TestInstallation
let program: Program
let admin: TestCaller
/** Ten in the morning in Berlin, where the area is. */
const clock = new ManualClock(new Date('2027-01-04T09:00:00Z'))

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
}, 30_000)
afterEach(async () => {
  await program?.stop()
})
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

/** Without the engine, of which one process can have only one. In an area for tests nobody needs an identity. */
async function start(perDay: number | null): Promise<void> {
  const settings = `url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key }${perDay === null ? '' : `, per_day: ${perDay}`}`
  const more = `    forTests: true\n    features: [connections]\n    connections:\n      ledgerly: { kind: http, settings: { ${settings} }, secret: stored }\n      books: { kind: sql, settings: { system: postgresql, host: db.example.com, database: books, user: reader }, secret: stored }\n`
  program = await t.start({ clock, parts: ({ actions }) => [actions] }, t.settings((text) => text.replace('  sales:\n', `${more}  sales:\n`)))
  admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
  expect((await call(program, admin, 'PUT', `${AREA}/connections/ledgerly/secret`, { value: DEV_LEDGERLY.apiKeys.clerk })).status).toBe(200)
}

let releaseId: string
async function activate(): Promise<void> {
  releaseId = await installedRelease(program, { files: EXAMPLE })
  await program.runtime.store.inArea('finance', async (tx) => {
    const active = (await getActiveRelease(tx, 'refund'))?.releaseId ?? null
    expect(await activateRelease(tx, { releaseId, instead: active, by: 'test', reason: 'test', at: clock.now() })).toEqual({ isActive: true })
  })
}
/** A run reads the invoice. With the same key it is the same request, asked once more. */
async function read(key: string, runId?: string): Promise<{ runId: string; result: ActionResult }> {
  const { store, gateway } = program.runtime
  const id = runId ?? (await addTestRun(store, 'finance', { releaseId }))
  const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${id}`) as Array<{ caseId: string; releaseDigest: string }>
  const result = await gateway.act({ scope: { areaId: 'finance', runId: id, ...run! }, requestKey: key, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1001' }, agentId: null, forPerson: null, observationIds: [] } as never)
  return { runId: id, result }
}
const calls = (who = admin, connection = 'ledgerly', area = AREA) => call(program, who, 'GET', `${area}/connections/${connection}/calls`)
const codes = async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code }) => code)

test('without a limit every call goes, and the page knows who made how many on which day', async () => {
  await start(null)
  expect((await calls()).body).toEqual({
    timeZone: 'Europe/Berlin', isCounted: true, perDay: null, keptForOthers: null, company: null, today: [],
    days: Array.from({ length: 14 }, (_, back) => ({ day: new Date(Date.UTC(2027, 0, 4 - back)).toISOString().slice(0, 10), calls: 0, company: null })),
  })
  await activate()
  for (const key of ['one', 'two', 'three']) expect((await read(key)).result).toMatchObject({ kind: 'done' })
  // what one program has counted is written a little later, and when it ends
  await program.stop()
  await start(null)
  const { body } = await calls()
  expect(body.days[0]).toEqual({ day: '2027-01-04', calls: 3, company: null })
  expect(body.today).toEqual([{ package: 'refunds', workflow: 'refund', title: null, calls: 3 }])
  await clock.advance(24 * HOUR)
  // the sign-in of yesterday has ended
  const next = (await calls(await addPerson(program, 'Olga', { finance: ['operator'] }))).body
  expect([next.days.slice(0, 3).map(({ day, calls }: { day: string; calls: number }) => [day, calls]), next.today]).toEqual([[['2027-01-05', 0], ['2027-01-04', 3], ['2027-01-03', 0]], []])
}, 60_000)

test('with a limit the next one does not leave, the operators hear it, and the same request goes as soon as the next day begins there', async () => {
  await start(2)
  await activate()
  await read('one')
  await read('two')
  const before = business.state() as { requests?: unknown[] }
  const third = await read('three')
  // nothing happened, so the run waits and asks again
  expect(third.result).toMatchObject({ kind: 'failed', code: 'day_used_up', message: expect.stringContaining('the Runtime may make 2 calls there on one day') })
  expect(business.state()).toEqual(before as never)
  expect((await calls()).body).toMatchObject({ perDay: 2, days: [{ day: '2027-01-05', calls: 2 }, { calls: 3 }, ...Array(12).fill({ calls: 0 })] })
  expect(await codes()).toContain('connection.share_used_up')
  // 23:59 there, and then a minute after midnight
  await clock.advance(13 * HOUR + 59 * 60_000)
  expect((await read('three', third.runId)).result).toMatchObject({ kind: 'failed', code: 'day_used_up' })
  await clock.advance(2 * 60_000)
  expect((await read('three', third.runId)).result).toMatchObject({ kind: 'done' })
  expect(await codes()).not.toContain('connection.share_used_up')
}, 60_000)

test('whoever builds, operates, reviews or administers the area sees it, and nobody else; a connection that is not there, and one whose calls no system counts', async () => {
  await start(null)
  const roles = ['builder', 'operator', 'auditor', 'approver', 'user'] as const
  const answers = await Promise.all(roles.map(async (role, index) => (await calls(await addPerson(program, `Person ${index}`, { finance: [role] }))).status))
  expect(Object.fromEntries(roles.map((role, index) => [role, answers[index]]))).toEqual({ builder: 200, operator: 200, auditor: 200, approver: 403, user: 403 })
  expect((await calls(await addPerson(program, 'Sam', { sales: ['administrator'] }))).status).toBe(404)
  expect((await calls(admin, 'nothing')).status).toBe(404)
  expect((await calls(admin, 'ledgerly', '/api/v1/areas/sales')).status).toBe(404)
  expect((await calls(admin, 'books')).body).toMatchObject({ isCounted: false, perDay: null, days: [], today: [] })
}, 60_000)
