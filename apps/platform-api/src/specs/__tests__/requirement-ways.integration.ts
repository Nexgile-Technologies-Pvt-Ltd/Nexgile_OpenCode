/**
 * DPH-4 on PostgreSQL: every way in which an agent's words become the requirements of a page (`REQUIREMENT_WAYS`), each asked for as a person
 * asks for it, through the API, the jobs and the agent's tools, with a script in the agent's place.
 *
 * While `specs.full_depth` is on, on each way the agent has the team's rules for requirements with their part "In full depth" and the
 * project's list of cases, before it can write a requirement: in its message, or the tool that writes refuses until it read them. The
 * project of these tests has a rule and a case of its own and took one of ours off its list, so a copy of ours somewhere would show. Off:
 * nothing of either is anywhere, and a page of a feature needs no rules, as before.
 *
 * That the list of ways has every tool and every job in it is tested in requirement-ways.test.ts. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { checkSpecAgentChatRequest, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { treeOfDraft } from '@nexgile/spec-model/product-tree'
import { FULL_DEPTH_HEADING } from '@nexgile/spec-model/skills/full-depth'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { depthAgent } from '../../../test/helpers/scripted-depth.ts'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { scriptedJobs, type ScriptedJobs } from '../../../test/helpers/scripted-jobs.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { agentChatEnvOf, configureAgentChat } from '../agent-chat/env.ts'
import type { AgentChatEnv } from '../agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../agent-chat/turns.ts'
import { registerDocumentJobKinds } from '../agent-jobs/document-kinds.ts'
import { agentJobsEnv, configureAgentJobs } from '../agent-jobs/service.ts'
import { applyServerChange } from '../collab/index.ts'
import { startDepthChecks } from '../depth/check-env.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { MEETINGS_FINISHED_SUBSCRIBER, MEETINGS_READ_SUBSCRIBER, startMeetings } from '../meetings/env.ts'
import { createProjectDoc } from '../project-docs.ts'
import { recoveryWorkEnv } from '../recovery/routes.ts'
import { insertAreas, insertRun, readRun, writePlanned, writeRun } from '../recovery/store.ts'
import { TREE_LIMITS } from '../recovery/tree-service.ts'
import { writeTree } from '../recovery/tree-store.ts'
import { workRun } from '../recovery/work.ts'
import { putProjectCases, readCaseList } from '../requirement-cases/list.ts'
import { REQUIREMENT_WAYS, type RequirementWayName } from '../requirement-ways.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-ways'
const RULES = 'requirements-writing-rules'
/** What only this project says: a rule of its own under ours, and a case of its own in its list. */
const HOUSE_RULE = 'Every amount names its currency, as in EUR 12.50.'
const OWN_CASE = 'Works without a network'
const TAKEN_OFF = 'taken_back'
const TAKEN_OFF_ASKS = 'Can it be undone, by whom, and until when?'
const REQUIREMENTS = '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Redeem a voucher\n\n**User Story:** As a customer, I want to redeem a voucher, so that I pay less.\n\n#### Acceptance Criteria\n\n1. WHEN a customer enters a voucher THE SYSTEM SHALL take it off the price.\n'

let w: OrgsWorld
let jobs: ScriptedJobs
let runner: FakeRunnerCalls
let sctx: SpecsContext
let A = ''
let projectId = ''
let specId = ''
let requirementsId = ''
let featureId = ''
let connectionId = ''
let repository = ''
let on = true
const P = {} as Record<'owner' | 'editor', Person>

/** What a script in the agent's place does with an answer of the chat or of a long run. */
type Play = (req: SpecAgentChatRequest) => Promise<void>
let play: Play = async () => undefined
const answers: SpecAgentChatRequest[] = []
const wrong: string[] = []

