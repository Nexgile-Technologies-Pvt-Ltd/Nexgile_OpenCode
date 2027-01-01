/**
 * SRC-7 (#910): what the rules for groups, companies and links make of what is stored, against PostgreSQL
 * (../readers/reading.ts, ../readers/closed.ts, migration `knowledge_reader_rules`):
 *
 * - Groups in groups down to the tenth level, a ring of them, and one with more than 50,000 people.
 * - Why nobody reads a file, for each reason, and the numbers and the list that who manages connections gets.
 * - What is open to everybody at the source is read by whoever sees the project, and by nobody else.
 *
 * ../connectors/reader-rules.test.ts tries each kind of permission at the made-up systems, and
 * ./knowledge-source-readers-http.integration.ts goes from them to a person. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KnowledgeUnreadFiles } from '@nexgile/platform-client'
import { addMember, uniqueEmail } from '../../../test/helpers/two-orgs.ts'
import { GROUP_LEVELS_MAX, GROUP_PEOPLE_MAX } from '../connectors/reader-rules.ts'
import { COMPANY, EVERYONE, type FileReaders, type SourceGroup, type SourcePrincipal } from '../connectors/readers.ts'
import { countMembers, storeMembers, storePrincipals } from '../readers/store.ts'
import { app, closed, copied, doc, finds, later, listed, m, newSourceSystem, only, opens, org, reads, says, team, them } from './source-readers-world.ts'
import { A, B, connected, connection, log, openSyncWorld, P, project, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(async () => {
  await openSyncWorld('reader-rules')
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(() => newSourceSystem())

const somebody = (n: number): SourcePrincipal => ({ kind: 'person', externalId: `s-${n}`, address: `s-${n}@fabrikam.example.test`, signIn: null })
const manyFrom = (from: number, count: number) => Array.from({ length: count }, (_, i) => somebody(from + i))
/** Groups in each other, `levels` of them, with these people in the innermost; the outermost of them. */
function nested(name: string, levels: number, ...people: SourcePrincipal[]): SourceGroup {
  for (let i = 1; i <= levels; i++) m.groups.set(`${name}-${i}`, i === levels ? people : [team(`${name}-${i + 1}`)])
  return team(`${name}-1`) as SourceGroup
}
/** The daily reading, a day later. */
async function nextDay(sourceId: string): Promise<void> {
  await later(sourceId, 24 * 60)
  expect(await reads()).toContain('done')
}
const unread = async (person = P.admin, orgId = A) => app.call(person, 'GET', `${org(orgId)}/knowledge-unread-files`)
const unreadOf = async () => {
  const res = await unread()
  expect(res.status).toBe(200)
  return KnowledgeUnreadFiles.parse(res.body)
}

// ── groups in groups ─────────────────────────────────────────────────────────

