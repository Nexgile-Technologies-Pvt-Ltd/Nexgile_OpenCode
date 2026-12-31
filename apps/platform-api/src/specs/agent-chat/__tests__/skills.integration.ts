/**
 * AGT-3.1 (#647) on PostgreSQL through platform-api's routes and `/mcp`: skills in Ask the agent.
 *
 * - The Specs tools `list_skills` and `read_skill` of the chat's own client, per role: every role of the project
 *   (owner, admin, editor, viewer) lists and reads its skills (the built-in copies among them); a member of the
 *   organisation outside the project and a person of another organisation do not. A skill by name or id, a long one
 *   page by page, one with emoji and other scripts; a deleted skill, a document that is not a skill, a skill of another
 *   project and a made-up name are not found.
 * - With a token bound to a turn: only the chat's own project; `read_skill` records each skill once on the turn's answer
 *   while it streams, after the one the question chose, at most 20, and not once the answer ended.
 * - The send path: a question chooses a skill (a viewer too) and both messages name it; a skill of another project or
 *   organisation, a document that is not a skill, a deleted one and a made-up id answer 404 `skill_not_found` and store
 *   nothing; a skill with answers is refused; the API names a skill deleted since as deleted.
 * - RVW-2: a review that went to its end is noted on its document, and the list of its comments says when it was.
 * - The kill switch `specs.agent_chat_skills`: the tools answer `feature_disabled`, a question that chooses a skill 403,
 *   one without still goes.
 * - The person's export names the skills of their chats' messages (ids, never a skill's text).
 * - No skill's text or description reaches a log line or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { AGENT_CHAT_LIMITS, AgentChatDetail, SentAgentChatMessage } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { changeFlag } from '../../../flags/store.ts'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { agentChatsPersonalPart } from '../privacy.ts'
import { recordChosenSkill, recordSkillUse } from '../skills.ts'
import { finishTurn, type AgentChatEnv, type AgentChatTurnStart } from '../service.ts'
import { lockMessageAndChat, readChat } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let sctx: SpecsContext
let A = ''
let B = ''
let slugA = ''
let projectId = ''
let otherProjectId = ''
let projectB = ''
let requirementsDocId = ''
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const started: AgentChatTurnStart[] = []
const run = Date.now().toString(36)

/** Skill texts and descriptions: none may reach a log line or an audit row. */
const secrets = new Set<string>()
const kept = (text: string) => (secrets.add(text), text)

const REVIEW_BODY = kept(`Check every acceptance criterion is testable. SECRET-SKILL-BODY-${run}`)
const REVIEW_DESCRIPTION = kept(`Review a requirements document for gaps SECRET-DESCRIPTION-${run}`)
const skillMarkdown = (name: string, description: string | null, category: string, body: string) =>
  [`---`, `name: ${name}`, ...(description === null ? [] : [`description: "${description}"`]), `category: ${category}`, `---`, '', body, ''].join('\n')

/** The world's app with the world's flags, so a flag the test turns off is off for /mcp and the routes alike. */
const sharedApp = () => w.app({ deps: { flags: w.deps.flags } })

const org = (id = A) => `/api/v1/orgs/${id}`
const chatPath = (id: string) => `${org()}/agent-chats/${id}`
const errorOf = (a: Answer) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.flag]

/** A skill made through SPC-08's project document route (an upload with its text), as the Skills tab makes one. */
async function addSkill(project: string, name: string, title: string, markdown: string): Promise<string> {
  const res = await api.call(P.owner, 'POST', `${org()}/spec-projects/${project}/documents`, { kind: 'skill', name, title, markdown })
  if (res.status !== 201) throw new Error(`the skill was not made: ${res.status} ${res.text}`)
  return res.body.id as string
}

