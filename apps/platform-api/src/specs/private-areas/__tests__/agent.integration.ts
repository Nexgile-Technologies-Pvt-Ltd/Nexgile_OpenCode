/**
 * KNW-3 on PostgreSQL: who finds the pages of a private area by searching, and what an agent and a connected program get of them.
 *
 * - The search of a project finds its person's own pages beside the project's, marked; for everybody else it is as if they were not there.
 * - A tool reads them for a program that asks with the person's own access and for the person's own chat, and says that they are private.
 *   An automation's run, an agent job and every other token of the platform get nothing, whoever they run as.
 * - A question about a private page puts it into the prompt; no other prompt holds a word of it.
 * - What is written from a private page into the project waits for the person (TRC-9); what is written into a private page does not.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { forModel, UNKNOWN_MODEL, withoutPrivateArea, withPrivateArea } from '@nexgile/db'
import type { HeldText, KnowledgeHit } from '@nexgile/platform-client'
import { createPgKnowledgeRetriever } from '../../../knowledge/retrieve.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { answersItsPersonAlone, type McpToolContext } from '../../../mcp/tools/define.ts'
import { restrictedUnder } from '../../restricted/marks.ts'
import { createProject, createSpec, putMember } from '../../store.ts'
import { agentWorld, type AgentWorld, type Caller } from './agent-world.ts'
import { privateWorld, SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(60_000)

let p: PrivateWorld
let agent: AgentWorld
let area = ''
/** One of the project, and two that Pia keeps for herself; all three have the word `budget`. */
let shared: NoteFile
let own: NoteFile
let other: NoteFile

beforeAll(async () => {
  p = await privateWorld()
  agent = await agentWorld(p)
  area = await p.areaOf(p.P.pia)
  shared = await p.note(p.P.eddie, p.project.id, 'budget.md', '# Budget\n\nThe budget of the shop is agreed in May.\n')
  own = await p.note(p.P.pia, area, `${SECRET}-plan.md`, `# Plan\n\nThe ${SECRET} budget is twice the budget of the shop. The budget grows.\n`)
  other = await p.note(p.P.pia, area, `${SECRET}-doubts.md`, `# Doubts\n\n${SECRET}: is the budget real?\n`)
  await p.runJobs()
}, 120_000)
afterAll(async () => {
  await agent?.close()
  await p?.close()
}, 60_000)
beforeEach(() => {
  p.w.clock.now += 3_601_000
})

const EVERYBODY_ELSE = ['owner', 'admin', 'lead', 'eddie', 'vic', 'look'] as const satisfies readonly Who[]

const call = (who: Who, method: string, path: string, body?: unknown) => p.app.call(p.P[who], method, path, body)
const searched = async (who: Who, q: string, query = '', projectId = p.project.id) => {
  const res = await call(who, 'GET', p.of(projectId, `/knowledge/search?q=${encodeURIComponent(q)}${query}`))
  return { status: res.status, hits: (res.body.hits ?? []) as KnowledgeHit[], text: res.text }
}
const found = async (who: Caller, query = 'budget', args: Record<string, unknown> = {}) => {
  const answer = await agent.tool(who, 'search_knowledge', { query, project: 'SHOP', ...args })
  return { ...answer, hits: (answer.result.hits ?? []) as KnowledgeHit[] }
}
const inOrg = <T>(who: Who, fn: Parameters<typeof p.w.t.db.withOrg<T>>[1]) => p.w.t.db.withOrg(p.A, fn, { userId: p.P[who].userId })
const held = async (who: Who) => (await call(who, 'GET', p.of(p.project.id, '/held-texts?waiting=1'))).body.texts as HeldText[]
/** Another project, where Pia is a Viewer, and her private area there. */
const secondProject = async (key: string) => {
  const by = { userId: p.P.owner.userId, source: 'person' as const }
  const made = await inOrg('owner', async (tx) => {
    const project = await createProject(tx, p.sctx, by, { name: `Depot ${key}`, key, visibility: 'private' })
    await putMember(tx, p.sctx, by, project.id, p.P.pia.userId, 'viewer')
    return project
  })
  return { id: made.id, area: await p.areaOf(p.P.pia, made.id) }
}
const suggestions = async (documentId: string) => (await p.w.t.admin`select author_user_id as author, after_text as text, status from spec_suggestions where document_id = ${documentId} order by created_at`) as Array<{ author: string; text: string; status: string }>