const flip = async (value: boolean) => {
  on = value
  await changeFlag(w.t.db, FULL_DEPTH_FLAG, () => ({ enabled: true, allowOrgs: value ? [A] : [], denyOrgs: value ? [] : [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DPH-4 test' })
  await w.deps.flags.refresh()
}
const enabled = (key: string) => key !== FULL_DEPTH_FLAG || on
const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'ways')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  await shareAiConnection(w, P.owner, A)
  await flip(true)
  jobs = await scriptedJobs(w, (deps) => {
    registerDocumentJobKinds()
    const stops = [startDepthChecks(deps), startMeetings(deps)]
    return () => stops.forEach((stop) => stop())
  }, { subscribers: [MEETINGS_FINISHED_SUBSCRIBER, MEETINGS_READ_SUBSCRIBER] })
  configureAgentJobs({ ...agentJobsEnv(), flagEnabled: enabled })

  const now = new Date(w.clock.now)
  const [installation, repositoryId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  repository = `acme-${Date.now().toString(36)}/shop`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repositoryId}, ${A}, ${installation}, 'github', ${repository}, ${repository}, 'main', true, ${`https://github.test/${repository}`}, ${`https://github.test/${repository}.git`}, ${now}, ${now})`
  await inOrg(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: 'Vouchers', key: 'WAYS', description: '', visibility: 'private' })
    projectId = project.id
    await putMember(tx, sctx, by(), projectId, P.editor.userId, 'editor')
    connectionId = (await connectRepository(tx, sctx, by(), projectId, { gitRepositoryId: repositoryId })).id
    const made = await createSpec(tx, sctx, by(), projectId, { name: 'Vouchers', type: 'feature', markdown: { requirements: REQUIREMENTS } })
    specId = made.spec.id
    requirementsId = made.documents.find((d) => d.kind === 'requirements')!.id
    featureId = (await createProjectDoc(tx, sctx, by(), projectId, { kind: 'feature', name: 'vouchers', title: 'Redeem vouchers' })).id
    const { version, cases } = await readCaseList(tx, projectId, true)
    const own = { id: crypto.randomUUID(), on: true, name: OWN_CASE, question: 'What does a person see when the network is gone?' }
    await putProjectCases(tx, sctx, by(), projectId, { version, cases: [own, ...cases.map((one) => ({ id: one.id, on: one.id !== TAKEN_OFF }))] })
  })
  const [rules] = (await w.t.admin`select id, markdown from spec_documents where project_id = ${projectId} and name = ${RULES}`) as Array<{ id: string; markdown: string }>
  await applyServerChange(A, rules!.id, { kind: 'api', actorUserId: P.owner.userId, ref: 'dph-4-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${rules!.markdown.trimEnd()}\n\n## Our own rules\n\n${HOUSE_RULE}\n`, kind, 'dph-4-test'))
  while (!((await w.t.admin`select markdown from spec_documents where id = ${rules!.id}`) as Array<{ markdown: string }>)[0]!.markdown.includes(HOUSE_RULE)) await Bun.sleep(20)

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codebaseIndex:status', () => [{ repository, state: 'ready', fileCount: 1, fileTotal: 1, commit: 'c'.repeat(40) }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = checkSpecAgentChatRequest(args[1])
    answers.push(req)
    void play(req)
      .catch((err) => void wrong.push((err as Error).message))
      .then(() => runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: 1, kind: 'done', text: 'Here it is.', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001, model: 'fake-model', toolCalls: 1 }, toolsUnreachable: !req.mcp }]))
    return { sessionId: `session-${answers.length}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  runner.onCall('specs:agentChatCancel', () => ({ stopped: false }))
  const deps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      createAgentWorkspace: async () => ({ id: await agentWorkspace() }) as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>,
      setAgentWorkspaceRepositories: async (_org, _ws, ids) => ({ added: [...ids], removed: [] }),
    },
    toolFlag: enabled,
    mcpUrl: 'http://runner-reachable.test:4100/mcp',
    flushMs: 20,
    statusPollMs: 50,
    flagPollMs: 50,
    busyRetryMs: 20,
    graceMs: 30_000,
  }
  const live = agentChatTurns(deps)
  const env: AgentChatEnv = {
    ...agentChatEnvOf(w.deps),
    config: { ...w.config.specsAgent, orgDailyCostUsd: 1000, chatTurnsPerPersonPerDay: 1000 },
    now: () => w.clock.now,
    flagEnabled: enabled,
    startTurn: (t) => live.start(env, t),
    stopTurn: (t) => live.stop(env, t),
  }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  await jobs?.close()
  await w?.close()
}, 60_000)

beforeEach(async () => {
  await jobs.reset()
  await w.t.admin`update user_sessions set last_seen_at = ${new Date(w.clock.now)}`
  jobs.requests.length = 0
  answers.length = 0
  wrong.length = 0
  play = async () => undefined
})

async function agentWorkspace(): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${id}, ${A}, ${`Agent ${id.slice(-8)}`}, ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  return id
}

type Called = { isError?: boolean; structuredContent?: { code?: string; details?: { skills?: Array<{ name: string }> }; instructions?: string }; content?: Array<{ text?: string }> }
async function toolCall(req: SpecAgentChatRequest, name: string, args: Record<string, unknown>): Promise<Called> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${req.mcp!.token}` } } }))
  try {
    return (await client.callTool({ name, arguments: args })) as Called
  } finally {
    await client.close()
  }
}
const problemOf = (call: Called) => (call.isError ? (call.structuredContent?.code ?? call.content?.[0]?.text ?? 'refused') : null)

