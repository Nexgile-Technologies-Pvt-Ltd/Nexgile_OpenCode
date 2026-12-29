/**
 * GitHub webhooks (PLT-05 step 7) against OPS-01's fake GitHub and PostgreSQL: the signature over the raw body (and
 * the previous secret during a rotation), deduplication and redelivery, the refusals that store nothing, large
 * bodies, the handlers of installation and repository events, the Git event bus and its retries, the "repositories
 * removed" hook, and the load case (1,000 deliveries at 50 per second, p95 under 100 ms).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { gitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { registerRepositoriesRemovedHook, type RepositoriesRemoved } from '../src/modules/git/hooks.ts'
import { WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE } from '../src/modules/git/github/webhooks.ts'
import { githubConfigOf } from './helpers/github.ts'
import { githubWorld, sign, type GitHubWorld } from './helpers/github-world.ts'
import { BASE } from './helpers/two-orgs.ts'

const PREVIOUS = 'previous-webhook-secret-of-the-rotation-0001'
let g: GitHubWorld
let installationId: string
beforeAll(async () => {
  g = await githubWorld({ previousSecret: PREVIOUS })
  const out = await g.install(g.members.admin, g.org.id, { installation: 42 })
  expect(out.location).toContain('installed=1')
  installationId = ((await g.w.t.admin`select id from git_installations where org_id = ${g.org.id}`) as Array<{ id: string }>)[0]!.id
  await g.until(10_000, async () => (await repos(g.org.id)).length === 3, 'the first sync')
})
afterAll(async () => {
  await g?.close()
})

async function repos(orgId: string): Promise<string[]> {
  const res = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${orgId}/repositories?limit=100`)
  return (res.body.items as Array<{ fullName: string }>).map((r) => r.fullName).sort()
}

async function delivery(id: string) {
  return ((await g.w.t.admin`select status, attempts, payload is not null as has_payload, event, action, last_error from webhook_deliveries where delivery_id = ${id}`) as Array<Record<string, any>>)[0] ?? null
}

async function jobsOf(id: string) {
  return (await g.w.t.admin`select status, attempts, payload, dedupe_key from jobs where kind = 'github.webhook' and payload->>'deliveryId' = ${id} order by created_at`) as Array<Record<string, any>>
}

const settled = (id: string) => async () => {
  const d = await delivery(id)
  return d !== null && ['done', 'ignored', 'dead'].includes(d.status as string)
}

/** A push of `octo-org/alpha` as GitHub sends it (the fields the handler reads). */
function pushPayload(extra: Record<string, unknown> = {}) {
  return { ref: 'refs/heads/main', after: 'a'.repeat(40), repository: { id: 50_001, full_name: 'octo-org/alpha', pushed_at: Math.floor(Date.now() / 1000) }, installation: { id: 42 }, ...extra }
}

