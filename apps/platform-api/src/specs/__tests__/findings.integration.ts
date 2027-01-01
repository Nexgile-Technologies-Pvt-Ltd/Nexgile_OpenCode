/**
 * IMP-10 (#1033) on PostgreSQL, through platform-api's routes and `/mcp`: security findings that named people only see.
 *
 * - The agent reports a weakness with `report_security_finding` in a chat turn, a Plan first turn and without a turn:
 *   the project's security contacts have it, are told by a notification without a word of it, and the tool answers the
 *   same whether it was known or not.
 * - **No trace** for a project Admin, Editor, Commenter and Viewer, an organisation Admin, another organisation and
 *   nobody: every GET route that names the project (from the route table), the finding's own routes, the search, the
 *   activity, and every read tool of the MCP server, for a chat's turn and for a coding agent.
 * - Each change of a finding as each role; people added and taken off one by one (access ends with the next request),
 *   contacts named and no longer named, a contact who loses their role, the last person, a project archived.
 * - Two runs that report one weakness make one entry; a fixed one opens again, a dismissed one stays dismissed; two
 *   reports at the same time.
 * - Make work item: a neutral item everyone reads, whose link only the finding's people have; words of the finding are
 *   refused.
 * - The organisation's export and a person's hold nothing of it; the audit log has every view and change, and none of
 *   the words; no log line has them either.
 * Run by `bun run test:platform findings` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ROUTES, SECURITY_FINDING_LIMITS, SecurityFinding, SecurityFindingsPage, type AnyRouteDef } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { coworkThreadsEnvOf } from '../../cowork/threads/env.ts'
import { configureCoworkThreads } from '../../cowork/threads/service.ts'
import { changeFlag } from '../../flags/store.ts'
import { SECURITY_FINDINGS_OFF } from '../../mcp/tools/report-security-finding.ts'
import { issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { EXPORTED_COLUMNS, TABLE_FILES } from '../../privacy/export-tables.ts'
import { agentChatEnvOf, configureAgentChat } from '../agent-chat/env.ts'
import type { AgentChatEnv } from '../agent-chat/service.ts'
import { archiveProject, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let sctx: SpecsContext
let A = ''
const apps: WorldApp[] = []
/** `orgAdmin` and `stranger` have no role on the project; an organisation Admin counts as its Admin all the same. */
const P = {} as Record<'owner' | 'orgAdmin' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
let n = 0

const run = Date.now().toString(36)
/** Words of the findings: none may be in a log line, an audit row, a notification or an email. */
const TITLE = `Zanzibar${run} price is open`
const DESCRIPTION = `Any customer can send a new price: quokka${run} is missing in the handler. Add it before the update.`
const PLACE = `updateNarwhal${run}`
const FILE = `src/pangolin${run}/prices.ts`
const WORDS = [`Zanzibar${run}`, `quokka${run}`, `updateNarwhal${run}`, `pangolin${run}`]

const org = (id = A) => `/api/v1/orgs/${id}`
const statusOf = (a: Answer) => [a.status, a.body?.error?.code ?? null]
const sharedApp = () => {
  const a = w.app({ deps: { flags: w.deps.flags } })
  apps.push(a)
  return a
}
const call = (who: Person | null, method: string, path: string, body?: unknown) => api.call(who, method, path, body)

interface TestProject {
  id: string
  key: string
}

