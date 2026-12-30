/**
 * AGT-5 (#653) on PostgreSQL: a person's chat history in Ask the agent, from the routes to the records.
 *
 * - Rename, Pin and Archive (`PATCH …/agent-chats/:chatId`): the title as one line of 1 to 200 characters (emoji and
 *   other scripts, line breaks and bidirectional controls), pinning at most 10 per person and project (also when two
 *   pins race), archiving unpins and pinning brings a chat back, none of it moves the chat (`updatedAt`), and a body
 *   that names nothing or contradicts itself is refused.
 * - The list: pinned chats first, then the others newest first, its cursor across the two groups, and `archived`
 *   (left out, with the others, or alone); a question sent to an archived chat brings it back.
 * - Marks: `unread` once an answer finished (done or failed, not canceled) after the person last read the chat; the
 *   read mark (`POST …/read`) and a question they send clear it; `streaming` while an answer is written.
 * - Download as Markdown (`GET …/export.md`): every message in order, citations as links into the app, a question's
 *   files and items by name, the time zone asked for, the file name, and the headers of a download.
 * - Ownership: another member, a viewer, an admin and a person of another organisation get the same 404 as for a chat
 *   that is not there, on every new route; a deleted chat is not found either.
 * - None of these is behind the kill switch `specs.agent_chat`, and none writes an audit row.
 *
 * Run by `bun run test:platform history` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, AgentChat, SentAgentChatMessage } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { addMember, orgsWorld, twoOrgs, type Person, type OrgsWorld, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { keyOf } from '../../work-items/records.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { finishTurn, type AgentChatEnv, type AgentChatTurnStart } from '../service.ts'

setDefaultTimeout(30_000)

const REQUIREMENTS = ['# Requirements Document: Sign-in', '', '## Requirements', '', '### Requirement 1: Two steps', '', 'The system SHALL ask for a code.', ''].join('\n')

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let env: AgentChatEnv
let A = ''
let projectId = ''
let otherProjectId = ''
let docId = ''
let itemKey = ''
let orgSlug = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const flag = { on: true }
const CFG: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 500, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'agh')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'History', key: 'AGH', description: 'AGT-5', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.admin.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, project.id, { name: 'Sign-in', type: 'feature', markdown: { requirements: REQUIREMENTS } })
      docId = made.documents.find((d) => d.kind === 'requirements')!.id
      const item = await createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, actor, project.id, { title: 'Ask for the code', specId: made.spec.id })
      itemKey = keyOf(item)
      const other = await createProject(tx, sctx, actor, { name: 'Other', key: 'AGI', description: 'AGT-5', visibility: 'private' })
      otherProjectId = other.id
      await putMember(tx, sctx, actor, other.id, P.editor.userId, 'editor')
    },
    { userId: P.owner.userId },
  )
  orgSlug = ((await w.t.admin`select slug from organizations where id = ${A}`) as Array<{ slug: string }>)[0]!.slug
  api = w.app()
  await shareAiConnection(api, P.owner, A)
  env = {
    ...agentChatEnvOf(api.deps),
    config: CFG,
    now: () => w.clock.now,
    flagEnabled: () => flag.on,
    startTurn: (t: AgentChatTurnStart) => void t,
    stopTurn: async () => undefined,
  }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  await w?.close()
}, 60_000)

// each test its own app: the route rules (60 changes a minute per person) count only its own requests
beforeEach(() => {
  api = w.app()
  flag.on = true
})

const chatsPath = (project = projectId) => `/api/v1/orgs/${A}/spec-projects/${project}/agent-chats`
const chatPath = (id: string) => `/api/v1/orgs/${A}/agent-chats/${id}`
const tick = (ms = 1000) => void (w.clock.now += ms)

async function newChat(who: Person, project = projectId): Promise<string> {
  const res = await api.call(who, 'POST', chatsPath(project), {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  tick()
  return res.body.chat.id as string
}

async function ask(who: Person, chatId: string, text: string): Promise<SentAgentChatMessage> {
  const res = await api.call(who, 'POST', `${chatPath(chatId)}/messages`, { text })
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  tick()
  return SentAgentChatMessage.parse(res.body)
}

async function finish(messageId: string, status: 'done' | 'failed' | 'canceled', text = 'Two steps.') {
  const done = await finishTurn(env, { orgId: A, messageId, status, text, ...(status === 'failed' ? { errorCode: 'turn_failed' as const } : {}) })
  if (!done) throw new Error('the turn did not finish')
  tick()
  return done.message
}

async function patch(who: Person, chatId: string, body: Record<string, unknown>) {
  const res = await api.call(who, 'PATCH', chatPath(chatId), body)
  tick()
  return res
}

async function chatOf(who: Person, chatId: string): Promise<AgentChat> {
  const res = await api.call(who, 'GET', chatPath(chatId))
  if (res.status !== 200) throw new Error(`get answered ${res.status} ${res.text}`)
  return AgentChat.parse(res.body.chat)
}

async function list(who: Person, query = 'limit=100', project = projectId): Promise<AgentChat[]> {
  const res = await api.call(who, 'GET', `${chatsPath(project)}?${query}`)
  if (res.status !== 200) throw new Error(`list answered ${res.status} ${res.text}`)
  return (res.body.items as unknown[]).map((x) => AgentChat.parse(x))
}

/** A fresh person of organisation A with a role on the project, so their pins and list start empty. */
async function freshEditor(tag: string): Promise<Person> {
  const p = await w.signIn(`agh-${tag}-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, p, 'editor')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, p.userId, 'editor'), { userId: P.owner.userId })
  return p
}

// ── Rename ──────────────────────────────────────────────────────────────────

describe('Rename', () => {
  test('the owner renames a chat; the title is kept, shown in the list, and the chat does not move', async () => {
    const chatId = await newChat(P.editor)
    await ask(P.editor, chatId, 'How does sign-in work?')
    const before = await chatOf(P.editor, chatId)
    const res = await patch(P.editor, chatId, { title: 'Sign-in review' })
    expect(res.status).toBe(200)
    expect(res.body.chat).toMatchObject({ id: chatId, title: 'Sign-in review', updatedAt: before.updatedAt })
    expect((await chatOf(P.editor, chatId)).title).toBe('Sign-in review')
    expect((await list(P.editor)).find((x) => x.id === chatId)?.title).toBe('Sign-in review')
  })

  test('a title is one line: line breaks and tabs become spaces, bidirectional controls go, the ends are trimmed', async () => {
    const chatId = await newChat(P.editor)
    const res = await patch(P.editor, chatId, { title: '  Plan\nfor\t\tQ1 \u202Eevil\u202C  ' })
    expect([res.status, res.body.chat.title]).toEqual([200, 'Plan for Q1 evil'])
  })

  test('emoji and other scripts count as characters: 200 are taken, 201 are refused', async () => {
    const chatId = await newChat(P.editor)
    const two = '👩‍💻'.length // a sequence of UTF-16 units; the limit counts code points
    expect(two).toBeGreaterThan(2)
    const emoji = '😀'.repeat(AGENT_CHAT_LIMITS.titleChars)
    const ok = await patch(P.editor, chatId, { title: emoji })
    expect([ok.status, [...ok.body.chat.title].length]).toEqual([200, AGENT_CHAT_LIMITS.titleChars])
    const cjk = await patch(P.editor, chatId, { title: '登录流程の見直し — مراجعة' })
    expect([cjk.status, cjk.body.chat.title]).toEqual([200, '登录流程の見直し — مراجعة'])
    const over = await patch(P.editor, chatId, { title: 'x'.repeat(AGENT_CHAT_LIMITS.titleChars + 1) })
    expect([over.status, over.body.error.code]).toEqual([400, 'validation_failed'])
    expect((await chatOf(P.editor, chatId)).title).toBe('登录流程の見直し — مراجعة')
  })

  test('an empty title, spaces only, or controls only are refused; so is a body that names nothing or pins and archives at once', async () => {
    const chatId = await newChat(P.editor)
    for (const body of [{ title: '' }, { title: '   ' }, { title: '\u202E\u202C' }, {}, { pinned: true, archived: true }, { title: 5 }, { pinned: 'yes' }, { name: 'x' }]) {
      const res = await patch(P.editor, chatId, body)
      expect({ body, status: res.status, code: res.body.error?.code }).toEqual({ body, status: 400, code: 'validation_failed' })
    }
  })
})

// ── Pin ─────────────────────────────────────────────────────────────────────

describe('Pin', () => {
  test('pinned chats come first, newest first among them; pinning again keeps the first time; unpinning puts it back', async () => {
    const who = await freshEditor('pin')
    const a = await newChat(who)
    const b = await newChat(who)
    const cc = await newChat(who)
    expect((await list(who)).map((x) => x.id)).toEqual([cc, b, a])
    const pinned = await patch(who, a, { pinned: true })
    expect(pinned.status).toBe(200)
    expect(pinned.body.chat.pinnedAt).not.toBeNull()
    expect((await list(who)).map((x) => x.id)).toEqual([a, cc, b])
    const again = await patch(who, a, { pinned: true })
    expect(again.body.chat.pinnedAt).toBe(pinned.body.chat.pinnedAt)
    await patch(who, b, { pinned: true })
    // both pinned: by their last question or answer, as the others
    expect((await list(who)).map((x) => x.id)).toEqual([b, a, cc])
    const unpinned = await patch(who, a, { pinned: false })
    expect(unpinned.body.chat.pinnedAt).toBeNull()
    expect((await list(who)).map((x) => x.id)).toEqual([b, cc, a])
  })

  test('the cursor goes from the pinned chats to the others without losing or repeating one', async () => {
    const who = await freshEditor('cursor')
    const ids: string[] = []
    for (let i = 0; i < 7; i++) ids.push(await newChat(who))
    await patch(who, ids[1]!, { pinned: true })
    await patch(who, ids[4]!, { pinned: true })
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const res = await api.call(who, 'GET', `${chatsPath()}?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      expect(res.status).toBe(200)
      seen.push(...res.body.items.map((x: { id: string }) => x.id))
      cursor = res.body.nextCursor
    } while (cursor)
    expect(seen).toEqual([ids[4], ids[1], ids[6], ids[5], ids[3], ids[2], ids[0]])
    // a cursor made before AGT-5 (`<updated_at>|<id>`) still reads on among the chats that are not pinned
    const sixth = await chatOf(who, ids[5]!)
    const legacy = Buffer.from(`${sixth.updatedAt}|${ids[5]}`, 'utf8').toString('base64url')
    const res = await api.call(who, 'GET', `${chatsPath()}?limit=100&cursor=${legacy}`)
    expect(res.body.items.map((x: { id: string }) => x.id)).toEqual([ids[3], ids[2], ids[0]])
    const bad = await api.call(who, 'GET', `${chatsPath()}?cursor=${Buffer.from('2|x|y').toString('base64url')}`)
    expect([bad.status, bad.body.error.code]).toEqual([400, 'validation_failed'])
  })

  test(`at most ${AGENT_CHAT_LIMITS.pinnedChats} pinned chats per person and project; another project and another person count apart`, async () => {
    const who = await freshEditor('limit')
    const ids: string[] = []
    for (let i = 0; i <= AGENT_CHAT_LIMITS.pinnedChats; i++) ids.push(await newChat(who))
    for (const id of ids.slice(0, AGENT_CHAT_LIMITS.pinnedChats)) expect((await patch(who, id, { pinned: true })).status).toBe(200)
    const over = await patch(who, ids.at(-1)!, { pinned: true })
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'pinned_chats', max: AGENT_CHAT_LIMITS.pinnedChats }])
    expect((await chatOf(who, ids.at(-1)!)).pinnedAt).toBeNull()
    // pinning one already pinned is no new pin
    expect((await patch(who, ids[0]!, { pinned: true })).status).toBe(200)
    // a deleted pinned chat no longer counts
    expect((await api.call(who, 'DELETE', chatPath(ids[0]!))).status).toBe(204)
    expect((await patch(who, ids.at(-1)!, { pinned: true })).status).toBe(200)
    // the editor's own pins are theirs
    const mine = await newChat(P.editor)
    expect((await patch(P.editor, mine, { pinned: true })).status).toBe(200)
  })

  test('two pins at once for the last free place: one is taken, the other refused', async () => {
    const who = await freshEditor('race')
    const ids: string[] = []
    for (let i = 0; i < AGENT_CHAT_LIMITS.pinnedChats + 1; i++) ids.push(await newChat(who))
    for (const id of ids.slice(0, AGENT_CHAT_LIMITS.pinnedChats - 1)) await patch(who, id, { pinned: true })
    const [x, y] = await Promise.all([api.call(who, 'PATCH', chatPath(ids.at(-2)!), { pinned: true }), api.call(who, 'PATCH', chatPath(ids.at(-1)!), { pinned: true })])
    expect([x.status, y.status].sort()).toEqual([200, 422])
    const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_agent_chats where user_id = ${who.userId} and pinned_at is not null`) as Array<{ n: number }>
    expect(n).toBe(AGENT_CHAT_LIMITS.pinnedChats)
  })
})

// ── Archive ─────────────────────────────────────────────────────────────────

describe('Archive', () => {
  test('an archived chat leaves the list unless asked for; archiving unpins; unarchiving brings it back', async () => {
    const who = await freshEditor('archive')
    const a = await newChat(who)
    const b = await newChat(who)
    await patch(who, a, { pinned: true })
    const archived = await patch(who, a, { archived: true })
    expect(archived.status).toBe(200)
    expect(archived.body.chat).toMatchObject({ pinnedAt: null })
    expect(archived.body.chat.archivedAt).not.toBeNull()
    expect((await list(who)).map((x) => x.id)).toEqual([b])
    expect((await list(who, 'archived=include')).map((x) => x.id)).toEqual([b, a])
    expect((await list(who, 'archived=only')).map((x) => x.id)).toEqual([a])
    expect((await api.call(who, 'GET', `${chatsPath()}?archived=all`)).status).toBe(400)
    // archiving again keeps the first time; the chat still opens
    expect((await patch(who, a, { archived: true })).body.chat.archivedAt).toBe(archived.body.chat.archivedAt)
    expect((await chatOf(who, a)).archivedAt).toBe(archived.body.chat.archivedAt)
    const back = await patch(who, a, { archived: false })
    expect(back.body.chat).toMatchObject({ archivedAt: null, pinnedAt: null })
    expect((await list(who)).map((x) => x.id)).toEqual([b, a])
  })

  test('pinning an archived chat brings it back pinned; rename and archive go together', async () => {
    const who = await freshEditor('pinback')
    const a = await newChat(who)
    await patch(who, a, { archived: true, title: 'Old plan' })
    expect((await chatOf(who, a)).title).toBe('Old plan')
    const res = await patch(who, a, { pinned: true })
    expect(res.body.chat.archivedAt).toBeNull()
    expect(res.body.chat.pinnedAt).not.toBeNull()
    expect((await list(who)).map((x) => x.id)).toEqual([a])
  })

  test('a question sent to an archived chat brings it back to the list', async () => {
    const who = await freshEditor('askback')
    const a = await newChat(who)
    await patch(who, a, { archived: true })
    const sent = await ask(who, a, 'One more thing about sign-in?')
    await finish(sent.messageId, 'done')
    expect((await list(who)).map((x) => x.id)).toEqual([a])
  })
})

// ── Marks ───────────────────────────────────────────────────────────────────

describe('Working and unread marks', () => {
  test('streaming while the answer is written; unread once it ended; read clears it; the next finished answer marks it again', async () => {
    const chatId = await newChat(P.editor)
    expect((await chatOf(P.editor, chatId)).unread).toBe(false)
    const sent = await ask(P.editor, chatId, 'What does sign-in need?')
    let now = (await list(P.editor)).find((x) => x.id === chatId)!
    expect([now.streaming, now.unread]).toEqual([true, false])
    await finish(sent.messageId, 'done')
    now = (await list(P.editor)).find((x) => x.id === chatId)!
    expect([now.streaming, now.unread]).toEqual([false, true])
    expect((await chatOf(P.editor, chatId)).unread).toBe(true)
    const read = await api.call(P.editor, 'POST', `${chatPath(chatId)}/read`)
    expect([read.status, read.text]).toEqual([204, ''])
    expect((await chatOf(P.editor, chatId)).unread).toBe(false)
    // reading twice is harmless
    expect((await api.call(P.editor, 'POST', `${chatPath(chatId)}/read`)).status).toBe(204)
    const next = await ask(P.editor, chatId, 'And the lockout?')
    expect((await chatOf(P.editor, chatId)).unread).toBe(false)
    await finish(next.messageId, 'done')
    expect((await chatOf(P.editor, chatId)).unread).toBe(true)
  })

  test('a failed answer marks the chat unread; a canceled one does not', async () => {
    const failed = await newChat(P.editor)
    await finish((await ask(P.editor, failed, 'Will this fail?')).messageId, 'failed')
    expect((await chatOf(P.editor, failed)).unread).toBe(true)
    const canceled = await newChat(P.editor)
    await finish((await ask(P.editor, canceled, 'Cancel me?')).messageId, 'canceled')
    expect((await chatOf(P.editor, canceled)).unread).toBe(false)
  })

  test("sending a question marks the earlier answers read; an answer that finished on an instance whose clock runs ahead is read too", async () => {
    const chatId = await newChat(P.editor)
    const first = await ask(P.editor, chatId, 'First?')
    await finish(first.messageId, 'done')
    expect((await chatOf(P.editor, chatId)).unread).toBe(true)
    const second = await ask(P.editor, chatId, 'Second?')
    expect((await chatOf(P.editor, chatId)).unread).toBe(false)
    await finish(second.messageId, 'done')
    // the runner's instance wrote a finish time ahead of this one's clock
    await w.t.admin`update spec_agent_chat_messages set finished_at = finished_at + interval '5 minutes' where id = ${second.messageId}`
    expect((await api.call(P.editor, 'POST', `${chatPath(chatId)}/read`)).status).toBe(204)
    expect((await chatOf(P.editor, chatId)).unread).toBe(false)
  })
})

// ── Download as Markdown ────────────────────────────────────────────────────

describe('Download as Markdown', () => {
  test('every message in order with its time, citations as links into the app, and the headers of a download', async () => {
    const chatId = await newChat(P.editor)
    await patch(P.editor, chatId, { title: 'Sign-in: review / plan?' })
    const first = await ask(P.editor, chatId, 'What does sign-in need?')
    await finish(first.messageId, 'done', `It needs a code [doc:${docId}#requirement-1-two-steps], tracked in [item:${itemKey}].`)
    const second = await ask(P.editor, chatId, 'And [brackets] in *my* words?')
    await finish(second.messageId, 'failed', '')
    const res = await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md?timeZone=Asia/Kolkata`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="Sign-in review plan.md"; filename*=UTF-8''Sign-in%20review%20plan.md`)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const md = res.text
    const lines = md.split('\n')
    expect(lines[0]).toBe('# Sign-in: review / plan?')
    expect(md).toContain('(Asia/Kolkata)')
    expect(md).toContain('- Messages: 4')
    const order = ['What does sign-in need?', 'It needs a code', 'And [brackets] in *my* words?', '_The answer failed (turn_failed)._'].map((t) => md.indexOf(t))
    expect(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!))).toBe(true)
    const base = `${api.config.publicUrl}/o/${orgSlug}/specs/AGH`
    expect(md).toContain(`](<${base}/s/sign-in/requirements#requirement-1-two-steps>)`)
    expect(md).toContain('It needs a code [Sign-in › ')
    expect(md).toContain(' › Requirement 1: Two steps](<')
    expect(md).toContain(`[${itemKey} Ask for the code](<${base}/items/${itemKey}>)`)
    expect(md).not.toContain('[doc:')
    expect(md).not.toContain('[item:')
    expect(md.match(/^## (You|Agent) · /gm)).toEqual(['## You · ', '## Agent · ', '## You · ', '## Agent · '])
    expect(md.endsWith('\n')).toBe(true)
  })

  test("AGT-8: a web page the answer read is a link to the page, with its title and site", async () => {
    const chatId = await newChat(P.editor)
    const asked = await ask(P.editor, chatId, 'What does the law say?')
    const page = 'https://www.example.test/gdpr/art-5?lang=en'
    const reads = { searches: 1, reads: 1, pages: [{ url: page, title: 'Art. 5 [GDPR]' }], links: [] }
    await w.t.admin`update spec_agent_chat_messages set web_reads = ${JSON.stringify(reads)}::text::jsonb where id = ${asked.messageId}`
    await finish(asked.messageId, 'done', `Keep it short [web:${page}]; not [web:https://evil.test/x].`)
    const md = (await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md`)).text
    expect(md).toContain(`Keep it short [Art. 5 \\[GDPR\\] · example.test](<${page}>); not.`)
    expect(md).not.toContain('evil.test')
    expect(md).not.toContain('[web:')
  })

  test('an unknown time zone falls back to UTC; one that is not a name is refused', async () => {
    const chatId = await newChat(P.editor)
    const ok = await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md?timeZone=Mars/Olympus`)
    expect([ok.status, ok.text.includes('(UTC)')]).toEqual([200, true])
    const plain = await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md`)
    expect([plain.status, plain.text.includes('(UTC)'), plain.text.startsWith('# Untitled chat')]).toEqual([200, true, true])
    expect(plain.headers.get('content-disposition')).toContain('filename="chat.md"')
    const bad = await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md?timeZone=${encodeURIComponent('<script>')}`)
    expect(bad.status).toBe(400)
  })

  test('a title in another script keeps its name in filename*; a streaming answer says it was still being written', async () => {
    const chatId = await newChat(P.editor)
    await patch(P.editor, chatId, { title: '登录 😀 plan' })
    await ask(P.editor, chatId, 'Still going?')
    const res = await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md`)
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="__ __ plan.md"; filename*=UTF-8''${encodeURIComponent('登录 😀 plan.md')}`)
    expect(res.text).toContain('_Still being written when this file was made._')
  })
})

