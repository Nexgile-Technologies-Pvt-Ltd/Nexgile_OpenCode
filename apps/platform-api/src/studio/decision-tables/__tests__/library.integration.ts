/** The library of decision tables: what comes in, who approves it, who reads it, and its end (FLW-4). Run by `bun run test:platform studio/decision-tables/__tests__/library`. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_DECISION_TABLE_LIMITS, STUDIO_DECISION_TABLE_ROUTES } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { DELAYS, FILE, KEY_IS_50, LATE_IS_15, OTHER, points, POINTS, tablesWorld, type TablesWorld } from './tables-world.ts'

setDefaultTimeout(60_000)

let t: TablesWorld
let A: TablesWorld['A']
beforeAll(async () => {
  t = await tablesWorld('tables-library')
  ;({ A } = t)
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})
/** A right body for each route that takes one. */
const BODIES: Record<string, (at: { id: string; from: string }) => object> = {
  'studio.decisionTables.create': ({ from }) => ({ projectId: from, rule: 'delay-level', base: 1 }),
  'studio.decisionTables.change': () => ({ owner: null }),
  'studio.decisionTables.write': ({ from }) => ({ projectId: from, rule: POINTS, base: 1, from: 1 }),
  'studio.decisionTables.decide': () => ({ decision: 'approve' }),
  'studio.decisionTables.take': ({ id }) => ({ tableId: id, version: 1, base: 1 }),
}
/** The library of the next test begins empty, and no project has anything of it. */
const empty = async () => {
  for (const table of ['studio_decision_tables', 'studio_projects']) await t.m.w.t.admin.unsafe(`delete from ${table} where org_id = '${t.m.c.orgA.id}'`)
}
const NOBODY = '00000000-0000-7000-8000-000000000000'
const person = ({ userId }: { userId: string }) => expect.objectContaining({ id: userId })

