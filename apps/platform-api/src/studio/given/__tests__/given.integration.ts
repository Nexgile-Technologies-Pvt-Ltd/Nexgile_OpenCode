/**
 * LIB-4 on PostgreSQL through platform-api: a project goes from one organisation to the others. Who sees what before and after a person at Nexgile said yes, what a project that was made from it has, and what
 * becomes of it when the maker or Nexgile takes it back. Run by `bun run test:platform studio/given` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { INDUSTRIES } from '@nexgile/agent-spec/app-store'
import { LICENCES_FOR_OTHERS, NOTES_FOR_OTHERS, STOPS_FOR_OTHERS } from '@nexgile/agent-spec/for-others'
import {
  GivenForChecker, GivenReportForChecker, STUDIO_GIVEN_LICENCES, STUDIO_GIVEN_LIMITS as L, STUDIO_GIVEN_NOTES, STUDIO_GIVEN_STOPS, STUDIO_INDUSTRIES, StudioComparison, StudioGivenReported, StudioGiving, StudioSaved,
} from '@nexgile/platform-client'
import { ABOUT, document, filesWith, type GivenWorld, givenWorld, reasonOf, RULES } from './given-world.ts'

setDefaultTimeout(120_000)
let s: GivenWorld
beforeAll(async () => {
  s = await givenWorld('given')
}, 120_000)
beforeEach(() => s.clear())
afterAll(() => s?.close(), 60_000)

const PACKAGE = (id: string, number = 1) => `${s.studio(s.B)}/given/${id}/versions/${number}/package`

test('the lists of the platform are those of the package that looks', () => {
  expect([...STUDIO_INDUSTRIES]).toEqual([...INDUSTRIES] as never)
  expect([...STUDIO_GIVEN_LICENCES]).toEqual([...LICENCES_FOR_OTHERS] as never)
  expect([...STUDIO_GIVEN_STOPS]).toEqual(['mistake', ...STOPS_FOR_OTHERS] as never)
  expect([...STUDIO_GIVEN_NOTES]).toEqual(['warning', 'tests_not_run', ...NOTES_FOR_OTHERS] as never)
})

test('the whole way: allowed, sent, read by a person, seen by everybody with its maker, and begun with', async () => {
  const { owner, admin, editor, viewer } = s.c.members.A
  expect(await s.giving()).toEqual({ allowed: null, maker: s.c.orgA.name, projects: [], reported: [], limit: L.projects, checks: false })
  const files = await filesWith({ [RULES]: document('Nobody works on a holiday.') })
  const { entry } = await s.inStore(files)
  // not before an owner allows it
  expect(reasonOf(await s.send({ entryId: entry.id }))).toEqual([409, 'not_allowed'])
  expect((await s.allow()).status).toBe(200)
  expect((await s.giving(viewer)).allowed).toMatchObject({ by: { id: owner.userId } })

  const sent = await s.sent({ entryId: entry.id, note: 'The first one.' })
  expect(sent).toMatchObject({ entryId: entry.id, newest: null, ended: null, uses: 0, open: { number: 1, state: 'waiting', ...ABOUT, industry: 'shop', licence: 'MIT', note: 'The first one.', storeNumber: 1, sentBy: { id: admin.userId }, decided: null } })
  // Studio has no report of its tests, and says so to the person who checks
  expect(sent.open!.notes.map(({ code }) => code)).toContain('tests_not_run')

  // nobody of another organisation hears of it, by no address
  const { editor: gus, viewer: gina, owner: grace } = s.c.members.B
  for (const who of [gus, gina, grace]) {
    expect(await s.list('', who)).toEqual({ projects: [], found: 0, all: 0, isNear: false, next: null })
    for (const rest of ['', '/versions/1/package', '/compare?from=1&to=1']) {
      const [real, madeUp] = [await s.w.call(who, 'GET', `${s.studio(s.B)}/given/${sent.id}${rest}`), await s.w.call(who, 'GET', `${s.studio(s.B)}/given/${Bun.randomUUIDv7()}${rest}`)]
      expect([real.status, (real.body as { error: { message: string } }).error.message]).toEqual([404, (madeUp.body as { error: { message: string } }).error.message])
    }
  }
  expect((await s.use(sent.id, 1)).status).toBe(404)
  // in the own organisation: whoever may send, and nobody else
  expect((await s.giving(editor)).projects).toEqual([])
  expect((await s.giving(viewer)).projects).toEqual([])

  // both people at Nexgile got an email with the name of the project and its maker, and none of them is a member
  expect(await s.emails('studio.given.waits')).toMatchObject([s.checker, s.second].map(({ email }) => ({ to: email, data: { what: 'sent', name: ABOUT.title, maker: s.c.orgA.name } })))
  const waiting = await s.checks()
  expect(waiting).toMatchObject({ counts: { waiting: 1, reported: 0, there: 0, ended: 0 }, next: null, projects: [{ id: sent.id, maker: s.c.orgA.name, number: 1, state: 'waiting', before: null, reports: 0, isOwnWork: false, note: 'The first one.' }] })
  const read = await s.read(sent.id, 1)
  expect(new Map(read.files.map(({ path, content }) => [path, content]))).toEqual(new Map(files.map(({ path, content }) => [path, content])))

  const decided = await s.decide(sent.id, 1)
  expect(GivenForChecker.parse(decided.body)).toMatchObject({ state: 'approved', decided: { reason: '' } })
  expect(await s.notices('studio.given.decided')).toEqual([{ userId: admin.userId, payload: { givenId: sent.id, name: ABOUT.title, number: 1, what: 'approved' } }])

  // now everybody sees it, with its maker, and exactly the version that was sent
  const { project } = await s.one(sent.id)
  expect(project).toMatchObject({ id: sent.id, maker: s.c.orgA.name, isOurs: false, number: 1, ...ABOUT, industry: 'shop', licence: 'MIT' })
  expect((await s.list()).projects).toEqual([project])
  expect((await s.list('', viewer, s.A)).projects).toEqual([{ ...project, isOurs: true }])
  const loaded = await s.w.call(gina, 'GET', PACKAGE(sent.id))
  expect(new Map((loaded.body as { files: Array<{ path: string; content: string }> }).files.map(({ path, content }) => [path, content]))).toEqual(new Map(files.map(({ path, content }) => [path, content])))
  // who sent it, and in which organisation, is for its own people
  expect(loaded.text).not.toContain(admin.userId)
  expect(JSON.stringify(project)).not.toMatch(new RegExp([admin.userId, s.A, entry.id].join('|')))

  const mine = await s.used(sent.id, 1)
  expect((await s.textsOf(mine, 1)).get(RULES)).toBe(files.find(({ path }) => path === RULES)!.content)
  expect(await s.originOf(mine)).toEqual({ givenId: sent.id, number: 1, title: ABOUT.title, maker: s.c.orgA.name, newer: null, ended: null })
  expect((await s.giving()).projects).toMatchObject([{ uses: 1, newest: { number: 1, state: 'approved' }, open: null }])

  // what happened is in the record of the organisation in which it happened, and holds no word of the package
  expect(await s.audits(sent.id)).toEqual(['studio.given.sent', 'admin.studio_given_decided', 'studio.given.used'])
  const rows = (await s.w.t.admin`select org_id::text as org, actor_id, details from audit_events where target_id = ${sent.id} order by occurred_at, id`) as Array<{ org: string; actor_id: string; details: object }>
  expect(rows.map(({ org, actor_id: actor }) => [org, actor])).toEqual([[s.A, admin.userId], [s.A, s.checker.userId], [s.B, gus.userId]])
  expect(JSON.stringify(rows)).not.toContain(ABOUT.title)
})

describe('newer versions', () => {
  test('everybody sees the old one until the new one is approved, and then takes what changed, beside their own changes', async () => {
    const made = await s.given({ [RULES]: document('Nobody works on a holiday.') })
    const mine = await s.used(made.id, 1)
    // a change of B's own, in another file
    const own = await filesWith({ [RULES]: document('Nobody works on a holiday.'), 'documents/ours.md': () => '---\nid: ours\ntitle: Ours\n---\n\nWe answer in Danish.\n' })
    const saved = await s.w.call(s.c.members.B.editor, 'POST', `${s.studio(s.B)}/projects/${mine}/versions`, { base: 1, files: own.filter(({ path }) => path === 'documents/ours.md') })
    expect(saved.status).toBe(200)

    const next = await s.nextInStore(made, [{ path: RULES, content: document('Nobody works on a holiday, or at night.')() }])
    const sent = await s.sent({ entryId: made.entry.id, number: next, note: 'Nights too.' })
    expect(sent).toMatchObject({ id: made.id, newest: { number: 1 }, open: { number: 2, state: 'waiting' } })
    expect((await s.one(made.id)).versions.map(({ number }) => number)).toEqual([1])
    expect((await s.w.call(s.c.members.B.viewer, 'GET', PACKAGE(made.id, 2))).status).toBe(404)
    expect((await s.use(made.id, 2)).status).toBe(404)
    expect(await s.originOf(mine)).toMatchObject({ newer: null })
    // the person who checks sees what is different
    const [waits] = (await s.checks()).projects
    expect(waits).toMatchObject({ number: 2, before: 1 })
    const compared = await s.w.call(s.checker, 'GET', `/api/v1/me/given/${made.id}/compare?from=1&to=2`)
    expect(StudioComparison.parse(compared.body).changes.length).toBeGreaterThan(0)

    await s.decide(made.id, 2)
    expect((await s.one(made.id)).versions.map(({ number, note }) => [number, note])).toEqual([[2, 'Nights too.'], [1, '']])
    expect((await s.list()).projects).toMatchObject([{ number: 2 }])
    const origin = await s.originOf(mine)
    expect(origin).toMatchObject({ number: 1, newer: { number: 2, note: 'Nights too.', comparable: true } })
    const seen = await s.w.call(s.c.members.B.viewer, 'GET', `${s.studio(s.B)}/given/${made.id}/compare?from=1&to=2`)
    expect(StudioComparison.parse(seen.body)).toMatchObject({ from: 1, to: 2, versions: [] })

    const take = (body: object, who = s.c.members.B.editor) => s.w.call(who, 'POST', `${s.studio(s.B)}/projects/${mine}/store/take`, { base: 2, number: 2, ...body })
    expect((await take({}, s.c.members.B.viewer)).status).toBe(403)
    expect(reasonOf(await take({ base: 1 }))).toEqual([409, 'newer_version'])
    expect((await take({ number: 3 })).status).toBe(404)
    expect(StudioSaved.parse((await take({})).body).version.version).toBe(3)
    const texts = await s.textsOf(mine, 3)
    expect([texts.get(RULES), texts.get('documents/ours.md')]).toEqual([expect.stringContaining('or at night'), expect.stringContaining('Danish')])
    expect(await s.originOf(mine)).toMatchObject({ number: 2, newer: null })
    expect(reasonOf(await take({ base: 3 }))).toEqual([409, 'has_it'])
    expect(await s.audits(made.id)).toContain('studio.given.newer_taken')
  })

  test('where both changed the same place, somebody is asked, and nothing is overwritten in silence', async () => {
    const made = await s.given({ [RULES]: document('Nobody works on a holiday.') })
    const mine = await s.used(made.id, 1)
    await s.w.call(s.c.members.B.editor, 'POST', `${s.studio(s.B)}/projects/${mine}/versions`, { base: 1, files: [{ path: RULES, content: document('We work on holidays.')() }] })
    await s.sent({ entryId: made.entry.id, number: await s.nextInStore(made, [{ path: RULES, content: document('Nobody works at night.')() }, { path: 'documents/more.md', content: '---\nid: more\ntitle: More\n---\n\nMore.\n' }]) })
    await s.decide(made.id, 2)
    const take = (body: object = {}) => s.w.call(s.c.members.B.editor, 'POST', `${s.studio(s.B)}/projects/${mine}/store/take`, { base: 2, number: 2, ...body })
    const refused = await take()
    expect([refused.status, JSON.stringify(refused.body).includes(RULES)]).toEqual([409, true])
    expect((await take({ conflicts: 'ours' })).status).toBe(200)
    const texts = await s.textsOf(mine, 3)
    expect([texts.get(RULES), texts.has('documents/more.md')]).toEqual([expect.stringContaining('We work on holidays.'), true])
  })

  test('the last ten approved versions are kept: whoever has an older one makes a new project', async () => {
    const made = await s.given({ [RULES]: document('Rule 1.') })
    const mine = await s.used(made.id, 1)
    for (let n = 2; n <= L.versions + 1; n++) {
      s.w.clock.now += 61_000
      await s.sent({ entryId: made.entry.id, number: await s.nextInStore(made, [{ path: RULES, content: document(`Rule ${n}.`)() }]) })
      await s.decide(made.id, n)
    }
    expect((await s.one(made.id)).versions.map(({ number }) => number)).toEqual(Array.from({ length: L.versions }, (_, i) => L.versions + 1 - i))
    expect(await s.originOf(mine)).toMatchObject({ number: 1, newer: { number: L.versions + 1, comparable: false } })
    expect(reasonOf(await s.w.call(s.c.members.B.editor, 'POST', `${s.studio(s.B)}/projects/${mine}/store/take`, { base: 1, number: 11 }))).toEqual([409, 'not_kept'])
  })

  test('exactly what everybody sees already is not sent again, and other words about it are', async () => {
    const made = await s.given()
    expect(reasonOf(await s.send({ entryId: made.entry.id }))).toEqual([409, 'nothing_new'])
    expect(await s.sent({ entryId: made.entry.id, licence: 'Apache-2.0' })).toMatchObject({ open: { number: 2, licence: 'Apache-2.0' } })
  })
})

describe('the person who checks', () => {
  test('refuses with a reason that the maker reads, and the repaired version takes its place', async () => {
    await s.allow()
    const made = await s.inStore(await filesWith())
    const { id } = await s.sent({ entryId: made.entry.id })
    expect((await s.decide(id, 1, { decision: 'refuse' })).status).toBe(400)
    expect((await s.decide(id, 1, { decision: 'refuse', reason: 'The rule about sick days reads like the one of a real company.' })).status).toBe(200)
    const [shown] = (await s.giving()).projects
    expect(shown).toMatchObject({ newest: null, open: { state: 'refused', decided: { reason: 'The rule about sick days reads like the one of a real company.' } } })
    expect((await s.giving(s.c.members.A.editor)).projects).toEqual([])
    expect(await s.notices('studio.given.decided')).toMatchObject([{ payload: { what: 'refused' } }])
    expect(JSON.stringify(await s.notices('studio.given.decided'))).not.toContain('sick days')
    // the reason is in no record
    expect(JSON.stringify(await s.w.t.admin`select details from audit_events where target_id = ${id}`)).not.toContain('sick days')
    expect(await s.list()).toMatchObject({ all: 0 })
    const next = await s.nextInStore(made, [{ path: RULES, content: document('Made up.')() }])
    expect(await s.sent({ entryId: made.entry.id, number: next })).toMatchObject({ id, open: { number: 2, state: 'waiting' } })
    expect((await s.w.t.admin`select number from studio_given_versions where given_id = ${id}`).map(({ number }: { number: number }) => number)).toEqual([2])
  })

  test('does not decide about their own work: what they sent, and what they wrote in', async () => {
    const { w, c, A, checker, second } = s
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${checker.userId}, 'owner'), (${A}, ${second.userId}, 'editor')`
    try {
      await s.allow()
      const made = await s.inStore(await filesWith())
      const { id } = await s.sent({ entryId: made.entry.id }, checker)
      expect((await s.checks()).projects).toMatchObject([{ isOwnWork: true }])
      expect(reasonOf(await s.decide(id, 1))).toEqual([409, 'own_work'])
      expect((await s.decide(id, 1, undefined, second)).status).toBe(200)
      // and the second one wrote something in the next version
      const saved = await w.call(second, 'POST', `${s.studio()}/projects/${made.projectId}/versions`, { base: 1, files: [{ path: RULES, content: document('By the second.')() }] })
      expect(saved.status).toBe(200)
      const next = await s.nextInStore(made, [{ path: 'documents/more.md', content: '---\nid: more\ntitle: More\n---\n\nMore.\n' }])
      await s.sent({ entryId: made.entry.id, number: next })
      expect(reasonOf(await s.decide(id, 2, undefined, second))).toEqual([409, 'own_work'])
      expect((await s.decide(id, 2, undefined, checker)).status).toBe(200)
    } finally {
      await w.t.admin`delete from memberships where org_id = ${A} and user_id in (${checker.userId}, ${second.userId})`
    }
    expect(Object.values(c.members.A)).toHaveLength(4)
  })

  test('two of them at once: one decides, and the other hears it', async () => {
    await s.allow()
    const { id } = await s.sent({ entryId: (await s.inStore(await filesWith())).entry.id })
    const answers = await Promise.all([s.decide(id, 1), s.decide(id, 1, { decision: 'refuse', reason: 'No.' }, s.second)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(reasonOf(answers.find(({ status }) => status === 409)!)).toEqual([409, 'decided'])
    expect(await s.notices('studio.given.decided')).toHaveLength(1)
    expect((await s.audits(id)).filter((one) => one === 'admin.studio_given_decided')).toHaveLength(1)
  })

  test('the same yes twice is one yes, and one that was taken back meanwhile is said', async () => {
    await s.allow()
    const made = await s.inStore(await filesWith())
    const { id } = await s.sent({ entryId: made.entry.id })
    expect((await Promise.all([s.decide(id, 1), s.decide(id, 1)])).map(({ status }) => status)).toEqual([200, 200])
    expect((await s.audits(id)).filter((one) => one === 'admin.studio_given_decided')).toHaveLength(1)
    await s.sent({ entryId: made.entry.id, licence: 'CC0-1.0' })
    expect((await s.takeBack(id, { number: 2 })).status).toBe(200)
    expect((await s.decide(id, 2)).status).toBe(404)
    // what everybody saw is still there
    expect(await s.list()).toMatchObject({ all: 1, projects: [{ number: 1, licence: 'MIT' }] })
  })

  test('takes down what must not be there: nobody sees it, the maker hears why, and copies stay', async () => {
    const { owner, admin } = s.c.members.A
    const made = await s.given()
    const mine = await s.used(made.id, 1)
    const down = (body: object, who = s.checker) => s.w.call(who, 'POST', `/api/v1/me/given/${made.id}/take-down`, body)
    expect((await down({})).status).toBe(400)
    expect(GivenForChecker.parse((await down({ reason: 'A customer is named in a test.' })).body)).toMatchObject({ state: 'ended', ended: { by: 'nexgile', reason: 'A customer is named in a test.' } })
    // again is the same
    expect((await down({ reason: 'Twice.' })).status).toBe(200)
    expect(await s.checks('ended')).toMatchObject({ counts: { there: 0, ended: 1 }, projects: [{ ended: { reason: 'A customer is named in a test.' } }] })
    expect(await s.list()).toMatchObject({ all: 0 })
    expect((await s.giving()).projects).toMatchObject([{ newest: null, ended: { by: 'nexgile', person: null, reason: 'A customer is named in a test.' } }])
    const told = (await s.notices('studio.given.decided')).filter(({ payload }) => payload.what === 'taken_down')
    expect(told.map(({ userId }) => userId).sort()).toEqual([owner.userId, admin.userId].sort())
    expect(await s.tell()).toBe(1)
    expect(await s.originOf(mine)).toMatchObject({ ended: { by: 'nexgile', reason: 'A customer is named in a test.' } })
    // its files are gone here, also for the people at Nexgile
    expect((await s.w.t.admin`select files from studio_given_versions where given_id = ${made.id}`)[0]!.files).toBeNull()
    expect((await s.read(made.id, 1)).files).toEqual([])
    // the record of the maker has it, once
    expect((await s.audits(made.id)).filter((one) => one.startsWith('admin.'))).toEqual(['admin.studio_given_decided', 'admin.studio_given_taken_down'])
  })
})

describe('taking it back', () => {
  test('a project that others use: their copies stay as they are, they are told, and nobody begins with it any more', async () => {
    const { editor: gus, owner: grace } = s.c.members.B
    const made = await s.given({ [RULES]: document('Nobody works on a holiday.') })
    const mine = await s.used(made.id, 1)
    const second = await s.used(made.id, 1, grace, s.B, 'One more')
    await s.w.call(grace, 'DELETE', `${s.studio(s.B)}/projects/${second}`)
    const before = await s.textsOf(mine, 1)
    const answer = await s.takeBack(made.id, { reason: 'We keep it for ourselves.' })
    expect(StudioGiving.parse(answer.body).projects).toMatchObject([{ newest: null, open: null, uses: 1, ended: { by: 'maker', person: { id: s.c.members.A.admin.userId }, reason: 'We keep it for ourselves.', title: ABOUT.title } }])
    expect(await s.tell()).toBe(1)
    // whoever manages the project hears it, once, and the deleted one tells nobody
    expect(await s.notices('studio.given.ended')).toEqual([{ userId: gus.userId, payload: { projectId: mine, name: 'Our late parcels', from: ABOUT.title } }])
    expect(await s.textsOf(mine, 1)).toEqual(before)
    expect(await s.originOf(mine)).toEqual({ givenId: made.id, number: 1, title: ABOUT.title, maker: s.c.orgA.name, newer: null, ended: { by: 'maker', at: expect.any(String), reason: 'We keep it for ourselves.' } })
    expect((await s.use(made.id, 1)).status).toBe(404)
    expect((await s.w.call(gus, 'GET', PACKAGE(made.id))).status).toBe(404)
    expect((await s.w.call(gus, 'GET', `${s.studio(s.B)}/given/${made.id}`)).status).toBe(404)
    // the project still saves, and is worked on as before
    expect((await s.w.call(gus, 'POST', `${s.studio(s.B)}/projects/${mine}/versions`, { base: 1, files: [{ path: RULES, content: document('Ours now.')() }] })).status).toBe(200)
    // pressing twice, or in two tabs
    expect((await s.takeBack(made.id)).status).toBe(200)
    expect(await s.tell()).toBe(0)
  })

  test('it can come back: with a new check, and whoever has a copy hears of newer versions again', async () => {
    const made = await s.given()
    const mine = await s.used(made.id, 1)
    await s.takeBack(made.id)
    expect(await s.sent({ entryId: made.entry.id })).toMatchObject({ id: made.id, newest: null, open: { number: 2, state: 'waiting' }, ended: { by: 'maker' } })
    expect(await s.list()).toMatchObject({ all: 0 })
    await s.decide(made.id, 2)
    // the job of the end that comes late tells nobody that it is gone, because it is there
    expect(await s.tell()).toBe(1)
    expect(await s.notices('studio.given.ended')).toEqual([])
    expect(await s.originOf(mine)).toMatchObject({ ended: null, newer: { number: 2, comparable: false } })
    expect((await s.giving()).projects).toMatchObject([{ ended: null, newest: { number: 2 } }])
  })

  test('a version that waits: nobody outside ever saw it, and nothing of it is left', async () => {
    await s.allow()
    const made = await s.inStore(await filesWith())
    const { id } = await s.sent({ entryId: made.entry.id })
    expect(reasonOf(await s.send({ entryId: made.entry.id }))).toEqual([409, 'waiting'])
    expect(StudioGiving.parse((await s.takeBack(id, { number: 1 })).body).projects).toEqual([])
    expect((await s.w.t.admin`select 1 from studio_given_projects`).length).toBe(0)
    expect(await s.checks()).toMatchObject({ projects: [], counts: { waiting: 0 } })
    expect((await s.takeBack(id, { number: 1 })).status).toBe(404)
  })

  test('one that everybody sees goes as a whole, not one version of it', async () => {
    const made = await s.given()
    expect(reasonOf(await s.takeBack(made.id, { number: 1 }))).toEqual([409, 'decided'])
    await s.sent({ entryId: made.entry.id, licence: 'CC-BY-4.0' })
    expect((await s.takeBack(made.id, { reason: 'All of it.' })).status).toBe(200)
    expect(await s.checks()).toMatchObject({ projects: [] })
    expect(await s.audits(made.id)).toEqual(['studio.given.sent', 'admin.studio_given_decided', 'studio.given.sent', 'studio.given.taken_back', 'studio.given.ended'])
  })

  test('an owner who stops it takes back what waits, and what others see stays', async () => {
    const made = await s.given()
    const other = await s.inStore(await filesWith(), { title: 'Another one' })
    await s.sent({ entryId: other.entry.id })
    const stopped = StudioGiving.parse((await s.allow(false)).body)
    expect(stopped).toMatchObject({ allowed: null, projects: [{ id: made.id, newest: { number: 1 }, open: null }] })
    expect(await s.checks()).toMatchObject({ projects: [] })
    expect(await s.list()).toMatchObject({ all: 1 })
    expect(reasonOf(await s.send({ entryId: other.entry.id }))).toEqual([409, 'not_allowed'])
    // twice is once in the record
    await s.allow(false)
    expect((await s.w.t.admin`select details from audit_events where org_id = ${s.A} and action = 'studio.giving.stopped' order by occurred_at desc limit 1`)[0]!.details).toEqual({ takenBack: 1 })
  })
})

describe('reporting one', () => {
  const report = (id: string, body: object, who = s.c.members.B.viewer) => s.w.call(who, 'POST', `${s.studio(s.B)}/given/${id}/reports`, { number: 1, kind: 'secret', words: 'There is a password in the second document.', ...body })

  test('the people at Nexgile read who says what, the maker hears nothing of it, and the answer comes back', async () => {
    const { viewer: gina } = s.c.members.B
    const made = await s.given()
    await s.w.t.admin`delete from email_outbox`
    const told = await report(made.id, {})
    const said = StudioGivenReported.parse(told.body)
    expect([told.status, said]).toMatchObject([201, { givenId: made.id, title: ABOUT.title, kind: 'secret', answer: null }])
    // pressed twice
    expect(StudioGivenReported.parse((await report(made.id, {})).body).id).toBe(said.id)
    expect(await s.emails('studio.given.waits')).toMatchObject([{ data: { what: 'reported', name: ABOUT.title, maker: s.c.orgA.name } }, { data: { what: 'reported' } }])
    // an email names neither the words nor who reported it
    expect(JSON.stringify(await s.emails('studio.given.waits'))).not.toMatch(new RegExp(`password|${s.c.orgB.name}|${gina.email}`))
    expect((await s.one(made.id)).reported).toEqual([said])
    expect((await s.one(made.id, s.c.members.B.owner)).reported).toEqual([])
    for (const who of Object.values(s.c.members.A)) expect(JSON.stringify([await s.giving(who), await s.one(made.id, who, s.A)])).not.toContain('password')

    expect(await s.checks('reported')).toMatchObject({ counts: { reported: 1 }, projects: [{ id: made.id, reports: 1 }] })
    const { reports } = await s.read(made.id, 1)
    expect(reports).toMatchObject([{ id: said.id, organization: s.c.orgB.name, words: 'There is a password in the second document.' }])
    const answer = (body: object, who = s.checker) => s.w.call(who, 'POST', `/api/v1/me/given/reports/${said.id}/answer`, body)
    expect((await answer({ words: '  ' })).status).toBe(400)
    expect(GivenReportForChecker.parse((await answer({ words: 'Thank you. We took it down.' })).body).answer).toMatchObject({ words: 'Thank you. We took it down.' })
    expect((await answer({ words: 'Thank you. We took it down.' })).status).toBe(200)
    expect(reasonOf(await answer({ words: 'Something else.' }, s.second))).toEqual([409, 'answered'])
    expect((await s.audits(made.id)).filter((one) => one === 'admin.studio_given_report_answered')).toHaveLength(1)
    await s.w.call(s.checker, 'POST', `/api/v1/me/given/${made.id}/take-down`, { reason: 'A password.' })
    expect(await s.notices('studio.given.answered')).toEqual([{ userId: gina.userId, payload: { givenId: made.id, name: ABOUT.title } }])
    // the project is gone, and the answer is still read, by the person alone
    const mine = StudioGiving.parse((await s.w.call(gina, 'GET', `${s.studio(s.B)}/giving`)).body)
    expect(mine.reported).toMatchObject([{ id: said.id, title: ABOUT.title, answer: { words: 'Thank you. We took it down.' } }])
    expect(StudioGiving.parse((await s.w.call(s.c.members.B.owner, 'GET', `${s.studio(s.B)}/giving`)).body).reported).toEqual([])
    expect(await s.checks('reported')).toMatchObject({ projects: [], counts: { reported: 0 } })
  })

  test('an organisation has at most five that nobody answered, also when two are sent at once', async () => {
    const made = await s.given()
    const answers = await Promise.all(Array.from({ length: L.reports + 2 }, (_, i) => report(made.id, { words: `Reason ${i}.` }, i % 2 ? s.c.members.B.editor : s.c.members.B.viewer)))
    expect(answers.map(({ status }) => status).sort()).toEqual([...Array<number>(L.reports).fill(201), 422, 422])
    expect(reasonOf(answers.find(({ status }) => status === 422)!)).toEqual([422, 'studio_given_reports'])
  })
})
