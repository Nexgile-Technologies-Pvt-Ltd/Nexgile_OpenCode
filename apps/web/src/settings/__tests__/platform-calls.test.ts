/**
 * WEB-07 on the real platform client against a recorded `fetch`: each call of the settings pages uses its PLT route
 * (method, path, query and body), every change carries the `X-CSRF-Token` and no read does, and the
 * answers parse with PLT-13's schemas. The client's own schema check refuses a bad body before anything is sent.
 */
import { describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import { generalProblem } from '../pages/general-model'
import { membersProblem } from '../pages/members-model'

const USER = '00000000-0000-4000-8000-000000000002'
const INVITATION = '00000000-0000-4000-8000-0000000001a1'
const org = { id: IDS.acme, slug: 'acme-dev', name: 'Acme Dev', createdAt: '2026-11-01T00:00:00.000Z' }
const member = { userId: USER, displayName: 'Ed', email: 'editor@acme.test', role: 'editor', joinedAt: '2026-11-02T00:00:00.000Z' }
const invitation = { id: INVITATION, email: 'new@example.test', role: 'editor', invitedBy: IDS.user, createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-08T00:00:00.000Z', expired: false }
const acceptUrl = `http://localhost:5180/invite#token=${'B'.repeat(43)}`
const base = `/api/v1/orgs/${IDS.acme}`

function client(handler: (request: RecordedRequest) => Answer) {
  const { fetch, requests } = fakeFetch(handler)
  const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  c.setCsrfToken('csrf-token-1')
  return { c, requests }
}

function expectCsrf(requests: RecordedRequest[]) {
  for (const r of requests) {
    if (r.method === 'GET') expect(r.headers['x-csrf-token']).toBeUndefined()
    else expect(r.headers['x-csrf-token']).toBe('csrf-token-1')
  }
}

describe('General', () => {
  test('rename and new URL name: PATCH with only what changed', async () => {
    const { c, requests } = client(r => ({ status: 200, body: { org: { ...org, ...(r.body as object) } } }))
    const renamed = await c.call('orgs.update', { params: { orgId: IDS.acme }, body: { name: 'Acme Labs' } })
    const moved = await c.call('orgs.update', { params: { orgId: IDS.acme }, body: { slug: 'acme-labs' } })
    expect(renamed.org.name).toBe('Acme Labs')
    expect(moved.org.slug).toBe('acme-labs')
    expect(requests.map(r => [r.method, r.path, r.body])).toEqual([
      ['PATCH', base, { name: 'Acme Labs' }],
      ['PATCH', base, { slug: 'acme-labs' }],
    ])
    expectCsrf(requests)
  })

  test('a reserved URL name is refused by the client\'s schema check, nothing sent, worded under the field', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { org } }))
    const error = await c.call('orgs.update', { params: { orgId: IDS.acme }, body: { slug: 'api' } }).catch(e => e)
    expect(requests).toHaveLength(0)
    expect(generalProblem(error)).toEqual({ key: 'web.orgs.create.slugReserved', field: 'slug' })
  })

  test('transfer: POST …/transfer { toUserId }', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { ownerUserId: USER, previousOwnerUserId: IDS.user } }))
    const answer = await c.call('orgs.transfer', { params: { orgId: IDS.acme }, body: { toUserId: USER } })
    expect(answer.previousOwnerUserId).toBe(IDS.user)
    expect(requests[0]).toMatchObject({ method: 'POST', path: `${base}/transfer`, body: { toUserId: USER } })
    expectCsrf(requests)
  })

  test('delete: DELETE with { confirmSlug }, 202 { deletedAt, requestId, hardDeleteAfter } (OPS-07)', async () => {
    const requestId = '0195d8a4-6c1e-7a00-8000-0000000000d1'
    const { c, requests } = client(() => ({ status: 202, body: { deletedAt: '2026-12-01T10:00:00.000Z', requestId, hardDeleteAfter: '2026-12-08T10:00:00.000Z' } }))
    const answer = await c.call('orgs.delete', { params: { orgId: IDS.acme }, body: { confirmSlug: 'acme-dev' } })
    expect(answer).toEqual({ deletedAt: '2026-12-01T10:00:00.000Z', requestId, hardDeleteAfter: '2026-12-08T10:00:00.000Z' })
    expect(requests[0]).toMatchObject({ method: 'DELETE', path: base, body: { confirmSlug: 'acme-dev' } })
    expectCsrf(requests)
  })

  test('delete with a wrong slug: 400 confirm_mismatch, the dialog\'s words', async () => {
    const { c } = client(() => errorAnswer(400, 'confirm_mismatch'))
    const error = await c.call('orgs.delete', { params: { orgId: IDS.acme }, body: { confirmSlug: 'acme' } }).catch(e => e)
    expect(generalProblem(error)).toEqual({ key: 'web.settings.general.confirmMismatch' })
  })

  test('leave: DELETE …/members/<me>, 204; the last owner gets last_owner', async () => {
    const ok = client(() => ({ status: 204 }))
    await ok.c.call('orgs.members.remove', { params: { orgId: IDS.acme, userId: IDS.user } })
    expect(ok.requests[0]).toMatchObject({ method: 'DELETE', path: `${base}/members/${IDS.user}` })
    expectCsrf(ok.requests)
    const last = client(() => errorAnswer(409, 'conflict', { reason: 'last_owner' }))
    const error = await last.c.call('orgs.members.remove', { params: { orgId: IDS.acme, userId: IDS.user } }).catch(e => e)
    expect(membersProblem(error)).toEqual({ key: 'web.settings.members.lastOwner' })
  })
})