describe('groups in groups', () => {
  test('a person in a group of a group of a group reads the file; once they left the innermost one they do not', async () => {
    m.put(doc('pay'))
    says({ pay: only(nested('hr', 3, them('viewer')), them('editor')) })
    const { sourceId, ids } = await copied()
    expect((await finds(P.viewer)).names).toEqual(['pay.md'])
    expect(await opens(P.viewer, ids.pay!)).toBe(200)
    m.groups.set('hr-3', [])
    await later(sourceId, 61)
    expect((await finds(P.viewer)).names).toEqual([])
    expect(await opens(P.viewer, ids.pay!)).toBe(404)
    expect((await finds(P.editor)).names).toEqual(['pay.md'])
    // and back again, by the daily reading
    m.groups.set('hr-3', [them('viewer')])
    await nextDay(sourceId)
    expect((await finds(P.viewer)).names).toEqual(['pay.md'])
  })

  test(`${GROUP_LEVELS_MAX} levels count, one more closes the file, whoever else may read it`, async () => {
    m.put(doc('deep'), doc('deeper'))
    says({ deep: only(nested('ten', GROUP_LEVELS_MAX, them('viewer'))), deeper: only(nested('eleven', GROUP_LEVELS_MAX + 1, them('viewer')), them('editor')) })
    const { sourceId } = await copied()
    expect((await finds(P.viewer)).names).toEqual(['deep.md'])
    expect((await finds(P.editor)).names).toEqual([])
    expect(await closed(sourceId)).toEqual({ 'deeper.md': 'group_levels' })
    // no level below the last one that counts was asked for
    m.forget()
    await nextDay(sourceId)
    expect(m.calls.filter((c) => c.startsWith('group eleven')).length).toBe(GROUP_LEVELS_MAX)
    // somebody took one level out
    m.groups.set('eleven-1', [team('eleven-3')])
    await nextDay(sourceId)
    expect((await finds(P.editor)).names).toEqual(['deeper.md'])
    expect((await finds(P.viewer)).names).toEqual(['deep.md', 'deeper.md'])
    expect(await closed(sourceId)).toEqual({})
  })

  test('a ring of groups ends and closes the file, also a group that is in itself, and the other files stay open', async () => {
    m.put(doc('ring'), doc('self'), doc('plan'))
    m.groups.set('a', [team('b'), them('viewer')]).set('b', [team('c')]).set('c', [team('a'), them('editor')]).set('own', [team('own'), them('viewer')]).set('fine', [them('viewer')])
    says({ ring: only(team('a')), self: only(team('own'), them('editor')), plan: only(team('fine')) })
    const { sourceId } = await copied()
    expect(await closed(sourceId)).toEqual({ 'ring.md': 'group_levels', 'self.md': 'group_levels' })
    expect((await finds(P.viewer)).names).toEqual(['plan.md'])
    // each group was read once
    m.forget()
    await nextDay(sourceId)
    expect(m.calls.filter((c) => c.startsWith('group ')).sort()).toEqual(['group a', 'group b', 'group c', 'group fine', 'group own'])
    m.groups.set('c', [them('editor')])
    await nextDay(sourceId)
    expect(await closed(sourceId)).toEqual({ 'self.md': 'group_levels' })
    expect((await finds(P.editor)).names).toEqual(['ring.md'])
  })

  test('groups that were read for two files at different times are judged by all that is stored of them', async () => {
    m.put(doc('one'))
    const inner = nested('inner', 6, them('viewer'))
    says({ one: only(inner), two: only(team('outer')) })
    const { sourceId } = await copied()
    // the groups of the first are known when the second comes: eleven levels, of which its reading sees five
    for (let i = 1; i <= 5; i++) m.groups.set(i === 1 ? 'outer' : `outer-${i}`, [i === 5 ? inner : team(`outer-${i + 1}`)])
    m.put(doc('two'))
    await copied(sourceId)
    expect(await closed(sourceId)).toEqual({ 'two.md': 'group_levels' })
    expect((await finds(P.viewer)).names).toEqual(['one.md'])
  })
})

// ── how many ─────────────────────────────────────────────────────────────────

