/**
 * NXT-1 (#2281) on PostgreSQL: `look_what_follows` through the Specs MCP server (HTTP, the MCP client), for a connected coding agent and
 * for an answer of the agent in a chat.
 *
 * - What a list is made from: a question, a meeting, the finished run of an item, a decided point; and none of them, or two.
 * - It starts a look and nothing else: no tool says yes, and nothing is written over there.
 * - Who may: a Viewer, another organisation, a token that only reads, a file that is withheld, an answer of another project.
 * - A key in the question, a restricted file behind it, the kinds that an organisation allows, both switches.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthScope } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { OUTSIDE_ACTIONS_OFF } from '../../../mcp/tools/look-what-follows.ts'
import { A, agent, allow, answer, app, approve, clearOutside, closeOutside, cloud, entriesOf, findsAll, list, listed, meetingFile, nameIn, on, openOutside, P, project, server, shop, w, work, type Shop } from './outside-world.ts'

setDefaultTimeout(60_000)
const TOOL = 'look_what_follows'
let key = ''
beforeAll(async () => {
  await openOutside('oatool')
  await ensureInternalAgentClient(w.t.db)
  key = ((await w.t.admin`select key from spec_projects where id = ${project}`) as Array<{ key: string }>)[0]!.key
}, 180_000)
afterAll(closeOutside)
beforeEach(clearOutside)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of the tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
type Who = { userId: string }
const connected = async <T>(token: string, name: string, fn: (c: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ name, version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}
/** A coding agent that somebody connected. */
const asProgram = async <T>(who: Who, fn: (c: Client) => Promise<T>, scopes: OAuthScope[] = ['specs:read', 'specs:write']): Promise<T> =>
  connected((await issueTestGrant({ db: w.t.db, userId: who.userId, scopes, resources: ['/mcp'], now: new Date(w.clock.now) })).accessToken, 'claude-code', fn)