describe('receiving', () => {
  test('a wrong, missing or malformed signature answers 401 and stores nothing', async () => {
    const before = (await g.w.t.admin`select count(*)::int as n from webhook_deliveries`)[0].n
    const wrong = await g.webhook('push', pushPayload(), { secret: 'not-the-webhook-secret-at-all-000000000' })
    const missing = await g.webhook('push', pushPayload(), { headers: { 'x-hub-signature-256': '' } })
    const malformed = await g.webhook('push', pushPayload(), { headers: { 'x-hub-signature-256': 'sha1=abc' } })
    expect([wrong.status, missing.status, malformed.status]).toEqual([401, 401, 401])
    expect(wrong.body.error.code).toBe('unauthenticated')
    expect((await g.w.t.admin`select count(*)::int as n from webhook_deliveries`)[0].n).toBe(before)
    expect(await jobsOf(wrong.deliveryId)).toEqual([])
    const metrics = await g.w.request('/metrics', { listener: 'internal' }).then((r) => r.text())
    expect(metrics).toMatch(/github_webhooks_total\{event="push",outcome="signature_invalid"\} 3/)
    // the log line has the delivery id, not the body or headers
    const line = g.w.lines.map((l) => JSON.parse(l)).find((l) => l.event === 'github_webhook_signature_invalid' && l.delivery_id === wrong.deliveryId)
    expect(line).toBeDefined()
    expect(JSON.stringify(line)).not.toContain('octo-org/alpha')
  })

  test('the same delivery id twice: one row and one job; the second answers 200', async () => {
    const first = await g.webhook('push', pushPayload())
    const second = await g.webhook('push', pushPayload(), { deliveryId: first.deliveryId })
    expect(first.status).toBe(202)
    expect(first.body).toEqual({})
    expect(second.status).toBe(200)
    expect(second.body).toEqual({})
    const jobs = await jobsOf(first.deliveryId)
    expect(jobs.length).toBe(1)
    expect(jobs[0]!.payload).toEqual({ provider: 'github', deliveryId: first.deliveryId })
    expect(jobs[0]!.dedupe_key).toBe(`github:${first.deliveryId}:1`)
    await g.until(5000, settled(first.deliveryId), 'the push is processed')
    expect(await delivery(first.deliveryId)).toMatchObject({ status: 'done', attempts: 1, has_payload: false })
    // a third copy after it is done changes nothing either
    expect((await g.webhook('push', pushPayload(), { deliveryId: first.deliveryId })).status).toBe(200)
    expect((await jobsOf(first.deliveryId)).length).toBe(1)
  })

  test('refusals that store nothing: no X-GitHub-Delivery, a long one, no event, a signed body that is not JSON, 26 MB', async () => {
    const count = async () => (await g.w.t.admin`select (select count(*) from webhook_deliveries)::int as d, (select count(*) from jobs where kind = 'github.webhook')::int as j`)[0]
    const before = await count()
    const noId = await g.webhook('push', pushPayload(), { headers: { 'x-github-delivery': '' } })
    const longId = await g.webhook('push', pushPayload(), { deliveryId: 'x'.repeat(101) })
    const noEvent = await g.webhook('push', pushPayload(), { headers: { 'x-github-event': '' } })
    const notJson = await g.webhook('push', null, { body: 'this is not json' })
    expect([noId.status, longId.status, noEvent.status, notJson.status]).toEqual([400, 400, 400, 400])
    expect(noId.body.error.code).toBe('bad_request')
    // 26 MB: refused from Content-Length before the body is read
    const big = 'x'.repeat(26 * 1024 * 1024)
    const huge = await g.w.fetch(`${BASE}/api/v1/webhooks/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': Bun.randomUUIDv7(), 'x-hub-signature-256': sign(g.fake.webhookSecret, big) },
      body: big,
    })
    expect(huge.status).toBe(413)
    expect(await count()).toEqual(before)
  })

  test('a 2 MB body is accepted: the job holds only the ids, the delivery row holds the body until the job ends', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    let seenId = ''
    const stop = gitEventBus.subscribe('test.large', { events: ['push'] }, async (e) => {
      if ((e.payload as { padding?: string }).padding) {
        seenId = e.deliveryId
        await gate
      }
    })
    try {
      const padding = 'p'.repeat(2 * 1024 * 1024)
      const res = await g.webhook('push', pushPayload({ padding }))
      expect(res.status).toBe(202)
      const jobs = await jobsOf(res.deliveryId)
      expect(jobs.map((j) => j.payload)).toEqual([{ provider: 'github', deliveryId: res.deliveryId }])
      await g.until(5000, async () => seenId === res.deliveryId, 'the subscriber sees it')
      const running = (await g.w.t.admin`select status, length(payload->>'padding') as n from webhook_deliveries where delivery_id = ${res.deliveryId}`)[0]
      expect(running).toEqual({ status: 'running', n: padding.length })
      release()
      await g.until(5000, settled(res.deliveryId), 'the job ends')
      expect(await delivery(res.deliveryId)).toMatchObject({ status: 'done', has_payload: false })
    } finally {
      release()
      stop()
    }
  })

  test('the previous secret is accepted while GITHUB_APP_WEBHOOK_SECRET_PREVIOUS is set, and 401 once it is unset', async () => {
    const res = await g.webhook('push', pushPayload(), { secret: PREVIOUS })
    expect(res.status).toBe(202)
    const after = g.w.app({ config: { github: githubConfigOf(g.fake) } })
    const body = JSON.stringify(pushPayload())
    const refused = await after.fetch(`${BASE}/api/v1/webhooks/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': Bun.randomUUIDv7(), 'x-hub-signature-256': sign(PREVIOUS, body) },
      body,
    })
    expect(refused.status).toBe(401)
  })
})