describe('a table comes out of a project', () => {
  test('its copy there is version 1, and it waits until somebody else has approved it', async () => {
    await empty()
    const from = await t.project()
    const { version } = await t.files(from)
    const made = await t.create(from, { note: 'From the sheet of the dispatch.' })
    expect(made.table).toEqual({
      id: made.table.id, name: POINTS, title: 'How bad the delay is', about: 'Each thing that makes a delay worse gives points. All of them count together.', fits: 'sum', rows: 4, inputs: 3, outputs: 1,
      version: null, waiting: 1, newest: 1, owner: { role: 'dispatch-lead' }, projects: 1, older: 0, writtenBy: person(A.editor), writtenAt: expect.any(String),
    })
    expect(made.versions).toEqual([{ version: 1, state: 'waits', note: 'From the sheet of the dispatch.', writtenBy: person(A.editor), writtenAt: expect.any(String), decidedBy: null, decidedAt: null, reason: '' }])
    expect([made.shown.version, made.shown.mayDecide, made.uses]).toEqual([1, 'no_right', [{ project: { id: from, title: expect.any(String) }, version: 1 }]])
    // the library has nobody's approval, and the project keeps its own: nothing in its table says something else than before
    expect(made.shown.rule).toMatchObject({ id: POINTS, version: 1, state: 'draft', table: { fits: 'sum' } })
    const file = await t.file(from)
    expect(file.replace(/^version: 1\n/m, '')).toBe(points().content)
    expect((await t.files(from)).version).toBe(version + 1)

    const open = await t.decide(made.table.id, 1, { reason: 'As the sheet says.' })
    expect([open.table.version, open.table.waiting, open.shown.mayDecide]).toEqual([1, null, 'decided'])
    expect(open.versions[0]).toMatchObject({ state: 'open', decidedBy: person(A.admin), decidedAt: expect.any(String), reason: 'As the sheet says.' })
    expect(await t.list()).toEqual([open.table])
    expect(await t.audits(made.table.id)).toEqual([
      { action: 'studio.decision_table.written', details: { version: 1, projectId: from, rows: 4, fits: 'sum' } },
      { action: 'studio.decision_table.decided', details: { number: 1, decision: 'approve', own: false } },
    ])
  })

  test('a new version waits too, and projects can take the older one meanwhile', async () => {
    await empty()
    const at = await t.open()
    await t.save(at.from, [{ path: FILE, content: (await t.file(at.from)).replace(...LATE_IS_15) }])
    expect(await t.has(at.from)).toBe('copy 1 changed')
    const two = await t.write(at.id, at.from, { note: 'A late one counts more.' })
    expect([two.table.version, two.table.waiting, two.table.newest, two.shown.version]).toEqual([1, 2, 2, 2])
    expect(two.versions.map(({ version, state }) => [version, state])).toEqual([[2, 'waits'], [1, 'open']])
    // what the list says is of the version that projects can take
    expect((await t.list())[0]).toMatchObject({ version: 1, waiting: 2, projects: 1, older: 0 })
    expect(await t.has(at.from)).toBe('copy 2')
    expect((await t.version(at.id, 1)).rule).toMatchObject({ table: { rows: [{ then: { points: 10 } }, {}, {}, {}] } })
    expect((await t.version(at.id, 2)).rule).toMatchObject({ table: { rows: [{ then: { points: 15 } }, {}, {}, {}] } })

    // a second click, and the same table from the same project: no version of nothing
    expect((await t.write(at.id, at.from)).table.newest).toBe(2)
    expect((await t.write(at.id, at.from, { from: 1 })).table.newest).toBe(2)

    const refused = await t.decide(at.id, 2, { decision: 'refuse', reason: 'Ask the dispatch first.' })
    expect([refused.table.version, refused.table.waiting, refused.table.newest]).toEqual([1, null, 2])
    // the next one goes on from there
    await t.save(at.from, [{ path: FILE, content: (await t.file(at.from)).replace(...KEY_IS_50) }])
    await t.write(at.id, at.from)
    expect((await t.decide(at.id, 3)).table).toMatchObject({ version: 3, waiting: null, newest: 3 })
  })

  test('nothing else than a table that decides comes in', async () => {
    await empty()
    const from = await t.project()
    const base = (await t.files(from)).version
    const send = (body: object) => ({ projectId: from, rule: POINTS, base, ...body })
    await t.refused(A.editor, 'POST', '/decision-tables', send({ rule: 'not-there' }), 404, { reason: 'no_rule' })
    await t.refused(A.editor, 'POST', '/decision-tables', send({ projectId: NOBODY }), 404)
    await t.refused(A.editor, 'POST', '/decision-tables', send({ base: base - 1 || 9 }), 409, { reason: 'newer_version', currentVersion: base })
    const broken = async (file: string, details: object) => {
      const version = await t.save(from, [{ path: FILE, content: file }])
      await t.refused(A.editor, 'POST', '/decision-tables', send({ base: version }), 400, details)
    }
    await broken('id: delay-points\ntitle: x\n', { reason: 'table', why: 'broken' })
    await broken(points().content.replace(/table:[\s\S]*?\nstate:/, 'expressions: { points: "1" }\nstate:'), { reason: 'table', why: 'no_table' })
    // a word where a number has to be
    await broken(points(['then: { points: 10 }', 'then: { points: "ten" }']).content, { reason: 'table', why: 'mistake', field: 'table.rows.0.then.points' })
    // two rows with one name
    await broken(points(['id: very-late', 'id: late']).content, { reason: 'table' })
    await broken(points(['With the points of the row above, 40.', `The key is ${['sk', 'ant', 'api03', 'A1b2C3d4E5f6G7h8'.repeat(6)].join('-')}`]).content, { reason: 'secret', field: 'table.rows.1.note' }) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(await t.list()).toEqual([])
    // and the project is as it was, without a number of a version
    expect(await t.file(from)).not.toContain('version:')
  })

  test('one name is one table, and it stays the name of it', async () => {
    await empty()
    const at = await t.open()
    const second = await t.project()
    await t.refused(A.editor, 'POST', '/decision-tables', { projectId: second, rule: POINTS, base: (await t.files(second)).version }, 409, { reason: 'name_taken', id: at.id })
    await t.refused(A.editor, 'POST', `/decision-tables/${at.id}/versions`, { projectId: second, rule: 'delay-level', base: (await t.files(second)).version, from: 1 }, 409, { reason: 'other_name', name: POINTS })
    // what this project has of its own can become the next version all the same
    await t.save(second, [points(KEY_IS_50)])
    await t.refused(A.editor, 'POST', `/decision-tables/${at.id}/versions`, { projectId: second, rule: POINTS, base: (await t.files(second)).version, from: 2 }, 409, { reason: 'newer_table', version: 1 })
    expect((await t.write(at.id, second)).table.newest).toBe(2)
    expect(await t.has(second)).toBe('copy 2')
  })

  test('a copy that is behind has to take the newer version first, so that nobody writes over it', async () => {
    await empty()
    const at = await t.open()
    const second = await t.project(OTHER)
    await t.take(second, at.id)
    await t.next(at, KEY_IS_50)
    await t.save(second, [{ path: FILE, content: (await t.file(second)).replace(...LATE_IS_15) }])
    await t.refused(A.editor, 'POST', `/decision-tables/${at.id}/versions`, { projectId: second, rule: POINTS, base: (await t.files(second)).version, from: 2 }, 409, { reason: 'older_copy', version: 2 })
    await t.take(second, at.id)
    const { shown } = await t.write(at.id, second)
    expect([shown.version, (shown.rule as any).table.rows.map((row: any) => row.then.points)]).toEqual([3, [15, 30, 20, 50]])
  })
})