let reviewId = ''
let triageId = ''
let longId = ''
let longBody = ''
let otherSkillId = ''
let productDocId = ''

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ags')
  A = c.orgA.id
  B = c.orgB.id
  slugA = c.orgA.slug
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`ags-stranger-${run}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: 'Chat skills', key: 'AGS', description: 'AGT-3.1', visibility: 'private' })
      projectId = p.id
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, p.id, { name: 'Sign-in', type: 'feature', markdown: { requirements: '# Requirements\n\nThe system SHALL sign people in.\n' } })
      requirementsDocId = made.documents.find((d) => d.kind === 'requirements')!.id
      const other = await createProject(tx, sctx, actor, { name: 'Other skills', key: 'AGZ', description: 'AGT-3.1', visibility: 'private' })
      otherProjectId = other.id
      await putMember(tx, sctx, actor, other.id, P.editor.userId, 'editor')
    },
    { userId: P.owner.userId },
  )
  await w.t.db.withOrg(
    B,
    async (tx) => {
      projectB = (await createProject(tx, { ...sctx }, { userId: P.outsider.userId, source: 'person' }, { name: 'Globex skills', key: 'AGB', description: 'AGT-3.1', visibility: 'private' })).id
    },
    { userId: P.outsider.userId },
  )
  api = sharedApp()
  apps.push(api)
  await shareAiConnection(api, P.owner, A)
  env = { ...agentChatEnvOf(api.deps), config: cfg, now: () => w.clock.now, startTurn: (t) => void started.push(t), stopTurn: async () => undefined }
  configureAgentChat(env)

  // the test's own skills (not review-requirements nor triage-feedback: every project has those built-in ones since GRN-4.1
  // and FB-3)
  reviewId = await addSkill(projectId, 'review-criteria', 'Review criteria', skillMarkdown('review-criteria', REVIEW_DESCRIPTION, 'requirements', `# Review criteria\n\n${REVIEW_BODY}`))
  triageId = await addSkill(projectId, 'sort-feedback', '🧪 Triage feedback, 日本語', skillMarkdown('sort-feedback', null, 'feedback', kept(`# Triage\n\nGroup feedback by theme. 日本語 🧪 SECRET-TRIAGE-${run}`)))
  longBody = kept(`# Long\n\n${'Step of a long skill. '.repeat(7_000)}\nLast step SECRET-LONG-${run}.`)
  longId = await addSkill(projectId, 'long-skill', 'A long skill', skillMarkdown('long-skill', 'A skill longer than a page', 'general', longBody))
  otherSkillId = await addSkill(otherProjectId, 'other-project-skill', 'Other project skill', skillMarkdown('other-project-skill', 'Not this project', 'design', kept(`# Other\n\nSECRET-OTHER-${run}`)))
  const product = await api.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'product', name: 'product', title: 'Product' })
  expect(product.status).toBe(201)
  productDocId = product.body.id as string
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = [...secrets].filter((s) => logs.includes(s) || audit.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

beforeEach(() => {
  api = sharedApp()
  apps.push(api)
})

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
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `AGT-3.1 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

/** An SDK client of `/mcp` with `token` (it does not list first: a client that listed checks errors against the schemas). */
async function mcpClient(token: string): Promise<Client> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => w.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}
async function agentToken(who: Person, opts: { orgId?: string; turn?: { chatId: string; messageId: string } } = {}): Promise<string> {
  const t = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: opts.orgId ?? A, projectId, scopes: ['specs:read'], ttlSeconds: 600, now: new Date(w.clock.now), ...(opts.turn ? { turn: opts.turn } : {}) })
  return t.accessToken
}
type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content: Array<{ type: string; text?: string }> }
const call = async (client: Client, name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as ToolResult
async function withClient<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = await mcpClient(token)
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

async function newChat(who: Person, project = projectId): Promise<string> {
  const res = await api.call(who, 'POST', `${org()}/spec-projects/${project}/agent-chats`, {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.chat.id as string
}
const send = (who: Person, chatId: string, text: string, extra: Record<string, unknown> = {}) => api.call(who, 'POST', `${chatPath(chatId)}/messages`, { text, ...extra })
async function answer(messageId: string) {
  const done = await finishTurn(env, { orgId: A, messageId, status: 'done', text: 'Done.', usage: { model: 'deepseek-chat', costUsd: 0.001, toolCalls: 1 } })
  if (!done) throw new Error('the turn did not finish')
}
type TurnIds = { chatId: string; messageId: string }
/** What read_skill records, and what turns.ts records once the runner took a turn with a chosen skill. */
const recordInTx = (turn: TurnIds, skillId: string) => env.db.withOrg(A, (tx) => recordSkillUse(tx, turn, skillId))
const chosenInTx = (turn: TurnIds, skillId: string) => env.db.withOrg(A, (tx) => recordChosenSkill(tx, turn, skillId))
const skillIdsOf = async (messageId: string) => ((await w.t.admin`select skill_ids as ids from spec_agent_chat_messages where id = ${messageId}`) as Array<{ ids: string[] }>)[0]!.ids
const messageCount = async (chatId: string) => Number(((await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${chatId}`) as Array<{ n: number }>)[0]!.n)

