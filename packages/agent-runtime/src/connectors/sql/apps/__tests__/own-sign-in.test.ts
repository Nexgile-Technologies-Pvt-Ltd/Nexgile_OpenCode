/**
 * ACR-8 (#2463): a system that is no database is asked with what a person has there since they signed in on its page (`Around.access`), and not in the name of the program. Who keeps and renews that
 * is the platform (`apps/platform-api/src/data-connections/own-sign-in.ts`), which tries the whole way with the same made-up systems.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { ASKED_SYSTEMS } from '../../asked-systems.ts'
import type { Around, Session } from '../../driver.ts'
import { SqlFailure } from '../../failure.ts'
import type { AppSystem } from '../../settings.ts'
import { type AppConnection, CONNECTIONS } from './connections.ts'

let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
beforeAll(async () => { [apps, business] = await Promise.all([startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })]) })
afterAll(async () => { await Promise.all([apps?.stop(), business?.stop()]) })

const signal = new AbortController().signal
const open = ({ settings, password, fetch }: AppConnection, access?: Around['access']): Promise<Session> =>
  (ASKED_SYSTEMS[settings.system as AppSystem].open as (...given: unknown[]) => Promise<Session>)(settings, { password }, signal, { fetch, now: () => new Date(), kept: new Map(), area: 'sales', ...(access && { access }) })
/** What the program of the connection gets there, which is a token that the system takes. */
async function tokenOf(made: AppConnection): Promise<string> {
  let token = ''
  const session = await open({ ...made, fetch: (input, init) => { token ||= new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? ''; return made.fetch(input, init) } })
  session.destroy()
  return token
}
const askedForToken = ({ seen }: AppConnection): string[] => seen.filter((one) => /oauth2?\/(?:v2\.0\/)?token|oauth_token/.test(one))

describe.each((['salesforce', 'servicenow', 'dynamics'] as const).map((system) => [system] as const))('%s', (system) => {
  test('every call has the access of the person, and the program signs in nowhere', async () => {
    const made = await CONNECTIONS[system]({ apps, business })
    const token = await tokenOf(made)
    const before = [made.seen.length, askedForToken(made).length]
    const asked: Array<string | null> = []
    const session = await open(made, async (refused) => { asked.push(refused); return token })
    // the program of Dynamics is a user that signs in with no name
    expect(await session.whoAmI!(signal)).toEqual(system === 'dynamics' ? null : expect.stringMatching(/victor|viewer/i))
    expect(asked.length).toBeGreaterThanOrEqual(2)
    expect(new Set(asked)).toEqual(new Set([null]))
    expect(made.seen.length).toBeGreaterThan(before[0]!)
    expect(askedForToken(made)).toHaveLength(before[1]!)
  })
  test('one that the system does not take is asked for once more, with which one it was, and then it is over', async () => {
    const made = await CONNECTIONS[system]({ apps, business })
    const token = await tokenOf(made)
    const asked: Array<string | null> = []
    const session = await open(made, async (refused) => { asked.push(refused); return refused === null && asked.length === 1 ? 'made-up-and-over' : token })
    expect(asked.slice(0, 2)).toEqual([null, 'made-up-and-over'])
    expect(asked.slice(2).every((one) => one === null)).toBe(true)
    session.destroy()
    const failure = await open(made, () => Promise.resolve('made-up-and-over')).then(() => null, (error: unknown) => error as SqlFailure)
    expect([failure instanceof SqlFailure, failure?.code]).toEqual([true, 'no_login'])
    expect(failure!.message).not.toContain('made-up-and-over')
  })
  test('what whoever keeps it says about the end of a sign-in comes through as it is', async () => {
    const over = new SqlFailure('refused', 'own_sign_in', 'Your sign-in is over.', false)
    expect(await open(await CONNECTIONS[system]({ apps, business }), () => Promise.reject(over)).then(() => null, (error: unknown) => error)).toEqual(over)
  })
})
