/**
 * BLD-8 on PostgreSQL through platform-api: what making, renaming, protecting, deleting and bringing back a branch does, who may, what it takes along,
 * and that nothing of one branch turns up on another. The names alone are in names.test.ts, and 500 changes by chance in by-chance.integration.ts.
 *
 * Run by `bun run test:platform studio/branches` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  STUDIO_BRANCH_LIMITS as L, StudioBranch, StudioBranchConflict, StudioBranches, StudioBranchProtected, StudioProject, StudioProjectList, StudioReleaseList, StudioReleasePage, StudioSaved, type StudioFileInput,
} from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, FILE, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { goneBefore } from '../../projects/store.ts'
import { purgeDeletedProjects } from '../../projects/jobs.ts'

setDefaultTimeout(120_000)
const DAY = 86_400_000

let s: AccessWorld
let olivia: Person, adam: Person, eddie: Person, mia: Person, victor: Person, grace: Person
beforeAll(async () => {
  s = await accessWorld('branches')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  mia = await s.member('mia', 'editor')
}, 180_000)
afterAll(() => s?.close(), 60_000)
// somebody may change only so much in a minute
beforeEach(() => {
  s.w.clock.now += 61_000
})

const list = async (id: string, who = eddie): Promise<StudioBranches> => StudioBranches.parse(await s.ok(who, 'GET', `/projects/${id}/branches`))
const make = (id: string, body: Record<string, unknown>, who = eddie): Promise<Answer> => s.call(who, 'POST', `/projects/${id}/branches`, body)
const made = async (id: string, name: string, body: Record<string, unknown> = {}, who = eddie): Promise<StudioBranch> => {
  const answer = await make(id, { name, ...body }, who)
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([201, expect.any(String)])
  return StudioBranch.parse(answer.body)
}
const project = async (id: string, who = eddie): Promise<StudioProject> => StudioProject.parse(await s.ok(who, 'GET', `/projects/${id}`))
const save = async (id: string, files: StudioFileInput[], who = eddie, deleted: string[] = []): Promise<Answer> => s.call(who, 'POST', `/projects/${id}/versions`, { base: (await project(id, who)).version, files, deleted })
const saved = async (...asked: Parameters<typeof save>): Promise<StudioSaved> => {
  const answer = await save(...asked)
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return StudioSaved.parse(answer.body)
}
const filesOf = async (id: string, who = eddie): Promise<Record<string, string>> => {
  const { version } = await project(id, who)
  const { files } = await s.ok(who, 'GET', `/projects/${id}/versions/${version}/package`)
  return Object.fromEntries(files.map(({ path, content }: StudioFileInput) => [path, content]))
}
const rules = (id: string, branchId: string, to: { protected: boolean; mayRelease: boolean }, was: { protected: boolean; mayRelease: boolean }, who = eddie): Promise<Answer> => s.call(who, 'PUT', `/projects/${id}/branches/${branchId}/rules`, { ...to, was })
const refused = (answer: Answer, status: number, code: string): Record<string, any> => {
  expect([answer.status, answer.body.error?.code]).toEqual([status, code])
  return answer.body.error.details ?? {}
}
const recorded = async (action: string, id: string) => (await auditRows(s.w.t.admin, s.A, action)).filter((row) => row.target_id === id)
const pay = (line: string): StudioFileInput => ({ path: FILE.path, content: `${FILE.content}${line}\n` })
const titles = async (who = eddie): Promise<string[]> => StudioProjectList.parse(await s.ok(who, 'GET', '/projects?limit=100')).projects.map(({ title }) => title)

describe('a project of before', () => {
  test('has one branch, and looks as it did: no new field, and no row is written when somebody only looks', async () => {
    const id = await s.project('Alone')
    expect(await project(id)).not.toHaveProperty('branch')
    const { branches, deleted, may, limit } = await list(id)
    expect([branches.length, deleted, may, limit]).toEqual([1, [], { change: true, rule: true }, L.branches])
    expect(branches[0]).toMatchObject({ id, name: 'main', isMain: true, version: 1, madeFrom: null, ahead: 0, behind: 0, protected: false, mayRelease: true, mayChange: true, deleted: null })
    expect((await s.w.t.admin`select 1 from studio_branches where project_id = ${id}`).length).toBe(0)
    expect(await list(id, victor)).toMatchObject({ may: { change: false, rule: false }, branches: [{ mayChange: false }] })
    const releases = StudioReleaseList.parse(await s.ok(eddie, 'GET', `/projects/${id}/releases`))
    expect(releases).toEqual({ releases: [], next: null })
    expect(StudioReleasePage.parse(await s.ok(eddie, 'GET', `/projects/${id}/release`)).needs.map(({ code }) => code)).not.toContain('branch')
  })
})

describe('two people on two branches', () => {
  test('neither sees what the other changes, each counts how far it is, and the main one is found from everywhere', async () => {
    const id = await s.project('Refunds', eddie, { files: [FILE, { path: 'agents/clerk.yaml', content: 'id: clerk\n' }] })
    await saved(id, [pay('# version 2')])
    const next = await made(id, 'next')
    expect(next).toMatchObject({ name: 'next', isMain: false, version: 1, madeFrom: { id, name: 'main', version: 2 }, madeBy: { id: eddie.userId }, ahead: 0, behind: 0, protected: false, mayRelease: false, mayChange: true })
    expect(await filesOf(next.id)).toEqual(await filesOf(id))
    expect((await project(next.id)).branch).toEqual({ name: 'next', main: id, isMain: false, count: 2, protected: false, mayRelease: false, mayChange: true })
    expect((await project(id)).branch).toEqual({ name: 'main', main: id, isMain: true, count: 2, protected: false, mayRelease: true, mayChange: true })

    await Promise.all([saved(id, [pay('# a repair of what is live')]), saved(next.id, [pay('# the next one')], mia), saved(next.id, [{ path: 'agents/new.yaml', content: 'id: new\n' }], mia).catch(() => null)])
    await saved(next.id, [{ path: 'agents/new.yaml', content: 'id: new\ntitle: New\n' }], mia)
    expect((await filesOf(id))[FILE.path]).toContain('# a repair of what is live')
    expect(Object.keys(await filesOf(id))).toEqual(['agents/clerk.yaml', FILE.path])
    expect((await filesOf(next.id))[FILE.path]).toContain('# the next one')

    const all = await list(next.id, mia)
    const newest = (await project(next.id)).version
    expect(all.branches.map(({ id: one }) => one)).toEqual([id, next.id])
    expect(all.branches[1]).toMatchObject({ ahead: newest - 1, behind: 1, lastChange: { by: { id: mia.userId } } })
    expect(await list(id, mia)).toEqual(all)
    // Eddie made the project, so he manages it, and Mia may change it
    expect([all.may, (await list(id)).may]).toEqual([{ change: true, rule: false }, { change: true, rule: true }])
    expect((await recorded('studio.branch.made', id)).map(({ actor_id, details }) => [actor_id, details])).toEqual([[eddie.userId, { branchId: next.id, from: id, version: 2 }]])
  })

  test('from an older version, from another branch, and from an older version of that', async () => {
    const id = await s.project('Many')
    for (const n of [2, 3, 4]) await saved(id, [pay(`# ${n}`)])
    const old = await made(id, 'hotfix/of-2', { version: 2 })
    expect([old.madeFrom, old.ahead, old.behind]).toEqual([{ id, name: 'main', version: 2 }, 0, 2])
    expect((await filesOf(old.id))[FILE.path]).toContain('# 2\n')
    for (const n of [1, 2]) await saved(old.id, [pay(`# hot ${n}`)])
    // two versions that the main one does not have, of which one goes along
    const child = await made(old.id, 'child', { version: 2 })
    expect([child.madeFrom, child.ahead, child.behind]).toEqual([{ id: old.id, name: 'hotfix/of-2', version: 2 }, 1, 2])
    expect((await filesOf(child.id))[FILE.path]).toContain('# hot 1\n')
    await saved(child.id, [pay('# mine')])
    const byId = new Map((await list(id)).branches.map((one) => [one.id, one]))
    expect([byId.get(child.id)!.ahead, byId.get(old.id)!.ahead]).toEqual([2, 2])
    const from = await made(id, 'from-the-list', { from: child.id })
    expect([from.madeFrom?.name, from.ahead, from.behind]).toEqual(['child', 2, 2])
    refused(await make(id, { name: 'nowhere', version: 99 }), 404, 'not_found')
    refused(await make(id, { name: 'nowhere', from: Bun.randomUUIDv7() }), 404, 'not_found')
    refused(await make(id, { name: 'nowhere', from: await s.project('Another') }), 404, 'not_found')
    // both versions stay, however old they get
    expect((await s.w.t.admin`select version from studio_versions where project_id = ${id} and 'branch' = any(kept_for) order by version`).map(({ version }: { version: number }) => version)).toEqual([2])
  })
})

describe('names', () => {
  test('a slash, umlauts and 200 signs work. The same one in other letters, a folder of another one and what Git refuses do not', async () => {
    const id = await s.project('Names')
    const long = `ü${'a'.repeat(199)}`
    for (const name of ['feature/größer', long, '下一个']) expect((await made(id, name)).name).toBe(name)
    for (const [name, reason, other] of [['Feature/GRÖßER', 'name_taken', 'feature/größer'], ['MAIN', 'name_taken', 'main'], ['feature', 'name_meets', 'feature/größer'], ['main/next', 'name_meets', 'main']] as const) {
      const details = StudioBranchConflict.parse(refused(await make(id, { name }), 409, 'conflict'))
      expect([name, details.reason, details.branch.name]).toEqual([name, reason, other])
    }
    // the same letter, written in two ways
    expect(StudioBranchConflict.parse(refused(await make(id, { name: 'feature/gro\u0308ßer' }), 409, 'conflict')).reason).toBe('name_taken')
    for (const name of ['', ' ', 'two words', '/a', 'a/', 'a..b', '-a', 'a.lock', 'HEAD', '@', 'a~1', 'a:b', 'a\u0000b', 'a'.repeat(201), '下'.repeat(82)]) refused(await make(id, { name }), 400, 'validation_failed')
    expect((await list(id)).branches.length).toBe(4)
  })

  test('two people make the same name at the same moment: one of them does', async () => {
    const id = await s.project('At once')
    const answers = await Promise.all([make(id, { name: 'next' }), make(id, { name: 'Next' }, mia), make(id, { name: 'next' }, olivia)])
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409])
    expect((await list(id)).branches.length).toBe(2)
    // a request that is sent twice, because its answer was lost
    const twice = await Promise.all([1, 2].map(() => s.call(eddie, 'POST', `/projects/${id}/branches`, { name: 'once' }, { 'Idempotency-Key': 'one-branch' })))
    expect(new Set(twice.filter(({ status }) => status === 201).map(({ body }) => body.id)).size).toBe(1)
    expect((await list(id)).branches.map(({ name }) => name).filter((name) => name === 'once')).toEqual(['once'])
  })

  test('another name: the old one is free, and whoever saw an older one is told', async () => {
    const id = await s.project('Renamed')
    const next = await made(id, 'next')
    const child = await made(next.id, 'child')
    const rename = (branchId: string, name: string, was: string, who = eddie) => s.call(who, 'PATCH', `/projects/${id}/branches/${branchId}`, { name, was })
    expect(StudioBranch.parse((await rename(next.id, 'Next', 'next')).body).name).toBe('Next')
    expect(StudioBranch.parse((await rename(next.id, 'release/2027', 'Next')).body).name).toBe('release/2027')
    expect(refused(await rename(next.id, 'other', 'next'), 409, 'conflict')).toMatchObject({ reason: 'changed_meanwhile', branch: { name: 'release/2027' } })
    // the same press twice
    expect((await rename(next.id, 'release/2027', 'Next')).status).toBe(200)
    expect(refused(await rename(next.id, 'child', 'release/2027'), 409, 'conflict').reason).toBe('name_taken')
    expect(StudioBranch.parse((await rename(id, 'trunk', 'main')).body)).toMatchObject({ isMain: true, name: 'trunk' })
    await made(id, 'next')
    expect((await list(id)).branches.find((one) => one.id === child.id)!.madeFrom).toEqual({ id: next.id, name: 'release/2027', version: 1 })
    expect(refused(await rename(next.id, 'x', 'release/2027', victor), 403, 'forbidden')).toBeDefined()
    expect((await recorded('studio.branch.renamed', id)).length).toBe(3)
  })
})

describe('protected, and who may', () => {
  test('only those who release change a protected branch, whichever way, and notes stay open', async () => {
    const id = await s.project('Protected', adam)
    await saved(id, [pay('# version 2')], adam)
    const next = await made(id, 'next')
    // Adam made the project and so manages it. Eddie and Mia may change it
    refused(await rules(id, id, { protected: true, mayRelease: true }, { protected: false, mayRelease: true }, victor), 403, 'forbidden')
    expect(StudioBranch.parse((await rules(id, id, { protected: true, mayRelease: true }, { protected: false, mayRelease: true }, adam)).body)).toMatchObject({ protected: true, mayRelease: true, mayChange: true })
    expect((await list(id)).branches[0]).toMatchObject({ protected: true, mayChange: false })
    expect((await project(id)).branch).toMatchObject({ protected: true, mayChange: false })

    const before = await filesOf(id)
    for (const answer of [
      await save(id, [pay('# around it')]),
      await save(id, [], eddie, [FILE.path]),
      await s.call(eddie, 'POST', `/projects/${id}/versions/1/restore`, { base: 2, message: '' }),
      await s.call(eddie, 'PATCH', `/projects/${id}`, { title: 'Another title' }),
      await s.call(eddie, 'DELETE', `/projects/${id}`),
      await s.call(eddie, 'PATCH', `/projects/${id}/branches/${id}`, { name: 'open', was: 'main' }),
    ]) expect(StudioBranchProtected.parse(refused(answer, 409, 'conflict'))).toEqual({ reason: 'protected', branch: 'main' })
    expect(await filesOf(id)).toEqual(before)
    // a note on a picture is in no release
    expect((await save(id, [{ path: 'notes/pay.yaml', content: 'notes: []\n' }])).status).toBe(200)
    // those who release go on, and so does everybody on the other branch
    await saved(id, [pay('# by an admin')], olivia)
    await saved(next.id, [pay('# on next')], mia)
    expect((await recorded('studio.branch.rules_changed', id)).map(({ details }) => details)).toEqual([{ branchId: id, protected: true, mayRelease: true }])
    expect(refused(await rules(id, id, { protected: false, mayRelease: true }, { protected: false, mayRelease: true }, adam), 409, 'conflict').reason).toBe('changed_meanwhile')
  })

  test('a project of some people: a branch is as shut as the project, also when it is shut later, and has its members', async () => {
    const id = await s.project('Shut')
    const next = await made(id, 'a-word-that-nobody-guesses')
    await s.shut(id, [[mia, 'look']])
    const later = await made(id, 'later')
    for (const one of [id, next.id, later.id]) {
      expect([one, (await s.call(victor, 'GET', `/projects/${one}`)).status, (await s.call(victor, 'GET', `/projects/${one}/branches`)).status]).toEqual([one, 404, 404])
      refused(await save(one, [pay('# may only look')], mia), 403, 'forbidden')
      expect((await s.access(one)).entries.map(({ who }) => who.id).sort()).toEqual([eddie.userId, mia.userId].sort())
    }
    refused(await make(id, { name: 'x' }, mia), 403, 'forbidden')
    // the members page of a branch is that of the project
    await s.ok(eddie, 'POST', `/projects/${next.id}/access/people`, { kind: 'person', id: victor.userId, may: 'look' })
    expect((await s.call(victor, 'GET', `/projects/${later.id}`)).status).toBe(200)
    for (const [who, wants] of [[grace, 404], [null, 401]] as const) for (const one of [id, next.id]) {
      const answers = await Promise.all([s.call(who, 'GET', `/projects/${one}/branches`), s.call(who, 'POST', `/projects/${one}/branches`, { name: 'x' }), s.call(who, 'DELETE', `/projects/${id}/branches/${next.id}?version=1`)])
      expect(answers.map(({ status }) => status)).toEqual([wants, wants, wants])
      expect(answers.map(({ text }) => text).join('')).not.toContain('nobody-guesses')
    }
  })

  test('the title is one for all, a branch stands in no list and no count, and the project page of each says which', async () => {
    const before = (await titles()).length
    const id = await s.project('Listed')
    const next = await made(id, 'next')
    expect((await titles()).filter((title) => title === 'Listed')).toEqual(['Listed'])
    expect((await titles()).length).toBe(before + 1)
    await s.ok(eddie, 'PATCH', `/projects/${next.id}`, { title: 'Listed anew', description: 'For both' })
    expect([await project(id), await project(next.id)].map(({ title, description }) => [title, description])).toEqual([['Listed anew', 'For both'], ['Listed anew', 'For both']])
    const agents = JSON.stringify(await s.ok(eddie, 'GET', '/agents'))
    expect(agents).not.toContain(next.id)
  })

  test('without the switch there are no routes, a branch that is there stays as it is, and what is protected stays protected', async () => {
    const id = await s.project('Switched off', adam)
    await made(id, 'next')
    await s.ok(adam, 'PUT', `/projects/${id}/branches/${id}/rules`, { protected: true, mayRelease: true, was: { protected: false, mayRelease: true } })
    const key = 'studio.gaps.lib'
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: false }}::jsonb, now(), 'test')`
    await s.w.deps.flags.refresh()
    try {
      expect((await s.call(eddie, 'GET', `/projects/${id}/branches`)).body.error.details).toEqual({ flag: 'studio.gaps.lib' })
      refused(await make(id, { name: 'x' }), 403, 'feature_disabled')
      expect(refused(await save(id, [pay('# around it')]), 409, 'conflict').reason).toBe('protected')
    } finally {
      await s.w.t.admin`delete from feature_flags where key = ${key}`
      await s.w.deps.flags.refresh()
    }
  })
})

describe('deleting', () => {
  test('a branch goes, its name is free, and it comes back with everything for 30 days', async () => {
    const id = await s.project('Gone')
    const next = await made(id, 'next')
    await saved(next.id, [pay('# only here')], mia)
    const gone = (branchId: string, version: number, who = eddie) => s.call(who, 'DELETE', `/projects/${id}/branches/${branchId}?version=${version}`)
    expect(refused(await gone(next.id, 1), 409, 'conflict')).toEqual({ reason: 'newer_version', currentVersion: 2 })
    expect(refused(await gone(id, 1), 409, 'conflict').reason).toBe('is_main')
    expect(refused(await s.call(eddie, 'DELETE', `/projects/${next.id}`), 409, 'conflict')).toEqual({ reason: 'is_branch', main: id })
    refused(await gone(next.id, 2, victor), 403, 'forbidden')
    expect((await gone(next.id, 2)).status).toBe(204)
    refused(await gone(next.id, 2), 404, 'not_found')
    expect((await s.call(eddie, 'GET', `/projects/${next.id}`)).status).toBe(404)
    const now = await list(id)
    expect([now.branches.length, now.deleted.map(({ name, deleted }) => [name, deleted!.by!.id])]).toEqual([1, [['next', eddie.userId]]])

    const second = await made(id, 'next')
    const back = () => s.call(eddie, 'POST', `/projects/${id}/branches/${next.id}/bring-back`)
    expect(StudioBranchConflict.parse(refused(await back(), 409, 'conflict')).reason).toBe('name_taken')
    await s.ok(eddie, 'PATCH', `/projects/${id}/branches/${second.id}`, { name: 'after', was: 'next' })
    expect(StudioBranch.parse((await back()).body)).toMatchObject({ name: 'next', version: 2, ahead: 1, deleted: null })
    expect((await back()).status).toBe(200)
    expect((await filesOf(next.id))[FILE.path]).toContain('# only here')
    expect([(await recorded('studio.branch.deleted', id)).map(({ details }) => details), (await recorded('studio.branch.brought_back', id)).length]).toEqual([[{ branchId: next.id, version: 2, ahead: 1 }], 1])
  })

  test('200 branches are the most, and their list comes at once', async () => {
    const id = await s.project('Two hundred')
    await made(id, 'b-1')
    // what the route does, 198 times
    await s.w.t.admin`with one as (select * from studio_projects where branch_of = ${id}), more as (
        insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by, branch_of, branch_name)
        select gen_random_uuid(), org_id, title, description, 1, file_count, size_bytes, size_bytes, created_by, branch_of, 'b-' || n from one, generate_series(2, 199) n returning id, org_id, created_by),
      v as (insert into studio_versions (org_id, project_id, version, made_by, created_by, message, joined, file_count, size_bytes, changed_count) select org_id, id, 1, 'person', created_by, '', false, 1, 10, 0 from more)
      insert into studio_branches (org_id, project_id, made_from, made_from_name, made_from_version, main_version, own_version, made_by, made_at) select org_id, id, ${id}, 'main', 1, 1, 1, created_by, now() from more`
    const start = performance.now()
    expect((await list(id)).branches.length).toBe(L.branches)
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(refused(await make(id, { name: 'one-more' }), 422, 'limit_reached')).toEqual({ limit: 'studio_branches', max: L.branches })
  })

  // the last one: everybody is signed out after a month
  test('the project goes with all its branches and comes back with those that went with it. After 30 days all are gone', async () => {
    const id = await s.project('All of it')
    const [one, two, before] = [await made(id, 'one'), await made(id, 'two'), await made(id, 'before')]
    await s.ok(eddie, 'DELETE', `/projects/${id}/branches/${before.id}?version=1`)
    s.w.clock.now += 1_000
    await s.ok(eddie, 'DELETE', `/projects/${id}`)
    for (const { id: gone } of [one, two]) expect((await s.call(eddie, 'GET', `/projects/${gone}`)).status).toBe(404)
    expect(refused(await s.call(eddie, 'POST', `/projects/${one.id}/bring-back`), 409, 'conflict').reason).toBe('is_branch')
    await s.ok(eddie, 'POST', `/projects/${id}/bring-back`)
    const now = await list(id)
    expect([now.branches.map(({ name }) => name).sort(), now.deleted.map(({ name }) => name)]).toEqual([['main', 'one', 'two'], ['before']])

    s.w.clock.now += 1_000
    await s.ok(eddie, 'DELETE', `/projects/${id}`)
    s.w.clock.now += 31 * DAY
    expect(goneBefore(s.w.clock.now) < new Date(s.w.clock.now)).toBe(true)
    const purged = await purgeDeletedProjects(s.w.t.db, s.w.clock.now)
    expect([purged.failed, purged.gone >= 4]).toEqual([[], true])
    for (const table of ['studio_branches', 'studio_versions', 'studio_files']) expect((await s.w.t.admin`select 1 from ${s.w.t.admin(table)} where project_id = any(${s.w.t.admin.array([id, one.id, two.id, before.id], 'UUID')})`).length).toBe(0)
    expect((await s.w.t.admin`select 1 from studio_projects where id = ${id} or branch_of = ${id}`).length).toBe(0)
  })
})
