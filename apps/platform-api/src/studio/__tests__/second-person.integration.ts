/**
 * #2215 on PostgreSQL through platform-api: what waits for a second person tells them, and what they decided tells whoever wrote it. Each kind is asked
 * the same: who hears, how often when the same changes many times, how many messages a hundred at once are, and that nothing of what was written is in one.
 * Run by `bun run test:platform studio/__tests__/second-person` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { READY_SKILLS } from '@nexgile/agent-spec/skills/ready'
import { StudioJudge, StudioProject, StudioSkill, StudioStoreEntry, type StudioFileInput } from '@nexgile/platform-client'
import type { OrgsWorld, Person } from '../../../test/helpers/two-orgs.ts'
import type { NotificationType } from '../../notifications/catalogue.ts'
import { goneSince } from '../../notifications/still.ts'
import { FILE, LATE_IS_15, points, tablesWorld, type TablesWorld } from '../decision-tables/__tests__/tables-world.ts'
import { judgesWorld, type JudgesWorld } from '../judges/__tests__/judges-world.ts'
import { closePackageReading } from '../reading/index.ts'
import { MIT, openWorld, skill, type OpenWorld } from '../skills/from/__tests__/open-world.ts'
import { LETTERS } from '../skills/__tests__/skills-world.ts'
import { setsWorld, type SetsWorld } from '../tests/__tests__/sets-world.ts'
import { unitsWorld, type UnitsWorld } from '../units/__tests__/units-world.ts'

setDefaultTimeout(120_000)
const DAY = 24 * 3_600_000

interface Told {
  to: string
  type: string
  said: Record<string, unknown>
}
/** What these people were told since the last time that somebody asked, and the emails that go out with it. Everybody who is not named here is `other`. */
function ears(w: OrgsWorld, A: string, people: Record<string, Person>) {
  // nothing is deleted in between: what was said once is known by it
  const heard = new Set<string>()
  const nameOf = new Map(Object.entries(people).map(([name, { userId }]) => [userId, name]))
  return {
    async told(): Promise<Told[]> {
      const rows = (await w.t.admin`select id::text as id, user_id::text as "user", type, payload from notifications where org_id = ${A} and (type like 'studio.library.%' or type like 'studio.proposal.%') order by created_at, id`) as Array<{ id: string; user: string; type: string; payload: Record<string, unknown> }>
      const emails = (await w.t.admin`select id::text as id, template, user_id::text as "user" from email_outbox where org_id = ${A} and (template like 'studio.library.%' or template like 'studio.proposal.%')`) as Array<{ id: string; template: string; user: string }>
      // everybody has the email switched on
      expect(emails.map(({ template, user }) => `${template} ${user}`).sort()).toEqual(rows.map(({ type, user }) => `${type} ${user}`).sort())
      const news = rows.filter(({ id }) => !heard.has(id))
      for (const { id } of rows) heard.add(id)
      return news.map(({ user, type, payload }) => ({ to: nameOf.get(user) ?? 'other', type: type.replace('studio.', ''), said: payload }))
    },
    /** The same, as one line for each kind of message: who got it. */
    async who(): Promise<string[]> {
      const by = Map.groupBy(await this.told(), ({ type, said }) => `${type}${said.decision ? ` ${String(said.decision)}` : ''}`)
      return [...by].map(([type, all]) => `${type}: ${all.map(({ to }) => to).sort().join(', ')}`)
    },
  }
}
const stillWaits = async (w: OrgsWorld, A: string, type: NotificationType, said: Record<string, unknown>) => (await w.deps.db.withOrg(A, (tx) => goneSince(tx, type, said, { userId: null, since: new Date(0) }))) === null

// ── skills, and the app store ────────────────────────────────────────────────

