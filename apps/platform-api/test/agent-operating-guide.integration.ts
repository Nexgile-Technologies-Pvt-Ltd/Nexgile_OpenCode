/**
 * CAG-3 on PostgreSQL: the built-in skill **Agent operating guide** played through the real Specs MCP server, with the
 * tokens platform-api hands an Ask the agent turn and a coding agent, and the note it proposes made, indexed, found by
 * its name and read whole as CAG-2's `nexgile-work-item` skill does.
 *
 * - A new project holds its copy of the skill (SSK-3's catalogue), and Ask the agent offers it (AGT-3.1): a turn's
 *   `list_skills` names it with its description, and `read_skill` gives its interview and template whole.
 * - The interview: a turn looks for a guide (none), asks the skill's first card, the next turn its second card; each
 *   card is stored on its answer as the skill wrote it.
 * - The proposal: `propose_document` with the guide written from the answers is stored as a note named exactly
 *   `Agent operating guide`; **Create** (the apply route) makes the note with that text; the indexing job makes it
 *   searchable.
 * - The coding agent: `search_knowledge` with `"Agent operating guide"` and the project's key finds the note by its
 *   name, with the project's id; `read_knowledge_file` gives the eight sections in order, each with its answers.
 * - Corner cases: a second run of the skill (the name is taken: `invalid_input` at once, `409 name_taken` for a
 *   proposal made before the first was created); a Viewer's turn may interview but not propose; an organisation's guide
 *   is what a project without its own finds, and a project with its own finds both, told apart by `projectId`; a guide
 *   holding a credential is refused by the indexing job, so no coding agent reads it; a member without a role on the
 *   project and another organisation find nothing.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  AGENT_OPERATING_GUIDE_NOTE,
  AGENT_OPERATING_GUIDE_SECTIONS,
  AGENT_OPERATING_GUIDE_SOURCE,
  agentOperatingGuideSkill,
  filledGuide,
  guideQuestionCardsOf,
  guideSectionBody,
  guideSectionsOf,
  guideTemplateOf,
  isAgentOperatingGuideName,
} from '@nexgile/spec-model/skills/agent-operating-guide'
import { createDocumentIndexHandler } from '../src/knowledge/documents.ts'
import { processExtractor } from '../src/knowledge/extractor.ts'
import { createIngestHandler } from '../src/knowledge/ingest.ts'
import { DOCUMENT_INDEX_JOB, INGEST_JOB } from '../src/knowledge/queue.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

interface Hit {
  fileId: string
  name: string
  projectId: string | null
  headingPath: string[]
  organisation: string
}

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let sctx: SpecsContext
let A = ''
/** `editor` and `viewer` have those roles on the main project; `member` is an organisation editor without a role on it. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>
/** The project the guide is written for, one without a guide of its own, and one whose guide holds a credential. */
const main = { id: '', key: '' }
const bare = { id: '', key: '' }
const leaky = { id: '', key: '' }
const skill = agentOperatingGuideSkill()
const template = guideTemplateOf(skill.markdown)!
const cards = guideQuestionCardsOf(skill.markdown)

/** The team's answers, as the agent writes them under the guide's sections. */
const ANSWERS = {
  'Branches and commits': ["Branch from `main`, named after the work item's key and title, such as `spd-12-export-button`.", 'Commit messages start with the work item\'s key, such as `SPD-12: Add the export button`.', 'Never push to `main`: always open a pull request.'],
  'Tests and checks': ['`bun test`, `bun run typecheck` and `bun run lint` pass before a pull request is opened.', 'A test for each acceptance criterion it meets.'],
  Review: ['One approval from the platform team; open the pull request as a draft until the checks pass.'],
  Release: ['Agents never release.'],
  'Credentials and test accounts': ['Test accounts are in the team vault, entry "Staging test people".'],
  'Always and never': ['Never change a database migration without asking first.'],
  'Who to ask': ['Ask on the work item with a comment.'],
  'Not decided yet': ['Where do release notes or the changelog go, and who writes them?'],
} as const
const GUIDE = filledGuide(template, ANSWERS)

