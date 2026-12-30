/** The tables of the library in a project: taking one, its newer version, and what the project changed itself (FLW-4). Run by `bun run test:platform studio/decision-tables/__tests__/project`. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closePackageReading } from '../../reading/index.ts'
import { DELAYS, FILE, KEY_IS_50, LATE_IS_15, OTHER, points, POINTS, tablesWorld, type TablesWorld } from './tables-world.ts'

setDefaultTimeout(60_000)

let t: TablesWorld
let A: TablesWorld['A']
beforeAll(async () => {
  t = await tablesWorld('tables-project')
  ;({ A } = t)
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})
const empty = async () => {
  for (const table of ['studio_decision_tables', 'studio_projects']) await t.m.w.t.admin.unsafe(`delete from ${table} where org_id = '${t.m.c.orgA.id}'`)
}
/** Approves the copy in a project, as its file says it. */
const approve = (file: string): string => file.replace(/^state: draft$/m, 'state: approved')
const edit = async (id: string, ...edits: Array<[string, string]>) => t.save(id, [{ path: FILE, content: edits.reduce((text, [was, is]) => text.replace(was, is), await t.file(id)) }])

describe('taking one', () => {
  test('it comes with its number, and somebody in the project has to approve it', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project(OTHER)
    expect((await t.ofProject(id)).others.map(({ name, version }) => [name, version])).toEqual([[POINTS, 1]])
    const effect = await t.effect(id, at.id)
    expect(effect).toMatchObject({ version: 1, projectVersion: 1, before: null, own: 'no', approveAgain: true, uses: [], tests: { count: 0, fail: [], failed: 0 }, more: 0 })
    expect(effect.after).toMatchObject({ id: POINTS, version: 1, state: 'draft' })
    // the looking has written nothing
    expect((await t.files(id)).version).toBe(1)

    const saved = await t.take(id, at.id, { message: 'The points of the dispatch.' }, t.other)
    expect(saved).toMatchObject({ saved: true, version: { version: 2 } })
    const file = await t.file(id)
    expect(file).toContain('version: 1\n')
    expect(file).toContain('state: draft\n')
    expect(await t.has(id)).toBe('copy 1')
    expect((await t.ofProject(id)).others).toEqual([])
    expect((await t.get(at.id)).uses.map(({ project, version }) => [project.id, version]).sort()).toEqual([[at.from, 1], [id, 1]].sort())
    expect((await t.audits(at.id)).at(-1)).toEqual({ action: 'studio.decision_table.taken', details: { projectId: id, from: null, number: 1, version: 2, conflicts: 'none' } })
    // the version of the project names the one who wrote the table too: they do not approve the release of it alone
    const [version] = await t.m.w.t.admin`select written_by from studio_versions where project_id = ${id} and version = 2`
    expect(version!.written_by).toEqual([A.editor.userId])
    // a second time nothing is different
    expect(await t.take(id, at.id)).toMatchObject({ saved: false })
  })

  test('a project that is locked, or whose file of the table is, takes nothing and gives nothing', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    expect((await t.take(id, at.id, { conflicts: 'replace' })).saved).toBe(true)
    expect(await t.next(at, LATE_IS_15)).toBe(2)
    const base = (await t.files(id)).version
    for (const path of ['', FILE]) {
      const { open: [lock] } = await t.ok(A.editor, 'POST', `/projects/${id}/locks`, { path, reason: 'The audit looks at it.' }, 201)
      await t.refused(t.other, 'POST', `/projects/${id}/decision-tables/take`, { tableId: at.id, version: 2, base }, 409, { reason: 'locked' })
      if (path === '') await t.refused(t.other, 'POST', '/decision-tables', { projectId: id, rule: 'delay-level', base }, 409, { reason: 'locked' })
      // another table of a project where one file is locked goes into the library all the same
      else expect((await t.create(id, { rule: 'delay-level' }, t.other)).table.name).toBe('delay-level')
      await t.ok(A.editor, 'POST', `/projects/${id}/locks/${lock.id}/unlock`, {})
    }
    expect(await t.has(id)).toBe('copy 1')
  })

  test('one that nobody has approved cannot be taken, and a viewer takes nothing', async () => {
    await empty()
    const from = await t.project()
    const { table } = await t.create(from)
    const id = await t.project(OTHER)
    expect((await t.ofProject(id)).others).toEqual([])
    const take = { tableId: table.id, version: 1, base: 1 }
    await t.refused(A.editor, 'POST', `/projects/${id}/decision-tables/take`, take, 409, { reason: 'not_approved' })
    await t.refused(A.editor, 'GET', `/projects/${id}/decision-tables/${table.id}/effect`, undefined, 409, { reason: 'not_approved' })
    await t.decide(table.id, 1)
    await t.refused(A.viewer, 'POST', `/projects/${id}/decision-tables/take`, take, 403)
    await t.refused(A.editor, 'POST', `/projects/${id}/decision-tables/take`, { ...take, base: 7 }, 409, { reason: 'newer_version', currentVersion: 1 })
    await t.refused(A.editor, 'POST', `/projects/${id}/decision-tables/take`, { ...take, version: 2 }, 409, { reason: 'newer_table', version: 1 })
    expect((await t.files(id)).version).toBe(1)
  })

  test('a rule of the same name in the project stays, unless somebody says otherwise', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project([...DELAYS.filter(({ path }) => path !== FILE), points(KEY_IS_50)])
    expect(await t.has(id)).toBe('other')
    expect(await t.effect(id, at.id)).toMatchObject({ own: 'other', before: { table: { rows: [{}, {}, {}, { then: { points: 50 } }] } }, after: { table: { rows: [{}, {}, {}, { then: { points: 25 } }] } } })
    const refused = await t.takeCall(id, at.id)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'name_taken', name: POINTS }])
    expect((await t.takeCall(id, at.id, { conflicts: 'keep' })).status).toBe(409)
    await t.take(id, at.id, { conflicts: 'replace' })
    expect([await t.has(id), (await t.file(id)).includes('points: 25')]).toEqual(['copy 1', true])
    expect((await t.audits(at.id)).at(-1)!.details).toMatchObject({ from: null, conflicts: 'replaced' })
  })

  test('a rule that says the same as the library becomes a copy of it without a word', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    expect((await t.effect(id, at.id))).toMatchObject({ own: 'no', approveAgain: false })
    await t.take(id, at.id)
    expect((await t.file(id)).replace(/^version: 1\n/m, '')).toBe(points().content)
    expect(await t.has(id)).toBe('copy 1')
  })
})