describe('Members', () => {
  test('list: GET with limit and cursor, no CSRF token, emails kept when present', async () => {
    const { c, requests } = client(r => ({ status: 200, body: { items: [r.path.includes('cursor') ? { ...member, email: undefined } : member], nextCursor: r.path.includes('cursor') ? null : 'next-1' } }))
    const first = await c.call('orgs.members.list', { params: { orgId: IDS.acme }, query: { limit: 50 } })
    const second = await c.call('orgs.members.list', { params: { orgId: IDS.acme }, query: { limit: 50, cursor: first.nextCursor! } })
    expect(first.items[0]!.email).toBe('editor@acme.test')
    expect(second.items[0]!.email).toBeUndefined()
    expect(requests.map(r => r.path)).toEqual([`${base}/members?limit=50`, `${base}/members?limit=50&cursor=next-1`])
    expectCsrf(requests)
  })

  test('role change: PATCH …/members/:userId { role }, answered with the member', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { ...member, role: 'viewer' } }))
    const updated = await c.call('orgs.members.update', { params: { orgId: IDS.acme, userId: USER }, body: { role: 'viewer' } })
    expect(updated.role).toBe('viewer')
    expect(requests[0]).toMatchObject({ method: 'PATCH', path: `${base}/members/${USER}`, body: { role: 'viewer' } })
    expectCsrf(requests)
  })

  test('an admin making someone owner: 403, not allowed', async () => {
    const { c } = client(() => errorAnswer(403, 'forbidden', { reason: 'owner_protected' }))
    const error = await c.call('orgs.members.update', { params: { orgId: IDS.acme, userId: USER }, body: { role: 'owner' } }).catch(e => e)
    expect(membersProblem(error)).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
  })

  test('remove: DELETE …/members/:userId', async () => {
    const { c, requests } = client(() => ({ status: 204 }))
    await c.call('orgs.members.remove', { params: { orgId: IDS.acme, userId: USER } })
    expect(requests[0]).toMatchObject({ method: 'DELETE', path: `${base}/members/${USER}` })
    expectCsrf(requests)
  })
})