describe('processing', () => {
  test('installation_repositories.added adds the repository to the list within 5 s; removed marks it removed', async () => {
    const inst = g.fixtures.installations.find((i) => i.id === 42)!
    inst.repositories.push('octo-org/delta')
    const added = await g.webhook('installation_repositories', {
      action: 'added',
      installation: { id: 42 },
      repository_selection: 'selected',
      repositories_added: [{ id: 50_004, name: 'delta', full_name: 'octo-org/delta', private: true }],
      repositories_removed: [],
    })
    expect(added.status).toBe(202)
    const took = await g.until(5000, async () => (await repos(g.org.id)).includes('octo-org/delta'), 'delta is listed')
    console.info(`[webhooks] installation_repositories.added listed after ${took} ms`)
    // the follow-up sync fills in the default branch
    await g.until(5000, async () => ((await g.w.t.admin`select default_branch from repositories where external_id = '50004'`)[0]?.default_branch ?? null) === 'main', 'the sync fills delta in')

    const calls: RepositoriesRemoved[] = []
    const remove = registerRepositoriesRemovedHook('test.removed', async (e) => {
      calls.push(e)
    })
    try {
      inst.repositories.pop()
      const removed = await g.webhook('installation_repositories', {
        action: 'removed',
        installation: { id: 42 },
        repository_selection: 'selected',
        repositories_added: [],
        repositories_removed: [{ id: 50_004, name: 'delta', full_name: 'octo-org/delta', private: true }],
      })
      expect(removed.status).toBe(202)
      await g.until(5000, async () => calls.length === 1, 'the hook is called')
      expect(await repos(g.org.id)).toEqual(['octo-org/alpha', 'octo-org/beta', 'octo-org/gamma'])
      const deltaId = ((await g.w.t.admin`select id from repositories where external_id = '50004'`) as Array<{ id: string }>)[0]!.id
      expect(calls[0]).toEqual({ orgId: g.org.id, installationId, repositoryIds: [deltaId], removedAt: expect.any(Date), byUserId: null, reason: 'removed_from_installation' })
    } finally {
      remove()
    }
  })

  test('repository events update the rows: renamed, archived, edited default branch', async () => {
    const repo = { id: 50_003, full_name: 'octo-org/gamma-renamed', default_branch: 'release', private: true, archived: true, html_url: `${g.fake.webUrl}/octo-org/gamma-renamed`, clone_url: `${g.fake.webUrl}/octo-org/gamma-renamed.git` }
    const res = await g.webhook('repository', { action: 'renamed', repository: repo, installation: { id: 42 }, changes: { repository: { name: { from: 'gamma' } } } })
    await g.until(5000, settled(res.deliveryId), 'processed')
    const row = (await g.w.t.admin`select full_name, default_branch, archived from repositories where external_id = '50003'`)[0]
    expect(row).toEqual({ full_name: 'octo-org/gamma-renamed', default_branch: 'release', archived: true })
    // put it back as the fake has it
    const back = await g.webhook('repository', { action: 'edited', repository: { ...repo, full_name: 'octo-org/gamma', default_branch: 'trunk', archived: false, html_url: `${g.fake.webUrl}/octo-org/gamma`, clone_url: `${g.fake.webUrl}/octo-org/gamma.git` }, installation: { id: 42 } })
    await g.until(5000, settled(back.deliveryId), 'processed')
  })

  test('events that are worked on together or late: one that is older than what is known changes nothing, and none brings a removed repository back', async () => {
    const { org, owner } = await g.newOrg('order')
    await g.install(owner, org.id, { installation: 43, user: 'octo-hidden-user' })
    const row = async () => ((await g.w.t.admin`select external_id as "externalId", full_name as "fullName", default_branch as branch, pushed_at as "pushedAt", removed_at as "removedAt" from repositories where org_id = ${org.id}`) as Array<{ externalId: string; fullName: string; branch: string; pushedAt: Date | null; removedAt: Date | null }>)[0]
    await g.until(10_000, async () => (await row()) !== undefined, 'synced')
    const { externalId, fullName, branch } = (await row())!
    const about = (o: Record<string, unknown>) => ({ installation: { id: 43 }, repository: { id: Number(externalId), full_name: fullName, default_branch: branch, private: true, archived: false, html_url: `${g.fake.webUrl}/${fullName}`, clone_url: `${g.fake.webUrl}/${fullName}.git`, ...o } })
    const send = async (event: string, body: Record<string, unknown>) => {
      const { deliveryId } = await g.webhook(event, body)
      await g.until(5000, settled(deliveryId), 'processed')
    }
    // a push says when it was, and an event from before the push still says the new default branch
    await send('push', { ref: `refs/heads/${branch}`, after: 'a'.repeat(40), ...about({ pushed_at: 1_900_000_000 }) })
    await send('push', { ref: `refs/heads/${branch}`, after: 'b'.repeat(40), ...about({ pushed_at: 1_800_000_000 }) })
    await send('repository', { action: 'edited', ...about({ default_branch: 'trunk' }) })
    expect(await row()).toMatchObject({ branch: 'trunk', pushedAt: new Date(1_900_000_000_000) })
    // an event that was received later is done already
    await g.w.t.admin`update repositories set synced_at = now() + interval '1 minute' where org_id = ${org.id}`
    await send('repository', { action: 'edited', ...about({ default_branch: 'older' }) })
    await send('installation_repositories', { action: 'removed', installation: { id: 43 }, repository_selection: 'selected', repositories_added: [], repositories_removed: [{ id: Number(externalId), full_name: fullName, private: true }] })
    expect(await row()).toMatchObject({ branch: 'trunk', removedAt: null })
    // the App is uninstalled while the event before it is worked on
    await g.w.t.admin`update repositories set synced_at = now() - interval '1 minute' where org_id = ${org.id}`
    let late = ''
    await g.w.t.admin.begin(async (tx) => {
      await tx`update repositories set removed_at = now() where org_id = ${org.id}`
      late = (await g.webhook('repository', { action: 'edited', ...about({ default_branch: 'late' }) })).deliveryId
      await g.until(5000, async () => (await delivery(late))?.status === 'running', 'the event is being worked on')
      await Bun.sleep(300)
    })
    await g.until(5000, settled(late), 'processed')
    expect((await row())!.removedAt).not.toBeNull()
    // for the tests below, which install it for another organisation
    await send('installation', { action: 'deleted', installation: { id: 43 } })
  })

  test('events of an unknown installation or repository are stored ignored and not published', async () => {
    const published: GitEvent[] = []
    const stop = gitEventBus.subscribe('test.ignored', {}, async (e) => {
      published.push(e)
    })
    try {
      const unknownInst = await g.webhook('push', pushPayload({ installation: { id: 999_999 } }))
      const unknownRepo = await g.webhook('push', pushPayload({ repository: { id: 123_456, full_name: 'octo-org/nope' } }))
      const created = await g.webhook('installation', { action: 'created', installation: { id: 999_998, account: { login: 'someone' } }, repositories: [] })
      for (const d of [unknownInst, unknownRepo, created]) await g.until(5000, settled(d.deliveryId), 'processed')
      for (const d of [unknownInst, unknownRepo, created]) expect(await delivery(d.deliveryId)).toMatchObject({ status: 'ignored', has_payload: false })
      expect(published.filter((e) => [unknownInst.deliveryId, unknownRepo.deliveryId, created.deliveryId].includes(e.deliveryId))).toEqual([])
      // no installation row was created for the unattached installation
      expect((await g.w.t.admin`select count(*)::int as n from git_installations where external_id = '999998'`)[0].n).toBe(0)
    } finally {
      stop()
    }
  })

  test('a subscriber that throws once makes the job retry; on the retry every subscriber gets the same delivery id', async () => {
    const seen: Record<string, string[]> = { a: [], b: [], c: [] }
    let failed = false
    const subs = [
      gitEventBus.subscribe('test.a', { provider: 'github', events: ['pull_request'] }, async (e) => {
        seen.a!.push(e.deliveryId)
      }),
      gitEventBus.subscribe('test.b', { events: ['pull_request'] }, async (e) => {
        seen.b!.push(e.deliveryId)
        if (!failed) {
          failed = true
          throw new Error('subscriber b fails once')
        }
      }),
      gitEventBus.subscribe('test.c', { events: ['pull_request'] }, async (e) => {
        seen.c!.push(e.deliveryId)
      }),
    ]
    try {
      const res = await g.webhook('pull_request', { action: 'opened', number: 1, repository: { id: 50_001, full_name: 'octo-org/alpha' }, installation: { id: 42 } })
      await g.until(5000, async () => (await delivery(res.deliveryId))?.status === 'failed', 'the first attempt fails')
      const failedRow = await delivery(res.deliveryId)
      expect(failedRow).toMatchObject({ status: 'failed', has_payload: true })
      expect(failedRow!.last_error).toContain('test.b')
      await g.dueNow(['github.webhook'])
      await g.until(5000, settled(res.deliveryId), 'the retry succeeds')
      // The worker completes the job in its own transaction after the handler settled the delivery (packages/db's jobs.ts)
      await g.until(5000, async () => (await jobsOf(res.deliveryId)).every((j) => j.status !== 'running'), 'the job is completed')
      expect((await jobsOf(res.deliveryId)).map((j) => [j.status, j.attempts])).toEqual([['done', 2]])
      expect(seen).toEqual({ a: [res.deliveryId, res.deliveryId], b: [res.deliveryId, res.deliveryId], c: [res.deliveryId] })
      expect(await delivery(res.deliveryId)).toMatchObject({ status: 'done', has_payload: false })
    } finally {
      for (const s of subs) s()
    }
  })

  test('a delivery whose job ended dead is processed again when GitHub redelivers it', async () => {
    let fail = true
    const calls: string[] = []
    const stop = gitEventBus.subscribe('test.dead', { events: ['check_run'] }, async (e) => {
      calls.push(e.deliveryId)
      if (fail) throw new Error('down for now')
    })
    try {
      const payload = { action: 'completed', check_run: { id: 1 }, repository: { id: 50_001, full_name: 'octo-org/alpha' }, installation: { id: 42 } }
      const res = await g.webhook('check_run', payload)
      await g.until(5000, async () => (await delivery(res.deliveryId))?.status === 'failed', 'the first attempt fails')
      // The queue records the failure after the delivery row. Changing the job before that loses the race: the queue's
      // retry time (10 s × 2^attempts away) replaces the run_at below, and the last attempt comes too late.
      await g.until(5000, async () => (await jobsOf(res.deliveryId))[0]?.status === 'failed', 'the job waits for its retry')
      // the next attempt is the last one
      await g.w.t.admin`update jobs set attempts = max_attempts - 1, run_at = now() where kind = 'github.webhook' and payload->>'deliveryId' = ${res.deliveryId} and status = 'failed'`
      await g.until(5000, async () => (await delivery(res.deliveryId))?.status === 'dead', 'the job is dead')
      expect(await delivery(res.deliveryId)).toMatchObject({ status: 'dead', has_payload: false })
      fail = false
      const again = await g.webhook('check_run', payload, { deliveryId: res.deliveryId })
      expect(again.status).toBe(202)
      await g.until(5000, settled(res.deliveryId), 'the redelivery is processed')
      expect(await delivery(res.deliveryId)).toMatchObject({ status: 'done', attempts: 2, has_payload: false })
      // As above, the queue completes each job after the handler settled its delivery
      await g.until(5000, async () => (await jobsOf(res.deliveryId)).every((j) => j.status !== 'running'), 'the jobs are completed')
      const jobs = await jobsOf(res.deliveryId)
      expect(jobs.map((j) => [j.status, j.dedupe_key])).toEqual([
        ['dead', `github:${res.deliveryId}:1`],
        ['done', `github:${res.deliveryId}:2`],
      ])
      expect(calls.at(-1)).toBe(res.deliveryId)
    } finally {
      stop()
    }
  })

  test('suspend stops tokens (installation_suspended) until unsuspend', async () => {
    const tokens = g.w.deps.git.tokens!
    const req = { orgId: g.org.id, installationId, permissionSet: 'runner' as const, purpose: 'runner' as const }
    await tokens.installationToken(req)
    const s = await g.webhook('installation', { action: 'suspend', installation: { id: 42, suspended_at: new Date().toISOString(), account: { login: 'octo-org' } } })
    await g.until(5000, settled(s.deliveryId), 'processed')
    const calls = g.fake.requests.length
    const err = await tokens.installationToken(req).catch((e: unknown) => e)
    expect((err as { reason?: string }).reason).toBe('suspended')
    expect(g.fake.requests.length).toBe(calls)
    const list = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/git/installations`)
    expect(list.body.items[0].suspended).toBe(true)
    // the sync and branch routes say why
    const branches = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${((await g.w.t.admin`select id from repositories where external_id = '50001'`)[0] as { id: string }).id}/branches`)
    expect(branches.status).toBe(409)
    expect(branches.body.error.details).toEqual({ reason: 'installation_suspended' })
    const u = await g.webhook('installation', { action: 'unsuspend', installation: { id: 42, suspended_at: null, account: { login: 'octo-org' } } })
    await g.until(5000, settled(u.deliveryId), 'processed')
    expect((await tokens.installationToken(req)).token).toMatch(/^ghs_/)
    const audit = (await g.w.t.admin`select details->>'state' as s from audit_events where org_id = ${g.org.id} and action = 'git.installation.suspended' order by occurred_at, id`) as Array<{ s: string }>
    expect(audit.map((a) => a.s)).toEqual(['suspended', 'unsuspended'])
  })

  test('installation.deleted marks the installation and its repositories removed and calls the hook', async () => {
    const { org, owner } = await g.newOrg('deleted')
    const out = await g.install(owner, org.id, { installation: 43, user: 'octo-hidden-user' })
    expect(out.location).toContain('installed=1')
    await g.until(10_000, async () => ((await g.w.t.admin`select count(*)::int as n from repositories where org_id = ${org.id} and removed_at is null`)[0].n as number) === 1, 'synced')
    const instId = ((await g.w.t.admin`select id from git_installations where org_id = ${org.id}`) as Array<{ id: string }>)[0]!.id
    const calls: RepositoriesRemoved[] = []
    const remove = registerRepositoriesRemovedHook('test.deleted', async (e) => {
      calls.push(e)
    })
    try {
      const res = await g.webhook('installation', { action: 'deleted', installation: { id: 43, account: { login: 'octo-hidden' } }, repositories: [] })
      await g.until(5000, async () => calls.length === 1, 'the hook is called')
      expect(calls[0]).toMatchObject({ orgId: org.id, installationId: instId, reason: 'uninstalled' })
      expect(calls[0]!.repositoryIds.length).toBe(1)
      const row = (await g.w.t.admin`select removed_at from git_installations where id = ${instId}`)[0] as { removed_at: Date | null }
      expect(row.removed_at).not.toBeNull()
      expect((await g.w.t.admin`select count(*)::int as n from repositories where org_id = ${org.id} and removed_at is null`)[0].n).toBe(0)
      const audit = (await g.w.t.admin`select actor_type, actor_id, details from audit_events where org_id = ${org.id} and action = 'git.installation.removed_on_github'`) as Array<Record<string, any>>
      expect(audit).toEqual([{ actor_type: 'webhook', actor_id: `github:${res.deliveryId}`, details: { provider: 'github', external_id: '43', repositories_removed: 1, delivery_id: res.deliveryId } }])
      // the same delivery again (a retry): nothing new
      await g.webhook('installation', { action: 'deleted', installation: { id: 43 } })
      await Bun.sleep(300)
      expect((await g.w.t.admin`select count(*)::int as n from audit_events where org_id = ${org.id} and action = 'git.installation.removed_on_github'`)[0].n).toBe(1)
    } finally {
      remove()
    }
  })
})