describe('how many people', () => {
  test(`a group with ${GROUP_PEOPLE_MAX.toLocaleString('en')} people lets them in; with one more the file is closed; who is in two groups counts once`, async () => {
    m.put(doc('large'), doc('larger'), doc('twice'), doc('plan'))
    m.groups
      .set('large', [them('viewer'), ...manyFrom(0, GROUP_PEOPLE_MAX - 1)])
      // 25,001 in one, 25,000 in the other: in no single group are too many
      .set('larger', [team('half-1'), team('half-2')])
      .set('half-1', manyFrom(0, 25_001))
      .set('half-2', [them('viewer'), ...manyFrom(30_000, 24_999)])
      .set('twice', [team('half-1'), team('again')])
      .set('again', [them('viewer'), ...manyFrom(0, 25_001)])
    says({ large: only(team('large')), larger: only(team('larger'), them('editor')), twice: only(team('twice')), plan: only(them('editor')) })
    const { sourceId } = await copied()
    expect(await closed(sourceId)).toEqual({ 'larger.md': 'group_too_large' })
    expect((await finds(P.viewer)).names).toEqual(['large.md', 'twice.md'])
    expect((await finds(P.editor)).names).toEqual(['plan.md'])
    // a check before an answer reads one of these files again, and is done in time
    await later(sourceId, 61)
    const began = performance.now()
    expect((await finds(P.editor)).names).toEqual(['plan.md'])
    expect(performance.now() - began).toBeLessThan(2_500)
  }, 180_000)

  /** How long the first large group takes on a connection that has only seen small ones. */
  const firstLargeGroup = async (sourceId: string): Promise<number> => {
    const took = await w.t.db.withOrg(A, async (tx) => {
      const store = async (group: string, people: SourcePrincipal[]) => {
        const ids = await storePrincipals(tx, sourceId, [team(group), ...people])
        await storeMembers(tx, ids.get(group)!, people.map((p) => ids.get(p.externalId)!), new Date(w.clock.now))
        await countMembers(tx, people.length)
      }
      await store('first', manyFrom(0, 40))
      const began = performance.now()
      await store('second', manyFrom(100, GROUP_PEOPLE_MAX))
      return performance.now() - began
    })
    const [stored] = (await w.t.admin`select count(*)::int as people from knowledge_principal_members m join knowledge_principals g on g.org_id = m.org_id and g.id = m.group_id where g.source_id = ${sourceId} and g.external_id = 'second'`) as Array<{ people: number }>
    expect(stored!.people).toBe(GROUP_PEOPLE_MAX)
    return took
  }
  const withFew = async (): Promise<string> => {
    m.put(doc('pay'))
    says({ pay: only(them('editor')) })
    const { sourceId } = await copied()
    await w.t.db.withOrg(A, (tx) => storePrincipals(tx, sourceId, [team('first'), team('second'), ...manyFrom(0, 40)]))
    // the table as small as its rows are, whatever the tests before this one left in it
    await w.t.admin`vacuum (full, analyze) knowledge_principals`
    return sourceId
  }

  test('the first large group of an organisation is stored at once, also by a connection that has only seen small ones', async () => {
    expect(await firstLargeGroup(await withFew())).toBeLessThan(12_000)
  })

  test('the first large group is stored at once also when PostgreSQL counted the table while others were on their way into it', async () => {
    const sourceId = await withFew()
    await w.t.admin`delete from knowledge_principals where source_id = ${sourceId}`
    const other = await w.t.admin.reserve()
    try {
      await other`begin`
      await other`insert into knowledge_principals (id, org_id, source_id, external_id, kind) select gen_random_uuid(), ${A}, ${sourceId}, 'on-the-way-' || n, 'person' from generate_series(1, ${GROUP_PEOPLE_MAX}::int) n`
      // what is not committed is not counted: nobody is in hundreds of pages
      await w.t.admin`analyze knowledge_principals`
    } finally {
      await other`rollback`
      other.release()
    }
    expect(await firstLargeGroup(sourceId)).toBeLessThan(12_000)
  })

  test('a group of which the source tells more than that is not stored, and closes the file', async () => {
    m.put(doc('pay'))
    m.problems.set('all', 'group_too_large')
    says({ pay: only(team('all'), them('editor')) })
    const { sourceId } = await copied()
    expect(await closed(sourceId)).toEqual({ 'pay.md': 'group_too_large' })
    expect((await finds(P.editor)).names).toEqual([])
    m.problems.clear()
    m.groups.set('all', [them('viewer')])
    await nextDay(sourceId)
    expect([(await finds(P.editor)).names, (await finds(P.viewer)).names]).toEqual([['pay.md'], ['pay.md']])
  })
})

// ── why nobody reads a file ──────────────────────────────────────────────────

