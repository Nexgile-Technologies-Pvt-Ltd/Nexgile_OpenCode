/**
 * BIG-3 on PostgreSQL, through the routes: pages of an answer that go to another person, who reads them and takes them over; what else
 * is in the chat stays its person's.
 *
 * Run by `bun run test:platform page-sends` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { PagesToTake, PageToTakeText, SentPagePeople } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { pageTakesEnv, type PageTakesEnv } from '../../page-takes/env.ts'
import { goOnTaking } from '../../page-takes/take.ts'
import { goOnTakingBack } from '../../page-takes/undo.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let collab: CollabService
let env: PageTakesEnv
let ctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'other' | 'third' | 'stranger' | 'outsider', Person>

const setFlag = async (over: object) => {
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...over }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'BIG-3 test' })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'psn')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const name of ['other', 'third', 'stranger'] as const) {
    P[name] = await w.signIn(uniqueEmail(`psn-${name}`))
    await addMember(w, A, P[name], 'editor')
  }
  ctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  api = w.app({ deps: { flags: w.deps.flags } })
  await shareAiConnection(api, P.owner, A)
  collab = await startCollab({
    db: w.t.db,
    config: { ...api.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: api.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  configureAgentChat({ ...agentChatEnvOf(api.deps), now: () => w.clock.now, startTurn: () => undefined, stopTurn: async () => undefined })
  await setFlag({})
  env = pageTakesEnv(api.deps)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  await collab?.close()
  await w?.close()
}, 60_000)

beforeEach(() => {
  api = w.app({ deps: { flags: w.deps.flags } })
})

// ── helpers ─────────────────────────────────────────────────────────────────

const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId, name: 'test.page_sends' })
let keys = 0

async function aProject(): Promise<string> {
  const key = `S${String.fromCharCode(65 + Math.floor(keys / 26))}${String.fromCharCode(65 + (keys++ % 26))}`
  const project = await inA((tx) => createProject(tx, ctx, by(P.owner), { name: `Shop ${key}`, key, description: 'BIG-3', visibility: 'private' }))
  await inA(async (tx) => {
    for (const [who, role] of [[P.editor, 'editor'], [P.other, 'editor'], [P.third, 'editor'], [P.viewer, 'viewer']] as const) await putMember(tx, ctx, by(P.owner), project.id, who.userId, role)
  })
  return project.id
}

const page = (name: string, over: object = {}) => ({
  kind: 'document', summary: 'A new page', documentType: 'feature', title: `Page ${name}`, name, specType: null, flow: null, scope: null, markdown: `## Overview\n\nAbout ${name}.\n\n## Requirements\n\n### REQ-PG-001: Keep ${name}\n\n#### Acceptance Criteria\n\n1. WHEN somebody saves ${name} THE SYSTEM SHALL keep it for 30 days.\n`, ...over,
})
interface Answer {
  projectId: string
  chatId: string
  messageId: string
}
/** An answer of a chat of `who` with these cards. */
async function answered(projectId: string, cards: readonly object[], { who = P.editor, given = [] as string[] } = {}): Promise<Answer> {
  const made = await api.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  const chatId = made.body.chat.id as string
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, proposals, given_files, max_cost_usd, cost_usd, finished_at)
    values (${messageId}, ${A}, ${chatId}, 'agent', 'The secret plan of the chat.', 'done', ${JSON.stringify(cards.map((card, i) => ({ ...card, id: `p${i + 1}`, applied: null })))}::text::jsonb, ${`{${given.join(',')}}`}::uuid[], 1, 0.1, now())`
  return { projectId, chatId, messageId }
}
const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}/sent-pages${rest}`
const refs = (answer: Answer, ...ids: string[]) => ids.map((proposalId) => ({ messageId: answer.messageId, proposalId }))
const send = (answer: Answer, to: Person | null, ids: string[], who: Person = P.editor) => api.call(who, 'POST', at(answer.projectId), { to: to?.userId ?? null, pages: refs(answer, ...ids) })
const code = async (call: ReturnType<WorldApp['call']>) => {
  const res = await call
  return [res.status, res.body.error?.code ?? null, res.body.error?.details?.reason ?? null]
}
/** The pages with somebody, or of the chat, as the list says them. */
const shown = (pages: PagesToTake) => pages.items.map((p) => [p.title.replace('Page ', ''), p.state, p.sent?.isToMe ?? null, p.of === null ? null : 'somebody'])
const listOf = async (projectId: string, who: Person) => PagesToTake.parse((await api.call(who, 'GET', at(projectId))).body)
const chatList = async ({ chatId }: Answer, who: Person = P.editor) => PagesToTake.parse((await api.call(who, 'GET', `/api/v1/orgs/${A}/agent-chats/${chatId}/pages`)).body)
const take = (answer: Answer, id: string, who: Person, body: object = {}) => api.call(who, 'POST', at(answer.projectId, `/${answer.messageId}/${id}/take`), body)
const rows = async (projectId: string) => (await w.t.admin`select title from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null order by title`).map((r: unknown) => (r as { title: string }).title)
const told = async (projectId: string) => ((await w.t.admin`select user_id as id, payload from notifications where type = 'specs.pages.sent' and payload ->> 'projectId' = ${projectId} order by created_at, id`) as Array<{ id: string; payload: { count: number } }>).map((n) => [n.id, n.payload.count])