/** What an agent was given on a way, and what happened when it wrote: before it read anything, and after. */
interface Seen {
  /** Every message that a model may get, whichever session it has. */
  prompts: string[]
  writes: Array<{ first: string | null; toRead: string[]; read: string; then: string | null }>
}

async function until<T>(read: () => Promise<T | null | undefined>, what: string): Promise<T> {
  for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(20)) {
    const value = await read()
    if (value) return value
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** The agent writes at once, reads what it is told to read, and writes again. */
async function writeOnce(req: SpecAgentChatRequest, tool: string, args: Record<string, unknown>): Promise<Seen['writes'][number]> {
  const first = await toolCall(req, tool, args)
  const toRead = problemOf(first) === 'rules_not_read' ? first.structuredContent!.details!.skills!.map((s) => s.name) : []
  let read = ''
  for (const skill of toRead) read += (await toolCall(req, 'read_skill', { project: 'WAYS', skill })).structuredContent?.instructions ?? ''
  return { first: problemOf(first), toRead, read, then: toRead.length > 0 ? problemOf(await toolCall(req, tool, args)) : null }
}

let titles = 0
const newSpec = () => ({ type: 'spec', title: `Give vouchers ${++titles}`, summary: 'A new page', specType: 'feature', markdown: REQUIREMENTS })
const newFeature = (title = `Doing vouchers ${++titles}`) => ({ type: 'feature', title, summary: 'A new page', markdown: '## Overview\n\nPeople redeem vouchers.\n' })
const onPage = (document: string, exact: string) => ({ document, kind: 'insert', quote: { exact }, text: ' at once', note: 'Firmer' })

interface Question {
  context?: string
  text?: string
  attached?: true
  task?: string
}
/** A question of a person in the chat, and an agent that makes these calls. */
async function asked(question: Question, writes: ReadonlyArray<[tool: string, args: Record<string, unknown>]>, inChat?: string): Promise<Seen & { chatId: string; messageId: string }> {
  const seen: Seen['writes'] = []
  play = async (req) => {
    for (const [tool, args] of writes) seen.push(await writeOnce(req, tool, args))
  }
  let chatId = inChat ?? ''
  if (!chatId) {
    const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/agent-chats`, {})
    expect([made.status, made.body?.error ?? null]).toEqual([201, null])
    chatId = made.body.chat.id as string
  }
  const files: string[] = []
  if (question.attached) {
    files.push(Bun.randomUUIDv7())
    await w.t.admin`
      insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, name, content_type, size_bytes, sha256, status, text, ready_at)
      values (${files[0]}, ${A}, ${chatId}, ${P.editor.userId}, 'vouchers.md', 'text/markdown', 2048, ${'a'.repeat(64)}, 'ready', 'A voucher is worth EUR 5.', now())`
  }
  const sent = await w.call(P.editor, 'POST', `${org()}/agent-chats/${chatId}/messages`, {
    text: question.text ?? 'Write the requirements for vouchers.',
    ...(question.task ? { task: question.task } : {}),
    ...(question.context ? { context: { kind: 'document', documentId: question.context } } : {}),
    ...(files.length > 0 ? { attachmentIds: files } : {}),
  })
  expect([sent.status, sent.body?.error ?? null]).toEqual([202, null])
  const { messageId } = sent.body as { messageId: string }
  await until(async () => ((await w.t.admin`select status from spec_agent_chat_messages where id = ${messageId} and status <> 'streaming'`) as unknown[])[0], 'the end of the answer')
  expect(wrong).toEqual([])
  const req = answers.find((one) => one.messageId === messageId)!
  return { chatId, messageId, prompts: [req.prompt, req.followUp, req.promptWithoutTools], writes: seen }
}

async function job(kind: 'draft' | 'refine'): Promise<Seen> {
  jobs.script = () => 'Nothing to change.'
  const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/agent-jobs`, { kind, target: 'requirements', specId, instruction: 'Write what is missing.' })
  expect([made.status, made.body?.error ?? null]).toEqual([202, null])
  await jobs.settle()
  expect(jobs.requests).toHaveLength(1)
  return { prompts: jobs.requests.map((r) => r.prompt), writes: [] }
}