describe('a skill, and a project for the app store', () => {
  let s: OpenWorld
  let ear: ReturnType<typeof ears>
  let people: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'other' | 'approver', Person>
  beforeAll(async () => {
    s = await openWorld('second')
    people = { ...s.c.members.A, other: s.other, approver: s.approver }
    ear = ears(s.w, s.A, people)
    await s.allowed('all')
  }, 120_000)
  beforeEach(async () => {
    s.w.clock.now = Math.ceil(s.w.clock.now / DAY) * DAY + 9 * 3_600_000
    const [now, end] = [new Date(s.w.clock.now), new Date(s.w.clock.now + 30 * DAY)]
    await s.w.t.admin`update user_sessions set last_seen_at = ${now}, idle_expires_at = ${end}, absolute_expires_at = ${end}`
    for (const table of ['studio_texts', 'studio_store_entries', 'studio_projects', 'notifications', 'email_outbox']) await s.w.t.admin`delete from ${s.w.t.admin(table)} where org_id = ${s.A}`
  })
  afterAll(() => s?.close(), 60_000)

  test('tells everybody who may approve it, once, and its writer hears what became of it', async () => {
    const { skill: { id } } = await s.taken({ note: 'For the refunds of December.' })
    const told = await ear.told()
    expect(told.map(({ to }) => to).sort()).toEqual(['admin', 'approver', 'owner'])
    expect(told[0]).toMatchObject({ type: 'library.waits', said: { what: 'skill', id, name: 'Refund letters', version: 1, more: 0, actorName: expect.any(String) } })
    // its title, its number and its writer, and not a word of what it says or of the note
    for (const { said } of told) expect(Object.keys(said).sort()).toEqual(['actorName', 'id', 'more', 'name', 'version', 'what'])
    expect(JSON.stringify(told)).not.toContain('December')
    expect(await stillWaits(s.w, s.A, 'studio.library.waits', told[0]!.said)).toBe(true)

    expect((await s.decide(id, 1, { decision: 'refuse', reason: 'The second sentence is wrong.' })).status).toBe(200)
    const [answer, ...more] = await ear.told()
    expect([answer, more]).toMatchObject([{ to: 'editor', type: 'library.decided', said: { what: 'skill', id, version: 1, decision: 'refused' } }, []])
    expect(JSON.stringify(answer)).not.toContain('sentence')
    expect(await stillWaits(s.w, s.A, 'studio.library.waits', told[0]!.said)).toBe(false)
    // a second click decides nothing and tells nobody
    await s.decide(id, 1, { decision: 'refuse', reason: 'Again.' })
    expect(await ear.who()).toEqual([])
  })

  test('that changes all day asks once a day, and again after somebody has said no', async () => {
    const { skill: { id } } = await s.taken()
    for (let version = 1; version < 10; version++) await s.wrote(id, version, { 'notes.md': `Note ${version}.\n` })
    expect(await ear.who()).toEqual(['library.waits: admin, approver, owner'])
    s.w.clock.now += DAY
    await s.wrote(id, 10, { 'notes.md': 'The next day.\n' })
    expect(await ear.told()).toHaveLength(3)
    await s.decide(id, 11, { decision: 'refuse', reason: 'No.' })
    await s.wrote(id, 11, { 'notes.md': 'Better.\n' })
    await s.wrote(id, 12, { 'notes.md': 'Even better.\n' })
    expect((await ear.who()).sort()).toEqual(['library.decided refused: editor', 'library.waits: admin, approver, owner'])
  })

  test('asks nobody who wrote in it, and tells all of them', async () => {
    const { skill: { id } } = await s.taken()
    await ear.told()
    s.w.clock.now += DAY
    await s.wrote(id, 1, { 'notes.md': 'From the admin.\n' }, {}, people.admin)
    expect(await ear.who()).toEqual(['library.waits: approver, owner'])
    await s.decide(id, 2, {}, people.owner)
    expect(await ear.who()).toEqual(['library.decided approved: admin, editor'])
    // what was approved counts no more: the editor wrote nothing in the next one
    s.w.clock.now += 61_000
    await s.wrote(id, 2, { 'notes.md': 'By the other.\n' }, {}, people.other)
    await s.decide(id, 3)
    expect(await ear.who()).toEqual(['library.waits: admin, approver, owner', 'library.decided approved: other'])
  })

  test('forty that come in with one press are one message, and so is one press that decides about all of them', async () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`skills/work-${at}/SKILL.md`, skill(`work-${at}`)]))
    s.hosts.add('github.com', 'acme/many', { LICENSE: MIT, ...files })
    const taken = await s.takeFrom('https://github.com/acme/many')
    expect(taken).toHaveLength(40)
    const told = await ear.told()
    expect(told.map(({ to, said }) => [to, said.more]).sort()).toEqual([['admin', 39], ['approver', 39], ['owner', 39]])
    expect(taken.map(({ id }) => id)).toContain(told[0]!.said.id as string)
    // the same press once more brings nothing in
    await s.takeFrom('https://github.com/acme/many')
    expect(await ear.who()).toEqual([])

    const { skills } = await s.together(told[0]!.said.id as string, people.admin)
    const body = { decision: 'approve', skills: skills.map(({ id, version, notices }) => ({ id, version, seen: [...new Set(notices.map(({ code }) => code))] })) }
    const decided = await s.w.call(people.admin, 'POST', `${s.base}/skills/decide`, body)
    expect([decided.status, decided.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    expect((await ear.told()).map(({ to, type, said }) => [to, type, said.decision, said.more])).toEqual([['editor', 'library.decided', 'approved', 39]])
  })

  test('tells also when it is a ready one, and when a newer version comes from where it was taken', async () => {
    const ready = READY_SKILLS[0]!
    const made = await s.w.call(people.editor, 'POST', `${s.base}/ready-skills/${ready.id}/take`, { version: ready.version, language: 'en' })
    expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
    expect(await ear.who()).toEqual(['library.waits: admin, approver, owner'])

    const repo = s.hosts.add('github.com', 'acme/one', { LICENSE: MIT, 'one/SKILL.md': skill('one') })
    const { skill: { id } } = await s.openFrom('https://github.com/acme/one', 'one')
    await ear.told()
    repo.git.write('main', { 'one/SKILL.md': skill('one', 'How one is done.', 'Do it better.\n') })
    await s.later(26)
    const took = await s.takeNewer(id, { choices: [] })
    expect([took.status, StudioSkill.safeParse(took.body).data?.skill.waiting]).toEqual([200, 2])
    expect(await ear.who()).toEqual(['library.waits: admin, approver, owner'])
  })

  test('the app store asks those who approve there, and nobody when whoever puts it in may do it themselves', async () => {
    const files: StudioFileInput[] = [...(await filesOfReady('leave-request'))].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) }))
    const leave = async (who: Person) => StudioProject.parse((await s.w.call(who, 'POST', `${s.base}/projects`, { title: 'Leave', files })).body).id
    const put = async (who: Person, projectId: string, entryId?: string) =>
      StudioStoreEntry.parse((await s.w.call(who, 'POST', `${s.base}/store`, { title: 'Leave of our people', description: 'Decides about a leave.', area: 'people', projectId, version: 1, ...(entryId && { entryId }) })).body)
    const projectId = await leave(people.editor)
    const { id, open } = await put(people.editor, projectId)
    const told = await ear.told()
    expect(told.map(({ to, said }) => [to, said.what, said.id, said.version, said.name]).sort()).toEqual(['admin', 'approver', 'owner'].map((to) => [to, 'app', id, open!.number, 'Leave of our people']))
    // put in once more, because something was forgotten: the same question on the same day
    s.w.clock.now += 61_000
    const again = await put(people.editor, projectId, id)
    expect([again.open!.number, await ear.who()]).toEqual([2, []])
    const say = (number: number, decision: string) => s.w.call(people.approver, 'POST', `${s.base}/store/${id}/versions/${number}/decide`, { decision, reason: 'So.' })
    expect((await say(2, 'refuse')).status).toBe(200)
    expect(await ear.who()).toEqual(['library.decided refused: editor'])
    expect(await stillWaits(s.w, s.A, 'studio.library.waits', told[0]!.said)).toBe(false)
    await put(people.editor, projectId, id)
    expect(await ear.who()).toEqual(['library.waits: admin, approver, owner'])
    expect(await stillWaits(s.w, s.A, 'studio.library.waits', told[0]!.said)).toBe(true)

    await put(people.admin, await leave(people.admin))
    expect(await ear.who()).toEqual([])
  })
})

