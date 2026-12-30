/**
 * BLD-8 on PostgreSQL: what a new branch takes along of the one that it is made from (the map with what people approved, settled cases with the locked
 * ones, the marked cases of a step), that both go their own ways after it, and that no second person is left out by way of a branch.
 *
 * Run by `bun run test:platform studio/branches/__tests__/taken-along` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioBranch } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { classesWorld, type ClassesWorld } from '../../classes/__tests__/classes-world.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { ENTRIES, HEAD, releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'

setDefaultTimeout(120_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'second', Person>
let c: ClassesWorld
beforeAll(async () => {
  ;[r, c] = await Promise.all([releasesWorld('branches-along'), classesWorld('branches-classes')])
  A = { ...r.m.c.members.A, second: await r.m.w.signIn(uniqueEmail('second', 'a.test')) }
  await addMember(r.m.w, r.m.c.orgA.id, A.second, 'admin')
  await r.haveKey()
}, 180_000)
beforeEach(() => {
  r.m.w.clock.now += 61_000
})
afterAll(async () => {
  closePackageReading()
  await Promise.all([r?.m.w.close(), c?.j.m.w.close()])
}, 60_000)

let names = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: branches-${++names}`) } : file))
const good = (answer: Answer, status = 200): any => {
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([status, expect.any(String)])
  return answer.body
}
const branch = async (id: string, name = 'next', body: Record<string, unknown> = {}, who = A.editor): Promise<StudioBranch> => StudioBranch.parse(good(await r.call(who, 'POST', id, '/branches', { name, ...body }), 201))
const rules = async (id: string, branchId: string, mayRelease: boolean): Promise<void> => void good(await r.call(A.owner, 'PUT', id, `/branches/${branchId}/rules`, { protected: false, mayRelease, was: { protected: false, mayRelease: !mayRelease } }))
const states = async (id: string): Promise<Record<string, string>> => Object.fromEntries((await r.m.map(id, '?state=all')).entries.map((one) => [`${one.kind}/${one.id}`, one.state]))
const APPROVED = Object.fromEntries(ENTRIES.map((key) => [key, 'approved']))
const RULE = 'ontology/rules/refund-allowed.yaml'
const nameOf = (userId: string | undefined): string => Object.entries(A).find(([, one]) => one.userId === userId)?.[0] ?? String(userId)
const writers = async (id: string): Promise<string[]> => (await r.page(id)).editors.people.map(({ person }) => nameOf(person.id)).sort()

describe('the map', () => {
  test('stays approved with its history, and what somebody changes then waits on that branch alone', async () => {
    const id = await r.approved(named())
    expect(await states(id)).toEqual(APPROVED)
    const next = await branch(id)
    expect(await states(next.id)).toEqual(APPROVED)
    const [here, there] = [await r.m.entry(id, 'rule/refund-allowed'), await r.m.entry(next.id, 'rule/refund-allowed')]
    expect(there.history.map(({ decision, person, at }) => [decision, person?.id, at])).toEqual(here.history.map(({ decision, person, at }) => [decision, person?.id, at]))
    expect([there.digest, there.revision]).toEqual([here.digest, here.revision])

    const rule = (await r.m.file(next.id, RULE))!
    await r.m.save(next.id, [{ path: RULE, content: rule.replace(/^title: .*$/m, 'title: Another rule on next') }])
    expect((await states(next.id))['rule/refund-allowed']).not.toBe('approved')
    expect(await states(id)).toEqual(APPROVED)
    await r.m.approve(next.id, 'rule/refund-allowed')
    expect([await states(next.id), await states(id)]).toEqual([APPROVED, APPROVED])
    expect((await r.m.entry(id, 'rule/refund-allowed')).content).toMatchObject({ title: here.content.title })
  })

  test('made from an older version: what was said there about other words does not count', async () => {
    const id = await r.approved(named())
    const { version } = await r.page(id)
    const rule = (await r.m.file(id, RULE))!
    await r.m.save(id, [{ path: RULE, content: rule.replace(/^title: .*$/m, 'title: The newer words') }, { path: 'ontology/objects/later.yaml', content: 'id: later\ntitle: Later\ndescription: Came after it.\nowner: role:service-lead\nstate: draft\nfields: { number: { type: string } }\n' }])
    await r.m.approve(id, 'rule/refund-allowed')
    const old = await branch(id, 'old', { version })
    const now = await states(old.id)
    expect([now['rule/refund-allowed'] === 'approved', 'object/later' in now]).toEqual([false, false])
    expect(await r.m.file(old.id, RULE)).toBe(rule)
    // the others have the same words, so what was approved holds
    expect(now['object/invoice']).toBe('approved')
  })
})

describe('cases', () => {
  test('settled ones go along with the locked ones, which stay locked, and each branch then settles its own', async () => {
    const id = await r.approved(named())
    const locked = await r.lockedCases(id)
    const next = await branch(id)
    const tests = async (project: string, who: Person, part: string) => r.call(who, 'GET', project, `/tests/files?part=${part}`)
    expect(good(await tests(next.id, A.admin, 'locked')).tests).toEqual(locked)
    expect((await tests(next.id, A.editor, 'locked')).status).toBe(403)
    const sets = async (project: string) => good(await r.call(A.admin, 'GET', project, '/tests')).sets as Array<{ id: string; title: string; counts: unknown }>
    const [[mine], [theirs]] = [await sets(id), await sets(next.id)]
    expect([theirs!.title, theirs!.counts, theirs!.id === mine!.id]).toEqual([mine!.title, mine!.counts, false])
    good(await r.call(A.admin, 'DELETE', next.id, `/tests/sets/${theirs!.id}`), 204)
    expect([(await sets(next.id)).length, (await sets(id)).length]).toEqual([0, 1])
    // the number of one branch leads nowhere on the other
    expect((await r.call(A.admin, 'GET', next.id, `/tests/sets/${mine!.id}/cases`)).status).toBe(404)
  })

  test('marked cases of a step go along with their texts, and are encrypted for their new ids', async () => {
    const id = await c.project()
    await c.letters(id, ['order', 'question', null])
    const { id: next } = StudioBranch.parse(await c.j.ok(c.A.editor, 'POST', `/projects/${id}/branches`, { name: 'next' }, 201))
    const [here, there] = [await c.state(id), await c.state(next)]
    expect(there.cases.map(({ excerpt, class: said }) => [excerpt, said]).sort()).toEqual(here.cases.map(({ excerpt, class: said }) => [excerpt, said]).sort())
    expect(new Set([...here.cases, ...there.cases].map((one) => one.id)).size).toBe(6)
    const first = there.cases.find(({ class: said }) => said === 'order')!
    expect((await c.mark(next, first.id, 'other', 'order')).of).toContain('Jonas Weber')
    expect((await c.state(id)).cases.filter(({ class: said }) => said === 'other')).toEqual([])
  })
})

describe('releases', () => {
  test('only the main one is released for the real work at first. The page, the request and the API say the same, and tests are open', async () => {
    const id = await r.approved(named())
    const next = await branch(id)
    await r.addReport(next.id)
    expect(await r.missing(next.id)).toEqual(['branch'])
    const need = (await r.page(next.id)).needs.find(({ code }) => code === 'branch')
    expect(need).toEqual({ code: 'branch', ok: false, message: expect.stringContaining('"next"'), branch: 'next' })
    const { version } = await r.page(next.id)
    const conflict = await r.conflict(r.call(A.editor, 'POST', next.id, '/releases', { version, words: 'Around the rule.' }))
    expect(conflict).toMatchObject({ reason: 'not_ready', needs: [{ code: 'branch' }] })
    // for tests: an Owner or Admin
    const tried = await r.ask(next.id, { forTests: true }, A.admin)
    expect(tried).toMatchObject({ forTests: true, state: 'approved', branch: { id: next.id, name: 'next' } })
    expect((await r.sign(next.id, tried.id)).state).toBe('published')

    await rules(id, next.id, true)
    expect(await r.missing(next.id)).toEqual([])
    const asked = await r.ask(next.id)
    // somebody takes it back while it waits: neither the approval nor the signature goes through
    await rules(id, next.id, false)
    expect((await r.conflict(r.call(await r.fresh(A.admin), 'POST', next.id, `/releases/${asked.id}/approve`, { words: 'Looked at.', report: (await r.page(next.id)).report!.id, wroteNone: false }))).needs!.map(({ code }) => code)).toEqual(['branch'])
    await rules(id, next.id, true)
    expect((await r.approve(next.id, asked.id)).state).toBe('approved')
    await rules(id, next.id, false)
    const { key } = await r.key()
    expect((await r.conflict(r.call(await r.fresh(A.owner), 'POST', next.id, `/releases/${asked.id}/sign`, { keyId: key!.id }))).needs!.map(({ code }) => code)).toEqual(['branch'])

    // the list of each branch has those of all, and says from which
    const lists = [await r.list(id), await r.list(next.id)]
    expect(lists[0]).toEqual(lists[1]!)
    expect(lists[0]!.releases.map(({ branch: from, forTests }) => [from?.name, forTests])).toEqual([['next', false], ['next', true]])
  })

  test('a number is one for all branches, and a branch is compared with the last release of the one that it was made from', async () => {
    const id = await r.ready(named())
    const first = await r.ask(id)
    await r.approve(id, first.id)
    await r.sign(id, first.id)
    const next = await branch(id)
    await rules(id, next.id, true)
    const page = await r.page(next.id)
    expect(page.before).toEqual({ id: first.id, version: first.version, digest: first.digest, projectVersion: first.projectVersion, branch: { id, name: 'main' } })
    // nobody has written anything since
    expect(page.editors).toEqual({ people: [], unknown: [] })
    expect(page.needs.find(({ code }) => code === 'number')).toMatchObject({ ok: false, problem: 'taken', same: true, elsewhere: null })
    await r.number(next.id, '9.0.0')
    expect(await writers(next.id)).toEqual(['editor'])
    await r.addReport(next.id)
    const second = await r.ask(next.id)
    await r.approve(next.id, second.id)
    await r.sign(next.id, second.id)
    // the main one goes on, and the number is taken there too
    await r.number(id, '9.0.0')
    expect((await r.page(id)).needs.find(({ code }) => code === 'number')).toMatchObject({ ok: false, problem: 'taken', elsewhere: null })
    expect((await r.get(next.id, second.id)).before).toMatchObject({ id: first.id, branch: { id, name: 'main' } })
    // the release stays when its branch goes
    expect((await r.refused(r.call(A.editor, 'DELETE', id, `/branches/${next.id}?version=${(await r.page(next.id)).version}`))).details).toEqual({ reason: 'has_releases' })
  })

  test('nobody approves their own words by way of a branch: those who wrote them go along, and whoever makes it has written none', async () => {
    const id = await r.ready(named())
    // the second Admin wrote something that nobody has released
    await r.m.save(id, [{ path: HEAD, content: (await r.m.file(id, HEAD))!.replace(/^title: .*$/m, 'title: Written by the second') }], [], A.second)
    const before = await writers(id)
    expect(before).toContain('second')
    const next = await branch(id, 'next', {}, A.admin)
    await rules(id, next.id, true)
    expect(await writers(next.id)).toEqual(before)
    await r.addReport(next.id)
    const asked = await r.ask(next.id)
    const report = (await r.page(next.id)).report!.id
    expect((await r.refused(r.call(await r.fresh(A.second), 'POST', next.id, `/releases/${asked.id}/approve`, { words: 'Looked at.', report, wroteNone: true }))).status).toBe(403)
    // and a branch of the branch does not lose them either
    const child = await branch(next.id, 'child', {}, A.admin)
    expect(await writers(child.id)).toEqual(before)
    expect((await r.approve(next.id, asked.id, A.owner)).state).toBe('approved')
  })
})
