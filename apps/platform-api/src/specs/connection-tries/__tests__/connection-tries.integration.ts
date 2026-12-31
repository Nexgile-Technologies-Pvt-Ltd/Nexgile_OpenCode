/**
 * SWI-2 (#2272): the try of a connection with a real account against PostgreSQL, with the made-up Teams, Zoom and Google Meet in place of the
 * real ones, over HTTP and minute by minute:
 *
 * - From the first step to **on for one organisation**, then for all, and off again, for each of the three; what came stays.
 * - Who may: the people whom the settings name, and among them an Owner or Admin where it is tried. For everybody else there is nothing there.
 * - A try goes on on the server: another person, another day, two organisations, two presses at the same moment.
 * - The proof: numbers and times only, and one of an older code opens nothing.
 * Why a step did not pass is in `failures.integration.ts`. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TRY_PLACES } from '@nexgile/platform-client'
import { changeFlag } from '../../../flags/store.ts'
import { A, B, log, P, project, w } from '../../../knowledge/__tests__/sync-world.ts'
import { app, back, bodyFor, call, came, choose, closeMeetingsWorld, DAY, expectNoWord, fakes, held, KINDS, mia, ok, pass, PLACES, signInAt } from '../../../knowledge/meetings/__tests__/meetings-world.ts'
import { TRY_CODE } from '../code.ts'
import { api, begin, check, detail, end, flags, get, isOpen, list, noTries, openTriesWorld, prove, seeAll, slugs, turn, why } from './tries-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openTriesWorld('tries'), 120_000)
afterAll(closeMeetingsWorld)
beforeEach(noTries)
/** No name of a meeting, no address, no secret and nothing that was said is in the log, whatever the steps looked at. */
afterEach(() => expectNoWord(['Weekly', 'refund', 'made-up-meetings-secret', 'Eddie Editor', ...Object.values(PLACES).flatMap((place) => fakes[place].signIn.issued)]))

