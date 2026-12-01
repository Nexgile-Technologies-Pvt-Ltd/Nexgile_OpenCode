/**
 * OPS-07 end to end, with the real processes: an API process (fake OIDC sign-in) where an owner deletes an
 * organisation, restores it and deletes it again, and a person deletes their account; then a worker whose privacy
 * clock is 8 days ahead (PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS, development and test only) finishes both requests on its
 * first sweep, and an API process on that clock refuses a late restore (410). What main.ts wires (routes, the worker's
 * `privacy.deletion` and `privacy.retention` jobs, their dependencies) is exercised here; the steps themselves are in
 * src/privacy/__tests__/privacy.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { expectNoPassword, getJson, platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'
import { authHeaders, signIn, type SignedIn } from './helpers/sign-in.ts'

const PUBLIC_URL = 'http://localhost:5180'
let t: PlatformTestDb
let oidc: FakeOidcServer
const processes: PlatformProcess[] = []
let baseUrl = ''

const env = (extra: Record<string, string> = {}) => ({
  PLATFORM_PUBLIC_URL: PUBLIC_URL,
  PLATFORM_OIDC_ISSUER: oidc.issuer,
  PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-privacy',
  PLATFORM_OIDC_CLIENT_SECRET: 'privacy-secret',
  ...extra,
})

async function start(extra: Record<string, string>): Promise<{ p: PlatformProcess; url: string }> {
  const p = spawnOnDb(t.url, env(extra))
  processes.push(p)
  const { publicPort } = await p.waitForListening(20_000)
  return { p, url: `http://127.0.0.1:${publicPort}` }
}

beforeAll(async () => {
  t = await platformTestDb()
  oidc = await startFakeOidcServer({ clientId: 'nexgile-web-privacy', clientSecret: 'privacy-secret', users: [], license: null })
  baseUrl = (await start({ PLATFORM_ROLE: 'api' })).url
}, 30_000)
afterAll(async () => {
  for (const p of processes) p.kill('SIGKILL')
  await oidc?.close()
  await t?.drop()
})

const json = (person: SignedIn, method: string, path: string, body?: unknown, url = baseUrl) =>
  getJson(`${url}${path}`, {
    method,
    headers: { ...authHeaders(person, PUBLIC_URL), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

const request = async (id: string) =>
  (await t.admin`select status, subject_type, completed_at, steps from deletion_requests where id = ${id}`)[0] as { status: string; subject_type: string; completed_at: Date | null; steps: Record<string, { status: string }> }

describe('deleting an organisation and an account, with the real API and worker processes', () => {
  test('delete, restore, delete; DELETE /me; a worker 8 days ahead finishes both; restore is then 410', async () => {
    const stamp = Date.now().toString(36)
    const owner = await signIn(baseUrl, `privacy-owner-${stamp}@acme.test`)
    const created = await json(owner, 'POST', '/api/v1/orgs', { name: 'Acme Privacy', slug: `acme-privacy-${stamp}` })
    expect(created.status).toBe(201)
    const org = created.body.org as { id: string; slug: string }

    // Delete: 202 with the request and its date; access stops; every owner is emailed the date.
    const first = await json(owner, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: org.slug })
    expect(first.status).toBe(202)
    expect([typeof first.body.requestId, typeof first.body.hardDeleteAfter, typeof first.body.deletedAt]).toEqual(['string', 'string', 'string'])
    expect(new Date(first.body.hardDeleteAfter as string).getTime() - new Date(first.body.deletedAt as string).getTime()).toBe(7 * 86_400_000)
    expect((await json(owner, 'GET', `/api/v1/orgs/${org.id}`)).status).toBe(404)
    const emails = (await t.admin`select template, user_id from email_outbox where template = 'org.deletion_scheduled'`) as Array<{ template: string; user_id: string }>
    expect(emails).toEqual([{ template: 'org.deletion_scheduled', user_id: owner.userId }])

    // Restore within the 7 days: the request is cancelled and the organisation is back.
    const restored = await json(owner, 'POST', `/api/v1/orgs/${org.id}/restore`)
    expect(restored.status).toBe(200)
    expect((await request(first.body.requestId as string)).status).toBe('cancelled')
    expect((await json(owner, 'GET', `/api/v1/orgs/${org.id}`)).status).toBe(200)

    // Deleted again: a new request.
    const second = await json(owner, 'DELETE', `/api/v1/orgs/${org.id}`, { confirmSlug: org.slug })
    expect(second.status).toBe(202)
    expect(second.body.requestId).not.toBe(first.body.requestId)

    // A person deletes their own account (they are the only member of their organisation, which goes with them).
    const leaver = await signIn(baseUrl, `privacy-leaver-${stamp}@acme.test`)
    const own = await json(leaver, 'POST', '/api/v1/orgs', { name: 'Leaver', slug: `leaver-${stamp}` })
    expect(own.status).toBe(201)
    const gone = await json(leaver, 'DELETE', '/api/v1/me')
    expect(gone.status).toBe(202)
    expect((await getJson(`${baseUrl}/api/v1/me`, { headers: { cookie: leaver.cookie } })).status).toBe(401)

    // The worker, 8 days ahead: its first sweep runs every request that is due.
    const worker = spawnOnDb(t.url, env({ PLATFORM_ROLE: 'worker', PLATFORM_JOBS_POLL_MS: '100', PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '8' }))
    processes.push(worker)
    const finished = await within(30_000, async () => {
      const rows = (await t.admin`select count(*)::int as n from deletion_requests where status in ('scheduled', 'running')`)[0] as { n: number }
      return rows.n === 0
    })
    expect(finished).not.toBeNull()
    const orgRequest = await request(second.body.requestId as string)
    expect(orgRequest.status).toBe('done')
    expect(Object.values(orgRequest.steps).every((s) => s.status === 'done')).toBe(true)
    const person = await request(gone.body.requestId as string)
    expect([person.subject_type, person.status]).toEqual(['user', 'done'])
    expect((await t.admin`select count(*)::int as n from organizations where id = ${org.id} or id = ${(own.body.org as { id: string }).id}`)[0].n).toBe(0)
    expect((await t.admin`select count(*)::int as n from users where id = ${leaver.userId}`)[0].n).toBe(0)
    expect((await t.admin`select count(*)::int as n from memberships where org_id = ${org.id}`)[0].n).toBe(0)
    await worker.waitFor((e) => e.event === 'privacy_deletion_sweep', 10_000)
    await worker.waitFor((e) => e.event === 'privacy.deletion.done' && e.deletion_request_id === second.body.requestId, 10_000)
    await worker.waitFor((e) => e.event === 'privacy_retention', 20_000)

    worker.kill('SIGTERM')
    await worker.exited

    // An API process on the same clock: a third organisation, deleted now, is past its 7 days there and the worker
    // has not run: 410. The one the worker deleted is gone with its memberships: 404, as for any organisation.
    const third = await json(owner, 'POST', '/api/v1/orgs', { name: 'Acme Third', slug: `acme-third-${stamp}` })
    expect(third.status).toBe(201)
    const thirdOrg = third.body.org as { id: string; slug: string }
    expect((await json(owner, 'DELETE', `/api/v1/orgs/${thirdOrg.id}`, { confirmSlug: thirdOrg.slug })).status).toBe(202)
    const ahead = await start({ PLATFORM_ROLE: 'api', PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '8' })
    const later = await signIn(ahead.url, `privacy-owner-${stamp}@acme.test`)
    const late = await json(later, 'POST', `/api/v1/orgs/${thirdOrg.id}/restore`, undefined, ahead.url)
    expect([late.status, (late.body.error as { code?: string } | undefined)?.code]).toEqual([410, 'gone'])
    const deleted = await json(later, 'POST', `/api/v1/orgs/${org.id}/restore`, undefined, ahead.url)
    expect([deleted.status, (deleted.body.error as { code?: string } | undefined)?.code]).toEqual([404, 'not_found'])

    for (const p of processes) expectNoPassword(p, t.url)
  }, 90_000)
})
