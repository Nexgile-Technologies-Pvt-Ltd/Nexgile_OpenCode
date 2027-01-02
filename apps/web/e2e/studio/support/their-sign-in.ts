/**
 * The sign-in service of a customer who has a Runtime with Nexgile, on this machine. A Runtime of the local stack reaches it on one port only (STUDIO_HOSTED_HERE_REACHES), so two tests that run at the
 * same time take turns.
 */
import { type FakeSignIn, startFakeSignIn } from '../../../../../infra/dev/fake-sign-in.ts'
import { expect, test } from '../../support/fixtures.ts'

const PORT = 4153
/** So long another test may have it. */
const TURN_MS = 240_000

/** `below`: another service at the same port, such as `/next`. The one before has to be closed. */
export async function theirSignIn(options: Omit<Parameters<typeof startFakeSignIn>[0], 'port' | 'issuer' | 'clientId'>, below = ''): Promise<FakeSignIn> {
  // the time of the other test is not the time of this one
  test.setTimeout(test.info().timeout + TURN_MS)
  let started: FakeSignIn | null = null
  await expect(async () => {
    started = await startFakeSignIn({ ...options, clientId: 'agents', port: PORT, issuer: `http://localhost:${PORT}${below}` })
  }).toPass({ timeout: TURN_MS, intervals: [1_000] })
  return started!
}