describe('who approves', () => {
  test('nobody approves what they wrote themselves, also not with the words of somebody else on top', async () => {
    await empty()
    const from = await t.project()
    const { table } = await t.create(from, {}, A.admin)
    const decide = `/decision-tables/${table.id}/versions/1/decide`
    await t.refused(A.admin, 'POST', decide, { decision: 'approve' }, 409, { reason: 'own_work' })
    await t.refused(A.editor, 'POST', decide, { decision: 'approve' }, 403)
    await t.refused(A.viewer, 'POST', decide, { decision: 'approve' }, 403)
    await t.save(from, [{ path: FILE, content: (await t.file(from)).replace(...LATE_IS_15) }])
    await t.write(table.id, from, {}, A.editor)
    // the admin wrote what stands under it, and nobody has looked at that yet
    expect((await t.get(table.id, A.admin)).shown.mayDecide).toBe('own_work')
    await t.refused(A.admin, 'POST', `/decision-tables/${table.id}/versions/2/decide`, { decision: 'approve' }, 409, { reason: 'own_work' })
    await t.refused(A.owner, 'POST', decide, { decision: 'approve' }, 409, { reason: 'newer_table', version: 2 })
    expect((await t.version(table.id, 1, A.owner)).mayDecide).toBe('overtaken')
    expect((await t.version(table.id, 2, A.owner)).mayDecide).toBe('yes')
    expect((await t.version(table.id, 2)).mayDecide).toBe('no_right')
    await t.decide(table.id, 2, {}, A.owner)
    // a second click finds it done, and another answer comes too late
    await t.decide(table.id, 2, {}, A.owner)
    await t.refused(A.admin, 'POST', `/decision-tables/${table.id}/versions/2/decide`, { decision: 'refuse' }, 409, { reason: 'decided', state: 'open' })
    expect((await t.audits(table.id)).filter(({ action }) => action.endsWith('decided'))).toHaveLength(1)
  })

  test('whoever is alone in the organisation approves their own', async () => {
    const { B } = t.m.c.members
    const org = t.m.c.orgB.id
    const ok = async (method: string, rest: string, body?: object) => {
      const answer = await t.call(B.owner, method, rest, body, org)
      expect([rest, answer.status < 300, answer.text.slice(0, 500)]).toEqual([rest, true, expect.any(String)])
      return answer.body
    }
    const project = await ok('POST', '/projects', { title: 'Alone', files: DELAYS })
    const { table } = await ok('POST', '/decision-tables', { projectId: project.id, rule: POINTS, base: 1 })
    const others = await t.m.w.t.admin`select user_id, role from memberships where org_id = ${org} and user_id <> ${B.owner.userId}`
    expect((await t.call(B.owner, 'POST', `/decision-tables/${table.id}/versions/1/decide`, { decision: 'approve' }, org)).status).toBe(409)
    await t.m.w.t.admin`delete from memberships where org_id = ${org} and user_id <> ${B.owner.userId}`
    try {
      expect((await ok('POST', `/decision-tables/${table.id}/versions/1/decide`, { decision: 'approve' })).table.version).toBe(1)
      const [row] = await t.m.w.t.admin`select details from audit_events where target_id = ${table.id} and action = 'studio.decision_table.decided'`
      expect(row.details).toEqual({ number: 1, decision: 'approve', own: true })
    } finally {
      for (const { user_id, role } of others) await t.m.w.t.admin`insert into memberships (org_id, user_id, role) values (${org}, ${user_id}, ${role})`
    }
  })
})

