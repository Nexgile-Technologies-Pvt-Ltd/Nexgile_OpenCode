/** GRD-3: an OPA server is a system too. It gets no question of a case whose class does not name it, and then a person decides, as with one that will never answer. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { PolicyDecider, PolicyQuestion } from '../../contracts/index.ts'
import { type CompanyServer, type OpaAsked, opaServer } from '../../testing/index.ts'
import { besideOpa } from '../opa.ts'
import type { OpaServer } from '../servers.ts'

let opa: CompanyServer<OpaAsked>
beforeAll(async () => void (opa = await opaServer(() => true)))
afterAll(() => opa.stop())

const own: PolicyDecider = { decide: async () => ({ allowed: true, decidedBy: [{ id: 'all', file: 'policies/all.cedar' }], errors: [] }) }
const question = (runId: string): PolicyQuestion => ({
  areaId: 'finance', runId, releaseDigest: 'd', principal: { kind: 'workflow', id: 'reply' }, tool: { kind: 'action', id: 'send' }, object: null,
  input: { text: 'The visit is on Friday.' }, mode: 'as_itself', person: null, time: { now: '2026-12-31T10:00:00.000Z', timeZone: 'Europe/Berlin' },
} as unknown as PolicyQuestion)
const why = 'Nothing of the class PROTECTED may go to "prices".'

function beside(away: 'ask' | 'stop' | 'go_on') {
  const [asked, troubles]: [unknown[], unknown[]] = [[], []]
  const server = { kind: 'opa', id: 'prices', name: 'Who may see prices', target: { url: opa.url, headers: {}, tls: {} }, timeoutMs: 1_000, path: 'nexgile/prices/allow' } as unknown as OpaServer
  const decider = besideOpa(own, {
    servers: [server], checksOf: () => ({ prices: { places: [], away } }) as never, onAway: (...them: unknown[]) => void troubles.push(them), send: fetch, clock: { now: () => new Date() }, readKey: async () => '',
    whyNotTo: async (area: string, of: object, system: string) => (asked.push([area, of, system]), (of as { runId: string }).runId === 'run-9' ? why : null),
  } as unknown as Parameters<typeof besideOpa>[1])
  return { decider, asked, troubles }
}

test('a case that may go there is asked about, one with a class that may not is not, and waits for a person', async () => {
  for (const [away, says] of [['ask', 'ask'], ['stop', 'ask'], ['go_on', 'note']] as const) {
    const { decider, asked, troubles } = beside(away)
    opa.asked.length = 0
    expect(await decider.decide(question('run-9'))).toEqual({
      allowed: true, decidedBy: [{ id: 'all', file: 'policies/all.cedar' }], errors: [], checks: [{ check: 'Who may see prices', says, reason: why, isAway: true, isForGood: true }],
    })
    // the server is well, so nobody is told that it is away
    expect([opa.asked, troubles]).toEqual([[], []])
    expect(await decider.decide(question('run-1'))).toMatchObject({ allowed: true, decidedBy: [{ id: 'all' }, { id: expect.stringContaining('opa/Who may see prices') }] })
    expect(opa.asked).toHaveLength(1)
    expect(asked).toEqual([['finance', { runId: 'run-9' }, 'prices'], ['finance', { runId: 'run-1' }, 'prices']])
  }
})
