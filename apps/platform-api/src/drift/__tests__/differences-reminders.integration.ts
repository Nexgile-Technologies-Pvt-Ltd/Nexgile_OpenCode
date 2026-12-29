/**
 * DFT-5: when others are asked about a difference too, and how often people hear of it, with a clock that is set: the second person after some
 * working days, the project's Admins after some more, and one message for each person and day at most (drift/differences/asked-too.ts,
 * remind.ts, tell.ts). Whom the rule finds: differences-people.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { instantOf, localAt } from '@nexgile/spec-model/cutover'
import { addMember, uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { putMember } from '../../specs/store.ts'
import { settlePullRequest } from '../differences/record.ts'
import { DIFFERENCES_TELL_JOB } from '../differences/queue.ts'
import { DIFFERENCES_REMIND_JOB, remindOfDifferences } from '../differences/remind.ts'
import { A, actor, app, audited, basket, byPullRequest, code, commit, counts, decide, env, failure, handOver, list, log, messages, nameOf, nextTest, on, one, org, P, pr, record, registry, remind, reopen, requirement, run, scene, sctx, startWorld, stopWorld, w, type Scene, type Told } from './differences-world.ts'

const BERLIN = 'Europe/Berlin'
const DAY = 86_400_000
const Q = {} as Record<'mia' | 'dan', Person>
/** The Monday after today. */
const monday = (() => {
  const today = new Date(`${localAt(Date.now(), BERLIN).slice(0, 10)}T00:00:00Z`)
  return today.getTime() + ((8 - today.getUTCDay()) % 7 || 7) * DAY
})()
/** A time of a day in Berlin; day 0 is the Monday, 5 and 6 the weekend, 7 the Monday after. */
const at = (day: number, time = '10:00') => instantOf(`${new Date(monday + day * DAY).toISOString().slice(0, 10)}T${time}`, BERLIN).at
const iso = (day: number, time?: string) => new Date(at(day, time)).toISOString()

beforeAll(async () => {
  await startWorld('dft5r')
  for (const name of ['mia', 'dan'] as const) {
    Q[name] = await w.signIn(uniqueEmail(name, 'a.test'))
    await addMember(w, A, Q[name], 'editor')
    ;(P as Record<string, Person>)[name] = Q[name]
  }
  // the clock goes on by weeks
  await w.t.admin`update user_sessions set idle_expires_at = now() + interval '1 year', absolute_expires_at = now() + interval '1 year'`
}, 90_000)
afterAll(stopWorld, 60_000)
beforeEach(async () => {
  await nextTest()
  await w.t.admin`delete from email_outbox where org_id = ${A}`
  await w.t.admin`delete from person_deputies where org_id = ${A}`
  await w.t.admin`delete from notifications where org_id = ${A}`
  w.clock.now = at(0)
})

