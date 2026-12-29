/**
 * What is left of projects for other organisations when somebody asks for their data or leaves (LIB-4), what the units of an organisation have to do with them, and how long a store with a thousand of
 * them takes. Run by `bun run test:platform studio/given` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_GIVEN_LIMITS as L } from '@nexgile/platform-client'
import { addMember, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { forgetWriter, studioPersonalPart } from '../../privacy.ts'
import { ABOUT, document, filesWith, type GivenWorld, givenWorld, reasonOf, RULES } from './given-world.ts'

setDefaultTimeout(180_000)

let s: GivenWorld
beforeAll(async () => void (s = await givenWorld('given-people')))
beforeEach(() => s.clear())
afterAll(() => s?.close())

const mineOf = async (person: Person): Promise<Array<Record<string, unknown>>> => {
  const parts: Record<string, unknown> = {}
  await studioPersonalPart({ db: s.w.t.db, userId: person.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: () => {} } as unknown as ExportPartContext)
  return parts['studio-given.json'] as Array<Record<string, unknown>>
}

describe('when somebody asks for their data', () => {
  test('a person gets what they allowed, sent, took back and reported, with their words, and nothing that somebody else did', async () => {
    const { owner, admin, editor } = s.c.members.A
    await s.allow()
    const { entry } = await s.inStore(await filesWith())
    const { id } = await s.sent({ entryId: entry.id, note: 'The first one.' })
    await s.decide(id, 1)
    const [reported] = [(await s.w.call(s.c.members.B.viewer, 'POST', `${s.studio(s.B)}/given/${id}/reports`, { number: 1, kind: 'wrong', words: 'It adds up wrong.' })).body as { id: string }]
    await s.w.call(s.checker, 'POST', `/api/v1/me/given/reports/${reported!.id}/answer`, { words: 'We told them.' })
    await s.takeBack(id, { reason: 'It is old.' })
    const at = new Date(s.w.clock.now).toISOString()
    const none = { orgId: s.A, givenId: null, number: null, title: null, at, kind: null, words: null, answer: null }
    expect(await mineOf(owner)).toEqual([{ ...none, step: 'allowed' }])
    expect(await mineOf(admin)).toEqual([
      { ...none, step: 'sent', givenId: id, number: 1, title: ABOUT.title, words: 'The first one.' },
      { ...none, step: 'taken_back', givenId: id, words: 'It is old.' },
    ])
    expect(await mineOf(s.c.members.B.viewer)).toEqual([{ orgId: s.B, givenId: id, number: 1, title: ABOUT.title, step: 'reported', at, kind: 'wrong', words: 'It adds up wrong.', answer: 'We told them.' }])
    expect(await mineOf(editor)).toEqual([])
    // who checks does it for Nexgile: it stands in the record of the organisation, and is nothing of theirs
    expect(await mineOf(s.checker)).toEqual([])
  })

  test("the export of the organisation holds every row once, and never who at Nexgile decided, ended or answered", async () => {
    const first = await s.given()
    const second = await s.given()
    await s.sent({ entryId: first.entry.id, number: await s.nextInStore(first, [{ path: RULES, content: document('A new rule.')() }]) })
    await s.w.call(s.checker, 'POST', `/api/v1/me/given/${second.id}/take-down`, { reason: 'A name stands in it.' })
    for (const words of ['One.', 'Two.']) await s.w.call(s.c.members.A.viewer, 'POST', `${s.studio(s.A)}/given/${first.id}/reports`, { number: 1, kind: 'other', words })
    for (const { id } of (await s.one(first.id, s.c.members.A.viewer, s.A)).reported) await s.w.call(s.checker, 'POST', `/api/v1/me/given/reports/${id}/answer`, { words: 'Thank you.' })
    let all = ''
    for (const [table, rows] of Object.entries({ studio_giving: 1, studio_given_projects: 2, studio_given_versions: 3, studio_given_reports: 2 })) {
      const file = STUDIO_TABLE_FILES[table]!
      const seen: Array<Record<string, unknown>> = []
      for (let after: Record<string, unknown> | null = null; ;) {
        const page = await s.w.t.db.withOrg(s.A, (tx) => file.page(tx, after, 1), { userId: s.c.members.A.owner.userId })
        if (page.length === 0) break
        expect(Object.keys(page[0]!).sort()).toEqual([...file.columns].sort())
        seen.push(...page)
        after = page.at(-1)!
      }
      expect([table, seen.length, new Set(seen.map((row) => JSON.stringify(row))).size]).toEqual([table, rows, rows])
      all += JSON.stringify(seen)
    }
    expect(all).toContain('A name stands in it.')
    expect(all).not.toContain(s.checker.userId)
  })
})

describe('when somebody leaves', () => {
  test('the account of whoever wrote in it goes: the version stays, and nobody is named', async () => {
    const leaver = await s.w.signIn(uniqueEmail('given-writer'))
    await addMember(s.w, s.A, leaver, 'admin')
    await s.allow()
    const { entry } = await s.inStore(await filesWith())
    await s.w.t.admin`update studio_store_versions set written_by = array[${leaver.userId}::uuid] where entry_id = ${entry.id}`
    const { id } = await s.sent({ entryId: entry.id }, leaver)
    await forgetWriter(s.w.t.db, leaver.userId)
    await s.w.t.admin`delete from users where id = ${leaver.userId}`
    expect((await s.w.t.admin`select to_jsonb(written_by) as by, sent_by from studio_given_versions where given_id = ${id}`)[0]).toEqual({ by: [], sent_by: null })
    expect((await s.decide(id, 1)).status).toBe(200)
    expect((await s.list()).projects).toHaveLength(1)
  })

  test('somebody at Nexgile who checked it is gone: what they decided stays, and nobody else can read it any more by their name', async () => {
    const gone = await s.given()
    await s.w.t.admin`update studio_given_versions set decided_by = null where given_id = ${gone.id}`
    expect((await s.one(gone.id)).project.number).toBe(1)
    expect((await s.checks('there')).projects.map(({ id }) => id)).toEqual([gone.id])
  })
})

describe('units of an organisation (ORG-3)', () => {
  /** Puts the entry into a unit in which the editor may release, and the viewer has no place. */
  const intoUnit = async (entryId: string, may: 'release' | 'change' | null): Promise<void> => {
    const { admin } = s.w.t
    const [unit, other] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    for (const [id, name] of [[unit, `Americas ${unit.slice(-6)}`], [other, `Europe ${other.slice(-6)}`]] as const) await admin`insert into org_units (id, org_id, path, name) values (${id}, ${s.A}, array[${id}::uuid], ${name})`
    await admin`update studio_store_entries set unit_id = ${unit} where id = ${entryId}`
    const { editor, viewer } = s.c.members.A
    await admin`insert into org_unit_people (id, org_id, unit_id, user_id, may) values (${Bun.randomUUIDv7()}, ${s.A}, ${other}, ${viewer.userId}, 'manage')`
    await admin`insert into org_unit_people (id, org_id, unit_id, user_id, may) values (${Bun.randomUUIDv7()}, ${s.A}, ${may ? unit : other}, ${editor.userId}, ${may ?? 'manage'})`
    await admin`update memberships set studio_approver = true where org_id = ${s.A} and user_id = ${editor.userId}`
  }
  const away = async () => {
    const { admin } = s.w.t
    await admin`update studio_store_entries set unit_id = null where org_id = ${s.A}`
    await admin`delete from org_units where org_id = ${s.A}`
    await admin`update memberships set studio_approver = false where org_id = ${s.A}`
  }

  test('whoever has no place in the unit does not see that one of its projects goes out, and does not send it', async () => {
    try {
      await s.allow()
      const { entry } = await s.inStore(await filesWith())
      const { id } = await s.sent({ entryId: entry.id })
      await intoUnit(entry.id, null)
      const { editor, viewer } = s.c.members.A
      for (const who of [editor, viewer]) expect((await s.giving(who)).projects).toEqual([])
      expect((await s.giving()).projects.map((one) => one.id)).toEqual([id])
      expect(reasonOf(await s.send({ entryId: entry.id }, editor))).toEqual([404, 'not_found'])
      expect(reasonOf(await s.takeBack(id, {}, editor))).toEqual([404, 'not_found'])
      // what everybody in the world sees, they see too
      await s.decide(id, 1)
      expect((await s.list('', viewer, s.A)).projects.map((one) => one.id)).toEqual([id])
    } finally {
      await away()
    }
  })

  test('in the unit it takes the right to release', async () => {
    try {
      await s.allow()
      const { entry } = await s.inStore(await filesWith())
      const { editor } = s.c.members.A
      await intoUnit(entry.id, 'change')
      const no = await s.send({ entryId: entry.id }, editor)
      expect([no.status, (no.body as { error: { details: { reason: string } } }).error.details.reason]).toEqual([403, 'unit_right'])
      await s.w.t.admin`update org_unit_people set may = 'release' where user_id = ${editor.userId}`
      const { id } = await s.sent({ entryId: entry.id }, editor)
      await s.w.t.admin`update org_unit_people set may = 'change' where user_id = ${editor.userId}`
      expect((await s.takeBack(id, { number: 1 }, editor)).status).toBe(403)
      await s.w.t.admin`update org_unit_people set may = 'release' where user_id = ${editor.userId}`
      expect((await s.takeBack(id, { number: 1 }, editor)).status).toBe(200)
    } finally {
      await away()
    }
  })
})