describe('Invitations', () => {
  test('invite: POST …/invitations { email, role } → the invitation and its acceptUrl', async () => {
    const { c, requests } = client(() => ({ status: 201, body: { invitation, acceptUrl } }))
    const answer = await c.call('orgs.invitations.create', { params: { orgId: IDS.acme }, body: { email: 'new@example.test', role: 'editor' } })
    expect(answer.acceptUrl).toBe(acceptUrl)
    expect(requests[0]).toMatchObject({ method: 'POST', path: `${base}/invitations`, body: { email: 'new@example.test', role: 'editor' } })
    // The route refuses idempotency keys (its answer holds the token), so none is sent
    expect(requests[0]!.headers['idempotency-key']).toBeUndefined()
    expectCsrf(requests)
  })

  test('the client refuses not-an-email and an owner invitation before sending', async () => {
    const { c, requests } = client(() => ({ status: 201, body: { invitation, acceptUrl } }))
    const bad = await c.call('orgs.invitations.create', { params: { orgId: IDS.acme }, body: { email: 'not-an-email', role: 'editor' } }).catch(e => e)
    expect(membersProblem(bad)).toEqual({ key: 'web.settings.members.emailInvalid', field: 'email' })
    const owner = await c.call('orgs.invitations.create', { params: { orgId: IDS.acme }, body: { email: 'a@example.test', role: 'owner' as never } }).catch(e => e)
    expect(owner).toBeInstanceOf(Error)
    expect(requests).toHaveLength(0)
  })

  test('list, resend and revoke', async () => {
    const { c, requests } = client((r) => {
      if (r.method === 'GET') return { status: 200, body: { items: [invitation], nextCursor: null } }
      if (r.method === 'DELETE') return { status: 204 }
      return { status: 200, body: { invitation: { ...invitation, expiresAt: '2026-12-09T00:00:00.000Z' }, acceptUrl } }
    })
    const list = await c.call('orgs.invitations.list', { params: { orgId: IDS.acme }, query: { limit: 50 } })
    const resent = await c.call('orgs.invitations.resend', { params: { orgId: IDS.acme, invitationId: INVITATION } })
    await c.call('orgs.invitations.revoke', { params: { orgId: IDS.acme, invitationId: INVITATION } })
    expect(list.items).toHaveLength(1)
    expect(resent.acceptUrl).toBe(acceptUrl)
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([
      `GET ${base}/invitations?limit=50`,
      `POST ${base}/invitations/${INVITATION}/resend`,
      `DELETE ${base}/invitations/${INVITATION}`,
    ])
    expectCsrf(requests)
  })

  test('the 21st invitation in an hour: 429 with Retry-After, the wait in the words', async () => {
    const { c } = client(() => errorAnswer(429, 'rate_limited', { retryAfterSeconds: 3000 }, { 'Retry-After': '3000' }))
    const error = await c.call('orgs.invitations.create', { params: { orgId: IDS.acme }, body: { email: 'a@example.test', role: 'viewer' } }).catch(e => e)
    expect(membersProblem(error)).toEqual({ key: 'web.common.rateLimited', values: { seconds: 3000 }, retryAfterSeconds: 3000 })
  })

  test('an invitation is never retried by the client (no key, an unsafe call)', async () => {
    const { c, requests } = client(() => errorAnswer(503, 'unavailable'))
    await c.call('orgs.invitations.create', { params: { orgId: IDS.acme }, body: { email: 'a@example.test', role: 'viewer' } }).catch(() => {})
    expect(requests).toHaveLength(1)
  })
})