async function aProject(o: { owner?: Person } = {}): Promise<TestProject> {
  const key = `SF${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`
  n++
  const owner = o.owner ?? P.owner
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Findings ${key}`, key, description: 'IMP-10', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return { id: p.id, key }
    },
    { userId: owner.userId },
  )
}

const REPORT = (p: TestProject, over: Record<string, unknown> = {}) => ({
  project: p.key,
  title: TITLE,
  description: DESCRIPTION,
  kind: 'access_check',
  severity: 'high',
  evidence: [{ repository: 'acme/shop', path: FILE, startLine: 40, endLine: 52, place: PLACE }],
  ...over,
})

// ---- turns and tools ----

type Turn = { chatId: string; messageId: string }
async function streamingTurn(who: Person, p: TestProject): Promise<Turn> {
  const created = await call(who, 'POST', `${org()}/spec-projects/${p.id}/agent-chats`, {})
  if (created.status !== 201) throw new Error(`create answered ${created.status} ${created.text}`)
  const chatId = created.body.chat.id as string
  const sent = await call(who, 'POST', `${org()}/agent-chats/${chatId}/messages`, { text: 'What does the price route do?' })
  if (sent.status !== 202) throw new Error(`send answered ${sent.status} ${sent.text}`)
  return { chatId, messageId: sent.body.answer.id as string }
}

type ToolResult = { isError?: boolean; structuredContent?: Record<string, any>; content: Array<{ type: string; text?: string }> }
async function withClient<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'imp-10-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => api.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}
const chatToken = async (who: Person, p: TestProject, turn?: Turn, scopes: ReadonlyArray<'specs:read' | 'specs:write'> = ['specs:read', 'specs:write']) =>
  (await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: p.id, scopes: [...scopes], ttlSeconds: 600, now: new Date(w.clock.now), ...(turn ? { turn } : {}) })).accessToken
const callTool = async (client: Client, name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as ToolResult
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')
const refusal = (r: ToolResult) => [r.isError === true, r.structuredContent?.code]

/** One report in an answer of its own, as the agent of `who` makes it. */
async function report(p: TestProject, over: Record<string, unknown> = {}, who = P.editor): Promise<ToolResult> {
  const turn = await streamingTurn(who, p)
  return withClient(await chatToken(who, p, turn), (client) => callTool(client, 'report_security_finding', REPORT(p, over)))
}

const findings = async (who: Person, p: TestProject, query = '') => SecurityFindingsPage.parse((await call(who, 'GET', `${org()}/spec-projects/${p.id}/security-findings${query}`)).body)
const read = async (who: Person, id: string) => SecurityFinding.parse((await call(who, 'GET', `${org()}/security-findings/${id}`)).body)
const oneFinding = async (p: TestProject, over: Record<string, unknown> = {}): Promise<string> => {
  const r = await report(p, over)
  if (r.isError) throw new Error(textOf(r))
  return (await findings(P.owner, p)).items[0]!.id
}
const named = (p: TestProject, people: Person[], who = P.owner) => call(who, 'PUT', `${org()}/spec-projects/${p.id}/security-contacts`, { userIds: people.map((x) => x.userId) })
const notes = async (p: TestProject) =>
  (await w.t.admin`select type, user_id as "userId", payload from notifications where org_id = ${A} and type like 'specs.security_finding.%' and payload ->> 'projectId' = ${p.id} order by created_at, id`) as Array<{ type: string; userId: string; payload: Record<string, unknown> }>
const audited = async (action: string, id: string) => (await auditRows(w.t.admin, A, action)).filter((r) => r.target_id === id)
const wordsIn = (text: string) => WORDS.filter((word) => text.includes(word))

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `IMP-10 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'imp')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const [name, role] of [['admin', 'editor'], ['commenter', 'editor'], ['stranger', 'editor']] as const) {
    P[name] = await w.signIn(uniqueEmail(`imp-${name}`))
    await addMember(w, A, P[name], role)
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  api = sharedApp()
  await shareAiConnection(api, P.owner, A)
  const agentEnv = agentChatEnvOf(api.deps)
  env = { ...agentEnv, config: { ...agentEnv.config, personJobsPerHour: 100_000 }, now: () => w.clock.now, startTurn: () => undefined, stopTurn: async () => undefined }
  configureAgentChat(env)
  // as main.ts does: the list of threads is a read of the organisation too
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  configureCoworkThreads(null)
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const activity = ((await w.t.admin`select data::text as t from spec_activity`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const told = ((await w.t.admin`select payload::text as t from notifications`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const jobs = ((await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  await w?.close()
  expect({ logs: wordsIn(logs), audit: wordsIn(audit), activity: wordsIn(activity), told: wordsIn(told), jobs: wordsIn(jobs) }).toEqual({ logs: [], audit: [], activity: [], told: [], jobs: [] })
}, 60_000)

beforeEach(() => {
  api = sharedApp()
})

describe('report_security_finding', () => {
  test("a person's turn reports a weakness: the contacts have it with its places, are told without a word of it, and the answer says nothing of it", async () => {
    const p = await aProject()
    const turn = await streamingTurn(P.editor, p)
    await withClient(await chatToken(P.editor, p, turn), async (client) => {
      expect((await client.listTools()).tools.map((t) => t.name)).toContain('report_security_finding')
      const out = await callTool(client, 'report_security_finding', REPORT(p))
      expect(out.isError).toBeFalsy()
      expect(out.structuredContent).toEqual({ reported: true })
      expect(wordsIn(textOf(out))).toEqual([])
      expect(textOf(out)).toContain('I reported one finding to the security contacts.')
    })
    const page = await findings(P.owner, p)
    expect(page).toMatchObject({ contact: true, nextCursor: null, items: [{ title: TITLE, kind: 'access_check', severity: 'high', state: 'open', reports: 1, workItem: null }] })
    const finding = await read(P.owner, page.items[0]!.id)
    expect(finding).toMatchObject({
      description: DESCRIPTION,
      evidence: [{ repository: 'acme/shop', path: FILE, startLine: 40, endLine: 52, place: PLACE }],
      people: [{ userId: P.owner.userId, via: 'contact' }],
      reportedFor: { userId: P.editor.userId },
      mayChange: true,
      mayMakeWorkItem: true,
    })
    expect(await notes(p)).toEqual([{ type: 'specs.security_finding.reported', userId: P.owner.userId, payload: { projectId: p.id, projectKey: p.key, findingId: finding.id } }])
    // the person it was reported for is no contact: they do not see it, nor that it is there
    expect(statusOf(await call(P.editor, 'GET', `${org()}/security-findings/${finding.id}`))).toEqual([404, 'not_found'])
    expect(await audited('specs.finding.reported', finding.id)).toMatchObject([{ actor_type: 'user', actor_id: P.editor.userId, details: { projectId: p.id, findingId: finding.id, outcome: 'created' } }])
  })

  test('a turn that only reads reports too, and so do a Viewer and the chat without a turn; a coding agent has no such tool', async () => {
    const p = await aProject()
    const readOnly = async (who: Person, turn: Turn | undefined, line: number) =>
      withClient(await chatToken(who, p, turn, ['specs:read']), (client) => callTool(client, 'report_security_finding', REPORT(p, { title: `${TITLE} ${line}`, evidence: [{ path: FILE, startLine: line }] })))
    expect((await readOnly(P.editor, await streamingTurn(P.editor, p), 100)).structuredContent).toEqual({ reported: true })
    expect((await readOnly(P.viewer, await streamingTurn(P.viewer, p), 200)).structuredContent).toEqual({ reported: true })
    expect((await readOnly(P.commenter, undefined, 300)).structuredContent).toEqual({ reported: true })
    expect((await findings(P.owner, p)).items).toHaveLength(3)
    const grant = await issueTestGrant({ db: w.t.db, now: new Date(w.clock.now), resources: ['/mcp'], userId: P.owner.userId, scopes: ['specs:read', 'specs:write'] })
    await withClient(grant.accessToken, async (client) => {
      expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('report_security_finding')
    })
    await withClient(grant.accessToken, async (client) => expect(refusal(await callTool(client, 'report_security_finding', REPORT(p)))).toEqual([true, 'forbidden']))
  })

  test("another project than the chat's, a project the person cannot open, an answer that ended and input that does not fit are refused", async () => {
    const p = await aProject()
    const other = await aProject()
    const turn = await streamingTurn(P.editor, p)
    await withClient(await chatToken(P.editor, p, turn), async (client) => {
      expect(refusal(await callTool(client, 'report_security_finding', REPORT(other)))).toEqual([true, 'forbidden'])
      expect(refusal(await callTool(client, 'report_security_finding', { ...REPORT(p), project: 'NOPE' }))).toEqual([true, 'not_found'])
      const T = SECURITY_FINDING_LIMITS
      for (const over of [
        { title: '   ' },
        { title: 'x'.repeat(T.titleChars + 1) },
        { description: 'x'.repeat(T.descriptionChars + 1) },
        { evidence: [] },
        { evidence: [{ path: '  ' }] },
        { evidence: Array.from({ length: T.evidence + 1 }, (_, i) => ({ path: `src/${i}.ts` })) },
        { kind: 'bad' },
        { severity: 'worst' },
        { extra: 1 },
      ]) {
        expect([JSON.stringify(over).slice(0, 40), ...refusal(await callTool(client, 'report_security_finding', REPORT(p, over)))]).toEqual([JSON.stringify(over).slice(0, 40), true, 'invalid_input'])
      }
      // the longest title there may be, in characters outside the BMP
      expect((await callTool(client, 'report_security_finding', REPORT(p, { title: '🦄'.repeat(T.titleChars), evidence: [{ path: 'src/unicorn.ts', endLine: 7 }] }))).structuredContent).toEqual({ reported: true })
    })
    const kept = (await findings(P.owner, p)).items
    expect(kept.map((f) => [...f.title].length)).toEqual([SECURITY_FINDING_LIMITS.titleChars])
    expect((await read(P.owner, kept[0]!.id)).evidence).toEqual([{ repository: null, path: 'src/unicorn.ts', startLine: 7, endLine: 7, place: null }])
    await w.t.admin`update spec_agent_chat_messages set status = 'done' where id = ${turn.messageId} and status = 'streaming'`
    await withClient(await chatToken(P.editor, p, turn), async (client) => {
      const late = await callTool(client, 'report_security_finding', REPORT(p))
      expect(refusal(late)).toEqual([true, 'forbidden'])
    }).catch((err: unknown) => {
      // the token of an ended answer may be refused altogether
      expect(String(err)).toContain('401')
    })
    expect((await findings(P.owner, other)).items).toEqual([])
  })

  test('a secret in the text is masked before it is kept', async () => {
    const p = await aProject()
    const key = `sk-ant-api03-${'aB3'.repeat(30)}`
    const id = await oneFinding(p, { kind: 'secret_in_code', description: `The key ${key} is in the code.` })
    const [row] = (await w.t.admin`select description from restricted_findings where id = ${id}`) as [{ description: string }]
    expect(row.description).not.toContain(key)
    expect(row.description).toContain('is in the code.')
  })

  test('at most ten new findings an answer, thirty an hour for one person; one known before does not count', async () => {
    const p = await aProject()
    const turn = await streamingTurn(P.editor, p)
    const nth = (i: number) => REPORT(p, { title: `${TITLE} ${i}`, evidence: [{ path: `src/${i}.ts`, startLine: 1 }] })
    await withClient(await chatToken(P.editor, p, turn), async (client) => {
      for (let i = 0; i < SECURITY_FINDING_LIMITS.perTurn; i++) expect((await callTool(client, 'report_security_finding', nth(i))).isError).toBeFalsy()
      const over = await callTool(client, 'report_security_finding', nth(99))
      expect(refusal(over)).toEqual([true, 'limit_reached'])
      expect(textOf(over)).toContain('nothing about what it is')
      expect((await callTool(client, 'report_security_finding', nth(3))).structuredContent).toEqual({ reported: true })
    })
    await w.t.admin`update restricted_findings set source_ref = 'agent-chat:x:y' where project_id = ${p.id}`
    await w.t.admin`
      insert into restricted_findings (id, org_id, project_id, title, description, kind, severity, evidence, reported_by, last_reported_at, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${p.id}, 'n' || i, 'd', 'other', 'low', jsonb_build_array(jsonb_build_object('repository', null, 'path', 'n' || i, 'startLine', null, 'endLine', null, 'place', null)), ${P.editor.userId}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)}
      from generate_series(1, ${SECURITY_FINDING_LIMITS.perPersonHour - SECURITY_FINDING_LIMITS.perTurn}) i`
    expect(refusal(await report(p, { evidence: [{ path: 'src/more.ts' }] }))).toEqual([true, 'limit_reached'])
    // another person's agent still reports
    expect((await report(p, { title: `${TITLE} more`, evidence: [{ path: 'src/more.ts' }] }, P.commenter)).structuredContent).toEqual({ reported: true })
  })

  test('the kill switch: not listed, a call answers feature_disabled; what was reported stays with its people', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    await setFlag('specs.security_findings', false)
    try {
      const turn = await streamingTurn(P.editor, p)
      const token = await chatToken(P.editor, p, turn)
      await withClient(token, async (client) => expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('report_security_finding'))
      await withClient(token, async (client) => {
        const off = await callTool(client, 'report_security_finding', REPORT(p))
        expect(refusal(off)).toEqual([true, 'feature_disabled'])
        expect(textOf(off)).toContain(SECURITY_FINDINGS_OFF)
      })
      expect((await read(P.owner, id)).title).toBe(TITLE)
    } finally {
      await setFlag('specs.security_findings', true)
    }
  })
})

describe('no trace for anyone who is not on the list', () => {
  /** Every GET route that names a project and nothing else, so a new route is checked the day it is written. */
  const projectReads = (Object.values(ROUTES) as AnyRouteDef[]).filter((r) => r.method === 'GET' && r.scope === 'org' && /^\/api\/v1\/orgs\/:orgId(\/|$)/.test(r.path) && [...r.path.matchAll(/:(\w+)/g)].every(([, name]) => name === 'orgId' || name === 'projectId' || name === 'key') && !/events|stream|export|socket/i.test(r.path))

  test('every read of the project and of the organisation answers without a word or an id of it, and the list answers as if there were none', async () => {
    const p = await aProject()
    const empty = await aProject()
    const id = await oneFinding(p)
    const seen: string[] = []
    expect(projectReads.length).toBeGreaterThan(60)
    for (const who of [P.admin, P.editor, P.commenter, P.viewer, P.orgAdmin, P.stranger, P.outsider, null]) {
      for (const route of projectReads) {
        const path = route.path.replace(':orgId', A).replace(':projectId', p.id).replace(':key', p.key)
        for (const query of ['', '?q=Zanzibar', '?query=Zanzibar']) {
          const a = await call(who, 'GET', `${path}${query}`)
          if (a.status >= 500 && a.status !== 503) seen.push(`${route.id} answered ${a.status}`)
          // the organisation's audit log names who saw which finding, to its Owners and Admins only (docs/specs/security-findings.md)
          if (route.id.startsWith('audit.') && who === P.orgAdmin) {
            if (wordsIn(a.text).length > 0) seen.push(`${route.id} has its words`)
            continue
          }
          if (wordsIn(a.text).length > 0 || a.text.includes(id)) seen.push(`${route.id} as ${who?.email ?? 'nobody'}`)
        }
      }
    }
    expect(seen).toEqual([])
    for (const who of [P.admin, P.editor, P.commenter, P.viewer, P.orgAdmin]) {
      const mine = await call(who, 'GET', `${org()}/spec-projects/${p.id}/security-findings`)
      expect(mine.body).toEqual({ items: [], nextCursor: null, contact: false })
      expect(mine.text).toBe((await call(who, 'GET', `${org()}/spec-projects/${empty.id}/security-findings`)).text)
      expect((await call(who, 'GET', `${org()}/spec-projects/${p.id}`)).body.securityFindings).toBeUndefined()
    }
    expect((await call(P.owner, 'GET', `${org()}/spec-projects/${p.id}`)).body.securityFindings).toBe(true)
    // nothing on the project's activity, and no count moved
    expect((await w.t.admin`select 1 from spec_activity where project_id = ${p.id} and (verb like '%finding%' or object_id = ${id})`).length).toBe(0)
  }, 240_000)

  test('each route of the finding, as each role: 404 for whoever is not on its list, 401 signed out; refusals change nothing', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const before = JSON.stringify(await w.t.admin`select * from restricted_findings where id = ${id}`)
    const calls = (who: Person | null) =>
      Promise.all([
        call(who, 'GET', `${org()}/security-findings/${id}`),
        call(who, 'PATCH', `${org()}/security-findings/${id}`, { version: 1, state: 'dismissed' }),
        call(who, 'PUT', `${org()}/security-findings/${id}/people/${P.editor.userId}`),
        call(who, 'DELETE', `${org()}/security-findings/${id}/people/${P.owner.userId}`),
        call(who, 'POST', `${org()}/security-findings/${id}/work-item`, { title: 'Change input check in billing' }),
      ])
    for (const who of [P.admin, P.editor, P.commenter, P.viewer, P.orgAdmin, P.stranger, P.outsider]) {
      const answers = await calls(who)
      expect(answers.map((a) => a.status)).toEqual([404, 404, 404, 404, 404])
      // the same answer as for a finding that does not exist
      const none = await call(who, 'GET', `${org()}/security-findings/${Bun.randomUUIDv7()}`)
      expect(answers[0]!.body.error.code).toBe(none.body.error.code)
      expect(answers[0]!.body.error.message).toBe(none.body.error.message)
    }
    expect((await calls(null)).map((a) => a.status)).toEqual([401, 401, 401, 401, 401])
    // B's owner with their own organisation in the path
    expect((await call(P.outsider, 'GET', `${org(c.orgB.id)}/security-findings/${id}`)).status).toBe(404)
    // a personal API token of the Owner does not read it either: sessions only
    const token = await call(P.owner, 'POST', `${org()}/api-tokens`, { name: 'IMP-10', scopes: ['specs.project.view'], expiresInDays: 7 })
    if (token.status === 201) {
      const withToken = await api.fetch(`${BASE}${org()}/security-findings/${id}`, { headers: { authorization: `Bearer ${token.body.token}` } })
      expect([401, 403]).toContain(withToken.status)
    }
    expect(JSON.stringify(await w.t.admin`select * from restricted_findings where id = ${id}`)).toBe(before)
    expect((await w.t.admin`select 1 from restricted_finding_people where finding_id = ${id}`).length).toBe(1)
  })

  test("no MCP tool answers it: not to a coding agent, nor to the chat, of a person on its list or not", async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const reads = Object.entries(SPECS_MCP_TOOLS).filter(([name, t]) => t.access === 'read' && name !== 'report_security_finding')
    const args = [{}, { project: p.key }, { project: p.key, query: WORDS[0] }, { query: WORDS[0] }, { project: p.key, item: id }, { id }]
    let answered = 0
    const seen: string[] = []
    for (const who of [P.owner, P.editor]) {
      const grant = await issueTestGrant({ db: w.t.db, now: new Date(w.clock.now), resources: ['/mcp'], userId: who.userId, scopes: ['specs:read', 'specs:write'] })
      const turn = await streamingTurn(who, p)
      for (const token of [grant.accessToken, await chatToken(who, p, turn)]) {
        await withClient(token, async (client) => {
          for (const [name] of reads) {
            for (const a of args) {
              const out = await callTool(client, name, a)
              if (!out.isError) answered++
              // a refusal may quote the query it was given
              const text = `${out.isError ? '' : textOf(out)}${JSON.stringify(out.structuredContent ?? {})}`.replaceAll(`"${WORDS[0]}"`, '')
              if (WORDS.slice(1).some((word) => text.includes(word)) || text.includes(TITLE)) seen.push(name)
            }
          }
        })
      }
    }
    expect(seen).toEqual([])
    expect(answered).toBeGreaterThan(40)
  }, 240_000)

  test('exports name neither the findings nor their people; of the contacts the organisation export has what the settings of the project show', () => {
    const tables = JSON.stringify([Object.keys(TABLE_FILES), EXPORTED_COLUMNS])
    for (const t of ['restricted_findings', 'restricted_finding_people']) expect(tables).not.toContain(t)
    // everybody who can see the project can read who its contacts are (`specs.securityContacts.get`), whether it has findings or not
    expect(TABLE_FILES['spec_security_contacts']?.columns).toEqual(['org_id', 'project_id', 'user_id', 'added_by', 'created_at'])
    // a person's own export has nothing of them
    expect(Object.keys(EXPORTED_COLUMNS.personal ?? {})).not.toContain('spec_security_contacts')
  })
})

describe('who is on the list', () => {
  test('one by one: added people see it and are told; taken off, their next request answers 404', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const people = (who: Person, method: 'PUT' | 'DELETE', of: Person) => call(who, method, `${org()}/security-findings/${id}/people/${of.userId}`)
    expect((await people(P.owner, 'PUT', P.editor)).status).toBe(200)
    const asEditor = await read(P.editor, id)
    expect(asEditor.people.map((x) => [x.userId, x.via])).toEqual([[P.owner.userId, 'contact'], [P.editor.userId, 'added']])
    expect((await findings(P.editor, p))).toMatchObject({ contact: false, items: [{ id }] })
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}`)).body.securityFindings).toBe(true)
    expect((await notes(p)).filter((x) => x.type === 'specs.security_finding.shared')).toEqual([{ type: 'specs.security_finding.shared', userId: P.editor.userId, payload: { projectId: p.id, projectKey: p.key, findingId: id } }])
    // again: nothing changes and nobody is told twice
    expect((await people(P.owner, 'PUT', P.editor)).status).toBe(200)
    expect(await audited('specs.finding.person_added', id)).toHaveLength(1)
    // only this one: another finding of the project stays hidden from them
    const second = await report(p, { title: `${TITLE} two`, evidence: [{ path: 'src/two.ts' }] })
    expect(second.isError).toBeFalsy()
    expect((await findings(P.editor, p)).items.map((f) => f.id)).toEqual([id])
    // a Viewer on the list reads, and changes nothing
    expect((await people(P.editor, 'PUT', P.viewer)).status).toBe(200)
    expect(await read(P.viewer, id)).toMatchObject({ mayChange: false, mayMakeWorkItem: false, someoneMayChange: true })
    expect((await people(P.viewer, 'PUT', P.commenter)).status).toBe(403)
    expect((await call(P.viewer, 'PATCH', `${org()}/security-findings/${id}`, { version: 1, state: 'fixed' })).status).toBe(403)
    // taken off: at once, on every way in
    expect((await people(P.owner, 'DELETE', P.editor)).status).toBe(204)
    expect((await call(P.editor, 'GET', `${org()}/security-findings/${id}`)).status).toBe(404)
    expect((await findings(P.editor, p)).items).toEqual([])
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}`)).body.securityFindings).toBeUndefined()
    expect((await people(P.editor, 'PUT', P.commenter)).status).toBe(404)
    expect((await people(P.owner, 'DELETE', P.editor)).status).toBe(404)
    expect((await audited('specs.finding.person_removed', id)).map((r) => (r.details as { userId: string }).userId)).toEqual([P.editor.userId])
  })

  test('somebody outside the organisation or without a role on the project cannot be added; the last person cannot be taken off', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const put = (of: string) => call(P.owner, 'PUT', `${org()}/security-findings/${id}/people/${of}`)
    expect(statusOf(await put(P.outsider.userId))).toEqual([422, 'not_org_member'])
    expect(statusOf(await put(Bun.randomUUIDv7()))).toEqual([422, 'not_org_member'])
    expect(statusOf(await put(P.stranger.userId))).toEqual([400, 'validation_failed'])
    // an organisation Admin has a role on every project
    expect((await put(P.orgAdmin.userId)).status).toBe(200)
    expect((await read(P.orgAdmin, id)).title).toBe(TITLE)
    expect((await call(P.orgAdmin, 'DELETE', `${org()}/security-findings/${id}/people/${P.orgAdmin.userId}`)).status).toBe(204)
    const last = await call(P.owner, 'DELETE', `${org()}/security-findings/${id}/people/${P.owner.userId}`)
    expect(statusOf(last)).toEqual([409, 'conflict'])
    expect(last.body.error.details).toEqual({ reason: 'last_person' })
    expect((await read(P.owner, id)).people).toHaveLength(1)
  })

  test('at most fifty people see one finding', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const made: string[] = []
    for (let i = 0; i < SECURITY_FINDING_LIMITS.people - 1; i++) {
      const uid = Bun.randomUUIDv7()
      made.push(uid)
      await w.t.admin`insert into users (id, primary_email, email_verified, display_name) values (${uid}, ${`imp-crowd-${run}-${i}@acme.test`}, true, ${`Crowd ${i}`})`
      await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${uid}, 'editor')`
      await w.t.admin`insert into spec_project_members (project_id, org_id, user_id, role) values (${p.id}, ${A}, ${uid}, 'viewer')`
      await w.t.admin`insert into restricted_finding_people (org_id, finding_id, user_id, via, created_at) values (${A}, ${id}, ${uid}, 'added', now())`
    }
    const over = await call(P.owner, 'PUT', `${org()}/security-findings/${id}/people/${P.editor.userId}`)
    expect(statusOf(over)).toEqual([422, 'limit_reached'])
    await w.t.admin`delete from memberships where user_id = any(${`{${made.join(',')}}`}::uuid[])`
    expect((await call(P.owner, 'PUT', `${org()}/security-findings/${id}/people/${P.editor.userId}`)).status).toBe(200)
  })
})

describe('security contacts', () => {
  test('only an Owner names them; the project reads who they are; a refusal changes nothing', async () => {
    const p = await aProject()
    const get = (who: Person | null) => call(who, 'GET', `${org()}/spec-projects/${p.id}/security-contacts`)
    expect((await get(P.viewer)).body).toMatchObject({ source: 'owners', mayChange: false, people: [{ userId: P.owner.userId }] })
    for (const who of [P.admin, P.editor, P.commenter, P.viewer, P.orgAdmin]) expect([who.email, (await named(p, [P.editor], who)).status]).toEqual([who.email, 403])
    for (const who of [P.stranger, P.outsider]) expect([(await named(p, [P.editor], who)).status, (await get(who)).status]).toEqual([404, 404])
    expect((await get(null)).status).toBe(401)
    expect(statusOf(await named(p, [P.outsider]))).toEqual([422, 'not_org_member'])
    expect(statusOf(await named(p, [P.editor, P.stranger]))).toEqual([400, 'validation_failed'])
    expect((await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/security-contacts`, { userIds: Array.from({ length: SECURITY_FINDING_LIMITS.contacts + 1 }, () => Bun.randomUUIDv7()) })).status).toBe(400)
    expect((await get(P.owner)).body).toMatchObject({ source: 'owners', mayChange: true })
    const set = await named(p, [P.editor, P.editor])
    expect(set.body).toMatchObject({ source: 'named', people: [{ userId: P.editor.userId }] })
    expect((await named(p, [P.editor])).status).toBe(200)
    expect(await audited('specs.security_contacts.changed', p.id)).toMatchObject([{ details: { projectId: p.id, added: [P.editor.userId], removed: [] } }])
    // two owners at once (#1148): the second one is told who is named now, and nobody drops out
    const late = await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/security-contacts`, { userIds: [P.commenter.userId], expected: [] })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: [P.editor.userId] } } } })
    const both = await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/security-contacts`, { userIds: [P.editor.userId, P.commenter.userId], expected: [P.editor.userId.toUpperCase()] })
    expect(both.body.people.map((x: { userId: string }) => x.userId).sort()).toEqual([P.editor.userId, P.commenter.userId].sort())
  })

  test('a contact who may only read is told apart, and a finding on whose list nobody may change it says so', async () => {
    const p = await aProject()
    const contacts = async () => (await call(P.owner, 'GET', `${org()}/spec-projects/${p.id}/security-contacts`)).body.people.map((x: { userId: string; mayChangeFindings: boolean }) => [x.userId, x.mayChangeFindings])
    expect(await contacts()).toEqual([[P.owner.userId, true]])
    // an Editor of the project whose role in the organisation is Viewer reads there too
    await w.t.admin`update spec_project_members set role = 'editor' where project_id = ${p.id} and user_id = ${P.viewer.userId}`
    await named(p, [P.viewer])
    expect(await contacts()).toEqual([[P.viewer.userId, false]])
    await report(p, {}, P.owner)
    const id = (await findings(P.viewer, p)).items[0]!.id
    expect(await read(P.viewer, id)).toMatchObject({ mayChange: false, someoneMayChange: false })
    await named(p, [P.viewer, P.commenter])
    expect(new Map(await contacts())).toEqual(new Map([[P.viewer.userId, false], [P.commenter.userId, true]]))
    // named later: they are not on the list of the older finding
    expect(await read(P.viewer, id)).toMatchObject({ someoneMayChange: false })
  })

  test('new findings go to the contacts named; the Owner who is none finds no trace of them', async () => {
    const p = await aProject()
    await named(p, [P.editor])
    expect((await report(p, {}, P.owner)).structuredContent).toEqual({ reported: true })
    expect((await findings(P.editor, p)).items).toHaveLength(1)
    const id = (await findings(P.editor, p)).items[0]!.id
    expect(await findings(P.owner, p)).toEqual({ items: [], nextCursor: null, contact: false })
    expect((await call(P.owner, 'GET', `${org()}/security-findings/${id}`)).status).toBe(404)
    expect((await notes(p)).map((x) => x.userId)).toEqual([P.editor.userId])
    // a contact named later sees what is reported from then on, not what was there
    await named(p, [P.editor, P.commenter])
    expect(await findings(P.commenter, p)).toMatchObject({ contact: true, items: [] })
    await report(p, { title: `${TITLE} later`, evidence: [{ path: 'src/later.ts' }] })
    expect((await findings(P.commenter, p)).items.map((f) => f.title)).toEqual([`${TITLE} later`])
  })

  test('a contact who is no longer one loses what they had as a contact, not what somebody shared with them', async () => {
    const p = await aProject()
    await named(p, [P.editor, P.commenter])
    await report(p, {}, P.owner)
    await report(p, { title: `${TITLE} b`, evidence: [{ path: 'src/b.ts' }] }, P.owner)
    const [b, a] = (await findings(P.editor, p)).items.map((f) => f.id) as [string, string]
    // taken off as a contact and shared one of them by the other
    await named(p, [P.commenter])
    expect((await findings(P.editor, p)).items).toEqual([])
    expect((await call(P.commenter, 'PUT', `${org()}/security-findings/${a}/people/${P.editor.userId}`)).status).toBe(200)
    expect((await findings(P.editor, p)).items.map((f) => f.id)).toEqual([a])
    // nobody on the other finding's list is a contact any more: the contacts of now have it, so it is not lost
    await named(p, [P.owner])
    expect((await findings(P.commenter, p)).items).toEqual([])
    expect((await findings(P.owner, p)).items.map((f) => f.id)).toEqual([b])
    expect((await read(P.owner, b)).people.map((x) => [x.userId, x.via])).toEqual([[P.owner.userId, 'contact']])
    // sharing it does not take it from the contacts who had it that way
    expect((await call(P.owner, 'PUT', `${org()}/security-findings/${b}/people/${P.viewer.userId}`)).status).toBe(200)
    expect((await read(P.owner, b)).people.map((x) => x.userId).sort()).toEqual([P.owner.userId, P.viewer.userId].sort())
  })

  test('someone taken off the project, or out of the organisation, sees nothing; their findings go to the contacts of now', async () => {
    const p = await aProject()
    await named(p, [P.commenter])
    await report(p, {}, P.owner)
    const id = (await findings(P.commenter, p)).items[0]!.id
    expect((await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}/members/${P.commenter.userId}`)).status).toBe(204)
    expect((await call(P.commenter, 'GET', `${org()}/security-findings/${id}`)).status).toBe(404)
    expect((await call(P.commenter, 'GET', `${org()}/spec-projects/${p.id}/security-findings`)).status).toBe(404)
    // nobody named has a role any more: the Owners are the contacts
    expect((await call(P.owner, 'GET', `${org()}/spec-projects/${p.id}/security-contacts`)).body).toMatchObject({ source: 'owners', people: [{ userId: P.owner.userId }] })
    expect((await findings(P.owner, p)).items.map((f) => f.id)).toEqual([id])
  })

  test('an archived project answers 404 to its contacts too, and keeps its findings for a restore', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id), { userId: P.owner.userId })
    expect((await call(P.owner, 'GET', `${org()}/security-findings/${id}`)).status).toBe(404)
    expect((await call(P.owner, 'POST', `${org()}/spec-projects/${p.id}/restore`)).status).toBe(200)
    expect((await read(P.owner, id)).id).toBe(id)
    // a purged project takes them along
    await w.t.admin`delete from spec_projects where id = ${p.id}`
    expect((await w.t.admin`select 1 from restricted_findings where id = ${id}`).length).toBe(0)
  })
})

describe('one weakness, one entry', () => {
  test('two runs in other words: one finding with the places of both, its people told once', async () => {
    const p = await aProject()
    await oneFinding(p)
    expect((await report(p, { title: `The price route is open to all`, kind: 'authentication', evidence: [{ path: `./${FILE}`, startLine: 44, place: 'PUT /prices/:id' }, { repository: 'acme/shop', path: 'src/client.ts', place: 'savePrice' }] }, P.viewer)).structuredContent).toEqual({ reported: true })
    const { items } = await findings(P.owner, p)
    expect(items).toMatchObject([{ title: TITLE, reports: 2, state: 'open' }])
    expect((await read(P.owner, items[0]!.id)).evidence.map((e) => e.path)).toEqual([FILE, 'src/client.ts'])
    expect(await notes(p)).toHaveLength(1)
    expect((await audited('specs.finding.reported', items[0]!.id)).map((r) => (r.details as { outcome: string }).outcome).sort()).toEqual(['created', 'repeated'])
  })

  test('two reports at the same moment make one entry', async () => {
    const p = await aProject()
    const turns = await Promise.all([streamingTurn(P.editor, p), streamingTurn(P.commenter, p), streamingTurn(P.viewer, p)])
    const people = [P.editor, P.commenter, P.viewer]
    const outs = await Promise.all(turns.map(async (turn, i) => withClient(await chatToken(people[i]!, p, turn), (client) => callTool(client, 'report_security_finding', REPORT(p)))))
    expect(outs.map((o) => o.structuredContent)).toEqual([{ reported: true }, { reported: true }, { reported: true }])
    expect((await findings(P.owner, p)).items).toMatchObject([{ reports: 3 }])
  })

  test('found again after it was fixed: open again and its people are told; a dismissed one stays dismissed, quietly', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const patch = async (body: Record<string, unknown>) => call(P.owner, 'PATCH', `${org()}/security-findings/${id}`, { version: (await read(P.owner, id)).version, ...body })
    expect((await patch({ state: 'fixed' })).body).toMatchObject({ state: 'fixed' })
    await report(p)
    expect(await read(P.owner, id)).toMatchObject({ state: 'open', reports: 2 })
    expect(await notes(p)).toHaveLength(2)
    expect((await patch({ state: 'dismissed', severity: 'low' })).body).toMatchObject({ state: 'dismissed', severity: 'low' })
    await report(p, { severity: 'critical' })
    expect(await read(P.owner, id)).toMatchObject({ state: 'dismissed', severity: 'low', reports: 3 })
    expect(await notes(p)).toHaveLength(2)
    expect((await audited('specs.finding.updated', id)).map((r) => r.details)).toMatchObject([{ stateFrom: 'open', stateTo: 'fixed' }, { stateFrom: 'open', stateTo: 'dismissed', severityFrom: 'high', severityTo: 'low' }])
  })

  test('a change of an older version is refused with version_conflict; one that changes nothing writes nothing', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    const patch = (body: Record<string, unknown>) => call(P.owner, 'PATCH', `${org()}/security-findings/${id}`, body)
    expect((await patch({ version: 1, severity: 'high' })).body).toMatchObject({ version: 1 })
    expect((await patch({ version: 1, severity: 'medium' })).body).toMatchObject({ version: 2, severity: 'medium' })
    expect(statusOf(await patch({ version: 1, state: 'fixed' }))).toEqual([409, 'version_conflict'])
    expect((await patch({ version: 2 })).status).toBe(400)
    expect((await patch({ version: 2, state: 'gone' })).status).toBe(400)
    expect(await audited('specs.finding.updated', id)).toHaveLength(1)
  })
})

describe('Make work item', () => {
  test('a neutral item the project reads; only the people of the finding see where it came from', async () => {
    const p = await aProject()
    const id = await oneFinding(p)
    await call(P.owner, 'PUT', `${org()}/security-findings/${id}/people/${P.commenter.userId}`)
    const make = (who: Person, body: Record<string, unknown>) => call(who, 'POST', `${org()}/security-findings/${id}/work-item`, body)
    // on the list, but the role makes no work items
    expect((await make(P.commenter, { title: 'Change input check in billing' })).status).toBe(403)
    for (const body of [{ title: TITLE }, { title: `Fix: ${TITLE.toUpperCase()}!` }, { title: 'Change input check', purpose: `See this. ${DESCRIPTION}` }, { title: `Because the "price is open"` }, { title: 'Review prices.ts', purpose: 'Any customer can send a new one.' }]) expect(statusOf(await make(P.owner, body))).toEqual([400, 'validation_failed'])
    expect((await make(P.owner, { title: '   ' })).status).toBe(400)
    const made = await make(P.owner, { title: 'Change input check in billing', purpose: 'Ask Olivia.' })
    expect(made.status).toBe(201)
    const item = made.body.workItem as { id: string; key: string; title: string }
    expect(item).toMatchObject({ title: 'Change input check in billing', status: 'backlog' })
    const page = (who: Person) => call(who, 'GET', `${org()}/work-items/${item.key}`)
    expect((await page(P.owner)).body.securityFinding).toEqual({ id })
    expect((await page(P.commenter)).body.securityFinding).toEqual({ id })
    for (const who of [P.admin, P.editor, P.viewer, P.orgAdmin]) {
      const seen = await page(who)
      expect(seen.status).toBe(200)
      expect(seen.body.securityFinding).toBeUndefined()
      expect(wordsIn(seen.text)).toEqual([])
      expect(seen.text).not.toContain(id)
      const history = await call(who, 'GET', `${org()}/work-items/${item.key}/events`)
      expect(history.text).not.toContain(id)
    }
    // an agent of the finding's own people does not learn of it from the item
    const grant = await issueTestGrant({ db: w.t.db, now: new Date(w.clock.now), resources: ['/mcp'], userId: P.owner.userId, scopes: ['specs:read'] })
    await withClient(grant.accessToken, async (client) => {
      const out = await callTool(client, 'get_work_item', { item: item.key })
      expect(out.isError).toBeFalsy()
      expect(JSON.stringify(out)).not.toContain(id)
    })
    expect(statusOf(await make(P.owner, { title: 'Once more' }))).toEqual([409, 'conflict'])
    expect(await audited('specs.finding.work_item_made', id)).toMatchObject([{ details: { workItemId: item.id } }])
    // the item deleted: the finding stays and can have another
    expect((await call(P.owner, 'DELETE', `${org()}/work-items/${item.key}`)).status).toBe(204)
    expect((await read(P.owner, id)).workItem).toBeNull()
    expect((await make(P.owner, { title: 'Change input check in billing, again' })).status).toBe(201)
  })
})

describe('the list and the audit log', () => {
  test('newest first in pages, by state; every page and every view is in the audit log, by ids', async () => {
    const p = await aProject()
    for (let i = 0; i < 5; i++) {
      w.clock.now += 1000
      await report(p, { title: `${TITLE} ${i}`, evidence: [{ path: `src/page-${i}.ts` }] })
    }
    const first = await findings(P.owner, p, '?limit=2')
    const second = await findings(P.owner, p, `?limit=2&cursor=${first.nextCursor}`)
    const third = await findings(P.owner, p, `?limit=2&cursor=${second.nextCursor}`)
    expect([...first.items, ...second.items, ...third.items].map((f) => f.title)).toEqual([4, 3, 2, 1, 0].map((i) => `${TITLE} ${i}`))
    expect(third.nextCursor).toBeNull()
    expect((await call(P.owner, 'GET', `${org()}/spec-projects/${p.id}/security-findings?cursor=nope`)).status).toBe(400)
    const id = first.items[0]!.id
    await call(P.owner, 'PATCH', `${org()}/security-findings/${id}`, { version: 1, state: 'fixed' })
    expect((await findings(P.owner, p, '?state=fixed')).items.map((f) => f.id)).toEqual([id])
    expect((await findings(P.owner, p, '?state=open')).items).toHaveLength(4)
    await read(P.owner, id)
    await read(P.owner, id)
    expect(await audited('specs.finding.viewed', id)).toMatchObject([{ actor_id: P.owner.userId, details: { projectId: p.id, findingId: id } }, { actor_id: P.owner.userId }])
    const pages = await audited('specs.findings.listed', p.id)
    expect(pages).toHaveLength(5)
    expect((pages[0]!.details as { findingIds: string[] }).findingIds).toEqual(first.items.map((f) => f.id))
    // a person without findings views nothing
    await findings(P.editor, p)
    expect(await audited('specs.findings.listed', p.id)).toHaveLength(5)
  })
})