/** An answer of the agent in a chat of the project. */
async function inChat<T>(who: Who, fn: (c: Client, chatId: string) => Promise<T>, o: { projectId?: string; scopes?: OAuthScope[] } = {}): Promise<T> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const projectId = o.projectId ?? project
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: o.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return connected(accessToken, 'nexgile-specs-agent', (c) => fn(c, chatId))
}
const ask = async (c: Client, args: Record<string, unknown>): Promise<ToolResult> => (await c.callTool({ name: TOOL, arguments: { project: key, ...args } })) as ToolResult
const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name)
const textOf = (r: ToolResult) => r.content.map((p) => p.text ?? '').join('\n')
const good = (r: ToolResult) => {
  expect(r.isError ? r.structuredContent : null).toBeNull()
  return SPECS_MCP_TOOLS[TOOL].output.parse(r.structuredContent)
}
const code = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const howMany = async () => Number(((await w.t.admin`select (select count(*) from outside_action_lists) + (select count(*) from outside_actions) as n`) as Array<{ n: string }>)[0]!.n)
const nothingThere = () => {
  expect(cloud.writes).toEqual([])
  expect(server.seen.filter((r) => !['GET', 'HEAD'].includes(r.method) && !/search|graphql/.test(r.path))).toEqual([])
}
/** An item with a run in the cloud, as it stands after it. */
async function itemWithRun(status: 'finished' | 'running'): Promise<{ key: string; run: string }> {
  const item = (await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/work-items`, { title: 'Refunds up to 300 euros need no approval', description: { purpose: 'The limit of 200 euros is too low.' } })).body as { id: string; key: string }
  const [run, workspace, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspace}, ${A}, ${`oa-${workspace.slice(-8)}`}, ${P.editor.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
  await w.t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    await tx`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, pr_url, finished_at)
      values (${run}, ${A}, ${project}, ${item.id}, ${workspace}, ${repository}, ${P.editor.userId}, 5, ${status}, 'https://github.com/fabrikam/shop/pull/7', ${status === 'finished' ? new Date(w.clock.now) : null})`
  })
  return { key: item.key, run }
}

describe('what a list is made from', () => {
  test('a question: the agent looks, the answer leads to the list, and only a person says yes to what is in it', async () => {
    const s = await shop()
    server.seen.length = 0
    agent.script = findsAll(s)
    const r = await asProgram(P.editor, (c) => ask(c, { question: 'What follows from the new limit for refunds?\nFrom Monday a refund of up to 300 euros needs no approval.' }))
    const { started, list: made } = good(r)
    expect(started).toBe(true)
    expect(made.url).toMatch(new RegExp(`/specs/${key}/actions/${made.id}$`))
    expect(textOf(r)).toContain(made.url)
    expect(textOf(r)).toContain('Nothing was written in any other system')
    expect(await list(made.id)).toMatchObject({ state: 'looking', from: 'question', entries: [] })
    await agent.settle()
    const l = await list(made.id)
    expect(l.state).toBe('ready')
    expect(l.entries.length).toBeGreaterThan(0)
    expect(l.entries.every((e) => e.state === 'waiting' && e.approvedBy === null)).toBe(true)
    // also a while later
    await work({ later: true })
    nothingThere()
    // the person whose agent it was reads it and says yes
    await approve(entriesOf(l).filter((e) => e.kind === 'ticket_comment'))
    await work()
    expect(cloud.writes.map((x) => x.by)).toEqual(['Eddie Editor'])
  })

  test('a meeting, a finished run and a decision; asked again it is the same list, and while an agent looks it says so', async () => {
    const s = await shop()
    server.seen.length = 0
    agent.script = findsAll(s)
    await asProgram(P.editor, async (c) => {
      const first = good(await ask(c, { meeting: s.meeting }))
      const twice = await ask(c, { meeting: s.meeting })
      expect(good(twice)).toEqual({ started: false, list: first.list })
      expect(textOf(twice)).toContain('looks already')
      await agent.settle()
      expect(good(await ask(c, { meeting: s.meeting }))).toEqual({ started: true, list: first.list })
      await agent.settle()

      const { key: item, run } = await itemWithRun('finished')
      agent.script = (prompt) => answer([{ do: 'ticket_create', where: nameIn(prompt, 'project', 'SHOP'), title: 'Say it to the shop', text: 'The limit is 300 euros.', quote: 'Refunds up to 300 euros need no approval' }])
      const ofRun = good(await ask(c, { item: item.toLowerCase() }))
      await agent.settle()
      expect(await list(ofRun.list.id)).toMatchObject({ from: 'run', title: `${item} Refunds up to 300 euros need no approval`, run: { id: run }, entries: [{ source: { from: 'run', heading: 'What was built' }, state: 'waiting' }] })

      const point = Bun.randomUUIDv7()
      await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) values (${point}, ${A}, ${project}, 41, 'contradiction', 'open', 'Which limit do refunds have?', 'person', ${P.owner.userId})`
      expect(code(await ask(c, { point: 'OP-41' }))).toBe('invalid_input')
      await w.t.admin`update open_points set decision = 'A refund of up to 300 euros needs no approval.', decided_at = now(), decided_by = ${P.owner.userId}, state = 'decided' where id = ${point}`
      const ofPoint = good(await ask(c, { point: 'OP-41' }))
      await agent.settle()
      expect(await list(ofPoint.list.id)).toMatchObject({ from: 'decision', title: 'OP-41 Which limit do refunds have?', point: { id: point, number: 41 } })
    })
    expect((await listed()).lists.map((l) => l.from).sort()).toEqual(['decision', 'meeting', 'run'])
    nothingThere()
  })

  test('nothing, two things, or what is not there: a sentence that names it, and nothing is started', async () => {
    const s = await shop()
    const { key: item } = await itemWithRun('running')
    await asProgram(P.editor, async (c) => {
      for (const args of [{}, { question: 'What follows?', meeting: s.meeting }, { question: '' }, { question: 'x'.repeat(2_001) }, { point: 'OP-0' }, { meeting: 'Weekly meeting.vtt' }, { question: 'What follows?', approve: true }]) {
        const r = await ask(c, args)
        expect([JSON.stringify(args).slice(0, 60), code(r)]).toEqual([JSON.stringify(args).slice(0, 60), 'invalid_input'])
      }
      for (const args of [{ meeting: Bun.randomUUIDv7() }, { item: `${key}-999999` }, { point: 'OP-999999' }]) expect([args, code(await ask(c, args))]).toEqual([args, 'not_found'])
      const running = await ask(c, { item })
      expect([code(running), textOf(running)]).toEqual(['invalid_input', expect.stringContaining('no finished run yet')])
      expect(code(await ask(c, { meeting: await meetingFile([{ path: [], text: ' ' }], 'Empty.vtt') }))).toBe('invalid_input')
    })
    expect(await howMany()).toBe(0)
    expect(agent.requests).toEqual([])
  })
})