describe('Workspaces', () => {
  const WS = '00000000-0000-4000-8000-0000000002a1'
  const access = { userId: USER, displayName: 'Ed', role: 'editor', addedBy: IDS.user, createdAt: '2026-12-01T00:00:00.000Z' }

  test('the access list: GET, then PUT { role } and DELETE for one person', async () => {
    const { c, requests } = client((r) => {
      if (r.method === 'GET') return { status: 200, body: { items: [{ ...access, userId: IDS.user, role: 'owner' }] } }
      if (r.method === 'PUT') return { status: 200, body: { access: { ...access, role: (r.body as { role: string }).role } } }
      return { status: 204 }
    })
    const list = await c.call('workspaces.access.list', { params: { orgId: IDS.acme, workspaceId: WS } })
    const set = await c.call('workspaces.access.set', { params: { orgId: IDS.acme, workspaceId: WS, userId: USER }, body: { role: 'viewer' } })
    await c.call('workspaces.access.remove', { params: { orgId: IDS.acme, workspaceId: WS, userId: USER } })
    expect(list.items[0]!.role).toBe('owner')
    expect(set.access.role).toBe('viewer')
    expect(requests.map(r => [r.method, r.path, r.body ?? null])).toEqual([
      ['GET', `${base}/workspaces/${WS}/access`, null],
      ['PUT', `${base}/workspaces/${WS}/access/${USER}`, { role: 'viewer' }],
      ['DELETE', `${base}/workspaces/${WS}/access/${USER}`, null],
    ])
    expectCsrf(requests)
  })

  test('the owner is never given a role by the client: only editor or viewer pass its schema check', async () => {
    const { c, requests } = client(() => ({ status: 200, body: {} }))
    const error = await c.call('workspaces.access.set', { params: { orgId: IDS.acme, workspaceId: WS, userId: USER }, body: { role: 'owner' as never } }).catch(e => e)
    expect(requests).toHaveLength(0)
    expect(error).toMatchObject({ code: 'validation_failed' })
  })

  test('transfer: POST …/transfer { toUserId }; specs agent workspaces are listed with kind=specs_agent', async () => {
    const { c, requests } = client(r => (r.method === 'GET' ? { status: 200, body: { items: [], nextCursor: null } } : errorAnswer(409, 'conflict', { reason: 'owner_is_member' })))
    await c.call('workspaces.list', { params: { orgId: IDS.acme }, query: { kind: 'specs_agent', limit: 50 } })
    const refused = await c.call('workspaces.transfer', { params: { orgId: IDS.acme, workspaceId: WS }, body: { toUserId: USER } }).catch(e => e)
    const listed = new URL(requests[0]!.path, 'http://localhost')
    expect([requests[0]!.method, listed.pathname, listed.searchParams.get('kind'), listed.searchParams.get('limit')]).toEqual(['GET', `${base}/workspaces`, 'specs_agent', '50'])
    expect(requests[1]).toMatchObject({ method: 'POST', path: `${base}/workspaces/${WS}/transfer`, body: { toUserId: USER } })
    expect(refused).toMatchObject({ status: 409, details: { reason: 'owner_is_member' } })
    expectCsrf(requests)
  })
})

describe('Git', () => {
  const INST = '00000000-0000-4000-8000-0000000003a1'

  test('remove: DELETE …/git/installations/:id { confirm }, answered with the uninstall URL', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { uninstallUrl: 'https://github.com/organizations/acme-dev/settings/installations/1001', repositoriesRemoved: 2 } }))
    const answer = await c.call('git.installations.detach', { params: { orgId: IDS.acme, id: INST }, body: { confirm: 'acme-dev' } })
    expect(answer).toEqual({ uninstallUrl: 'https://github.com/organizations/acme-dev/settings/installations/1001', repositoriesRemoved: 2 })
    expect(requests[0]).toMatchObject({ method: 'DELETE', path: `${base}/git/installations/${INST}`, body: { confirm: 'acme-dev' } })
    expectCsrf(requests)
  })

  test('repositories of one installation, and Refresh list: POST …/repositories/sync { installationId } (202)', async () => {
    const { c, requests } = client(r => (r.method === 'GET' ? { status: 200, body: { items: [], nextCursor: null } } : { status: 202, body: { installations: [INST] } }))
    await c.call('repositories.list', { params: { orgId: IDS.acme }, query: { installationId: INST, limit: 50 } })
    const synced = await c.call('repositories.sync', { params: { orgId: IDS.acme }, body: { installationId: INST } })
    expect(synced.installations).toEqual([INST])
    const listed = new URL(requests[0]!.path, 'http://localhost')
    expect([listed.pathname, listed.searchParams.get('installationId'), listed.searchParams.get('limit')]).toEqual([`${base}/repositories`, INST, '50'])
    expect(requests[1]).toMatchObject({ method: 'POST', path: `${base}/repositories/sync`, body: { installationId: INST } })
    expectCsrf(requests)
  })
})