/** A long run over one place, as an area of the code or as a branch of the tree that a person approved, until its first answer ended. */
async function run(way: 'area' | 'branch'): Promise<Seen> {
  const seen: Seen['writes'] = []
  play = async (req) => {
    if (!req.reads?.places.length || seen.length > 0) return
    seen.push(await writeOnce(req, 'propose_document', newFeature(way === 'branch' ? 'Redeem gift cards' : undefined)))
  }
  const runId = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  // a project has one run at a time
  await w.t.admin`update recovery_runs set state = 'stopped', pause = null, ended_at = now() where ended_at is null`
  await inOrg(async (tx) => {
    await insertRun(tx, { id: runId, projectId, filesPerArea: 100, withCovered: true, withTests: false, withUnused: false, repositoryIds: null, budgetUsd: null, createdAt: at, createdBy: P.owner.userId })
    if (way === 'area') await insertAreas(tx, { id: runId, projectId }, [{ id: Bun.randomUUIDv7(), position: 1, repositoryId: connectionId, repositoryName: repository, name: 'src/vouchers/', paths: [{ path: 'src/vouchers/', files: 50 }], files: 50, state: 'waiting', reason: null, commitSha: 'a'.repeat(40) }], at)
    await writePlanned(tx, runId, way === 'area' ? [] : [{ id: connectionId, fullName: repository, commitSha: 'a'.repeat(40), files: 1, planned: 1, leftOut: [], truncated: false, error: null }], at)
    await writeRun(tx, { ...(await readRun(tx, runId))!, state: 'planned' }, at)
    if (way === 'branch') {
      const draft = { code: 'GIFT', name: 'Redeem gift cards', sentence: 'People redeem gift cards.', places: [{ repositoryId: connectionId, repository, path: 'src/gifts/', files: 20 }], files: 20, documentId: null }
      await writeTree(tx, { id: runId, projectId }, { features: treeOfDraft([draft], { newId: () => Bun.randomUUIDv7(), limits: TREE_LIMITS }), read: [], leftOut: [], shared: [] }, at)
    }
  })
  const path = `${org()}/spec-projects/${projectId}/recovery-runs/${runId}`
  if (way === 'branch') {
    await w.t.admin`update recovery_runs set way = 'tree', with_sources = true, read_at = ${at}, budget_usd = 100 where id = ${runId}`
    const approved = await w.call(P.owner, 'POST', `${path}/tree/approval`, { version: 1 })
    expect([approved.status, approved.body?.error ?? null]).toEqual([200, null])
  } else {
    await w.t.admin`update recovery_runs set budget_usd = 100 where id = ${runId}`
    const started = await w.call(P.owner, 'POST', `${path}/start`, {})
    expect([started.status, started.body?.error ?? null]).toEqual([200, null])
  }
  const env = { ...recoveryWorkEnv(w.deps), config: { orgDailyCostUsd: 1000, areaMaxCostUsd: 5 }, flagEnabled: enabled }
  await workRun(env, A, runId)
  await until(async () => seen.length > 0 || wrong.length > 0 || null, `the answer of the ${way}`)
  await agentChatTurnsIdle()
  expect(wrong).toEqual([])
  // (without the tools such an answer may only say that it cannot write)
  return { prompts: [answers[0]!.prompt, answers[0]!.followUp], writes: seen }
}