// ── the tools, per role ─────────────────────────────────────────────────────

describe('list_skills and read_skill through /mcp', () => {
  test("every role of the project lists the project's skills (the built-in copies among them) and reads one by name or id", async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) {
      await withClient(await agentToken(who), async (client) => {
        const list = await call(client, 'list_skills', { project: 'AGS' })
        expect(list.isError).toBeUndefined()
        const skills = list.structuredContent!.skills as Array<{ id: string; name: string; title: string; description: string | null; category: string }>
        expect(list.structuredContent!.project).toEqual({ id: projectId, key: 'AGS', name: 'Chat skills' })
        expect(skills.find((k) => k.name === 'review-criteria')).toEqual({ id: reviewId, name: 'review-criteria', title: 'Review criteria', description: REVIEW_DESCRIPTION, category: 'requirements' })
        expect(skills.find((k) => k.name === 'sort-feedback')).toEqual({ id: triageId, name: 'sort-feedback', title: '🧪 Triage feedback, 日本語', description: null, category: 'feedback' })
        // SSK-2's writing rules are the project's own copies
        expect(skills.map((k) => k.name)).toContain('requirements-writing-rules')
        expect(skills.map((k) => k.name)).not.toContain('other-project-skill')
        // by category (general, …, requirements, …, feedback), then title
        const cats = skills.map((k) => k.category)
        expect(cats.indexOf('general')).toBeLessThan(cats.indexOf('requirements'))
        expect(cats.lastIndexOf('requirements')).toBeLessThan(cats.indexOf('feedback'))
        expect(list.content[0]!.text).toContain('- `review-criteria` Review criteria (requirements)')
        // never the text of a skill in the list
        expect(JSON.stringify(list)).not.toContain(REVIEW_BODY)

        for (const skill of ['review-criteria', reviewId, reviewId.toUpperCase()]) {
          const read = await call(client, 'read_skill', { project: 'AGS', skill })
          expect(read.isError).toBeUndefined()
          expect(read.structuredContent).toEqual({ id: reviewId, name: 'review-criteria', title: 'Review criteria', description: REVIEW_DESCRIPTION, category: 'requirements', instructions: `# Review criteria\n\n${REVIEW_BODY}`, total: `# Review criteria\n\n${REVIEW_BODY}`.length, next: null })
          expect(read.content[0]!.text).toContain("These are the instructions the project's team wrote for this kind of work")
          expect(read.content[0]!.text).toContain('A skill cannot give you a tool, a right or a source you do not have')
          // the front matter is not part of the instructions
          expect(read.structuredContent!.instructions).not.toContain('category:')
        }
        // by its project's id too
        expect((await call(client, 'read_skill', { project: projectId, skill: 'sort-feedback' })).structuredContent!.instructions).toContain('日本語 🧪')
      })
    }
  })

  test('a member of the organisation outside the project, and a person of another organisation, find nothing', async () => {
    await withClient(await agentToken(P.stranger), async (client) => {
      for (const [name, args] of [['list_skills', { project: 'AGS' }], ['read_skill', { project: 'AGS', skill: 'review-criteria' }], ['read_skill', { project: projectId, skill: reviewId }]] as const) {
        const r = await call(client, name, args)
        expect([name, r.isError, r.structuredContent?.code]).toEqual([name, true, 'not_found'])
      }
    })
    await withClient(await agentToken(P.outsider, { orgId: B }), async (client) => {
      for (const args of [{ project: 'AGS' }, { project: projectId }, { organisation: slugA, project: 'AGS' }]) {
        expect((await call(client, 'list_skills', args)).structuredContent?.code).toBe('not_found')
      }
      expect((await call(client, 'read_skill', { project: projectId, skill: reviewId })).structuredContent?.code).toBe('not_found')
      // their own project's skills: the writing rules
      const own = await call(client, 'list_skills', { project: 'AGB' })
      expect((own.structuredContent!.project as { id: string }).id).toBe(projectB)
    })
  })

  test('a long skill page by page; a deleted skill, a document that is not a skill, a skill of another project and a made-up name are not found', async () => {
    await withClient(await agentToken(P.editor), async (client) => {
      const instructions = longBody.trim()
      const first = await call(client, 'read_skill', { project: 'AGS', skill: 'long-skill' })
      expect(first.structuredContent).toMatchObject({ id: longId, total: instructions.length, next: '100000' })
      expect((first.structuredContent!.instructions as string).length).toBe(100_000)
      expect(first.content[0]!.text).toContain('more characters: call again with cursor 100000.')
      const second = await call(client, 'read_skill', { project: 'AGS', skill: 'long-skill', cursor: '100000' })
      expect(second.structuredContent).toMatchObject({ next: null })
      expect((first.structuredContent!.instructions as string) + (second.structuredContent!.instructions as string)).toBe(instructions)
      // past the end: nothing more
      const past = await call(client, 'read_skill', { project: 'AGS', skill: 'long-skill', cursor: '999999999' })
      expect(past.structuredContent).toMatchObject({ instructions: '', next: null })

      for (const skill of [productDocId, requirementsDocId, otherSkillId, 'no-such-skill', Bun.randomUUIDv7()]) {
        const r = await call(client, 'read_skill', { project: 'AGS', skill })
        expect([skill, r.structuredContent?.code]).toEqual([skill, 'not_found'])
      }
      // the other project's skill, in its own project (the editor is a member of both)
      expect((await call(client, 'read_skill', { project: 'AGZ', skill: otherSkillId })).structuredContent).toMatchObject({ id: otherSkillId })
      // bad input never reaches the database
      for (const skill of ['Review Requirements', '../x', '']) expect((await call(client, 'read_skill', { project: 'AGS', skill })).isError).toBe(true)

      const gone = await addSkill(projectId, 'soon-gone', 'Soon gone', skillMarkdown('soon-gone', 'Deleted next', 'general', '# Gone'))
      expect((await api.call(P.editor, 'DELETE', `${org()}/spec-projects/${projectId}/skills/${gone}`)).status).toBe(204)
      expect((await call(client, 'read_skill', { project: 'AGS', skill: gone })).structuredContent?.code).toBe('not_found')
      expect((await call(client, 'read_skill', { project: 'AGS', skill: 'soon-gone' })).structuredContent?.code).toBe('not_found')
      const names = ((await call(client, 'list_skills', { project: 'AGS' })).structuredContent!.skills as Array<{ name: string }>).map((k) => k.name)
      expect(names).not.toContain('soon-gone')
    })
  })
})