const member = (s: Scene, who: Person, role: 'admin' | 'editor' | 'viewer') => w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(), s.projectId, who.userId, role), { userId: P.owner.userId })
const set = async (s: Scene, values: Record<string, unknown>) => {
  const res = await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}/drift/settings`, values)
  expect([res.status, res.body?.error]).toEqual([200, undefined])
  return res.body
}
const choose = async (s: Scene, who: Person) => expect((await app.call(P.owner, 'PUT', `${org()}/spec-documents/${s.requirements}/looked-after`, { userId: who.userId })).status).toBe(200)
/** A project of Berlin whose spec Mia looks after; next after her comes Olivia (the drift settings), and Dan is an Admin too. */
async function berlin(): Promise<Scene> {
  const s = await scene()
  await member(s, Q.mia, 'editor')
  await member(s, Q.dan, 'admin')
  await set(s, { timeZone: BERLIN })
  await choose(s, Q.mia)
  return s
}
const found = async (s: Scene, ...more: Parameters<typeof basket>[1][]) => record(s, byPullRequest(s), ...(more.length > 0 ? more : [{}]).map((o) => basket(s, o)))
/** What everybody has been told since the test began: nothing is taken away, so that the day counts. */
const all = async (): Promise<Array<[string, number, number | null]>> => (await messages<Omit<Told, 'who'>>('specs.drift.differences_waiting')).map((m) => [m.who, m.payload.differences, m.payload.number])
/** What somebody finds under the bell: what they did not read, and the number of emails they had. */
const bell = async (who: Person) => {
  const [rows, [mails]] = await Promise.all([
    w.t.admin`select payload from notifications where org_id = ${A} and user_id = ${who.userId} and type = 'specs.drift.differences_waiting' and archived_at is null and read_at is null order by created_at, id`,
    w.t.admin`select count(*)::int as n from email_outbox where org_id = ${A} and user_id = ${who.userId} and template = 'specs.drift.differences_waiting'`,
  ])
  return { unread: (rows as Array<{ payload: Told }>).map(({ payload: { differences, elsewhere } }) => (elsewhere ? [differences, elsewhere] : [differences])), mails: (mails as { n: number }).n }
}
const readAll = (who: Person) => w.t.admin`update notifications set read_at = ${new Date(w.clock.now)} where org_id = ${A} and user_id = ${who.userId} and read_at is null`
const tell = async () => {
  expect((await run(DIFFERENCES_TELL_JOB, w.clock.now)).filter(Boolean)).toEqual([])
  return all()
}
/** The hourly job at a moment, and what everybody has been told by then. */
const hour = async (day: number, time?: string) => {
  w.clock.now = at(day, time)
  const done = await remind()
  expect(done.failed).toBe(0)
  return done
}
const asked = async (s: Scene, number = 1) => (await one(s, number)).askedToo.map((a) => [nameOf(a.person.userId!), a.why, a.at])
const mine = async (s: Scene) => {
  const has: string[] = []
  for (const [name, who] of Object.entries({ owner: P.owner, editor: P.editor, mia: Q.mia, dan: Q.dan })) if ((await counts(s, who)).mine > 0) has.push(name)
  return has.sort()
}

/** So many differences of one merge, each about a constant of its own. */
const merge = async (s: Scene, names: string[], number = 214) => {
  const sha = commit(s.host, { [`${s.dir}/${names[0]}.ts`]: names.map((x) => `const ${x} = 60\n`).join('') })
  const found = names.map((name) => basket(s, { question: `How long is ${name}?`, passages: [requirement(s)], code: [code(s, { commit: sha, name, path: `${s.dir}/${names[0]}.ts` })] }))
  expect((await record(s, byPullRequest(s, { commit: sha, number }), ...found)).map((r) => r.is)).toEqual(names.map(() => 'new'))
}
const names = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}_DAYS`)

// ── the days ────────────────────────────────────────────────────────────────