describe('who may, and what holds it up', () => {
  test('a Viewer, another organisation, a token that only reads, a file that is withheld', async () => {
    const s: Shop = await shop()
    const args = { question: 'What follows from the limit of 300 euros?' }
    const viewer = await asProgram(P.viewer, (c) => ask(c, args))
    expect(code(viewer)).toBe('forbidden')
    const outsider = await asProgram(P.outsider, (c) => ask(c, args))
    expect(code(outsider)).toBe('not_found')
    // the same words as for a project that nobody has, and no list, file or name
    expect(textOf(outsider)).toBe(textOf(await asProgram(P.outsider, (c) => ask(c, { ...args, project: 'NOWHR' }))).replace('NOWHR', key))
    await asProgram(P.editor, async (c) => await expect(ask(c, args)).rejects.toThrow(), ['specs:read'])
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: s.meeting, people: [P.owner.userId] })
    expect(code(await asProgram(P.editor, (c) => ask(c, { meeting: s.meeting })))).toBe('not_found')
    expect(await howMany()).toBe(0)
    expect(good(await asProgram(P.owner, (c) => ask(c, { meeting: s.meeting }))).started).toBe(true)
    await agent.settle()
  })

  test('in a chat: only in its project, with a turn that may write, and the list knows the chat', async () => {
    await shop()
    const question = { question: 'What follows from the limit of 300 euros?' }
    const made = await inChat(P.editor, async (c, chatId) => {
      expect(await names(c)).toContain(TOOL)
      return { id: good(await ask(c, question)).list.id, chatId }
    })
    await agent.settle()
    expect(await w.t.admin`select chat_id from outside_action_lists where id = ${made.id}`).toEqual([{ chat_id: made.chatId }] as never)
    expect(await list(made.id)).toMatchObject({ from: 'question', askedBy: { name: 'Eddie Editor' } })
    const other = (await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects`, { name: 'Other shop', key: `OT${Date.now().toString(36).slice(-3).toUpperCase()}`, visibility: 'organisation' })).body as { id: string }
    expect(code(await inChat(P.owner, (c) => ask(c, question), { projectId: other.id }))).toBe('forbidden')
    await inChat(P.editor, async (c) => expect(await names(c)).not.toContain(TOOL), { scopes: ['specs:read'] })
    on['specs.agent_writes'] = false
    expect(code(await inChat(P.editor, (c) => ask(c, question)))).toBe('forbidden')
    expect((await listed()).lists).toHaveLength(1)
  })

  test('a key in the question is refused, and neither the answer nor a log has it', async () => {
    await shop()
    const secret = `ghp_${'a1B2'.repeat(9)}`
    const r = await asProgram(P.editor, (c) => ask(c, { question: `What follows? The token is ${secret}` }))
    expect(code(r)).toBe('secret_found')
    expect(JSON.stringify(r)).not.toContain(secret)
    expect(w.lines.join('\n')).not.toContain(secret)
    expect(await howMany()).toBe(0)
  })

  test('nothing is allowed, or the switch is off: it says so, and with the switch off there is no such tool', async () => {
    await shop()
    const question = { question: 'What follows from the limit of 300 euros?' }
    await allow([])
    const none = await asProgram(P.editor, (c) => ask(c, question))
    expect([code(none), textOf(none)]).toEqual(['forbidden', expect.stringContaining('Settings, Connections')])
    on['specs.outside_actions'] = false
    await asProgram(P.editor, async (c) => {
      expect(await names(c)).not.toContain(TOOL)
      const off = await ask(c, question)
      expect([code(off), textOf(off)]).toEqual(['feature_disabled', expect.stringContaining(OUTSIDE_ACTIONS_OFF)])
    })
    await inChat(P.editor, async (c) => expect(await names(c)).not.toContain(TOOL))
    expect(await howMany()).toBe(0)
  })

  test('no tool of any caller says yes, changes an entry or connects an account', async () => {
    const all = Object.keys(SPECS_MCP_TOOLS)
    expect(all.filter((name) => /approve|outside|_action|say_yes|account/.test(name))).toEqual([])
    const mine = await inChat(P.editor, names)
    expect(mine.filter((name) => /follow/.test(name))).toEqual([TOOL])
    // nor does a token open a route of the page
    const { accessToken } = await issueTestGrant({ db: w.t.db, userId: P.owner.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const answers = await Promise.all(['', '/approve'].map((more) => app.fetch(`${BASE}/api/v1/orgs/${A}/spec-projects/${project}/outside-actions${more && `/${Bun.randomUUIDv7()}${more}`}`, { method: more ? 'POST' : 'GET', headers: { Authorization: `Bearer ${accessToken}` } })))
    expect(answers.map((a) => a.status >= 400)).toEqual([true, true])
  })
})