describe('load', () => {
  test('1,000 signed deliveries at 50 per second: p95 under 100 ms', async () => {
    const times: number[] = []
    const started = Date.now()
    const pending: Promise<void>[] = []
    for (let i = 0; i < 1000; i++) {
      const due = started + i * 20
      const wait = due - Date.now()
      if (wait > 0) await Bun.sleep(wait)
      // The world's clock drives the rate limiter (300 a second, global): it follows the wall clock here.
      g.w.clock.now = Date.now()
      pending.push(
        (async () => {
          const t0 = performance.now()
          const res = await g.webhook('push', pushPayload({ after: i.toString(16).padStart(40, '0') }))
          times.push(performance.now() - t0)
          if (res.status !== 202) throw new Error(`delivery ${i} answered ${res.status} ${res.text}`)
        })(),
      )
    }
    await Promise.all(pending)
    times.sort((a, b) => a - b)
    const p = (q: number) => times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)]!
    console.info(`[webhooks load] 1000 deliveries in ${Date.now() - started} ms: p50 ${p(0.5).toFixed(1)} ms, p95 ${p(0.95).toFixed(1)} ms, p99 ${p(0.99).toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms`)
    expect(p(0.95)).toBeLessThan(100)
    // 50 a second from one installation is within its limit (OPS-13): nothing was dropped
    expect(g.w.lines.filter((l) => l.includes('"github_webhook_dropped"'))).toEqual([])
    await g.until(60_000, async () => ((await g.w.t.admin`select count(*)::int as n from webhook_deliveries where status in ('queued', 'running')`)[0].n as number) === 0, 'every delivery is processed')
  }, 120_000)
})