// ── in a unit ────────────────────────────────────────────────────────────────

describe('a skill of a unit', () => {
  let s: UnitsWorld
  beforeAll(async () => {
    s = await unitsWorld('secondunit')
  }, 120_000)
  afterAll(() => s?.close(), 60_000)

  test('tells those who approve in the unit, with whoever looks after the whole Studio, and nobody beside it', async () => {
    const { owner, admin } = s.c.members.A
    const [inside, looks, outside, erik] = [await s.member('inside', 'viewer'), await s.member('looks', 'viewer'), await s.member('outside', 'viewer'), await s.member('erik', 'editor')]
    await s.w.t.admin`update memberships set studio_approver = true where org_id = ${s.A} and user_id = any(${[inside, looks, outside].map(({ userId }) => userId)}::uuid[])`
    const europe = await s.unit('Europe', null, [[erik, 'change'], [inside, 'release'], [looks, 'look']])
    const ear = ears(s.w, s.A, { owner, admin, inside, looks, outside, erik })
    await s.w.t.admin`delete from notifications where org_id = ${s.A}`
    await s.w.t.admin`delete from email_outbox where org_id = ${s.A}`
    const given = { kind: 'hand', files: [{ path: 'SKILL.md', content: LETTERS['SKILL.md'] as string }], deleted: [] }
    await s.ok(erik, 'POST', '/skills', { title: 'Refund letters', given, unitId: europe })
    expect(await ear.who()).toEqual(['library.waits: admin, inside, owner'])
    await s.ok(admin, 'POST', '/skills', { title: 'For everybody', given })
    expect(await ear.who()).toEqual(['library.waits: inside, looks, outside, owner'])
  })
})