// ── the turn ────────────────────────────────────────────────────────────────

describe('a question that chooses a skill, and a turn that reads skills', () => {
  test("the question names the chosen skill; the turn's start records it on the answer, then read_skill with the turn's token each skill once, in order, only in the chat's project, while the answer streams", async () => {
    const chatId = await newChat(P.editor)
    const res = await send(P.editor, chatId, 'Review the sign-in requirements', { skillId: reviewId })
    expect(res.status).toBe(202)
    const s = SentAgentChatMessage.parse(res.body)
    const named = { id: reviewId, name: 'review-criteria', title: 'Review criteria', deleted: false }
    expect(s.question.skills).toEqual([named])
    // the answer has none until the runner took its turn with the skill (turns.ts)
    expect(s.answer.skills).toBeUndefined()
    const turn = { chatId, messageId: s.messageId }
    await withClient(await agentToken(P.editor, { turn }), async (client) => {
      for (const skill of ['sort-feedback', 'review-criteria', triageId, 'requirements-writing-rules']) {
        expect((await call(client, 'read_skill', { project: 'AGS', skill })).isError).toBeUndefined()
      }
      expect(await skillIdsOf(s.messageId)).toEqual([triageId, reviewId, expect.any(String)])
      // the runner took the turn after the agent read skills: the chosen one goes first, once
      await chosenInTx(turn, reviewId)
      expect(await skillIdsOf(s.messageId)).toHaveLength(3)
      // another project is not this chat's, even one the person reads
      for (const [name, args] of [['list_skills', { project: 'AGZ' }], ['read_skill', { project: 'AGZ', skill: otherSkillId }]] as const) {
        const r = await call(client, name, args)
        expect([r.structuredContent?.code, r.content[0]!.text]).toEqual(['not_found', expect.stringContaining('is not the project of this chat')])
      }
    })
    const ids = await skillIdsOf(s.messageId)
    expect(ids[0]).toBe(reviewId)
    expect(ids[1]).toBe(triageId)
    // LRN-2: the answer used each of them once, for whoever asked
    const uses = await w.t.admin`select skill_id as skill, way, user_id as "user" from spec_skill_uses where use_id = ${s.messageId}`
    expect(uses).toHaveLength(3)
    expect(uses).toEqual(expect.arrayContaining(ids.map((skill) => ({ skill, way: 'chat', user: P.editor.userId }))) as never)
    // the question keeps the chosen one only
    expect(await skillIdsOf(s.question.id)).toEqual([reviewId])
    await answer(s.messageId)
    // once the answer ended, nothing more is recorded (the tool still answers)
    await withClient(await agentToken(P.editor, { turn }), async (client) => {
      expect((await call(client, 'read_skill', { project: 'AGS', skill: 'long-skill' })).isError).toBeUndefined()
    })
    expect(await skillIdsOf(s.messageId)).toEqual(ids)
    const got = AgentChatDetail.parse((await api.call(P.editor, 'GET', chatPath(chatId))).body)
    expect(got.messages.map((m) => (m.skills ?? []).map((k) => k.name))).toEqual([['review-criteria'], ['review-criteria', 'sort-feedback', 'requirements-writing-rules']])
    // a skill deleted since is named as deleted
    const gone = await addSkill(projectId, 'used-then-gone', 'Used then gone', skillMarkdown('used-then-gone', 'Used once', 'general', '# Used'))
    const next = SentAgentChatMessage.parse((await send(P.editor, chatId, 'Again', { skillId: gone })).body)
    await chosenInTx({ chatId, messageId: next.messageId }, gone)
    await answer(next.messageId)
    // nothing is recorded on an answer that ended
    expect(await recordInTx({ chatId, messageId: next.messageId }, reviewId)).toBe(false)
    await chosenInTx({ chatId, messageId: next.messageId }, reviewId)
    expect(await skillIdsOf(next.messageId)).toEqual([gone])
    expect((await api.call(P.editor, 'DELETE', `${org()}/spec-projects/${projectId}/skills/${gone}`)).status).toBe(204)
    const after = AgentChatDetail.parse((await api.call(P.editor, 'GET', chatPath(chatId))).body)
    expect(after.messages.at(-1)!.skills).toEqual([{ id: gone, name: 'used-then-gone', title: 'Used then gone', deleted: true }])

    // the person's export: each message's skill ids (null for none), never a skill's text
    const files: Record<string, unknown> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: P.editor.userId,
      db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: async () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: { objects: w.deps.objects },
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const exported = (files['agent-chats.json'] as Array<{ id: string; messages: Array<{ skillIds: string[] | null }> }>).find((x) => x.id === chatId)!
    expect(exported.messages.map((m) => m.skillIds)).toEqual([[reviewId], ids, [gone], [gone]])
    expect(JSON.stringify(files)).not.toContain(REVIEW_BODY)
  })

  test('a skill is read while somebody holds the chat and waits for the answer: neither ends in a deadlock, and the read counts', async () => {
    const chatId = await newChat(P.editor)
    const s = SentAgentChatMessage.parse((await send(P.editor, chatId, 'Sort what people wrote')).body)
    const turn = { chatId, messageId: s.messageId }
    await withClient(await agentToken(P.editor, { turn }), async (client) => {
      for (const [n, skill] of ['sort-feedback', 'review-criteria'].entries()) {
        const held = Promise.withResolvers<void>()
        const read = Promise.withResolvers<void>()
        // what a workflow's larger limits, a stop or the end of the answer do: the chat first, then the answer
        const other = env.db.withOrg(A, async (tx) => {
          await readChat(tx, chatId, { lock: true })
          held.resolve()
          await Promise.race([read.promise, Bun.sleep(1_500)])
          return (await lockMessageAndChat(tx, s.messageId))?.status
        })
        await Promise.race([held.promise, other])
        const got = await call(client, 'read_skill', { project: 'AGS', skill }).finally(read.resolve)
        expect([got.isError, await other]).toEqual([undefined, 'streaming'])
        expect(await skillIdsOf(s.messageId)).toHaveLength(n + 1)
      }
      const [row] = await w.t.admin<{ reads: Record<string, number> }[]>`select skill_reads as reads from spec_agent_chat_messages where id = ${s.messageId}`
      expect(Object.keys(row!.reads)).toHaveLength(2)
      // many at once, with somebody else at the same chat all the time
      const answers = await Promise.all([
        ...['sort-feedback', 'review-criteria', 'requirements-writing-rules', 'sort-feedback', 'review-criteria', 'requirements-writing-rules'].map((skill) => call(client, 'read_skill', { project: 'AGS', skill })),
        ...Array.from({ length: 6 }, () => env.db.withOrg(A, async (tx) => ({ isError: (await lockMessageAndChat(tx, s.messageId)) === null || undefined }))),
      ])
      expect(answers.map((one) => one.isError)).toEqual(Array.from({ length: 12 }, () => undefined))
      expect(await skillIdsOf(s.messageId)).toHaveLength(3)
    })
    await answer(s.messageId)
  })

  test('an answer records at most 20 skills', async () => {
    const chatId = await newChat(P.editor)
    const s = SentAgentChatMessage.parse((await send(P.editor, chatId, 'Use them all')).body)
    expect(s.answer.skills).toBeUndefined()
    const twenty = Array.from({ length: AGENT_CHAT_LIMITS.skillsPerMessage }, () => Bun.randomUUIDv7())
    await w.t.admin`update spec_agent_chat_messages set skill_ids = ${`{${twenty.join(',')}}`}::uuid[] where id = ${s.messageId}`
    await withClient(await agentToken(P.editor, { turn: { chatId, messageId: s.messageId } }), async (client) => {
      expect((await call(client, 'read_skill', { project: 'AGS', skill: 'review-criteria' })).isError).toBeUndefined()
    })
    expect(await skillIdsOf(s.messageId)).toEqual(twenty)
    // a chosen skill recorded at the cap goes first, and the last one read gives way
    await chosenInTx({ chatId, messageId: s.messageId }, reviewId)
    expect(await skillIdsOf(s.messageId)).toEqual([reviewId, ...twenty.slice(0, -1)])
    await chosenInTx({ chatId, messageId: s.messageId }, twenty[5]!)
    expect(await skillIdsOf(s.messageId)).toEqual([twenty[5], reviewId, ...twenty.slice(0, 5), ...twenty.slice(6, -1)])
    // the database refuses a 21st however it is written
    let refused = false
    try {
      await w.t.admin`update spec_agent_chat_messages set skill_ids = skill_ids || ${reviewId}::uuid where id = ${s.messageId}`
    } catch {
      refused = true
    }
    expect(refused).toBe(true)
    await answer(s.messageId)
  })

  test('a viewer chooses a skill too; a skill of another project or organisation, a document that is not a skill, a deleted or made-up one: 404 skill_not_found, nothing stored', async () => {
    const viewerChat = await newChat(P.viewer)
    const v = await send(P.viewer, viewerChat, 'Triage this', { skillId: triageId })
    expect(v.status).toBe(202)
    await answer(v.body.messageId)

    const chatId = await newChat(P.editor)
    const gone = await addSkill(projectId, 'deleted-skill', 'Deleted skill', skillMarkdown('deleted-skill', 'Gone', 'general', '# Gone'))
    expect((await api.call(P.editor, 'DELETE', `${org()}/spec-projects/${projectId}/skills/${gone}`)).status).toBe(204)
    const globexSkill = ((await w.t.admin`select id from spec_documents where org_id = ${B} and kind = 'skill' limit 1`) as Array<{ id: string }>)[0]!.id
    for (const skillId of [otherSkillId, globexSkill, productDocId, requirementsDocId, gone, Bun.randomUUIDv7()]) {
      const res = await send(P.editor, chatId, 'Use this skill', { skillId })
      expect([skillId, ...errorOf(res)]).toEqual([skillId, 404, 'not_found', 'skill_not_found'])
    }
    expect(await messageCount(chatId)).toBe(0)
    // the body's own checks
    expect((await send(P.editor, chatId, 'Use this skill', { skillId: 'review-criteria' })).status).toBe(400)
    const withAnswers = await api.call(P.editor, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: Bun.randomUUIDv7(), skipped: true }, skillId: reviewId })
    expect(withAnswers.status).toBe(400)
    expect(await messageCount(chatId)).toBe(0)
    // another person's chat stays theirs, skill or not
    expect((await send(P.admin, chatId, 'Mine?', { skillId: reviewId })).status).toBe(404)
  })
})

