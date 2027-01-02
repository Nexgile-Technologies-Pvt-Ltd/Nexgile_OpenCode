/**
 * One chat, shared with people of the organisation (SHW-4), on PostgreSQL: with whom and by whom, what a reader gets, how the copy of the runner
 * comes, and how a message goes to the chat. The runner is a stand-in that speaks the calls of `internal/shared-chats.ts`; its own half has
 * tests of its own (apps/cloud-runner/src/shared-chats).
 *
 * - Everybody who is not on the list: no place in the workspace, another organisation, a guest, a token, nobody. Each route with a wrong body.
 * - A person, a group, a group of the directory; the end that was named; who shared it loses the workspace; the rule of the organisation.
 * - The copy: call by call, out of order, twice, after a death on either side; what is left out goes at once; files.
 * - Messages and answers in the person's own name, once, also when the workspace sleeps.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { NOTHING_HIDDEN, SHARED_CHAT_LIMITS, SharedChat, SharedChatEntries, type SharedChatEntry, type SharedChatHides, SharedChatList, type SharedChatNow, SharedChatOfChat, SharedChatRules, type SharedChatTo, SharedChatWhom } from '@nexgile/platform-client'
import type { RunnerSharedChatCopy, RunnerSharedChats, RunnerSharedChatTell } from '@nexgile/platform-client/internal'
import { OWN_ROLES_FLAG } from '../src/authz/own-roles.ts'
import { registerSharedChatHooks, sweepSharedChats } from '../src/cowork/shares/jobs.ts'
import { SHARED_CHATS_FLAG } from '../src/cowork/shares/service.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { RULE_SETS_FLAG } from '../src/modules/rule-sets/switch.ts'
import { insertCredential, newRunnerToken } from '../src/modules/runners/credentials.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { guestRows } from './helpers/guests.ts'
import { ownAnswer } from './helpers/own-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
/** In the title and the messages of every chat here: no line of a log, no row of the audit log and no column holds it in the clear, but the title. */
const CONTENT = `the-chat-says-${Math.random().toString(36).slice(2)}`

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let runner: FakeRunnerCalls
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'vera' | 'outsider', Person>
const { rows, ...source } = staticFlagSource()
let flags: FlagService
let removeHooks: () => void

const switchTo = async (enabled: boolean) => {
  rows.set(SHARED_CHATS_FLAG, { enabled, percent: enabled ? 100 : 0 })
  await flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'shw4')
  A = c.orgA.id
  const vera = await w.signIn(uniqueEmail('vera'))
  await addMember(w, A, vera, 'editor')
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, vera, outsider: c.members.B.owner })
  flags = new FlagService({ env: 'test', source, logger: w.deps.logger })
  await flags.start()
  await switchTo(true)
  runner = createFakeRunnerCalls()
  app = w.app({ deps: { flags, runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
  removeHooks = registerSharedChatHooks(app.deps)
}, 120_000)

afterAll(async () => {
  removeHooks()
  expect([...w.lines, ...app.lines].join('\n')).not.toContain(CONTENT)
  const audited = (await w.t.admin`select details from audit_events where org_id = ${A} and action like 'shared_chat.%'`) as unknown[]
  expect(audited.length).toBeGreaterThan(20)
  expect(JSON.stringify(audited)).not.toContain(CONTENT)
  await w.close()
}, 60_000)

beforeEach(async () => {
  await switchTo(true)
  await w.t.admin`delete from shared_chats where org_id = ${A}`
  await w.t.admin`delete from shared_chat_rules where org_id = ${A}`
  await w.t.admin`delete from workspace_access where org_id = ${A}`
  runner.calls.length = 0
  runner.onCall('sharedChats:look', () => ({ result: 'seen', look: LOOK }))
  runner.onCall('sharedChats:follow', () => ({}))
  runner.onCall('sharedChats:say', () => ({ result: 'taken' }))
  runner.onCall('sharedChats:answer', () => ({ result: 'taken' }))
})

const LOOK = { title: `Repair the export ${CONTENT}`, items: [], files: [], pictures: 0, films: 0, creations: 0, secrets: 1 }
const later = (ms: number) => new Date(w.clock.now + ms).toISOString()
let n = 0

async function workspace(people: Partial<Record<keyof typeof P, 'owner' | 'editor' | 'viewer'>> = { owner: 'owner', editor: 'editor' }, state = 'running') {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`shw4-${String(++n).padStart(3, '0')}`}, ${P.owner.userId}, 'interactive', ${state === 'running' ? 'running' : 'stopped'}, ${state}, ${at}, 'fake', ${at})`
  for (const [who, role] of Object.entries(people)) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${P[who as keyof typeof P].userId}, ${role!}, ${P.owner.userId}, ${at})`
  }
  return id
}