describe('limits (OPS-13)', () => {
  test(`OPS-13: past ${WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE} deliveries of one installation in a minute, the next answers 202, is dropped and logged; other installations go on`, async () => {
    // The installation's minute used up (in the world's rate-limit store, at the world's clock). After the job tests: it
    // moves the world's clock on, which they must not see.
    const now = g.w.clock.now
    for (let i = 0; i < WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE; i++) await g.w.deps.rateLimitStore.hit('webhooks.github:77', WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE, 60)
    const dropped = await g.webhook('push', pushPayload({ installation: { id: 77 } }))
    expect(dropped.status).toBe(202)
    expect(dropped.body).toEqual({})
    expect(await delivery(dropped.deliveryId)).toBeNull()
    expect(await jobsOf(dropped.deliveryId)).toEqual([])
    const line = g.w.lines.map((l) => JSON.parse(l)).find((l) => l.event === 'github_webhook_dropped' && l.delivery_id === dropped.deliveryId)
    expect(line).toMatchObject({ level: 'warn', github_event: 'push', installation_external_id: '77', limit_per_minute: WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE })
    expect(JSON.stringify(line)).not.toContain('octo-org/alpha')
    const metrics = await g.w.request('/metrics', { listener: 'internal' }).then((r) => r.text())
    expect(metrics).toMatch(/github_webhooks_total\{event="push",outcome="dropped"\} 1/)
    // Installation 42 is not limited by 77's deliveries; a bad signature is refused before anything is counted
    const other = await g.webhook('push', pushPayload())
    expect(other.status).toBe(202)
    expect(await delivery(other.deliveryId)).not.toBeNull()
    expect((await g.webhook('push', pushPayload({ installation: { id: 77 } }), { secret: 'not-the-webhook-secret-at-all-000000000' })).status).toBe(401)
    // A minute and more later, 77's deliveries are stored again
    g.w.clock.now = now + 120_000
    const later = await g.webhook('push', pushPayload({ installation: { id: 77 } }))
    expect(later.status).toBe(202)
    expect(await delivery(later.deliveryId)).not.toBeNull()
  })
})

describe('the log and table scan', () => {
  test('no token, JWT, client secret, user token or webhook secret in logs, answers or any table', async () => {
    const report = await g.scan()
    console.info(`[scan] ${g.secrets().length} secret values; searched ${Object.entries(report.searched).filter(([, n]) => n > 0).length} sources (${Object.values(report.searched).reduce((a, b) => a + b, 0)} texts)`)
    expect(g.fake.state.installationTokens.size).toBeGreaterThan(3)
    expect(g.fake.state.userTokens.size).toBeGreaterThan(0)
    expect(g.jwts.size).toBeGreaterThan(0)
    expect(report.found).toEqual([])
  })
})