const key = (stem: string) => `${stem}${Date.now().toString(36).slice(-3).toUpperCase()}`.replace(/[^A-Z0-9]/g, 'X')

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'aog')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`aog-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  // the world's objects store: notes are written there and read back by the routes of every app of the test
  app = w.app({ deps: { objects: w.deps.objects } })
  await ensureInternalAgentClient(w.t.db)
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  for (const [p, stem, name] of [
    [main, 'GA', 'Guide main'],
    [bare, 'GB', 'Guide bare'],
    [leaky, 'GC', 'Guide leaky'],
  ] as const) {
    p.key = key(stem)
    p.id = await w.t.db.withOrg(
      A,
      async (tx) => {
        const made = await createProject(tx, sctx, owner, { name, key: p.key, description: 'CAG-3', visibility: 'private' })
        await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
        if (p === main) await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
        return made.id
      },
      { userId: P.owner.userId },
    )
  }
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** A chat of `who` in `projectId` with an answer streaming, and the token platform-api hands the runner for it. */
async function turnOf(who: Person, projectId: string, scopes = ['specs:read', 'specs:write']): Promise<Turn> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes, ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return { chatId, messageId, token: issued.accessToken }
}

/** The answer ends (as the runner's last event does), so its proposals can be applied. */
const finished = (turn: Turn) => w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here is the guide.' where id = ${turn.messageId}`

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: 'cag-3-test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => app.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}

async function using<T>(token: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const client = await connect(token)
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

/** A coding agent's token: a person's own MCP grant (read only, as `nexgile-work-item` needs to read the guide). */
async function codingAgent(who: Person): Promise<string> {
  return (await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })).accessToken
}

const call = async (cl: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await cl.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? (r.structuredContent as { code: string }).code : null)
const messageOf = (r: ToolResult): string => (r.isError ? (r.structuredContent as { message: string }).message : '')

/** What both skills call first: `search_knowledge` with the note's name in quotes and the project's key. */
async function searchGuide(cl: Client, projectKey: string): Promise<Hit[]> {
  const res = await call(cl, 'search_knowledge', { project: projectKey, query: `"${AGENT_OPERATING_GUIDE_NOTE}"` })
  expect({ error: res.isError ? res.structuredContent : null }).toEqual({ error: null })
  return res.structuredContent.hits as Hit[]
}

/** The guides among the hits, one per file, as both skills match them by name. */
const guidesOf = (hits: Hit[]): Hit[] => [...new Map(hits.filter((h) => isAgentOperatingGuideName(h.name)).map((h) => [h.fileId, h])).values()]

/** `read_knowledge_file` until `next` is null, as the skills tell the agent. */
async function readWhole(cl: Client, fileId: string): Promise<string> {
  let text = ''
  let cursor: string | null = null
  do {
    const res: ToolResult = await call(cl, 'read_knowledge_file', cursor ? { fileId, cursor } : { fileId })
    expect({ error: res.isError ? res.structuredContent : null }).toEqual({ error: null })
    text += res.structuredContent.text
    cursor = res.structuredContent.next
  } while (cursor)
  return text
}

const indexNote = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))
const ingest = createIngestHandler(() => ({
  objects: w.deps.objects,
  extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }),
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 },
  enabled: () => true,
  auditSink: w.deps.auditSink,
}))

/**
 * Runs the note's queued jobs, as PLT-02's worker would: the ingest job converts a note made from a proposal (AGT-2.2's
 * Create writes it as a file), the document's indexing job a note written in the editor (KB-3's New note).
 */
async function runIndex(fileId: string): Promise<string[]> {
  const jobs = (await w.t.admin`
    select id, kind, org_id as "orgId", payload from jobs
    where kind in (${INGEST_JOB}, ${DOCUMENT_INDEX_JOB}) and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at, id`) as Array<{ id: string; kind: string; orgId: string; payload: Record<string, unknown> }>
  const out: string[] = []
  for (const j of jobs) {
    const ctx = { orgId: j.orgId, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) }
    out.push(j.kind === DOCUMENT_INDEX_JOB ? await indexNote(j.payload, ctx) : await ingest(j.payload, ctx))
    await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
  }
  return out
}

const proposalsOf = async (messageId: string) =>
  ((await w.t.admin`select proposals from spec_agent_chat_messages where id = ${messageId}`) as Array<{ proposals: Array<Record<string, unknown>> }>)[0]!.proposals
const questionsOf = async (messageId: string) =>
  ((await w.t.admin`select questions from spec_agent_chat_messages where id = ${messageId}`) as Array<{ questions: Array<Record<string, unknown>> | null }>)[0]!.questions
