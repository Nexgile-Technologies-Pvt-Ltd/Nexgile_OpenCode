/**
 * The doors of the table (LST-3, #2403) as they stand on the platform alone, without a workspace that runs: each opens a world of its own from the tests of its
 * door, with one person who works through it, and `knock` is that person trying to have a thread begun. What needs a real workspace is tried in
 * `apps/web/e2e/walks/strict-company.e2e.ts`.
 */
import { useOwnRolesSwitch } from '@nexgile/db'
import { API_TOKEN_SCOPES, type ApiTokenScope, GATEWAY_OAUTH_SCOPE } from '@nexgile/platform-client'
import { OWN_ROLES_FLAG } from '../../src/authz/own-roles.ts'
import { useBudgets } from '../../src/modules/usage/budget-gate.ts'
import { recordSpend } from '../../src/modules/usage/spend.ts'
import { apiWorld } from '../../src/cowork/threads/api/__tests__/world.ts'
import { mcpWorld, call as mcpCall } from '../../src/mcp/cowork/__tests__/world.ts'
import { CommandsWorld, OTTO } from '../../src/cowork/commands/__tests__/commands-world.ts'
import { REVIEWED_HOSTS } from '../../src/review/__tests__/host-review-world.ts'
import * as tickets from '../../src/automations/ticket-starts/__tests__/world.ts'
import { findingsWorld } from '../../src/security/findings/__tests__/world.ts'
import { incidentsWorld } from '../../src/incidents/__tests__/incidents-world.ts'
import { startsWorld, task } from '../../src/cowork/task-starts/__tests__/world.ts'
import { SHARED_CHATS_FLAG } from '../../src/cowork/shares/service.ts'
import type { DoorId } from '../../../../infra/tests/doors-and-rules/table.ts'
import type { Ground, Office } from '../../../../infra/tests/doors-and-rules/rules.ts'
import { HOME, OFFICE } from '../helpers/address-list.ts'
import { mintToken } from '../helpers/api-tokens.ts'
import { chatWorld, type ChatFake } from '../helpers/chat-world.ts'
import { createFakeRunnerCalls } from '../helpers/fake-runner-calls.ts'
import { slackChat } from '../helpers/slack-chat.ts'
import { teamsChat } from '../helpers/teams-chat.ts'
import { threadsWorld, type ThreadsWorld } from '../helpers/threads-world.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../helpers/two-orgs.ts'

export interface Knock {
  through: boolean
  /** What whoever knocked is told, or what stands on the page about it: a code, or words. */
  says: string
}
export interface OpenDoor {
  w: OrgsWorld
  app: WorldApp
  orgId: string
  owner: Person
  /** Who works through this door, or for whom it works. */
  who: Person
  workspaceId: string
  mayMake?: boolean
  knock(): Promise<Knock>
  /** After the person came back into the organisation: their workspace, and what the door knows of them. */
  back?(): Promise<void>
  /** Between the two ways to set the rules, where the hour has room for one of them only. */
  later?(): Promise<void>
  /** Other copies of the service that this door goes through. */
  copies?: ReadonlyArray<Pick<WorldApp, 'deps'>>
  close(): Promise<unknown>
}

const TASK = 'Fix the red test in cart.test.ts.'
const SCOPES: ApiTokenScope[] = ['threads:read', 'threads:write']
/** What a program is told at a door, as the table writes it. */
export const told = (status: number, body: any): string => `${status} ${body?.error?.code ?? ''} ${JSON.stringify(body?.error?.details ?? {})} ${body?.error?.message ?? ''}`
const threadsOf = async (w: OrgsWorld, orgId: string): Promise<number> => Number(((await w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${orgId}`)[0] as { n: number }).n)

/** The administrator at the desk in the office: the pages with their session, the API for settings with a token of theirs. */
export async function officeOf(door: OpenDoor): Promise<Office> {
  const { headers } = await mintToken(door.w, door.orgId, door.owner, API_TOKEN_SCOPES.map(({ scope }) => scope).filter((scope) => scope.startsWith('settings_')))
  return {
    orgId: door.orgId,
    userId: door.owner.userId,
    async call(method, path, body) {
      const isSettings = path.startsWith('/config/')
      const answer = await door.app.call(isSettings ? null : door.owner, method, `/api/v1/orgs/${door.orgId}${path}`, body, { 'x-test-ip': OFFICE, ...(isSettings ? { ...headers, 'if-match': '*' } : {}) })
      if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text.slice(0, 500)}`)
      return answer.body
    },
  }
}
const FLAGS = [OWN_ROLES_FLAG, 'cloud.ip_list', 'cloud.person_budgets', 'cloud.rule_sets', 'cloud.settings_api', 'cloud.repository_rights'] as const

