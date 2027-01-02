/**
 * CTL-5 (#2385): what people do with the repositories that they may read at the Git host, and with the others: invitations into a workspace, new workspaces,
 * threads from each door, shared chats, tasks that start by themselves (docs/cloud/repository-rights.md). Rita may read `pay`, Olivia may not.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { MyPersonalSecrets, RepositoriesPage, WorkspaceAccessAnswer, WorkspaceAccessList, type WorkspaceAccessEntry } from '@nexgile/platform-client'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { standingIn } from '../src/authz/own-roles.ts'
import { repositoriesFor } from '../src/cowork/chat/repositories.ts'
import { Access } from '../src/cowork/task-triggers/access.ts'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads, configuredThreadsEnv, startThread } from '../src/cowork/threads/service.ts'
import { handoffEnvOf } from '../src/handoff/env.ts'
import { startCloudTaskWith } from '../src/handoff/start-cloud-task.ts'
import { createGateway } from '../src/modules/gateway/index.ts'
import { PERSON_COMMITS_FLAG } from '../src/modules/git/person/service.ts'
import { ownerIsThere, peopleForRunner, placeFor } from '../src/modules/runners/access.ts'
import { dueWakes } from '../src/modules/runners/store.ts'
import { listForRunner } from '../src/cowork/shares/runner.ts'
import { keepWords } from '../src/cowork/shares/store.ts'
import { registerPersonalSecretHooks } from '../src/modules/personal-secrets/hooks.ts'
import { TUNNELS_FLAG } from '../src/modules/tunnels/index.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { rightsWorld, type RightsWorld } from './helpers/rights-world.ts'
import { addMember, uniqueEmail, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000

let x: RightsWorld
let p: RightsWorld['people']
let main: string
let pay: string
beforeAll(async () => {
  x = await rightsWorld()
  p = x.people
  ;({ main, pay } = x.hosts.GitLab)
}, 120_000)
afterAll(() => x?.close())
beforeEach(async () => {
  await x.reset()
  expect((await x.choose('person')).status).toBe(200)
  await x.link(p.rita, 'GitLab')
  await x.link(p.olivia, 'GitLab')
  await x.rights.settled()
})

const url = (path: string) => `/api/v1/orgs/${x.org.id}${path}`
const later = (minutes: number) => void (x.g.w.clock.now += minutes * MINUTE)
const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => x.g.w.t.db.withOrg(x.org.id, fn, { name: 'test.work' })
const ritasRole = (role: 'reporter' | 'guest') => void x.s.gitlab.people.all.get('rita')!.roles.set(71, role)
/** Rita loses the right to read `pay` at the host while the function runs. */
const withoutPay = async (fn: () => Promise<void>) => {
  ritasRole('guest')
  try {
    await fn()
  } finally {
    ritasRole('reporter')
  }
}
const NAME = 'shop/web/pay'
const switchOn = async (key: string) => {
  await x.g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, '{"enabled":true,"percent":100}'::jsonb, now(), 'ops@nexgile.test') on conflict (key) do update set rules = excluded.rules`
  await x.app.deps.flags.refresh()
}
const closedAt = (why: string) => ({ why, provider: 'gitlab', baseUrl: x.hosts.GitLab.baseUrl, host: expect.any(String) })

describe('secrets of one person (CTL-8)', () => {
  test('are for the repositories that they may read, and what is for a workspace stays while it is closed for them', async () => {
    const stop = registerPersonalSecretHooks()
    const { admin } = x.g.w.t
    await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.personal_secrets', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.app.deps.flags.refresh()
    try {
      const ws = await x.workspace(p.rita, [main, pay], [[p.max, 'editor']])
      const put = (who: Person, to: { workspaceIds?: string[]; repositoryIds?: string[] }) => x.call(who, 'PUT', url('/me/secrets/MY_KEY'), { value: 'made-up', everywhere: false, endsAt: null, expectedVersion: null, ...to })
      const placesOf = async (who: Person) => {
        const { items } = MyPersonalSecrets.parse((await x.call(who, 'GET', url('/me/secrets'))).body)
        return items.map((s) => [...s.workspaces.map((w) => w.id), ...s.repositories.map((r) => r.id)])
      }
      expect((await put(p.olivia, { repositoryIds: [pay] })).status).toBe(404)
      expect((await put(p.olivia, { repositoryIds: [main] })).status).toBe(200)
      expect(await placesOf(p.olivia)).toEqual([[main]])
      expect((await put(p.rita, { workspaceIds: [ws], repositoryIds: [pay] })).status).toBe(200)
      expect(await placesOf(p.rita)).toEqual([[ws, pay]])
      await withoutPay(async () => {
        later(61)
        await x.sweep()
        expect(await x.placesOf(ws)).toContain('rita closed:no_access')
        // the workspace has its name still; the repository is not there for her
        expect(await placesOf(p.rita)).toEqual([[ws]])
      })
      later(61)
      await x.sweep()
      expect(await x.placesOf(ws)).toContain('rita owner')
      expect(await placesOf(p.rita)).toEqual([[ws, pay]])
      // whoever is taken off the list while their place is closed has nothing for it any more
      const second = await x.workspace(p.olivia, [main], [[p.rita, 'editor']])
      expect((await x.call(p.rita, 'PUT', url('/me/secrets/MY_KEY'), { everywhere: false, endsAt: null, expectedVersion: 1, workspaceIds: [second] })).status).toBe(200)
      await x.unlink(p.rita, 'GitLab')
      await x.rights.settled()
      await x.sweep()
      expect(await x.placesOf(second)).toContain('rita closed:not_linked')
      expect(await placesOf(p.rita)).toEqual([[second]])
      expect((await x.call(p.olivia, 'DELETE', url(`/workspaces/${second}/access/${p.rita.userId}`))).status).toBe(204)
      expect(await placesOf(p.rita)).toEqual([[]])
    } finally {
      stop()
      await admin`delete from feature_flags where key = 'cloud.personal_secrets'`
      await admin`delete from personal_secrets where org_id = ${x.org.id}`
      await x.app.deps.flags.refresh()
    }
  })
})

describe('who comes into a workspace', () => {
  const access = (ws: string, who?: Person) => url(`/workspaces/${ws}/access${who ? `/${who.userId}` : ''}`)
  const listed = async (ws: string, who: Person): Promise<Map<string, WorkspaceAccessEntry>> => {
    const res = await x.call(who, 'GET', access(ws))
    expect(res.status).toBe(200)
    return new Map(WorkspaceAccessList.parse(res.body).items.map((e) => [e.userId, e]))
  }

  test('somebody who may not read a repository there is invited with a closed place, which names it to who may read it alone; an owner lets them in by name', async () => {
    const ws = await x.workspace(p.rita, [main, pay], [[p.adam, 'editor']])
    // Adam manages all workspaces; he has linked nothing, so his own place closes too
    await x.sweep()
    const res = await x.call(p.rita, 'PUT', access(ws, p.olivia), { role: 'editor' })
    expect(res.status).toBe(200)
    expect(WorkspaceAccessAnswer.parse(res.body).access).toMatchObject({ userId: p.olivia.userId, role: 'editor', closed: closedAt('no_access'), repositories: [{ id: pay, fullName: NAME }] })
    expect(await x.placesOf(ws)).toEqual(['adam closed:not_linked', 'olivia closed:no_access', 'rita owner'])
    expect((await listed(ws, p.rita)).get(p.olivia.userId)).toMatchObject({ closed: closedAt('no_access'), repositories: [{ id: pay, fullName: NAME }] })
    // Adam looks after the workspace, and may not read either of them: he sees that there is one
    expect((await listed(ws, p.adam)).get(p.olivia.userId)).toMatchObject({ closed: closedAt('no_access'), repositories: [{ id: pay, fullName: null }] })
    // for herself it is closed, and nothing names what she may not read
    const hers = await x.call(p.olivia, 'GET', url(`/workspaces/${ws}`))
    expect([hers.status, hers.body.error.details]).toEqual([403, { reason: 'repository_rights', closed: closedAt('no_access') }])
    expect(JSON.stringify([hers.body, (await x.call(p.olivia, 'GET', url('/workspaces'))).body, await x.mine(p.olivia)])).not.toContain(NAME)

    // neither the person of the workspace nor an Admin lets her in, only an Owner of the organisation, and only for what is there
    const allow = (who: Person, repositoryIds: string[]) => x.call(who, 'PUT', `${access(ws, p.olivia)}/repositories`, { repositoryIds })
    for (const who of [p.rita, p.adam, p.olivia]) expect((await allow(who, [pay])).status).toBe(403)
    expect((await allow(p.owner, [x.hosts.GitHub.pay])).status).toBe(404)
    expect((await allow(p.owner, [pay])).status).toBe(200)
    expect(await x.placesOf(ws)).toEqual(['adam closed:not_linked', 'olivia editor', 'rita owner'])
    expect((await x.call(p.olivia, 'GET', url(`/workspaces/${ws}`))).status).toBe(200)
    expect((await listed(ws, p.rita)).get(p.olivia.userId)).toMatchObject({ role: 'editor', allowed: [{ id: pay, fullName: NAME }] })
    // it holds in this workspace alone
    expect((await x.access(p.olivia, [pay])).no).toEqual({ [NAME]: 'no_access' })
  })

  test('a closed place can change its role, and is gone with whoever is taken off the list', async () => {
    const ws = await x.workspace(p.rita, [pay])
    for (const role of ['editor', 'viewer'] as const) {
      expect((await x.call(p.rita, 'PUT', access(ws, p.olivia), { role })).body.access).toMatchObject({ role, closed: closedAt('no_access') })
      expect((await listed(ws, p.rita)).size).toBe(2)
    }
    const rows = (await x.g.w.t.admin`select action from audit_events where org_id = ${x.org.id} and target_id = ${ws} and action like 'workspace.access_%' order by id`) as Array<{ action: string }>
    expect(rows.map((r) => r.action)).toContain('workspace.access_held')
    expect((await x.call(p.rita, 'DELETE', access(ws, p.olivia))).status).toBe(204)
    expect(await x.placesOf(ws)).toEqual(['rita owner'])
    expect((await x.call(p.rita, 'DELETE', access(ws, p.olivia))).status).toBe(404)
    // what an owner allowed her there went with her: back on the list, she is asked for like anybody
    const allow = () => x.call(p.owner, 'PUT', `${access(ws, p.olivia)}/repositories`, { repositoryIds: [pay] })
    expect((await x.call(p.rita, 'PUT', access(ws, p.olivia), { role: 'editor' })).status).toBe(200)
    expect((await allow()).body.closed).toBeNull()
    expect(await x.placesOf(ws)).toEqual(['olivia editor', 'rita owner'])
    expect((await x.call(p.rita, 'DELETE', access(ws, p.olivia))).status).toBe(204)
    expect((await x.call(p.rita, 'PUT', access(ws, p.olivia), { role: 'editor' })).body.access).toMatchObject({ closed: closedAt('no_access') })
    expect((await x.call(p.rita, 'DELETE', access(ws, p.olivia))).status).toBe(204)
    // she may read it now, and is not in again by that
    x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'reporter')
    try {
      later(50)
      await x.sweep()
      expect(await x.placesOf(ws)).toEqual(['rita owner'])
      expect((await x.call(p.rita, 'PUT', access(ws, p.olivia), { role: 'editor' })).body.access).not.toHaveProperty('closed')
    } finally {
      x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'guest')
    }
  })

  test('the others go on with a workspace that is closed for its owner: it starts for them, and nobody reads that its owner left', async () => {
    const ws = await x.workspace(p.olivia, [pay], [[p.rita, 'editor']])
    await x.sweep()
    expect(await x.placesOf(ws)).toEqual(['olivia closed:no_access', 'rita editor'])
    const shown = async () => {
      const one = (await x.call(p.rita, 'GET', url(`/workspaces/${ws}`))).body.workspace.owner.left
      const list = (await x.call(p.rita, 'GET', url('/workspaces'))).body.items.find((w: { id: string }) => w.id === ws).owner.left
      return [one, list, !(await inOrg((tx) => ownerIsThere(tx, { id: ws, threadOf: null })))]
    }
    expect(await shown()).toEqual([false, false, false])
    // she is there still, so nobody takes it over
    expect((await x.call(p.adam, 'POST', url(`/workspaces/${ws}/transfer`), { toUserId: p.rita.userId })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'owner_is_member' } })
    // once she is off the list of the organisation she has left it, as before
    await x.g.w.t.admin`delete from memberships where org_id = ${x.org.id} and user_id = ${p.olivia.userId}`
    try {
      expect(await shown()).toEqual([true, true, true])
    } finally {
      await x.g.w.t.admin`insert into memberships (org_id, user_id, role) values (${x.org.id}, ${p.olivia.userId}, 'editor') on conflict do nothing`
    }
    // and whoever comes back has no place there before somebody gives it to them
    expect(await shown()).toEqual([true, true, true])
  })

  test('a workspace whose owner left goes to somebody who may not read all of it as a closed one', async () => {
    const left = await x.g.w.signIn(uniqueEmail('lena', 'octo.test'))
    await addMember(x.g.w, x.org.id, left, 'editor')
    const ws = await x.workspace(left, [pay])
    await x.g.w.t.admin`delete from memberships where org_id = ${x.org.id} and user_id = ${left.userId}`
    const res = await x.call(p.adam, 'POST', url(`/workspaces/${ws}/transfer`), { toUserId: p.olivia.userId })
    expect(res.status).toBe(200)
    expect(await x.placesOf(ws)).toEqual(['olivia closed:no_access'])
    const [row] = (await x.g.w.t.admin`select owner_user_id as owner from workspaces where id = ${ws}`) as Array<{ owner: string }>
    expect(row!.owner).toBe(p.olivia.userId)
  })

  test('whoever opens it is asked for again: a right that was lost a minute ago closes it at the door, for them alone', async () => {
    const ws = await x.workspace(p.rita, [main, pay], [[p.olivia, 'viewer']])
    expect((await x.call(p.owner, 'PUT', `${access(ws, p.olivia)}/repositories`, { repositoryIds: [pay] })).status).toBe(200)
    expect((await x.call(p.rita, 'GET', url(`/workspaces/${ws}`))).status).toBe(200)
    await withoutPay(async () => {
      later(2)
      const res = await x.call(p.rita, 'GET', url(`/workspaces/${ws}`))
      expect([res.status, res.body.error.details?.reason]).toEqual([403, 'repository_rights'])
      expect(res.body.error.message).not.toContain('pay')
      expect(await x.placesOf(ws)).toEqual(['olivia viewer', 'rita closed:no_access'])
      expect((await x.call(p.olivia, 'GET', url(`/workspaces/${ws}`))).status).toBe(200)
      expect((await x.call(p.rita, 'POST', url(`/workspaces/${ws}/start`))).status).toBe(403)
    })
    later(2)
    expect((await x.call(p.rita, 'GET', url(`/workspaces/${ws}`))).status).toBe(200)
  })

  test('a port or a shell from somebody\'s own computer is such a door too: it is asked for when it opens, and every few seconds while it is open', async () => {
    const ws = await x.workspace(p.rita, [main, pay])
    const token = await mintToken(x.g.w, x.org.id, p.rita, ['workspaces:read', 'workspaces:write', 'workspaces:connect'])
    await switchOn(TUNNELS_FLAG)
    try {
      const open = () => callWith(x.app, token, 'POST', url(`/workspaces/${ws}/tunnels`), { to: { kind: 'port', port: 5173 } })
      const before = await open()
      expect([before.status, before.body.ticket]).toEqual([200, expect.any(String)])
      await withoutPay(async () => {
        later(2)
        const res = await open()
        expect([res.status, res.body.error.details?.reason]).toEqual([403, 'repository_rights'])
        // administrators read of each try; of a page that is left open and asks again and again, once an hour
        const refused = async () => ((await x.g.w.t.admin`
          select actor_id as who, target_type as type, target_id as id from audit_events where org_id = ${x.org.id} and action = 'authz.denied' and details ->> 'reason' = 'repository_rights'
          order by occurred_at, id`) as Array<Record<string, unknown>>)
        const before = (await refused()).length
        expect((await open()).status).toBe(403)
        expect((await refused()).slice(before)).toEqual([{ who: expect.any(String), type: 'workspace', id: ws }])
        for (let i = 0; i < 3; i++) expect((await x.call(p.rita, 'GET', url(`/workspaces/${ws}`))).status).toBe(403)
        expect((await refused()).slice(before + 1)).toEqual([{ who: p.rita.userId, type: 'workspace', id: ws }])
        // what was open before asks for the place of its person (`may`, modules/tunnels/service.ts), which is none now
        expect(await inOrg((tx) => placeFor(tx, ws, p.rita.userId))).toBeNull()

        // the same in the second after the rule was set: that somebody came in just before, while the list held for everybody, says nothing of what they may read
        expect((await x.choose('list')).status).toBe(200)
        later(2)
        expect((await open()).status).toBe(200)
        // not with `choose`, which waits until the hosts were asked for everybody: this one takes its time
        x.s.gitlab.set({ latencyMs: 300 })
        try {
          expect((await x.call(p.adam, 'PUT', url('/git/settings'), { repositories: { by: 'person' } })).status).toBe(200)
          expect((await open()).status).toBe(403)
        } finally {
          x.s.gitlab.set({ latencyMs: 0 })
        }
      })
    } finally {
      await x.g.w.t.admin`delete from feature_flags where key = ${TUNNELS_FLAG}`
      await x.app.deps.flags.refresh()
    }
  })
})

describe('what was open when the company chose the rights of each person', () => {
  /** A line to a workspace, as a page opens it, and a program that never asked for the workspace before. */
  const gateway = () => createGateway({ ...x.app.deps, authorizer: dbAuthorizer(x.g.w.t.db) }, { instanceId: 'rights-gw', timers: false })
  const line = async (of: ReturnType<typeof gateway>, who: Person, ws: string) => {
    const origin = x.app.deps.config.allowedOrigins[0]!
    const answer = await of.route.upgrade(
      new Request(`${origin.replace(/^http/, 'ws')}${url(`/workspaces/${ws}/rpc`)}`.replace(/^ws/, 'http'), { headers: { cookie: who.cookie, origin, upgrade: 'websocket', connection: 'Upgrade' } }),
      undefined as never, { requestId: Bun.randomUUIDv7(), clientIp: '127.0.0.1' } as never,
    )
    return answer instanceof Response ? { status: answer.status, body: (await answer.json()) as { error: { message: string; details?: { reason?: string } } } } : { status: 101, body: null }
  }
  const refusedLines = async (who: Person, ws: string) => ((await x.g.w.t.admin`
    select details ->> 'reason' as reason from audit_events where org_id = ${x.org.id} and action = 'authz.denied' and actor_id = ${who.userId} and details ->> 'action' = 'workspace.connect' and target_id = ${ws}
    order by occurred_at, id`) as Array<{ reason: string }>).map((row) => row.reason)

  test('whoever linked no account is out when the choice is saved, however slow the host is; who linked one stays until it answered', async () => {
    const ws = await x.workspace(p.rita, [main, pay], [[p.adam, 'editor'], [p.olivia, 'viewer']])
    // commits carry the name of each person here, so the accounts stay linked while the list holds
    const identity = (is: 'person' | 'bot') => x.call(p.owner, 'PUT', url('/git/settings'), { commits: { identity: is } })
    await switchOn(PERSON_COMMITS_FLAG)
    expect((await identity('person')).status).toBe(200)
    expect((await x.choose('list')).status).toBe(200)
    await x.rights.settled()
    expect(await x.placesOf(ws)).toEqual(['adam editor', 'olivia viewer', 'rita owner'])
    later(2)
    x.s.gitlab.set({ latencyMs: 1_500 })
    try {
      expect((await x.call(p.owner, 'PUT', url('/git/settings'), { repositories: { by: 'person' } })).status).toBe(200)
      expect(await x.placesOf(ws)).toEqual(['adam closed:not_linked', 'olivia viewer', 'rita owner'])
      await x.rights.settled()
      expect(await x.placesOf(ws)).toEqual(['adam closed:not_linked', 'olivia closed:no_access', 'rita owner'])
    } finally {
      x.s.gitlab.set({ latencyMs: 0 })
      await identity('bot')
    }
  })

  test('a line to the workspace asks the host as every other door, says why it stays shut, and the audit log has it once an hour', async () => {
    const ws = await x.workspace(p.rita, [main, pay], [[p.olivia, 'viewer']])
    const gw = gateway()
    try {
      await x.rights.settled()
      expect((await line(gw, p.rita, ws)).status).toBe(101)
      // the right is lost at the host, and nothing but the line is asked for
      await withoutPay(async () => {
        later(2)
        const shut = await line(gw, p.rita, ws)
        expect([shut.status, shut.body?.error.details?.reason]).toEqual([403, 'repository_rights'])
        expect(shut.body!.error.message).not.toContain('pay')
        expect((await line(gw, p.rita, ws)).status).toBe(403)
        expect(await refusedLines(p.rita, ws)).toEqual(['repository_rights'])
        later(61)
        expect((await line(gw, p.rita, ws)).status).toBe(403)
        expect(await refusedLines(p.rita, ws)).toEqual(['repository_rights', 'repository_rights'])
      })
      later(2)
      expect((await line(gw, p.rita, ws)).status).toBe(101)
      // somebody who was never added reads what they always read, each time in the log
      for (let i = 0; i < 2; i++) expect((await line(gw, p.adam, ws)).body?.error.message).toBe('You were not added to this workspace.')
      expect(await refusedLines(p.adam, ws)).toEqual(['resource', 'resource'])
    } finally {
      await gw.shutdown()
    }
  })
})

describe('what is offered', () => {
  test('the choice of repositories is what the person may read; whoever connects them asks for every one, and one that was allowed by name is no choice', async () => {
    const listed = async (who: Person, more = '') => {
      const { status, body } = await x.call(who, 'GET', url(`/repositories?limit=100${more}`))
      expect(status).toBe(200)
      return RepositoriesPage.parse(body).items.map((r) => r.fullName).sort()
    }
    const every = ((await x.g.w.t.admin`select full_name as name from repositories where org_id = ${x.org.id} and removed_at is null`) as Array<{ name: string }>).map((r) => r.name).sort()
    const { mainName } = x.hosts.GitLab
    expect(await listed(p.rita)).toEqual([mainName, NAME, 'octo-org/beta'].sort())
    expect(await listed(p.olivia)).toEqual([mainName, 'octo-org/beta'].sort())
    expect(await listed(p.olivia, '&query=pay')).toEqual([])
    const ws = await x.workspace(p.rita, [pay], [[p.olivia, 'editor']])
    expect((await x.call(p.owner, 'PUT', url(`/workspaces/${ws}/access/${p.olivia.userId}/repositories`), { repositoryIds: [pay] })).status).toBe(200)
    expect(await listed(p.olivia)).not.toContain(NAME)
    // Adam connects them, and has linked nothing himself
    expect(await listed(p.adam)).toEqual(['octo-org/beta'])
    expect(await listed(p.adam, '&whole=true')).toEqual(every)
    expect(await listed(p.olivia, '&whole=true')).toEqual(await listed(p.olivia))
    // page by page nothing is told of what was left out
    const first = RepositoriesPage.parse((await x.call(p.olivia, 'GET', url('/repositories?limit=1'))).body)
    const second = RepositoriesPage.parse((await x.call(p.olivia, 'GET', url(`/repositories?limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`))).body)
    expect([first.items.length, second.items.length, second.nextCursor]).toEqual([1, 1, null])
    // its branches are there for who may read it
    const branches = async (who: Person) => (await x.call(who, 'GET', url(`/repositories/${pay}/branches`))).status
    expect(await branches(p.adam)).toBe(404)
    expect(await branches(p.rita)).not.toBe(404)
    await x.choose('list')
    expect(await listed(p.olivia)).toEqual(every)
  })
})

describe('what starts', () => {
  test('a new workspace takes only what its person may read, and does not say that there is more', async () => {
    const make = (who: Person, repositoryIds: string[]) => x.call(who, 'POST', url('/workspaces'), { name: 'New', repositoryIds })
    const [hidden, unknown] = [await make(p.olivia, [main, pay]), await make(p.olivia, [main, Bun.randomUUIDv7()])]
    expect([hidden.status, unknown.status]).toEqual([404, 404])
    expect(JSON.stringify(hidden.body)).not.toContain(NAME)
    // there is no provider of runners in this world: whoever may read all of them comes as far as that
    expect((await make(p.rita, [main, pay])).status).not.toBe(404)
    expect((await make(p.olivia, [main])).status).not.toBe(404)
    // a right that ended a minute ago counts
    await withoutPay(async () => {
      later(2)
      expect((await make(p.rita, [pay])).status).toBe(404)
    })
  })

  test('a chat program offers a person what they may read, in their own workspaces as in the others', async () => {
    const offered = async (who: Person) => {
      await x.rights.beforeShowing({ orgId: x.org.id, userId: who.userId })
      return inOrg(async (tx) => (await repositoriesFor({ rights: x.rights }, tx, who.userId, (await standingIn(tx, who.userId))!)).map((r) => r.name))
    }
    expect(await offered(p.rita)).toEqual(expect.arrayContaining([NAME, x.hosts.GitLab.mainName]))
    const olivias = await offered(p.olivia)
    expect(olivias).toContain(x.hosts.GitLab.mainName)
    expect(olivias).not.toContain(NAME)
    // not linked anywhere: what is public is left
    expect(await offered(p.adam)).toEqual(['octo-org/beta'])
    await x.choose('list')
    expect(await offered(p.olivia)).toContain(NAME)
  })

  test('a task that listens to a repository hears nothing for somebody who may not read it', async () => {
    const problem = async (who: Person, repositoryId: string) => {
      await x.rights.beforeWork({ orgId: x.org.id, userId: who.userId }, { repositoryIds: [repositoryId] })
      return inOrg((tx) => new Access(tx, { flags: x.app.deps.flags, rights: x.rights, chat: undefined as never, now: () => Date.now() }, who.userId).problem({ type: 'pull_request_opened', repositoryId } as never))
    }
    expect([await problem(p.rita, pay), await problem(p.olivia, pay), await problem(p.olivia, main)]).toEqual([null, 'rights', null])
    expect(await problem(p.rita, Bun.randomUUIDv7())).toBe('gone')
    await withoutPay(async () => {
      later(2)
      expect(await problem(p.rita, pay)).toBe('rights')
    })
    await x.choose('list')
    expect(await problem(p.olivia, pay)).toBeNull()
  })

  test('the workspace of somebody who lost a right starts nothing by itself: its runner is told who may work there, and nothing wakes it', async () => {
    const ws = await x.workspace(p.rita, [pay], [[p.olivia, 'editor']])
    await x.call(p.owner, 'PUT', url(`/workspaces/${ws}/access/${p.olivia.userId}/repositories`), { repositoryIds: [pay] })
    await x.g.w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped', next_wake_at = ${new Date(x.g.w.clock.now - MINUTE)} where id = ${ws}`
    const isDue = async () => (await dueWakes(x.g.w.t.db, new Date(x.g.w.clock.now))).some((w) => w.id === ws)
    const people = () => inOrg((tx) => peopleForRunner(tx, ws))
    const sorted = (list: Array<{ id: string; isOwner?: true }>) => list.sort((a, b) => a.id.localeCompare(b.id))
    expect(await isDue()).toBe(true)
    expect(sorted((await people())!)).toEqual(sorted([{ id: p.rita.userId, isOwner: true }, { id: p.olivia.userId }]))
    await withoutPay(async () => {
      later(50)
      await x.sweep()
      expect(await isDue()).toBe(false)
      expect(await people()).toEqual([{ id: p.olivia.userId }])
      expect(await inOrg((tx) => placeFor(tx, ws, p.rita.userId))).toBeNull()
    })
    later(50)
    await x.sweep()
    expect([await isDue(), (await people())!.length]).toEqual([true, 2])
    // where the list holds, the runner is told nobody, as before
    await x.choose('list')
    expect(await people()).toBeUndefined()
  })
})