describe('sending', () => {
  test('two of three pages go to another person: they read and take over these two, and nothing else of the chat is theirs', async () => {
    const projectId = await aProject()
    const answer = await answered(projectId, [page('a'), page('b'), page('c')])
    const sent = await send(answer, P.other, ['p1', 'p2'])
    expect([sent.status, sent.body]).toEqual([200, { to: { id: P.other.userId, name: expect.any(String) }, sent: 2 }])
    expect(await told(projectId)).toEqual([[P.other.userId, 2]])
    const theirs = await listOf(projectId, P.other)
    expect(shown(theirs)).toEqual([['a', 'waits', true, 'somebody'], ['b', 'waits', true, 'somebody']])
    expect(theirs).toMatchObject({ projectId, mayTake: true, title: null, take: null })
    expect(shown(await chatList(answer))).toEqual([['a', 'waits', false, null], ['b', 'waits', false, null], ['c', 'waits', null, null]])

    const text = PageToTakeText.parse((await api.call(P.other, 'GET', at(projectId, `/${answer.messageId}/p1`))).body)
    expect(text.markdown).toContain('WHEN somebody saves a THE SYSTEM SHALL keep it for 30 days.')
    expect((await code(api.call(P.other, 'GET', at(projectId, `/${answer.messageId}/p3`))))[0]).toBe(404)
    for (const [method, path, body] of [['GET', ''], ['GET', '/pages'], ['GET', `/messages/${answer.messageId}/pages/p1`], ['POST', `/messages/${answer.messageId}/apply`, { proposalId: 'p1' }]] as const) {
      expect([path, (await code(api.call(P.other, method, `/api/v1/orgs/${A}/agent-chats/${answer.chatId}${path}`, body)))[0]]).toEqual([path, 404])
    }
    expect((await code(take(answer, 'p3', P.other)))[0]).toBe(404)

    const taken = await take(answer, 'p1', P.other, { text: '## Overview\n\nMy own words.\n' })
    expect(taken.status).toBe(200)
    expect(Object.keys(taken.body)).toEqual(['applied'])
    expect(JSON.stringify([taken.body, theirs, text])).not.toContain('secret plan')
    const [row] = (await w.t.admin`select d.markdown, (select v.authors[1] from spec_document_versions v where v.document_id = d.id limit 1) as "by" from spec_documents d where d.project_id = ${projectId} and d.name = 'a'`) as [{ markdown: string; by: string }]
    expect([row.markdown.includes('My own words.'), row.by]).toEqual([true, P.other.userId])
    // for both it is there now; a second press, by either of them, makes no second one
    expect(shown(await listOf(projectId, P.other))).toEqual([['b', 'waits', true, 'somebody'], ['a', 'taken', true, 'somebody']])
    expect((await chatList(answer)).items.find((p) => p.title === 'Page a')!.state).toBe('taken')
    expect((await code(take(answer, 'p1', P.other)))[1]).toBe('proposal_applied')
    expect(await rows(projectId)).toEqual(['Page a'])
  })

  test('the one who sent it is faster: it is there once, and the other one is told', async () => {
    const projectId = await aProject()
    const answer = await answered(projectId, [page('a')])
    await send(answer, P.other, ['p1'])
    const both = await Promise.all([take(answer, 'p1', P.other), api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/messages/${answer.messageId}/apply`, { proposalId: 'p1' })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error.code).toBe('proposal_applied')
    expect(await rows(projectId)).toEqual(['Page a'])
    expect(await code(send(answer, P.third, ['p1']))).toEqual([409, 'conflict', 'taken'])
  })

  test('sent again it is with the other one, passed on it is with the next, and taken back with nobody', async () => {
    const projectId = await aProject()
    const answer = await answered(projectId, [page('a'), page('b')])
    await send(answer, P.other, ['p1', 'p2'])
    // the same once more tells nobody a second time
    expect((await send(answer, P.other, ['p1', 'p2'])).body.sent).toBe(2)
    expect((await send(answer, P.third, ['p1'], P.other)).status).toBe(200)
    expect([shown(await listOf(projectId, P.other)), shown(await listOf(projectId, P.third))]).toEqual([[['b', 'waits', true, 'somebody']], [['a', 'waits', true, 'somebody']]])
    expect(await told(projectId)).toEqual([[P.other.userId, 2], [P.third.userId, 1]])
    // it is no more theirs who passed it on
    expect((await code(take(answer, 'p1', P.other)))[0]).toBe(404)
    expect((await code(send(answer, null, ['p1'], P.other)))[0]).toBe(404)
    // back to the person of the chat, whose own it is anyway
    expect((await send(answer, P.editor, ['p1'], P.third)).status).toBe(200)
    expect(shown(await chatList(answer))).toEqual([['a', 'waits', true, null], ['b', 'waits', false, null]])
    expect((await send(answer, null, ['p1', 'p2'])).body).toEqual({ to: null, sent: 0 })
    for (const who of [P.other, P.third, P.editor]) expect((await listOf(projectId, who)).items).toEqual([])
    const lines = (await w.t.admin`select details from audit_events where action = 'specs.agent_chat.pages_sent' and target_id = ${answer.chatId} order by occurred_at, id`) as Array<{ details: { to_user_id: string | null; count: number } }>
    expect(lines.map((l) => [l.details.to_user_id, l.details.count])).toEqual([[P.other.userId, 2], [P.third.userId, 1], [P.editor.userId, 1], [null, 2]])
  })

  test('to somebody who may not create pages, who is not in the project, or in another organisation: refused, and nothing is stored', async () => {
    const projectId = await aProject()
    const answer = await answered(projectId, [page('a')])
    const people = SentPagePeople.parse((await api.call(P.editor, 'GET', at(projectId, '/people'))).body).items.map((p) => p.id)
    expect([P.owner, P.other, P.third, P.viewer, P.stranger, P.outsider, P.editor].map((p) => people.includes(p.userId))).toEqual([true, true, true, false, false, false, false])
    for (const who of [P.viewer, P.stranger, P.outsider, P.editor]) expect(await code(send(answer, who, ['p1']))).toEqual([422, 'invalid_target', 'may_not_take'])
    // of somebody else's chat nobody sends anything, and a viewer sends nothing at all
    expect((await code(send(answer, P.third, ['p1'], P.other)))[0]).toBe(404)
    expect((await code(send(answer, P.third, ['p1'], P.viewer)))[0]).toBe(403)
    expect((await code(send(answer, P.third, ['p1'], P.outsider)))[0]).toBe(404)
    expect((await code(api.call(P.outsider, 'GET', at(projectId))))[0]).toBe(404)
    for (const [body, status] of [[{}, 400], [{ to: P.other.userId }, 400], [{ to: P.other.userId, pages: [] }, 400], [{ to: 'x', pages: refs(answer, 'p1') }, 400], [{ to: P.other.userId, pages: refs(answer, 'p1'), more: 1 }, 400], [{ to: P.other.userId, pages: refs(answer, 'p1', 'p9') }, 404]] as const) {
      expect([JSON.stringify(body).slice(0, 60), (await api.call(P.editor, 'POST', at(projectId), body)).status]).toEqual([JSON.stringify(body).slice(0, 60), status])
    }
    expect(((await w.t.admin`select 1 from page_sends where project_id = ${projectId}`) as unknown[]).length).toBe(0)
  })

  test('who has a part of the project, or is a guest, is not told who else works there', async () => {
    const projectId = await aProject()
    const people = async (who: Person) => {
      const res = await api.call(who, 'GET', at(projectId, '/people'))
      return [res.status, res.status === 200 ? SentPagePeople.parse(res.body).items.length : null]
    }
    expect(await people(P.other)).toEqual([200, 4])
    await w.t.admin`delete from spec_project_members where project_id = ${projectId} and user_id = ${P.other.userId}`
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${projectId}, ${P.other.userId}, 'editor', now(), now())`
    expect(await people(P.other)).toEqual([200, 0])
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: P.outsider.userId, email: 'unused@b.test', role: 'editor', now: w.clock.now })
    expect(await people(P.outsider)).toEqual([200, 0])
  })

  test('the agent read a file that the other one may not open: refused; closed later, the page is not theirs any more', async () => {
    const projectId = await aProject()
    const file = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Prices.md', createdBy: P.owner.userId, chunks: [{ path: ['Prices'], text: 'A basket costs 3 euros.' }] })
    const answer = await answered(projectId, [page('a')], { given: [file] })
    expect((await send(answer, P.other, ['p1'])).status).toBe(200)
    expect((await listOf(projectId, P.other)).items.length).toBe(1)
    await w.t.admin`update knowledge_files set access_state = 'unknown' where id = ${file}`
    expect((await listOf(projectId, P.other)).items).toEqual([])
    expect((await code(api.call(P.other, 'GET', at(projectId, `/${answer.messageId}/p1`))))[0]).toBe(404)
    expect((await code(take(answer, 'p1', P.other)))[0]).toBe(404)
    expect(await code(send(answer, P.third, ['p1']))).toEqual([409, 'conflict', 'closed_file'])
    expect(await rows(projectId)).toEqual([])
  })

  test('switched off the routes are not there, and what was sent waits for nobody', async () => {
    const projectId = await aProject()
    const answer = await answered(projectId, [page('a')])
    await send(answer, P.other, ['p1'])
    await setFlag({ denyOrgs: [A] })
    try {
      for (const call of [send(answer, P.third, ['p1']), api.call(P.other, 'GET', at(projectId)), api.call(P.other, 'GET', at(projectId, '/people')), api.call(P.other, 'GET', at(projectId, `/${answer.messageId}/p1`)), take(answer, 'p1', P.other)]) expect((await code(call)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag({})
    }
    expect((await listOf(projectId, P.other)).items.length).toBe(1)
  })
})

describe('one press', () => {
  const press = async (who: Person, projectId: string, of: object, pages: object[]) => api.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/page-takes`, { of, pages })
  const work = async (takeId: string) => {
    while ((await goOnTaking(env, { orgId: A, takeId })) === 'more');
    while ((await goOnTakingBack(env, { orgId: A, takeId })) === 'more');
  }

  test('takes over pages and changes of two chats that were sent to them, says so on their list for a day, and Undo sends them back to where they waited', async () => {
    const projectId = await aProject()
    const basket = await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'feature', title: 'Page basket', name: 'basket', markdown: '## Overview\n\nA basket is kept for 30 days.\n' } as never))
    await w.t.admin`update spec_documents set text_changed_at = now() - interval '3 days', created_at = now() - interval '3 days' where id = ${basket.id}`
    await w.t.admin`update spec_document_versions set created_at = now() - interval '3 days' where document_id = ${basket.id}`
    const one = await answered(projectId, [page('a'), { kind: 'suggestion', documentId: basket.id, documentTitle: 'Page basket', summary: 'Other words', changes: [{ find: 'for 30 days', replace: 'for 60 days' }] }])
    const two = await answered(projectId, [page('b', { parent: 'a' })], { who: P.third })
    await send(one, P.other, ['p1', 'p2'])
    await send(two, P.other, ['p1'], P.third)
    const wanted = [...refs(two, 'p1'), ...refs(one, 'p1', 'p2')]
    // what was not sent to them, or is sent to somebody else, is not theirs
    expect((await press(P.third, projectId, { sent: true }, refs(one, 'p1'))).status).toBe(404)
    expect((await press(P.third, projectId, { sent: true }, refs(two, 'p1'))).status).toBe(404)
    // whose answer each is in, also a change: that is how the page knows that their chat is not to be asked
    expect((await listOf(projectId, P.other)).items.map((p) => [p.change !== null, p.of?.id, p.sent?.isToMe])).toEqual([[false, P.editor.userId, true], [false, P.third.userId, true], [true, P.editor.userId, true]])
    const begun = await press(P.other, projectId, { sent: true }, wanted)
    expect(begun.status).toBe(200)
    await work(begun.body.id)
    const now = await listOf(projectId, P.other)
    expect(now.take).toMatchObject({ id: begun.body.id, state: 'done', counts: { taken: 3, failed: 0, flagged: 0 } })
    expect(now.items.map((p) => p.state)).toEqual(['taken', 'taken', 'taken'])
    expect(await rows(projectId)).toEqual(['Page a', 'Page b', 'Page basket'])
    // nobody else sees the press, neither in their chat
    expect((await chatList(one)).take).toBeNull()
    expect((await api.call(P.other, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/page-takes/${begun.body.id}/undo`)).status).toBe(200)
    await work(begun.body.id)
    expect(shown(await listOf(projectId, P.other)).map((p) => p[1])).toEqual(['waits', 'waits', 'waits'])
    expect(await rows(projectId)).toEqual(['Page basket'])
    expect((await chatList(one)).items.map((p) => p.state)).toEqual(['waits', 'waits'])
  })

  test('taken back by the sender in this moment: the page is not made', async () => {
    const projectId = await aProject()
    const answer = await answered(projectId, [page('a'), page('b')])
    await send(answer, P.other, ['p1', 'p2'])
    const begun = await press(P.other, projectId, { sent: true }, refs(answer, 'p1', 'p2'))
    await send(answer, null, ['p2'])
    await work(begun.body.id)
    const { body } = await api.call(P.other, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/page-takes/${begun.body.id}`)
    expect(body.pages.map((p: { state: string; problem: { code: string } | null }) => [p.state, p.problem?.code ?? null])).toEqual([['taken', null], ['failed', 'not_found']])
    expect(await rows(projectId)).toEqual(['Page a'])
  })
})
