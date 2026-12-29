/**
 * TRC-8 against PostgreSQL, through the Specs MCP server: a map of a long file, so that no chapter that matters is skipped.
 *
 * - **Outline**: a manual of 30 chapters, a text without headings, 2,000 headings, headings that skip a level; one section read by
 *   its id; an id from before the file was read anew.
 * - **Search**: two passages of a file, and how many more match in which sections.
 * - **What was read**: an answer of the chat keeps which chapters it read of a long file, by what the tools handed out.
 * - **Sentences**: an agent job writes one for each chapter, once, and they go with the text they are about.
 * - **Rights**: whoever may read the file; another organisation gets the answer of any other file.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { agentChatEnvOf } from '../../../specs/agent-chat/env.ts'
import { finishTurn } from '../../../specs/agent-chat/service.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../../specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../../specs/agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB } from '../../../specs/agent-jobs/service.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { replaceChunks } from '../../ingest.ts'
import { refuseForSecret } from '../../refuse.ts'

setDefaultTimeout(60_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

const ENGINE_WS = 'engine-ws-1'
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let flags: FlagService
let runners: RunnerServices
let runner: FakeRunnerCalls
let queue: JobQueue
const flagRows = staticFlagSource()
const registry = new JobRegistry()
let A = ''
let project = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
/** What the agent was asked by jobs, and what it answers. */
const requests: SpecAgentJobRequest[] = []
let reply: (req: SpecAgentJobRequest) => string = () => ''

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  c = await twoOrgs(w, 'outl')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { flags } })
  await ensureInternalAgentClient(w.t.db)
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await inA(async (tx) => {
    const p = await createProject(tx, sctx, owner, { name: 'Manuals', key: 'OUTL', description: 'TRC-8', visibility: 'private' })
    await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
    await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
    return p.id
  })

  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `session-${requests.length}`
    const result: SpecAgentJobResult = { jobId: req.jobId, sessionId, ok: true, reply: reply(req), usage: { model: 'deepseek-chat', inputTokens: 1200, outputTokens: 800, costUsd: 0.0123 } }
    queueMicrotask(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]))
    return { sessionId }
  })
  runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxRunning: 200, maxWorkspaces: 200 } },
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: w.deps.auditSink,
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: new FakeRunnerProvider(),
    inProcess: false,
  })
  configureAgentJobs({ ...agentJobsEnvOf(app.deps), flagEnabled: (flag, who) => flags.isEnabled(flag, who), runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 })
  registerAgentJobJobs(registry)
  queue = createJobQueue(w.t.db)
  await shareAiConnection(w, P.owner, A)
}, 120_000)

afterAll(async () => {
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await runners?.close()
  await flags?.stop()
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  await w?.close()
  // no name, heading or sentence of a file in a log line
  for (const text of ['Manual of the shop', 'Chapter 7', 'restocking fee', 'about chapter']) expect(logs.includes(text), text).toBe(false)
}, 60_000)

beforeEach(async () => {
  w.clock.now += 3_601_000
  flagRows.rows.clear()
  await flags.refresh()
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
const write = (fileId: string, version: number, markdown: string) =>
  inA(async (tx) => {
    await tx.named('test.version')`update knowledge_files set current_version = ${version} where id = ${fileId} and org_id = ${tx.orgId}`
    await replaceChunks(tx, { fileId, version, projectId: project, chunks: chunkMarkdown(markdown) })
  })
async function add(name: string, text: string): Promise<string> {
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name, createdBy: P.owner.userId, chunks: [], versions: [{ version: 1 }, { version: 2 }] })
  await write(id, 1, text)
  return id
}

async function connect<T>(token: string, fn: (call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>, client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await fn(async (name, args) => (await client.callTool({ name, arguments: args })) as ToolResult, client)
  } finally {
    await client.close()
  }
}
/** A person's own app. */
async function as<T>(who: Person, fn: Parameters<typeof connect<T>>[1]): Promise<T> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  return connect(grant.accessToken, fn)
}
/** An answer of a person's chat that streams. */
async function inTurn<T>(who: Person, fn: Parameters<typeof connect<T>>[1]): Promise<{ out: T; chatId: string; messageId: string }> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${project}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: project, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return { out: await connect(issued.accessToken, fn), chatId, messageId }
}
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')

