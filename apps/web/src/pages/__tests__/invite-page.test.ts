/**
 * WEB-03 step 9: what each answer of `invitations.lookup` and `invitations.accept` (PLT-04) means
 * for the invitation page, on the real client with a mocked `fetch`, and one accept request at a
 * time.
 */
import { describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { acceptProblem, InvitationAccept, lookupProblem, problemKey, type InviteProblem } from '../invite'

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_6'

function client(answers: Array<Answer | (() => Promise<Answer>)>) {
  const unauthorized: Array<string | null> = []
  const { fetch, requests } = fakeFetch(async (_request, index) => {
    const answer = answers[index]
    if (!answer) throw new Error(`no answer for request ${index}`)
    return typeof answer === 'function' ? answer() : answer
  })
  const c = createWebPlatformClient({ onUnauthorized: url => void unauthorized.push(url), fetch })
  c.setCsrfToken('csrf-token-1')
  return { c, requests, unauthorized }
}

async function acceptWith(answer: Answer) {
  const { c, requests } = client([answer])
  const outcome = await new InvitationAccept(c).accept(TOKEN)
  return { outcome, requests }
}

describe('accept', () => {
  test('accepted: the organisation id, one POST with the token in its body and the CSRF token', async () => {
    const { outcome, requests } = await acceptWith({ status: 200, body: { orgId: IDS.acme, role: 'editor' } })
    expect(outcome).toEqual({ kind: 'accepted', orgId: IDS.acme })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/api/v1/invitations/accept', body: { token: TOKEN } })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
  })

  const cases: Array<[name: string, answer: Answer, problem: InviteProblem, key: string]> = [
    ['403 email_mismatch', errorAnswer(403, 'forbidden', { reason: 'email_mismatch', invitedEmail: 'm***@acme.test' }), { kind: 'wrongEmail', invitedEmail: 'm***@acme.test' }, 'web.invite.wrongEmail'],
    ['403 email_mismatch without the masked address', errorAnswer(403, 'forbidden', { reason: 'email_mismatch' }), { kind: 'wrongEmail' }, 'web.invite.wrongEmail'],
    ['403 email_unverified', errorAnswer(403, 'forbidden', { reason: 'email_unverified' }), { kind: 'emailUnverified' }, 'web.invite.emailUnverified'],
    ['409 already_member', errorAnswer(409, 'conflict', { reason: 'already_member', orgId: IDS.acme }), { kind: 'alreadyMember', orgId: IDS.acme }, 'web.common.unexpected'],
    ['409 already_member without the organisation', errorAnswer(409, 'conflict', { reason: 'already_member' }), { kind: 'alreadyMember' }, 'web.common.unexpected'],
    ['402 quota_exceeded members', errorAnswer(402, 'quota_exceeded', { limit: 'members', max: 5 }), { kind: 'orgFull' }, 'web.invite.orgFull'],
    ['404 not_found (expired, revoked or used)', errorAnswer(404, 'not_found'), { kind: 'noLongerValid' }, 'web.invite.noLongerValid'],
    ['429 rate_limited with Retry-After', errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '12' }), { kind: 'rateLimited', seconds: 12 }, 'web.common.rateLimited'],
    ['500 internal', errorAnswer(500, 'internal'), { kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } }, 'web.common.unexpectedWithId'],
    ['403 another reason', errorAnswer(403, 'forbidden', { reason: 'something_else' }), { kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } }, 'web.common.unexpectedWithId'],
    ['402 another limit', errorAnswer(402, 'quota_exceeded', { limit: 'orgs_per_user', max: 10 }), { kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } }, 'web.common.unexpectedWithId'],
    ['401: the session handles it', errorAnswer(401, 'unauthenticated'), { kind: 'handled' }, 'web.common.unexpected'],
  ]
  for (const [name, answer, problem, key] of cases) {
    test(`${name}: ${problem.kind}`, async () => {
      const { outcome } = await acceptWith(answer)
      expect(outcome).toEqual({ kind: 'refused', problem })
      expect(problemKey(problem)).toBe(key)
    })
  }

  test('a token of the wrong form is refused by the client before it is sent', async () => {
    const { c, requests } = client([])
    expect(await new InvitationAccept(c).accept('too-short')).toEqual({ kind: 'refused', problem: { kind: 'malformed' } })
    expect(requests).toHaveLength(0)
  })

  test('a double click: one request; the second press while it is in flight sends nothing', async () => {
    let release!: (answer: Answer) => void
    const { c, requests } = client([() => new Promise<Answer>(resolve => (release = resolve)), { status: 200, body: { orgId: IDS.acme, role: 'editor' } }])
    const accept = new InvitationAccept(c)
    const first = accept.accept(TOKEN)
    expect(accept.inFlight).toBe(true)
    expect(await accept.accept(TOKEN)).toEqual({ kind: 'busy' })
    // the request goes out once the client has its route (shell/api-routes.ts)
    while (requests.length === 0) await Bun.sleep(1)
    release({ status: 200, body: { orgId: IDS.acme, role: 'editor' } })
    expect(await first).toEqual({ kind: 'accepted', orgId: IDS.acme })
    expect(accept.inFlight).toBe(false)
    expect(requests).toHaveLength(1)
  })

  test('acceptProblem reads only code and details, never the message', () => {
    expect(acceptProblem({ code: 'forbidden', details: { reason: 'email_unverified' }, message: 'anything' })).toEqual({ kind: 'emailUnverified' })
    expect(acceptProblem(new Error('email_mismatch'))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpected' } })
    expect(acceptProblem(null)).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpected' } })
  })
})

describe('lookup', () => {
  test('the details, and 404 for an invitation that was expired, revoked or accepted', async () => {
    const { c, requests } = client([
      { status: 200, body: { orgName: 'Acme Dev', inviterName: null, role: 'viewer', expiresAt: '2026-12-07T00:00:00.000Z', emailMatches: false } },
      errorAnswer(404, 'not_found'),
    ])
    expect(await c.call('invitations.lookup', { body: { token: TOKEN } })).toEqual({ orgName: 'Acme Dev', inviterName: null, role: 'viewer', expiresAt: '2026-12-07T00:00:00.000Z', emailMatches: false })
    const failure = await c.call('invitations.lookup', { body: { token: TOKEN } }).catch(error => error)
    expect(lookupProblem(failure)).toEqual({ kind: 'noLongerValid' })
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual(['POST /api/v1/invitations/lookup', 'POST /api/v1/invitations/lookup'])
  })

  test('a malformed token, a 429, a 503 and a 401', async () => {
    // A POST without an idempotency key is not retried: one answer for each call
    const { c } = client([errorAnswer(429, 'rate_limited'), errorAnswer(503, 'unavailable'), errorAnswer(401, 'unauthenticated')])
    expect(lookupProblem(await c.call('invitations.lookup', { body: { token: 'x' } }).catch(e => e))).toEqual({ kind: 'malformed' })
    expect(lookupProblem(await c.call('invitations.lookup', { body: { token: TOKEN } }).catch(e => e))).toEqual({ kind: 'rateLimited', seconds: 30 })
    expect(lookupProblem(await c.call('invitations.lookup', { body: { token: TOKEN } }).catch(e => e))).toEqual({ kind: 'unexpected', words: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } } })
    expect(lookupProblem(await c.call('invitations.lookup', { body: { token: TOKEN } }).catch(e => e))).toEqual({ kind: 'handled' })
  })
})
