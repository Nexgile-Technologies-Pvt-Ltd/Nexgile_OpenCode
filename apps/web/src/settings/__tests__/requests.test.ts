/** Accepting people who ask, one call each: who cannot be let in stays, no free seat stops it, and the limit of a minute is waited out. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type JoinRequest } from '@nexgile/platform-client'
import { joinRequestProblem, letAllIn, makeAllEditors, roleRequestProblem } from '../pages/requests-model'

const refusal = (status: number, code: string, details?: unknown, retryAfterSeconds?: number) =>
  new PlatformApiError({ status, code: code as never, message: 'test', details, routeId: 'orgs.joinRequests.accept', requestId: 'req_1', ...(retryAfterSeconds ? { retryAfterSeconds } : {}) })
const request = (n: number): JoinRequest => ({ id: `r${n}`, email: `p${n}@acme.test`, name: null, note: null, createdAt: '2026-12-01T09:00:00.000Z', expiresAt: '2026-12-31T09:00:00.000Z' })

/** `pages` of requests by cursor, and what accepting each one answers (an error is thrown once, then it works). */
function client(pages: number[][], errors: Record<string, PlatformApiError[]> = {}) {
  const accepted: string[] = []
  const call = async (route: string, input: { params: { requestId?: string }; query?: { cursor?: string }; body?: { role: string } }) => {
    if (route.endsWith('.list')) {
      const page = Number(input.query?.cursor ?? 0)
      return { items: (pages[page] ?? []).map(request), nextCursor: page + 1 < pages.length ? String(page + 1) : null }
    }
    const id = input.params.requestId!
    const error = errors[id]?.shift()
    if (error) throw error
    accepted.push(input.body ? `${id}:${input.body.role}` : id)
    return undefined
  }
  return { client: { call } as never, accepted }
}

describe('letting everybody in', () => {
  test('goes through every page and says how far it is', async () => {
    const { client: c, accepted } = client([[1, 2], [3]])
    const counts: number[] = []
    expect(await letAllIn(c, 'o', 'viewer', n => counts.push(n))).toEqual({ accepted: 3, stopped: null })
    expect([accepted, counts]).toEqual([['r1:viewer', 'r2:viewer', 'r3:viewer'], [1, 2, 3]])
  })

  test('leaves out somebody with another address or decided on elsewhere, and stops without a free seat', async () => {
    const errors = { r1: [refusal(409, 'conflict', { reason: 'address_changed' })], r2: [refusal(404, 'not_found')], r3: [refusal(409, 'conflict', { reason: 'already_member' })], r5: [refusal(402, 'quota_exceeded', { limitKey: 'members.max', limit: 50 })] }
    const { client: c, accepted } = client([[1, 2, 3, 4, 5, 6]], errors)
    expect(await letAllIn(c, 'o', 'editor')).toEqual({ accepted: 1, stopped: { key: 'web.settings.members.seatsFull', values: { max: 50 }, usageLink: true } })
    expect(accepted).toEqual(['r4:editor'])
  })

  test('waits out the limit of a minute, and stops at a longer one', async () => {
    const waits: number[] = []
    const pause = async (seconds: number) => void waits.push(seconds)
    const short = client([[1, 2]], { r2: [refusal(429, 'rate_limited', undefined, 40)] })
    expect(await letAllIn(short.client, 'o', 'editor', undefined, pause)).toEqual({ accepted: 2, stopped: null })
    expect(waits).toEqual([40])
    const long = client([[1, 2]], { r1: [refusal(429, 'rate_limited', undefined, 3600)] })
    expect(await letAllIn(long.client, 'o', 'editor', undefined, pause)).toMatchObject({ accepted: 0, stopped: { retryAfterSeconds: 3600 } })
    expect(waits).toHaveLength(1)
  })
})

test('a person who changed their address has a sentence of its own; somebody who is in already is read again', () => {
  expect(joinRequestProblem(refusal(409, 'conflict', { reason: 'address_changed' }))).toEqual({ key: 'web.settings.joinRequests.addressChanged' })
  expect(joinRequestProblem(refusal(409, 'conflict', { reason: 'already_member' }))).toMatchObject({ gone: true })
})

test('every viewer who asks becomes an editor; who has their role from a group by now, or is no viewer any more, stays', async () => {
  const errors = { r2: [refusal(409, 'conflict', { reason: 'role_from_group' })], r3: [refusal(404, 'not_found')] }
  const { client: c, accepted } = client([[1, 2], [3, 4]], errors)
  expect(await makeAllEditors(c, 'o')).toEqual({ accepted: 2, stopped: null })
  expect(accepted).toEqual(['r1', 'r4'])
  expect(roleRequestProblem(refusal(409, 'conflict', { reason: 'role_from_group' }))).toEqual({ key: 'web.settings.roleRequests.fromGroup', gone: true })
  const refused = client([[1, 2]], { r1: [refusal(403, 'forbidden')] })
  expect((await makeAllEditors(refused.client, 'o')).stopped).not.toBeNull()
  expect(refused.accepted).toEqual([])
})
