/**
 * PRQ-6 on PostgreSQL: the last commits of an organisation's agents with whose name stands on each (src/modules/git/person/commits.ts).
 * The runners tell of them over the real route for events; who may read them, what they read of a chat, and when a row goes.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { AGENT_COMMITS_PAGE, AgentCommits } from '@nexgile/platform-client'
import { RunnerEventsResponse } from '@nexgile/platform-client/internal'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { ApiError } from '../src/http/errors.ts'
import { COMMITS_KEPT, COMMITS_KEPT_DAYS, registerCommitsSink } from '../src/modules/git/person/commits.ts'
import { PERSON_COMMITS_FLAG } from '../src/modules/git/person/service.ts'
import type { RunnerControl } from '../src/modules/runners/control.ts'
import { sweepAccounts } from './helpers/person-accounts.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000

let w: OrgsWorld
let app: WorldApp
let removeSink: () => void
let org: OrgRef
let elsewhere: OrgRef
let adam: Person
let eddie: Person
let mia: Person
let grace: Person
let shop: string
let theirs: string
/** Eddie's workspace, and one of Mia's that Eddie may open too; Adam, who is an Admin, opens neither. */
let eddies: string
let mias: string

const admin = () => w.t.admin
const flag = async (enabled: boolean) => {
  await admin()`insert into feature_flags (key, rules, updated_at, updated_by) values (${PERSON_COMMITS_FLAG}, ${{ enabled, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}
const choose = async (identity: string) => {
  const res = await app.call(adam, 'PUT', `/api/v1/orgs/${org.id}/git/settings`, { commits: { identity, required: false } })
  expect([res.status, res.text]).toEqual([200, expect.any(String)])
}
let made = 0
const sha = () => createHash('sha1').update(`${++made}`).digest('hex')
const iso = (ago = 0) => new Date(w.clock.now - ago).toISOString()

async function repository(orgId: string, provider: 'github' | 'azure_devops', fullName: string, htmlUrl: string): Promise<string> {
  const [id, installation] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await admin()`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${installation}, ${orgId}, ${provider}, ${String(700_000 + ++made)}, ${fullName.split('/')[0]!}, 'organization', 'selected', '{}'::jsonb, now(), now())`
  await admin()`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installation}, ${provider}, ${String(900_000 + ++made)}, ${fullName}, 'main', true, ${htmlUrl}, ${`${htmlUrl}.git`}, now())`
  return id
}
async function workspace(name: string, owner: Person, repositories: string[], others: Person[] = []): Promise<string> {
  const id = Bun.randomUUIDv7()
  await admin()`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${id}, ${org.id}, ${name}, ${owner.userId}, 'interactive', 'running', 'running', now(), 'fake', now())`
  await admin()`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${id}, ${org.id}, ${id}, 'small', 'runner:test', now(), now())`
  for (const who of [owner, ...others]) await admin()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${org.id}, ${who.userId}, ${who === owner ? 'owner' : 'editor'}, ${owner.userId}, now())`
  for (const [position, repositoryId] of repositories.entries()) await admin()`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${org.id}, ${repositoryId}, ${position})`
  return id
}