// ── decision tables ──────────────────────────────────────────────────────────

describe('a decision table of the library', () => {
  let t: TablesWorld
  let ear: ReturnType<typeof ears>
  beforeAll(async () => {
    t = await tablesWorld('secondtable')
    await t.flag(true)
    ear = ears(t.m.w, t.m.c.orgA.id, { ...t.A, other: t.other })
  }, 120_000)
  afterAll(async () => {
    closePackageReading()
    await t?.m.w.close()
  }, 60_000)

  test('tells whoever may approve it, once a day, and its writers what became of it', async () => {
    const from = await t.project()
    const { table: { id } } = await t.create(from)
    const told = await ear.told()
    expect(told.map(({ to, said }) => [to, said.what, said.id, said.version]).sort()).toEqual([['admin', 'table', id, 1], ['owner', 'table', id, 1]])
    await t.save(from, [points(LATE_IS_15)])
    await t.write(id, from, {}, t.other)
    expect(await ear.who()).toEqual([])
    await t.decide(id, 2)
    expect(await ear.who()).toEqual(['library.decided approved: editor, other'])
    expect(await stillWaits(t.m.w, t.m.c.orgA.id, 'studio.library.waits', told[0]!.said)).toBe(false)
    await t.save(from, [{ path: FILE, content: (await t.file(from)).replace('points: 15', 'points: 20') }])
    await t.write(id, from)
    expect(await ear.who()).toEqual(['library.waits: admin, owner'])
  })
})