describe('a thread that comes from outside', () => {
  test('the host is asked before it starts, whichever door it comes through, so a right that was lost a minute ago starts nothing', async () => {
    const flags = ['cloud.start_outside', 'cloud.tasks.start']
    for (const key of flags) await switchOn(key)
    const before = configuredThreadsEnv()
    configureCoworkThreads(coworkThreadsEnvOf(x.app.deps))
    try {
      const ws = await x.workspace(p.rita, [pay])
      const start = (who: Person, what: { workspaceId?: string; repository?: string }, key = crypto.randomUUID()) =>
        startThread({ orgId: x.org.id, userId: who.userId, door: 'api', fromName: 'build' }, { key, task: 'Repair the sums', ...what }).then(() => 'started', (e: { code: string }) => e.code)
      expect(await start(p.rita, { workspaceId: ws })).toBe('started')
      expect(await start(p.olivia, { repository: pay })).toBe('not_found')
      await withoutPay(async () => {
        // nobody opened anything and no sweep came by since: the start itself asks
        later(2)
        expect(await start(p.rita, { workspaceId: ws })).toBe('forbidden')
        expect(await x.placesOf(ws)).toEqual(['rita closed:no_access'])
        for (const repository of [pay, x.hosts.GitLab.payName]) expect(await start(p.rita, { repository })).toBe('not_found')
      })
    } finally {
      configureCoworkThreads(before)
      await x.g.w.t.admin`delete from feature_flags where key = any(${`{${flags.join(',')}}`}::text[])`
      await x.app.deps.flags.refresh()
    }
  })
})

