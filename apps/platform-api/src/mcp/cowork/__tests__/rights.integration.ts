/**
 * DOR-3 (#2308) on PostgreSQL: who has the tools for threads of Cowork at `/mcp` and what each of them may do there: scopes, API tokens, roles,
 * other organisations, the switch, the limits, waiting, how deep threads may start threads, and the record.
 */
import { COWORK_MCP_TOOL_NAMES, COWORK_MCP_TOOLS } from '@nexgile/platform-client/cowork-mcp-tools'
import type { OAuthScope } from '@nexgile/platform-client'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { addMember, BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { WORK_JOB } from '../../../cowork/threads/service.ts'
import { call, COWORK, mcpWorld, type McpAnswer, type McpWorld, type SignIn } from './world.ts'

setDefaultTimeout(60_000)
const TASK = 'Fix the red test in cart.test.ts.'
const READS = COWORK_MCP_TOOL_NAMES.filter((name) => COWORK_MCP_TOOLS[name].access === 'read')
const METADATA = `${BASE}/.well-known/oauth-protected-resource/mcp`

let T: McpWorld
beforeAll(async () => {
  T = await mcpWorld('dor3r')
}, 120_000)
afterAll(async () => {
  await T?.close()
})

let people = 0
async function newcomer(role: 'owner' | 'admin' | 'editor' | 'viewer' = 'editor', orgId = T.A): Promise<Person> {
  const person = await T.w.signIn(`dor3r-${++people}-${Date.now().toString(36)}@a.test`)
  await addMember(T.w, orgId, person, role)
  return person
}
async function working(who: SignIn, args: Record<string, unknown>): Promise<string> {
  const { answer } = await T.use(who, 'start_code_thread', { task: TASK, repository: T.repos.app.name, ...args })
  const failed = (await T.jobs(WORK_JOB, answer.thread.id)).find(Boolean)
  if (failed) throw failed
  return answer.thread.id
}
const challenge = ({ status, headers, body }: McpAnswer) => ({ status, asks: headers.get('www-authenticate'), scopes: body.error?.details?.requiredScopes })

describe('the scopes', () => {
  test('a sign-in has the tools of its scopes, after those of Specs; one for Specs alone has exactly what it had', async () => {
    const ann = await newcomer()
    const specs = await T.tools(await T.signIn(ann, ['specs:read', 'specs:write']))
    expect(specs.filter((name) => (COWORK_MCP_TOOL_NAMES as string[]).includes(name))).toEqual([])
    expect(await T.tools(await T.signIn(ann, ['specs:read', 'specs:write', ...COWORK]))).toEqual([...specs, ...COWORK_MCP_TOOL_NAMES])
    expect(await T.tools(await T.signIn(ann))).toEqual([...COWORK_MCP_TOOL_NAMES])
    expect(await T.tools(await T.signIn(ann, ['cowork:read']))).toEqual([...READS])
    // who may write may see what they write to
    expect(await T.tools(await T.signIn(ann, ['cowork:write']))).toEqual([...COWORK_MCP_TOOL_NAMES])
  })

  test('without a scope: 403 that names what the client asks for, with what it has, and the call is on the record', async () => {
    const ben = await newcomer()
    const ws = await T.workspace(ben, [T.repos.app.id])
    for (const [scopes, name, needed] of [
      [['specs:read', 'specs:write'], 'get_code_thread', 'cowork:read specs:read specs:write'],
      [['specs:read', 'specs:write'], 'start_code_thread', 'cowork:read cowork:write specs:read specs:write'],
      [['cowork:read'], 'start_code_thread', 'cowork:read cowork:write'],
      [['cowork:read', 'specs:read'], 'stop_code_thread', 'cowork:read cowork:write specs:read'],
    ] as Array<[OAuthScope[], string, string]>) {
      const got = await T.mcp(await T.signIn(ben, scopes), call(name, { task: TASK, workspace: ws, thread: 'x' }))
      expect([scopes, name, challenge(got)]).toEqual([scopes, name, { status: 403, asks: `Bearer error="insufficient_scope", scope="${needed}", resource_metadata="${METADATA}"`, scopes: needed.split(' ') }])
    }
    const rows = (await T.w.t.admin`select details->>'tool' as tool, details->>'code' as code, outcome from audit_events where action = 'mcp.tool_called' and actor_id = ${ben.userId} order by occurred_at, id`) as Array<Record<string, string>>
    expect(rows).toEqual(['get_code_thread', 'start_code_thread', 'start_code_thread', 'stop_code_thread'].map((tool) => ({ tool, code: 'insufficient_scope', outcome: 'denied' })))
    expect((await T.w.t.admin`select id from cowork_threads where acts_for = ${ben.userId}`) as unknown[]).toEqual([])
    // the scopes of Specs say nothing about those of Cowork to a client that has none of these, as before
    const old = await T.mcp(await T.signIn(ben, ['specs:read']), call('add_comment', { item: 'X-1', text: 'x' }))
    expect(challenge(old).scopes).toEqual(['specs:read', 'specs:write'])
    const both = await T.mcp(await T.signIn(ben, ['specs:read', ...COWORK]), call('add_comment', { item: 'X-1', text: 'x' }))
    expect(challenge(both).scopes).toEqual(['specs:read', 'specs:write', ...COWORK])
  })

  test('an API token has them as threads:read and threads:write, in its own organisation', async () => {
    const cat = await newcomer()
    const ws = await T.workspace(cat, [T.repos.app.id])
    const token = await T.personal(cat)
    expect(await T.tools(token)).toEqual([...COWORK_MCP_TOOL_NAMES])
    const id = await working(token, { workspace: ws })
    expect(await T.get('threads.read', cat, { threadId: id })).toMatchObject({ door: 'mcp', from: 'build' })
    expect((await T.audit(id))[0]).toMatchObject({ action: 'cowork_thread.requested', actorType: 'api_token' })
    const reads = await T.personal(cat, ['threads:read'])
    expect(await T.tools(reads)).toEqual([...READS])
    expect((await T.use(reads, 'get_code_thread', { thread: id })).answer.thread!.id).toBe(id)
    expect(challenge(await T.mcp(reads, call('stop_code_thread', { thread: id })))).toMatchObject({ status: 403, scopes: ['threads:read', 'threads:write'] })
    const other = await T.mcp(await T.personal(cat, ['usage:read']), call('get_code_thread'))
    expect(challenge(other)).toMatchObject({ status: 403, scopes: ['specs:read', 'specs:write', 'threads:read', 'threads:write'] })
    expect((await T.tools(await T.personal(cat, ['specs:read']))).filter((name) => name.includes('code_thread'))).toEqual([])
    expect(challenge(await T.mcp(await T.personal(cat, ['specs:read']), call('get_code_thread')))).toMatchObject({ status: 403, scopes: ['threads:read'] })
    // a token of a system acts for nobody, a session of the browser and nobody at all have no sign-in here
    const ci = await T.token('service', T.P.owner)
    for (const who of [{ token: ci.token, key: '' }, { token: 'ngp_nothing', key: '' }, null]) expect((await T.mcp(who, call('get_code_thread'))).status).toBe(401)
    expect((await T.mcp(null, call('get_code_thread'), { headers: { cookie: cat.cookie } })).status).toBe(401)
  })
})

describe('the roles', () => {
  test('in the workspace: its owner and editors work, a viewer reads, everybody else finds nothing', async () => {
    const [dan, eva, finn] = [await newcomer(), await newcomer(), await newcomer('viewer')]
    const ws = await T.workspace(dan, [T.repos.app.id], { name: 'Room of Dan', editors: [eva], viewers: [finn, T.P.ravi] })
    const id = await working(await T.signIn(dan), { workspace: ws, title: 'Walk of roles' })
    const row = async () => (await T.row(id)).state

    for (const person of [finn, T.P.ravi]) {
      const who = await T.signIn(person)
      expect((await T.use(who, 'get_code_thread', { thread: id })).answer.thread).toMatchObject({ id, person: expect.any(String) })
      expect((await T.use(who, 'read_code_thread_changes', { thread: id })).answer.files).toEqual([])
      expect((await T.use(who, 'list_code_workspaces')).answer.workspaces.find((w) => w.id === ws)).toMatchObject({ canStart: false })
      for (const [name, args] of [['send_to_code_thread', { thread: id, text: 'x' }], ['stop_code_thread', { thread: id }], ['start_code_thread', { task: TASK, workspace: ws }]] as const) expect([name, (await T.refused(who, name, args)).code]).toEqual([name, 'forbidden'])
    }
    expect([await row(), T.sends.filter((s) => s.id === id)]).toEqual(['working', []])

    // nobody of the organisation gets in by their role in it: an owner opens a workspace when they were added to it
    for (const person of [T.P.owner, T.P.admin, T.P.viewer, T.P.outsider, await newcomer()]) {
      const who = await T.signIn(person)
      for (const [name, args] of [['get_code_thread', { thread: id }], ['get_code_thread', { thread: 'walk of roles' }], ['read_code_thread_changes', { thread: id }], ['stop_code_thread', { thread: id }], ['send_to_code_thread', { thread: id, text: 'x' }]] as const) {
        expect(await T.refused(who, name, args)).toMatchObject({ code: 'not_found', message: expect.stringContaining('This thread was not found') })
      }
      expect((await T.use(who, 'list_code_workspaces')).answer.workspaces.map((w) => w.id)).not.toContain(ws)
      expect((await T.refused(who, 'start_code_thread', { task: TASK, workspace: ws })).code).toBeOneOf(['not_found', 'forbidden'])
    }
    expect(await row()).toBe('working')
    expect((await T.use(await T.signIn(eva), 'stop_code_thread', { thread: id })).answer.stopped).toBe(true)
  })

  test('a viewer of the organisation starts nothing, and hears of no repository', async () => {
    const who = await T.signIn(await newcomer('viewer'))
    for (const repository of ['app', T.repos.app.name, 'nothing']) expect((await T.refused(who, 'start_code_thread', { task: TASK, repository })).code).toBe('forbidden')
  })

  test('an organisation of two: named by its slug, and never mixed up', async () => {
    const gil = await newcomer('admin')
    await addMember(T.w, T.c.orgB.id, gil, 'admin')
    const who = await T.signIn(gil)
    const [a, b] = [T.c.orgA.slug, T.c.orgB.slug]
    const mine = await T.workspace(gil, [T.repos.app.id], { name: 'Same name' })
    const theirs = Bun.randomUUIDv7()
    const now = new Date(T.w.clock.now)
    const repo = await T.repository('app', { org: T.c.orgB.id })
    await T.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${theirs}, ${T.c.orgB.id}, 'Same name', ${gil.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
    await T.w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${theirs}, ${T.c.orgB.id}, ${repo.id}, 0)`
    await T.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${theirs}, ${T.c.orgB.id}, ${gil.userId}, 'owner', ${gil.userId}, ${now})`
    expect((await T.use(who, 'list_code_workspaces')).answer.workspaces.map((w) => w.organisation).sort()).toEqual([a, b].sort())
    expect(await T.refused(who, 'start_code_thread', { task: TASK, workspace: 'Same name' })).toMatchObject({ code: 'ambiguous_item', message: expect.stringContaining('organisation') })
    const { answer } = await T.use(who, 'start_code_thread', { task: TASK, workspace: 'Same name', organisation: b })
    expect(answer.thread.organisation).toBe(b)
    expect((await T.use(who, 'get_code_thread', { thread: answer.thread.id })).answer.thread!.organisation).toBe(b)
    expect(await T.refused(who, 'get_code_thread', { thread: answer.thread.id, organisation: a })).toMatchObject({ code: 'not_found' })
    expect((await T.use(who, 'start_code_thread', { task: TASK, workspace: mine })).answer.thread.organisation).toBe(a)
    // an API token has its one organisation, whatever is asked
    const token = await T.personal(gil)
    expect(await T.refused(token, 'get_code_thread', { thread: answer.thread.id })).toMatchObject({ code: 'not_found' })
    expect(await T.refused(token, 'start_code_thread', { task: TASK, workspace: theirs, organisation: b })).toMatchObject({ code: 'not_found' })
    // one organisation that is suspended does not keep the other from answering, and says so where it is meant
    await T.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'test' where id = ${T.c.orgB.id}`
    expect((await T.use(who, 'list_code_workspaces')).answer.workspaces.map((w) => w.organisation)).toEqual([a])
    expect(await T.refused(who, 'list_code_workspaces', { organisation: b })).toMatchObject({ code: 'forbidden', details: { reason: 'org_suspended' } })
    await T.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${T.c.orgB.id}`
  })

  test('an organisation that is reached from its own addresses alone gives its threads to no tool elsewhere, and says why (CTL-4)', async () => {
    const pia = await newcomer()
    const ws = await T.workspace(pia, [T.repos.app.id])
    const [app, token] = [await T.signIn(pia), await T.personal(pia)]
    const id = await working(app, { workspace: ws })
    const from = async (ip: string, who: SignIn, name: string, args: Record<string, unknown> = {}) => {
      const { body } = await T.mcp(who, call(name, args), { headers: { 'x-test-ip': ip } })
      return body.result.isError ? [body.result.structuredContent.details?.reason, body.result.content[0].text] : 'in'
    }
    const CALLS: Array<[string, Record<string, unknown>]> = [['list_code_workspaces', {}], ['get_code_thread', {}], ['get_code_thread', { thread: id }], ['read_code_thread_changes', { thread: id }], ['start_code_thread', { task: TASK, workspace: ws }], ['send_to_code_thread', { thread: id, text: 'Go on' }], ['stop_code_thread', { thread: id }]]
    await onlyFromOffice(T.w, T.A, 'on', [T.app])
    try {
      for (const who of [app, token]) for (const [name, args] of CALLS) {
        expect([name, await from(HOME, who, name, args)]).toEqual([name, ['address_refused', expect.stringContaining(`and this call came from ${HOME}. Tell the person`)]])
      }
      expect((await T.row(id)).state).toBe('working')
      expect(await from(OFFICE, app, 'get_code_thread', { thread: id })).toBe('in')
      expect(await from(OFFICE, token, 'get_code_thread', { thread: id })).toBe('in')
    } finally {
      await onlyFromOffice(T.w, T.A, null, [T.app])
    }
    expect(await from(HOME, app, 'get_code_thread', { thread: id })).toBe('in')
  })

  test('where each person sees what they may read at the Git host, the others hear of no repository there and start nothing in it (CTL-5)', async () => {
    const [kim, lea] = [await newcomer(), await newcomer()]
    const shared = await T.workspace(kim, [T.repos.app.id], { name: 'Room of Kim', editors: [lea] })
    const [asKim, asLea] = [await T.signIn(kim), await T.signIn(lea)]
    const { admin } = T.w.t
    const rule = async (isOn: boolean) => {
      await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.repository_rights', ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'ops@nexgile.test') on conflict (key) do update set rules = excluded.rules`
      await admin`insert into org_git_settings (org_id, repositories_by) values (${T.A}, ${isOn ? 'person' : 'list'}) on conflict (org_id) do update set repositories_by = excluded.repositories_by`
      await admin`update repositories set private = ${isOn} where id = ${T.repos.app.id}`
      await T.app.deps.flags.refresh()
    }
    await rule(true)
    try {
      // what GitHub said of Kim a moment ago; Lea has linked nothing
      const now = new Date(Math.max(Date.now(), T.w.clock.now) + 1_000)
      const baseUrl = T.app.deps.rights.gitHubUrl()
      await admin`insert into repository_rights_looks (org_id, user_id, base_url, account, asked_at, tried_at) values (${T.A}, ${kim.userId}, ${baseUrl}, '1', ${now}, ${now})`
      await admin`insert into repository_rights (org_id, user_id, repository_id, base_url, can_read, asked_at) values (${T.A}, ${kim.userId}, ${T.repos.app.id}, ${baseUrl}, true, ${now})`
      expect((await T.use(asKim, 'list_code_workspaces')).answer.workspaces).toMatchObject([{ id: shared, repositories: [T.repos.app.name] }])
      expect((await T.use(asKim, 'start_code_thread', { task: TASK, repository: 'app' })).answer.thread.id).toBeString()
      // the door closes her place before anything begins there
      expect(await T.refused(asLea, 'start_code_thread', { task: TASK, workspace: shared })).toMatchObject({ code: expect.stringMatching(/^(forbidden|not_found)$/) })
      expect((await T.use(asLea, 'list_code_workspaces')).answer.workspaces).toEqual([])
      const none = [await T.refused(asLea, 'start_code_thread', { task: TASK, repository: T.repos.app.name }), await T.refused(asLea, 'start_code_thread', { task: TASK, repository: 'no-such-thing' })]
      expect(none[0]).toEqual(none[1]!)
      expect(JSON.stringify(none)).not.toContain(T.repos.app.name)
    } finally {
      await rule(false)
      await T.app.deps.rights.settle(T.A)
    }
    expect((await T.use(asLea, 'list_code_workspaces')).answer.workspaces.map((w) => w.id)).toEqual([shared])
  })

  test('who loses the workspace, the organisation or the sign-in in the middle hears nothing more, also in a call that waits', async () => {
    const [ida, jon] = [await newcomer(), await newcomer()]
    const ws = await T.workspace(ida, [T.repos.app.id], { editors: [jon] })
    const who = await T.signIn(jon)
    const id = await working(who, { workspace: ws })
    const waits = T.refused(who, 'get_code_thread', { thread: id, waitSeconds: 20, version: (await T.row(id)).version })
    await Bun.sleep(200)
    expect((await T.api(ida, 'DELETE', T.path(`/${ws}/access/${jon.userId}`, 'workspaces'))).status).toBeLessThan(300)
    expect(await waits).toMatchObject({ code: 'not_found' })
    expect((await T.row(id)).state).toBe('stopped')
    expect((await T.refused(who, 'send_to_code_thread', { thread: id, text: 'x' })).code).toBe('not_found')
    await T.w.t.admin`delete from memberships where org_id = ${T.A} and user_id = ${jon.userId}`
    expect(await T.tools(who)).toEqual([])
    await T.w.t.admin`update oauth_grants set revoked_at = now(), revoked_reason = 'user' where user_id = ${jon.userId}`
    expect((await T.mcp(who, call('get_code_thread'))).status).toBe(401)
  })
})

test('with the switch off there are no such tools: a call says so to who had them, and to everybody else as if they never were', async () => {
  const kay = await newcomer()
  const [full, both, specs, token] = [await T.signIn(kay), await T.signIn(kay, ['specs:read', 'specs:write', ...COWORK]), await T.signIn(kay, ['specs:read']), await T.personal(kay)]
  const before = await T.tools(specs)
  await T.turn(false)
  try {
    expect(await T.tools(full)).toEqual([])
    expect((await T.tools(both)).filter((name) => name.includes('code_'))).not.toContain('get_code_thread')
    for (const who of [full, both]) for (const name of COWORK_MCP_TOOL_NAMES) expect([name, await T.refused(who, name)]).toMatchObject([name, { code: 'feature_disabled', message: expect.stringContaining('turned off') }])
    expect(await T.tools(specs)).toEqual(before)
    expect((await T.mcp(specs, call('get_code_thread'))).body.error.message).toContain('Unknown tool: get_code_thread')
    expect(challenge(await T.mcp(token, call('get_code_thread')))).toEqual({ status: 403, asks: 'Bearer error="insufficient_scope", scope="specs:read specs:write"', scopes: ['specs:read', 'specs:write'] })
    const init = await T.mcp(full, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Desk', version: '1' } } })
    expect(init.body.result.instructions).toContain('turned off for now')
  } finally {
    await T.turn(true)
  }
  expect(await T.tools(full)).toEqual([...COWORK_MCP_TOOL_NAMES])
})

describe('threads that start threads', () => {
  test('a thread from outside may start one, and that one starts none: the refusal says why', async () => {
    const lou = await newcomer()
    const who = await T.signIn(lou)
    const ws = await T.workspace(lou, [T.repos.app.id])
    const start = { task: TASK, workspace: ws }
    const first = await working(who, { workspace: ws })
    expect(await T.row(first)).toMatchObject({ level: 1 })
    const second = (await T.use(who, 'start_code_thread', start, { inside: first })).answer.thread.id
    expect(await T.row(second)).toMatchObject({ level: 2 })
    const count = async () => ((await T.w.t.admin`select count(*)::int as n from cowork_threads where acts_for = ${lou.userId}`) as Array<{ n: number }>)[0]!.n
    expect(await count()).toBe(2)
    expect(await T.refused(who, 'start_code_thread', start, { inside: second })).toMatchObject({ code: 'limit_reached', message: expect.stringContaining('2 levels are the most'), details: { reason: 'too_deep', limit: 2 } })
    // one of somebody else, one that never was, and what is no id: nobody knows how deep it is
    const other = await working(await T.signIn(T.P.ravi), { workspace: T.WS.ravi })
    for (const inside of [other, '00000000-0000-0000-0000-000000000000', 'x', '']) expect([inside, await T.refused(who, 'start_code_thread', start, { inside })]).toMatchObject([inside, { code: 'limit_reached', details: { reason: 'too_deep' } }])
    expect(await count()).toBe(2)
    // looking, writing and stopping are the same from inside
    expect((await T.use(who, 'get_code_thread', { thread: second }, { inside: second })).answer.thread!.id).toBe(second)
    expect((await T.use(who, 'stop_code_thread', { thread: second }, { inside: second })).answer.stopped).toBe(true)
  })
})

describe('waiting', () => {
  test('answers at the change and at the end of its time; what the caller missed or what rests is answered at once', async () => {
    const max = await newcomer()
    const who = await T.signIn(max)
    const id = await working(who, { workspace: await T.workspace(max, [T.repos.app.id]) })
    const timed = async (args: Record<string, unknown>) => {
      const t0 = performance.now()
      const { answer, text } = await T.use(who, 'get_code_thread', { thread: id, ...args })
      return { answer, text, ms: performance.now() - t0 }
    }
    const { requestDuration } = T.app.deps.metrics
    const post = { route: 'mcp.post', method: 'POST' }
    const before = requestDuration.observed(post).sum
    const over = await timed({ waitSeconds: 1 })
    // LST-4: no slowness of ours, or it would ring the alarms for slow answers
    expect(requestDuration.observed(post).sum - before).toBeLessThan(0.8)
    expect(over.answer).toMatchObject({ changed: false, thread: { state: 'working' }, next: expect.stringContaining('Nothing changed in 1 second') })
    expect(over.ms).toBeWithin(900, 4_000)
    const { version } = over.answer.thread!
    const missed = await timed({ waitSeconds: 20, version: version - 1 })
    expect([missed.answer.changed, missed.ms < 2_000]).toEqual([true, true])

    const waits = timed({ waitSeconds: 20 })
    await Bun.sleep(300)
    await T.say(id, T.report('blocked', 'One question.', { text: 'Which price?', suggestions: [] }))
    const heard = await waits
    expect(heard.answer).toMatchObject({ changed: true, thread: { state: 'needs_you', said: { question: 'Which price?' } } })
    expect(heard.ms).toBeLessThan(5_000)
    const rests = await timed({ waitSeconds: 20 })
    expect([rests.answer.changed, rests.ms < 2_000]).toEqual([false, true])
    // whoever knows this version waits for the next one, also of a thread that asks
    expect((await timed({ waitSeconds: 1, version: heard.answer.thread!.version })).answer).toMatchObject({ changed: false, thread: { state: 'needs_you' } })
  })

  test('calls that wait take no place from the others, and one that hangs up leaves nothing behind', async () => {
    const ned = await newcomer()
    const who = await T.signIn(ned)
    const id = await working(who, { workspace: await T.workspace(ned, [T.repos.app.id]) })
    const most = T.app.deps.config.mcp.concurrentRequestsPerGrant
    const before = T.app.deps.threadFollowers.count
    const waits = Array.from({ length: most * 2 }, () => T.use(who, 'get_code_thread', { thread: id, waitSeconds: 15 }))
    await Bun.sleep(500)
    expect(T.app.deps.threadFollowers.count).toBe(before + most * 2)
    const t0 = performance.now()
    await T.use(who, 'list_code_workspaces')
    expect(performance.now() - t0).toBeLessThan(3_000)
    await T.say(id, T.report('finished', 'Done.'))
    for (const { answer } of await Promise.all(waits)) expect(answer).toMatchObject({ changed: true, thread: { state: 'finished' } })
    expect(T.app.deps.threadFollowers.count).toBe(before)

    const { version } = (await T.use(who, 'get_code_thread', { thread: id })).answer.thread!
    const gone = new AbortController()
    const hangs = T.use(who, 'get_code_thread', { thread: id, waitSeconds: 15, version }, { signal: gone.signal }).catch((err: Error) => err)
    await Bun.sleep(300)
    gone.abort()
    await hangs
    for (let i = 0; i < 30 && T.app.deps.threadFollowers.count > before; i += 1) await Bun.sleep(100)
    expect(T.app.deps.threadFollowers.count).toBe(before)
  })
})

test('the limits of an hour: changes in Cowork count among those of the sign-in, looking does not', async () => {
  const oda = await newcomer()
  const who = await T.signIn(oda)
  const ws = await T.workspace(oda, [T.repos.app.id])
  const id = await working(who, { workspace: ws })
  const most = T.app.deps.config.mcp.writesPerHourPerGrant
  for (let i = 1; i < most; i += 1) await T.use(who, 'stop_code_thread', { thread: id })
  const over = await T.mcp(who, call('stop_code_thread', { thread: id }))
  expect([over.status, over.body.error.details]).toMatchObject([429, { limit: 'grant_writes' }])
  expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
  expect((await T.use(who, 'get_code_thread', { thread: id })).answer.thread!.state).toBe('stopped')
})

test('each call is on the record with the thread that it was about, and without any of the words', async () => {
  const pam = await newcomer()
  const who = await T.signIn(pam)
  const ws = await T.workspace(pam, [T.repos.app.id])
  const id = await working(who, { workspace: ws, title: 'Hidden words', task: 'Hidden words of the task', context: 'Hidden words of the log' })
  await T.use(who, 'send_to_code_thread', { thread: 'hidden words', text: 'Hidden words of a message' })
  await T.use(who, 'get_code_thread', { thread: id })
  await T.refused(who, 'get_code_thread', { thread: 'hidden nothing' })
  await T.use(who, 'list_code_workspaces')
  const rows = (await T.w.t.admin`
    select org_id as "orgId", target_type as "targetType", target_id as target, outcome, details from audit_events
    where action = 'mcp.tool_called' and actor_id = ${pam.userId} order by occurred_at, id`) as Array<{ orgId: string | null; targetType: string | null; target: string | null; outcome: string; details: Record<string, unknown> }>
  expect(rows.map(({ orgId, targetType, target, outcome, details }) => [details.tool, details.code, outcome, orgId === T.A, targetType, target])).toEqual([
    ['start_code_thread', 'ok', 'success', true, 'cowork_thread', id],
    ['send_to_code_thread', 'ok', 'success', true, 'cowork_thread', id],
    ['get_code_thread', 'ok', 'success', true, 'cowork_thread', id],
    ['get_code_thread', 'not_found', 'denied', false, null, null],
    ['list_code_workspaces', 'ok', 'success', true, null, null],
  ])
  expect(JSON.stringify(rows).toLowerCase()).not.toContain('hidden')
  // what the thread itself did is there as for every door
  expect((await T.audit(id)).map(({ action }) => action)).toContain('cowork_thread.requested')
  expect(JSON.stringify(await T.audit(id)).toLowerCase()).not.toContain('hidden')
})

test('several calls in one request, from an older client: each is answered, and each counts', async () => {
  const quy = await newcomer()
  const who = await T.signIn(quy)
  const ws = await T.workspace(quy, [T.repos.app.id])
  const got = await T.mcp(who, [call('list_code_workspaces'), call('start_code_thread', { task: TASK, workspace: ws }), call('get_code_thread')])
  expect(got.status).toBe(200)
  expect((got.body as Array<{ result: { isError?: boolean } }>).map(({ result }) => result.isError ?? false)).toEqual([false, false, false])
  const mixed = await T.mcp(await T.signIn(quy, ['cowork:read']), [call('list_code_workspaces'), call('start_code_thread', { task: TASK, workspace: ws })])
  expect(challenge(mixed)).toMatchObject({ status: 403, scopes: [...COWORK] })
  expect(((await T.w.t.admin`select count(*)::int as n from cowork_threads where acts_for = ${quy.userId}`) as Array<{ n: number }>)[0]!.n).toBe(1)
})