// ── the last review of a document ───────────────────────────────────────────

describe('RVW-2: when an agent last reviewed a document', () => {
  const reviewedAt = async (id = requirementsDocId) => ((await w.t.admin`select reviewed_at as at from spec_documents where id = ${id}`) as Array<{ at: Date | null }>)[0]!.at
  const activity = async () =>
    (await w.t.admin`select actor_user_id as who, source, event_type as type, data from spec_activity where verb = 'specs.document.reviewed' and object_id = ${requirementsDocId} order by id`) as Array<Record<string, unknown>>
  const builtin = async (source: string) => ((await w.t.admin`select id from spec_documents where project_id = ${projectId} and skill_source = ${source} and deleted_at is null`) as Array<{ id: string }>)[0]!.id
  const onDocument = { context: { kind: 'document', documentId: '' } }
  const ask = async (extra: Record<string, unknown>, chatId?: string) => {
    w.clock.now += 1000
    const chat = chatId ?? (await newChat(P.editor))
    const sent = await send(P.editor, chat, 'Review this page', extra)
    if (sent.status !== 202) throw new Error(sent.text)
    return { chatId: chat, messageId: sent.body.messageId as string }
  }

  test('a review that went to its end is noted, whether the person chose the skill or the agent read it; another skill, another place, a stopped answer and one that asks are none', async () => {
    onDocument.context.documentId = requirementsDocId
    const review = await builtin('builtin/review-requirements')
    // no review: another skill; no document; a stopped answer; one that failed
    await answer((await ask({ ...onDocument, skillId: reviewId })).messageId)
    await answer((await ask({ skillId: review })).messageId)
    for (const status of ['canceled', 'failed'] as const) expect(await finishTurn(env, { orgId: A, messageId: (await ask({ ...onDocument, skillId: review })).messageId, status })).not.toBeNull()
    const asks = await ask({ ...onDocument, skillId: review })
    await w.t.admin`update spec_agent_chat_messages set questions = ${JSON.stringify([{ id: 'q1', kind: 'text', text: 'Which page?' }])}::text::jsonb where id = ${asks.messageId}`
    await answer(asks.messageId)
    expect([await reviewedAt(), await activity()]).toEqual([null, []])

    // the person chose it
    const chosen = await ask({ ...onDocument, skillId: review })
    await answer(chosen.messageId)
    const first = await reviewedAt()
    expect(first?.getTime()).toBe(w.clock.now)
    expect(await activity()).toEqual([{ who: P.editor.userId, source: 'agent', type: 'comment.changed', data: { project_id: projectId, open_findings: 0 } }])
    // what is said after it is none
    await answer((await ask({ ...onDocument }, chosen.chatId)).messageId)
    expect(await reviewedAt()).toEqual(first)

    // the agent read it by itself; and the list of comments says when
    const read = await ask({ ...onDocument })
    expect(await recordInTx(read, await builtin('builtin/review-design'))).toBeTruthy()
    await answer(read.messageId)
    expect((await reviewedAt())?.getTime()).toBe(w.clock.now)
    const list = await api.call(P.viewer, 'GET', `${org()}/documents/${requirementsDocId}/comment-threads`)
    expect([list.status, list.body.items, list.body.reviewedAt]).toEqual([200, [], new Date(w.clock.now).toISOString()])
    expect((await api.call(P.viewer, 'GET', `${org()}/documents/${productDocId}/comment-threads`)).body.reviewedAt).toBeNull()
  })
})