describe('when nobody answers', () => {
  test('after 3 working days a second person, after 7 the Admins; an answer takes it from everybody', async () => {
    const s = await berlin()
    await found(s)
    expect((await one(s)).next).toEqual({ person: { userId: P.owner.userId, name: expect.any(String) }, afterDays: 3, at: iso(3) })
    w.clock.now += 121_000
    expect(await tell()).toEqual([['mia', 1, 1]])
    for (const [day, time] of [[1, '10:00'], [2, '17:59'], [3, '09:59']] as const) expect(await hour(day, time)).toMatchObject({ asked: 0, told: 0 })
    expect(await hour(3)).toMatchObject({ projects: 1, asked: 1, told: 1 })
    expect(await asked(s)).toEqual([['owner', 'next', iso(3)]])
    expect(await all()).toEqual([['mia', 1, 1], ['owner', 1, 1]])
    expect((await one(s)).next).toEqual({ person: null, afterDays: 7, at: iso(9) })
    expect(await mine(s)).toEqual(['mia', 'owner'])
    // the hour after, the days after and a weekend: nothing new
    for (const [day, time] of [[3, '11:00'], [4, '10:00'], [5, '10:00'], [6, '12:00'], [7, '10:00'], [9, '09:59']] as const) expect(await hour(day, time)).toMatchObject({ asked: 0, told: 0 })
    expect(await hour(9)).toMatchObject({ asked: 1, told: 1 })
    // Olivia is an Owner, and was asked before
    expect(await asked(s)).toEqual([['owner', 'next', iso(3)], ['dan', 'admin', iso(9)]])
    expect([(await one(s)).next, await mine(s)]).toEqual([null, ['dan', 'mia', 'owner']])
    expect((await audited(s)).filter((r) => r.action === 'asked_too').map((r) => [r.actor, r.details.why, r.details.after_days, r.details.people])).toEqual([[null, 'next', 3, [P.owner.userId]], [null, 'admin', 7, [Q.dan.userId]]])

    expect((await decide(s, P.owner, { answer: 'text_wrong' })).status).toBe(200)
    expect(await mine(s)).toEqual([])
    for (const who of [P.owner, Q.mia, Q.dan]) expect(await list(s, 'mine=true', who)).toEqual([])
    expect(await hour(10)).toMatchObject({ projects: 0, asked: 0, told: 0 })
    expect(await all()).toHaveLength(3)
  })

  test('found on a Friday: nobody on the weekend, and the days go on on Monday', async () => {
    const s = await berlin()
    w.clock.now = at(4, '16:00')
    await found(s)
    expect((await one(s)).next?.at).toBe(iso(9, '16:00'))
    for (const [day, time] of [[5, '16:00'], [6, '10:00'], [7, '16:00'], [8, '16:00'], [9, '15:59']] as const) {
      expect((await hour(day, time)).asked).toBe(0)
      if (day === 5 || day === 6) expect((await remind()).projects).toBe(0)
    }
    expect((await hour(9, '16:00')).asked).toBe(1)
  })

  test('found in the evening, at night or on a Sunday: counted from the next working morning, and nobody is asked at night', async () => {
    for (const [day, time, due] of [[0, '18:30', 4], [1, '02:00', 4], [6, '12:00', 10]] as const) {
      const s = await berlin()
      w.clock.now = at(day, time)
      await found(s)
      expect((await one(s)).next?.at).toBe(iso(due, '08:00'))
      // it is due, but the day of the project is over
      expect((await hour(due, '07:59')).asked).toBe(0)
      expect((await hour(due, '08:00')).asked).toBe(1)
      await w.t.admin`update spec_projects set archived_at = now() where id = ${s.projectId}`
    }
  })

  test('the job was late: on the next morning, not at night and not on the weekend', async () => {
    const s = await berlin()
    await w.t.admin`update spec_projects set drift_second_after_days = 4 where id = ${s.projectId}`
    w.clock.now = at(0, '17:30')
    await found(s)
    // due on Friday at 17:30; the next runs are after 18 o'clock and on the weekend
    for (const [day, time] of [[4, '18:00'], [5, '10:00'], [6, '17:00'], [7, '07:30']] as const) expect(await hour(day, time)).toMatchObject({ projects: 0, asked: 0 })
    expect((await hour(7, '08:10')).asked).toBe(1)
  })

  test('answered a minute before the reminder: nobody is asked, and nobody hears of it', async () => {
    const s = await berlin()
    await found(s)
    w.clock.now = at(3, '09:59')
    await tell()
    expect((await decide(s, Q.mia, { answer: 'code_wrong' })).status).toBe(200)
    await hour(3)
    expect([await asked(s), await mine(s), (await all()).map(([who]) => who)]).toEqual([[], [], ['mia']])
  })

  test('answered and asked at one moment: no one hears of what is decided', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await berlin()
      await found(s)
      w.clock.now = at(3)
      const [done, answer] = await Promise.all([remind(), decide(s, Q.mia, { answer: 'text_wrong' })])
      expect([done.failed, answer.status]).toEqual([0, 200])
      expect([(await one(s)).state, await mine(s)]).toEqual(['text_wrong', []])
      await w.t.admin`update spec_projects set archived_at = now() where id = ${s.projectId}`
    }
  })

  test('ended while the job waited for its row: nobody is asked too', async () => {
    const s = await berlin()
    await found(s)
    w.clock.now = at(3)
    let job: ReturnType<typeof remind> | undefined
    await w.t.admin.begin(async (tx) => {
      await tx`update drift_differences set state = 'gone', ended_at = now(), ended_why = 'agree' where project_id = ${s.projectId}`
      job = remind()
      for (let i = 0; i < 100; i++) {
        await tx`select pg_stat_clear_snapshot()`
        const [waits] = await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event = 'transactionid'`
        if (waits) return
        await Bun.sleep(50)
      }
      throw new Error('the job did not wait for the row')
    })
    expect(await job).toMatchObject({ asked: 0, told: 0, failed: 0 })
    expect((await w.t.admin`select 1 from drift_difference_asks where project_id = ${s.projectId}`).length).toBe(0)
  })

  test('the clocks are changed in between: still at the same time of the day', async () => {
    // Berlin: 28 March 2027 is the Sunday on which it is summer
    const s = await berlin()
    await found(s)
    const second = (t: string) => remindOfDifferences({ ...env, now: () => Date.parse(t) })
    await w.t.admin`update drift_differences set waits_since = '2027-03-25T10:00:00+01:00' where project_id = ${s.projectId}`
    expect((await second('2027-03-30T09:59:00+02:00')).asked).toBe(0)
    expect((await second('2027-03-30T10:00:00+02:00')).asked).toBe(1)
  })

  test('opened again, handed over, asked somebody: the days begin again, and whoever was asked too is not any more', async () => {
    const s = await berlin()
    await found(s)
    await hour(3)
    expect(await mine(s)).toEqual(['mia', 'owner'])
    w.clock.now = at(3, '12:00')
    expect((await handOver(s, P.owner, P.editor.userId, 1, 'You know baskets.')).status).toBe(200)
    expect([await asked(s), await mine(s), (await one(s)).next]).toMatchObject([[], ['editor'], { person: { userId: Q.mia.userId }, afterDays: 3, at: iso(8, '12:00') }])
    await hour(8, '12:00')
    expect(await asked(s)).toEqual([['mia', 'next', iso(8, '12:00')]])
    // somebody is asked: the one who looks after it comes next
    w.clock.now = at(8, '13:00')
    await decide(s, P.owner, { answer: 'asked', userId: Q.dan.userId })
    expect([await asked(s), await mine(s), (await one(s)).next]).toMatchObject([[], ['dan'], { person: { userId: P.editor.userId }, at: iso(11, '13:00') }])
    w.clock.now = at(8, '14:00')
    await decide(s, Q.dan, { answer: 'code_wrong' })
    w.clock.now = at(9, '10:00')
    await reopen(s, Q.dan)
    expect([await asked(s), (await one(s)).next]).toMatchObject([[], { at: iso(14) }])
  })

  test('before the merge nobody waits: the days begin with it', async () => {
    const s = await berlin()
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect((await one(s)).next).toBeNull()
    expect(await hour(4)).toMatchObject({ projects: 0, asked: 0, told: 0 })
    await settlePullRequest(env, A, s.projectId, { ...pr(s), mergedAt: new Date(w.clock.now) })
    expect((await one(s)).next).toMatchObject({ afterDays: 3, at: iso(9) })
  })

  test('those of the release before begin when the job sees them, so that nobody is asked about all of them at once', async () => {
    const s = await berlin()
    await found(s)
    await w.t.admin`update drift_differences set waits_since = null, since = now() - interval '90 days', told_at = ${new Date(at(0))} where project_id = ${s.projectId}`
    // its page counts from now until then
    expect((await one(s)).next?.at).toBe(iso(3))
    expect(await hour(1)).toMatchObject({ asked: 0, told: 0 })
    expect((await one(s)).next?.at).toBe(iso(4))
    expect((await hour(4)).asked).toBe(1)
  })

  test('those of the release before get their person by the rule of now, once; one that somebody was asked or given stays', async () => {
    const s = await berlin()
    await merge(s, names('A', 3))
    await decide(s, P.owner, { answer: 'asked', userId: P.editor.userId }, 2)
    await w.t.admin`update drift_differences set waits_since = null, told_at = ${new Date(at(0))}, responsible_user_id = ${P.owner.userId}, responsible_why = case number when 3 then 'person' else 'drift_settings' end,
      responsible_document_id = null, responsible_at = null where project_id = ${s.projectId}`
    await w.t.admin`delete from notifications where org_id = ${A}`
    expect(await hour(1)).toMatchObject({ asked: 0, told: 1 })
    const who = async (n: number) => ((d) => [nameOf(d.responsible!.userId!), d.responsible!.why, d.next?.at])(await one(s, n))
    expect([await who(1), await who(2), await who(3)]).toEqual([['mia', 'looks_after', iso(4)], ['mia', 'looks_after', iso(4)], ['owner', 'person', iso(4)]])
    expect(await all()).toEqual([['mia', 1, 1]])
    expect((await one(s, 2)).asked?.person.userId).toBe(P.editor.userId)
    // the days have begun: from here on whoever has it keeps it
    await w.t.admin`update drift_differences set responsible_user_id = ${P.owner.userId}, responsible_why = 'drift_settings' where project_id = ${s.projectId} and number = 1`
    await hour(2)
    expect((await who(1))[0]).toBe('owner')
  })
})

// ── the second person ───────────────────────────────────────────────────────

describe('the second person', () => {
  const day = (n: number) => new Date(monday + n * DAY).toISOString().slice(0, 10)
  const away = async (who: Person, deputy: Person, from: number, until: number) => {
    const res = await app.call(who, 'POST', `${org()}/spec-deputies`, { deputyUserId: deputy.userId, from: day(from), until: day(until), timeZone: BERLIN, projectIds: null })
    expect([res.status, res.body?.error]).toEqual([201, undefined])
    return () => app.call(who, 'DELETE', `${org()}/spec-deputies/${res.body.id}`)
  }

  test('is the deputy of the first one, when there is one on that day', async () => {
    const s = await berlin()
    await found(s)
    const end = await away(Q.mia, P.editor, 2, 4)
    expect((await one(s)).next?.person?.userId).toBe(P.editor.userId)
    // nobody uses the deputies of the organisation: the next one
    expect(await remindOfDifferences({ ...env, now: () => at(3, '09:00'), deputies: () => null })).toMatchObject({ asked: 0 })
    await hour(3)
    expect(await asked(s)).toEqual([['editor', 'deputy', iso(3)]])
    await end()
    // who is back before the third day needs no deputy then
    const s2 = await berlin()
    w.clock.now = at(0)
    await found(s2)
    const end2 = await away(Q.mia, P.editor, 0, 1)
    expect((await one(s2)).next?.person?.userId).toBe(P.owner.userId)
    await hour(3)
    expect(await asked(s2)).toEqual([['owner', 'next', iso(3)]])
    await end2()
  })

  test('while deputies are switched off it is the next one', async () => {
    const s = await berlin()
    await found(s)
    const end = await away(Q.mia, P.editor, 0, 4)
    await remindOfDifferences({ ...env, now: () => at(3), deputies: () => null })
    expect(await asked(s)).toEqual([['owner', 'next', iso(3)]])
    await end()
  })

  test('left meanwhile: is not asked any more, and the one after them comes', async () => {
    const s = await berlin()
    await found(s)
    await handOver(s, P.owner, P.editor.userId)
    await hour(3)
    expect(await asked(s)).toEqual([['mia', 'next', iso(3)]])
    await member(s, Q.mia, 'viewer')
    await hour(3, '11:00')
    expect(await asked(s)).toEqual([['owner', 'next', iso(3, '11:00')]])
    expect(await mine(s)).toEqual(['editor', 'owner'])
  })
})

// ── the settings ────────────────────────────────────────────────────────────

describe('the days of a project', () => {
  test('others, or none', async () => {
    const s = await berlin()
    expect(await set(s, { secondAfterDays: 1, adminsAfterDays: 2 })).toMatchObject({ secondAfterDays: 1, adminsAfterDays: 2, timeZone: BERLIN })
    await found(s)
    expect((await hour(1)).asked).toBe(1)
    expect((await hour(2)).asked).toBe(1)
    const none = await berlin()
    await set(none, { secondAfterDays: null, adminsAfterDays: null })
    w.clock.now = at(0)
    await found(none)
    expect((await one(none)).next).toBeNull()
    expect((await hour(11)).asked).toBe(0)
    // the Admins alone
    await set(none, { adminsAfterDays: 5 })
    expect((await one(none)).next).toMatchObject({ person: null, afterDays: 5, at: iso(7) })
    await hour(11, '11:00')
    expect((await asked(none)).map(([who, why]) => [who, why]).sort()).toEqual([['dan', 'admin'], ['owner', 'admin']])
  })

  test('the Admins’ days are fewer than those of the second one: whoever is due first', async () => {
    const s = await berlin()
    await set(s, { secondAfterDays: 5, adminsAfterDays: 2 })
    await found(s)
    expect((await one(s)).next).toMatchObject({ person: null, afterDays: 2 })
    await hour(2)
    // everybody who comes next is an Admin here, and was asked
    expect([(await one(s)).next, (await asked(s)).map(([who, why]) => [who, why]).sort()]).toEqual([null, [['dan', 'admin'], ['owner', 'admin']]])
  })

  test('who only sets the days is not whom the drift checks are attributed to; what is wrong is refused', async () => {
    const s = await scene()
    await member(s, Q.dan, 'admin')
    const patch = (who: Person, body: unknown) => app.call(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/drift/settings`, body)
    const before = (await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/drift/settings`)).body
    expect(before).toMatchObject({ secondAfterDays: 3, adminsAfterDays: 7, timeZone: 'UTC', responsible: { userId: P.owner.userId } })
    expect((await patch(Q.dan, { secondAfterDays: 2, timeZone: 'America/New_York' })).body).toMatchObject({ secondAfterDays: 2, timeZone: 'America/New_York', responsible: { userId: P.owner.userId } })
    expect((await patch(Q.dan, { comment: true })).body.responsible.userId).toBe(Q.dan.userId)
    for (const body of [{ secondAfterDays: 0 }, { secondAfterDays: 31 }, { secondAfterDays: 1.5 }, { secondAfterDays: '3' }, { adminsAfterDays: 61 }, { adminsAfterDays: -1 }, { timeZone: 'Berlin' }, { timeZone: '' }, { timeZone: null }, { days: 3 }]) {
      expect(failure(await patch(P.owner, body))).toEqual([400, 'validation_failed'])
    }
    expect(failure(await patch(P.editor, { secondAfterDays: 2 }))).toEqual([403, 'forbidden'])
    expect(failure(await patch(P.outsider, { secondAfterDays: 2 }))).toEqual([404, 'not_found'])
    const changed = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.drift.settings_changed' and details ->> 'project_id' = ${s.projectId} order by id`) as Array<{ details: Record<string, unknown> }>
    expect(changed).toHaveLength(2)
    expect(changed[0]!.details).toEqual({ project_id: s.projectId, changes: { secondAfterDays: { from: 3, to: 2 }, timeZone: { from: 'UTC', to: 'America/New_York' } } })
  })

  test('another time zone: its day, its weekend', async () => {
    const s = await berlin()
    await set(s, { timeZone: 'Asia/Tokyo' })
    // Monday 10 o'clock in Berlin is 18 o'clock in Tokyo, where the day is over (17 in summer)
    w.clock.now = at(0, '12:00')
    await found(s)
    const tokyo = (await one(s)).next!.at
    expect(localAt(Date.parse(tokyo), 'Asia/Tokyo').slice(11)).toBe('08:00')
    expect(localAt(Date.parse(tokyo), 'Asia/Tokyo').slice(0, 10)).toBe(new Date(monday + 4 * DAY).toISOString().slice(0, 10))
  })
})