// ── Ownership, kill switch, audit ───────────────────────────────────────────

describe('chats stay personal', () => {
  test('another member, an admin, a viewer and another organisation get the same 404 as for a chat that is not there', async () => {
    const chatId = await newChat(P.editor)
    await ask(P.editor, chatId, 'Mine only?')
    const unknown = Bun.randomUUIDv7()
    for (const who of [P.owner, P.admin, P.viewer, P.outsider]) {
      for (const [method, suffix, body] of [
        ['PATCH', '', { title: 'Taken over' }],
        ['PATCH', '', { pinned: true }],
        ['PATCH', '', { archived: true }],
        ['POST', '/read', undefined],
        ['GET', '/export.md', undefined],
      ] as const) {
        const theirs = await api.call(who, method, `${chatPath(chatId)}${suffix}`, body)
        const none = await api.call(who, method, `${chatPath(unknown)}${suffix}`, body)
        expect({ who: who.email, method, suffix, status: theirs.status }).toEqual({ who: who.email, method, suffix, status: 404 })
        expect([theirs.body.error.code, theirs.body.error.message]).toEqual([none.body.error.code, none.body.error.message])
      }
    }
    const still = await chatOf(P.editor, chatId)
    expect([still.title, still.pinnedAt, still.archivedAt]).toEqual(['Mine only?', null, null])
    // the list of another person never holds it
    expect((await list(P.owner, 'archived=include')).map((x) => x.id)).not.toContain(chatId)
  })

  test('a deleted chat is not found; a chat of another project lists in that project only; signed out is 401', async () => {
    const chatId = await newChat(P.editor)
    expect((await api.call(P.editor, 'DELETE', chatPath(chatId))).status).toBe(204)
    expect((await patch(P.editor, chatId, { pinned: true })).status).toBe(404)
    expect((await api.call(P.editor, 'POST', `${chatPath(chatId)}/read`)).status).toBe(404)
    expect((await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md`)).status).toBe(404)
    const elsewhere = await newChat(P.editor, otherProjectId)
    await patch(P.editor, elsewhere, { pinned: true })
    expect((await list(P.editor)).map((x) => x.id)).not.toContain(elsewhere)
    expect((await list(P.editor, 'limit=100', otherProjectId)).map((x) => x.id)).toEqual([elsewhere])
    for (const [method, suffix, body] of [
      ['PATCH', '', { pinned: false }],
      ['POST', '/read', undefined],
      ['GET', '/export.md', undefined],
    ] as const) expect((await api.call(null, method, `${chatPath(elsewhere)}${suffix}`, body)).status).toBe(401)
  })

  test('with the kill switch off, the person still renames, pins, archives, reads and downloads; nothing of it is audited', async () => {
    const chatId = await newChat(P.editor)
    await ask(P.editor, chatId, 'Before the switch')
    flag.on = false
    expect((await api.call(P.editor, 'POST', chatsPath(), {})).status).toBe(403)
    expect((await patch(P.editor, chatId, { title: 'Kept', pinned: true })).status).toBe(200)
    expect((await patch(P.editor, chatId, { archived: true })).status).toBe(200)
    expect((await api.call(P.editor, 'POST', `${chatPath(chatId)}/read`)).status).toBe(204)
    expect((await api.call(P.editor, 'GET', `${chatPath(chatId)}/export.md`)).status).toBe(200)
    const rows = (await w.t.admin`select action from audit_events where target_id = ${chatId} and action not in ('specs.agent_chat.turn_finished')`) as Array<{ action: string }>
    expect(rows).toEqual([])
  })
})