type Told = { userId?: string; title?: string; sessionId?: string; data: { repositoryId?: string; as?: string; why?: string; commits: { sha: string; at: string }[] } }
/** What a workspace's runner sends; how many events were taken. */
async function tell(workspaceId: string, ...events: Told[]): Promise<{ accepted: number; rejected: string[] }> {
  const res = await app.request('/internal/v1/runner/events', {
    listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner:${org.id}:${workspaceId}`, 'content-type': 'application/json' },
    body: JSON.stringify({ events: events.map(({ data, ...event }) => ({ id: Bun.randomUUIDv7(), type: 'session.committed', at: iso(), sessionId: 'chat-1', ...event, data: { repositoryId: shop, as: 'person', ...data } })) }),
  })
  const text = await res.text()
  expect([res.status, text]).toEqual([200, expect.any(String)])
  const { accepted, rejected } = RunnerEventsResponse.parse(JSON.parse(text))
  return { accepted: typeof accepted === 'number' ? accepted : (accepted as unknown[]).length, rejected: rejected.map((one) => one.reason) }
}
const list = async (who = adam, cursor?: string) => {
  const res = await app.call(who, 'GET', `/api/v1/orgs/${org.id}/git/commits${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
  expect([res.status, res.text]).toEqual([200, expect.any(String)])
  return AgentCommits.parse(res.body)
}
const kept = async () => ((await admin()`select sha from agent_commits order by committed_at desc, id desc`) as { sha: string }[]).map((row) => row.sha)
const sweep = () => sweepAccounts(app.deps, w.t.db, () => w.clock.now)

beforeAll(async () => {
  w = await orgsWorld()
  const runnerControl = new Proxy(w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const [, orgId, workspaceId] = /^Bearer runner:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '') ?? []
          if (!orgId || !workspaceId) throw new ApiError('unauthenticated')
          return { kind: 'runner', runnerInstanceId: workspaceId, orgId, workspaceId, homeWorkspaceId: workspaceId, credentialId: 'c', credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  app = w.app({ deps: { runnerControl } })
  removeSink = registerCommitsSink(app.deps)
  const boss = await w.signIn(uniqueEmail('owner'))
  ;[adam, eddie, mia, grace] = (await Promise.all(['adam', 'eddie', 'mia', 'grace'].map((name) => w.signIn(uniqueEmail(name))))) as [Person, Person, Person, Person]
  org = await createOrg(w, boss, 'Contoso', `contoso-${Date.now().toString(36)}`)
  elsewhere = await createOrg(w, grace, 'Elsewhere', `elsewhere-${Date.now().toString(36)}`)
  await addMember(w, org.id, adam, 'admin')
  await addMember(w, org.id, eddie, 'editor')
  await addMember(w, org.id, mia, 'editor')
  await admin()`update users set display_name = 'Eddie Editor' where id = ${eddie.userId}`
  shop = await repository(org.id, 'github', 'contoso/shop', 'https://github.com/contoso/shop')
  theirs = await repository(elsewhere.id, 'github', 'elsewhere/secret', 'https://github.com/elsewhere/secret')
  eddies = await workspace('Checkout', eddie, [shop])
  mias = await workspace('Reports', mia, [shop], [eddie])
}, 120_000)
afterAll(async () => {
  removeSink?.()
  await w?.close()
}, 60_000)
beforeEach(async () => {
  await flag(true)
  await choose('person')
  await admin()`delete from agent_commits`
  await admin()`delete from runner_events`
})

describe('what a workspace tells of', () => {
  test('is listed with whose name stands on it, the newest first', async () => {
    const [mine, bots, beside] = [sha(), sha(), sha()]
    expect(await tell(eddies,
      { userId: eddie.userId, title: 'Voucher makes the total 0.00', data: { commits: [{ sha: mine, at: iso(3_000) }] } },
      { title: 'Nightly: raise versions', sessionId: 'nightly', data: { as: 'bot', why: 'schedule', commits: [{ sha: bots, at: iso(2_000) }] } },
      { userId: eddie.userId, data: { as: 'bot_with_person', commits: [{ sha: beside, at: iso(1_000) }] } },
    )).toEqual({ accepted: 3, rejected: [] })
    const { items, nextCursor } = await list()
    expect(nextCursor).toBeNull()
    expect(items.map(({ id, ...item }) => item)).toEqual([
      { sha: beside, url: `https://github.com/contoso/shop/commit/${beside}`, repository: 'contoso/shop', committedAt: iso(1_000), as: 'bot_with_person', why: null, person: { id: eddie.userId, name: 'Eddie Editor' }, workspace: { id: eddies, name: 'Checkout' }, chat: null },
      { sha: bots, url: `https://github.com/contoso/shop/commit/${bots}`, repository: 'contoso/shop', committedAt: iso(2_000), as: 'bot', why: 'schedule', person: null, workspace: { id: eddies, name: 'Checkout' }, chat: null },
      { sha: mine, url: `https://github.com/contoso/shop/commit/${mine}`, repository: 'contoso/shop', committedAt: iso(3_000), as: 'person', why: null, person: { id: eddie.userId, name: 'Eddie Editor' }, workspace: { id: eddies, name: 'Checkout' }, chat: null },
    ])
  })

  test('what a chat is called is for the people of its workspace', async () => {
    await admin()`update memberships set role = 'admin' where org_id = ${org.id} and user_id = ${eddie.userId}`
    try {
      await tell(mias, { userId: mia.userId, title: 'What we pay', data: { commits: [{ sha: sha(), at: iso() }] } })
      expect((await list(eddie)).items).toMatchObject([{ workspace: { name: 'Reports' }, chat: { sessionId: 'chat-1', title: 'What we pay' } }])
      const res = await app.call(adam, 'GET', `/api/v1/orgs/${org.id}/git/commits`)
      expect(res.body.items).toMatchObject([{ workspace: { name: 'Reports' }, chat: null }])
      expect(res.text).not.toContain('What we pay')
    } finally {
      await admin()`update memberships set role = 'editor' where org_id = ${org.id} and user_id = ${eddie.userId}`
    }
  })

  test('is kept once, however often and from wherever it is told', async () => {
    const [one, two] = [sha(), sha()]
    await tell(eddies, { userId: eddie.userId, data: { commits: [{ sha: one, at: iso(1_000) }] } })
    await tell(eddies, { userId: eddie.userId, data: { commits: [{ sha: one, at: iso(1_000) }, { sha: two, at: iso() }] } })
    await tell(mias, { userId: mia.userId, data: { commits: [{ sha: one, at: iso() }] } })
    expect((await list()).items.map((item) => [item.sha, item.person?.id])).toEqual([[two, eddie.userId], [one, eddie.userId]])
  })

  test('counts for its own repositories and its own people', async () => {
    const commits = () => [{ sha: sha(), at: iso() }]
    // a repository of another organisation, and one that is not in the workspace
    const other = await repository(org.id, 'github', 'contoso/other', 'https://github.com/contoso/other')
    expect((await tell(eddies, { data: { repositoryId: theirs, commits: commits() } }, { data: { repositoryId: other, commits: commits() } }, { data: { repositoryId: Bun.randomUUIDv7(), commits: commits() } })).accepted).toBe(3)
    expect(await kept()).toEqual([])
    // somebody who may not open the workspace, and somebody of another organisation
    await tell(eddies, { userId: mia.userId, data: { commits: commits() } }, { userId: grace.userId, data: { commits: commits() } })
    expect((await list()).items.map((item) => [item.as, item.person])).toEqual([['person', null], ['person', null]])
  })

  test('is taken apart strictly: no other word, no time in the future, a reason that is not known is left out', async () => {
    const at = iso()
    expect(await tell(eddies,
      { data: { commits: [{ sha: 'main', at }] } },
      { data: { as: 'root', commits: [{ sha: sha(), at }] } },
      { data: { commits: [] } },
    )).toEqual({ accepted: 0, rejected: ['invalid_data', 'invalid_data', 'invalid_data'] })
    // a field that only a later release knows is left out, and the commit counts
    const later = sha()
    expect(await tell(mias, { userId: mia.userId, data: { commits: [{ sha: later, at, message: 'Fix the total' } as never] } })).toEqual({ accepted: 1, rejected: [] })
    const all = (await admin()`select * from agent_commits`) as { sha: string }[]
    expect([all.map((row) => row.sha), JSON.stringify(all).includes('Fix the total')]).toEqual([[later], false])
    await admin()`delete from agent_commits`
    await tell(eddies, { title: `Token ghp_${'a1B2'.repeat(9)} works`, data: { as: 'bot', why: 'moon_phase', commits: [{ sha: sha(), at: new Date(w.clock.now + 30 * DAY).toISOString() }] } })
    const [row] = await admin()`select title, why, committed_at from agent_commits`
    expect(row).toMatchObject({ why: null, committed_at: new Date(w.clock.now) })
    expect(row!.title).toStartWith('Token ')
    expect(row!.title).not.toContain('a1B2a1B2')
  })

  test('is not kept with our bot, or with the switch off', async () => {
    await choose('bot')
    await tell(eddies, { userId: eddie.userId, data: { commits: [{ sha: sha(), at: iso() }] } })
    await choose('person')
    await flag(false)
    await tell(eddies, { userId: eddie.userId, data: { commits: [{ sha: sha(), at: iso() }] } })
    expect(await kept()).toEqual([])
  })
})

describe('who reads it', () => {
  test('Owners and Admins of the organisation, in the browser, with the switch on', async () => {
    const path = `/api/v1/orgs/${org.id}/git/commits`
    expect([(await app.call(adam, 'GET', path)).status, (await app.call(eddie, 'GET', path)).status, (await app.call(grace, 'GET', path)).status]).toEqual([200, 403, 404])
    expect((await app.request(path)).status).toBe(401)
    expect((await app.call(adam, 'GET', `${path}?cursor=nonsense`)).status).toBe(400)
    await flag(false)
    const off = await app.call(adam, 'GET', path)
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  })

  test('page by page, each commit once, fast with a thousand', async () => {
    const all = Array.from({ length: COMMITS_KEPT }, () => ({ sha: sha(), at: iso(60_000) }))
    for (let i = 0; i < all.length; i += 500) await tell(eddies, ...Array.from({ length: 10 }, (_, n) => ({ userId: eddie.userId, data: { commits: all.slice(i + n * 50, i + n * 50 + 50) } })))
    const seen: string[] = []
    const took: number[] = []
    let cursor: string | undefined
    do {
      const start = performance.now()
      const page = await list(adam, cursor)
      took.push(performance.now() - start)
      expect(page.items.length).toBeLessThanOrEqual(AGENT_COMMITS_PAGE)
      seen.push(...page.items.map((item) => item.sha))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect([seen.length, new Set(seen).size]).toEqual([COMMITS_KEPT, COMMITS_KEPT])
    expect(took.sort((a, b) => a - b)[Math.floor(took.length * 0.95)]).toBeLessThan(1_000)
  })
})

describe('when a row goes', () => {
  const some = async (at = iso()) => {
    const one = sha()
    await tell(eddies, { userId: eddie.userId, title: 'A chat', data: { commits: [{ sha: one, at }] } })
    return one
  }

  test('after ninety days, and the oldest of more than a thousand', async () => {
    const fresh = await some()
    await some(iso(COMMITS_KEPT_DAYS * DAY + 60_000))
    await sweep()
    expect(await kept()).toEqual([fresh])
    await admin()`insert into agent_commits (org_id, id, workspace_id, repository_id, sha, session_id, named_as, committed_at, created_at)
      select ${org.id}, gen_random_uuid(), ${eddies}, ${shop}, encode(sha256(i::text::bytea), 'hex'), 'c', 'bot', ${iso(60_000)}::timestamptz, now() from generate_series(1, ${COMMITS_KEPT + 20}) i`
    await sweep()
    const left = await kept()
    expect([left.length, left[0]]).toEqual([COMMITS_KEPT, fresh])
  })

  test('at once when the organisation has our bot again, and what came in the same moment with the sweep', async () => {
    await some()
    await choose('bot_with_person')
    expect((await list()).items).toHaveLength(1)
    await choose('bot')
    expect([(await list()).items, await kept()]).toEqual([[], []])
    await admin()`insert into agent_commits (org_id, id, workspace_id, repository_id, sha, session_id, named_as, committed_at, created_at) values (${org.id}, ${Bun.randomUUIDv7()}, ${eddies}, ${shop}, ${sha()}, 'c', 'bot', now(), now())`
    await sweep()
    expect(await kept()).toEqual([])
  })

  test('with its workspace and its repository; a person who left is not named', async () => {
    const id = await workspace('Short', mia, [shop])
    await tell(id, { userId: mia.userId, data: { commits: [{ sha: sha(), at: iso() }] } })
    expect((await list()).items).toHaveLength(1)
    await admin()`update workspaces set state = 'deleted' where id = ${id}`
    expect((await list()).items).toEqual([])
    await sweep()
    expect(await kept()).toEqual([])

    const leaver = await w.signIn(uniqueEmail('leaver'))
    await addMember(w, org.id, leaver, 'editor')
    const of = await workspace('Of somebody', leaver, [shop], [eddie])
    await tell(of, { userId: leaver.userId, data: { commits: [{ sha: sha(), at: iso() }] } })
    await admin()`delete from memberships where org_id = ${org.id} and user_id = ${leaver.userId}`
    expect((await list()).items).toMatchObject([{ as: 'person', person: null }])
  })
})
