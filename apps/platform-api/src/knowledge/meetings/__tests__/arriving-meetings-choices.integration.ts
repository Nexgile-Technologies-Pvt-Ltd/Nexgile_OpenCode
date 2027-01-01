/**
 * What a person decides about their meetings, and who may decide what (KNW-6, #1945): people from outside; a meeting they are asked about; for
 * themselves alone; the roles, the other projects and the other organisation; the same request twice; a paused connection, one that goes, the
 * switch; the limits; a person who loses their right or leaves; the note at the file; what the audit log keeps.
 *
 * What every place does alike is in meetings-cases.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ARRIVING_MEETING_LIMITS, type ArrivingMeeting, type KnowledgeConnection, MeetingsDisconnected, type MeetingConnectionKind } from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { lockUsage } from '../../../modules/storage/quota.ts'
import { DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'
import { A, B, P, project, w } from '../../__tests__/sync-world.ts'
import { lockKnowledge } from '../../lock.ts'
import { choiceFor, lookFor } from '../look.ts'
import { arrivingMeetings } from '../service.ts'
import type { ChoiceRow } from '../store.ts'
import {
  answer, at, call, came, CARLA, choose, chooseSeries, closeMeetingsWorld, connect, connections, elsewhere, expectNoWord, fakes, held, HOUR, inbox, later, look, mia, mine, MINUTE, namesCame, nothingThere, off, ok, openMeetingsWorld, pass, PLACES,
  readings, refusal, shop, signedIn, T,
} from './meetings-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openMeetingsWorld('km-choices'), 120_000)
afterAll(closeMeetingsWorld)
beforeEach(nothingThere)
afterEach(() => expectNoWord(['Weekly', 'Carla', 'customer.test', 'refund', 'made-up-meetings-secret']))

const NOWHERE = '0195d8a4-6c1e-7a00-8000-0000000000ff'
let connection: KnowledgeConnection
/** The Editor is signed in at the place and chose nothing yet. */
async function connected(kind: MeetingConnectionKind = 'teams_meetings') {
  connection = await connect(kind)
  expect(await signedIn(P.editor, connection)).toBe('ok')
  return fakes[PLACES[kind]]
}
const words = (over: object = {}) => ({ kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false, ...over }) as Parameters<typeof choose>[1]
const ask = (over: object = {}) => ({ kind: 'ask', connectionId: connection.id, isPrivate: false, ...over }) as Parameters<typeof choose>[1]
/** The same, with the meetings that have "weekly" in their name chosen for the project. */
async function ready(kind?: MeetingConnectionKind, over: object = {}) {
  const place = await connected(kind)
  const choice = ok(await choose(P.editor, words(over)), 201)
  await pass(1)
  return { place, choice }
}
const inOrganisation = (userId: string, role: 'viewer' | 'editor') => w.t.admin`update memberships set role = ${role} where org_id = ${A} and user_id = ${userId}`
const states = (list: readonly ArrivingMeeting[]) => list.map((m) => [m.name, m.state, m.reason])
const audits = async (action: string) => (await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ actor_id: string | null; details: Record<string, unknown> }>

test('a choice is for what ends from its second on: Zoom and Google say no finer time', () => {
  const chosen = { kind: 'ask', createdAt: new Date('2026-12-28T09:00:05.900Z') } as ChoiceRow
  const endedAt = (at: string) => choiceFor({ name: 'Weekly', series: null, endedAt: new Date(at) }, [chosen])
  expect(endedAt('2026-12-28T09:00:05.000Z')).toBe(chosen)
  expect(endedAt('2026-12-28T09:00:04.999Z')).toBeNull()
})