async function runnerOf(workspaceId: string) {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  const token = newRunnerToken('session')
  await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${id}, ${A}, ${workspaceId}, 'small', 'test', ${at}, ${at})`
  await w.t.db.withOrg(A, (tx) => insertCredential(tx, { workspaceId, runnerInstanceId: id, kind: 'session', token, at }))
  const ask = async (method: string, path = '', body?: unknown): Promise<{ status: number; body: any }> => {
    const isBytes = body instanceof Uint8Array
    const res = await app.request(`/internal/v1/runner/shared-chats${path}`, {
      listener: 'internal', method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': isBytes ? 'application/octet-stream' : 'application/json' }) },
      ...(body !== undefined && { body: isBytes ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  return {
    ask,
    list: async (): Promise<RunnerSharedChats> => (await ask('GET')).body,
    copy: async (id: string): Promise<RunnerSharedChatCopy> => (await ask('GET', `/${id}`)).body,
    tell: async (id: string, told: Partial<RunnerSharedChatTell>) => ask('POST', `/${id}`, { after: 0, revision: 1, title: LOOK.title, total: told.changes?.length ?? 0, now: NOW, changes: [], ...told }),
  }
}

const NOW: SharedChatNow = { isWorking: false, doing: null, ask: null, repository: 'acme/shop-demo', branch: 'fix/export', pullRequest: null, isCutAtStart: false }
const QUESTION = { kind: 'question' as const, id: 'ask-1', questions: [{ header: 'Format', text: `Which one? ${CONTENT}`, choices: [{ label: 'CSV', description: '' }, { label: 'JSON', description: '' }], isMultiple: false }] }
const entry = (id: string, more: Partial<SharedChatEntry> = {}): SharedChatEntry => ({ id, type: 'assistant', at: 1_000, content: `${id} ${CONTENT}`, ...more })
const digestOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)
const change = (place: number, one: SharedChatEntry) => ({ place, digest: digestOf(one), entry: one })

const chatPath = (ws: string, chat = 'chat-1', more = '') => `/api/v1/orgs/${A}/workspaces/${ws}/shared-chats/${chat}${more}`
const path = (more = '') => `/api/v1/orgs/${A}/shared-chats${more}`
const to = (who: Person): SharedChatTo => ({ userId: who.userId })
const give = (by: Person | null, ws: string, whom: SharedChatTo, more: { can?: 'read' | 'write'; until?: string | null; was?: unknown; hides?: SharedChatHides; chat?: string } = {}) =>
  app.call(by, 'PUT', chatPath(ws, more.chat, '/people'), { to: whom, can: more.can ?? 'read', until: more.until ?? null, was: more.was ?? null, ...(more.hides && { hides: more.hides }) })
/** Shares it and says its number. */
async function shared(ws: string, whom: Person = P.viewer, can: 'read' | 'write' = 'read', more: Parameters<typeof give>[3] = {}, by = P.owner): Promise<SharedChat> {
  const res = await give(by, ws, to(whom), { can, ...more })
  expect([res.status, res.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  return SharedChat.parse(res.body)
}
const entriesOf = (who: Person | null, id: string, query = '') => app.call(who, 'GET', path(`/${id}/entries${query}`))
const read = async (who: Person, id: string, query = '') => {
  const res = await entriesOf(who, id, query)
  expect(res.status).toBe(200)
  return SharedChatEntries.parse(res.body)
}
const status = async (who: Person | null, id: string) => (await entriesOf(who, id)).status
const words = (text = `Please check it ${CONTENT}`) => ({ id: Bun.randomUUIDv7(), text })
/** The last thing that administrators read of somebody who was refused. */
const lastDenied = async () => (await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = 'authz.denied' order by occurred_at desc, id desc limit 1`)[0]
const audits = async (action: string, id?: string) =>
  ((await w.t.admin`select actor_type, actor_id, target_id, details from audit_events where org_id = ${A} and action = ${`shared_chat.${action}`} and (${id ?? null}::text is null or target_id = ${id ?? null}) order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string; target_id: string; details: Record<string, unknown> }>)
const reasonOf = (res: { status: number; body: any }) => [res.status, res.body?.error?.details?.reason ?? res.body?.error?.code]

describe('sharing one', () => {
  test('a person gets the chat and nothing else, hears of it once, and is read again by name', async () => {
    const ws = await workspace()
    expect(SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body)).toEqual({ share: null, most: 'write' })
    const share = await shared(ws, P.viewer, 'read', { until: later(14 * DAY) })
    expect(share).toMatchObject({ workspaceId: ws, chatId: 'chat-1', title: LOOK.title, hides: NOTHING_HIDDEN, revision: 1, reading: [], people: [{ to: to(P.viewer), people: null, can: 'read', until: later(14 * DAY), givenBy: P.owner.userId }] })
    expect(share.people[0]!.name).toBeTruthy()
    // the runner said that the chat is there, and was told to send it
    expect(runner.calls.map(({ service, channel, wake, actingFor, args }) => [service, channel, wake, actingFor, args])).toEqual([
      ['shared-chats', 'sharedChats:look', true, { userId: P.owner.userId }, [{ chatId: 'chat-1', hides: NOTHING_HIDDEN }]],
      ['shared-chats', 'sharedChats:follow', false, { userId: P.owner.userId }, []],
    ])
    const told = (await w.t.admin`select user_id, payload from notifications where type = 'chat.shared' and payload->>'sharedChatId' = ${share.id}`) as unknown[]
    expect(told).toEqual([{ user_id: P.viewer.userId, payload: { sharedChatId: share.id, title: LOOK.title, can: 'read', actorName: expect.any(String) } }])

    // the same again changes nothing; another end is a change of what is there
    await shared(ws, P.viewer, 'read', { until: later(14 * DAY) })
    const changed = await shared(ws, P.viewer, 'write', { was: { can: 'read', until: later(14 * DAY) } })
    expect([changed.id, changed.revision, changed.people.map(({ can, until }) => [can, until])]).toEqual([share.id, 2, [['write', null]]])
    expect((await audits('given', share.id)).map(({ actor_id, details }) => [actor_id, details])).toEqual([
      [P.owner.userId, { workspace_id: ws, chat_id: 'chat-1', to: 'person', to_id: P.viewer.userId, can: 'read', until: later(14 * DAY) }],
    ])
    expect((await audits('changed', share.id)).map(({ details }) => details.can)).toEqual(['write'])
    expect(((await w.t.admin`select 1 from notifications where type = 'chat.shared' and payload->>'sharedChatId' = ${share.id}`) as unknown[]).length).toBe(1)

    // nothing of the workspace is there for the reader
    for (const [method, more] of [['GET', ''], ['GET', '/events?limit=10'], ['GET', '/shared-chats/chat-1'], ['POST', '/shared-chats/chat-1/look']] as const) {
      expect([403, 404]).toContain((await app.call(P.viewer, method, `/api/v1/orgs/${A}/workspaces/${ws}${more}`, method === 'POST' ? { hides: NOTHING_HIDDEN } : undefined)).status)
    }
  })

  test('a chat with an answer that only whoever asked may see is not shared, and the one beside it is (ACR-5)', async () => {
    const ws = await workspace()
    await ownAnswer(w.t.admin, { orgId: A, workspaceId: ws, personId: P.owner.userId, chatId: 'chat-2' })
    await shared(ws, P.viewer, 'read')
    await ownAnswer(w.t.admin, { orgId: A, workspaceId: ws, personId: P.owner.userId, chatId: 'chat-1' })
    const refused = await give(P.owner, ws, to(P.vera))
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'own_rows', table: 'erp.invoices' }])
    expect(refused.body.error.message).toContain('Start a new chat for what others can read')
    const { share: now } = SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body)
    expect(now!.people.map(({ to: whom }) => whom)).toEqual([to(P.viewer)])
    // who is on it already reads it, and that can be changed and ended
    await shared(ws, P.viewer, 'write', { was: { can: 'read', until: null } })
  })

  test('two people of the workspace share it at the same time: one chat, both on it, and the one who came later to the same person hears that', async () => {
    const ws = await workspace()
    const both = await Promise.all([give(P.owner, ws, to(P.viewer)), give(P.editor, ws, to(P.vera), { can: 'write' })])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(new Set(both.map((r) => r.body.id)).size).toBe(1)
    const of = SharedChatOfChat.parse((await app.call(P.editor, 'GET', chatPath(ws))).body).share!
    expect(of.people.map(({ to: whom, can }) => [idOfPerson(whom), can]).sort()).toEqual([[P.viewer.userId, 'read'], [P.vera.userId, 'write']].sort())
    const twice = await Promise.all([give(P.owner, ws, to(P.admin), { can: 'read' }), give(P.editor, ws, to(P.admin), { can: 'write' })])
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409])
    expect(reasonOf(twice.find((r) => r.status === 409)!)).toEqual([409, 'changed_meanwhile'])
    // the same, twice by one person
    const same = await Promise.all([give(P.owner, ws, to(P.vera), { can: 'read', was: { can: 'write', until: null } }), give(P.owner, ws, to(P.vera), { can: 'read', was: { can: 'write', until: null } })])
    expect(same.map((r) => r.status)).toEqual([200, 200])
  })

  test('who may: whoever may work in the workspace; a viewer of it, an administrator without a place, another organisation, nobody', async () => {
    const ws = await workspace({ owner: 'owner', editor: 'editor', viewer: 'viewer' })
    expect((await give(P.editor, ws, to(P.vera))).status).toBe(200)
    const share = SharedChatOfChat.parse((await app.call(P.editor, 'GET', chatPath(ws))).body).share!
    const person = share.people[0]!.id
    const asks = (who: Person | null, orgId = A) => Promise.all([
      app.call(who, 'GET', chatPath(ws).replace(A, orgId)),
      app.call(who, 'POST', chatPath(ws, 'chat-1', '/look').replace(A, orgId), { hides: NOTHING_HIDDEN }),
      app.call(who, 'PUT', chatPath(ws, 'chat-1', '/people').replace(A, orgId), { to: to(P.owner), can: 'read', until: null, was: null }),
      app.call(who, 'PUT', chatPath(ws, 'chat-1', '/hides').replace(A, orgId), { hides: { ...NOTHING_HIDDEN, files: true }, revision: 1 }),
      app.call(who, 'GET', `${chatPath(ws, 'chat-1', '/whom')}?words=a`.replace(A, orgId)),
      app.call(who, 'DELETE', path(`/${share.id}/people/${person}`).replace(A, orgId)),
      app.call(who, 'DELETE', path(`/${share.id}`).replace(A, orgId)),
    ].map(async (r) => (await r).status))
    const looks = () => runner.calls.filter(({ channel }) => channel === 'sharedChats:look').length
    const before = looks()
    expect(await asks(P.viewer)).toEqual([403, 403, 403, 403, 403, 404, 404])
    expect(await asks(P.vera)).toEqual([404, 404, 404, 404, 404, 404, 404])
    expect((await asks(P.admin)).slice(0, 5)).toEqual([404, 404, 404, 404, 404])
    expect(await asks(P.outsider)).toEqual([404, 404, 404, 404, 404, 404, 404])
    expect(await asks(P.outsider, c.orgB.id)).toEqual([404, 404, 404, 404, 404, 404, 404])
    expect(await asks(null)).toEqual([401, 401, 401, 401, 401, 401, 401])
    expect(looks()).toBe(before)
    // that the administrator ended it above is their right
    expect(await status(P.vera, share.id)).toBe(404)
  })

  test('with whom: people and groups by a part of the name, a person also by the whole address, and nobody of another organisation', async () => {
    const ws = await workspace()
    const whom = async (words: string, who: Person = P.owner) => {
      const res = await app.call(who, 'GET', `${chatPath(ws, 'chat-1', '/whom')}?words=${encodeURIComponent(words)}`)
      expect(res.status).toBe(200)
      return SharedChatWhom.parse(res.body)
    }
    const [groupId, directoryGroupId, one, two] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const [vera, outsider] = [(await w.t.admin`select display_name as name from users where id = ${P.vera.userId}`)[0]!.name as string, (await w.t.admin`select display_name as name from users where id = ${P.outsider.userId}`)[0]!.name as string]
    try {
      await w.t.admin`update users set display_name = 'Élodie O’Zwhom' where id = ${P.vera.userId}`
      await w.t.admin`update users set display_name = 'Ozwhom Elsewhere' where id = ${P.outsider.userId}`
      await w.t.admin`insert into org_groups (id, org_id, name) values (${groupId}, ${A}, 'OZwhom group')`
      await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A}, ${groupId}, ${P.vera.userId})`
      await w.t.admin`insert into org_directory_groups (id, org_id, display_name) values (${directoryGroupId}, ${A}, 'The ozwhom directory')`
      // one of them has no place in the organisation, so nobody can read by it
      await w.t.admin`insert into org_directory_people (id, org_id, user_name, user_id, active) values (${one}, ${A}, ${P.vera.email}, ${P.vera.userId}, true), (${two}, ${A}, 'nobody@shw4.test', null, true)`
      for (const person of [one, two]) await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${A}, ${directoryGroupId}, ${person})`

      expect(await whom(' ozwhom ')).toEqual({
        found: [{ to: { groupId }, name: 'OZwhom group', people: 1 }, { to: to(P.vera), name: 'Élodie O’Zwhom', people: null }, { to: { directoryGroupId }, name: 'The ozwhom directory', people: 1 }], hasMore: false,
      })
      expect((await whom('elodie o\'zw')).found.map((found) => found.to)).toEqual([to(P.vera)])
      // whoever looks sees the chat already
      expect((await whom('ozwhom', P.editor)).found.length).toBe(3)
      expect((await whom(P.vera.email.toUpperCase())).found.map((found) => found.to)).toEqual([to(P.vera)])
      expect((await whom(P.owner.email)).found).toEqual([])
      expect((await whom(P.outsider.email)).found).toEqual([])
      // a part of an address tells nobody whose it is, and an answer has no address in it
      expect((await whom(P.vera.email.slice(0, -2))).found).toEqual([])
      expect(JSON.stringify(await whom('ozwhom'))).not.toContain('@')
      // signs that mean something to a pattern are only signs
      for (const words of ['%', '_', '\\', '*', '’', '$1', "'; select 1 --"]) expect((await whom(words)).found).toEqual([])
      // what is found can be shared with
      for (const { to: found } of (await whom('ozwhom')).found) expect((await give(P.owner, ws, found)).status).toBe(200)

      const names = Array.from({ length: 21 }, (_, i) => `Many ${String(i).padStart(2, '0')}`)
      for (const name of names) await w.t.admin`insert into org_groups (id, org_id, name) values (${Bun.randomUUIDv7()}, ${A}, ${name})`
      const many = await whom('many')
      expect([many.found.map(({ name }) => name), many.hasMore]).toEqual([names.slice(0, 20), true])

      for (const query of ['', '?words=', '?words=%20', `?words=${'a'.repeat(201)}`, '?words=a&more=1']) expect((await app.call(P.owner, 'GET', `${chatPath(ws, 'chat-1', '/whom')}${query}`)).status).toBe(400)
    } finally {
      await w.t.admin`update users set display_name = ${vera} where id = ${P.vera.userId}`
      await w.t.admin`update users set display_name = ${outsider} where id = ${P.outsider.userId}`
      await w.t.admin`delete from org_groups where org_id = ${A}`
      await w.t.admin`delete from org_directory_groups where org_id = ${A}`
      await w.t.admin`delete from org_directory_people where org_id = ${A}`
    }
  })

  test('what is asked for wrongly', async () => {
    const ws = await workspace()
    const bad = async (whom: unknown, more: Record<string, unknown> = {}) => (await app.call(P.owner, 'PUT', chatPath(ws, 'chat-1', '/people'), { to: whom, can: 'read', until: null, was: null, ...more })).status
    expect(await bad(to(P.owner))).toBe(400)
    expect(await bad(to(P.viewer), { until: later(-1_000) })).toBe(400)
    expect(await bad(to(P.viewer), { until: later(400 * DAY) })).toBe(400)
    expect(await bad(to(P.viewer), { until: 'tomorrow' })).toBe(400)
    expect(await bad(to(P.viewer), { can: 'admin' })).toBe(400)
    expect(await bad(to(P.viewer), { was: undefined })).toBe(400)
    expect(await bad({ userId: P.viewer.userId, groupId: Bun.randomUUIDv7() })).toBe(400)
    expect(await bad({ email: 'somebody@else.test' })).toBe(400)
    expect(await bad(to(P.viewer), { more: 1 })).toBe(400)
    expect(await bad(to(P.outsider))).toBe(422)
    expect(await bad({ groupId: Bun.randomUUIDv7() })).toBe(404)
    expect(await bad({ directoryGroupId: Bun.randomUUIDv7() })).toBe(404)
    // nobody was there to share it with, so nothing is shared
    expect(((await w.t.admin`select 1 from shared_chats where org_id = ${A}`) as unknown[]).length).toBe(0)
    for (const chat of ['a%2Fb', '..', '%20', 'x'.repeat(201)]) expect((await app.call(P.owner, 'GET', chatPath(ws, chat))).status).toBeGreaterThanOrEqual(400)
    const share = await shared(ws)
    for (const body of [{}, { hides: NOTHING_HIDDEN }, { hides: { files: true }, revision: 1 }, { hides: { ...NOTHING_HIDDEN, steps: [''] }, revision: 1 }]) expect((await app.call(P.owner, 'PUT', chatPath(ws, 'chat-1', '/hides'), body)).status).toBe(400)
    for (const query of ['?after=-1', '?after=x', '?before=-1', '?waitFor=ever', '?more=1', '?after=1&mark=']) expect([query, (await entriesOf(P.viewer, share.id, query)).status]).toEqual([query, 400])
    for (const id of ['x', Bun.randomUUIDv7()]) expect([400, 404]).toContain((await entriesOf(P.viewer, id)).status)
    for (const query of ['', '?which=theirs', '?which=by_me&words=', `?which=by_me&words=${'x'.repeat(201)}`]) expect((await app.call(P.owner, 'GET', path(query))).status).toBe(400)
  })

  test('what the workspace answers when it cannot say what would leave it', async () => {
    const ws = await workspace()
    const fails = async (...args: ConstructorParameters<typeof RunnerCallError>) => {
      runner.onCall('sharedChats:look', () => { throw new RunnerCallError(...args) })
      return reasonOf(await give(P.owner, ws, to(P.viewer)))
    }
    expect(await fails('refused', 'x', 'CHANNEL_NOT_FOUND')).toEqual([409, 'workspace_outdated'])
    expect(await fails('workspace_unavailable', 'x', 'starting')).toEqual([503, 'workspace_starting'])
    expect(await fails('workspace_unavailable', 'x', 'failed')).toEqual([409, 'workspace_unavailable'])
    expect(await fails('timeout', 'x')).toEqual([503, 'workspace_starting'])
    const answers = async (answer: unknown) => {
      runner.onCall('sharedChats:look', () => answer)
      return reasonOf(await give(P.owner, ws, to(P.viewer)))
    }
    expect(await answers({ result: 'gone' })).toEqual([404, 'not_found'])
    expect(await answers({ result: 'starting' })).toEqual([503, 'workspace_starting'])
    for (const wrong of [{ title: 1 }, LOOK, { result: 'seen' }, null]) expect(await answers(wrong)).toEqual([503, 'runner_answer_invalid'])
    expect(((await w.t.admin`select 1 from shared_chats where org_id = ${A}`) as unknown[]).length).toBe(0)
  })

  test('at most fifty people of one chat, and so many chats of one workspace', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    await w.t.admin`insert into org_groups (id, org_id, name) select gen_random_uuid(), ${A}, 'Many ' || i from generate_series(1, 50) i`
    await w.t.admin`insert into shared_chat_people (id, org_id, shared_chat_id, group_id, can, given_by, given_at) select gen_random_uuid(), ${A}, ${share.id}, id, 'read', ${P.owner.userId}, now() from org_groups where org_id = ${A} and name like 'Many %' limit 49`
    expect(reasonOf(await give(P.owner, ws, to(P.vera)))).toEqual([422, 'limit_reached'])
    await w.t.admin`delete from org_groups where org_id = ${A} and name like 'Many %'`
    expect((await give(P.owner, ws, to(P.vera))).status).toBe(200)
    await w.t.admin`
      insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_at, changed_at)
      select gen_random_uuid(), ${A}, ${ws}, 'more-' || i, 'More', ${JSON.stringify(NOTHING_HIDDEN)}::text::jsonb, now(), now() from generate_series(1, ${SHARED_CHAT_LIMITS.perWorkspace - 1}) i`
    expect(reasonOf(await give(P.owner, ws, to(P.vera), { chat: 'chat-2' }))).toEqual([422, 'limit_reached'])
  })
})
const idOfPerson = (whom: SharedChatTo) => ('userId' in whom ? whom.userId : null)

describe('who reads', () => {
  test('a group and a group of the directory: who is taken out of one loses the chat, who is in two ways keeps the better', async () => {
    const ws = await workspace()
    const groupId = Bun.randomUUIDv7()
    await w.t.admin`insert into org_groups (id, org_id, name) values (${groupId}, ${A}, 'Support')`
    for (const who of [P.vera, P.viewer]) await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A}, ${groupId}, ${who.userId})`
    const share = SharedChat.parse((await give(P.owner, ws, { groupId }, { can: 'write' })).body)
    expect(share.people).toMatchObject([{ to: { groupId }, name: 'Support', people: 2, can: 'write' }])
    // nobody of the group is told one by one
    expect(((await w.t.admin`select 1 from notifications where type = 'chat.shared' and payload->>'sharedChatId' = ${share.id}`) as unknown[]).length).toBe(0)
    expect((await read(P.vera, share.id)).share.can).toBe('write')
    // a viewer of the organisation may not start work anywhere, so they read, whatever was shared
    expect((await read(P.viewer, share.id)).share.can).toBe('read')
    expect((await give(P.owner, ws, to(P.vera), { can: 'read', until: later(DAY) })).status).toBe(200)
    expect((await read(P.vera, share.id)).share).toMatchObject({ can: 'write', until: null })
    await w.t.admin`delete from org_group_members where org_id = ${A} and user_id = ${P.vera.userId}`
    expect((await read(P.vera, share.id)).share).toMatchObject({ can: 'read', until: later(DAY) })
    await w.t.admin`delete from org_group_members where org_id = ${A} and user_id = ${P.viewer.userId}`
    expect(await status(P.viewer, share.id)).toBe(404)

    const [directoryGroupId, one] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into org_directory_groups (id, org_id, display_name) values (${directoryGroupId}, ${A}, 'Finance')`
    await w.t.admin`insert into org_directory_people (id, org_id, user_name, user_id, active) values (${one}, ${A}, ${P.viewer.email}, ${P.viewer.userId}, true)`
    await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${A}, ${directoryGroupId}, ${one})`
    const wider = SharedChat.parse((await give(P.owner, ws, { directoryGroupId })).body)
    expect(wider.people.at(-1)).toMatchObject({ to: { directoryGroupId }, name: 'Finance', people: 1 })
    expect(await status(P.viewer, share.id)).toBe(200)
    await w.t.admin`delete from org_directory_members where org_id = ${A}`
    expect(await status(P.viewer, share.id)).toBe(404)
    // the group itself goes
    await w.t.admin`delete from org_groups where id = ${groupId}`
    await w.t.admin`delete from org_directory_people where org_id = ${A}`
    expect(SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).share!.people.map(({ name }) => name)).toEqual([expect.any(String), 'Finance'])
  })

  test('a group of 400 people: each of them gets it by the group, who has the page open is listed up to fifty, and who also works in the workspace has both', async () => {
    const ws = await workspace()
    const [groupId, run] = [Bun.randomUUIDv7(), ws.slice(-6)]
    await w.t.admin`insert into org_groups (id, org_id, name) values (${groupId}, ${A}, ${`Everybody ${run}`})`
    await w.t.admin`with made as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), 'reads-' || n || ${`-${run}@many.test`}, true, 'Reader ' || lpad(n::text, 3, '0') from generate_series(1, 398) n returning id),
      placed as (insert into memberships (org_id, user_id, role) select ${A}, id, 'viewer' from made)
      insert into org_group_members (org_id, group_id, user_id) select ${A}, ${groupId}, id from made`
    for (const who of [P.vera, P.editor]) await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A}, ${groupId}, ${who.userId})`
    const share = SharedChat.parse((await give(P.owner, ws, { groupId }, { can: 'write' })).body)
    expect(share.people).toMatchObject([{ to: { groupId }, people: 400, can: 'write' }])
    expect((await read(P.vera, share.id)).share.can).toBe('write')
    // In the workspace and in the group: the page of the readers, and the chat itself, which they may share as well
    expect((await read(P.editor, share.id)).share.can).toBe('write')
    expect(SharedChatOfChat.parse((await app.call(P.editor, 'GET', chatPath(ws))).body).share!.id).toBe(share.id)
    const at = new Date(w.clock.now)
    await w.t.admin`insert into shared_chat_reads (org_id, shared_chat_id, user_id, since, last_at) select ${A}, ${share.id}, user_id, ${at}, ${at} from org_group_members where org_id = ${A} and group_id = ${groupId} on conflict do nothing`
    const began = performance.now()
    const { share: known } = SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body)
    expect(performance.now() - began).toBeLessThan(1_000)
    expect(known!.reading).toHaveLength(50)
    // Out of the group, one is out; who works in the workspace has the chat there
    await w.t.admin`delete from org_group_members where org_id = ${A} and group_id = ${groupId} and user_id in (${P.vera.userId}, ${P.editor.userId})`
    expect([await status(P.vera, share.id), await status(P.editor, share.id)]).toEqual([404, 404])
    // and hears which one it is, as whoever shared it does who tries the link. Nobody else hears that
    const told = async (who: Person) => (await app.call(who, 'GET', path(`/${share.id}/entries`))).body.error.details
    for (const who of [P.editor, P.owner]) expect(await told(who)).toEqual({ chat: { workspaceId: ws, chatId: 'chat-1' } })
    for (const who of [P.vera, P.viewer, P.admin, P.outsider]) expect(await told(who)).toBeUndefined()
    expect((await app.call(P.editor, 'GET', chatPath(ws))).status).toBe(200)
    await w.t.admin`delete from org_groups where id = ${groupId}`
    await w.t.admin`delete from users where primary_email like ${`reads-%-${run}@many.test`}`
  })

  test('it ends with the day that was named, and the copy goes with the next sweep', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.viewer, 'read', { until: later(60_000) })
    await shared(ws, P.vera, 'read', { until: later(120_000) })
    expect(await status(P.viewer, share.id)).toBe(200)
    const began = w.clock.now
    try {
      w.clock.now += 61_000
      expect(await status(P.viewer, share.id)).toBe(404)
      expect(await status(P.vera, share.id)).toBe(200)
      expect(await sweepSharedChats(app.deps)).toEqual({ ended: 0, people: 1 })
      w.clock.now += 61_000
      expect(await status(P.vera, share.id)).toBe(404)
      expect(SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).share).toBeNull()
      expect((await sweepSharedChats(app.deps)).ended).toBe(1)
      expect(await sweepSharedChats(app.deps)).toEqual({ ended: 0, people: 0 })
      expect(await audits('ended', share.id)).toEqual([{ actor_type: 'system', actor_id: 'shared_chats.sweep', target_id: share.id, details: { workspace_id: ws, chat_id: 'chat-1', reason: 'nobody_left' } }])
      // shared again, it begins anew
      const again = await shared(ws, P.viewer)
      expect(again.id).not.toBe(share.id)
      expect(await status(P.viewer, share.id)).toBe(404)
    } finally {
      w.clock.now = began
    }
  })

  test('whoever shared it loses the workspace: what they shared ends at once, what others shared stays', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.viewer, 'read', {}, P.editor)
    await shared(ws, P.vera, 'read', {}, P.owner)
    const role = (to: string) => app.call(P.owner, 'PUT', `/api/v1/orgs/${A}/workspaces/${ws}/access/${P.editor.userId}`, { role: to })
    expect([200, 204]).toContain((await role('viewer')).status)
    expect(await status(P.viewer, share.id)).toBe(404)
    expect(await status(P.vera, share.id)).toBe(200)
    // Back again, theirs is not: it ended
    expect([200, 204]).toContain((await role('editor')).status)
    expect(await status(P.viewer, share.id)).toBe(404)
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = ${ws}`
    expect(await status(P.vera, share.id)).toBe(404)
    await sweepSharedChats(app.deps)
    expect(((await w.t.admin`select 1 from shared_chats where id = ${share.id}`) as unknown[]).length).toBe(0)
  })

  test('everybody else, each route: no place, another organisation, nobody, a guest, tokens', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    const { tell } = await runnerOf(ws)
    await tell(share.id, { now: { ...NOW, ask: QUESTION }, changes: [change(0, entry('m1'))] })
    const all = (who: (method: string, path: string, body?: unknown) => Promise<{ status: number }>) => Promise.all([
      who('GET', path(`/${share.id}`)), who('GET', path(`/${share.id}/entries`)), who('GET', path(`/${share.id}/files/${'a'.repeat(64)}`)),
      who('POST', path(`/${share.id}/messages`), words()), who('POST', path(`/${share.id}/answer`), { askId: 'ask-1', answer: { choices: [['CSV']] } }),
    ].map(async (r) => (await r).status))
    const calls = runner.calls.length
    for (const who of [P.viewer, P.admin, P.outsider]) expect(await all((method, at, body) => app.call(who, method, at, body))).toEqual([404, 404, 404, 404, 404])
    expect(await all((method, at, body) => app.call(null, method, at, body))).toEqual([401, 401, 401, 401, 401])
    expect(await all((method, at, body) => app.call(P.outsider, method, at.replace(A, c.orgB.id), body))).toEqual([404, 404, 404, 404, 404])

    const email = `shw4-guest-${Date.now().toString(36)}@guests.test`
    const guest = await w.signIn(email)
    const projectId = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${projectId}, ${A}, 'SHWG', 'Guests', 'private', ${P.owner.userId})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${projectId}, ${A}, ${P.owner.userId}, 'owner')`
    })
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email, role: 'editor', now: w.clock.now })
    expect(await all((method, at, body) => app.call(guest, method, at, body))).toEqual([404, 404, 404, 404, 404])
    expect((await give(P.owner, ws, to(guest))).status).toBe(422)

    const as = async (who: Person, scopes: string[], service?: 'editor') => {
      const token = await mintToken(w, A, who, scopes, service ? { service } : {})
      return all((method, at, body) => callWith(app, token, method, at, body))
    }
    expect(await as(P.vera, ['skills:read'])).toEqual([403, 403, 403, 403, 403])
    expect(await as(P.vera, ['workspaces:connect'], 'editor')).toEqual([403, 403, 403, 403, 403])
    expect(await as(P.vera, ['workspaces:write'], 'editor')).toEqual([403, 403, 403, 403, 403])
    expect(await as(P.viewer, ['workspaces:connect'])).toEqual([404, 404, 404, 404, 404])
    expect(runner.calls.length).toBe(calls)
    expect(await as(P.vera, ['workspaces:read'])).toEqual([200, 200, 404, 403, 403])
    expect(await as(P.vera, ['workspaces:write'])).toEqual([403, 403, 403, 200, 200])
    expect(await as(P.vera, ['workspaces:connect'])).toEqual([200, 200, 404, 200, 200])
  })

  test('who has the page open, for whoever shares it', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const reading = async () => SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).share!.reading.map(({ userId }) => userId)
    expect(await reading()).toEqual([])
    await read(P.viewer, share.id)
    await read(P.viewer, share.id)
    expect(await reading()).toEqual([P.viewer.userId])
    expect((await audits('opened', share.id)).map(({ actor_id }) => actor_id)).toEqual([P.viewer.userId])
    const began = w.clock.now
    try {
      w.clock.now += 46_000
      expect(await reading()).toEqual([])
      await read(P.viewer, share.id)
      expect(await reading()).toEqual([P.viewer.userId])
      expect((await audits('opened', share.id)).length).toBe(2)
      const two = SharedChat.parse((await give(P.owner, ws, to(P.vera))).body)
      await read(P.vera, share.id)
      expect((await reading()).sort()).toEqual([P.viewer.userId, P.vera.userId].sort())
      // whoever cannot open it any more does not read along either
      const viewer = two.people.find((one) => 'userId' in one.to && one.to.userId === P.viewer.userId)!
      expect((await app.call(P.owner, 'DELETE', path(`/${share.id}/people/${viewer.id}`))).status).toBe(200)
      expect(await reading()).toEqual([P.vera.userId])
    } finally {
      w.clock.now = began
    }
  })
})

describe('the copy', () => {
  test('call by call, and what a call says that does not go on from the last one', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    expect(await r.list()).toEqual({ chats: [{ id: share.id, chatId: 'chat-1', hides: NOTHING_HIDDEN, revision: 1 }], words: [] })
    expect(await r.copy(share.id)).toEqual({ n: 0, entries: [], files: [] })
    expect(await read(P.viewer, share.id)).toMatchObject({ n: 0, total: 0, now: null, entries: [], isAwake: true })
    const [m1, m2, m3] = [entry('m1', { type: 'user' }), entry('m2'), entry('m3', { type: 'tool', toolName: 'Bash', toolStatus: 'executing', toolInput: { command: 'bun test' } })]
    expect((await r.tell(share.id, { changes: [change(0, m1), change(1, m2), change(2, m3)] })).body).toEqual({ result: 'taken', n: 1 })
    // the same call again, whose answer was lost: nothing comes twice
    expect((await r.tell(share.id, { changes: [change(0, m1), change(1, m2), change(2, m3)] })).body).toEqual({ result: 'again', n: 1 })
    expect(await r.copy(share.id)).toEqual({ n: 1, entries: [m1, m2, m3].map((one) => ({ id: one.id, digest: digestOf(one) })), files: [] })
    const all = await read(P.viewer, share.id)
    expect([all.n, all.total, all.isWhole, all.entries.map(({ entry: e }) => e)]).toEqual([1, 3, true, [m1, m2, m3]])
    expect(all.now).toEqual(NOW)
    const done = { ...m3, toolStatus: 'completed' as const, toolResult: '12 pass' }
    expect((await r.tell(share.id, { after: 1, total: 3, now: { ...NOW, isWorking: true, doing: 'Runs the tests' }, changes: [change(2, done)] })).body).toEqual({ result: 'taken', n: 2 })
    const next = await read(P.viewer, share.id, '?after=1')
    expect([next.n, next.isWhole, next.entries, next.now?.doing]).toEqual([2, false, [{ place: 2, entry: done }], 'Runs the tests'])
    // the end of the chat was taken back
    expect((await r.tell(share.id, { after: 2, total: 1 })).body.result).toBe('taken')
    const less = await read(P.viewer, share.id, '?after=2')
    expect([less.total, less.entries]).toEqual([1, []])
    expect((await r.copy(share.id)).entries.length).toBe(1)
    // a state that this copy never had: from the beginning
    const lost = await read(P.viewer, share.id, '?after=99')
    expect([lost.isWhole, lost.entries.length]).toEqual([true, 1])
    // sealed, wherever it lies
    const raw = (await w.t.admin`select encode(body_encrypted, 'escape') as v from shared_chat_entries union all select encode(now_encrypted, 'escape') from shared_chats where now_encrypted is not null`) as Array<{ v: string }>
    expect(raw.length).toBeGreaterThan(1)
    expect(raw.map(({ v }) => v).join('\n')).not.toContain(CONTENT)
  })

  test('thirty times the runner or an answer is lost in the middle: nothing is missing, nothing is there twice', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    const truth = Array.from({ length: 40 }, (_, i) => entry(`e${i}`))
    let copy = await r.copy(share.id)
    for (let death = 0; death < 30; death++) {
      // the chat went on meanwhile
      truth.push(entry(`later-${death}`))
      truth[death] = { ...truth[death]!, content: `changed ${death} ${CONTENT}` }
      const differs = truth.flatMap((one, place) => (copy.entries[place]?.digest === digestOf(one) ? [] : [change(place, one)])).slice(0, 7)
      const told = await r.tell(share.id, { after: copy.n, total: Math.min(truth.length, Math.max(copy.entries.length, (differs.at(-1)?.place ?? 0) + 1)), changes: differs })
      expect(told.body.result).toBe('taken')
      // its answer reached nobody, or the runner is another one: it asks what is there
      if (death % 2 === 0) expect((await r.tell(share.id, { after: copy.n, total: 1, changes: [] })).body.result).toBe('again')
      copy = await r.copy(share.id)
    }
    for (;;) {
      const differs = truth.flatMap((one, place) => (copy.entries[place]?.digest === digestOf(one) ? [] : [change(place, one)])).slice(0, 7)
      if (differs.length === 0) break
      await r.tell(share.id, { after: copy.n, total: Math.max(copy.entries.length, differs.at(-1)!.place + 1), changes: differs })
      copy = await r.copy(share.id)
    }
    const { entries } = await read(P.viewer, share.id)
    expect(entries.map(({ entry: e }) => e)).toEqual(truth)
  })

  test('a chat with 1,000 messages is read in under a second, older ones page by page', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    for (let i = 0; i < 10; i++) {
      const changes = Array.from({ length: 100 }, (_, k) => change(i * 100 + k, entry(`e${i * 100 + k}`, { content: `${i * 100 + k} ${'Some words of an answer. '.repeat(20)}` })))
      expect((await r.tell(share.id, { after: i, total: (i + 1) * 100, changes })).body.result).toBe('taken')
    }
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const began = performance.now()
      const page = await read(P.viewer, share.id)
      times.push(performance.now() - began)
      expect([page.entries.length, page.entries[0]!.place, page.total]).toEqual([200, 800, 1_000])
    }
    const p95 = times.sort((a, b) => a - b)[18]!
    console.log(`the last 200 of 1,000 messages of a shared chat read: p95 ${Math.round(p95)} ms`)
    expect(p95).toBeLessThan(1_000)
    const seen: number[] = []
    for (let before = 1_000; before > 0;) {
      const page = await read(P.viewer, share.id, `?before=${before}`)
      expect(page.isWhole).toBe(false)
      seen.unshift(...page.entries.map(({ place }) => place))
      before = page.entries[0]!.place
    }
    expect(seen).toEqual(Array.from({ length: 1_000 }, (_, i) => i))
    // more changed than one answer holds: the last ones, whole
    const many = await read(P.viewer, share.id, '?after=2')
    expect([many.isWhole, many.entries.length]).toEqual([true, 200])
  })

  test('what somebody leaves out is gone from the copy in the same moment, and the runner hears the new choice', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    const wrote = entry('w1', { type: 'tool', toolName: 'Edit', wrote: ['src/export.ts'], toolInput: { file_path: 'src/export.ts', new_string: CONTENT } })
    const all = [entry('m1'), entry('m2'), wrote, entry('m4')]
    await r.tell(share.id, { changes: all.map((one, i) => change(i, one)) })
    const hide = (hides: Partial<SharedChatHides>, revision: number, by = P.owner) => app.call(by, 'PUT', chatPath(ws, 'chat-1', '/hides'), { hides: { ...NOTHING_HIDDEN, ...hides }, revision })
    expect((await hide({ steps: ['m2'] }, 1)).body).toMatchObject({ revision: 2, hides: { steps: ['m2'] } })
    const kinds = async (query = '') => (await read(P.viewer, share.id, query)).entries.map(({ place, entry: e }) => [place, e.id, e.type, e.content.includes(CONTENT)])
    expect(await kinds()).toEqual([[0, 'm1', 'assistant', true], [1, 'm2', 'left_out', false], [2, 'w1', 'tool', true], [3, 'm4', 'assistant', true]])
    expect(await kinds('?after=1')).toEqual([[1, 'm2', 'left_out', false]])
    expect((await hide({ steps: ['m2'], files: true }, 2)).status).toBe(200)
    expect((await kinds())[2]).toEqual([2, 'w1', 'left_out', false])
    expect((await hide({ steps: ['m2'], files: true, until: 'm1' }, 3)).status).toBe(200)
    expect((await kinds())[0]).toEqual([0, 'm1', 'left_out', false])
    // one who saw the state before does not undo it; the same again changes nothing
    expect(reasonOf(await hide({ steps: [] }, 1, P.editor))).toEqual([409, 'changed_meanwhile'])
    expect((await hide({ steps: ['m2'], files: true, until: 'm1' }, 1, P.editor)).status).toBe(200)
    // a copy that was made with the choice of before is not taken
    expect((await r.tell(share.id, { after: 4, revision: 1, total: 4, changes: [change(1, all[1]!)] })).body.result).toBe('again')
    expect((await r.list()).chats[0]).toMatchObject({ revision: 4, hides: { steps: ['m2'], files: true, until: 'm1' } })
    // shown again: the workspace has it, so it is woken
    runner.calls.length = 0
    expect((await hide({}, 4)).status).toBe(200)
    expect(runner.calls.map(({ channel, wake }) => [channel, wake])).toEqual([['sharedChats:follow', true]])
    const { n: state } = await r.copy(share.id)
    expect((await r.tell(share.id, { after: state, revision: 5, total: 4, changes: all.map((one, i) => change(i, one)) })).body.result).toBe('taken')
    expect((await kinds()).every(([, , , says]) => says)).toBe(true)
    expect((await audits('hidden', share.id)).map(({ details }) => [details.steps, details.files, details.from_later])).toEqual([[1, false, false], [1, true, false], [1, true, true], [0, false, false]])
  })

  test('files: only whole ones, once, as something to save, and not after what showed them is left out', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    const bytes = new TextEncoder().encode(`<script>alert(1)</script>${CONTENT}`)
    const key = createHash('sha256').update(bytes).digest('hex')
    const picture = (at: string | null) => entry('p1', { files: [{ key: at, kind: 'picture', name: 'screen.png', type: 'image/png', size: bytes.length, ...(at === null && { why: 'coming' as const }) }] })
    expect((await r.ask('PUT', `/${share.id}/files/${'b'.repeat(64)}`, bytes)).status).toBeGreaterThanOrEqual(400)
    expect(((await w.t.admin`select 1 from shared_chat_files`) as unknown[]).length).toBe(0)
    const both = await Promise.all([1, 2].map(() => r.ask('PUT', `/${share.id}/files/${key}`, bytes)))
    expect(both.map(({ status: s, body }) => [s, body.result])).toEqual([[200, 'taken'], [200, 'taken']])
    expect((await r.ask('PUT', `/${share.id}/files/${key}`, bytes)).body).toEqual({ result: 'taken' })
    expect((await r.copy(share.id)).files).toEqual([key])
    const file = () => app.request(path(`/${share.id}/files/${key}`), { headers: { cookie: P.viewer.cookie } })
    // no message shows it yet
    expect((await file()).status).toBe(404)
    await r.tell(share.id, { changes: [change(0, picture(key))] })
    const res = await file()
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition'), res.headers.get('x-content-type-options'), res.headers.get('cache-control')]).toEqual([200, 'application/octet-stream', 'attachment', 'nosniff', 'private, no-store'])
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes)
    expect((await app.call(P.vera, 'GET', path(`/${share.id}/files/${key}`))).status).toBe(404)
    // the routes of the storage do not give it out
    const [object] = (await w.t.admin`select id from objects where owner_ref = ${`shared_chat:${share.id}`} and state = 'ready'`) as [{ id: string }]
    for (const who of [P.viewer, P.owner]) expect((await app.call(who, 'GET', `/api/v1/orgs/${A}/objects/${object.id}/download-url`)).status).toBe(404)
    await app.call(P.owner, 'PUT', chatPath(ws, 'chat-1', '/hides'), { hides: { ...NOTHING_HIDDEN, steps: ['p1'] }, revision: 1 })
    expect((await file()).status).toBe(404)
    // and everything goes with the share
    await r.ask('PUT', `/${share.id}/files/${key}`, bytes)
    expect((await app.call(P.owner, 'DELETE', path(`/${share.id}`))).body).toEqual({ isOver: true })
    expect(((await w.t.admin`select state from objects where owner_ref = ${`shared_chat:${share.id}`}`) as Array<{ state: string }>).every(({ state }) => state !== 'ready')).toBe(true)
    expect((await r.ask('PUT', `/${share.id}/files/${key}`, bytes)).status).toBe(404)
  })

  test('the runner of another workspace finds nothing, and one that tells nonsense changes nothing', async () => {
    const [ws, other] = [await workspace(), await workspace()]
    const share = await shared(ws, P.vera, 'write')
    const [r, stranger] = [await runnerOf(ws), await runnerOf(other)]
    runner.onCall('sharedChats:say', () => { throw new RunnerCallError('workspace_unavailable', 'x', 'starting') })
    const said = words()
    expect((await app.call(P.vera, 'POST', path(`/${share.id}/messages`), said)).body).toEqual({ result: 'waits' })
    expect(await stranger.list()).toEqual({ chats: [], words: [] })
    expect((await stranger.ask('GET', `/${share.id}`)).status).toBe(404)
    expect((await stranger.tell(share.id, { changes: [change(0, entry('x'))] })).status).toBe(404)
    expect((await stranger.ask('PUT', `/${share.id}/files/${'a'.repeat(64)}`, new Uint8Array(3))).status).toBe(404)
    expect((await stranger.ask('POST', `/${share.id}/gone`, {})).body).toEqual({ isOver: false })
    expect((await stranger.ask('POST', `/words/${said.id}/taken`, { result: 'taken' })).body).toEqual({ isKnown: false })
    expect((await r.list()).words.length).toBe(1)
    for (const bad of [{ after: -1 }, { total: 20_000 }, { changes: [{ place: 0, digest: 'x', entry: entry('m') }] }, { changes: [change(0, { ...entry('m'), type: 'secret' as never })] }, { now: {} as never }, { changes: [change(0, { ...entry('m'), content: 'x'.repeat(30_000) })] }]) {
      expect((await r.tell(share.id, bad)).status).toBe(400)
    }
    expect((await r.copy(share.id)).n).toBe(0)
    // the chat was deleted there
    expect((await r.ask('POST', `/${share.id}/gone`, {})).body).toEqual({ isOver: true })
    expect((await r.ask('POST', `/${share.id}/gone`, {})).body).toEqual({ isOver: false })
    expect(await status(P.vera, share.id)).toBe(404)
    expect((await audits('ended', share.id)).map(({ details }) => details.reason)).toEqual(['chat_deleted'])
  })
})

describe('a page that waits', () => {
  test('gets the next change at once, and is closed within five seconds when the share ends', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    await r.tell(share.id, { changes: [change(0, entry('m1'))] })
    const { mark } = await read(P.viewer, share.id)
    const waits = entriesOf(P.viewer, share.id, `?after=1&mark=${mark}&waitFor=change`)
    await Bun.sleep(300)
    let began = performance.now()
    await r.tell(share.id, { after: 1, total: 2, changes: [change(1, entry('m2'))] })
    const got = SharedChatEntries.parse((await waits).body)
    expect([got.n, got.entries.map(({ entry: e }) => e.id)]).toEqual([2, ['m2']])
    expect(performance.now() - began).toBeLessThan(1_500)
    // LST-4: the time that a page waits is no slowness of ours in the numbers
    const line = app.logs().findLast((l) => l.event === 'request' && Number(l.waited_ms) > 0)!
    expect(line.waited_ms).toBeWithin(200, 5_000)
    expect(line.duration_ms).toBeLessThan(1_000)

    // what the reader may do has changed, and no entry
    const second = entriesOf(P.viewer, share.id, `?after=2&mark=${got.mark}&waitFor=change`)
    await Bun.sleep(200)
    await shared(ws, P.viewer, 'read', { until: later(DAY), was: { can: 'read', until: null } })
    const changed = SharedChatEntries.parse((await second).body)
    expect([changed.share.until, changed.entries, changed.now, changed.mark === got.mark]).toEqual([later(DAY), [], NOW, false])

    // taken away: by somebody, and because whoever shared it lost the workspace without anybody telling
    const ends = {
      person: (of: SharedChat) => app.call(P.owner, 'DELETE', path(`/${of.id}/people/${of.people[0]!.id}`)),
      place: () => w.t.admin`delete from workspace_access where workspace_id = ${ws} and user_id = ${P.owner.userId}`,
    }
    for (const end of [ends.person, ends.place]) {
      const of = SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).share ?? (await shared(ws))
      const third = entriesOf(P.viewer, of.id, `?after=${(await read(P.viewer, of.id)).n}&waitFor=change`)
      await Bun.sleep(200)
      began = performance.now()
      await end(of)
      expect((await third).status).toBe(404)
      expect(performance.now() - began).toBeLessThan(5_000)
    }
  })

  test('twenty readers of one chat all hear of a change', async () => {
    const ws = await workspace()
    const share = await shared(ws)
    const r = await runnerOf(ws)
    await r.tell(share.id, { changes: [change(0, entry('m1'))] })
    const all = Array.from({ length: 20 }, () => entriesOf(P.viewer, share.id, '?after=1&waitFor=change'))
    await Bun.sleep(400)
    const began = performance.now()
    await r.tell(share.id, { after: 1, total: 2, changes: [change(1, entry('m2'))] })
    expect((await Promise.all(all)).map((res) => res.body.n)).toEqual(Array.from({ length: 20 }, () => 2))
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('who writes', () => {
  const say = (who: Person | null, id: string, body: unknown = words()) => app.call(who, 'POST', path(`/${id}/messages`), body)

  test('a message goes to the one chat in the name of its writer; who only reads is refused', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    await shared(ws, P.viewer, 'read')
    runner.calls.length = 0
    const said = words()
    expect((await say(P.vera, share.id, said)).body).toEqual({ result: 'sent' })
    expect(runner.calls).toEqual([expect.objectContaining({
      service: 'shared-chats', channel: 'sharedChats:say', target: { orgId: A, workspaceId: ws }, actingFor: { userId: P.vera.userId, oneChat: 'chat-1' }, wake: true,
      args: [{ id: said.id, sharedChatId: share.id, chatId: 'chat-1', text: said.text, from: { id: P.vera.userId, name: expect.any(String) }, mayChange: true }],
    })])
    expect((await read(P.vera, share.id)).waiting).toEqual([])
    expect(await audits('said', share.id)).toEqual([{ actor_type: 'user', actor_id: P.vera.userId, target_id: share.id, details: { workspace_id: ws, chat_id: 'chat-1', message_id: said.id, length: said.text.length } }])
    expect(reasonOf(await say(P.viewer, share.id))).toEqual([403, 'read_only'])
    expect((await say(P.owner, share.id)).status).toBe(404)
    for (const bad of [{}, { id: 'x', text: 'a' }, { ...words(), text: '  ' }, { ...words(), text: 'x'.repeat(SHARED_CHAT_LIMITS.message + 1) }, { ...words(), chatId: 'chat-2' }]) expect((await say(P.vera, share.id, bad)).status).toBe(400)
    expect(runner.calls.length).toBe(1)
  })

  test('the workspace cannot be started: the message waits, is there after it started, and comes once', async () => {
    const ws = await workspace({ owner: 'owner', editor: 'editor' }, 'stopped')
    const share = await shared(ws, P.vera, 'write')
    const r = await runnerOf(ws)
    runner.onCall('sharedChats:say', () => { throw new RunnerCallError('workspace_unavailable', 'x', 'starting') })
    const said = words()
    const twice = await Promise.all([say(P.vera, share.id, said), say(P.vera, share.id, said)])
    expect(twice.map((res) => [res.status, res.body])).toEqual([[200, { result: 'waits' }], [200, { result: 'waits' }]])
    const page = await read(P.vera, share.id)
    expect([page.waiting.map(({ id, text }) => [id, text]), page.isAwake, page.wakers.length]).toEqual([[[said.id, said.text]], false, 2])
    // for the others it is not there
    await shared(ws, P.viewer)
    expect((await read(P.viewer, share.id)).waiting).toEqual([])
    // the number belongs to this message
    expect(reasonOf(await say(P.vera, share.id, { id: said.id, text: 'Something else' }))).toEqual([409, 'id_taken'])
    expect((await r.list()).words).toEqual([{ id: said.id, sharedChatId: share.id, chatId: 'chat-1', text: said.text, from: { id: P.vera.userId, name: expect.any(String) }, mayChange: true }])
    const raw = (await w.t.admin`select encode(text_encrypted, 'escape') as v from shared_chat_words`) as Array<{ v: string }>
    expect(raw.map(({ v }) => v).join()).not.toContain(CONTENT)
    const waits = entriesOf(P.vera, share.id, `?after=${page.n}&mark=${page.mark}&waitFor=change`)
    await Bun.sleep(200)
    expect((await r.ask('POST', `/words/${said.id}/taken`, { result: 'taken' })).body).toEqual({ isKnown: true })
    expect(SharedChatEntries.parse((await waits).body).waiting).toEqual([])
    expect((await r.ask('POST', `/words/${said.id}/taken`, { result: 'taken' })).body).toEqual({ isKnown: false })
    expect((await r.list()).words).toEqual([])
    expect((await audits('said', share.id)).length).toBe(1)
  })

  test('an own role: who may not start work only reads, who may not change files says so to the workspace', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    const as = async (rights: string[]) => {
      await w.t.admin`delete from org_roles where org_id = ${A}`
      const roleId = Bun.randomUUIDv7()
      await w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A}, ${roleId}, 'Writes', ${rights}, ${rights})`
      await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A}, gen_random_uuid(), ${roleId}, ${P.vera.userId})`
      runner.calls.length = 0
      return [(await read(P.vera, share.id)).share.can, (await say(P.vera, share.id)).status, (runner.calls[0]?.args[0] as { mayChange?: boolean } | undefined)?.mayChange]
    }
    // as a viewer, so that the own role alone gives them what they have
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${A} and user_id = ${P.vera.userId}`
    rows.set(OWN_ROLES_FLAG, { enabled: true, percent: 100 })
    await flags.refresh()
    try {
      expect(await as(['cowork.approve'])).toEqual(['read', 403, undefined])
      expect(await as(['cowork.threads.start'])).toEqual(['write', 200, false])
      expect(await as(['cowork.threads.start', 'cowork.files.change'])).toEqual(['write', 200, true])
    } finally {
      rows.delete(OWN_ROLES_FLAG)
      await flags.refresh()
      await w.t.admin`delete from org_roles where org_id = ${A}`
      await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${P.vera.userId}`
    }
  })

  test('at most twenty wait for one chat; what waits of somebody who may not write there any more is dropped', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    const r = await runnerOf(ws)
    runner.onCall('sharedChats:say', () => { throw new RunnerCallError('timeout', 'x') })
    for (let i = 0; i < 20; i++) expect((await say(P.vera, share.id)).body).toEqual({ result: 'waits' })
    expect(reasonOf(await say(P.vera, share.id))).toEqual([422, 'limit_reached'])
    expect((await r.list()).words.length).toBe(20)
    expect((await give(P.owner, ws, to(P.vera), { can: 'read', was: { can: 'write', until: null } })).status).toBe(200)
    expect((await r.list()).words).toEqual([])
    expect((await read(P.vera, share.id)).share.can).toBe('read')
    // Nor later, when they may write again
    expect((await give(P.owner, ws, to(P.vera), { can: 'write', was: { can: 'read', until: null } })).status).toBe(200)
    expect((await r.list()).words).toEqual([])
  })

  test('the chat is gone, and what the workspace refuses', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    runner.onCall('sharedChats:say', () => ({ result: 'gone' }))
    expect((await say(P.vera, share.id)).status).toBe(404)
    runner.onCall('sharedChats:say', () => { throw new RunnerCallError('refused', 'x', 'one_chat_channel') })
    expect((await say(P.vera, share.id)).body).toEqual({ result: 'waits' })
  })

  test('a question is answered once, in the name of who was first', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    await shared(ws, P.viewer, 'read')
    const r = await runnerOf(ws)
    const answers = (who: Person, body: unknown = { askId: 'ask-1', answer: { choices: [['CSV']] } }) => app.call(who, 'POST', path(`/${share.id}/answer`), body)
    runner.calls.length = 0
    // nothing is asked yet
    expect((await answers(P.vera)).body).toEqual({ result: 'over' })
    const { revision } = (await r.list()).chats[0]!
    expect((await r.tell(share.id, { revision, now: { ...NOW, ask: { kind: 'member' } } })).body.result).toBe('taken')
    expect((await answers(P.vera)).body).toEqual({ result: 'over' })
    expect((await r.tell(share.id, { revision, after: 1, now: { ...NOW, ask: QUESTION } })).body.result).toBe('taken')
    expect((await answers(P.vera, { askId: 'ask-0', answer: { text: 'x' } })).body).toEqual({ result: 'over' })
    expect(runner.calls).toEqual([])
    expect(reasonOf(await answers(P.viewer))).toEqual([403, 'read_only'])
    let taken = false
    runner.onCall('sharedChats:answer', () => {
      if (taken) return { result: 'over' }
      taken = true
      return { result: 'taken' }
    })
    const both = await Promise.all([answers(P.vera), answers(P.vera, { askId: 'ask-1', answer: { text: `Neither ${CONTENT}` } })])
    expect(both.map((res) => res.body.result).sort()).toEqual(['over', 'taken'])
    // the two of them are on their way at the same time: whichever came first is the one that was taken
    const first = both[0]!.body.result === 'taken' ? { choices: [['CSV']] } : { text: `Neither ${CONTENT}` }
    expect(runner.calls[0]).toMatchObject({ channel: 'sharedChats:answer', wake: false, actingFor: { userId: P.vera.userId, oneChat: 'chat-1' }, args: [{ chatId: 'chat-1', askId: 'ask-1', answer: first, from: { id: P.vera.userId }, mayChange: true }] })
    expect((await audits('answered', share.id)).length).toBe(1)
    const fails = async (...args: ConstructorParameters<typeof RunnerCallError>) => {
      runner.onCall('sharedChats:answer', () => { throw new RunnerCallError(...args) })
      const res = await answers(P.vera)
      return [res.status, res.body.result ?? res.body.error?.details?.reason]
    }
    // a workspace that sleeps asks nothing any more
    expect(await fails('workspace_unavailable', 'x', 'starting')).toEqual([200, 'over'])
    expect(await fails('timeout', 'x')).toEqual([503, 'workspace_starting'])
    runner.onCall('sharedChats:answer', () => ({ yes: 1 }))
    expect((await answers(P.vera)).status).toBe(503)
    for (const bad of [{}, { askId: 'ask-1' }, { askId: 'ask-1', answer: {} }, { askId: 'ask-1', answer: { text: ' ' } }, { askId: 'ask-1', answer: { text: 'x', choices: [['CSV']] } }, { askId: 'ask-1', answer: { choices: [] } }]) expect((await answers(P.vera, bad)).status).toBe(400)
  })
})

describe('what is shared, all of it', () => {
  const list = async (who: Person, query: string) => SharedChatList.parse((await app.call(who, 'GET', path(`?which=${query}`))).body)
  const titles = async (who: Person, query: string) => (await list(who, query)).chats.map(({ workspace: at, id }) => at?.chatId ?? id)

  test('with me, by me, and for an administrator everything; page by page, and by words of the title', async () => {
    const ws = await workspace()
    const one = await shared(ws, P.viewer, 'read', { chat: 'one' })
    await shared(ws, P.vera, 'write', { chat: 'one' })
    runner.onCall('sharedChats:look', () => ({ result: 'seen', look: { ...LOOK, title: '100% \u202Eof_the Bills' } }))
    w.clock.now += 1_000
    await shared(ws, P.viewer, 'read', { chat: 'two' }, P.editor)
    const mine = await list(P.viewer, 'with_me')
    expect([mine.total, mine.nextCursor, mine.chats.map(({ title, can, people, workspace: at, mayEnd }) => [title, can, people, at, mayEnd])]).toEqual([2, null, [['100% of_the Bills', 'read', null, null, false], [LOOK.title, 'read', null, null, false]]])
    expect(await titles(P.owner, 'by_me')).toEqual(['one'])
    expect((await list(P.owner, 'by_me')).chats[0]!.people!.length).toBe(2)
    expect(await titles(P.editor, 'by_me')).toEqual(['two'])
    expect(await titles(P.owner, 'with_me')).toEqual([])
    expect(await titles(P.admin, 'all')).toEqual(['two', 'one'])
    expect((await list(P.admin, 'all')).chats.every(({ mayEnd, people }) => mayEnd && people!.length > 0)).toBe(true)
    for (const who of [P.editor, P.viewer]) expect((await app.call(who, 'GET', path('?which=all'))).status).toBe(403)
    expect(await titles(P.viewer, `with_me&words=${encodeURIComponent('100% OF_')}`)).toEqual([(mine.chats[0]!.id)])
    expect(await titles(P.viewer, 'with_me&words=nothing')).toEqual([])
    // an administrator ends one that is not theirs, and it is over for everybody
    expect((await app.call(P.admin, 'DELETE', path(`/${one.id}`))).body).toEqual({ isOver: true })
    expect((await app.call(P.admin, 'DELETE', path(`/${one.id}`))).status).toBe(404)
    expect([await status(P.viewer, one.id), await status(P.vera, one.id)]).toEqual([404, 404])
    expect(await titles(P.admin, 'all')).toEqual(['two'])
    expect((await audits('ended', one.id)).map(({ actor_id, details }) => [actor_id, details.reason])).toEqual([[P.admin.userId, 'person']])

    await w.t.admin`
      with made as (insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_at, changed_at)
        select gen_random_uuid(), ${A}, ${ws}, 'more-' || i, 'More ' || i, ${JSON.stringify(NOTHING_HIDDEN)}::text::jsonb, now() - i * interval '1 minute', now() from generate_series(1, 120) i returning id)
      insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, given_by, given_at) select gen_random_uuid(), ${A}, id, ${P.viewer.userId}, 'read', ${P.owner.userId}, now() from made`
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: SharedChatList = await list(P.viewer, `with_me${cursor ? `&cursor=${cursor}` : ''}`)
      expect(page.total).toBe(121)
      seen.push(...page.chats.map(({ id }) => id))
      cursor = page.nextCursor
    } while (cursor)
    expect([seen.length, new Set(seen).size]).toEqual([121, 121])
    expect((await app.call(P.viewer, 'GET', path('?which=with_me&cursor=nonsense'))).status).toBe(400)
  })

  test('one person is taken from it, the others stay; the last one ends it', async () => {
    const ws = await workspace()
    await shared(ws, P.viewer)
    const share = await shared(ws, P.vera, 'write')
    const [viewer, vera] = share.people.map(({ id }) => id)
    expect((await app.call(P.editor, 'DELETE', path(`/${share.id}/people/${viewer}`))).body).toEqual({ isOver: false })
    expect((await app.call(P.editor, 'DELETE', path(`/${share.id}/people/${viewer}`))).body).toEqual({ isOver: false })
    expect([await status(P.viewer, share.id), await status(P.vera, share.id)]).toEqual([404, 200])
    expect((await app.call(P.vera, 'DELETE', path(`/${share.id}/people/${vera}`))).status).toBe(404)
    expect((await app.call(P.editor, 'DELETE', path(`/${share.id}/people/${vera}`))).body).toEqual({ isOver: true })
    expect((await audits('taken', share.id)).map(({ details }) => details.to_id)).toEqual([P.viewer.userId, P.vera.userId])
    expect((await audits('ended', share.id)).length).toBe(1)
  })

  test('the rule of the organisation: reading only, and not at all', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    const rule = (who: Person | null, body?: unknown) => app.call(who, body ? 'PUT' : 'GET', `/api/v1/orgs/${A}/shared-chat-rules`, body)
    expect(SharedChatRules.parse((await rule(P.admin)).body)).toEqual({ most: 'write', revision: 0, updatedAt: null, updatedByName: null })
    for (const who of [P.editor, P.viewer]) expect([(await rule(who)).status, (await rule(who, { most: 'read', revision: 0 })).status]).toEqual([403, 403])
    expect([(await rule(P.outsider)).status, (await rule(null)).status]).toEqual([404, 401])
    for (const bad of [{ most: 'all', revision: 0 }, { most: 'read' }, { most: 'read', revision: 0, x: 1 }]) expect((await rule(P.admin, bad)).status).toBe(400)
    runner.onCall('sharedChats:say', () => { throw new RunnerCallError('timeout', 'x') })
    await app.call(P.vera, 'POST', path(`/${share.id}/messages`), words())
    expect((await rule(P.admin, { most: 'read', revision: 0 })).body).toMatchObject({ most: 'read', revision: 1, updatedByName: expect.any(String) })
    expect(reasonOf(await rule(P.owner, { most: 'nobody', revision: 0 }))).toEqual([409, 'changed_meanwhile'])
    expect([(await read(P.vera, share.id)).share.can, (await read(P.vera, share.id)).waiting]).toEqual(['read', []])
    expect(reasonOf(await app.call(P.vera, 'POST', path(`/${share.id}/messages`), words()))).toEqual([403, 'read_only'])
    expect(reasonOf(await give(P.owner, ws, to(P.viewer), { can: 'write' }))).toEqual([403, 'shared_chat_rule'])
    expect(await lastDenied()).toEqual({ actor_id: P.owner.userId, details: expect.objectContaining({ action: 'shared_chat.give', reason: 'shared_chat_rule' }) })
    expect((await give(P.owner, ws, to(P.viewer))).status).toBe(200)
    expect(SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).most).toBe('read')
    expect((await rule(P.admin, { most: 'nobody', revision: 1 })).status).toBe(200)
    expect([await status(P.vera, share.id), await status(P.viewer, share.id)]).toEqual([404, 404])
    expect((await audits('ended', share.id)).map(({ details }) => details.reason)).toEqual(['rules'])
    expect(reasonOf(await give(P.owner, ws, to(P.viewer)))).toEqual([403, 'shared_chat_rule'])
    expect((await app.call(P.owner, 'GET', `${chatPath(ws, 'chat-1', '/whom')}?words=${encodeURIComponent(P.vera.email)}`)).body).toEqual({ found: [], hasMore: false })
    const changes = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'shared_chat.rules_changed' order by occurred_at, id`) as Array<{ details: unknown }>
    expect(changes.map(({ details }) => details)).toEqual([{ from: 'write', to: 'read', ended: 0 }, { from: 'read', to: 'nobody', ended: 1 }])
  })

  test('a set of rules keeps whoever it holds for from sharing with somebody outside of the workspace, from the moment on when it is given', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.viewer, 'read', {}, P.editor)
    await shared(ws, P.vera)
    const r = await runnerOf(ws)
    await shared(ws, P.admin, 'write', {}, P.editor)
    runner.onCall('sharedChats:say', () => { throw new RunnerCallError('workspace_unavailable', 'x', 'starting') })
    const said = words()
    expect((await app.call(P.admin, 'POST', path(`/${share.id}/messages`), said)).body).toEqual({ result: 'waits' })
    expect((await r.list()).words.map(({ id }) => id)).toEqual([said.id])
    const groupId = Bun.randomUUIDv7()
    await w.t.admin`insert into org_groups (id, org_id, name) values (${groupId}, ${A}, 'Outside help')`
    await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A}, ${groupId}, ${P.editor.userId})`
    rows.set(RULE_SETS_FLAG, { enabled: true, percent: 100 })
    await flags.refresh()
    try {
      const made = await app.call(P.admin, 'POST', `/api/v1/orgs/${A}/rule-sets`, { name: 'Strict', rules: { sharing: 'workspace' } })
      expect(made.status).toBe(201)
      expect((await app.call(P.admin, 'POST', `/api/v1/orgs/${A}/rule-sets/${made.body.id}/places`, { to: [{ kind: 'group', id: groupId }] })).status).toBeLessThan(300)
      expect([await status(P.viewer, share.id), await status(P.vera, share.id)]).toEqual([404, 200])
      const refused = await give(P.editor, ws, to(P.admin))
      expect(refused.status).toBe(403)
      expect(refused.body.error.message).toContain('Strict')
      expect(await lastDenied()).toEqual({ actor_id: P.editor.userId, details: expect.objectContaining({ action: 'rule_set.sharing', reason: 'rule_set' }) })
      expect(SharedChatOfChat.parse((await app.call(P.editor, 'GET', chatPath(ws))).body).most).toBe('nobody')
      expect(SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).most).toBe('write')
      // what waits for the workspace does not go in by what they shared, also before the sweep
      expect((await r.list()).words).toEqual([])
      expect(await sweepSharedChats(app.deps)).toMatchObject({ ended: 0 })
      expect(SharedChatOfChat.parse((await app.call(P.owner, 'GET', chatPath(ws))).body).share!.people.map(({ to: whom }) => idOfPerson(whom))).toEqual([P.vera.userId])
      expect((await app.call(P.admin, 'DELETE', `/api/v1/orgs/${A}/rule-sets/${made.body.id}?expectedVersion=1&evenInUse=true`)).status).toBe(204)
      // what ended does not come back
      expect(await status(P.viewer, share.id)).toBe(404)
      expect((await give(P.editor, ws, to(P.viewer))).status).toBe(200)
    } finally {
      rows.delete(RULE_SETS_FLAG)
      await flags.refresh()
      await w.t.admin`delete from org_groups where id = ${groupId}`
    }
  })

  test('switched off: nobody shares, reads or writes, the workspaces have nothing to send, and what is shared can be ended', async () => {
    const ws = await workspace()
    const share = await shared(ws, P.vera, 'write')
    const r = await runnerOf(ws)
    await r.tell(share.id, { changes: [change(0, entry('m1'))] })
    runner.calls.length = 0
    await switchTo(false)
    for (const res of [
      await app.call(P.owner, 'GET', chatPath(ws)), await give(P.owner, ws, to(P.viewer)), await app.call(P.owner, 'POST', chatPath(ws, 'chat-1', '/look'), { hides: NOTHING_HIDDEN }), await entriesOf(P.vera, share.id),
      await app.call(P.owner, 'GET', `${chatPath(ws, 'chat-1', '/whom')}?words=a`),
      await app.call(P.vera, 'GET', path(`/${share.id}`)), await app.call(P.vera, 'POST', path(`/${share.id}/messages`), words()), await app.call(P.vera, 'POST', path(`/${share.id}/answer`), { askId: 'a', answer: { text: 'x' } }),
    ]) expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    expect(runner.calls).toEqual([])
    expect(await r.list()).toEqual({ chats: [], words: [] })
    expect((await r.tell(share.id, { after: 1 })).status).toBe(403)
    await switchTo(true)
    expect((await read(P.vera, share.id)).entries.length).toBe(1)
    await switchTo(false)
    expect((await app.call(P.owner, 'DELETE', path(`/${share.id}`))).body).toEqual({ isOver: true })
  })
})