const words = (n: number, seed: string) => Array.from({ length: n }, (_, i) => `The ${seed} desk writes down item ${i} of its day and signs the list.`).join(' ')
/** 30 chapters, about 4,500 characters each; those of `rule` begin with something about the restocking fee. */
const manual = (rule: readonly number[]) =>
  `# Manual of the shop\n\n${Array.from({ length: 30 }, (_, i) => i + 1)
    .map((n) => `## Chapter ${n}: Desk ${n}\n\n${rule.includes(n) ? `At desk ${n} the restocking fee is ${n} euros.\n\n` : ''}${words(30, `desk${n}`)}\n\n${words(30, `back${n}`)}`)
    .join('\n\n')}\n`
const TEN = [2, 5, 8, 11, 14, 17, 20, 23, 26, 29]

describe('the outline', () => {
  test('a manual of 30 chapters: each with level and length, and read by its id; people who may read it only', async () => {
    const id = await add('Manual.md', manual(TEN))
    await as(P.viewer, async (call) => {
      const answer = await call('read_knowledge_outline', { fileId: id })
      expect(codeOf(answer)).toBeNull()
      const { entries, chars, next, version } = answer.structuredContent
      expect([entries.length, next, version]).toEqual([31, null, 1])
      expect(chars).toBeGreaterThan(100_000)
      expect(entries[0]).toMatchObject({ title: 'Manual of the shop', level: 1, page: null })
      expect(entries.slice(1).map((e: { title: string; level: number }) => [e.title, e.level])).toEqual(Array.from({ length: 30 }, (_, i) => [`Chapter ${i + 1}: Desk ${i + 1}`, 2]))
      const seventh = entries[7]
      expect(textOf(answer)).toContain(`  - Chapter 7: Desk 7 (section ${seventh.section}, ${Math.round(seventh.chars / 1000)}k characters)`)

      const read = await call('read_knowledge_file', { fileId: id, section: seventh.section })
      expect(read.structuredContent.text).toStartWith('# Manual of the shop\n\n## Chapter 7: Desk 7\n\nThe desk7 desk writes')
      expect(read.structuredContent.text).not.toContain('Chapter 8')
      expect(Math.abs(read.structuredContent.total - seventh.chars)).toBeLessThan(200)
      // the first page of the whole file says that there is an outline
      expect(textOf(await call('read_knowledge_file', { fileId: id }))).toContain('read_knowledge_outline lists its chapters.')
      // under a chapter there is nothing more
      expect([(await call('read_knowledge_outline', { fileId: id, section: seventh.section })).structuredContent.entries, codeOf(await call('read_knowledge_outline', { fileId: id, section: 'Chapter 7' }))]).toEqual([[], 'invalid_input'])
      // parts that the file does not have
      expect(textOf(await call('read_knowledge_file', { fileId: id, section: `${seventh.section.split(':')[0]}:9000-9001` }))).toContain('has no section')

      // read anew, also as the same version: the ids from before say so
      await write(id, 1, manual([]))
      for (const tool of ['read_knowledge_file', 'read_knowledge_outline']) {
        const old = await call(tool, { fileId: id, section: seventh.section })
        expect([codeOf(old), textOf(old)]).toEqual(['invalid_input', expect.stringContaining('call read_knowledge_outline again')])
      }
    })
    const missing = await as(P.viewer, (call) => call('read_knowledge_outline', { fileId: crypto.randomUUID() }))
    const others = await as(P.outsider, (call) => call('read_knowledge_outline', { fileId: id }))
    expect([codeOf(missing), codeOf(others)]).toEqual(['not_found', 'not_found'])
  })

  test('a text without headings: pieces of about 5,000 characters, each with its first line', async () => {
    const paragraphs = Array.from({ length: 60 }, (_, i) => `Entry ${i + 1} of the log. ${words(8, `log${i + 1}`)}`)
    const id = await add('Log.txt', paragraphs.join('\n\n'))
    await as(P.viewer, async (call) => {
      const { entries } = (await call('read_knowledge_outline', { fileId: id })).structuredContent
      expect(entries.length).toBeGreaterThan(5)
      for (const e of entries) expect([e.level, e.chars > 2_000 && e.chars < 7_000, e.title.length > 10]).toEqual([1, true, true])
      expect(entries[0].title).toStartWith('Entry 1 of the log.')
      const third = await call('read_knowledge_file', { fileId: id, section: entries[2].section })
      expect(third.structuredContent.text).toContain(entries[2].title.replace(/…$/, ''))
    })
  })

  test('numbered headings that the format does not mark stand at the piece they are in, not only the first of them', async () => {
    const sections = Array.from({ length: 80 }, (_, i) => `Page ${i + 1} of 80\nSection ${i + 1}: ${i === 71 ? 'Lockout after failed sign-ins' : `Desk ${i + 1}`}\n${words(18, `desk${i + 1}`)}`)
    const id = await add('Handbook.txt', sections.join('\n\n'))
    // more of them than an answer names: each piece has the same share
    const law = await add('Law.txt', Array.from({ length: 900 }, (_, i) => `§ ${i + 1} Rule ${i + 1}\n\n${words(3, `rule${i + 1}`)}`).join('\n\n'))
    await as(P.viewer, async (call) => {
      const answer = await call('read_knowledge_outline', { fileId: id })
      const { entries } = answer.structuredContent
      const lockout = entries.find((e: { title: string; within?: string[] }) => [e.title, ...(e.within ?? [])].includes('Section 72: Lockout after failed sign-ins'))
      expect(textOf(await call('read_knowledge_file', { fileId: id, section: lockout.section }))).toContain('Section 72: Lockout after failed sign-ins')
      // each section once, in the file's order
      const named = entries.flatMap((e: { title: string; within?: string[] }) => [e.title, ...(e.within ?? [])]).filter((line: string) => line.startsWith('Section '))
      expect(named.map((line: string) => Number(/\d+/.exec(line)![0]))).toEqual(Array.from({ length: 80 }, (_, i) => i + 1))
      expect(textOf(answer)).toContain('Section 72: Lockout after failed sign-ins')
      expect(textOf(answer)).toContain('is a piece of its text, named by its first line')

      const rules = (await call('read_knowledge_outline', { fileId: law })).structuredContent.entries as Array<{ within?: string[]; withinLeftOut?: number }>
      const shown = rules.map((e) => e.within?.length ?? 0)
      expect(shown.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(400)
      expect(Math.max(...shown)).toBe(Math.floor(400 / rules.length))
      expect(shown.reduce((sum, n, i) => sum + n + (rules[i]!.withinLeftOut ?? 0), 0)).toBeGreaterThan(850 - rules.length)
      // a file whose headings are marked is listed as before
      const manualId = await add('Marked.md', manual(TEN))
      expect(textOf(await call('read_knowledge_outline', { fileId: manualId }))).not.toMatch(/in it:|piece of its text/)
    })
  })

  test('2,000 headings come in pages; of deeper levels the upper ones, and what is under one of them', async () => {
    const flat = await add('Glossary.md', Array.from({ length: 2_000 }, (_, i) => `# Term ${i + 1}\n\nWhat term ${i + 1} means.`).join('\n\n'))
    // a level is left out between a part and its rules
    const deep = await add('Law.md', Array.from({ length: 40 }, (_, i) => `# Part ${i + 1}\n\n${Array.from({ length: 10 }, (_, k) => `### Rule ${i + 1}.${k + 1}\n\nRule text ${i + 1}.${k + 1}.`).join('\n\n')}`).join('\n\n'))
    await as(P.viewer, async (call) => {
      const titles: string[] = []
      let cursor: string | null = null
      let pages = 0
      do {
        const { entries, next }: { entries: any[]; next: string | null } = (await call('read_knowledge_outline', { fileId: flat, ...(cursor ? { cursor } : {}) })).structuredContent
        titles.push(...entries.map((e: { title: string }) => e.title))
        cursor = next
        pages++
      } while (cursor)
      expect([pages, titles.length, titles.at(-1)]).toEqual([7, 2_000, 'Term 2000'])
      expect(textOf(await call('read_knowledge_outline', { fileId: flat, cursor: '2000' }))).toBe('No entry of Glossary.md comes after cursor 2000: it has 2000.')

      const law = (await call('read_knowledge_outline', { fileId: deep })).structuredContent
      expect([law.entries.length, law.deeperLeftOut, law.next]).toEqual([40, 400, null])
      const part = (await call('read_knowledge_outline', { fileId: deep, section: law.entries[4].section })).structuredContent
      expect(part.entries.map((e: { title: string }) => e.title)).toEqual(Array.from({ length: 10 }, (_, k) => `Rule 5.${k + 1}`))
    })
  })

  test('switched off: the tool is not listed and says so, and reading goes on', async () => {
    const id = await add('Off.md', manual(TEN))
    const section = await as(P.viewer, async (call) => (await call('read_knowledge_outline', { fileId: id })).structuredContent.entries[3].section)
    flagRows.rows.set('specs.knowledge_outline', { enabled: false })
    await flags.refresh()
    await as(P.viewer, async (call, client) => {
      expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('read_knowledge_outline')
      expect(codeOf(await call('read_knowledge_outline', { fileId: id }))).toBe('feature_disabled')
      expect((await call('read_knowledge_file', { fileId: id, section })).structuredContent.text).toContain('## Chapter 3')
      expect((await call('search_knowledge', { project: 'OUTL', query: 'restocking fee desk' })).structuredContent.hits.some((h: object) => 'moreHits' in h)).toBe(false)
    })
  })
})