/** Every copy of the service that this door uses hears of a change at once, instead of within some seconds. */
export async function hears(door: OpenDoor): Promise<void> {
  for (const { deps } of [door.w, door.app, ...(door.copies ?? [])]) {
    await deps.flags.refresh()
    await deps.addressLists.reread()
  }
}

/** The company as it is before the first rule: its parts switched on, its domain proved, and its sign-in connected but not needed yet. */
export async function ground(door: OpenDoor): Promise<Ground> {
  const { w, orgId, owner, who, workspaceId } = door
  const { admin } = w.t
  // some worlds have several copies of the service, and own roles and budgets are asked of the one that was made last
  useBudgets(w.deps.usage.budgets)
  useOwnRolesSwitch((org) => w.deps.flags.isEnabled(OWN_ROLES_FLAG, { orgId: org }))
  await admin`update plans set features = features || '{"sso": true}'::jsonb`
  for (const key of FLAGS) await admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  const domain = who.email.split('@')[1]!
  // whether a company may take such a domain and such a provider is tested in sso-domains.integration.ts and sso-oidc.integration.ts
  await admin`insert into org_domains (id, org_id, domain, token_hash, token_enc, state, verified_at) values (${Bun.randomUUIDv7()}, ${orgId}, ${domain}, ${Buffer.alloc(32)}, ${Buffer.alloc(32)}, 'verified', now())`
  await admin`
    insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, tested_at)
    values (${Bun.randomUUIDv7()}, ${orgId}, 'oidc', 'The sign-in of the company', 'active', 'https://idp.shop.example', 'nexgile', ${Buffer.alloc(32)}, now())`
  // what is public is open to everybody, and nobody is asked
  await admin`update repositories set private = true where org_id = ${orgId}`
  await hears(door)
  return {
    office: await officeOf(door),
    who: { userId: who.userId, workspaceId },
    places: [{ kind: 'workspace', id: workspaceId }],
    officeRange: '198.51.100.0/24',
    ...(door.mayMake ? { mayMake: true } : {}),
    spend: (userId, usd) =>
      w.t.db.withOrg(orgId, async (tx) => {
        await recordSpend(tx, { key: `walk:${Bun.randomUUIDv7()}`, at: new Date(w.clock.now), userId, workspaceId: null, sessionId: null, threadId: null, work: 'chat', model: 'made-up-model', connectionKind: 'byok', microusd: Math.round(usd * 1e6), priced: true })
      }),
    async comesBack() {
      const isMember = (await admin`select 1 from memberships where org_id = ${orgId} and user_id = ${who.userId}`).length > 0
      if (isMember) return
      await addMember(w, orgId, who, 'editor')
      await admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${orgId}, ${who.userId}, 'editor', ${owner.userId}, ${new Date(w.clock.now)}) on conflict do nothing`
      await door.back?.()
    },
  }
}

/** The only workspace with the repository: the owner's, in which the person has a place. */
async function workspaceFor(T: ThreadsWorld, who: Person, owner: Person, repository = T.repos.app.id): Promise<string> {
  await T.w.t.admin`delete from workspaces where org_id = ${T.A}`
  return T.workspace(owner, [repository], { editors: [who] })
}

/** One more repository in the workspace, at a host where the person's account says nothing of it: who may read the others is asked for this one too. */
async function alsoWith(w: OrgsWorld, orgId: string, workspaceId: string): Promise<void> {
  const [installation, id, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', ${id}, 'shop-vault', 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installation}, 'github', ${id}, 'shop-vault/prices', 'main', true, 'https://github.com/shop-vault/prices', 'https://github.com/shop-vault/prices.git', ${now})`
  await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${workspaceId}, ${orgId}, ${id}, 9)`
}

/** The hour before still counts in part, so two of them: after one, the test was red in the first ten minutes of each hour. */
async function hoursLater(w: OrgsWorld, owner: Person): Promise<void> {
  w.clock.now += 2 * 3_600_000
  // whoever sets a rule on a page needs a sign-in of this hour, and the sign-in of the company is made up here
  await w.t.admin`update user_sessions set authenticated_at = ${new Date(w.clock.now)} where user_id = ${owner.userId}`
}

async function api(): Promise<OpenDoor> {
  const T = await apiWorld('lst3api')
  const who = T.P.dana
  const token = await T.token('personal', who, SCOPES)
  let keys = 0
  const door: OpenDoor = {
    w: T.w, app: T.app, orgId: T.A, owner: T.P.owner, who, workspaceId: await workspaceFor(T, who, T.P.owner),
    async knock() {
      const { status, body } = await T.api(token, 'POST', T.path(), { task: TASK, workspaceId: door.workspaceId }, { 'idempotency-key': `walk-${++keys}`, 'x-test-ip': HOME })
      return { through: status < 300, says: told(status, body) }
    },
    async later() {
      // one token may start 30 threads in an hour, and each rule starts two each way
      await hoursLater(T.w, T.P.owner)
    },
    close: () => T.close(),
  }
  return door
}

/** The computer of the person, which signed in once: it does not know what the company changed since. */
async function program(): Promise<OpenDoor> {
  const T = await apiWorld('lst3cli')
  const who = T.P.dana
  await T.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.terminal_program', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  const computer = await T.terminal(who)
  let keys = 0
  const door: OpenDoor = {
    w: T.w, app: T.app, orgId: T.A, owner: T.P.owner, who, workspaceId: await workspaceFor(T, who, T.P.owner),
    async knock() {
      const { status, body } = await T.api(computer, 'POST', T.path(), { task: TASK, workspaceId: door.workspaceId }, { 'idempotency-key': `walk-${++keys}`, 'x-test-ip': HOME })
      return { through: status < 300, says: told(status, body) }
    },
    close: () => T.close(),
  }
  return door
}

/** The same computer, whose `ssh` asks for the ticket of one connection. Whether a line that is open ends with the right is tried in `tunnels.integration.ts`. */
async function ssh(): Promise<OpenDoor> {
  const T = await apiWorld('lst3ssh')
  const who = T.P.dana
  for (const key of ['cloud.terminal_program', 'cloud.tunnels']) await T.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  const computer = await T.terminal(who, [GATEWAY_OAUTH_SCOPE])
  const key = `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]).toString('base64')}`
  const door: OpenDoor = {
    w: T.w, app: T.app, orgId: T.A, owner: T.P.owner, who, workspaceId: await workspaceFor(T, who, T.P.owner),
    async knock() {
      const { status, body } = await T.api(computer, 'POST', `/api/v1/orgs/${T.A}/workspaces/${door.workspaceId}/tunnels`, { to: { kind: 'ssh', key } }, { 'x-test-ip': HOME })
      return { through: status < 300, says: told(status, body) }
    },
    close: () => T.close(),
  }
  return door
}

async function mcp(): Promise<OpenDoor> {
  const T = await mcpWorld('lst3mcp')
  const who = T.P.dana
  const app = await T.signIn(who)
  const door: OpenDoor = {
    w: T.w, app: T.app, orgId: T.A, owner: T.P.owner, who, workspaceId: await workspaceFor(T, who, T.P.owner),
    async knock() {
      const { status, body } = await T.mcp(app, mcpCall('start_code_thread', { task: TASK, workspace: door.workspaceId }), { headers: { 'x-test-ip': HOME } })
      const { isError, structuredContent: said, content } = body?.result ?? {}
      return { through: status === 200 && !isError && Boolean(said?.thread), says: `${told(status, body)} ${isError ? `${JSON.stringify(said)} ${content?.[0]?.text}` : ''}` }
    },
    close: () => T.close(),
  }
  return door
}

async function voice(): Promise<OpenDoor> {
  const T = await threadsWorld('lst3voi')
  const who = T.P.dana
  await T.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.voice_talk', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await T.w.deps.flags.refresh()
  return {
    w: T.w, app: T.w, orgId: T.A, owner: T.P.owner, who, workspaceId: await workspaceFor(T, who, T.P.owner),
    async knock() {
      const yes = { id: Bun.randomUUIDv7(), deed: { do: 'start', task: TASK, repositoryId: T.repos.app.id }, yes: 'voice' }
      const { status, body } = await T.w.call(who, 'POST', `/api/v1/orgs/${T.A}/talk/calls/${Bun.randomUUIDv7()}/deeds`, yes, { 'x-test-ip': HOME })
      return { through: status < 300, says: told(status, body) }
    },
    mayMake: true,
    async later() {
      // the deeds of a minute; the minute before still counts in part, so two of them
      T.w.clock.now += 2 * 60_000
    },
    close: () => T.close(),
  }
}

const chat = (tag: string, make: (now: () => number) => Promise<ChatFake>) => async (): Promise<OpenDoor> => {
  const W = await chatWorld(tag, make)
  const { T } = W
  const who = T.P.dana
  const room = await W.newRoom('shop', false)
  await W.hear(W.fake.added(room))
  await W.link(W.who.dana, who)
  const { id, version } = await W.room(room)
  const chosen = await W.api(T.P.owner, 'PATCH', `/chat-rooms/${id}`, { repositoryId: T.repos.app.id, version })
  if (chosen.status !== 200) throw new Error(`the channel has no repository: ${chosen.text}`)
  let n = 0
  return {
    w: T.w, app: T.w, orgId: T.A, owner: T.P.owner, who, workspaceId: await workspaceFor(T, who, T.P.owner),
    async knock() {
      const at = W.fake.thread(room, `t${++n}`)
      const before = await threadsOf(T.w, T.A)
      await W.hear(W.fake.write({ by: W.who.dana, in: at, text: `${TASK} (${n})` }))
      return { through: (await threadsOf(T.w, T.A)) > before, says: [...W.fake.shown(at).map(({ text }) => text), (await W.results()).at(-1)].join('\n') }
    },
    back: () => W.link(W.who.dana, who),
    close: () => W.close(),
  }
}

async function comment(): Promise<OpenDoor> {
  const W = await new CommandsWorld().start('lst3cmd')
  const [, connect] = REVIEWED_HOSTS[0]!
  const h = await connect(W, { 'src/orders.ts': 'export const price = 2\n', 'README.md': '# Orders\n' })
  await h.hook()
  const who = W.c.members.A.editor
  const workspaceId = await workspaceFor(W.threads, who, W.c.members.A.owner, h.repositoryId)
  await W.link(h, who)
  await h.mayPush(OTTO, true)
  // whoever writes a comment at the host reads that repository there, so the workspace holds one more
  await alsoWith(W.w, W.A, workspaceId)
  return {
    w: W.w, app: W.w, orgId: W.A, owner: W.c.members.A.owner, who, workspaceId,
    async knock() {
      await W.w.t.admin`update cowork_threads set state = 'stopped', waits_for = null, ended_at = now() where org_id = ${W.A} and state not in ('finished', 'failed', 'stopped')`
      const n = await W.pr(h, { 'src/orders.ts': 'export const price = 3\n' })
      const before = await threadsOf(W.w, W.A)
      const id = await W.ask(h, n, `/nexgile ${TASK}`)
      return { through: (await threadsOf(W.w, W.A)) > before, says: W.answers(h, n, id).join('\n') || 'nothing' }
    },
    copies: [W],
    async back() {
      await W.link(h, who)
    },
    close: () => W.close(),
  }
}

async function ticket(): Promise<OpenDoor> {
  await tickets.open('lst3tic')
  const s = await tickets.shop()
  const { w, app, A, P, T } = tickets
  return {
    w, app, orgId: A, owner: P.owner, who: P.editor, workspaceId: await workspaceFor(T, P.editor, P.owner),
    async knock() {
      const key = s.p.addTicket({ title: 'The total is wrong', by: s.ann })
      const before = await threadsOf(w, A)
      const heard = (await tickets.results()).length
      await tickets.assign(s, key, s.agent)
      return { through: (await threadsOf(w, A)) > before, says: tickets.ours(s, key).join('\n') || (await tickets.results()).slice(heard).join('\n') || 'nothing' }
    },
    back: async () => void (await tickets.link(s.address, s.ann, P.editor.userId, s.jira)),
    close: () => tickets.close(),
  }
}

async function finding(): Promise<OpenDoor> {
  const f = await findingsWorld('lst3fin')
  const T = await threadsWorld('lst3fin-t', { w: f.w, c: f.ctx })
  const { owner, editor: who } = f.ctx.members.A
  await f.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.start_outside', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await f.w.deps.flags.refresh()
  await f.anew()
  const { repository } = f
  const workspaceId = await workspaceFor(T, who, owner, repository)
  let n = 0
  const at = `/api/v1/orgs/${f.org}/security`
  return {
    w: f.w, app: f.w, orgId: f.org, owner, who, workspaceId,
    async knock() {
      await f.take([{ cwe: [89], title: `The search ${++n} puts text into the SQL`, path: `src/search-${n}.ts`, startLine: 31, severity: 'high' }], {})
      // not from the page: with the rights of each person it shows the findings of a repository to nobody whose account may not read it, owners too
      const [found] = (await f.w.t.admin`select id, version from security_findings where org_id = ${f.org} and repository_id = ${repository} and path = ${`src/search-${n}.ts`}`) as Array<{ id: string; version: number }>
      const { status, body } = await f.w.call(who, 'POST', `${at}/repairs`, { findings: [{ ...found! }] }, { 'x-test-ip': HOME })
      return { through: status < 300, says: told(status, body) }
    },
    async later() {
      await hoursLater(f.w, owner)
    },
    async close() {
      await T.close()
      await f.close()
    },
  }
}

async function alert(): Promise<OpenDoor> {
  const i = await incidentsWorld('lst3inc')
  // whoever sets up such an agent needs a right for it, and it works in their name
  const who = i.P.admin
  const workspaceId = await workspaceFor(i.t, who, i.P.owner)
  await i.agent({ workspaceId, repositoryIds: [i.t.repos.app.id] }, who)
  let n = 0
  return {
    w: i.t.w, app: i.t.w, orgId: i.A, owner: i.P.owner, who, workspaceId,
    async knock() {
      // the alarm before this one is history, not a part of this one
      for (const table of ['incidents', 'feedback_items', 'cowork_threads']) await i.t.w.t.admin.unsafe(`delete from ${table} where org_id = '${i.A}'`)
      const before = await threadsOf(i.t.w, i.A)
      await i.alarm({ name: `Error rate ${++n}`, service: `checkout-${n}` })
      await i.jobs()
      const [row] = (await i.t.w.t.admin`select state, why from incidents where org_id = ${i.A} order by number desc limit 1`) as Array<Record<string, unknown>>
      return { through: (await threadsOf(i.t.w, i.A)) > before, says: JSON.stringify(row ?? 'nothing') }
    },
    close: () => i.close(),
  }
}

async function address(): Promise<OpenDoor> {
  const T = await startsWorld('lst3adr')
  // each knock takes a quarter of an hour, and a budget that is used up is a new one in the next month: the tries do not go over midnight of its last day
  const start = new Date(T.w.clock.now)
  const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1)
  if (nextMonth - T.w.clock.now < 12 * 3_600_000) T.w.clock.now = nextMonth + 60_000
  const who = T.P.editor
  const workspaceId = await T.workspace()
  await alsoWith(T.w, T.A, workspaceId)
  await T.tell(workspaceId, [task('nightly')])
  // the person made the address while the workspace was theirs, and it belongs to somebody else today
  const belongsTo = async (one: Person, other: Person) => {
    for (const [{ userId }, role] of [[other, 'editor'], [one, 'owner']] as const) await T.w.t.admin`update workspace_access set role = ${role} where workspace_id = ${workspaceId} and user_id = ${userId}`
  }
  await belongsTo(who, T.P.owner)
  const url = await T.address(workspaceId, 'nightly', who)
  await belongsTo(T.P.owner, who)
  let n = 0
  return {
    w: T.w, app: T.app, orgId: T.A, owner: T.P.owner, who, workspaceId,
    async knock() {
      const before = T.spaces.runs.get(workspaceId)?.length ?? 0
      const sent = await T.send(url, { message: `${TASK} ${++n}` }, { 'x-test-ip': HOME })
      await T.jobs()
      // what may not begin waits, and is tried again within a quarter of an hour
      T.w.clock.now += 15 * 60_000
      await T.jobs()
      const [last] = await T.messages(workspaceId, 'nightly').then((all) => [...all].sort((a, b) => (b.number ?? 0) - (a.number ?? 0)))
      return { through: (T.spaces.runs.get(workspaceId)?.length ?? 0) > before && last?.state !== 'waiting', says: `${sent.status} ${sent.body.error?.code ?? ''} ${last?.state} for ${(await T.queue(workspaceId))?.reason}` }
    },
    close: () => T.close(),
  }
}

/** The workspace is somebody else's, and the person has no place in it: one chat was shared with them to write in. */
async function shared(): Promise<OpenDoor> {
  const w = await orgsWorld()
  const c = await twoOrgs(w, 'lst3shr')
  const T = await threadsWorld('lst3shr-t', { w, c })
  const { owner, editor: who } = c.members.A
  const A = c.orgA.id
  const runner = createFakeRunnerCalls()
  const app = w.app({ deps: { runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${SHARED_CHATS_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await app.deps.flags.refresh()
  // what the runner does with a message is tried in a real workspace
  const taken: string[] = []
  runner.onCall('sharedChats:look', () => ({ result: 'seen', look: { title: 'Repair the export', items: [], files: [], pictures: 0, films: 0, creations: 0, secrets: 0 } }))
  runner.onCall('sharedChats:follow', () => ({}))
  runner.onCall('sharedChats:say', ([said]: any) => {
    taken.push(said.id)
    return { result: 'taken' }
  })
  const workspaceId = await T.workspace(owner, [T.repos.app.id])
  const gives = async (): Promise<string> => {
    const { status, body, text } = await app.call(owner, 'PUT', `/api/v1/orgs/${A}/workspaces/${workspaceId}/shared-chats/chat-1/people`, { to: { userId: who.userId }, can: 'write', until: null, was: null }, { 'x-test-ip': OFFICE })
    if (status !== 200) throw new Error(`the chat was not shared: ${text}`)
    return body.id
  }
  let id = await gives()
  return {
    w, app, orgId: A, owner, who, workspaceId,
    async knock() {
      const words = { id: Bun.randomUUIDv7(), text: TASK }
      const { status, body } = await app.call(who, 'POST', `/api/v1/orgs/${A}/shared-chats/${id}/messages`, words, { 'x-test-ip': HOME })
      return { through: status < 300 && taken.includes(words.id), says: told(status, body) }
    },
    async back() {
      await w.t.admin`delete from workspace_access where workspace_id = ${workspaceId} and user_id = ${who.userId}`
      id = await gives()
    },
    close: () => T.close(),
  }
}

/** The doors that the platform holds alone. */
export const PLATFORM_DOORS: Partial<Record<DoorId, () => Promise<OpenDoor>>> = {
  api, program, ssh, mcp, voice, slack: chat('lst3sl', slackChat), teams: chat('lst3te', (now) => teamsChat(now)), comment, ticket, finding, alert, address, shared,
}