describe('who answers for a table, and its end', () => {
  test('a role, a person or nobody', async () => {
    await empty()
    const from = await t.project()
    const { table } = await t.create(from, { owner: { personId: A.admin.userId } })
    expect(table.owner).toEqual({ person: person(A.admin) })
    const change = (owner: object | null) => t.ok(A.editor, 'PATCH', `/decision-tables/${table.id}`, { owner })
    expect((await change({ role: ' dispatch-lead ' })).table.owner).toEqual({ role: 'dispatch-lead' })
    expect((await change(null)).table.owner).toBeNull()
    expect((await change(null)).table.owner).toBeNull()
    await t.refused(A.editor, 'PATCH', `/decision-tables/${table.id}`, { owner: { personId: t.m.c.members.B.owner.userId } }, 400, { reason: 'no_member', field: 'owner' })
    await t.refused(A.viewer, 'PATCH', `/decision-tables/${table.id}`, { owner: null }, 403)
    // somebody else named another owner meanwhile: that is said, and nothing is written
    await t.refused(A.editor, 'PATCH', `/decision-tables/${table.id}`, { owner: { personId: A.editor.userId }, was: { owner: { role: 'dispatch-lead' } } }, 409, { reason: 'changed_meanwhile', now: { owner: null } })
    expect((await t.get(table.id)).table.owner).toBeNull()
    expect((await t.audits(table.id)).filter(({ action }) => action.endsWith('changed')).map(({ details }) => details)).toEqual([{ owner: 'role' }, { owner: 'nobody' }])
    // whoever goes leaves the table behind
    const leaves = await t.m.w.signIn(`leaves-${Date.now()}@acme.test`)
    await t.m.w.t.admin`insert into memberships (org_id, user_id, role) values (${t.m.c.orgA.id}, ${leaves.userId}, 'editor')`
    await change({ personId: leaves.userId })
    await t.m.w.t.admin`delete from users where id = ${leaves.userId}`
    expect((await t.get(table.id)).table.owner).toBeNull()
  })

  test('a table that is taken out leaves its copies in the projects, and they say so', async () => {
    await empty()
    const at = await t.open()
    const second = await t.project(OTHER)
    await t.take(second, at.id)
    const before = await t.file(second)
    await t.refused(A.viewer, 'DELETE', `/decision-tables/${at.id}`, undefined, 403)
    await t.ok(A.editor, 'DELETE', `/decision-tables/${at.id}`, undefined, 204)
    expect([await t.list(), await t.has(second), await t.has(at.from), await t.file(second)]).toEqual([[], 'gone 1', 'gone 1', before])
    for (const [method, rest, body] of [['GET', ''], ['DELETE', ''], ['PATCH', '', { owner: null }], ['GET', '/versions/1'], ['POST', '/versions/1/decide', { decision: 'approve' }]] as const) {
      await t.refused(A.admin, method, `/decision-tables/${at.id}${rest}`, body, 404)
    }
    expect((await t.takeCall(second, NOBODY).catch(() => null))).toBeNull()
    await t.refused(A.editor, 'GET', `/projects/${second}/decision-tables/${at.id}/effect`, undefined, 404)
    await t.refused(A.editor, 'POST', `/projects/${second}/decision-tables/take`, { tableId: at.id, version: 1, base: (await t.files(second)).version }, 404)
    expect((await t.audits(at.id)).at(-1)).toEqual({ action: 'studio.decision_table.deleted', details: { projects: 2 } })
    // the name is free again. The new table goes on after the numbers that projects have, so that a copy of the old one is never taken for it
    const again = await t.create(at.from)
    expect(again.table).toMatchObject({ newest: 2, projects: 2 })
    await t.decide(again.table.id, 2)
    expect([await t.has(at.from), await t.has(second), (await t.get(again.table.id)).table.older]).toEqual(['copy 2', 'copy 1 changed', 1])
    // and no row of the old one comes into it without a word: the person says whether the new one takes its place
    await t.next({ id: again.table.id, from: at.from }, KEY_IS_50)
    for (const conflicts of [undefined, 'keep'] as const) {
      const refused = await t.takeCall(second, again.table.id, { ...(conflicts && { conflicts }) })
      expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'name_taken', name: POINTS }])
    }
    await t.take(second, again.table.id, { conflicts: 'replace' })
    expect(await t.has(second)).toBe('copy 3')
  })

  test('whoever does not see a project is told that there is one more which has it; a deleted project and a branch count for the number of a new one', async () => {
    await empty()
    const at = await t.open()
    const shut = await t.project(OTHER)
    await t.next(at, LATE_IS_15)
    await t.take(shut, at.id)
    await t.ok(A.editor, 'PUT', `/projects/${shut}/access`, { access: 'people', was: 'everyone' })
    const seen = async (who: Person) => {
      const { uses, unseen, table } = await t.get(at.id, who)
      return [uses.map(({ project }) => project.id).sort(), unseen, table.projects]
    }
    expect([await seen(A.editor), await seen(t.other)]).toEqual([[[at.from, shut].sort(), 0, 2], [[at.from], 1, 1]])
    // who may not delete it hears nothing of that one
    expect(await seen(A.viewer)).toEqual([[at.from], 0, 1])
    await t.ok(A.editor, 'DELETE', `/projects/${shut}`, undefined, 204)
    await t.ok(A.editor, 'DELETE', `/decision-tables/${at.id}`, undefined, 204)
    // a project that never had it, and a number that somebody typed by hand
    const fresh = await t.project()
    const typed = await t.project([{ path: 'agent-package.yaml', content: DELAYS.find(({ path }) => path === 'agent-package.yaml')!.content }])
    await t.save(typed, [{ path: FILE, content: points().content.replace('id: delay-points', 'id: delay-points\nversion: 9000') }])
    expect((await t.create(fresh)).table.newest).toBe(3)
  })
})