describe('why nobody reads a file', () => {
  const anyone = (...readers: SourcePrincipal[]): FileReaders => ({ layers: [readers], anyoneLink: true })

  test('each reason, and what of it still lets the other readers in', async () => {
    m.groups.set('empty', []).set('outer', [team('empty')])
    m.problems.set('hidden', 'unread').set('strange', 'unknown_kind').set(COMPANY.externalId, 'unread')
    const said: Record<string, FileReaders> = {
      link: anyone(), 'link-empty': anyone(team('empty')), nobody: only(), 'empty-groups': only(team('outer')), 'no-layer': { layers: [] },
      hidden: only(team('hidden'), team('empty')), company: only(COMPANY, team('hidden')), strange: only(team('strange'), them('editor')),
      right: { reason: 'no_right' }, kind: { reason: 'unknown_kind' },
      'one-layer': { layers: [[them('editor')], [team('hidden')]] },
      // these have a reader all the same
      'link-ed': anyone(them('editor')), 'hidden-ed': only(team('hidden'), them('editor')), 'company-ed': only(COMPANY, them('editor')),
    }
    m.put(...Object.keys(said).map((id) => doc(id)))
    says(said)
    const { sourceId } = await copied()
    expect(await closed(sourceId)).toEqual({
      'link.md': 'only_anyone_link', 'link-empty.md': 'only_anyone_link', 'nobody.md': 'nobody_named', 'empty-groups.md': 'nobody_named', 'no-layer.md': 'nobody_named',
      'hidden.md': 'groups_unread', 'company.md': 'company_unread', 'strange.md': 'unknown_kind', 'right.md': 'no_right', 'kind.md': 'unknown_kind', 'one-layer.md': 'groups_unread',
    })
    expect((await finds(P.editor)).names).toEqual(['company-ed.md', 'hidden-ed.md', 'link-ed.md'])
    expect((await finds(P.viewer)).names).toEqual([])

    const page = await unreadOf()
    expect(page).toMatchObject({ files: 11, sourceCount: 1, sources: [{ id: sourceId, project: { id: project, key: 'SYN', name: 'Sync' }, files: 11 }] })
    expect(page.sources[0]!.reasons).toEqual([
      { reason: 'nobody_named', files: 3 }, { reason: 'groups_unread', files: 2 }, { reason: 'only_anyone_link', files: 2 }, { reason: 'unknown_kind', files: 2 }, { reason: 'company_unread', files: 1 }, { reason: 'no_right', files: 1 },
    ])
    // the list of one reason, in parts
    const list = async (query: string) => (await app.call(P.admin, 'GET', `${org()}/knowledge-sources/${sourceId}/closed-files?${query}`)).body as { items: Array<{ name: string; reason: string }>; nextCursor: string | null }
    const first = await list('reason=nobody_named&limit=2')
    const rest = await list(`reason=nobody_named&limit=2&cursor=${first.nextCursor}`)
    expect([...first.items, ...rest.items].map((f) => f.name).sort()).toEqual(['empty-groups.md', 'no-layer.md', 'nobody.md'])
    expect([first.items.length, rest.nextCursor]).toEqual([2, null])
    expect((await list('reason=not_there')).items).toEqual([])
    // the file is counted, and the log says which kind has no rule, and nothing of whom it was for
    const warned = log.entries().filter((r) => r.event === 'knowledge.permission_kind_unknown' && r.source_id === sourceId)
    expect(warned.length).toBeGreaterThan(0)
    expect(warned[0]).toMatchObject({ level: 'warn', org_id: A, kinds: ['member of strange'] })
  })

  test('a source that says a group may not be read any more: who came in by it does not, and comes back when it may', async () => {
    m.put(doc('pay'))
    m.groups.set('hr', [them('viewer')])
    says({ pay: only(team('hr')) })
    const { sourceId } = await copied()
    expect((await finds(P.viewer)).names).toEqual(['pay.md'])
    m.problems.set('hr', 'unread')
    await nextDay(sourceId)
    expect((await finds(P.viewer)).names).toEqual([])
    expect(await closed(sourceId)).toEqual({ 'pay.md': 'groups_unread' })
    m.problems.clear()
    await nextDay(sourceId)
    expect((await finds(P.viewer)).names).toEqual(['pay.md'])
    expect(await closed(sourceId)).toEqual({})
  })

  test('readers of whom none is here: told as that, and open the moment one of them comes or confirms the address', async () => {
    m.put(doc('pay'), doc('board'), doc('plan'))
    const pat = await w.signIn(uniqueEmail('pat'))
    const them2: SourcePrincipal = { kind: 'person', externalId: 'u-pat', address: pat.email, signIn: null }
    m.groups.set('board', [them2])
    says({ pay: only(them2), board: { layers: [[team('board')], [them2, them('editor')]] }, plan: only(them('editor')) })
    const { sourceId } = await copied()
    expect(await closed(sourceId)).toEqual({ 'pay.md': 'nobody_here', 'board.md': 'nobody_here' })
    const source = async () => (await app.call(P.admin, 'GET', `${org()}/spec-projects/${project}/knowledge-sources`)).body.sources.find((s: { id: string }) => s.id === sourceId).readers
    expect((await source()).all).toEqual({ files: 3, closed: 2 })
    await addMember(w, A, pat, 'viewer')
    expect(await closed(sourceId)).toEqual({})
    expect(await unreadOf()).toEqual({ files: 0, sourceCount: 0, sources: [] })
    await w.t.admin`update users set email_verified = false where id = ${pat.userId}`
    expect(Object.values(await closed(sourceId))).toEqual(['nobody_here', 'nobody_here'])
    await w.t.admin`update users set email_verified = true, disabled_at = now() where id = ${pat.userId}`
    expect(Object.values(await closed(sourceId))).toEqual(['nobody_here', 'nobody_here'])
    await w.t.admin`update users set disabled_at = null where id = ${pat.userId}`
    expect(await closed(sourceId)).toEqual({})
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${pat.userId}`
    expect((await source()).all).toEqual({ files: 3, closed: 2 })
  })

  test('people an Admin chose who all left: another reason, with another way out', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('editor')) })
    const { sourceId } = await copied()
    const pat = await w.signIn(uniqueEmail('pat2'))
    await addMember(w, A, pat, 'viewer')
    expect((await app.call(P.admin, 'PUT', `${org()}/knowledge-sources/${sourceId}/readers`, { rule: 'people', people: [pat.userId] })).status).toBe(200)
    expect(await closed(sourceId)).toEqual({})
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${pat.userId}`
    expect(await closed(sourceId)).toEqual({ 'pay.md': 'nobody_chosen' })
    expect((await unreadOf()).sources[0]!.reasons).toEqual([{ reason: 'nobody_chosen', files: 1 }])
  })
})

