/**
 * A change that was tried after real work goes into another branch of the project (END-2): when the main one is protected, or when somebody wants to test it first. The finding is repaired when
 * that branch comes in. The Runtime is made up. Run by `bun run test:platform studio/improve/__tests__/into-branches` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioFindingsReport, StudioImproveChangeLook, StudioImproveDecision } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { promotionsWorld, refused } from '../../promotions/__tests__/promotions-world.ts'
import { DAY_MS, findingsWorld, type FindingsWorld, type Improve } from './findings-world.ts'

setDefaultTimeout(60_000)
const NAME = 'Reads the amount of the old form'
const AGENT = 'agents/refunds.yaml'
const SAYS = 'The amount stands under "Total" since the form of January.'

let w: FindingsWorld
let p: ReturnType<typeof promotionsWorld>
beforeAll(async () => {
  w = await findingsWorld('into-branches')
  p = promotionsWorld({ call: (who, method, path, body) => w.j.call(who!, method, path, body as object) }, w.A.editor)
})
beforeEach(async () => {
  await w.after(DAY_MS)
  await w.anew()
})
afterAll(async () => w?.close())

const at = (rest: string) => `/projects/${w.project}/improve${rest}`
/** A finding with a proposal that helps. */
async function proposed(name = NAME): Promise<{ groupId: string; findingId: string; changeId: string }> {
  const one = w.group(name, [2, 3])
  await w.look([one])
  const { finding: { id: findingId } } = await w.finding(name)
  const { id: changeId } = await w.j.ok(w.A.editor, 'POST', at('/changes'), { findingId, version: await p.newest(w.project), usd: '1.00', ways: 1 }, 201)
  await w.tried(await w.order<Improve>('improve'))
  return { groupId: one.id, findingId, changeId }
}
const press = async (changeId: string, into?: object, who: Person = w.A.editor, newestVersion?: number): Promise<Answer> =>
  w.j.call(who, 'POST', at(`/changes/${changeId}/take`), { newestVersion: newestVersion ?? (await p.newest(w.project)), ...(into && { into }) })
async function take(changeId: string, into?: object, who?: Person): Promise<StudioImproveDecision> {
  const answer = await press(changeId, into, who)
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return StudioImproveDecision.parse(answer.body)
}
const looked = async (changeId: string) => StudioImproveChangeLook.parse(await w.j.ok(w.A.viewer, 'GET', at(`/changes/${changeId}`)))
const history = async (id: string) => (await w.get(id)).events.map(({ what }) => what)
/** Somebody changes the other agent. */
const otherwise = async (project: string): Promise<number> => p.save(project, [{ path: 'agents/letters.yaml', content: (await p.files(project))['agents/letters.yaml']!.replace('title: Letters', 'title: Letters of customers') }])
const has = async (project: string) => (await p.files(project))[AGENT]!.includes(SAYS)