describe('what a project decides about its copy in the map', () => {
  const KEY = `rule/${POINTS}`

  test('a project that had the same table itself keeps the number when somebody approves it afterwards, and hears of the next version', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    // somebody has looked at the map before, so it has the entry without a number
    expect((await t.m.entry(id, KEY)).state).toBe('draft')
    await t.take(id, at.id)
    await t.m.approve(id, KEY)
    expect(await t.file(id)).toContain('version: 1\n')
    expect(await t.has(id)).toBe('copy 1')
    expect(await t.next(at, LATE_IS_15)).toBe(2)
    expect((await t.effect(id, at.id))).toMatchObject({ version: 2, own: 'no', tests: { failed: 1 } })
    await t.take(id, at.id)
    await t.m.approve(id, KEY)
    expect(await t.has(id)).toBe('copy 2')
    expect(await t.file(id)).toMatch(/^state: approved$/m)
  })

  test('the project that a table comes from keeps its number too: approved before or afterwards, changed on the page of the map, given to somebody, and rejected again', async () => {
    await empty()
    const from = await t.project()
    await t.m.entry(from, KEY)
    const { table } = await t.create(from)
    await t.m.approve(from, KEY)
    expect(await t.has(from)).toBe('copy 1')
    await t.decide(table.id, 1)

    const other = await t.project()
    await t.m.approve(other, KEY)
    await t.take(other, table.id)
    // it is approved as before: the number is no part of what somebody approves
    expect(await t.m.entry(other, KEY)).toMatchObject({ state: 'approved' })
    const { content, revision } = await t.m.entry(other, KEY)
    await t.m.decide(other, KEY, { decision: 'give', revision, owner: 'role:head-of-dispatch' })
    expect(await t.has(other)).toBe('copy 1')
    const { version: _number, ...typed } = content as Record<string, unknown>
    await t.m.decide(other, KEY, { decision: 'change', revision: (await t.m.entry(other, KEY)).revision, content: { ...typed, description: 'Said in our own words.', owner: 'role:head-of-dispatch' } })
    expect(await t.has(other)).toBe('copy 1 changed')
    await t.m.decide(other, KEY, { decision: 'reject', revision: (await t.m.entry(other, KEY)).revision, note: 'The words of all are better.', means: 'back' })
    expect(await t.has(other)).toBe('copy 1')
  })

  test('words that go into the library as its next version have that number when they are approved, and no older one', async () => {
    await empty()
    const at = await t.open()
    await t.m.approve(at.from, KEY)
    await edit(at.from, LATE_IS_15)
    expect(await t.m.entry(at.from, KEY)).toMatchObject({ state: 'draft' })
    await t.write(at.id, at.from)
    expect(await t.has(at.from)).toBe('copy 2')
    await t.m.approve(at.from, KEY)
    expect([await t.has(at.from), (await t.file(at.from)).match(/^version: \d+$/gm)]).toEqual(['copy 2', ['version: 2']])
  })
})