// ── the page of the organisation ─────────────────────────────────────────────

describe('files nobody can read, of the whole organisation', () => {
  test('only who manages connections sees them, each organisation its own; no file is named', async () => {
    m.put(doc('secret plan'))
    says({ 'secret plan': only() })
    const { sourceId, name } = await copied()
    const [owner, admin, editor, viewer, other, without] = [await unread(P.owner), await unread(P.admin), await unread(P.editor), await unread(P.viewer), await unread(P.outsider), await unread(P.admin, B)]
    expect([owner, admin, editor, viewer, other, without].map((r) => r.status)).toEqual([200, 200, 403, 403, 404, 404])
    expect(admin.body.sources).toMatchObject([{ id: sourceId, name }])
    expect(admin.text).not.toContain('secret plan')
    expect((await unread(P.outsider, B)).body).toEqual({ files: 0, sourceCount: 0, sources: [] })
  })

  test('sources by how many files, those of the organisation without a project; not what a script pushed, what everyone reads, what is deleted, or a project in the archive', async () => {
    m.put(doc('one'), doc('two'), doc('three'))
    says({ one: only(), two: only(), three: only(them('editor')) })
    const { sourceId: small, ids } = await copied()
    await w.t.admin`update knowledge_files set status = 'deleted', name = 'deleted' where id = ${ids.one!}`
    says({ one: { reason: 'no_right' }, two: only(), three: only() })
    const { sourceId: large } = await copied(await connected({ readersRule: 'source', connectionId: await connection(), projectId: null, name: 'Company' }))
    const everyone = await connected({ readersRule: 'everyone', connectionId: await connection(), name: 'Everyone' })
    await copied(everyone)
    expect(await unreadOf()).toEqual({
      files: 4, sourceCount: 2,
      sources: [
        { id: large, name: 'Company', kind: 'memory', project: null, files: 3, reasons: [{ reason: 'nobody_named', files: 2 }, { reason: 'no_right', files: 1 }] },
        { id: small, name: expect.any(String), kind: 'memory', project: { id: project, key: 'SYN', name: 'Sync' }, files: 1, reasons: [{ reason: 'nobody_named', files: 1 }] },
      ],
    })
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    try {
      expect((await unreadOf()).sources.map((s) => s.id)).toEqual([large])
    } finally {
      await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    }
  })

  test('more than 100 sources: the first 100, and how many there are', async () => {
    m.put(doc('one'))
    says({ one: only() })
    const { ids } = await copied()
    await w.t.admin`
      with made as (
        insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule, connection_id) select gen_random_uuid(), ${A}, ${project}, 'memory', 'Library no. ' || i, 'source', s.connection_id
        from generate_series(1, 104) i, knowledge_files f join knowledge_sources s on s.id = f.source_id where f.id = ${ids.one!} returning id, name
      )
      insert into knowledge_files (id, org_id, project_id, source_id, external_id, name, kind, status, access_state, access_reason, created_by)
      select gen_random_uuid(), ${A}, ${project}, m.id, m.name, m.name, 'file', 'failed', 'unknown', 'no_right', ${P.owner.userId} from made m`
    const page = await unreadOf()
    expect([page.files, page.sourceCount, page.sources.length]).toEqual([105, 105, 100])
  })
})