const WAYS: Record<RequirementWayName, () => Promise<Seen>> = {
  chat: () => asked({}, [['propose_document', newSpec()]]),
  chat_about_page: () => asked({ context: requirementsId }, [['suggest_spec_change', onPage(requirementsId, 'take it off the price')]]),
  new_change: async () => {
    const page = newSpec()
    // the card has no text yet, so nothing is asked of it
    const card = await asked({ task: 'new_change', text: 'People may give a voucher to a friend.' }, [['propose_document', { ...page, markdown: '', change: { why: 'No page is about it.' } }]])
    expect(card.writes.map((x) => x.first)).toEqual([null])
    const agreed = await w.call(P.editor, 'POST', `${org()}/agent-chats/${card.chatId}/messages/${card.messageId}/apply`, { proposalId: 'p1' })
    expect([agreed.status, agreed.body?.error ?? null]).toEqual([200, null])
    const { id } = agreed.body.proposal.applied.created as { id: string }
    return asked({ task: 'new_change', text: 'Yes. Please write the first draft.', context: id }, [['suggest_spec_change', { document: id, kind: 'insert', quote: { exact: page.title }, text: ' now', note: 'Firmer' }]], card.chatId)
  },
  file: () => asked({ attached: true, text: 'Write the requirements from this file.' }, [['propose_document', newSpec()]]),
  draft: () => job('draft'),
  refine: () => job('refine'),
  run_area: () => run('area'),
  run_branch: () => run('branch'),
  meeting: async () => {
    const said = 'Above fifty euros a second person says yes to a voucher.'
    const file = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'vouchers.vtt', createdBy: P.editor.userId, contentType: 'text/vtt', chunks: [{ path: ['00:01:10 Eddie'], text: said }] })
    // one agent reads the meeting, and the next one goes through the cases of what it decided
    const isNext = (prompt: string) => prompt.startsWith('# Specs agent job: what else does each decision need?')
    jobs.script = (prompt) => `\`\`\`json\n${JSON.stringify(isNext(prompt) ? { decisions: [{ decision: 'D1', criteria: [], questions: [] }] } : { points: [{ what: 'add', page: 'P1', at: null, text: 'WHEN a voucher is worth more than fifty euros THE SYSTEM SHALL ask a second person', short: 'a second person', quote: said }], back: [] })}\n\`\`\``
    const started = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/meetings/${file}/read`, {})
    expect([started.status, started.body?.error ?? null]).toEqual([200, null])
    await jobs.settle()
    return { prompts: jobs.requests.map((r) => r.prompt).filter(isNext), writes: [] }
  },
  depth_check: async () => {
    jobs.script = (prompt) => depthAgent()(prompt)
    const started = await w.call(P.editor, 'POST', `${org()}/spec-documents/${requirementsId}/depth-check`, {})
    expect([started.status, started.body?.error ?? null]).toEqual([200, null])
    await jobs.settle()
    return { prompts: jobs.requests.map((r) => r.prompt).filter((x) => /is each requirement complete|close the gaps/.test(x.split('\n', 1)[0]!)), writes: [] }
  },
}
const names = Object.keys(REQUIREMENT_WAYS) as RequirementWayName[]

/** The skill that a run works by, in the message that starts its answer. */
const withSkill = (text: string): boolean => text.includes('<skill name="reverse-engineering"')
/**
 * The team's rules as a model reads them in full depth: ours with their part, the team's own, and the list of now. A run has the skill Reverse
 * engineering too, whose own part for full depth has to be in the message, however long the skill is.
 */
function expectTheRules(text: string): void {
  expect(text.split(FULL_DEPTH_HEADING)).toHaveLength(withSkill(text) ? 3 : 2)
  if (withSkill(text)) expect(text).toContain('Each requirement has a story and criteria.')
  expect(text).toContain('Eight to fifteen criteria are usual')
  expect(text).toContain(HOUSE_RULE)
  expect(text.split("## This project's list of cases")).toHaveLength(2)
  expect(text).toContain(OWN_CASE)
  expect(text).not.toContain(`\`${TAKEN_OFF}\``)
}
const NOTHING_OF_IT = [FULL_DEPTH_HEADING, "This project's list of cases", OWN_CASE]