test('a store with a thousand projects of others: each part, a search and a filter within a second for 95 of 100', async () => {
  const { id } = await s.given()
  await s.w.t.admin`
    with n as (select i, gen_random_uuid() as id from generate_series(1, 999) i), p as (insert into studio_given_projects (id, org_id, last_number, created_at) select id, ${s.A}, 1, now() from n)
    insert into studio_given_versions (org_id, given_id, number, state, title, description, area, licence, store_number, files, file_count, size_bytes, digest, summary, notes, sent_at, decided_at)
      select v.org_id, n.id, 1, v.state, 'Project ' || n.i, repeat('It reads a letter and says what is missing in it. ', 20), case when n.i % 2 = 0 then 'finance' else 'legal' end, v.licence, 1, v.files, v.file_count, v.size_bytes,
        v.digest, v.summary, v.notes, v.sent_at, ${new Date(s.w.clock.now)}::timestamptz - (n.i || ' minutes')::interval
      from n cross join studio_given_versions v where v.given_id = ${id}`
  const took: number[] = []
  for (let round = 0; round < 10; round++) {
    s.w.clock.now += 61_000
    for (const query of ['', '?after=960', `?find=${encodeURIComponent('letter missing')}`, '?find=lettr', '?area=finance&alone=true', '?industry=bank']) {
      const at = performance.now()
      const list = await s.list(query)
      took.push(performance.now() - at)
      expect(list.all).toBe(1_000)
      expect(list.projects.length).toBeLessThanOrEqual(L.page)
    }
  }
  const p95 = took.toSorted((a, b) => a - b)[Math.ceil(took.length * 0.95) - 1]!
  console.info(`1,000 given projects: p95 ${Math.round(p95)} ms of ${took.length} requests`)
  expect(p95).toBeLessThan(1_000)
})