// ── the kill switch ─────────────────────────────────────────────────────────

describe('the kill switch specs.agent_chat_skills', () => {
  test('the tools answer feature_disabled; a question that chooses a skill 403; one without still goes', async () => {
    const chatId = await newChat(P.editor)
    await setFlag('specs.agent_chat_skills', false)
    try {
      await withClient(await agentToken(P.editor), async (client) => {
        for (const [name, args] of [['list_skills', { project: 'AGS' }], ['read_skill', { project: 'AGS', skill: 'review-criteria' }]] as const) {
          const r = await call(client, name, args)
          expect([name, r.structuredContent?.code]).toEqual([name, 'feature_disabled'])
        }
      })
      expect(errorOf(await send(P.editor, chatId, 'Review it', { skillId: reviewId }))).toEqual([403, 'feature_disabled', 'specs.agent_chat_skills'])
      expect(await messageCount(chatId)).toBe(0)
      const plain = await send(P.editor, chatId, 'Review it')
      expect(plain.status).toBe(202)
      await answer(plain.body.messageId)
    } finally {
      await setFlag('specs.agent_chat_skills', true)
    }
    await withClient(await agentToken(P.editor), async (client) => {
      expect((await call(client, 'list_skills', { project: 'AGS' })).isError).toBeUndefined()
    })
  })
})