describe('Secrets', () => {
  const WS = '00000000-0000-4000-8000-0000000002a1'
  const secret = {
    id: '00000000-0000-4000-8000-0000000005a1',
    name: 'DEPLOY_TOKEN',
    kind: 'env',
    shareWithWorkspaces: true,
    forBuilds: false,
    valueHint: '3456',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    lastUsedAt: null,
    expiresAt: null,
  }

  test('the lists: GET …/secrets and …/workspaces/:id/secrets, metadata only, no CSRF token on a read', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { items: [secret] } }))
    const org = await c.call('secrets.org.list', { params: { orgId: IDS.acme } })
    const ws = await c.call('secrets.workspace.list', { params: { orgId: IDS.acme, workspaceId: WS } })
    expect(org.items[0]!.valueHint).toBe('3456')
    expect(ws.items).toHaveLength(1)
    expect(requests.map(r => [r.method, r.path])).toEqual([
      ['GET', `${base}/secrets`],
      ['GET', `${base}/workspaces/${WS}/secrets`],
    ])
    expectCsrf(requests)
  })

  test('an answer that carried a value would not give it to the page: the schema has no such field, and it is left out', async () => {
    const { c } = client(() => ({ status: 200, body: { items: [{ ...secret, value: 'leaked' }] } }))
    const list = await c.call('secrets.org.list', { params: { orgId: IDS.acme } })
    expect(list.items).toEqual([secret as never])
    expect(JSON.stringify(list)).not.toContain('leaked')
  })

  test('put and delete carry the CSRF token; a name that is not a secret name is refused before sending', async () => {
    const { c, requests } = client(r => (r.method === 'PUT' ? { status: 201, body: { secret } } : { status: 204 }))
    await c.call('secrets.org.put', { params: { orgId: IDS.acme, name: 'DEPLOY_TOKEN' }, body: { value: 'v', kind: 'env' } }, { ifNoneMatch: '*' })
    await c.call('secrets.workspace.delete', { params: { orgId: IDS.acme, workspaceId: WS, name: 'DEPLOY_TOKEN' } })
    const refused = await c.call('secrets.org.put', { params: { orgId: IDS.acme, name: '../x' }, body: { value: 'v', kind: 'env' } }).catch(e => e)
    expect(refused).toMatchObject({ code: 'validation_failed' })
    expect(requests.map(r => [r.method, r.path, r.headers['if-none-match'] ?? 'none'])).toEqual([
      ['PUT', `${base}/secrets/DEPLOY_TOKEN`, '*'],
      ['DELETE', `${base}/workspaces/${WS}/secrets/DEPLOY_TOKEN`, 'none'],
    ])
    expectCsrf(requests)
  })
})

