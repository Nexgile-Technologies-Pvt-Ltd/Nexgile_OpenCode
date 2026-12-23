/** What is known of the callers of an API (IMP-4) in the database, for tests that need it without a look, a file or a comparison. */
import type { OrgTx } from '@nexgile/db'
import { holdApi, insertHandCaller, insertLog, writePlan } from '../../src/specs/api-callers/store.ts'

/** A log with one caller, a caller by hand and a plan of the contract, all with `name` in them. */
export async function someCallers(tx: OrgTx, contract: { projectId: string; documentId: string; name: string }, { by, name, now }: { by: string; name: string; now: number }): Promise<{ logId: string; callerId: string }> {
  const at = new Date(now)
  const [logId, callerId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const apiId = await holdApi(tx, contract, at)
  await insertLog(tx, apiId, {
    id: logId, name: `log of ${name}`, from: '2026-01-01', to: '2026-12-01', rows: 1, unmatched: 0, mapping: { route: 'Route', caller: 'Client', lastSeen: 'Last' }, importedBy: by, at,
    callers: [{ route: 'GET /orders', caller: `app of ${name}`, calls: 3, lastSeen: '2026-11-30' }],
  })
  await insertHandCaller(tx, apiId, { id: callerId, name: `partner of ${name}`, contact: `team of ${name}`, note: null, routes: ['GET /orders'], by, at })
  await writePlan(tx, contract, { version: '2.0', due: '2027-06-01', told: [`team of ${name}`], note: null, changeIds: [], by, at })
  return { logId, callerId }
}