describe('what comes from outside', () => {
  test('each route refuses a wrong body, a wrong address and too much', async () => {
    await empty()
    const at = await t.open()
    const base = (await t.files(at.from)).version
    const good = { projectId: at.from, rule: POINTS, base }
    const wrong: Array<[string, string, object?]> = [
      ['POST', '/decision-tables', {}], ['POST', '/decision-tables', { ...good, rule: 'Delay Points' }], ['POST', '/decision-tables', { ...good, rule: '../delay-points' }], ['POST', '/decision-tables', { ...good, base: 0 }],
      ['POST', '/decision-tables', { ...good, more: 1 }], ['POST', '/decision-tables', { ...good, owner: { role: 'x'.repeat(65) } }], ['POST', '/decision-tables', { ...good, owner: { role: 'a\u202eb' } }], ['POST', '/decision-tables', { ...good, note: 'x'.repeat(5_000) }],
      ['POST', `/decision-tables/${at.id}/versions`, good], ['POST', `/decision-tables/${at.id}/versions`, { ...good, from: 1.5 }], ['PATCH', `/decision-tables/${at.id}`, {}], ['PATCH', `/decision-tables/${at.id}`, { owner: { personId: 'x' } }],
      ['POST', `/decision-tables/${at.id}/versions/1/decide`, { decision: 'yes' }], ['POST', `/decision-tables/${at.id}/versions/1/decide`, { decision: 'refuse', reason: 'x'.repeat(501) }], ['POST', `/decision-tables/${at.id}/versions/0/decide`, { decision: 'refuse' }],
      ['GET', '/decision-tables/no-id'], ['GET', `/decision-tables/${at.id}/versions/x`], ['GET', `/projects/${at.from}/decision-tables/no-id/effect`],
      ['POST', `/projects/${at.from}/decision-tables/take`, { tableId: at.id, version: 1 }], ['POST', `/projects/${at.from}/decision-tables/take`, { tableId: at.id, version: 1, base, conflicts: 'mine' }],
    ]
    const said = await Promise.all(wrong.map(async ([method, rest, body]) => `${method} ${rest.replace(at.id, ':id').replace(at.from, ':project')} ${(await t.call(A.owner, method, rest, body)).status}`))
    expect(said.filter((line) => !/ (400|404)$/.test(line))).toEqual([])
    await t.refused(A.owner, 'GET', `/decision-tables/${at.id}/versions/7`, undefined, 404)
  })

  test('whoever may only look at a project writes nothing out of it, and one that is shut to them is not there', async () => {
    await empty()
    const at = await t.open()
    await t.save(at.from, [{ path: FILE, content: (await t.file(at.from)).replace(...LATE_IS_15) }])
    const { version: base } = await t.files(at.from)
    const secret = await t.project()
    for (const id of [at.from, secret]) await t.ok(A.editor, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })
    for (const { userId } of [t.other, A.viewer]) await t.ok(A.editor, 'POST', `/projects/${at.from}/access/people`, { kind: 'person', id: userId, may: 'look' })
    // the right to write in the library is there: it is the project that says no
    const write = { projectId: at.from, rule: POINTS, base, from: 1 }
    await t.refused(t.other, 'POST', `/decision-tables/${at.id}/versions`, write, 403, { reason: 'project_right' })
    await t.refused(t.other, 'POST', '/decision-tables', { projectId: at.from, rule: 'delay-level', base }, 403, { reason: 'project_right' })
    await t.refused(t.other, 'POST', `/projects/${at.from}/decision-tables/take`, { tableId: at.id, version: 1, base }, 403, { reason: 'project_right' })
    await t.refused(t.other, 'POST', '/decision-tables', { projectId: secret, rule: 'delay-level', base: 1 }, 404)
    expect((await t.get(at.id, t.other)).table.newest).toBe(1)
    expect(await t.list(t.other)).toHaveLength(1)
    // whoever may change it does
    expect((await t.write(at.id, at.from)).table.newest).toBe(2)
  })

  test('another organisation finds nothing of it, whichever way it asks', async () => {
    await empty()
    const at = await t.open()
    const base = (await t.files(at.from)).version
    const { B } = t.m.c.members
    const asks: Array<[string, string, object?]> = [
      ['GET', `/decision-tables/${at.id}`], ['GET', `/decision-tables/${at.id}/versions/1`], ['PATCH', `/decision-tables/${at.id}`, { owner: null }], ['DELETE', `/decision-tables/${at.id}`],
      ['POST', `/decision-tables/${at.id}/versions/1/decide`, { decision: 'refuse' }], ['POST', `/decision-tables/${at.id}/versions`, { projectId: at.from, rule: POINTS, base, from: 1 }], ['POST', '/decision-tables', { projectId: at.from, rule: POINTS, base }],
      ['GET', `/projects/${at.from}/decision-tables`], ['GET', `/projects/${at.from}/decision-tables/${at.id}/effect`], ['POST', `/projects/${at.from}/decision-tables/take`, { tableId: at.id, version: 1, base }],
    ]
    for (const [method, rest, body] of asks) {
      const inB = await t.call(B.owner, method, rest, body, t.m.c.orgB.id)
      const inA = await t.call(B.owner, method, rest, body)
      expect([method, rest, inB.status, inA.status, `${inB.text}${inA.text}`.includes(POINTS)]).toEqual([method, rest, 404, 404, false])
    }
    // and a table of A does not go into a project of B
    const own = await t.call(B.owner, 'POST', '/projects', { title: 'Of B', files: OTHER }, t.m.c.orgB.id)
    expect((await t.call(B.owner, 'POST', `/projects/${own.body.id}/decision-tables/take`, { tableId: at.id, version: 1, base: 1 }, t.m.c.orgB.id)).status).toBe(404)
    expect((await t.call(B.owner, 'GET', '/decision-tables', undefined, t.m.c.orgB.id)).text).not.toContain(at.id)
    expect((await t.list())[0]).toMatchObject({ version: 1, projects: 1 })
  })

  test('without the switch nothing of it is there', async () => {
    await empty()
    const at = await t.open()
    await t.flag(false)
    try {
      for (const [id, { method, path }] of Object.entries(STUDIO_DECISION_TABLE_ROUTES)) {
        const rest = path.replace('/api/v1/orgs/:orgId/studio', '').replace(':projectId', at.from).replace(':tableId', at.id).replace(':version', '1')
        const { status, body } = await t.call(A.owner, method, rest, BODIES[id]?.(at))
        expect([id, status, body?.error?.code]).toEqual([id, 403, 'feature_disabled'])
      }
    } finally {
      await t.flag(true)
    }
    expect(await t.has(at.from)).toBe('copy 1')
  })
})