// ── one message for a person and a day ──────────────────────────────────────

describe('one message a day', () => {
  test('twelve of one merge are one message; with the thirteenth of the day the one in the app says thirteen, and the next morning tells of it', async () => {
    const s = await berlin()
    await merge(s, names('A', 12))
    w.clock.now += 121_000
    expect(await tell()).toEqual([['mia', 12, null]])
    await readAll(Q.mia)
    w.clock.now = at(0, '15:00')
    await merge(s, names('B', 1), 215)
    w.clock.now += 121_000
    // under the bell at once, unread and with all that waits; no second email, and the message of the morning is away
    await tell()
    expect(await bell(Q.mia)).toEqual({ unread: [[13]], mails: 1 })
    expect((await counts(s, Q.mia)).mine).toBe(13)
    // read, and nothing new came: it does not come back
    await readAll(Q.mia)
    for (const time of ['16:00', '17:00', '20:00']) await hour(0, time)
    await hour(1, '07:00')
    expect(await bell(Q.mia)).toEqual({ unread: [], mails: 1 })
    await hour(1, '08:00')
    expect(await bell(Q.mia)).toEqual({ unread: [[13]], mails: 2 })
    await readAll(Q.mia)
    for (const time of ['09:00', '12:00']) await hour(1, time)
    await hour(2, '09:00')
    expect(await bell(Q.mia)).toEqual({ unread: [], mails: 2 })
  })

  test('three merges of a day: one message under the bell, that says each time how many wait', async () => {
    const s = await berlin()
    for (const [i, time] of ['09:00', '11:00', '16:00'].entries()) {
      w.clock.now = at(0, time)
      await merge(s, names('ABC'[i]!, 2), 214 + i)
      w.clock.now += 121_000
      await tell()
      expect(await bell(Q.mia)).toEqual({ unread: [[2 * (i + 1)]], mails: 1 })
    }
  })

  test('a second one in another project of the day: the message in the app says what waits in both', async () => {
    const [one, two] = [await berlin(), await berlin()]
    await merge(one, names('A', 2))
    w.clock.now += 121_000
    await tell()
    expect(await bell(Q.mia)).toEqual({ unread: [[2]], mails: 1 })
    w.clock.now = at(0, '14:00')
    await merge(two, names('C', 1))
    w.clock.now += 121_000
    await tell()
    expect(await bell(Q.mia)).toEqual({ unread: [[1, 2]], mails: 1 })
    await hour(1)
    expect((await bell(Q.mia)).mails).toBe(2)
  })

  test('somebody who takes no emails is told of the second one under the bell, and not again on the next morning', async () => {
    const s = await berlin()
    await w.t.admin`insert into notification_preferences (org_id, user_id, type, channel, enabled) values (${A}, ${Q.mia.userId}, 'specs.drift.differences_waiting', 'email', false)`
    try {
      await merge(s, names('A', 1))
      w.clock.now += 121_000
      await tell()
      w.clock.now = at(0, '15:00')
      await merge(s, names('B', 1), 215)
      w.clock.now += 121_000
      await tell()
      expect(await bell(Q.mia)).toEqual({ unread: [[2]], mails: 0 })
      await readAll(Q.mia)
      await hour(1)
      expect(await bell(Q.mia)).toEqual({ unread: [], mails: 0 })
    } finally {
      await w.t.admin`delete from notification_preferences where org_id = ${A} and user_id = ${Q.mia.userId}`
    }
  })

  test('the second one was answered before its minutes were over: the message in the app stays as it was', async () => {
    const s = await berlin()
    await merge(s, names('A', 1))
    w.clock.now += 121_000
    await tell()
    await readAll(Q.mia)
    w.clock.now = at(0, '15:00')
    await merge(s, names('B', 1), 215)
    expect((await decide(s, P.owner, { answer: 'text_wrong' }, 2)).status).toBe(200)
    w.clock.now += 121_000
    await tell()
    expect(await bell(Q.mia)).toEqual({ unread: [], mails: 1 })
  })

  test('two projects on one day: one message, that says how many wait in the other ones', async () => {
    const [one, two] = [await berlin(), await berlin()]
    await merge(one, names('A', 2))
    await merge(two, names('C', 3))
    w.clock.now += 121_000
    expect(await tell()).toHaveLength(1)
    const [message] = await messages<Told & { projectId: string }>('specs.drift.differences_waiting')
    const [first, other] = message!.payload.projectId === one.projectId ? [2, 3] : [3, 2]
    expect(message).toMatchObject({ who: 'mia', payload: { differences: first, elsewhere: other } })
    // both were told: nothing comes on the next morning
    await hour(1)
    expect(await all()).toHaveLength(1)
  })

  test('given to somebody who had their message today: in their list and under the bell at once, in the message of the next morning', async () => {
    const s = await berlin()
    await merge(s, names('A', 2))
    await handOver(s, P.owner, Q.dan.userId, 1)
    expect(await tell()).toEqual([['dan', 1, 1], ['mia', 1, 2]])
    w.clock.now = at(0, '11:00')
    await handOver(s, P.owner, Q.dan.userId, 2)
    await tell()
    expect(await bell(Q.dan)).toEqual({ unread: [[2]], mails: 1 })
    expect((await counts(s, Q.dan)).mine).toBe(2)
    await readAll(Q.dan)
    await hour(1)
    expect(await bell(Q.dan)).toEqual({ unread: [[2]], mails: 2 })
  })

  test('the jobs run at the same time: each person is asked once and told once', async () => {
    const s = await berlin()
    await merge(s, names('A', 3))
    w.clock.now = at(3)
    const due = () => run(DIFFERENCES_TELL_JOB, w.clock.now).then((r) => expect(r.filter(Boolean)).toEqual([]))
    const [a, b, c] = await Promise.all([remind(), remind(), remind(), due()])
    expect([a.failed + b.failed + c.failed, a.asked + b.asked + c.asked]).toEqual([0, 3])
    expect(await all()).toEqual([['mia', 3, null], ['owner', 3, null]])
    expect((await audited(s)).filter((r) => r.action === 'asked_too')).toHaveLength(3)
  })

  test('somebody who takes emails only gets one of them a day as well', async () => {
    const s = await berlin()
    await w.t.admin`insert into notification_preferences (org_id, user_id, type, channel, enabled) values (${A}, ${Q.mia.userId}, 'specs.drift.differences_waiting', 'in_app', false)`
    try {
      await merge(s, names('A', 2))
      w.clock.now += 121_000
      await tell()
      await merge(s, names('B', 1), 215)
      w.clock.now += 121_000
      expect(await tell()).toEqual([])
      const mails = () => w.t.admin`select id from email_outbox where org_id = ${A} and user_id = ${Q.mia.userId} and template = 'specs.drift.differences_waiting'`
      expect(await mails()).toHaveLength(1)
      await hour(1)
      expect(await mails()).toHaveLength(2)
    } finally {
      await w.t.admin`delete from notification_preferences where org_id = ${A} and user_id = ${Q.mia.userId}`
    }
  })
})

