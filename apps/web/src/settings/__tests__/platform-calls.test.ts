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

  test('delete: DELETE with { confirmSlug }, 202 { deletedAt }', async () => {
    const { c, requests } = client(() => ({ status: 202, body: { deletedAt: '2026-12-01T10:00:00.000Z' } }))
    const answer = await c.call('orgs.delete', { params: { orgId: IDS.acme }, body: { confirmSlug: 'acme-dev' } })
    expect(answer.deletedAt).toBe('2026-12-01T10:00:00.000Z')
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

  test('an answer that carried a value would not parse: the schema is strict', async () => {
    const { c } = client(() => ({ status: 200, body: { items: [{ ...secret, value: 'leaked' }] } }))
    const error = await c.call('secrets.org.list', { params: { orgId: IDS.acme } }).catch(e => e)
    expect(error).toMatchObject({ code: 'invalid_response' })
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