describe('a proposal', () => {
  test('goes into a new branch when the project is protected, and repairs its finding when that one comes in', async () => {
    const { groupId, findingId, changeId } = await proposed()
    await p.protect(w.project, w.project, w.A.admin)
    expect(refused(await press(changeId), 409, 'conflict')).toMatchObject({ reason: 'protected' })
    const { branch, version, ...decision } = await take(changeId, { name: 'repair/new-form' })
    expect(decision).toMatchObject({ decision: 'taken', by: { id: w.A.editor.userId }, reason: null })
    expect(branch).toEqual({ id: expect.any(String), name: 'repair/new-form', arrivedIn: null })
    const id = branch!.id!
    expect([await has(id), await has(w.project), await p.newest(id), await p.newest(w.project)]).toEqual([true, false, version!, 1])
    // nothing is repaired here yet, and somebody works on it
    expect((await w.get(findingId)).finding).toMatchObject({ state: 'working', repairedIn: null, change: { id: changeId, decision: 'taken', branch: { id, name: 'repair/new-form', version } } })
    expect((await w.get(findingId)).events[0]).toMatchObject({ what: 'taken', version, branch: 'repair/new-form', by: { id: w.A.editor.userId } })
    expect(await looked(changeId)).toMatchObject({ isOutdated: false, files: [{ path: AGENT }], decision: { branch: { id } } })
    // pressed twice, with another name too: it stays as it is
    expect(await take(changeId, { name: 'another-name' })).toMatchObject({ version, branch: { id } })
    expect((await p.branches(w.project)).branches.map(({ name }) => name).sort()).toEqual(['main', 'repair/new-form'])
    await w.j.refused(w.A.editor, 'POST', at(`/changes/${changeId}/refuse`), { why: 'After all not.' }, 409, 'conflict')
    // until then the old release goes on with it, and nobody writes a second change
    await w.after(DAY_MS)
    await w.look([{ ...w.group(NAME, [2, 3, 4]), id: groupId }])
    expect((await w.get(findingId)).finding).toMatchObject({ state: 'working', cases: 9 })

    const asked = await p.bring(id, w.project)
    expect([asked.state, (await w.get(findingId)).finding.state]).toEqual(['asked', 'working'])
    const said = await p.step(w.project, asked.id, 'answer', w.A.admin, { said: 'yes', target: 1 })
    expect([said.status, said.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    expect([await has(w.project), await p.newest(w.project)]).toEqual([true, 2])
    const { finding, events } = await w.get(findingId)
    expect(finding).toMatchObject({ state: 'repaired', repairedIn: 2, change: { decision: 'taken', branch: null } })
    expect(events[0]).toMatchObject({ what: 'arrived', version: 2, branch: 'repair/new-form', by: { id: w.A.admin.userId }, changeId })
    expect(await looked(changeId)).toMatchObject({ isOutdated: false, decision: { version, branch: { id, arrivedIn: 2 } }, files: [{ path: AGENT }] })

    // from now on it is watched as every other repair
    await w.released('1.1.0', { projectVersion: 2 })
    await w.after(DAY_MS)
    const last = new Date(w.j.m.w.clock.now - 60_000).toISOString()
    await w.look([{ ...w.group(NAME, [2, 3, 4, 1], {}, { versions: [{ version: '1.1.0', cases: 1, last }] }), id: groupId }])
    expect((await w.get(findingId)).finding).toMatchObject({ state: 'back', repairedIn: null })
    expect((await history(findingId)).slice(0, 3)).toEqual(['back', 'arrived', 'taken'])
  })

  test('goes into a branch that is there, with the version that the person sees, and arrives by way of a third one', async () => {
    const { findingId, changeId } = await proposed()
    const [draft, test] = [await p.branch(w.project, 'draft'), await p.branch(w.project, 'test')]
    const version = await p.newest(draft)
    expect(refused(await press(changeId, { branchId: draft, version: version + 1 }), 409, 'conflict')).toMatchObject({ reason: 'changed' })
    refused(await press(changeId, { branchId: crypto.randomUUID(), version }), 404, 'not_found')
    expect(await take(changeId, { branchId: draft, version })).toMatchObject({ version: version + 1, branch: { id: draft, name: 'draft', arrivedIn: null } })
    expect((await p.bring(draft, test)).state).toBe('done')
    expect((await w.get(findingId)).finding.state).toBe('working')
    // what somebody else does in the project does not repair it
    await otherwise(w.project)
    expect((await w.get(findingId)).finding.state).toBe('working')
    expect((await p.bring(test, w.project)).state).toBe('done')
    const newest = await p.newest(w.project)
    expect((await w.get(findingId)).finding).toMatchObject({ state: 'repaired', repairedIn: newest })
    expect((await looked(changeId)).decision!.branch).toEqual({ id: draft, name: 'draft', arrivedIn: newest })
  })

  test('does not arrive with a version of the branch from before it', async () => {
    const { findingId, changeId } = await proposed()
    const draft = await p.branch(w.project, 'draft')
    const before = await otherwise(draft)
    const asked = await p.bring(draft, w.project)
    expect(asked.state).toBe('done')
    await take(changeId, { branchId: draft, version: before })
    // what is brought back takes nothing along either
    await p.undo(asked)
    expect([await has(w.project), (await w.get(findingId)).finding.state]).toEqual([false, 'working'])
    await p.bring(draft, w.project)
    expect([await has(w.project), (await w.get(findingId)).finding.state]).toEqual([true, 'repaired'])
  })

  test('that went into a branch that somebody deleted can be decided again', async () => {
    const { findingId, changeId } = await proposed()
    const { branch, version } = await take(changeId, { name: 'gone-soon' })
    await w.j.ok(w.A.editor, 'DELETE', `/projects/${w.project}/branches/${branch!.id}?version=${version}`, undefined, 204)
    const { decision, isOutdated } = await looked(changeId)
    expect([decision!.branch, isOutdated]).toEqual([{ id: null, name: 'gone-soon', arrivedIn: null }, false])
    // it counts for nothing any more: it waits for a person, there and in the list
    expect((await w.get(findingId)).finding.change).toMatchObject({ decision: null, branch: null })
    expect((await w.j.ok(w.A.viewer, 'GET', at(''))).changes).toMatchObject([{ id: changeId, decision: null }])
    const again = await take(changeId)
    expect(again).toMatchObject({ decision: 'taken', version: 2, branch: null })
    expect((await w.get(findingId)).finding).toMatchObject({ state: 'repaired', repairedIn: 2 })
    expect((await w.j.ok(w.A.viewer, 'GET', at(''))).decisions).toHaveLength(1)

    await w.anew()
    const other = await proposed('Forgets the greeting')
    const lost = await take(other.changeId, { name: 'gone-too' })
    await w.j.ok(w.A.editor, 'DELETE', `/projects/${w.project}/branches/${lost.branch!.id}?version=${lost.version}`, undefined, 204)
    expect(await w.j.ok(w.A.editor, 'POST', at(`/changes/${other.changeId}/refuse`), { why: 'It was no good idea.' })).toMatchObject({ decision: 'refused', branch: null })
  })

  test('that somebody has said something else about in the meantime keeps what they said', async () => {
    const { findingId, changeId } = await proposed()
    const { branch } = await take(changeId, { name: 'draft' })
    await w.say(findingId, { state: 'dismissed', why: 'The old form is not used any more.' })
    await p.bring(branch!.id!, w.project)
    expect((await w.get(findingId)).finding.state).toBe('dismissed')
    expect((await history(findingId))[0]).toBe('arrived')
  })

  test('is a repair in the report on the day on which it arrives', async () => {
    const { changeId } = await proposed()
    const { branch } = await take(changeId, { name: 'draft' })
    const repaired = async () => StudioFindingsReport.parse(await w.j.ok(w.A.owner, 'GET', `/findings/report?projectId=${w.project}`)).sums.repaired
    expect(await repaired()).toBe(0)
    await w.after(DAY_MS)
    await p.bring(branch!.id!, w.project)
    expect(await repaired()).toBe(1)
  })
})

describe('nobody', () => {
  test('gets around a right or the switch with it, and what is refused has changed nothing', async () => {
    const { changeId } = await proposed()
    await p.branch(w.project, 'taken')
    const shut = await p.branch(w.project, 'shut')
    await p.protect(w.project, shut, w.A.admin)
    refused(await press(changeId, { name: 'mine' }, w.A.viewer), 403, 'forbidden')
    expect(refused(await press(changeId, { name: 'Taken' }), 409, 'conflict')).toMatchObject({ reason: 'name_taken' })
    expect(refused(await press(changeId, { name: 'taken/deeper' }), 409, 'conflict')).toMatchObject({ reason: 'name_meets' })
    expect(refused(await press(changeId, { branchId: shut, version: await p.newest(shut) }), 409, 'conflict')).toMatchObject({ reason: 'protected' })
    expect(refused(await press(changeId, { name: 'late' }, w.A.editor, 7), 409, 'conflict')).toMatchObject({ reason: 'changed' })
    for (const into of [{ name: 'a b' }, { name: '' }, { branchId: shut }, { name: 'x', branchId: shut, version: 1 }, {}]) refused(await press(changeId, into), 400, 'validation_failed')
    expect([(await looked(changeId)).decision, (await p.branches(w.project)).branches.map(({ name }) => name).sort()]).toEqual([null, ['main', 'shut', 'taken']])
    // whoever is in another organisation does not even hear that it is there
    refused(await w.j.m.w.call(w.j.m.c.members.B.owner, 'POST', `/api/v1/orgs/${w.j.m.c.orgB.id}/studio${at(`/changes/${changeId}/take`)}`, { newestVersion: 1, into: { name: 'x' } }), 404, 'not_found')
  })

  test('takes one over into a branch while there are none, and into the project as before', async () => {
    const { changeId } = await proposed()
    const { admin } = w.j.m.w.t
    const key = 'studio.gaps.lib'
    await admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: false }}::jsonb, now(), 'test')`
    await w.j.m.w.deps.flags.refresh()
    try {
      expect(refused(await press(changeId, { name: 'draft' }), 403, 'feature_disabled')).toMatchObject({ flag: key })
      expect(await take(changeId)).toMatchObject({ version: 2, branch: null })
    } finally {
      await admin`delete from feature_flags where key = ${key}`
      await w.j.m.w.deps.flags.refresh()
    }
    expect((await p.branches(w.project)).branches).toHaveLength(1)
  })

  test('takes it over a second time when two people press at the same moment', async () => {
    const { changeId } = await proposed()
    const both = await Promise.all([press(changeId, { name: 'one' }), press(changeId, { name: 'two' }, w.A.admin)])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect(both[0]!.body.branch).toEqual(both[1]!.body.branch)
    expect((await p.branches(w.project)).branches).toHaveLength(2)
  })
})
