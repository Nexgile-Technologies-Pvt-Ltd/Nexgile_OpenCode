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