describe('the search of a project', () => {
  test('finds what its person keeps for themselves too, with a sign, in one list by rank', async () => {
    const { status, hits } = await searched('pia', 'budget')
    expect(status).toBe(200)
    expect(new Set(hits.map((h) => h.fileId))).toEqual(new Set([shared.id, own.id, other.id]))
    expect(hits.map((h) => [h.fileId, h.private ?? false])).toEqual(expect.arrayContaining([[shared.id, false], [own.id, true], [other.id, true]]))
    // the page with the word three times is the best of all
    expect(hits[0]!.fileId).toBe(own.id)
    expect(hits.map((h) => h.score)).toEqual(hits.map((h) => h.score).toSorted((a, b) => b - a))
    expect(hits.find((h) => h.fileId === own.id)).toMatchObject({ projectId: area, name: own.name })
    // `limit` is of both together
    expect((await searched('pia', 'budget', '&limit=1')).hits.map((h) => h.fileId)).toEqual([own.id])
    expect((await searched('pia', 'budget', '&limit=2')).hits).toHaveLength(2)
    // a word that only her own pages have
    expect(new Set((await searched('pia', SECRET)).hits.map((h) => h.fileId))).toEqual(new Set([own.id, other.id]))
  })

  test('for everybody else is as if there was nothing more', async () => {
    const before = await searched('eddie', 'budget')
    expect(before.hits.map((h) => h.fileId)).toEqual([shared.id])
    for (const who of EVERYBODY_ELSE) {
      const all = await searched(who, 'budget')
      expect({ who, hits: all.hits.map((h) => [h.fileId, h.snippet, 'private' in h]) }).toEqual({ who, hits: before.hits.map((h) => [h.fileId, h.snippet, false]) })
      expect({ who, text: all.text.includes(SECRET) }).toEqual({ who, text: false })
      expect({ who, answer: (await searched(who, SECRET)).text }).toEqual({ who, answer: '{"hits":[]}' })
    }
    expect([(await searched('nora', SECRET)).status, (await searched('outsider', SECRET)).status]).toEqual([404, 404])
    // asked for the area by its id: there is no such project, for its person neither
    for (const who of ['owner', 'eddie'] as const) expect((await searched(who, SECRET, '', area)).status).toBe(404)
  })

  test('looks only in the area of the project it is asked in', async () => {
    const second = await secondProject('DEPOT')
    expect((await searched('pia', SECRET, '', second.id)).hits).toEqual([])
    const note = await p.note(p.P.pia, second.area, `${SECRET}-depot.md`, `# Depot\n\n${SECRET} for the depot.\n`)
    await p.runJobs()
    expect((await searched('pia', SECRET, '', second.id)).hits.map((h) => h.fileId)).toEqual([note.id])
    expect((await searched('pia', SECRET)).hits.map((h) => h.fileId)).not.toContain(note.id)
  })

  test("a person's own token finds them; a token of the organisation does not, whoever made it", async () => {
    const now = p.w.clock.now
    const search = async (serviceRole: 'admin' | null, q: string) => {
      const by = p.P.pia.userId
      const row = { kind: serviceRole ? 'service' : 'personal', userId: serviceRole ? null : by, name: `search ${serviceRole} ${q}`, scopes: ['knowledge:read'], serviceRole, createdBy: by, createdAt: new Date(now), expiresAt: new Date(now + 86_400_000) }
      const { token } = await inOrg('pia', (tx) => insertToken(tx, row as Parameters<typeof insertToken>[1]))
      const res = await p.app.call(null, 'GET', p.of(p.project.id, `/knowledge/search?q=${q}`), undefined, { authorization: `Bearer ${token}` })
      return { status: res.status, ids: ((res.body.hits ?? []) as KnowledgeHit[]).map((h) => h.fileId), said: res.text.includes(SECRET) }
    }
    expect(await search(null, SECRET)).toMatchObject({ status: 200, ids: expect.arrayContaining([own.id, other.id]), said: true })
    expect(await search('admin', 'budget')).toEqual({ status: 200, ids: [shared.id], said: false })
    expect(await search('admin', SECRET)).toEqual({ status: 200, ids: [], said: false })
  })

  test('puts what does not count any more after what does, over both places', async () => {
    const old = await p.note(p.P.pia, area, `${SECRET}-old.md`, `# Old\n\nSeptember, September, September: too much.\n`)
    const now = await p.note(p.P.eddie, p.project.id, 'september.md', '# September\n\nThe September numbers.\n')
    await p.runJobs()
    expect((await searched('pia', 'September')).hits.map((h) => h.fileId)).toEqual(expect.arrayContaining([old.id, now.id]))
    const gone = await call('pia', 'PUT', p.org(`/knowledge/${old.id}/withdrawal`), { withdrawn: { reason: 'no_longer_applies' } })
    expect({ status: gone.status, error: gone.body?.error }).toEqual({ status: 200, error: undefined })
    const hits = (await searched('pia', 'September')).hits
    expect(hits.map((h) => h.fileId)).toEqual([now.id, old.id])
    expect(hits[1]!.withdrawn?.reason).toBe('no_longer_applies')
    // the tools leave it out, and say how many
    const asked = await found(await agent.program(p.P.pia), 'September')
    expect([asked.hits.map((h) => h.fileId), asked.result.withdrawnLeftOut]).toEqual([[now.id], 1])
    const with_ = await found(await agent.program(p.P.pia), 'September', { includeWithdrawn: true })
    expect(with_.hits.map((h) => h.fileId)).toEqual([now.id, old.id])
  })

  test('a model reads them only where the answer is for its person alone', async () => {
        const search = () => inOrg('pia', (tx) => createPgKnowledgeRetriever().search(tx, { projectId: p.project.id, viewerId: p.P.pia.userId, query: SECRET }))
    expect((await search()).length).toBeGreaterThan(0)
    expect(await forModel(UNKNOWN_MODEL, search)).toEqual([])
    expect((await withPrivateArea(() => forModel(UNKNOWN_MODEL, search))).length).toBeGreaterThan(0)
    expect(await withoutPrivateArea(() => withPrivateArea(() => forModel(UNKNOWN_MODEL, search)))).toEqual([])
    // somebody else is asked for in the person's transaction
    expect(await inOrg('pia', (tx) => createPgKnowledgeRetriever().search(tx, { projectId: p.project.id, viewerId: p.P.eddie.userId, query: SECRET }))).toEqual([])
    expect(await inOrg('eddie', (tx) => createPgKnowledgeRetriever().search(tx, { projectId: p.project.id, viewerId: p.P.pia.userId, query: SECRET }))).toEqual(await search())
  })
})