describe('people from outside', () => {
  test('a meeting with somebody from outside waits for a word of its person, says who it was, and comes once they gave it', async () => {
    const { place } = await ready()
    held(place, 'Weekly with a customer', { with: [T.mia, CARLA] })
    held(place, 'Weekly')
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly'])
    const { waiting } = await mine(P.editor)
    expect(waiting).toMatchObject([{ name: 'Weekly with a customer', state: 'outside', outside: { count: 1, names: ['Carla Customer'] }, isPrivate: false, fileId: null }])
    expect(await inbox(P.editor)).toEqual([{ type: 'specs.meeting.waits', payload: expect.objectContaining({ kind: 'outside', on: waiting[0]!.startedAt }) }])
    // the notice says neither what the meeting is called nor who was there
    expect(JSON.stringify(await inbox(P.editor))).not.toMatch(/Weekly|Carla|customer/)

    expect(refusal(await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: true }))).toEqual([409, 'conflict', 'outside_must_know'])
    expect((await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: false, outsideKnow: true })).status).toBe(400)
    await pass(12)
    expect(await came()).toHaveLength(1)
    expect(ok(await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))).toMatchObject({ state: 'waiting' })
    await pass(12)
    expect((await namesCame()).sort()).toEqual(['Meetings/Weekly', 'Meetings/Weekly with a customer'])
    expect((await mine(P.editor)).waiting).toEqual([])
    // who it was is kept no longer than the question
    expect((await mine(P.editor)).recent.find((m) => m.name === 'Weekly with a customer')!.outside).toEqual({ count: 1, names: [] })
    // the same answer once more is answered as it is, and nothing comes twice
    expect(ok(await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))).toMatchObject({ state: 'taken' })
    await pass(12)
    expect(await came()).toHaveLength(2)
  })

  test('with "people from outside know it too" they come by themselves, until the person takes that back', async () => {
    const { place, choice } = await ready('teams_meetings', { outsideKnow: true })
    held(place, 'Weekly one', { with: [CARLA] })
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly one'])
    expect(ok(await call(P.editor, 'PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: false }))).toMatchObject({ outsideKnowAt: null, meetings: 1 })
    held(place, 'Weekly two', { with: [CARLA] })
    await pass(12)
    expect(await came()).toHaveLength(1)
    expect(states((await mine(P.editor)).waiting)).toEqual([['Weekly two', 'outside', null]])
    // from the next one on
    expect(ok(await call(P.editor, 'PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: true })).outsideKnowAt).not.toBeNull()
    held(place, 'Weekly three', { with: [CARLA] })
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly one', 'Meetings/Weekly three'])
    expect(states((await mine(P.editor)).waiting)).toEqual([['Weekly two', 'outside', null]])
  })

  test('Teams: somebody speaks whom nobody invited', async () => {
    const { place } = await ready()
    held(place, 'Weekly', { lines: [{ speaker: 'Eddie Editor', at: 3, text: 'Welcome.' }, { speaker: 'Carla Customer', at: 9, text: 'Good morning.' }] })
    await pass(12)
    expect(await came()).toEqual([])
    const { waiting } = await mine(P.editor)
    expect(waiting).toMatchObject([{ state: 'outside', outside: { count: 1, names: ['Carla Customer'] } }])
    expect(await inbox(P.editor)).toHaveLength(1)
    ok(await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))
    await pass(12)
    expect(await came()).toHaveLength(1)
  })

  for (const kind of ['teams_meetings', 'google_meet'] as const) {
    test(`${kind}: signed in there with an address that nobody here has, the person themselves is not from outside`, async () => {
      connection = await connect(kind)
      const place = fakes[PLACES[kind]]
      // as with the account of a test company, for a try
      const [trial, second] = [{ name: 'Tess Trial', address: 'tess@test-company.test' }, { name: 'Sam Second', address: 'sam@test-company.test' }]
      expect(await signedIn(P.editor, connection, { as: trial.address })).toBe('ok')
      ok(await choose(P.editor, words()), 201)
      await pass(1)
      const lines = [{ speaker: 'Tess Trial', at: 3, text: 'Welcome.' }]
      held(place, 'Weekly with a colleague', { by: trial, with: [T.mia], lines })
      held(place, 'Weekly with a second account', { by: trial, with: [second], lines })
      await pass(12)
      expect(await namesCame()).toEqual(['Meetings/Weekly with a colleague'])
      expect((await mine(P.editor)).waiting).toMatchObject([{ name: 'Weekly with a second account', state: 'outside', outside: { count: 1, names: ['Sam Second'] } }])
    })
  }

  test('Zoom: an account that does not say who was there counts as somebody from outside', async () => {
    const { place } = await ready('zoom_meetings')
    place.hidesPeople = true
    held(place, 'Weekly')
    await pass(12)
    expect(await came()).toEqual([])
    const { waiting } = await mine(P.editor)
    expect(waiting).toMatchObject([{ state: 'outside', outside: null }])
    ok(await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))
    await pass(12)
    expect(await came()).toHaveLength(1)
  })
})

describe('one after the other', () => {
  test('"ask me after each": one notice for each, and only the ones with a yes come', async () => {
    const place = await connected()
    ok(await choose(P.editor, ask()), 201)
    await pass(1)
    held(place, 'Salaries')
    held(place, 'Kick-off')
    held(place, 'With a customer', { with: [CARLA] })
    await pass(12)
    expect(await came()).toEqual([])
    const { waiting, choices } = await mine(P.editor)
    expect(choices).toMatchObject([{ kind: 'ask', name: null, everyoneKnowsAt: null, outsideKnowAt: null }])
    const [salaries, kickOff, customer] = ['Salaries', 'Kick-off', 'With a customer'].map((name) => waiting.find((m) => m.name === name)!)
    expect(waiting.map((m) => m.state)).toEqual(['asked', 'asked', 'asked'])
    expect((await inbox(P.editor)).map((n) => [n.type, n.payload.kind])).toEqual(Array(3).fill(['specs.meeting.waits', 'asked']))
    await pass(20)
    expect(await inbox(P.editor)).toHaveLength(3)

    expect((await answer(P.editor, kickOff!, { answer: 'take' })).status).toBe(400)
    expect(ok(await answer(P.editor, salaries!, { answer: 'leave' }))).toMatchObject({ state: 'left' })
    expect(ok(await answer(P.editor, kickOff!, { answer: 'take', everyoneKnows: true }))).toMatchObject({ state: 'waiting' })
    expect(refusal(await answer(P.editor, customer!, { answer: 'take', everyoneKnows: true }))).toEqual([409, 'conflict', 'outside_must_know'])
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Kick-off'])
    expect((await mine(P.editor)).choices[0]!.meetings).toBe(1)
    // left is left: a yes that comes from a second window changes nothing
    expect(ok(await answer(P.editor, salaries!, { answer: 'take', everyoneKnows: true }))).toMatchObject({ state: 'left' })
    await pass(12)
    expect(await came()).toHaveLength(1)
    expect((await answer(P.editor, { id: NOWHERE }, { answer: 'leave' })).status).toBe(404)
  })

  test('a chosen series comes by itself beside "ask me", and what is chosen by its words does too', async () => {
    const place = await connected()
    held(place, 'Weekly', { series: 'weekly', endedMinutesAgo: 60 })
    await chooseSeries(P.editor, connection.id, 'Weekly')
    ok(await choose(P.editor, words({ words: 'SHOP' })), 201)
    ok(await choose(P.editor, ask()), 201)
    await pass(1)
    for (const [name, series] of [['Weekly', 'weekly'], ['the shop'], ['Lunch']] as const) held(place, name, { series })
    await pass(12)
    expect((await namesCame()).sort()).toEqual(['Meetings/Weekly/Weekly', 'Meetings/the shop'])
    expect(states((await mine(P.editor)).waiting)).toEqual([['Lunch', 'asked', null]])
    expect(await inbox(P.editor)).toHaveLength(1)
  })
})

describe('while something else of Knowledge changes', () => {
  test.each([['for the project', false], ['for oneself alone', true]] as const)('a meeting is taken %s: it waits with nothing in its hands that the change goes on to', async (_, isPrivate) => {
    const place = await connected()
    held(place, 'Weekly', { series: 'weekly', endedMinutesAgo: 60 })
    await chooseSeries(P.editor, connection.id, 'Weekly', { isPrivate })
    await pass(1)
    held(place, 'Weekly', { series: 'weekly' })
    // one that the database ends is done again a minute later, and nobody would see it here
    const ended = async () => Number(((await w.t.admin`select deadlocks as n from pg_stat_database where datname = current_database()`) as [{ n: string }])[0].n)
    const before = await ended()
    let taken: ReturnType<typeof pass> | undefined
    await w.t.db.withOrg(A, async (tx) => {
      await lockKnowledge(tx)
      taken = pass(12, 'looks')
      taken.catch(() => {})
      for (let i = 0; ; i++) {
        const [waiting] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
        if (waiting.n > 0) break
        if (i > 400) throw new Error('the meeting did not wait')
        await Bun.sleep(25)
      }
      // the bytes of an upload are counted, and the name of a meeting goes with its file
      await lockUsage(tx, A)
      const forgotten = await tx.named('test.forgets')`update meeting_arrivals set name = name where org_id = ${A} returning id`
      expect(forgotten.length).toBeGreaterThan(0)
    }, { userId: P.editor.userId, files: 'platform' })
    await taken
    expect((await mine(P.editor)).recent).toMatchObject([{ state: 'taken', isPrivate }])
    expect(await ended()).toBe(before)
  })
})

describe('for oneself alone', () => {
  test('what a private choice brings is in "Only you": nobody else finds it, and it stays when it is deleted there', async () => {
    const place = await connected()
    held(place, 'Weekly', { series: 'weekly', endedMinutesAgo: 60 })
    await chooseSeries(P.editor, connection.id, 'Weekly', { isPrivate: true })
    await pass(1)
    const meeting = held(place, 'Weekly', { series: 'weekly' })
    await pass(12)
    expect(await came()).toEqual([])
    const { recent } = await mine(P.editor)
    expect(recent).toMatchObject([{ state: 'taken', isPrivate: true }])
    const { fileId } = recent[0]!
    expect(ok(await call(P.editor, 'GET', `/knowledge/${fileId}`))).toMatchObject({ file: { status: 'ready', meeting: { kind: 'teams_meetings', agreedBy: P.editor.userId, outsideKnew: false } } })
    for (const other of [P.owner, P.admin, mia, P.viewer]) expect((await call(other, 'GET', `/knowledge/${fileId}`)).status).toBe(404)
    expect((await call(P.outsider, 'GET', `/knowledge/${fileId}`, undefined, { orgId: elsewhere })).status).toBe(404)
    const [{ trust }] = (await w.t.admin`select trust_set as trust from knowledge_files where id = ${fileId}`) as [{ trust: string }]
    expect(trust).toBe('conversation')
    // a private meeting is read by no agent of the project
    expect(readings.filter((r) => r.fileId !== fileId)).toEqual([])
    place.forget(meeting)
    await later(HOUR)
    await pass(65)
    expect(ok(await call(P.editor, 'GET', `/knowledge/${fileId}`))).toBeDefined()
    // "delete them too" takes it as well
    expect(MeetingsDisconnected.parse(ok(await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}?files=delete`)))).toEqual({ deleted: 1, kept: 0 })
    expect((await call(P.editor, 'GET', `/knowledge/${fileId}`)).status).toBe(404)
  })
})

describe('who may', () => {
  test('a person sees and changes only what is their own, in the projects that they see', async () => {
    const { place, choice } = await ready()
    held(place, 'Weekly with a customer', { with: [CARLA] })
    await pass(12)
    const [meeting] = (await mine(P.editor)).waiting
    // an Owner, an Admin and a colleague of the project see nothing of it
    for (const other of [P.owner, mia]) {
      expect(await mine(other)).toMatchObject({ places: [{ signIn: 'needed', choices: 0, files: 0 }], choices: [], waiting: [], recent: [] })
      expect((await call(other, 'PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: true })).status).toBe(404)
      expect((await call(other, 'DELETE', `${at()}/choices/${choice.id}`)).status).toBe(404)
      expect((await answer(other, meeting!, { answer: 'leave' })).status).toBe(404)
      expect(refusal(await choose(other, words()))).toEqual([409, 'conflict', 'sign_in_needed'])
      expect(refusal(await call(other, 'GET', `${at()}/series/${connection.id}`))).toEqual([409, 'conflict', 'sign_in_needed'])
    }
    // nor does its person by the address of another project
    expect((await call(P.editor, 'PATCH', `${at(shop)}/choices/${choice.id}`, { outsideKnow: true })).status).toBe(404)
    expect((await call(P.editor, 'DELETE', `${at(shop)}/choices/${choice.id}`)).status).toBe(404)
    expect((await answer(P.editor, meeting!, { answer: 'leave' }, shop)).status).toBe(404)
    // mia is in the first project alone
    for (const [method, path, body] of [['GET', at(shop)], ['GET', `${at(shop)}/series/${connection.id}`], ['POST', `${at(shop)}/choices`, words()], ['PATCH', `${at(shop)}/choices/${choice.id}`, { outsideKnow: true }], ['DELETE', `${at(shop)}/choices/${choice.id}`], ['POST', `${at(shop)}/meetings/${meeting!.id}`, { answer: 'leave' }]] as const) {
      expect([method, path, (await call(mia, method, path, body)).status]).toEqual([method, path, 404])
    }
    expect((await mine(P.editor)).choices).toHaveLength(1)
  })

  test('the other organisation finds nothing, by any address', async () => {
    const { choice } = await ready()
    const inside = [['GET', at()], ['GET', `${at()}/series/${connection.id}`], ['POST', `${at()}/choices`, words()], ['PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: true }], ['DELETE', `${at()}/choices/${choice.id}`],
      ['POST', `${at()}/meetings/${NOWHERE}`, { answer: 'leave' }], ['POST', `/meeting-accounts/${connection.id}/sign-in`], ['DELETE', `/meeting-accounts/${connection.id}?files=delete`]] as const
    for (const [method, path, body] of inside) {
      expect([method, path, (await call(P.outsider, method, path, body)).status]).toEqual([method, path, 404])
      expect([method, path, (await call(null, method, path, body)).status]).toEqual([method, path, 401])
    }
    // nor from within their own, with ids of this one
    const own = [['GET', `${at(elsewhere)}/series/${connection.id}`], ['POST', `${at(elsewhere)}/choices`, words()], ['PATCH', `${at(elsewhere)}/choices/${choice.id}`, { outsideKnow: true }], ['DELETE', `${at(elsewhere)}/choices/${choice.id}`],
      ['POST', `/meeting-accounts/${connection.id}/sign-in`], ['DELETE', `/meeting-accounts/${connection.id}?files=delete`]] as const
    for (const [method, path, body] of own) expect([method, path, (await call(P.outsider, method, path, body, { orgId: B })).status]).toEqual([method, path, 404])
    expect((await mine(P.outsider, elsewhere, B)).places).toEqual([])
    expect((await mine(P.editor)).choices).toHaveLength(1)
  })

  test('a Viewer of the organisation signs in nowhere, and one of the project keeps meetings for themselves alone', async () => {
    await connected()
    expect(refusal(await call(P.viewer, 'POST', `/meeting-accounts/${connection.id}/sign-in`))).toEqual([403, 'forbidden', null])
    expect((await choose(P.viewer, words())).status).toBe(403)
    expect(await mine(P.viewer)).toMatchObject({ mayAdd: false, mayKeep: false, mayConnect: false, places: [], choices: [] })
    await w.t.db.withOrg(A, (tx) => putMember(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, mia.userId, 'viewer'), { userId: P.owner.userId })
    try {
      expect(await signedIn(mia, connection)).toBe('ok')
      const seen = await mine(mia)
      expect(seen).toMatchObject({ mayAdd: false, mayKeep: true, places: [{ id: connection.id, signIn: 'done' }] })
      expect(refusal(await choose(mia, words()))).toEqual([403, 'forbidden', null])
      const alone = ok(await choose(mia, words({ isPrivate: true })), 201) as { id: string }
      // whoever may only read in the organisation from then on brings nothing more, and can still end what was
      await inOrganisation(mia.userId, 'viewer')
      try {
        expect(await mine(mia)).toMatchObject({ mayAdd: false, mayKeep: false, places: [{ id: connection.id, signIn: 'done' }], choices: [{ id: alone.id }] })
        expect((await choose(mia, words({ words: 'other', isPrivate: true }))).status).toBe(403)
        expect((await call(mia, 'DELETE', `${at()}/choices/${alone.id}`)).status).toBe(204)
        expect((await call(mia, 'DELETE', `/meeting-accounts/${connection.id}?files=keep`)).status).toBe(200)
        expect(await mine(mia)).toMatchObject({ places: [], choices: [] })
      } finally {
        await inOrganisation(mia.userId, 'editor')
      }
    } finally {
      await w.t.db.withOrg(A, (tx) => putMember(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, mia.userId, 'editor'), { userId: P.owner.userId })
    }
  })

  test('a guest who is an Editor of the whole project has no meetings there, by no address, and would have none if a route let them in', async () => {
    const { choice } = await ready()
    const gil = await w.signIn(`gil-${crypto.randomUUID().slice(0, 8)}@customer.test`)
    await guestRows(w.t.admin, { orgId: A, projectId: project, by: P.owner.userId, userId: gil.userId, email: gil.email, role: 'editor', now: w.clock.now })
    for (const [method, path, body] of [['GET', at()], ['GET', `${at()}/series/${connection.id}`], ['POST', `${at()}/choices`, words()], ['PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: true }], ['DELETE', `${at()}/choices/${choice.id}`],
      ['POST', `/meeting-accounts/${connection.id}/sign-in`], ['DELETE', `/meeting-accounts/${connection.id}?files=delete`]] as const) {
      expect([method, path, (await call(gil, method, path, body)).status]).toEqual([method, path, 404])
    }
    const caller = { orgId: A, userId: gil.userId } as Parameters<typeof arrivingMeetings>[2]['caller']
    const seen = await w.t.db.withOrg(A, (tx) => arrivingMeetings(tx, connections, { caller, projectId: project }, 'viewer'), { userId: gil.userId })
    expect(seen).toMatchObject({ mayAdd: false, mayKeep: false, mayConnect: false, places: [], choices: [], waiting: [], recent: [] })
  })

  test('an Admin sees how many people are signed in, and nothing of their meetings', async () => {
    const { place } = await ready()
    held(place, 'Weekly')
    await pass(12)
    const answered = await call(P.admin, 'GET', '/knowledge-connections')
    expect(answered.text).toContain('"people":1')
    expect(answered.text).not.toMatch(/Weekly|weekly/)
  })
})

describe('the same twice, and what is wrong', () => {
  test('the same choice twice, one after the other and at the same moment, is one', async () => {
    const before = (await audits('specs.knowledge.meetings_chosen')).length
    const { place, choice } = await ready()
    expect(ok(await choose(P.editor, words()), 201).id).toBe(choice.id)
    expect(ok(await choose(P.editor, words({ words: ' WEEKLY ' })), 201).id).toBe(choice.id)
    const many = await Promise.all(Array.from({ length: 6 }, () => choose(P.editor, words({ words: 'shop' }))))
    expect(new Set(many.map((a) => ok(a, 201).id)).size).toBe(1)
    held(place, 'Weekly', { series: 'weekly', endedMinutesAgo: 90 })
    const [one, two] = [await chooseSeries(P.editor, connection.id, 'Weekly'), await chooseSeries(P.editor, connection.id, 'Weekly')]
    expect(two.id).toBe(one.id)
    expect((await mine(P.editor)).choices.map((c) => [c.kind, c.name])).toEqual([['words', 'weekly'], ['words', 'shop'], ['series', 'Weekly']])
    expect(await audits('specs.knowledge.meetings_chosen')).toHaveLength(before + 3)
    // stopped is stopped; the second time there is nothing any more
    const stop = await Promise.all([1, 2].map(() => call(P.editor, 'DELETE', `${at()}/choices/${one.id}`)))
    expect(stop.map((a) => a.status).sort()).toEqual([204, 404])
  })

  test('two looks at the same moment bring a meeting once, and tell a person once', async () => {
    const { place } = await ready()
    ok(await choose(P.editor, ask()), 201)
    held(place, 'Weekly')
    held(place, 'Lunch')
    const who = { orgId: A, connectionId: connection.id, userId: P.editor.userId }
    w.clock.now += 3 * MINUTE
    await Promise.all([1, 2, 3].map(() => lookFor(look, who, new AbortController().signal)))
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly'])
    expect(await inbox(P.editor)).toHaveLength(1)
    expect((await w.t.admin`select 1 from knowledge_sources where org_id = ${A} and connection_id = ${connection.id}`)).toHaveLength(1)
  })

  test(`${ARRIVING_MEETING_LIMITS.choices} choices in a project and not one more; one that is there already is no further one`, async () => {
    const { choice } = await ready()
    for (let i = 1; i < ARRIVING_MEETING_LIMITS.choices; i++) ok(await choose(P.editor, words({ words: `topic ${i}` })), 201)
    // the limit of a minute is another one
    w.clock.now += 2 * MINUTE
    const [, code, limit] = refusal(await choose(P.editor, words({ words: 'one too many' })))
    expect([code, limit]).toEqual(['limit_reached', null])
    expect(ok(await choose(P.editor, words()), 201).id).toBe(choice.id)
    expect((await mine(P.editor)).choices).toHaveLength(ARRIVING_MEETING_LIMITS.choices)
    // each project has its own
    ok(await choose(P.editor, words(), shop), 201)
    expect((await call(P.editor, 'DELETE', `${at()}/choices/${choice.id}`)).status).toBe(204)
    ok(await choose(P.editor, words({ words: 'one too many' })), 201)
  })

  test('what a person says while a look goes on counts: a choice that they stop, and a meeting that they leave out', async () => {
    /** Does `then` once, when the place is asked for something with `part` in its address, before it answers. */
    const whileAsked = (part: string, then: () => Promise<unknown>) => {
      const answers = fakes.handle.bind(fakes)
      let isDone = false
      fakes.handle = async (request) => {
        if (!isDone && request.url.href.includes(part)) {
          isDone = true
          await then()
        }
        return answers(request)
      }
      return () => isDone
    }
    const { place, choice } = await ready()
    held(place, 'Weekly', { minutes: 5 })
    const stopped = whileAsked('/calendarView', async () => expect((await call(P.editor, 'DELETE', `${at()}/choices/${choice.id}`)).status).toBe(204))
    await pass(12)
    expect(stopped()).toBe(true)
    expect(await mine(P.editor)).toMatchObject({ choices: [], waiting: [], recent: [] })
    expect(await came()).toEqual([])

    for (const isPrivate of [false, true]) {
      const words2 = isPrivate ? 'alone' : 'together'
      ok(await choose(P.editor, words({ words: words2, isPrivate })), 201)
      const meeting = held(place, `Weekly ${words2}`, { minutes: 5, lines: null })
      await pass(6)
      const { recent } = await mine(P.editor)
      const waits = recent.find((m) => m.name === `Weekly ${words2}`)!
      expect(waits.state).toBe('waiting')
      place.write(meeting, [{ speaker: 'Eddie Editor', at: 1, text: 'We leave this one out.' }])
      const left = whileAsked('/content', async () => ok(await answer(P.editor, waits, { answer: 'leave' })))
      await pass(20)
      expect(left()).toBe(true)
      expect((await mine(P.editor)).recent.find((m) => m.id === waits.id)).toMatchObject({ state: 'left', fileId: null })
      expect(await w.t.admin`select 1 from knowledge_files where org_id = ${A} and status <> 'deleted' and name like ${`Weekly ${words2}%`}`).toHaveLength(0)
    }
  })

  test('refuses what is no choice: without the word that everybody knows, words that say nothing, a series that is not theirs', async () => {
    const place = await connected()
    held(place, 'Weekly', { series: 'weekly', endedMinutesAgo: 60 })
    held(place, 'Of others', { series: 'others', by: T.mia, with: [], endedMinutesAgo: 60 })
    const bad: Array<[object, number]> = [
      [words({ everyoneKnows: false }), 400], [{ ...words(), everyoneKnows: undefined }, 400], [words({ words: ' ' }), 400], [words({ words: 'a' }), 400], [words({ words: '--- !' }), 400], [words({ words: 'x'.repeat(101) }), 400],
      [words({ words: 'week\u202ely' }), 400], [words({ words: 'week\u0000ly' }), 400], [words({ more: 1 }), 400], [{ ...words(), kind: 'all' }, 400], [ask({ everyoneKnows: true }), 400],
      [{ kind: 'series', connectionId: connection.id, isPrivate: false, everyoneKnows: true, outsideKnow: false }, 400],
      [words({ connectionId: NOWHERE }), 404],
    ]
    for (const [body, status] of bad) expect([JSON.stringify(body).slice(0, 120), (await choose(P.editor, body as Parameters<typeof choose>[1])).status]).toEqual([JSON.stringify(body).slice(0, 120), status])
    const series = (await call(P.editor, 'GET', `${at()}/series/${connection.id}`)).body.series as Array<{ name: string; key: string }>
    expect(series.map((s) => s.name)).toEqual(['Weekly'])
    for (const key of ['others', 'no such one', `${series[0]!.key}x`, "' or 1=1 --"]) {
      expect(refusal(await choose(P.editor, { kind: 'series', connectionId: connection.id, series: key, isPrivate: false, everyoneKnows: true, outsideKnow: false }))).toEqual([400, 'validation_failed', 'no_such_series'])
    }
    expect((await call(P.editor, 'PATCH', `${at()}/choices/${NOWHERE}`, {})).status).toBe(400)
    expect((await call(P.editor, 'PATCH', `${at()}/choices/not-an-id`, { outsideKnow: true })).status).toBe(400)
    expect((await call(P.editor, 'POST', `${at()}/choices`, 'x'.repeat(2_000_000))).status).toBeGreaterThanOrEqual(400)
    expect((await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}`)).status).toBe(400)
    expect((await mine(P.editor)).choices).toEqual([])
    const chosen = ok(await choose(P.editor, ask()), 201)
    expect((await call(P.editor, 'PATCH', `${at()}/choices/${chosen.id}`, { outsideKnow: true })).status).toBe(400)
  })

  test('a meeting is not found by a connection of another kind', async () => {
    await connected()
    const documents = (await w.t.admin`insert into knowledge_connections (id, org_id, kind, name, state, config, credential_encrypted, created_at, updated_at) select ${Bun.randomUUIDv7()}, org_id, 'teams', 'Threads', state, config, credential_encrypted, created_at, updated_at from knowledge_connections where id = ${connection.id} returning id`) as Array<{ id: string }>
    const other = documents[0]!.id
    expect((await call(P.editor, 'POST', `/meeting-accounts/${other}/sign-in`)).status).toBe(404)
    expect((await call(P.editor, 'DELETE', `/meeting-accounts/${other}?files=keep`)).status).toBe(404)
    expect((await choose(P.editor, words({ connectionId: other }))).status).toBe(404)
    expect((await mine(P.editor)).places.map((p) => p.id)).toEqual([connection.id])
  })
})