describe('what Specs starts in the cloud', () => {
  test('a run is made in the name of somebody who may read the repository of its project, and of nobody else', async () => {
    const projectId = Bun.randomUUIDv7()
    const admin = x.g.w.t.admin
    await admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${projectId}, ${x.org.id}, ${`R${projectId.slice(-5).toUpperCase()}`}, 'Payments', 'organisation', ${p.owner.userId})`
      for (const [who, role] of [[p.owner, 'owner'], [p.rita, 'editor'], [p.olivia, 'editor']] as const) await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${projectId}, ${x.org.id}, ${who.userId}, ${role})`
    })
    await admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_by) values (${Bun.randomUUIDv7()}, ${x.org.id}, ${projectId}, ${pay}, ${p.owner.userId})`
    for (const who of [p.rita, p.olivia]) await x.workspace(who, [pay])
    const start = (who: Person) =>
      startCloudTaskWith(handoffEnvOf(x.app.deps), { orgId: x.org.id, projectId, prompt: 'Repair the sums', budgetUsd: 1, runAs: who.userId }).then(() => 'started', (e: { code: string }) => e.code)
    expect(await start(p.olivia)).toBe('run_as_no_access')
    expect(await start(p.rita)).toBe('started')
    await withoutPay(async () => {
      later(2)
      expect(await start(p.rita)).toBe('run_as_no_access')
    })
    await x.choose('list')
    expect(await start(p.olivia)).toBe('started')
  })
})

describe('an environment that is built ahead (MCH-3)', () => {
  test('its page names the repositories that the person may read, and what a build read and printed is for who may read all of them', async () => {
    await switchOn('cloud.environments')
    const [id, now] = [Bun.randomUUIDv7(), new Date(x.g.w.clock.now)]
    const admin = x.g.w.t.admin
    await admin`insert into environments (org_id, id, name, next_number, created_by, created_at, changed_at) values (${x.org.id}, ${id}, 'Shop', 2, ${p.owner.userId}, ${now}, ${now})`
    for (const [position, repositoryId] of [main, pay].entries()) await admin`insert into environment_repositories (org_id, environment_id, repository_id, position) values (${x.org.id}, ${id}, ${repositoryId}, ${position})`
    const commits = JSON.stringify([{ repositoryId: pay, branch: 'main', commit: 'a'.repeat(40) }])
    await admin`
      insert into environment_builds (org_id, id, environment_id, number, state, cause, asked_at, resource_class, look_at, ended_at, error_code, error_message, commits)
      values (${x.org.id}, ${Bun.randomUUIDv7()}, ${id}, 1, 'failed', 'added', ${now}, 'medium', ${now}, ${now}, 'step_failed', ${`${NAME}: no such package`}, ${commits}::text::jsonb)`
    const get = async (tail = '') => await x.call(p.adam, 'GET', url(`/environments/${id}${tail}`))
    const tails = ['', '/builds', '/builds/1', '/builds/1/log', '/compare?from=1&to=1']
    // Adam runs the organisation and has no account at the host
    const closed = await Promise.all(tails.map(get))
    expect(closed.map((r) => r.status)).toEqual([200, 200, 200, 403, 403])
    expect(closed.map((r) => r.text).join()).not.toContain(NAME)
    expect([closed[0]!.body.environment.repositories, closed[2]!.body.details]).toEqual([[], null])
    await x.unlink(p.rita, 'GitLab')
    await x.link(p.adam, 'GitLab', 'rita')
    const open = await Promise.all(tails.map(get))
    expect(open.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(open[0]!.body.environment.repositories.map((r: { fullName: string }) => r.fullName)).toEqual([x.hosts.GitLab.mainName, NAME])
    expect(open[2]!.body.details.message).toContain(NAME)
  })
})

describe('a chat that is shared', () => {
  /** A chat of a workspace of Rita's, to write in. */
  const share = async (repositories: string[], who: Person) => {
    const ws = await x.workspace(p.rita, repositories)
    const [id, now] = [Bun.randomUUIDv7(), new Date(x.g.w.clock.now)]
    await x.g.w.t.admin`insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
      values (${id}, ${x.org.id}, ${ws}, ${`261231-${id.slice(-6)}`}, ${`Chat ${id.slice(-6)}`}, ${'{"files":false,"until":null,"steps":[],"shown":[]}'}::text::jsonb, ${p.rita.userId}, ${now}, ${now})`
    await x.g.w.t.admin`insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, given_by, given_at) values (${Bun.randomUUIDv7()}, ${x.org.id}, ${id}, ${who.userId}, 'write', ${p.rita.userId}, ${now})`
    return { id, workspaceId: ws }
  }

  test('is open to who may read what its workspace works with, and says why to the others', async () => {
    await switchOn('cloud.shared_chats')
    const [{ id: open }, { id: closed }] = [await share([main], p.olivia), await share([main, pay], p.olivia)]
    const list = async () => {
      const { status, body } = await x.call(p.olivia, 'GET', url('/shared-chats?which=with_me'))
      expect(status).toBe(200)
      return [body.total, body.chats.map((c: { id: string }) => c.id)]
    }
    const path = (id: string, rest = '') => url(`/shared-chats/${id}${rest}`)
    expect(await list()).toEqual([1, [open]])
    expect((await x.call(p.olivia, 'GET', path(open))).status).toBe(200)
    const refused = [
      await x.call(p.olivia, 'GET', path(closed)), await x.call(p.olivia, 'GET', path(closed, '/entries')), await x.call(p.olivia, 'POST', path(closed, '/words'), { id: Bun.randomUUIDv7(), text: 'Hello' }),
    ]
    for (const res of refused.slice(0, 2)) expect([res.status, res.body.error.details]).toEqual([403, { reason: 'repository_rights', closed: closedAt('no_access') }])
    expect(refused[2]!.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(refused.map((r) => r.body))).not.toContain(NAME)
    // the right comes, and with it the chat
    x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'reporter')
    try {
      later(2)
      expect((await x.call(p.olivia, 'GET', path(closed))).status).toBe(200)
      expect((await list())[0]).toBe(2)
    } finally {
      x.s.gitlab.people.all.get('olivia.m')!.roles.set(71, 'guest')
    }
    later(2)
    expect((await x.call(p.olivia, 'GET', path(closed))).status).toBe(403)
    await x.choose('list')
    expect([(await list())[0], (await x.call(p.olivia, 'GET', path(closed))).status]).toEqual([2, 200])
  })

  test('a message that waited for its workspace does not go into the chat of somebody who may not read its repositories any more', async () => {
    await switchOn('cloud.shared_chats')
    const rights = x.s.gitlab.people.all.get('olivia.m')!.roles
    rights.set(71, 'reporter')
    try {
      const { id: sharedChatId, workspaceId } = await share([main, pay], p.olivia)
      const told = () => listForRunner(x.app.deps, { orgId: x.org.id, workspaceId })
      const said = { id: Bun.randomUUIDv7(), text: 'Push it to the other branch.' }
      await x.g.w.t.db.withOrg(x.org.id, (tx) => keepWords(tx, x.app.deps.keys, { ...said, chatId: sharedChatId, userId: p.olivia.userId, at: new Date(x.g.w.clock.now) }), { name: 'test.words' })
      expect((await told()).words.map(({ id, text, from }) => [id, text, from.id])).toEqual([[said.id, said.text, p.olivia.userId]])
      // the host is asked now: nobody opened a page since
      rights.set(71, 'guest')
      later(2)
      const after = await told()
      expect([after.chats.map(({ id }) => id), after.words]).toEqual([[sharedChatId], []])
      rights.set(71, 'reporter')
      later(2)
      expect((await told()).words.map(({ id }) => id)).toEqual([said.id])
    } finally {
      rights.set(71, 'guest')
    }
  })
})