describe('the newer version', () => {
  test('nothing changes before a person takes it, and before that they see what it changes', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    await t.take(id, at.id)
    const [before, { version }] = [await t.file(id), await t.files(id)]
    // a key account counts so much more that a test of the project fails, and one row has a value that is too much
    await t.next(at, KEY_IS_50)
    expect([await t.file(id), (await t.files(id)).version, await t.has(id)]).toEqual([before, version, 'copy 1'])
    expect((await t.list())[0]).toMatchObject({ version: 2, projects: 2, older: 1 })
    expect((await t.get(at.id)).uses.map(({ project, version: has }) => [project.id, has])).toEqual([[id, 1], [at.from, 2]])

    const effect = await t.effect(id, at.id)
    expect(effect).toMatchObject({ version: 2, own: 'no', approveAgain: true, tests: { count: 1, failed: 1, fail: [{ id: 'points-of-a-key-account', title: 'All four rows fit, and their points are added up' }] } })
    expect(effect.uses).toEqual([{ file: 'workflows/late-delivery.yaml', title: 'A delivery is late', step: 'How bad is it?' }])
    expect([effect.before, effect.after].map((rule) => (rule as any).table.rows[3].then.points)).toEqual([25, 50])

    await t.take(id, at.id)
    expect([await t.has(id), (await t.file(id)).includes('state: draft')]).toEqual(['copy 2', true])
    // the comment and the words that the project has around it stay
    expect(await t.file(id)).toContain('owner: role:dispatch-lead')
    expect((await t.audits(at.id)).at(-1)!.details).toMatchObject({ from: 1, number: 2, conflicts: 'none' })
  })

  test('what the check finds then is said before', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    await t.take(id, at.id)
    // the result has another name: the workflow reads one that is not there any more
    const other = (await t.file(at.from)).replaceAll('points: { type: integer, title: Points }', 'sum: { type: integer, title: Points }').replaceAll('required: [points]', 'required: [sum]').replace(/then: \{ points:/g, 'then: { sum:')
    await t.save(at.from, [{ path: FILE, content: other }])
    await t.write(at.id, at.from)
    await t.decide(at.id, 2)
    const { findings, more } = await t.effect(id, at.id)
    expect([findings.length > 0, more]).toEqual([true, 0])
    expect(findings.some(({ file, message }) => file === 'workflows/late-delivery.yaml' && message.includes('points'))).toBe(true)
  })

  test('what the project changed elsewhere in its copy stays', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    await t.take(id, at.id)
    await edit(id, LATE_IS_15)
    expect(await t.has(id)).toBe('copy 1 changed')
    await t.next(at, KEY_IS_50)
    const effect = await t.effect(id, at.id)
    expect(effect).toMatchObject({ own: 'joined', approveAgain: true })
    expect((effect.after as any).table.rows.map((row: any) => row.then.points)).toEqual([15, 30, 20, 50])
    await t.take(id, at.id)
    const file = await t.file(id)
    expect([file.includes('points: 15'), file.includes('points: 50'), await t.has(id)]).toEqual([true, true, 'copy 2 changed'])
    expect((await t.audits(at.id)).at(-1)!.details).toMatchObject({ conflicts: 'joined' })
  })

  test('the same place on both sides is asked for, and either answer holds', async () => {
    await empty()
    const at = await t.open()
    const [keeps, replaces] = [await t.project(), await t.project()]
    for (const id of [keeps, replaces]) {
      await t.take(id, at.id)
      await edit(id, ['then: { points: 25 }', 'then: { points: 40 }'])
    }
    await t.next(at, KEY_IS_50)
    expect(await t.effect(keeps, at.id)).toMatchObject({ own: 'conflict' })
    const asked = await t.takeCall(keeps, at.id)
    expect([asked.status, asked.body.error.details]).toEqual([409, expect.objectContaining({ reason: 'same_place_changed', total: 1 })])
    expect(await t.has(keeps)).toBe('copy 1 changed')
    await t.take(keeps, at.id, { conflicts: 'keep' })
    expect([await t.has(keeps), (await t.file(keeps)).includes('points: 40')]).toEqual(['copy 2 changed', true])
    await t.take(replaces, at.id, { conflicts: 'replace' })
    expect([await t.has(replaces), (await t.file(replaces)).includes('points: 50')]).toEqual(['copy 2', true])
    expect((await t.audits(at.id)).slice(-2).map(({ details }) => details.conflicts)).toEqual(['joined', 'replaced'])
  })

  test('the newest one is taken, however many the project is behind', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project(OTHER)
    await t.take(id, at.id)
    await t.save(id, [{ path: FILE, content: approve(await t.file(id)) }])
    await t.next(at, LATE_IS_15)
    await t.next(at, KEY_IS_50)
    const file = (await t.file(id)).replace('owner: role:dispatch-lead', 'owner: role:warehouse')
    await t.save(id, [{ path: FILE, content: file }])
    // who answers for it here is no change of the table
    expect(await t.has(id)).toBe('copy 1')
    await t.take(id, at.id)
    const now = await t.file(id)
    expect([await t.has(id), now.includes('role:warehouse'), now.includes('state: draft'), now.includes('points: 15'), now.includes('points: 50')]).toEqual(['copy 3', true, true, true, true])
  })

  test('an old version of the project says what it said', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    const { version } = await t.take(id, at.id)
    await t.next(at, KEY_IS_50)
    await t.take(id, at.id)
    // somebody goes back to the version before
    const old = (await t.ok(A.viewer, 'GET', `/projects/${id}/versions/${version!.version}/package`)).files.find((file: { path: string }) => file.path === FILE)
    await t.save(id, [{ path: FILE, content: old.content }])
    expect([await t.has(id), (await t.list())[0]!.older]).toEqual(['copy 1', 1])
  })
})