const apply = (who: Person, turn: Turn, proposalId: string) => app.call(who, 'POST', `/api/v1/orgs/${A}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId })
const proposeGuide = (cl: Client, markdown = GUIDE) =>
  call(cl, 'propose_document', { type: 'note', title: AGENT_OPERATING_GUIDE_NOTE, summary: "The team's rules for coding agents, from their answers", markdown })
const noteFile = async (projectId: string | null) =>
  (await w.t.admin`select id, name, kind, status, created_by as "createdBy" from knowledge_files where org_id = ${A} and project_id is not distinct from ${projectId}::uuid and name = ${AGENT_OPERATING_GUIDE_NOTE} and status <> 'deleted'`) as Array<{
    id: string
    name: string
    kind: string
    status: string
    createdBy: string
  }>

// ── the skill, from the interview to the coding agent ───────────────────────

describe('the Agent operating guide, written by the Specs agent and read by a coding agent', () => {
  let made = ''

  test('a new project holds its copy of the built-in skill', async () => {
    const rows = (await w.t.admin`
      select title, markdown, skill_source as source, skill_source_version as version from spec_documents
      where org_id = ${A} and project_id = ${main.id} and kind = 'skill' and skill_source = ${AGENT_OPERATING_GUIDE_SOURCE} and deleted_at is null`) as Array<{ title: string; markdown: string; source: string; version: number }>
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ title: AGENT_OPERATING_GUIDE_NOTE, source: AGENT_OPERATING_GUIDE_SOURCE, version: 1 })
    expect(rows[0]!.markdown).toBe(skill.markdown)
  })

  test("Ask the agent offers it (AGT-3.1): a turn's list_skills names it first with its description, and read_skill gives the interview whole, for an editor and a viewer alike", async () => {
    for (const who of [P.editor, P.viewer]) {
      const turn = await turnOf(who, main.id, ['specs:read'])
      await using(turn.token, async (cl) => {
        const list = await call(cl, 'list_skills', { project: main.key })
        expect({ error: list.isError ? list.structuredContent : null }).toEqual({ error: null })
        const skills = list.structuredContent.skills as Array<{ id: string; name: string; title: string; description: string | null; category: string }>
        // by category: General (GRN-1.2's Get started, SSK-3.3's Plan, BRN-1.2's Reverse engineering, BRN-6's Import
        // from Jira…) first, by title, then Knowledge with the guide first, before requirements, design and work items;
        // read so that it holds as General skills are added
        const general = skills.findIndex((k) => k.category !== 'general')
        expect(general).toBeGreaterThan(0)
        expect(skills.slice(general).some((k) => k.category === 'general'), 'every General skill comes first').toBe(false)
        const titles = skills.slice(0, general).map((k) => k.title)
        expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
        expect(skills.slice(0, general).map((k) => k.name)).toEqual(expect.arrayContaining(['get-started', 'plan', 'reverse-engineering', 'import-from-jira']))
        const guide = skills[general]!
        expect(guide).toMatchObject({ name: 'agent-operating-guide', title: AGENT_OPERATING_GUIDE_NOTE, category: 'knowledge', description: skill.description })
        // its description says when the agent should load it
        expect(guide.description).toContain('agent operating guide')

        for (const ref of ['agent-operating-guide', guide.id]) {
          const read = await call(cl, 'read_skill', { project: main.key, skill: ref })
          expect({ error: read.isError ? read.structuredContent : null }).toEqual({ error: null })
          expect(read.structuredContent.next).toBeNull()
          const instructions = read.structuredContent.instructions as string
          // without its front matter, but every step and both cards, as the bundled skill has them
          expect(instructions).not.toContain('category: knowledge')
          expect(skill.markdown).toContain(instructions.trim())
          expect(guideQuestionCardsOf(instructions)).toEqual(cards)
          expect(guideTemplateOf(instructions)).toBe(template)
          for (const tool of ['search_knowledge', 'read_knowledge_file', 'ask_questions', 'propose_document']) expect(instructions).toContain(tool)
        }
      })
    }
  })

  test('the interview: no guide yet, then the two cards, one a turn, stored as the skill wrote them', async () => {
    const first = await turnOf(P.editor, main.id)
    await using(first.token, async (cl) => {
      const names = (await cl.listTools()).tools.map((t) => t.name)
      for (const tool of ['search_knowledge', 'read_knowledge_file', 'ask_questions', 'propose_document']) expect(names).toContain(tool)
      expect(guidesOf(await searchGuide(cl, main.key))).toEqual([])
      const asked = await call(cl, 'ask_questions', { questions: cards[0]!.questions })
      expect([asked.isError ?? false, asked.structuredContent.asked]).toEqual([false, 7])
    })
    const stored = (await questionsOf(first.messageId))!
    expect(stored.map((q) => q.text)).toEqual(cards[0]!.questions.map((q) => q.question))
    expect(stored[3]).toMatchObject({ kind: 'choice', recommended: 'a', other: true, options: [{ id: 'a', label: 'never, always through a pull request' }, { id: 'b', label: 'only for documentation' }, { id: 'c', label: 'yes' }] })

    const second = await turnOf(P.editor, main.id)
    await using(second.token, async (cl) => {
      const asked = await call(cl, 'ask_questions', { questions: cards[1]!.questions })
      expect([asked.isError ?? false, asked.structuredContent.asked]).toEqual([false, 8])
    })
    expect((await questionsOf(second.messageId))!.map((q) => q.text)).toEqual(cards[1]!.questions.map((q) => q.question))
  })

  test('the proposal: a note named exactly Agent operating guide with the guide as its text; Create makes it; the indexing job makes it searchable', async () => {
    const turn = await turnOf(P.editor, main.id)
    await using(turn.token, async (cl) => {
      const res = await proposeGuide(cl)
      expect({ error: res.isError ? res.structuredContent : null }).toEqual({ error: null })
      expect(res.structuredContent.proposal).toMatchObject({ id: 'p1', kind: 'document' })
    })
    expect(await proposalsOf(turn.messageId)).toEqual([expect.objectContaining({ id: 'p1', kind: 'document', documentType: 'note', title: AGENT_OPERATING_GUIDE_NOTE, name: AGENT_OPERATING_GUIDE_NOTE, markdown: GUIDE, applied: null })])
    // nothing is made until a person presses Create
    expect(await noteFile(main.id)).toEqual([])
    await finished(turn)
    const res = await apply(P.editor, turn, 'p1')
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    expect(res.body.proposal.applied.created).toMatchObject({ type: 'note', name: AGENT_OPERATING_GUIDE_NOTE })
    made = res.body.proposal.applied.created.id
    expect(await noteFile(main.id)).toEqual([{ id: made, name: AGENT_OPERATING_GUIDE_NOTE, kind: 'note', status: 'processing', createdBy: P.editor.userId }])
    expect(await runIndex(made)).toEqual(['ready'])
    expect((await noteFile(main.id))[0]!.status).toBe('ready')
  })

  test("a coding agent finds it by its name with the project's key and reads the eight sections in order, each answer under its own", async () => {
    expect(made).not.toBe('')
    const text = await using(await codingAgent(P.editor), async (cl) => {
      const guides = guidesOf(await searchGuide(cl, main.key))
      expect(guides.map((g) => [g.fileId, g.name, g.projectId])).toEqual([[made, AGENT_OPERATING_GUIDE_NOTE, main.id]])
      return readWhole(cl, made)
    })
    expect(guideSectionsOf(text)).toEqual([...AGENT_OPERATING_GUIDE_SECTIONS])
    for (const section of AGENT_OPERATING_GUIDE_SECTIONS) {
      const body = guideSectionBody(text, section)!
      for (const answer of ANSWERS[section]) expect({ section, has: body.includes(answer) }).toEqual({ section, has: true })
    }
    // the project's Viewer reads it too (a coding agent may run as any member who reads the project)
    await using(await codingAgent(P.viewer), async (cl) => {
      expect(guidesOf(await searchGuide(cl, main.key)).map((g) => g.fileId)).toEqual([made])
      expect(guideSectionBody(await readWhole(cl, made), 'Release')).toContain('Agents never release.')
    })
  })
})

// ── corner cases ────────────────────────────────────────────────────────────

describe('corner cases', () => {
  test('a second run of the skill cannot make a second guide: invalid_input at once, 409 name_taken for one proposed before the first was made', async () => {
    // proposed in the bare project before any guide is there, by two people at once
    const [one, two] = [await turnOf(P.editor, bare.id), await turnOf(P.editor, bare.id)]
    for (const t of [one, two]) {
      await using(t.token, async (cl) => {
        const res = await proposeGuide(cl)
        expect(res.isError ?? false).toBe(false)
      })
      await finished(t)
    }
    expect((await apply(P.editor, one, 'p1')).status).toBe(200)
    const taken = await apply(P.editor, two, 'p1')
    expect([taken.status, taken.body.error.code]).toEqual([409, 'name_taken'])
    expect(await noteFile(bare.id)).toHaveLength(1)
    // a run after it: the tool says the name is taken, which the skill reads as "the guide exists"
    await using((await turnOf(P.editor, bare.id)).token, async (cl) => {
      const again = await proposeGuide(cl)
      expect(codeOf(again)).toBe('invalid_input')
      expect(messageOf(again)).toContain(`named "${AGENT_OPERATING_GUIDE_NOTE}"`)
    })
    // clean up for the organisation's guide below: the bare project has none again
    await w.t.admin`update knowledge_files set status = 'deleted' where org_id = ${A} and project_id = ${bare.id} and name = ${AGENT_OPERATING_GUIDE_NOTE}`
    await w.t.admin`delete from knowledge_chunks where org_id = ${A} and project_id = ${bare.id}`
  })

  test("a Viewer's turn may look and ask, but not propose the guide: forbidden, so the skill puts the guide in its answer", async () => {
    await using((await turnOf(P.viewer, main.id, ['specs:read', 'specs:write'])).token, async (cl) => {
      expect(guidesOf(await searchGuide(cl, main.key))).toHaveLength(1)
      const asked = await call(cl, 'ask_questions', { questions: cards[1]!.questions })
      expect(asked.isError ?? false).toBe(false)
    })
    await using((await turnOf(P.viewer, main.id, ['specs:read', 'specs:write'])).token, async (cl) => {
      const res = await proposeGuide(cl)
      expect(codeOf(res)).toBe('forbidden')
      expect(messageOf(res)).toContain('cannot propose a note')
    })
  })

  test("the organisation's guide: a project without its own finds it (projectId null); a project with its own finds both and tells them apart", async () => {
    const orgGuide = filledGuide(template, { Review: ['Two approvals for every pull request in the organisation.'] })
    const res = await app.call(P.admin, 'POST', `/api/v1/orgs/${A}/knowledge/notes`, { name: AGENT_OPERATING_GUIDE_NOTE, markdown: orgGuide })
    expect(res.status).toBe(201)
    const orgFile = res.body.file.id as string
    expect(await runIndex(orgFile)).toEqual(['ready'])
    await using(await codingAgent(P.editor), async (cl) => {
      const fromBare = guidesOf(await searchGuide(cl, bare.key))
      expect(fromBare.map((g) => [g.fileId, g.projectId])).toEqual([[orgFile, null]])
      expect(guideSectionBody(await readWhole(cl, orgFile), 'Review')).toBe('- Two approvals for every pull request in the organisation.')
      // the project's own comes first by the skill's rule, whatever the order of the hits
      const fromMain = guidesOf(await searchGuide(cl, main.key))
      expect(fromMain.map((g) => g.projectId).sort()).toEqual([main.id, null].sort())
      const chosen = fromMain.find((g) => g.projectId !== null) ?? fromMain[0]!
      expect(chosen.projectId).toBe(main.id)
    })
  })

  test('a guide holding a credential is refused by the indexing job: no coding agent finds or reads it', async () => {
    const leak = filledGuide(template, { 'Credentials and test accounts': [`Deploy with ghp_${'A1b2C3d4E5'.repeat(4)}.`] })
    const turn = await turnOf(P.editor, leaky.id)
    await using(turn.token, async (cl) => expect((await proposeGuide(cl, leak)).isError ?? false).toBe(false))
    await finished(turn)
    const res = await apply(P.editor, turn, 'p1')
    expect(res.status).toBe(200)
    const fileId = res.body.proposal.applied.created.id as string
    expect(await runIndex(fileId)).toEqual(['refused'])
    await using(await codingAgent(P.editor), async (cl) => {
      expect(guidesOf(await searchGuide(cl, leaky.key)).filter((g) => g.projectId === leaky.id)).toEqual([])
      const read = await call(cl, 'read_knowledge_file', { fileId })
      expect(read.isError ? null : (read.structuredContent.text as string)).not.toContain('ghp_')
    })
  })

  test('a member without a role on the project and another organisation find nothing of it', async () => {
    await using(await codingAgent(P.member), async (cl) => {
      const res = await call(cl, 'search_knowledge', { project: main.key, query: `"${AGENT_OPERATING_GUIDE_NOTE}"` })
      expect(codeOf(res)).toBe('not_found')
    })
    await using(await codingAgent(P.outsider), async (cl) => {
      const res = await call(cl, 'search_knowledge', { project: main.key, query: `"${AGENT_OPERATING_GUIDE_NOTE}"` })
      expect(codeOf(res)).toBe('not_found')
      const anywhere = await call(cl, 'search_knowledge', { query: `"${AGENT_OPERATING_GUIDE_NOTE}"` })
      expect((anywhere.structuredContent?.hits ?? []).filter((h: Hit) => h.organisation === c.orgA.slug)).toEqual([])
    })
  })
})
