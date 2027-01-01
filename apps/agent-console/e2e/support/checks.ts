/** For the tests of "Check everything" (RDY-3): several of them share one connection of the Runtime under test. */
import type { BrowserContext } from '@playwright/test'
import type { Answer } from '../../src/api/client.ts'
import { type Bench, expect } from './bench.ts'

export type LastCheck = Answer<'connections.check.look'>['last']

/** Ends the check of this connection of `assay` that another test has left at work. For somebody signed in as an administrator there. */
export async function endCheck(bench: Bench, { request }: BrowserContext, connection: string): Promise<void> {
  const path = `${bench.address}/api/v1/areas/assay/connections/${connection}/check`
  await bench.tell('wholeChecks', { slowMs: 0, isSignInOver: false })
  const lastIs = async (): Promise<LastCheck> => (await (await request.get(path)).json()).last
  const [last, isOver] = [await lastIs(), async () => !['open', 'leaving'].includes((await lastIs())?.state ?? 'done')]
  if (last === null || (await isOver())) return
  // somebody has said that they do it now, so a check waits a minute for it even when it is stopped
  if (last.question?.isAgreed) await bench.tell('doesForCheck', { name: connection, question: last.question })
  await request.post(`${path}/stop`, { headers: { origin: new URL(bench.address).origin }, data: { id: last.id } })
  await expect.poll(isOver, { timeout: 60_000 }).toBe(true)
}

export type LastProof = Answer<'proofs.look'>['last']
export type Proved = readonly [kind: 'database' | 'index' | 'model' | 'cloud-check', name: string]
/** The area with a database, indexes and a model that are there for checks: apps/agent-runtime/src/__tests__/proofs-desk.ts. */
export const PROVED = 'touchstone'

/** What the Runtime knows of the last check of one of them. For somebody signed in as an administrator there. */
export const lastProof = async (bench: Bench, { request }: BrowserContext, [kind, name]: Proved, area = PROVED): Promise<LastProof> =>
  (await (await request.get(`${bench.address}/api/v1/areas/${area}/checks-of-everything/${kind}/${name}`)).json()).last

/** Ends the check that another test has left at work, and makes everything answer as it should again. */
export async function endProof(bench: Bench, context: BrowserContext, one: Proved): Promise<void> {
  await bench.tell('wholeProofs', { model: null, storeIsAway: null, isStoreSignInOver: false })
  await bench.tell('clouds', { status: null })
  const isOver = async (): Promise<boolean> => !['open', 'leaving'].includes((await lastProof(bench, context, one))?.state ?? 'done')
  if (await isOver()) return
  const { id } = (await lastProof(bench, context, one))!
  await context.request.post(`${bench.address}/api/v1/areas/${PROVED}/checks-of-everything/${one[0]}/${one[1]}/stop`, { headers: { origin: new URL(bench.address).origin }, data: { id } })
  await expect.poll(isOver, { timeout: 60_000 }).toBe(true)
}