describe('a tool', () => {
  test('reads them for a program and for a chat of their person, and says that nobody else sees them', async () => {
    for (const who of [await agent.program(p.P.pia), await agent.turn(p.P.pia)]) {
      const all = await found(who)
      expect(new Set(all.hits.map((h) => h.fileId))).toEqual(new Set([shared.id, own.id, other.id]))
      // the project as the caller knows it, not the area behind it
      expect(all.hits.map((h) => [h.fileId, h.projectId, h.private ?? false])).toEqual(expect.arrayContaining([[own.id, p.project.id, true], [shared.id, p.project.id, false]]))
      expect(all.text).toContain('only the person who asks sees it')
      expect(all.text).toContain('Say so in your answer when you use one')

      const file = await agent.tool(who, 'read_knowledge_file', { fileId: own.id })
      expect(file).toMatchObject({ code: null, result: { fileId: own.id, private: true } })
      expect(file.text).toStartWith('_This page is private: only the person who asks sees it ("Only you").')
      expect(file.text).toContain(`The ${SECRET} budget`)
      expect(await agent.tool(who, 'read_spec_document', { document: own.documentId })).toMatchObject({ code: null, result: { id: own.documentId, private: true } })
      expect(await agent.tool(who, 'read_knowledge_outline', { fileId: own.id })).toMatchObject({ code: null, result: { fileId: own.id, private: true } })

      const open = await agent.tool(who, 'read_knowledge_file', { fileId: shared.id })
      expect([open.code, 'private' in open.result, open.text.includes('private')]).toEqual([null, false, false])
    }
    // the call is noted at the project
    const rows = (await p.w.t.admin`select details from audit_events where org_id = ${p.A} and action = 'mcp.tool_called' and actor_id = ${p.P.pia.userId}`) as Array<{ details: { projectId?: string } }>
    expect(rows.length).toBeGreaterThan(5)
    expect(rows.filter((r) => r.details.projectId === area)).toEqual([])
  })

  test('finds nothing of them for anybody else, nor for what runs as their person for others', async () => {
    const callers: Array<[string, Caller]> = [
      ...(await Promise.all(EVERYBODY_ELSE.flatMap((who) => [agent.program(p.P[who]).then((t): [string, Caller] => [`${who}'s program`, t]), agent.turn(p.P[who]).then((t): [string, Caller] => [`${who}'s chat`, t])]))),
      ['an automation of hers', await agent.turn(p.P.pia, { automation: true })],
      ['a job of hers', await agent.job(p.P.pia)],
    ]
    for (const [who, caller] of callers) {
      const all = await found(caller)
      expect({ who, hits: all.hits.map((h) => h.fileId), said: all.text.includes(SECRET) }).toEqual({ who, hits: [shared.id], said: false })
      const none = await found(caller, SECRET)
      expect({ who, hits: none.hits, more: Object.keys(none.result) }).toEqual({ who, hits: [], more: ['hits'] })
      for (const [name, args] of [['read_knowledge_file', { fileId: own.id }], ['read_knowledge_outline', { fileId: own.id }], ['read_spec_document', { document: own.documentId }]] as const) {
        const answer = await agent.tool(caller, name, args)
        const nothing = await agent.tool(caller, name, 'fileId' in args ? { fileId: Bun.randomUUIDv7() } : { document: Bun.randomUUIDv7() })
        expect({ who, name, code: answer.code }).toEqual({ who, name, code: 'not_found' })
        expect(answer.text.replace(own.id, 'ID').replace(own.documentId, 'ID')).toBe(nothing.text.replace(/[0-9a-f-]{36}/, 'ID'))
      }
    }
  })

  test('is for its person alone only in a chat of theirs and for a program of theirs', () => {
    const principal = { kind: 'oauth', clientId: 'some-client' } as McpToolContext['principal']
    const agentClient = { kind: 'oauth', clientId: 'nexgile-specs-agent' } as McpToolContext['principal']
    const turn = { orgId: 'o', chatId: 'c', messageId: 'm' }
    const at = { orgId: 'o' } as never
    expect(answersItsPersonAlone({ principal })).toBe(true)
    expect(answersItsPersonAlone({ principal: { kind: 'api_token', clientId: 'api_token' } as never })).toBe(true)
    expect(answersItsPersonAlone({ principal: agentClient, agentTurn: turn })).toBe(true)
    // a person goes on with the chat of a run: the answer is theirs, and a note for the next run waits for them
    expect(answersItsPersonAlone({ principal: agentClient, agentTurn: { ...turn, afterRun: { automationId: 'a', runId: 'r' } } })).toBe(true)
    for (const [what, ctx] of Object.entries({
      'an automation': { agentTurn: { ...turn, automation: {} as never } },
      'a recovery run': { agentTurn: { ...turn, recovery: {} as never } },
      'a job': { agentJob: at },
      'a test': { testTurn: at },
      'a session through a program': { programTurn: at },
      "Studio's assistant": { studioTurn: at },
      'a token of the platform that is bound to nothing': {},
    }))
      expect({ what, alone: answersItsPersonAlone({ principal: agentClient, ...ctx }) }).toEqual({ what, alone: false })
    expect(answersItsPersonAlone({ principal: { kind: 'oauth', clientId: 'nexgile-cowork' } as never, cowork: at })).toBe(false)
    expect(answersItsPersonAlone({ principal: { kind: 'oauth', clientId: 'nexgile-cowork' } as never })).toBe(false)
  })
})