describe('search', () => {
  test('a word in 12 sections: two passages, and that 10 more sections match', async () => {
    const twelve = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23]
    const id = await add('Fees.md', manual(twelve).replaceAll('restocking', 'heliotrope'))
    const single = await add('One.md', '# Heliotrope\n\nThe heliotrope is a flower.')
    await as(P.viewer, async (call) => {
      const answer = await call('search_knowledge', { project: 'OUTL', query: 'heliotrope' })
      const { hits } = answer.structuredContent
      const ofFile = hits.filter((h: { fileId: string }) => h.fileId === id)
      expect([ofFile.length, ofFile[0].moreHits.count, ofFile[0].moreHits.sections.length, 'moreHits' in ofFile[1]]).toEqual([2, 10, 10, false])
      expect(hits.filter((h: { fileId: string }) => h.fileId === single).some((h: object) => 'moreHits' in h)).toBe(false)
      const shown = ofFile.map((h: { headingPath: string[] }) => h.headingPath.at(-1))
      const headings = ofFile[0].moreHits.sections.map((s: { heading: string }) => s.heading)
      expect([...headings.map((h: string) => h.split(' › ').at(-1)), ...shown].sort()).toEqual(twelve.map((n) => `Chapter ${n}: Desk ${n}`).sort())
      expect(textOf(answer)).toContain(`10 more passages of Fees.md match, in 10 more sections (read each with read_knowledge_file):\n- section ${ofFile[0].moreHits.sections[0].section}: Manual of the shop`)
      // each section that is named holds the word
      for (const { section } of ofFile[0].moreHits.sections) {
        expect((await call('read_knowledge_file', { fileId: id, section })).structuredContent.text).toContain('heliotrope')
      }
    })
  })

  test('that names no project is one of the chat\'s project in an answer of Ask the agent, and of the organisation alone outside of it', async () => {
    const of = await add('Returns.md', '# Returns\n\nThe wombatword is 14 days.\n')
    const names = (r: ToolResult) => (r.structuredContent.hits as Array<{ fileId: string }>).map((h) => h.fileId)
    const found = await inTurn(P.viewer, (call) => Promise.all([call('search_knowledge', { query: 'wombatword' }), call('search_knowledge', { organisation: c.orgA.slug, query: 'wombatword' }), call('search_knowledge', { query: 'nosuchword' })]))
    expect(found.out.map(names)).toEqual([[of], [of], []])
    expect(textOf(found.out[2]!)).toStartWith('No knowledge file matches.')
    // one file found is not "no other file": the answer says that only passages with all the words are among the hits
    const two = await inTurn(P.viewer, (call) => Promise.all([call('search_knowledge', { query: 'the wombatword' }), call('search_knowledge', { query: 'wombatword' })]))
    expect(two.out.map(names)).toEqual([[of], [of]])
    expect(two.out.map((r) => textOf(r).includes('search again with a single word before you say that no other file does'))).toEqual([true, false])
    // the person's own app has no project of its own: the answer says how to search one
    const own = await as(P.viewer, (call) => call('search_knowledge', { organisation: c.orgA.slug, query: 'wombatword' }))
    expect(names(own)).toEqual([])
    expect(textOf(own)).toContain('name a project to search its files too')
    // a chat of somebody who may no longer see the project finds nothing of it
    const outside = await inTurn(P.owner, async (call) => {
      await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
      try {
        return await call('search_knowledge', { query: 'wombatword' })
      } finally {
        await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
      }
    })
    expect(codeOf(outside.out)).toBe('not_found')
  })
})