// ── the job ─────────────────────────────────────────────────────────────────

describe('the hourly job', () => {
  test('switched off, archived, or closed to changes: nobody is asked', async () => {
    const s = await berlin()
    await found(s)
    on.differences = false
    expect(await hour(3)).toMatchObject({ projects: 0 })
    on.differences = true
    await w.t.admin`update spec_projects set archived_at = now() where id = ${s.projectId}`
    expect(await hour(3)).toMatchObject({ projects: 0 })
    await w.t.admin`update spec_projects set archived_at = null where id = ${s.projectId}`
    expect((await hour(3)).asked).toBe(1)
  })

  test('goes through all projects in batches; one that fails does not keep the others from theirs', async () => {
    const all = [await berlin(), await berlin(), await berlin()]
    for (const s of all) await found(s)
    const broken = all[1]!.projectId
    w.clock.now = at(3)
    const db = { ...env.db, system: env.db.system.bind(env.db), withOrg: (async (orgId: string, fn: (tx: never) => Promise<unknown>, o: never) => env.db.withOrg(orgId, async (tx) => fn(new Proxy(tx, { get: (t, k) => (k === 'named' ? (name: string) => (name === 'drift.differences.unanswered' ? (parts: TemplateStringsArray, ...values: unknown[]) => { if (values.includes(broken)) throw new Error('the database is gone'); return t.named(name)(parts, ...(values as never[])) } : t.named(name)) : Reflect.get(t, k)) }) as never), o)) as never }
    expect(await remindOfDifferences({ ...env, db: db as never, now: () => w.clock.now }, { batch: 2 })).toMatchObject({ projects: 3, asked: 2, failed: 1 })
    expect(log.lines.join('\n')).toContain('drift.differences.remind_failed')
    expect(await remindOfDifferences({ ...env, now: () => w.clock.now }, { batch: 1 })).toMatchObject({ projects: 3, asked: 1, failed: 0 })
  })

  test('is registered, once an hour', async () => {
    const job = registry.get(DIFFERENCES_REMIND_JOB)
    expect(job?.schedule).toEqual({ everySeconds: 3600 })
  })
})