describe('WEB-18: usage, billing, audit log, activity', () => {
  const summary = {
    period: { start: '2026-12-01', end: '2026-12-31' },
    plan: { id: 'default', name: 'Default' },
    meters: [{ meter: 'runner.seconds', unit: 'seconds', used: 3600, limitKey: 'runner.seconds.monthly', limit: 360000, percent: 1 }],
  }
  const billing = {
    provider: 'fake',
    enabled: true,
    status: null,
    plan: { id: 'default', name: 'Default' },
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    graceEndsAt: null,
    billingEmail: 'owner@acme.test',
    allowedRedirectOrigins: ['http://localhost:5180'],
  }

  test('usage: summary of a period, daily with range and grouping, and the plan; reads carry no CSRF token', async () => {
    const { c, requests } = client(r => {
      if (r.path.includes('/usage/summary')) return { status: 200, body: summary }
      if (r.path.includes('/usage/daily')) return { status: 200, body: { series: [{ key: 'total', points: [{ day: '2026-12-01', quantity: 60 }] }] } }
      return { status: 200, body: { plan: { id: 'default', name: 'Default' }, limits: { 'members.max': 10, 'runner.resource_classes': ['small'], 'storage.bytes.max': null }, periodEnd: '2027-01-01T00:00:00.000Z' } }
    })
    const got = await c.call('usage.summary', { params: { orgId: IDS.acme }, query: { period: 'previous' } })
    await c.call('usage.daily', { params: { orgId: IDS.acme }, query: { meter: 'runner.seconds', from: '2026-11-02', to: '2026-12-01', groupBy: 'workspace' } })
    const plan = await c.call('plan.get', { params: { orgId: IDS.acme } })
    expect(got.meters[0]).toMatchObject({ meter: 'runner.seconds', used: 3600, limit: 360000, percent: 1 })
    expect(plan.limits['runner.resource_classes']).toEqual(['small'])
    expect(requests.map(r => r.path)).toEqual([
      `${base}/usage/summary?period=previous`,
      `${base}/usage/daily?meter=runner.seconds&from=2026-11-02&to=2026-12-01&groupBy=workspace`,
      `${base}/plan`,
    ])
    expectCsrf(requests)
  })

  test('a daily range over 400 days is refused by the client before anything is sent', async () => {
    const { c, requests } = client(() => ({ status: 200, body: { series: [] } }))
    const error = await c.call('usage.daily', { params: { orgId: IDS.acme }, query: { meter: 'runner.seconds', from: '2025-10-27', to: '2026-12-01' } }).catch(e => e)
    expect(requests).toHaveLength(0)
    expect(error).toMatchObject({ code: 'validation_failed' })
  })

  test('billing: the view and plans; checkout with an Idempotency-Key and CSRF; the portal; the email', async () => {
    const { c, requests } = client(r => {
      if (r.path.endsWith('/billing/plans')) return { status: 200, body: { items: [{ id: 'team-test', name: 'Team', limits: { 'members.max': 10 }, displayPrice: { amountMinor: 2000, currency: 'USD', interval: 'month' }, purchasable: true, current: false }] } }
      if (r.path.endsWith('/billing/checkout')) return { status: 200, body: { url: 'http://localhost:5180/api/v1/dev/billing/fake-checkout?session=abc' } }
      if (r.path.endsWith('/billing/portal')) return { status: 200, body: { url: 'http://localhost:5180/api/v1/dev/billing/fake-portal?session=def' } }
      if (r.path.endsWith('/billing/email')) return { status: 200, body: { billingEmail: 'billing@acme.test' } }
      return { status: 200, body: billing }
    })
    const view = await c.call('billing.get', { params: { orgId: IDS.acme } })
    const plans = await c.call('billing.plans.list', { params: { orgId: IDS.acme } })
    const checkout = await c.call('billing.checkout', { params: { orgId: IDS.acme }, body: { planId: 'team-test' } }, { idempotencyKey: 'checkout-1' })
    const portal = await c.call('billing.portal', { params: { orgId: IDS.acme } })
    const email = await c.call('billing.email.update', { params: { orgId: IDS.acme }, body: { billingEmail: 'billing@acme.test' } })
    expect(view.allowedRedirectOrigins).toEqual(['http://localhost:5180'])
    expect(plans.items[0]!.displayPrice).toEqual({ amountMinor: 2000, currency: 'USD', interval: 'month' })
    expect([checkout.url, portal.url, email.billingEmail]).toEqual(['http://localhost:5180/api/v1/dev/billing/fake-checkout?session=abc', 'http://localhost:5180/api/v1/dev/billing/fake-portal?session=def', 'billing@acme.test'])
    expect(requests.map(r => [r.method, r.path, r.body ?? null])).toEqual([
      ['GET', `${base}/billing`, null],
      ['GET', `${base}/billing/plans`, null],
      ['POST', `${base}/billing/checkout`, { planId: 'team-test' }],
      ['POST', `${base}/billing/portal`, null],
      ['PUT', `${base}/billing/email`, { billingEmail: 'billing@acme.test' }],
    ])
    expect(requests[2]!.headers['idempotency-key']).toBe('checkout-1')
    expectCsrf(requests)
  })

  test('billing: plan_not_purchasable and already_subscribed come back with their reason', async () => {
    let calls = 0
    const { c } = client(() => errorAnswer(409, 'conflict', { reason: calls++ === 0 ? 'plan_not_purchasable' : 'already_subscribed' }))
    const first = await c.call('billing.checkout', { params: { orgId: IDS.acme }, body: { planId: 'default' } }, { idempotencyKey: 'k1' }).catch(e => e)
    const second = await c.call('billing.checkout', { params: { orgId: IDS.acme }, body: { planId: 'team-test' } }, { idempotencyKey: 'k2' }).catch(e => e)
    expect(first).toMatchObject({ status: 409, details: { reason: 'plan_not_purchasable' } })
    expect(second).toMatchObject({ status: 409, details: { reason: 'already_subscribed' } })
  })

  test('audit: the list with range and filters; the export through client.download, a POST with CSRF, its body streamed', async () => {
    const event = {
      id: '00000000-0000-4000-8000-0000000008a1',
      occurredAt: '2026-12-01T10:00:00.000Z',
      actor: { type: 'user', id: IDS.user, displayName: 'Owner', isMember: true },
      action: 'invitation.created',
      target: { type: 'invitation', id: INVITATION },
      outcome: 'success',
      ip: '127.0.0.1',
      userAgent: 'Mozilla/5.0',
      requestId: 'req_1',
      details: { role: 'editor' },
      sealed: true,
      chainSeq: 3,
    }
    const requests: RecordedRequest[] = []
    const fetch = async (url: string, init: RequestInit) => {
      const parsed = new URL(url, 'http://localhost:5180')
      const headers: Record<string, string> = {}
      new Headers(init.headers).forEach((v, k) => (headers[k] = v))
      requests.push({ method: init.method ?? 'GET', path: `${parsed.pathname}${parsed.search}`, headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
      if (parsed.pathname.endsWith('/export')) return new Response('id,occurred_at\n1,2026-12-01\n', { status: 200, headers: { 'content-type': 'text/csv', 'x-request-id': 'req_export' } })
      return new Response(JSON.stringify({ items: [event], nextCursor: null }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    c.setCsrfToken('csrf-token-1')
    const page = await c.call('audit.list', { params: { orgId: IDS.acme }, query: { from: '2026-11-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z', action: 'member.*', outcome: 'success', limit: 25 } })
    const res = await c.download('audit.export', { params: { orgId: IDS.acme }, body: { format: 'csv', from: '2026-11-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z', filters: { action: ['member.*'] } } })
    expect(page.items[0]!.action).toBe('invitation.created')
    expect(await res.text()).toBe('id,occurred_at\n1,2026-12-01\n')
    expect(res.headers.get('x-request-id')).toBe('req_export')
    const listed = new URL(requests[0]!.path, 'http://localhost')
    expect([listed.pathname, listed.searchParams.get('action'), listed.searchParams.get('outcome'), listed.searchParams.get('limit')]).toEqual([`${base}/audit-events`, 'member.*', 'success', '25'])
    expect(requests[1]).toMatchObject({ method: 'POST', path: `${base}/audit-events/export`, body: { format: 'csv', filters: { action: ['member.*'] } } })
    expect(requests[1]!.headers.accept).toContain('text/csv')
    expectCsrf(requests)
  })

  test('usage export through client.download (GET with the range); a 503 is retried, then thrown', async () => {
    let calls = 0
    const fetch = async () => {
      calls++
      return new Response(JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'req_503' } }), { status: 503, headers: { 'content-type': 'application/json' } })
    }
    const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    const error = await c.download('usage.export', { params: { orgId: IDS.acme }, query: { from: '2026-11-02', to: '2026-12-01' } }).catch(e => e)
    expect(error).toMatchObject({ status: 503 })
    expect(calls).toBe(3)

    const ok = createWebPlatformClient({ onUnauthorized: () => {}, fetch: async (url: string) => {
      expect(new URL(url, 'http://localhost').pathname + new URL(url, 'http://localhost').search).toBe(`${base}/usage/export?from=2026-11-02&to=2026-12-01`)
      return new Response('day,meter,dimension,quantity\n2026-12-01,runner.seconds,,60\n', { status: 200, headers: { 'content-type': 'text/csv' } })
    } })
    const res = await ok.download('usage.export', { params: { orgId: IDS.acme }, query: { from: '2026-11-02', to: '2026-12-01' } })
    expect((await res.text()).split('\n')[0]).toBe('day,meter,dimension,quantity')
  })

  test('activity: one workspace, 25 a page', async () => {
    const WS = '00000000-0000-4000-8000-0000000002a1'
    const { c, requests } = client(() => ({ status: 200, body: { items: [], nextCursor: null } }))
    await c.call('activity.list', { params: { orgId: IDS.acme }, query: { limit: 25, workspaceId: WS } })
    const listed = new URL(requests[0]!.path, 'http://localhost')
    expect([listed.pathname, listed.searchParams.get('workspaceId'), listed.searchParams.get('limit')]).toEqual([`${base}/activity`, WS, '25'])
  })
})