describe('in full depth', () => {
  beforeAll(() => flip(true))

  test.each(names)('%s: the rules with the list reach the agent before it writes', async (name) => {
    const { prompts, writes } = await WAYS[name]()
    expect(prompts.length).toBeGreaterThan(0)
    const { rules } = REQUIREMENT_WAYS[name]
    if (rules === 'own_words') {
      for (const prompt of prompts.filter((x) => !x.includes('close the gaps'))) expect(prompt).toContain('What does a person see when the network is gone?')
      for (const prompt of prompts) for (const words of [`- ${TAKEN_OFF}: `, TAKEN_OFF_ASKS]) expect(prompt).not.toContain(words)
      return
    }
    if (rules === 'in_prompt') {
      for (const prompt of prompts) expectTheRules(prompt)
      expect(prompts.some(withSkill)).toBe(name === 'run_area' || name === 'run_branch')
      // so nothing has to be read once more
      for (const write of writes) expect(write).toEqual({ first: null, toRead: [], read: '', then: null })
      return
    }
    for (const prompt of prompts.slice(0, 2)) for (const words of [FULL_DEPTH_HEADING, OWN_CASE]) expect(prompt).not.toContain(words)
    expect(writes.length).toBeGreaterThan(0)
    for (const write of writes) {
      expect(write).toMatchObject({ first: 'rules_not_read', toRead: [RULES], then: null })
      expectTheRules(write.read)
    }
  })

  test('the page of a feature, new or there, and a sentence of it: refused until the rules were read, once in an answer', async () => {
    const { prompts, writes } = await asked({ text: 'Describe the vouchers.' }, [['propose_document', newFeature()], ['propose_document', newFeature()], ['suggest_spec_change', onPage(featureId, 'Redeem vouchers')]])
    expect(prompts[0]).toContain('the page of a feature')
    expect(writes.map((x) => [x.first, x.toRead, x.then])).toEqual([['rules_not_read', [RULES], null], [null, [], null], [null, [], null]])
    // a question about its page has them in the message
    const open = await asked({ context: featureId, text: 'Say it more firmly.' }, [['suggest_spec_change', onPage(featureId, 'Redeem vouchers')]])
    for (const prompt of open.prompts) expectTheRules(prompt)
    expect(open.writes.map((x) => x.first)).toEqual([null])
  })
})

describe('while the switch is off', () => {
  beforeAll(() => flip(false))
  afterAll(() => flip(true))

  // (the second agent, the tree with its branches and the cases of a decision are there with the switch only)
  test.each(names.filter((name) => !['depth_check', 'run_branch', 'meeting'].includes(name)))('%s: nothing of it is anywhere', async (name) => {
    const { prompts, writes } = await WAYS[name]()
    for (const text of [...prompts, ...writes.map((x) => x.read)]) for (const words of NOTHING_OF_IT) expect(text).not.toContain(words)
    const { rules } = REQUIREMENT_WAYS[name]
    // the team's own rule stays where it was before: at requirements, and not at the page of a feature, which a run writes
    if (rules === 'held') expect(writes).toMatchObject([{ first: 'rules_not_read', read: expect.stringContaining(HOUSE_RULE) }])
    else for (const prompt of prompts) expect(prompt.includes(HOUSE_RULE)).toBe(!name.startsWith('run_'))
    if (name.startsWith('run_')) expect(writes).toEqual([{ first: null, toRead: [], read: '', then: null }])
  })

  test('the page of a feature needs no rules, as before', async () => {
    const { prompts, writes } = await asked({ context: featureId, text: 'Describe the vouchers.' }, [['propose_document', newFeature()], ['suggest_spec_change', onPage(featureId, 'Redeem vouchers')]])
    for (const prompt of prompts) expect(prompt).not.toContain('<skill name="requirements-writing-rules"')
    expect(prompts[0]).not.toContain('the page of a feature)')
    expect(writes.map((x) => x.first)).toEqual([null, null])
  })
})