const signedInAt = async (kind: (typeof KINDS)[number], connectionId: string) => expect(await back(P.editor, fakes[PLACES[kind]].answer(await signInAt(P.editor, connectionId), P.editor.email))).toBe('ok')
const chooseWeekly = async (connectionId: string) => ok(await choose(P.editor, { kind: 'words', connectionId, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
const connectAt = async (kind: (typeof KINDS)[number]) => ok(await call(P.admin, 'POST', '/knowledge-connections', bodyFor(kind)), 201).connection as { id: string }

/** The newest entry of the record: what comes later belongs to the test. */
const lastEvent = async () => ((await w.t.admin`select coalesce(max(id::text), '') as last from audit_events`) as Array<{ last: string }>)[0]!.last

describe('one connection from the first step to on for all', () => {
  for (const kind of KINDS) {
    test(kind, async () => {
      const others = KINDS.filter((k) => k !== kind)
      expect(await get(kind)).toMatchObject({ state: 'not_tried', steps: 6, done: 0, proof: null, trying: null, on: [], isOffByHand: false })
      // closed for everybody: nobody can connect it yet
      expect(isOpen(kind, A)).toBe(false)
      expect((await call(P.admin, 'POST', '/knowledge-connections', bodyFor(kind))).status).toBeGreaterThanOrEqual(400)

      const begun = await begin(kind)
      expect(begun).toMatchObject({ state: 'trying', done: 0, trying: { organization: { id: A } }, on: [{ organization: { id: A }, isTry: true, isByHand: false }] })
      expect([isOpen(kind, A), isOpen(kind, B), ...others.map((other) => isOpen(other, A))]).toEqual([true, false, false, false])

      // each step waits, says for what, and passes once it is there
      expect(await check(kind, 'connect')).toMatchObject({ state: 'waiting', wrong: 'no_connection' })
      const connection = await connectAt(kind)
      expect(await check(kind, 'connect')).toMatchObject({ state: 'passed', wrong: null })
      expect(await check(kind, 'sign_in')).toMatchObject({ state: 'waiting', wrong: 'nobody_signed_in' })
      await signedInAt(kind, connection.id)
      expect(await check(kind, 'sign_in')).toMatchObject({ state: 'passed', seen: { people: 1 } })
      expect(await check(kind, 'choose')).toMatchObject({ state: 'waiting', wrong: 'nothing_chosen' })
      await chooseWeekly(connection.id)
      expect(await check(kind, 'choose')).toMatchObject({ state: 'passed', seen: { choices: 1 } })
      expect(await check(kind, 'arrive')).toMatchObject({ state: 'waiting', wrong: 'not_looked_yet' })
      await pass(6)
      expect(await check(kind, 'arrive')).toMatchObject({ state: 'waiting', wrong: 'no_meeting_yet' })
      held(fakes[PLACES[kind]], 'Weekly with refunds')
      held(fakes[PLACES[kind]], 'Lunch')
      await pass(12)
      const arrived = await check(kind, 'arrive')
      expect(arrived).toMatchObject({ state: 'passed', seen: { meetings: 1, speakers: 2 } })
      // below two minutes it is said in seconds
      expect(arrived.seen.after_minutes ?? arrived.seen.after_seconds! / 60).toBeLessThan(15)
      expect(await check(kind, 'not_chosen', 'no')).toMatchObject({ state: 'failed', wrong: 'answered_no' })
      expect(await check(kind, 'not_chosen', 'yes')).toMatchObject({ state: 'passed', now: { state: 'trying', done: 5 } })
      expect(await check(kind, 'take_away')).toMatchObject({ state: 'waiting', wrong: 'still_signed_in' })
      // no switch without the whole proof
      expect(why(await turn(kind, { on: true }))).toEqual([409, 'conflict', 'no_proof'])
      expect(why(await turn(kind, { on: true, orgSlug: slugs.A }))).toEqual([409, 'conflict', 'no_proof'])

      fakes[PLACES[kind]].signIn.signOut(P.editor.email.toLowerCase())
      await pass(12)
      const { now } = await check(kind, 'take_away')
      expect(now).toMatchObject({ state: 'tried', trying: null, on: [], proof: { isOld: false }, list: Array(6).fill({ state: 'passed' }) })
      // the proof says that a sign-in ended, and not that somebody is signed in
      expect(now.list.at(-1)!.seen).toEqual([{ what: 'signed_out', n: 1 }])
      expect(now.list.find((s) => s.id === 'arrive')!.seen).toEqual(arrived.now.list.find((s) => s.id === 'arrive')!.seen)
      // the opening of the try ends with it
      expect(isOpen(kind, A)).toBe(false)

      expect(detail(await turn(kind, { on: true, orgSlug: slugs.A }))).toMatchObject({ state: 'on_for_some', organizations: 1, everybody: null, on: [{ organization: { id: A }, isTry: false, isByHand: false, numbers: { arrived: 0, failed: 0, slow: 0 } }] })
      expect([isOpen(kind, A), isOpen(kind, B)]).toEqual([true, false])
      // days with numbers
      await signedInAt(kind, connection.id)
      held(fakes[PLACES[kind]], 'Weekly again')
      await pass(12)
      expect((await get(kind)).on).toMatchObject([{ numbers: { arrived: 1, failed: 0, slow: 0 } }])

      expect(detail(await turn(kind, { on: true }))).toMatchObject({ state: 'on_for_all', everybodySince: expect.any(String), everybody: { arrived: 0 } })
      expect([isOpen(kind, A), isOpen(kind, B), ...others.map((other) => isOpen(other, B))]).toEqual([true, true, false, false])
      const files = await came()
      expect(files).toHaveLength(2)
      expect(detail(await turn(kind, { on: false }))).toMatchObject({ state: 'on_for_some', everybody: null })
      expect([isOpen(kind, A), isOpen(kind, B)]).toEqual([true, false])
      expect(detail(await turn(kind, { on: false, orgSlug: slugs.A }))).toMatchObject({ state: 'tried', on: [] })
      expect(isOpen(kind, A)).toBe(false)
      // what came stays
      expect(await came()).toEqual(files)
    })
  }
})

describe('who may', () => {
  test('whom the settings do not name gets 404 for every address, an Admin of the organisation too, and nothing says that there is something', async () => {
    const everywhere: Array<[string, string, object?]> = [['GET', ''], ['GET', '/zoom_meetings'], ['POST', '/zoom_meetings/start', { orgId: A }], ['POST', '/zoom_meetings/steps/connect', {}], ['POST', '/zoom_meetings/end'], ['POST', '/zoom_meetings/switch', { on: true }]]
    for (const who of [P.admin, mia, P.viewer]) {
      for (const [method, path, body] of everywhere) {
        const a = await api(who, method, path, body)
        expect([path, a.status, a.body.error.code]).toEqual([path, 404, 'not_found'])
        expect(a.body.error.message).not.toMatch(/connection|operator|try/i)
      }
    }
    for (const [method, path, body] of everywhere) expect([path, (await api(null, method, path, body)).status]).toEqual([path, 401])
    expect((await app.call(P.admin, 'GET', '/api/v1/me')).body.operates).toBeUndefined()
    expect((await app.call(P.owner, 'GET', '/api/v1/me')).body.operates).toBe(true)
    expect(await w.t.admin`select 1 from connection_tries`).toHaveLength(0)
  })

  test('whoever runs the product tries it only where they are an Owner or Admin, and may end what somebody else began', async () => {
    expect((await api(P.editor, 'POST', '/zoom_meetings/start', { orgId: A })).status).toBe(403)
    expect([403, 404]).toContain((await api(P.owner, 'POST', '/zoom_meetings/start', { orgId: B })).status)
    expect((await get('zoom_meetings', P.editor)).mine).toEqual([])
    expect((await get('zoom_meetings')).mine).toMatchObject([{ id: A }])
    await begin('zoom_meetings')
    expect([403, 404]).toContain((await api(P.outsider, 'POST', '/zoom_meetings/steps/connect', {})).status)
    expect((await get('zoom_meetings', P.outsider)).list[0]).toMatchObject({ state: 'open', times: 0 })
    expect(await end('zoom_meetings', P.outsider)).toMatchObject({ state: 'not_tried', trying: null, on: [] })
    expect(isOpen('zoom_meetings', A)).toBe(false)
  })

  test('an address that was not confirmed runs nothing', async () => {
    await w.t.admin`update users set email_verified = false where id = ${P.owner.userId}`
    expect((await api(P.owner, 'GET')).status).toBe(404)
    await w.t.admin`update users set email_verified = true where id = ${P.owner.userId}`
    expect((await api(P.owner, 'GET')).status).toBe(200)
  })
})

describe('a try goes on on the server', () => {
  test('another day and another person: it stands as it was; the same organisation goes on with it, another one is told', async () => {
    const begun = await begin('teams_meetings')
    await connectAt('teams_meetings')
    expect(await check('teams_meetings', 'connect')).toMatchObject({ state: 'passed' })
    w.clock.now += DAY
    await w.t.admin`update user_sessions set last_seen_at = ${new Date(w.clock.now)}, idle_expires_at = ${new Date(w.clock.now + DAY)}, absolute_expires_at = ${new Date(w.clock.now + DAY)}`
    expect(await get('teams_meetings', P.outsider)).toMatchObject({ state: 'trying', done: 1, trying: begun.trying! })
    expect(why(await api(P.outsider, 'POST', '/teams_meetings/start', { orgId: B }))).toEqual([409, 'conflict', 'tried_elsewhere'])
    expect(await begin('teams_meetings')).toMatchObject({ done: 1, trying: begun.trying! })
    // another system is tried beside it, in the other organisation
    expect(await begin('zoom_meetings', B, P.outsider)).toMatchObject({ trying: { organization: { id: B } } })
    expect([isOpen('teams_meetings', A), isOpen('teams_meetings', B), isOpen('zoom_meetings', A), isOpen('zoom_meetings', B)]).toEqual([true, false, false, true])
  })

  test('a step that was seen stays seen when it is looked at again, and a failed one is repeated by itself; a question can be answered anew', async () => {
    await begin('google_meet')
    const connection = await connectAt('google_meet')
    expect(await check('google_meet', 'connect')).toMatchObject({ state: 'passed' })
    await w.t.admin`delete from knowledge_connections where id = ${connection.id}`
    const again = await check('google_meet', 'connect')
    expect(again).toMatchObject({ state: 'passed' })
    expect(again.now.list[0]!.times).toBe(1)
    expect(await check('google_meet', 'not_chosen', 'yes')).toMatchObject({ state: 'passed', now: { done: 2 } })
    expect(await check('google_meet', 'not_chosen', 'no')).toMatchObject({ state: 'failed', now: { done: 1 } })
  })

  test('pressed twice and at the same moment: one try, one proof, one change of the switch', async () => {
    const both = await Promise.all([api(P.owner, 'POST', '/zoom_meetings/start', { orgId: A }), api(P.owner, 'POST', '/zoom_meetings/start', { orgId: A })])
    expect(both.map((a) => a.status)).toEqual([200, 200])
    expect(await w.t.admin`select 1 from connection_tries where place = 'zoom_meetings'`).toHaveLength(1)
    await Promise.all(Array.from({ length: 5 }, () => check('zoom_meetings', 'connect')))
    expect((await get('zoom_meetings')).list[0]).toMatchObject({ times: 5, state: 'waiting' })
    await end('zoom_meetings')
    expect(await end('zoom_meetings')).toMatchObject({ state: 'not_tried' })
    await prove('zoom_meetings')
    const last = await lastEvent()
    const before = (await w.t.admin`select 1 from feature_flag_changes`).length
    const on = await Promise.all(Array.from({ length: 4 }, () => turn('zoom_meetings', { on: true, orgSlug: slugs.A })))
    expect(on.map((a) => a.status)).toEqual([200, 200, 200, 200])
    expect(new Set(on.map((a) => detail(a).on[0]!.since)).size).toBe(1)
    expect(await w.t.admin`select 1 from audit_events where action = 'admin.connection_switched' and org_id = ${A} and id::text > ${last}`).toHaveLength(1)
    expect((await w.t.admin`select 1 from feature_flag_changes`).length - before).toBe(1)
  })

  test('two organisations: one tries it while it is on for the other, and the end of the try takes nothing from anybody', async () => {
    await prove('teams_meetings')
    ok(await turn('teams_meetings', { on: true, orgSlug: slugs.B }))
    const again = await begin('teams_meetings')
    expect(again).toMatchObject({ state: 'on_for_some', organizations: 1, trying: { organization: { id: A } } })
    expect(again.on.map((o) => [o.organization.id === A, o.isTry]).sort()).toEqual([[false, false], [true, true]])
    // on for the one that tries it: it stays on when the try ends
    ok(await turn('teams_meetings', { on: true, orgSlug: slugs.A }))
    await end('teams_meetings')
    expect([isOpen('teams_meetings', A), isOpen('teams_meetings', B)]).toEqual([true, true])
    // switched off while it is tried: what is left is the opening of the try, which ends with it
    await begin('teams_meetings')
    ok(await turn('teams_meetings', { on: false, orgSlug: slugs.A }))
    expect((await get('teams_meetings')).on.find((o) => o.organization.id === A)).toMatchObject({ isTry: true })
    await end('teams_meetings')
    expect([isOpen('teams_meetings', A), isOpen('teams_meetings', B)]).toEqual([false, true])
  })

  test('switched off while meetings are arriving: what came stays, nothing more comes, and on again the rest does', async () => {
    await prove('zoom_meetings')
    ok(await turn('zoom_meetings', { on: true, orgSlug: slugs.A }))
    const connection = await connectAt('zoom_meetings')
    await signedInAt('zoom_meetings', connection.id)
    await chooseWeekly(connection.id)
    /** One meeting ends in each minute. */
    const meet = async (from: number, to: number) => {
      for (let i = from; i < to; i++) {
        held(fakes.zoom, `Weekly ${i}`, { minutes: 5 })
        await pass(1)
      }
    }
    await meet(0, 12)
    const files = await came()
    expect(files).toHaveLength(12)
    // three have just ended, and nobody looked yet
    for (let i = 24; i < 27; i++) held(fakes.zoom, `Weekly ${i}`, { minutes: 5, endedMinutesAgo: i - 24 })
    ok(await turn('zoom_meetings', { on: false, orgSlug: slugs.A }))
    await meet(12, 24)
    expect(await came()).toEqual(files)
    expect((await call(P.editor, 'GET', `/spec-projects/${project}/arriving-meetings`)).status).toBe(200)
    ok(await turn('zoom_meetings', { on: true, orgSlug: slugs.A }))
    await pass(12)
    const all = await came()
    expect(all).toHaveLength(27)
    expect(all.map((f) => f.id)).toEqual(expect.arrayContaining(files.map((f) => f.id)))
  })
})

describe('the proof', () => {
  test('holds words of fixed lists, numbers and times; no organisation, no name, no address; it outlives the organisation', async () => {
    await prove('google_meet')
    const [row] = (await w.t.admin`select * from connection_proofs`) as Array<Record<string, unknown>>
    expect(Object.keys(row!).sort()).toEqual(['at', 'code_version', 'id', 'place', 'steps', 'tried_by', 'version'])
    const text = JSON.stringify(row)
    for (const word of [A, slugs.A, P.owner.email, 'made-up', 'Weekly', 'http']) expect([word, text.includes(word)]).toEqual([word, false])
    expect(row).toMatchObject({ place: 'google_meet', tried_by: P.owner.userId, code_version: TRY_CODE.google_meet.version })
  })

  test('of an older code: it says so, opens nothing more, also not with the command line, and leaves on what is on', async () => {
    await prove('google_meet')
    ok(await turn('google_meet', { on: true, orgSlug: slugs.A }))
    await w.t.admin`update connection_proofs set code_version = 999`
    expect(await get('google_meet')).toMatchObject({ state: 'on_for_some', proof: { isOld: true } })
    expect(why(await turn('google_meet', { on: true }))).toEqual([409, 'conflict', 'old_proof'])
    expect(why(await turn('google_meet', { on: true, orgSlug: slugs.B }))).toEqual([409, 'conflict', 'old_proof'])
    expect([isOpen('google_meet', A), isOpen('google_meet', B)]).toEqual([true, false])
    ok(await turn('google_meet', { on: false, orgSlug: slugs.A }))
    await expect(changeFlag(w.t.db, 'specs.arriving_meetings', (rules) => ({ ...rules, enabled: true, percent: 100 }), { audit: w.deps.auditSink, operator: 'olivia', reason: 'for all' })).rejects.toThrow(/tried|proof/i)
    // tried once more, it is new again
    await prove('google_meet')
    expect(detail(await turn('google_meet', { on: true }))).toMatchObject({ state: 'on_for_all' })
  })

  test('what an older code saw in a try that goes on does not count for the proof of this one', async () => {
    await begin('zoom_meetings')
    await seeAll('zoom_meetings', (await get('zoom_meetings')).list.filter((s) => !s.isQuestion).map((s) => s.id), 999)
    expect((await check('zoom_meetings', 'not_chosen', 'yes')).now).toMatchObject({ state: 'trying', done: 1 })
  })
})

describe('the switch', () => {
  test('turned off with the command line: nothing is on, nothing is tried and nothing opens until it is on there', async () => {
    await prove('slack')
    ok(await turn('slack', { on: true, orgSlug: slugs.A }))
    await w.t.admin`update feature_flags set rules = jsonb_set(rules, '{enabled}', 'false') where key = 'specs.knowledge_threads'`
    await flags.reread()
    expect(isOpen('slack', A)).toBe(false)
    expect(await get('slack')).toMatchObject({ state: 'tried', isOffByHand: true, on: [] })
    expect(why(await turn('slack', { on: true }))).toEqual([409, 'conflict', 'off_by_hand'])
    expect(why(await api(P.owner, 'POST', '/teams/start', { orgId: A }))).toEqual([409, 'conflict', 'off_by_hand'])
    expect(await get('mail')).toMatchObject({ isOffByHand: false })
  })

  test('on for one organisation with the command line, as before: the page names it, for every system behind that switch', async () => {
    await changeFlag(w.t.db, 'specs.knowledge_threads', () => ({ enabled: true, allowOrgs: [B] }), { audit: w.deps.auditSink, operator: 'olivia', reason: 'a try as before' })
    await flags.reread()
    expect([isOpen('slack', B), isOpen('teams', B), isOpen('slack', A)]).toEqual([true, true, false])
    for (const place of ['slack', 'teams'] as const) expect(await get(place)).toMatchObject({ state: 'on_for_some', organizations: 1, on: [{ organization: { id: B }, isByHand: true, isTry: false, since: null }] })
  })

  test('an organisation that was deleted is not counted among those that have it', async () => {
    await prove('slack')
    ok(await turn('slack', { on: true, orgSlug: slugs.A }))
    ok(await turn('slack', { on: true, orgSlug: slugs.B }))
    expect(await get('slack')).toMatchObject({ state: 'on_for_some', organizations: 2 })
    await w.t.admin`update organizations set deleted_at = now() where id = ${B}`
    expect(await get('slack')).toMatchObject({ state: 'on_for_some', organizations: 1, on: [{ organization: { id: A } }] })
    ok(await turn('slack', { on: false, orgSlug: slugs.A }))
    expect(await get('slack')).toMatchObject({ state: 'tried', organizations: 0, on: [] })
    await w.t.admin`update organizations set deleted_at = null where id = ${B}`
  })

  test('what is no request is refused with the field, and changes nothing; an organisation that is not there is said', async () => {
    await begin('mail')
    const cases: Array<[string, unknown, string]> = [
      ['/mail/start', {}, 'orgId'], ['/mail/start', { orgId: 'x' }, 'orgId'], ['/mail/start', { orgId: A, secret: 'made-up' }, 'secret'], ['/mail/steps/service', { answer: 'yes' }, 'answer'], ['/mail/steps/quotes', {}, 'answer'], ['/mail/steps/quotes', { answer: 'perhaps' }, 'answer'],
      ['/mail/switch', {}, 'on'], ['/mail/switch', { on: 'yes' }, 'on'], ['/mail/switch', { on: true, orgSlug: 'Not An Address!' }, 'orgSlug'],
    ]
    for (const [path, body, field] of cases) {
      const a = await api(P.owner, 'POST', path, body)
      expect([path, JSON.stringify(body), a.status === 400 || a.status === 422, a.text.includes(field)]).toEqual([path, JSON.stringify(body), true, true])
      // whatever was sent is not said back
      expect(a.text).not.toMatch(/Not An Address|made-up/)
    }
    expect((await api(P.owner, 'POST', '/mail/steps/nothing', {})).status).toBe(404)
    expect((await api(P.owner, 'GET', '/carrier-pigeon')).status).toBeGreaterThanOrEqual(400)
    expect((await get('mail')).list.every((s) => s.times === 0)).toBe(true)
    expect(why(await api(P.owner, 'POST', '/slack/steps/connect', {}))).toEqual([409, 'conflict', 'not_trying'])
    await prove('notion')
    expect(why(await turn('notion', { on: true, orgSlug: 'nobody-has-this' }))).toEqual([404, 'not_found', 'no_organization'])
  })

  test('every system by itself: the list has all twelve, each with its steps, its needs, its time and its cost', async () => {
    const { items } = await list()
    expect(items.map((i) => i.place)).toEqual([...TRY_PLACES])
    for (const one of items) {
      expect([one.place, one.state, one.steps >= 5, one.minutes > 0, one.needs.length > 0]).toEqual([one.place, 'not_tried', true, true, true])
      expect((await get(one.place)).list).toHaveLength(one.steps)
    }
  })

  test('the record: who began, how it ended and what was switched, in the organisation it is about; the history of the switch has the person', async () => {
    const last = await lastEvent()
    await prove('mail')
    for (const body of [{ on: true, orgSlug: slugs.A }, { on: true }, { on: false }, { on: false, orgSlug: slugs.A }]) ok(await turn('mail', body))
    const events = (await w.t.admin`select action, org_id, details from audit_events where action like 'admin.connection_%' and details->>'place' = 'mail' and id::text > ${last} order by id`) as Array<{ action: string; org_id: string; details: { how?: string; on?: boolean } }>
    expect(events.map((e) => [e.action, e.org_id, e.details.how ?? e.details.on ?? null])).toEqual([
      ['admin.connection_try_started', A, null], ['admin.connection_try_ended', A, 'passed'], ['admin.connection_switched', A, true], ['admin.connection_switched', A, false],
    ])
    const changes = (await w.t.admin`select changed_by from feature_flag_changes where key = 'specs.knowledge_mail'`) as Array<{ changed_by: string }>
    expect([...new Set(changes.map((c) => c.changed_by))]).toEqual([P.owner.email.toLowerCase()])
    expect(changes).toHaveLength(6)
    expect(log.lines.join('\n')).not.toContain(P.owner.email)
  })

  test('the numbers of an organisation are its own, and those of all are of everybody', async () => {
    await prove('mail')
    ok(await turn('mail', { on: true, orgSlug: slugs.A }))
    ok(await turn('mail', { on: true }))
    w.clock.now += 60_000
    await w.t.admin`insert into connection_refusals (org_id, place, reason, day, n, last_at) values (${B}, 'mail', 'not_a_member', ${new Date(w.clock.now)}::date, 7, ${new Date(w.clock.now - 1000)})`
    expect(await get('mail')).toMatchObject({ on: [{ numbers: { arrived: 0, failed: 0 } }], everybody: { arrived: 0, failed: 7 } })
  })
})