describe('what cannot be done', () => {
  test('a file that nobody can read is said to be broken, and nothing is lost', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    await t.take(id, at.id)
    const broken = 'id: delay-points\ntitle: Broken\nversion: 1\ntable: 7\n'
    await t.save(id, [{ path: FILE, content: broken }])
    expect(await t.has(id)).toBe('copy 1 changed')
    await t.refused(A.viewer, 'GET', `/projects/${id}/decision-tables/${at.id}/effect`, undefined, 409, { reason: 'broken_rule', file: FILE })
    const refused = await t.takeCall(id, at.id, { conflicts: 'replace' })
    expect([refused.status, refused.body.error.details.reason, await t.file(id)]).toEqual([409, 'broken_rule', broken])
  })

  test('a locked rule and a locked project stay as they are', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project()
    await t.take(id, at.id)
    await t.next(at, KEY_IS_50)
    await t.m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await t.m.w.deps.flags.refresh()
    await t.ok(A.owner, 'POST', `/projects/${id}/locks`, { reason: 'An audit runs.' }, 201)
    const refused = await t.takeCall(id, at.id)
    expect([refused.status, refused.body.error.details.reason, await t.has(id)]).toEqual([409, 'locked', 'copy 1'])
  })

  test('a number that the library never gave comes from another library', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project([...DELAYS.filter(({ path }) => path !== FILE), points(['id: delay-points\n', 'id: delay-points\nversion: 9\n'])])
    expect([await t.has(id), (await t.list())[0]!.projects]).toEqual(['other 9', 1])
    // it says the same as version 1, so nothing of the project is lost
    await t.take(id, at.id)
    expect(await t.has(id)).toBe('copy 1')
  })

  test('a project that is shut to somebody is not named to them', async () => {
    await empty()
    const at = await t.open()
    const id = await t.project(OTHER)
    await t.take(id, at.id)
    await t.m.w.t.admin`update studio_projects set access = 'people' where id = ${id}`
    const [seen, mine] = [await t.get(at.id, A.viewer), await t.get(at.id, A.editor)]
    expect([seen.uses.map(({ project }) => project.id), mine.uses.map(({ project }) => project.id).sort()]).toEqual([[at.from], [at.from, id].sort()])
    // the number says how many there are to whom sees them
    expect([seen.table.projects, mine.table.projects]).toEqual([1, 2])
  })
})