describe('many', () => {
  test('two people who write the next version at the same moment: one of them is told', async () => {
    await empty()
    const at = await t.open()
    const second = await t.project(OTHER)
    await t.take(second, at.id)
    for (const [id, edit] of [[at.from, LATE_IS_15], [second, KEY_IS_50]] as const) await t.save(id, [{ path: FILE, content: (await t.file(id)).replace(...edit) }])
    const bases = await Promise.all([at.from, second].map(async (id) => (await t.files(id)).version))
    const answers = await Promise.all([A.editor, t.other].map((who, side) => t.call(who, 'POST', `/decision-tables/${at.id}/versions`, { projectId: [at.from, second][side], rule: POINTS, base: bases[side], from: 1 })))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    const late = answers.findIndex(({ status }) => status === 409)
    expect(answers[late]!.body.error.details).toEqual({ reason: 'newer_table', version: 2 })
    // nothing of the one who came late is lost: their project has it, and it can be put together with version 2
    expect(await t.has([at.from, second][late]!)).toBe('copy 1 changed')
    expect((await t.get(at.id)).versions).toHaveLength(2)
  })

  test('two people who put in a new table with one name, and two who approve', async () => {
    await empty()
    const [one, two] = [await t.project(), await t.project()]
    const [a, b] = await Promise.all([one, two].map(async (id) => (await t.files(id)).version))
    const made = await Promise.all([t.call(A.editor, 'POST', '/decision-tables', { projectId: one, rule: POINTS, base: a }), t.call(t.other, 'POST', '/decision-tables', { projectId: two, rule: POINTS, base: b })])
    expect(made.map(({ status }) => status).sort()).toEqual([201, 409])
    const id = made.find(({ status }) => status === 201)!.body.table.id
    const decided = await Promise.all([A.admin, A.owner].map((who, at) => t.call(who, 'POST', `/decision-tables/${id}/versions/1/decide`, { decision: at ? 'refuse' : 'approve' })))
    expect(decided.map(({ status }) => status).sort()).toEqual([200, 409])
  })

  test('the oldest versions go, but none that a project has', async () => {
    await empty()
    const at = await t.open()
    const keeps = await t.project(OTHER)
    await t.take(keeps, at.id)
    const db = t.m.w.t.admin
    // as if there had been many more
    await db`
      insert into studio_decision_table_versions (org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, written_at, decided_at)
      select org_id, table_id, i, title, about, fits, rows, inputs, outputs, jsonb_set(jsonb_set(rule::jsonb, '{version}', to_jsonb(i)), '{description}', to_jsonb('Number ' || i))::json, 'open', written_at, written_at
      from studio_decision_table_versions, generate_series(2, ${STUDIO_DECISION_TABLE_LIMITS.versions + 3}) i where table_id = ${at.id} and version = 1`
    await db`update studio_decision_tables set version = ${STUDIO_DECISION_TABLE_LIMITS.versions + 3} where id = ${at.id}`
    await t.save(at.from, [points(KEY_IS_50)])
    const { versions } = await t.write(at.id, at.from)
    const numbers = versions.map(({ version }) => version)
    expect([numbers.length, numbers[0], numbers.at(-2), numbers.at(-1)]).toEqual([STUDIO_DECISION_TABLE_LIMITS.versions + 1, 54, 5, 1])
    expect(await t.has(keeps)).toBe('copy 1')
  })

  test(`${STUDIO_DECISION_TABLE_LIMITS.tables} tables are listed within a second, and one more is refused`, async () => {
    await empty()
    const at = await t.open()
    const db = t.m.w.t.admin
    const org = t.m.c.orgA.id
    await db`
      with made as (insert into studio_decision_tables (id, org_id, name, version, owner_role, created_at) select gen_random_uuid(), ${org}, 'made-up-' || i, 1, 'lead', now() from generate_series(2, ${STUDIO_DECISION_TABLE_LIMITS.tables}) i returning id, name)
      insert into studio_decision_table_versions (org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, written_at, decided_at)
      select ${org}, m.id, 1, m.name, '', 'one', 1, 1, 1, v.rule, 'open', now(), now() from made m, studio_decision_table_versions v where v.table_id = ${at.id}`
    const times: number[] = []
    for (let turn = 0; turn < 20; turn++) {
      const from = performance.now()
      expect(await t.list()).toHaveLength(STUDIO_DECISION_TABLE_LIMITS.tables)
      times.push(performance.now() - from)
    }
    const p95 = times.sort((x, y) => x - y)[18]!
    console.info(`[decision tables] ${STUDIO_DECISION_TABLE_LIMITS.tables} in the library: listed in ${p95.toFixed(0)} ms (p95 of 20)`)
    expect(p95).toBeLessThan(1_000)
    expect((await t.ofProject(at.from)).others).toHaveLength(STUDIO_DECISION_TABLE_LIMITS.tables - 1)
    const more = await t.project()
    await t.refused(A.editor, 'POST', '/decision-tables', { projectId: more, rule: 'delay-level', base: (await t.files(more)).version }, 422, { limit: 'studio_decision_tables', max: STUDIO_DECISION_TABLE_LIMITS.tables }, 'limit_reached')
  })
})
