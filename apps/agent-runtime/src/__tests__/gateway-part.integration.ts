/** The gateway in the program: calls whose process stopped are looked after, and what is not built yet allows nothing. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '@nexgile/agent-runtime/contracts'
import { PostgresLedger } from '@nexgile/agent-runtime/ledger'
import type { Store } from '@nexgile/agent-runtime/store'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let running: Program | undefined
beforeAll(async () => {
  t = await createInstallation()
})
afterEach(async () => {
  await running?.stop()
  t.lines.length = 0
})
afterAll(() => t.drop())

const until = async (what: string, look: () => boolean): Promise<void> => {
  const end = performance.now() + 20_000
  while (!look()) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(20)
  }
}
async function newRun(store: Store, releaseId?: string): Promise<RunScope> {
  const runId = await addTestRun(store, 'finance', { ...(releaseId === undefined ? {} : { releaseId }) })
  const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as Array<Pick<RunScope, 'caseId' | 'releaseDigest'>>
  return { areaId: 'finance', runId, ...run! }
}
/** Without the engine, of which one process can have only one. */
const start = async (): Promise<Program> => (running = await t.start({ parts: ({ actions }) => [actions] }))

test('at its start the program ends the claim of a process that stopped, with its event in the record', async () => {
  const { runtime } = await start()
  const scope = await newRun(runtime.store)
  // a process of eleven minutes ago took the key and was gone
  const old = new PostgresLedger({ store: runtime.store, now: () => new Date(Date.now() - 11 * 60_000) })
  // one that cannot be ended, because it says another release than its run, does not hold up the others
  expect((await old.claim({ scope: { ...scope, releaseDigest: 'b'.repeat(64) }, requestKey: 'odd', actionId: 'book-refund', key: ['inv-0'], input: {}, keyIsSent: false, limits: [] })).kind).toBe('claimed')
  const claimed = await old.claim({ scope, requestKey: 'book', actionId: 'book-refund', key: ['inv-1'], input: { invoiceId: 'inv-1' }, keyIsSent: false, limits: [] })
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
  await running!.stop()
  t.lines.length = 0

  const again = await start()
  await until('the sweep', () => t.lines.some(({ event }) => event === 'actions_looked_after'))
  expect(t.lines.find(({ event }) => event === 'actions_looked_after')).toMatchObject({ area: 'finance', neverSent: 1, failed: 1 })
  expect((await again.runtime.ledger.get('finance', claimed.attempt.attemptId))!.state).toBe('failed')
  const events = await again.runtime.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 10 })
  expect(events.map(({ event }) => event.type)).toEqual(['action.failed'])
})

const book = (scope: RunScope): ActionRequest => ({ scope, requestKey: 'book', tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId: 'inv-secret', amount: '10.00' }, agentId: null, forPerson: null, observationIds: [] })

/** The example holds from 2027 on. */
const HOLDS = { change: Object.fromEntries(['actions/book-refund', 'objects/invoice', 'reads/get-refund', 'rules/refund-allowed'].map((entry) => [`ontology/${entry}.yaml`, ['from: 2027-01-01', 'from: 2026-01-01'] as [string, string]])) }

test('without policies nothing is allowed, and the log does not quote anything', async () => {
  const { runtime } = await start()
  const result = await runtime.gateway.act(book(await newRun(runtime.store, await installedRelease(running!, HOLDS))))
  expect(result).toMatchObject({ kind: 'refused', code: 'unavailable' })
  expect(t.lines.filter(({ event }) => event === 'gateway_check_failed')).toHaveLength(1)
  expect(JSON.stringify(t.lines)).not.toContain('inv-secret')
})

test('an action of a release whose files are gone is refused', async () => {
  const { runtime } = await start()
  // the row alone, without its archive
  expect(await runtime.gateway.act(book(await newRun(runtime.store)))).toMatchObject({ kind: 'refused', code: 'not_valid' })
})