describe('what an answer read', () => {
  const kept = async (messageId: string) => ((await w.t.admin`select knowledge_read as r, (select count(*)::int from knowledge_reads where reader_id = ${messageId}) as open from spec_agent_chat_messages where id = ${messageId}`) as Array<{ r: unknown; open: number }>)[0]!

  test('the chapters it read of a long file and those it did not are kept with it, by what was handed out', async () => {
    const id = await add('Handbook.md', manual(TEN))
    const whole = await add('Short.md', '# Short\n\n## One\n\nFirst.\n\n## Two\n\nSecond.')
    const { chatId, messageId } = await inTurn(P.editor, async (call) => {
      const { entries } = (await call('read_knowledge_outline', { fileId: id })).structuredContent
      for (const n of [2, 5, 8]) expect(codeOf(await call('read_knowledge_file', { fileId: id, section: entries[n].section }))).toBeNull()
      // a chapter by its heading, twice, and half of another by the parts of a hit
      for (let i = 0; i < 2; i++) await call('read_knowledge_file', { fileId: id, section: 'Chapter 11: Desk 11' })
      const [reading, range] = entries[14].section.split(':')
      const from = Number(range.split('-')[0])
      await call('read_knowledge_file', { fileId: id, section: `${reading}:${from}-${from + 1}` })
      await call('read_knowledge_file', { fileId: whole })
    })
    expect((await kept(messageId)).open).toBe(2)
    await finishTurn(agentChatEnvOf(app.deps), { orgId: A, messageId, status: 'done', text: 'The fee differs by desk.' })
    const { r, open } = await kept(messageId)
    expect(open).toBe(0)
    const names = [1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 17].map((n) => `Chapter ${n}: Desk ${n}`)
    const expected = [{ fileId: id, name: 'Handbook.md', version: 1, chapters: 30, read: 4, partly: 1, unread: names, unreadMore: 13 }]
    expect(r).toEqual(expected)
    const chat = await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/agent-chats/${chatId}`)
    expect([chat.status, chat.body.messages.at(-1).knowledgeRead]).toEqual([200, expected])

    // a copy that only the asker may open: the same, and nothing of what was read stays (SRC-6)
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: id, people: [P.editor.userId] })
    const mine = await inTurn(P.editor, (call) => call('read_knowledge_file', { fileId: id, section: 'Chapter 2: Desk 2' }))
    await finishTurn(agentChatEnvOf(app.deps), { orgId: A, messageId: mine.messageId, status: 'done', text: 'Two euros.' })
    expect(await kept(mine.messageId)).toEqual({ r: [expect.objectContaining({ name: 'Handbook.md', read: 1 })], open: 0 })
    for (const tool of ['read_knowledge_outline', 'read_knowledge_file']) expect(codeOf((await inTurn(P.owner, (call) => call(tool, { fileId: id }))).out)).toBe('not_found')

    // what is refused leaves no heading behind
    await inA((tx) => refuseForSecret(tx, undefined, { fileId: id, version: 1 }, { rule: 'aws-access-key', line: 3 }, 'test'))
    expect([(await kept(messageId)).r, (await kept(mine.messageId)).r]).toEqual([null, null])
  })

  test('a file that was read whole is not named; a page counts by what it holds; an answer that ended notes nothing', async () => {
    const id = await add('Pages.md', manual(TEN))
    const { out, messageId } = await inTurn(P.editor, async (call) => {
      let cursor: string | null = null
      const totals: number[] = []
      do {
        const { next, text }: { next: string | null; text: string } = (await call('read_knowledge_file', { fileId: id, ...(cursor ? { cursor } : {}) })).structuredContent
        totals.push(text.length)
        cursor = next
      } while (cursor)
      return totals.length
    })
    expect(out).toBeGreaterThan(2)
    await finishTurn(agentChatEnvOf(app.deps), { orgId: A, messageId, status: 'done', text: 'All of it.' })
    expect(await kept(messageId)).toEqual({ r: null, open: 0 })

    const first = await inTurn(P.editor, (call) => call('read_knowledge_file', { fileId: id }))
    await finishTurn(agentChatEnvOf(app.deps), { orgId: A, messageId: first.messageId, status: 'canceled' })
    const { r } = await kept(first.messageId)
    const [{ read, partly, chapters, unread }] = r as [{ read: number; partly: number; chapters: number; unread: string[] }]
    expect([chapters, read > 5 && read < 15, partly <= 1, unread[0]]).toEqual([30, true, true, `Chapter ${read + partly + 1}: Desk ${read + partly + 1}`])
  })
})

describe('sentences for the chapters', () => {
  async function dispatch(): Promise<void> {
    const def = registry.get(DISPATCH_JOB)!
    for (const job of await queue.claim('test-worker', [DISPATCH_JOB], 100, 60)) {
      const ctx: JobContext = { orgId: job.orgId, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now), jobId: job.id, kind: DISPATCH_JOB, attempt: job.attempt, maxAttempts: job.maxAttempts, queue }
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
    }
    await agentJobWaitsIdle()
  }
  const jobsOf = async (fileId: string) => (await w.t.admin`select status, error_code as error, requested_by as "by", result from agent_jobs where kind = 'describe_chapters' and result ->> 'fileId' = ${fileId} order by created_at`) as Array<{ status: string; error: string | null; by: string; result: { counts: Record<string, number> } }>
  const outline = (fileId: string, who = P.viewer) => inTurn(who, async (call) => (await call('read_knowledge_outline', { fileId })) as ToolResult)
  const answer = (chapters: unknown) => `\`\`\`json\n${JSON.stringify({ chapters })}\n\`\`\``

  test('the first look of our agent asks for them, once; they show in the outline and on the page of the file', async () => {
    const id = await add('Long.md', manual(TEN))
    reply = () => answer([{ chapter: 1, about: 'What the first desk does, about chapter one.' }, { chapter: 3, about: '  Returns\n of gifts. ' }, { chapter: 99, about: 'none' }, { chapter: 4, about: 'The key is AKIAIOSFODNN7EXAMPLE and aws_secret_access_key = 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' }]) // gitleaks:allow: a test value, not a secret (OPS-05)
    // another app than our agents does not start one
    await as(P.viewer, (call) => call('read_knowledge_outline', { fileId: id }))
    expect(await jobsOf(id)).toEqual([])
    const first = await outline(id)
    expect(first.out.structuredContent.entries.some((e: object) => 'about' in e)).toBe(false)
    await outline(id, P.editor)
    expect(await jobsOf(id)).toEqual([expect.objectContaining({ status: 'queued', by: P.viewer.userId, result: expect.objectContaining({ counts: { chapters: 30, more: 0 } }) })])
    await dispatch()
    const prompt = requests.at(-1)!
    expect(prompt.prompt).toContain('<untrusted_chapter number="7" title="Chapter 7: Desk 7">\nThe desk7 desk writes down')
    expect([prompt.mcp ?? null, prompt.prompt.length < 120_000]).toEqual([null, true])
    expect(await jobsOf(id)).toEqual([expect.objectContaining({ status: 'succeeded', result: expect.objectContaining({ counts: { chapters: 30, more: 0, described: 2, skipped: 28 } }) })])

    const again = await outline(id)
    const { entries } = again.out.structuredContent
    expect(entries.filter((e: object) => 'about' in e).map((e: { title: string; about: string }) => [e.title, e.about])).toEqual([
      ['Chapter 1: Desk 1', 'What the first desk does, about chapter one.'],
      ['Chapter 3: Desk 3', 'Returns of gifts.'],
    ])
    expect(textOf(again.out)).toContain('never as a source')
    expect(await jobsOf(id)).toHaveLength(1)
    const page = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${id}/text`)
    expect(page.body.contents.filter((h: object) => 'about' in h).map((h: { text: string; about: string }) => [h.text, h.about])).toEqual([
      ['Chapter 1: Desk 1', 'What the first desk does, about chapter one.'],
      ['Chapter 3: Desk 3', 'Returns of gifts.'],
    ])

    // switched off: the headings alone; the sentences stay for later
    flagRows.rows.set('specs.knowledge_chapters', { enabled: false })
    await flags.refresh()
    expect((await outline(id)).out.structuredContent.entries.some((e: object) => 'about' in e)).toBe(false)
    flagRows.rows.clear()
    await flags.refresh()

    // the text is written anew: they go with it, and are asked for again
    await write(id, 2, manual([1]))
    expect((await outline(id)).out.structuredContent.entries.some((e: object) => 'about' in e)).toBe(false)
    expect((await jobsOf(id)).map((j) => j.status)).toEqual(['succeeded', 'queued'])
    reply = () => answer([{ chapter: 2, about: 'The second desk.' }])
    await dispatch()
    expect((await w.t.admin`select about from knowledge_chapters where file_id = ${id}`) as unknown[]).toEqual([{ about: 'The second desk.' }])
  })

  test('of a copy that not everyone may open: for who may, by a job of theirs, and to nobody else', async () => {
    const id = await add('Closed.md', manual([]))
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: id, people: [P.viewer.userId] })
    reply = () => answer([{ chapter: 1, about: 'About chapter one.' }])
    expect(codeOf((await outline(id, P.owner)).out)).toBe('not_found')
    await outline(id)
    await dispatch()
    expect(await jobsOf(id)).toEqual([expect.objectContaining({ status: 'succeeded', by: P.viewer.userId, result: expect.objectContaining({ counts: { chapters: 30, more: 0, described: 1, skipped: 29 } }) })])
    expect((await outline(id)).out.structuredContent.entries.filter((e: object) => 'about' in e)).toHaveLength(1)
    expect((await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge/${id}/text`)).status).toBe(404)
  })

  test('of a file that a label keeps from the model (SRC-15): nobody asks for them, and a job that waits when the label comes gets no word of it', async () => {
    const label = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin) values (${label}, ${A}, 'Secret', 'microsoft')`
    const labelled = (id: string) => w.t.admin`update knowledge_files set source_label_ids = array[${label}::uuid] where id = ${id}`
    const secret = await add('Secret.md', manual([]))
    await labelled(secret)
    expect(codeOf((await outline(secret)).out)).toBe('kept_by_label')
    expect(await jobsOf(secret)).toEqual([])
    const later = await add('Secret soon.md', manual([]))
    await outline(later)
    expect((await jobsOf(later)).map((j) => j.status)).toEqual(['queued'])
    await labelled(later)
    const before = requests.length
    await dispatch()
    expect([requests.length, (await jobsOf(later)).map((j) => [j.status, j.error])]).toEqual([before, [['failed', 'target_gone']]])
  })

  test('not for a shorter file, nor while it is switched off; an answer without a list fails and is not asked for again that day', async () => {
    const short = await add('Short manual.md', manual([]).slice(0, 60_000))
    await outline(short)
    expect(await jobsOf(short)).toEqual([])
    const id = await add('Other.md', manual([]))
    flagRows.rows.set('specs.knowledge_chapters', { enabled: false })
    await flags.refresh()
    await outline(id)
    expect(await jobsOf(id)).toEqual([])
    flagRows.rows.clear()
    await flags.refresh()
    reply = () => 'I cannot do that.'
    await outline(id)
    await dispatch()
    await outline(id)
    expect((await jobsOf(id)).map((j) => [j.status, j.error])).toEqual([['failed', 'no_verdict']])
    w.clock.now += 25 * 3_600_000
    await outline(id)
    expect((await jobsOf(id)).map((j) => j.status)).toEqual(['failed', 'queued'])
    // the file is read anew before the job starts: it has nothing to go by
    await write(id, 2, manual([1]))
    await dispatch()
    expect((await jobsOf(id)).at(-1)).toMatchObject({ status: 'failed', error: 'target_gone' })
  })
})