describe('what an agent writes', () => {
  const change = (documentId: string, exact: string, text: string, extra: Record<string, unknown> = {}) => ({ document: documentId, kind: 'replace', quote: { exact }, text, note: 'Clearer', ...extra })

  test('into a private page is there at once, for its person alone; the project hears nothing', async () => {
    const turn = await agent.turn(p.P.pia)
    expect((await agent.tool(turn, 'read_knowledge_file', { fileId: other.id })).code).toBeNull()
    expect((await agent.tool(turn, 'read_knowledge_file', { fileId: own.id })).code).toBeNull()
    const done = await agent.tool(turn, 'suggest_spec_change', change(own.documentId, 'The budget grows.', `The ${SECRET} budget grows in May.`))
    expect({ code: done.code, text: done.code ? done.text : '' }).toEqual({ code: null, text: '' })
    expect(await suggestions(own.documentId)).toEqual([{ author: p.P.pia.userId, text: expect.stringContaining(SECRET), status: 'pending' }])
    expect(await held('pia')).toEqual([])
    // it rests on her own pages alone, so there is nothing to mark it with
    expect(await inOrg('pia', (tx) => restrictedUnder(tx, [own.documentId]))).toEqual([])
    const comment = await agent.tool(turn, 'comment_on_document', { document: own.documentId, quote: { exact: 'twice the budget' }, body: `Is ${SECRET} sure?` })
    expect({ code: comment.code, text: comment.code ? comment.text : '' }).toEqual({ code: null, text: '' })
    for (const who of EVERYBODY_ELSE) {
      expect((await call(who, 'GET', p.org(`/documents/${own.documentId}/suggestions`))).status).toBe(404)
      const activity = await call(who, 'GET', p.of(p.project.id, '/activity'))
      expect({ who, said: activity.text.includes(SECRET) || activity.text.includes(own.documentId) }).toEqual({ who, said: false })
    }
  })

  test('into the page of somebody else is refused as for one that is not there; an automation of its person too', async () => {
    for (const caller of [await agent.turn(p.P.eddie), await agent.program(p.P.owner), await agent.turn(p.P.pia, { automation: true })])
      expect((await agent.tool(caller, 'suggest_spec_change', change(own.documentId, 'The budget grows.', 'x'))).code).toBe('not_found')
    expect(await suggestions(own.documentId)).toHaveLength(1)
  })

  /** A page of the project that is only commented on. */
  let prices: NoteFile
  const remark = (body: string) => ({ document: prices.documentId, quote: { exact: 'twelve euros' }, body })
  beforeAll(async () => {
    prices = await p.note(p.P.eddie, p.project.id, 'prices.md', '# Prices\n\nA lamp costs twelve euros.\n')
  })

  test('into the project from a private page waits until its person says so', async () => {
    for (const caller of [await agent.turn(p.P.pia), await agent.program(p.P.pia)]) {
      expect((await agent.tool(caller, 'read_knowledge_file', { fileId: own.id })).code).toBeNull()
      const before = await suggestions(shared.documentId)
      const asked = await agent.tool(caller, 'suggest_spec_change', change(shared.documentId, 'The budget of the shop is agreed in May.', `The ${SECRET} budget is agreed in May.`))
      expect(asked.code).toBe('needs_person')
      expect(asked.text).toMatch(/rests on (a knowledge file|\d knowledge files) that only 1 of the 7 people of this project may read/)
      expect(asked.text).not.toContain(own.name)
      const comment = await agent.tool(caller, 'comment_on_document', remark(`And ${SECRET}?`))
      expect(comment.code).toBe('needs_person')
      expect(await suggestions(shared.documentId)).toEqual(before)
      expect((await held('pia')).length).toBe(2)
      for (const who of EVERYBODY_ELSE) expect(await held(who)).toEqual([])
      const [first, second] = (await held('pia')).toSorted((a, b) => (a.tool === 'suggest_spec_change' ? -1 : b.tool === 'suggest_spec_change' ? 1 : 0))
      const decide = (ids: string[], choice: string) => call('pia', 'POST', p.of(p.project.id, '/held-texts/decide'), { ids, choice })
      expect((await decide([second!.id], 'cancel')).status).toBe(200)
      const sent = await decide([first!.id], 'send')
      expect(sent.body.texts[0]).toMatchObject({ state: 'sent', result: { code: 'ok' } })
      expect(await suggestions(shared.documentId)).toHaveLength(before.length + 1)
    }
    expect(await p.w.t.admin`select id from spec_comment_threads where document_id = ${prices.documentId}`).toHaveLength(0)
  })

  test('in the chat of one project goes nowhere into another one, the area of the same person there neither', async () => {
    const second = await secondProject('CHAT')
    const there = await p.note(p.P.pia, second.area, `${SECRET}-there.md`, `# There\n\n${SECRET} is in the depot.\n`)
    const plain = await p.note(p.P.owner, second.id, 'depot.md', '# Depot\n\nThe depot is in Ghent.\n')
    const turn = await agent.turn(p.P.pia)
    for (const [page, exact] of [[there, 'is in the depot'], [plain, 'The depot is in Ghent.']] as const) {
      expect((await agent.tool(turn, 'suggest_spec_change', change(page.documentId, exact, 'x'))).code).toBe('forbidden')
      expect(await suggestions(page.documentId)).toEqual([])
    }
  })

  test('waits also when the call only names a private page as what it rests on', async () => {
    const asked = await agent.tool(await agent.turn(p.P.pia), 'comment_on_document', remark(`See file ${own.id}.`))
    expect({ code: asked.code, text: asked.text }).toEqual({ code: 'needs_person', text: expect.stringContaining('a knowledge file that only 1 of the 7 people of this project may read') })
    // for everybody else it is an id as any other: nothing waits, and nothing is said about it
    const said = await agent.tool(await agent.turn(p.P.eddie), 'comment_on_document', remark(`See file ${own.id}.`))
    expect({ code: said.code, text: said.code ? said.text : '' }).toEqual({ code: null, text: '' })
    await call('pia', 'POST', p.of(p.project.id, '/held-texts/decide'), { ids: (await held('pia')).map((t) => t.id), choice: 'cancel' })
  })

  test('into a private page from a restricted file leaves the mark there, and it is on the page that is published', async () => {
    const label = Bun.randomUUIDv7()
    await p.w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule, position, asks) values (${label}, ${p.A}, 'Confidential', 'own', 'allow', 1, true)`
    const terms = await p.note(p.P.eddie, p.project.id, 'terms.md', '# Terms\n\nWe pay in thirty days.\n')
    const draft = await p.note(p.P.pia, area, `${SECRET}-draft.md`, '# Draft\n\nWe pay late.\n')
    await p.runJobs()
    await p.w.t.admin`update knowledge_files set label_id = ${label} where id = ${terms.id}`
    const turn = await agent.turn(p.P.pia)
    expect((await agent.tool(turn, 'read_knowledge_file', { fileId: terms.id })).code).toBeNull()
    const done = await agent.tool(turn, 'suggest_spec_change', change(draft.documentId, 'We pay late.', 'We pay in thirty days.'))
    expect({ code: done.code, text: done.code ? done.text : '' }).toEqual({ code: null, text: '' })
    const under = (documentId: string) => inOrg('pia', async (tx) => (await restrictedUnder(tx, [documentId])).map((f) => f.id))
    expect(await under(draft.documentId)).toEqual([terms.id])
    const [suggestion] = (await call('pia', 'GET', p.org(`/documents/${draft.documentId}/suggestions`))).body.items as Array<{ id: string }>
    expect((await call('pia', 'POST', p.org(`/suggestions/${suggestion!.id}/accept`), {})).status).toBe(200)
    const published = await call('pia', 'POST', p.org(`/knowledge/${draft.id}/publish`), { to: { kind: 'knowledge' }, name: 'paying.md' })
    expect({ status: published.status, error: published.body.error }).toEqual({ status: 200, error: undefined })
    expect(await under(published.body.documentId)).toEqual([terms.id])
    await p.w.t.admin`update knowledge_files set label_id = null where id = ${terms.id}`
  })
})

describe('Ask the agent', () => {
  const aboutOwn = () => ({ context: { kind: 'knowledgeFile', fileId: own.id } })
  const sentText = (request: unknown) => JSON.stringify(request)

  test('answers its person about a private page, with a sign on the answer and its links until the page is published', async () => {
    const mine = await p.note(p.P.pia, area, `${SECRET}-idea.md`, `# Idea\n\nThe ${SECRET} idea.\n`)
    await p.runJobs()
    const asked = await agent.ask(p.P.pia, { context: { kind: 'knowledgeFile', fileId: mine.id }, references: [{ kind: 'document', id: other.documentId }] })
    expect(sentText(asked.request)).toContain(`The ${SECRET} idea.`)
    expect(sentText(asked.request)).toContain('is the budget real?')
    const answer = await asked.end(`It is an idea [kb:${mine.id}], and a note [doc:${mine.documentId}]. The shop has [kb:${shared.id}].`)
    expect(answer.privateFiles).toBe(2)
    expect(answer.citations.map((c) => [c.kind, 'private' in c && c.private])).toEqual([['kb', true], ['doc', true], ['kb', false]])

    const published = await call('pia', 'POST', p.org(`/knowledge/${mine.id}/publish`), { to: { kind: 'knowledge' }, name: 'idea.md' })
    expect(published.status).toBe(200)
    const again = ((await call('pia', 'GET', p.org(`/agent-chats/${asked.chatId}`))).body.messages as Array<typeof answer>).find((m) => m.id === asked.messageId)!
    expect(again.privateFiles).toBe(1)
    expect(again.citations.filter((c) => c.kind === 'kb').map((c) => 'private' in c)).toEqual([false, false])
  })

  test('of somebody else gets no word of it, and no question may be about it', async () => {
    for (const who of EVERYBODY_ELSE.filter((x) => x !== 'look')) {
      const asked = await agent.ask(p.P[who])
      expect({ who, said: sentText(asked.request).includes(SECRET) }).toEqual({ who, said: false })
      expect((await asked.end('In May.')).privateFiles).toBeUndefined()
      for (const body of [aboutOwn(), { references: [{ kind: 'knowledgeFile', id: own.id }] }, { references: [{ kind: 'document', id: own.documentId }] }, { context: { kind: 'document', documentId: own.documentId } }])
        await expect(agent.ask(p.P[who], body)).rejects.toMatchObject({ status: 404 })
    }
  })

  test("of an automation's run gets nothing of the page that its question is about, as its person neither", async () => {
    const request = await agent.automated(p.P.pia, own.id)
    expect([sentText(request).includes(SECRET), sentText(request).includes('budget')]).toEqual([false, true])
    expect(sentText(await agent.automated(p.P.pia, shared.id))).toContain('agreed in May')
    // one that its person keeps for themselves after the question was stored, before the answer began
    const late = await p.note(p.P.pia, p.project.id, `${SECRET}-late.md`, `# Late\n\n${SECRET} is late with the budget.\n`)
    const kept = async () => expect((await call('pia', 'POST', p.org(`/knowledge/${late.id}/keep-private`))).status).toBe(200)
    expect(sentText(await agent.automated(p.P.pia, late.id, kept))).not.toContain(SECRET)
  })

  test('is not given a private page as the source of a job, whose result the project gets', async () => {
    const { spec } = await inOrg('eddie', (tx) => createSpec(tx, p.sctx, { userId: p.P.eddie.userId, source: 'person' }, p.project.id, { name: 'Budget', type: 'feature', markdown: { requirements: '# Requirements\n' } }))
    const start = (sources: unknown[]) => call('pia', 'POST', p.of(p.project.id, '/agent-jobs'), { kind: 'draft', target: 'requirements', specId: spec.id, sources })
    for (const source of [{ kind: 'knowledgeFile', id: own.id }, { kind: 'document', id: own.documentId }]) {
      const res = await start([{ kind: 'knowledgeFile', id: shared.id }, source])
      expect({ status: res.status, details: res.body.error?.details }).toEqual({ status: 404, details: { reason: 'source_not_found', index: 1 } })
    }
    const started = await start([{ kind: 'knowledgeFile', id: shared.id }])
    expect({ status: started.status, error: started.body.error }).toEqual({ status: 202, error: undefined })
  })

  test('is shared with others only after its person was asked about the private page', async () => {
    const asked = await agent.ask(p.P.pia, aboutOwn())
    await asked.end('It is twice as much.')
    const made = await call('eddie', 'POST', p.of(p.project.id, '/work-items'), { title: 'Agree on the budget' })
    const item = (made.body.item?.key ?? made.body.key) as string
    const share = (body: Record<string, unknown> = {}) => call('pia', 'POST', p.org(`/agent-chats/${asked.chatId}/shares`), { item, ...body })
    const first = await share()
    expect({ status: first.status, reason: first.body.error?.details?.reason }).toEqual({ status: 409, reason: 'restricted_sources' })
    expect(JSON.stringify(first.body)).not.toContain(own.name)
  })
})