// ── everyone, and the company ────────────────────────────────────────────────

describe('what is open to everybody or to the company at the source', () => {
  test('everybody: whoever sees the project, by its own role, and nobody of another organisation; with a restriction above, only who is in it', async () => {
    m.put(doc('open'), doc('half'))
    says({ open: only(EVERYONE), half: { layers: [[EVERYONE], [them('editor')]] } })
    const { sourceId, ids } = await copied()
    expect((await finds(P.editor)).names).toEqual(['half.md', 'open.md'])
    expect((await finds(P.viewer)).names).toEqual(['open.md'])
    expect(await listed(P.viewer)).toEqual(['open.md'])
    expect((await finds(P.owner)).names).toEqual(['open.md'])
    // a member of the organisation who does not see this private project
    const pat = await w.signIn(uniqueEmail('pat3'))
    await addMember(w, A, pat, 'viewer')
    expect([await opens(pat, ids.open!), await opens(P.outsider, ids.open!)]).toEqual([404, 404])
    expect(await closed(sourceId)).toEqual({})
    const source = (await app.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/knowledge-sources`)).body.sources.find((s: { id: string }) => s.id === sourceId)
    // nobody has to check their address for a source that lets everybody in
    expect(source.readers.you).toBe('known')
    // it was closed there, and a day later nothing remembers that it was open
    says({ open: only(them('viewer')), half: { layers: [[EVERYONE], [them('editor')]] } })
    await later(sourceId, 61)
    expect([(await finds(P.owner)).names, (await finds(P.viewer)).names]).toEqual([[], ['open.md']])
  })

  test('the company: its members who are here, read once, and the switch says at each reading whether that counts', async () => {
    m.put(doc('news'), doc('menu'))
    m.groups.set(COMPANY.externalId, [them('editor'), them('viewer')])
    const seen: boolean[] = []
    m.who = (_file, _signal, wide) => {
      seen.push(wide)
      return only(...(wide ? [COMPANY] : []))
    }
    const { useCompanyReadersSwitch } = await import('../readers/switch.ts')
    const { sourceId } = await copied()
    expect((await finds(P.viewer)).names).toEqual(['menu.md', 'news.md'])
    expect((await finds(P.owner)).names).toEqual([])
    let asked: string[] = []
    useCompanyReadersSwitch((orgId) => (asked.push(orgId), false))
    try {
      m.forget()
      await nextDay(sourceId)
      expect((await finds(P.viewer)).names).toEqual([])
      expect(await closed(sourceId)).toEqual({ 'menu.md': 'nobody_named', 'news.md': 'nobody_named' })
      expect(new Set(asked)).toEqual(new Set([A]))
      expect(m.calls.filter((c) => c.startsWith('group '))).toEqual([])
    } finally {
      useCompanyReadersSwitch(() => true)
      asked = []
    }
    await nextDay(sourceId)
    expect((await finds(P.viewer)).names).toEqual(['menu.md', 'news.md'])
    expect(new Set(seen)).toEqual(new Set([true, false]))
    expect(m.calls.filter((c) => c === 'group company')).toHaveLength(1)
  })
})