// ── inside a project ─────────────────────────────────────────────────────────

describe('a judge that is a program', () => {
  const BILLS = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1/bills')
  const bills = (): StudioFileInput[] =>
    readdirSync(BILLS, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name))
      .map((path) => ({ path: path.slice(BILLS.length + 1).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') }))
  let j: JudgesWorld
  beforeAll(async () => {
    j = await judgesWorld('secondjudge')
  }, 120_000)
  afterAll(async () => {
    closePackageReading()
    await j?.m.w.close()
  }, 60_000)

  test('tells those who see the project and may approve it, and its writer with a project that they see', async () => {
    const { owner, admin, editor, viewer } = j.A
    const [w, org] = [j.m.w, j.m.c.orgA.id]
    const ear = ears(w, org, { owner, admin, editor, viewer })
    const project = await j.project(bills())
    const propose = async (was: number | null) => StudioJudge.parse(await j.ok(editor, 'POST', `/projects/${project}/judges/propose`, { name: 'sums', base: (await j.files(project)).version, was, note: 'It adds the lines.' }))
    const { judge: { id } } = await propose(null)
    const told = await ear.told()
    expect(told.map(({ to, type }) => [to, type]).sort()).toEqual([['admin', 'proposal.waits'], ['owner', 'proposal.waits']])
    expect(told[0]!.said).toEqual({ projectId: project, name: expect.any(String), what: 'judge', at: 'sums', title: 'Sums are right', actorName: expect.any(String) })
    expect(await stillWaits(w, org, 'studio.proposal.waits', told[0]!.said)).toBe(true)
    w.clock.now += 61_000
    await j.ok(admin, 'POST', `/judges/${id}/versions/1/decide`, { decision: 'refuse', reason: 'Line 3 is wrong.' })
    expect(await ear.told()).toEqual([{ to: 'editor', type: 'proposal.decided', said: { ...told[0]!.said, actorName: expect.any(String), decision: 'refused' } }])
    expect(await stillWaits(w, org, 'studio.proposal.waits', told[0]!.said)).toBe(false)
  })
})

describe('cases of real runs', () => {
  let s: SetsWorld
  beforeAll(async () => {
    s = await setsWorld('secondset')
  }, 120_000)
  afterAll(() => s?.s.close(), 60_000)

  test('tell those who may accept them and see the project, and whoever proposed them', async () => {
    const A = s.s.A
    const ear = ears(s.s.w, A, { olivia: s.olivia, adam: s.adam, eddie: s.eddie, vera: s.vera })
    const { project, set } = await s.withSet()
    await s.ask(project, set, 'rows')
    const told = await ear.told()
    expect(told.map(({ to, type }) => [to, type]).sort()).toEqual([['adam', 'proposal.waits'], ['olivia', 'proposal.waits']])
    expect(told[0]!.said).toMatchObject({ projectId: project, what: 'set', at: set, title: expect.any(String) })
    expect(await stillWaits(s.s.w, A, 'studio.proposal.waits', told[0]!.said)).toBe(true)
    // taken back and proposed again: the same question on the same day
    s.s.w.clock.now += 1_000
    expect((await s.tests(project, `/sets/${set}/change`, 'DELETE')).status).toBe(200)
    expect(await stillWaits(s.s.w, A, 'studio.proposal.waits', told[0]!.said)).toBe(false)
    await s.ask(project, set, 'rows')
    expect(await ear.who()).toEqual([])
    expect((await s.tests(project, `/sets/${set}/change/decline`, 'POST', {}, s.adam)).status).toBe(200)
    expect(await ear.who()).toEqual(['proposal.decided refused: eddie'])
    s.s.w.clock.now += 1_000
    await s.ask(project, set, 'rows')
    await s.accept(project, set)
    expect(await ear.who()).toEqual(['proposal.waits: adam, olivia', 'proposal.decided approved: eddie'])
  })
})
