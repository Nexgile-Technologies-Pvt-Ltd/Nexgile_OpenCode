/** Who has copies of the company map, as its page "Versions" shows it, and what becomes of a copy when the map moves on (CMP-5). Run by `bun run test:platform studio/company-map/__tests__/uses`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { REST_MS, tellDue, tellEnv } from '../../../company-map/versions/tell.ts'
import { purgeProject } from '../../projects/purge.ts'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, fill, type CopiesWorld } from './copies-world.ts'

setDefaultTimeout(60_000)

let t: CopiesWorld
let m: CopiesWorld['m']
beforeAll(async () => {
  t = await copiesWorld('map-uses')
  ;({ m } = t)
}, 120_000)
beforeEach(async () => {
  await t.empty()
  await fill(t)
})
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})
const base = (rest: string) => `/projects/${rest}`
/** Which project uses the entry, whether it is behind, and whether the version that is said is the one that counts. */
const seen = async (name: string, who = m.owner) => (await t.uses(name, who)).map(({ title, isBehind }) => `${title}${isBehind ? ' behind' : ''}`).sort()

describe('who uses an entry', () => {
  test('a project is there from the moment that it has a copy, and behind when another text counts; its own version is the last one in which its copies counted', async () => {
    const id = await t.project()
    expect(await seen('number/turnover')).toEqual([])
    await t.take(id, ['number/turnover'])
    await t.take(id, ['object/customer'])
    const [use] = await t.uses('number/turnover', m.owner)
    const { map } = await t.ofProject(id, m.owner)
    expect(use).toMatchObject({ part: 'studio', id, title: 'Sales desk', path: `/studio/projects/${id}/map`, isBehind: false, version: map })
    expect([await seen('object/customer'), await seen('link/belongs-to')]).toEqual([['Sales desk'], []])

    // another entry: the project goes along with the newest version
    await m.addApproved('word/customer', { title: 'Customer', stands_for: { thing: 'customer' } }).catch(() => null)
    await m.addApproved('number/orders', { title: 'Orders', formula: 'count()', unit: undefined })
    const last = (await t.ofProject(id, m.owner)).map
    await t.change('number/turnover', { formula: 'sum(amount) * 2' })
    expect(await seen('number/turnover')).toEqual(['Sales desk behind'])
    expect((await t.uses('number/turnover', m.owner))[0]!.version).toEqual(last)
    // the table under it is as it was
    expect(await seen('object/invoice')).toEqual(['Sales desk'])
    await t.take(id, [])
    expect(await seen('number/turnover')).toEqual(['Sales desk'])

    // a copy that somebody deletes is none any more, and one that comes back with an older version is one again
    const version = await t.version(id)
    await t.save(id, [], ['ontology/numbers/turnover.yaml'])
    expect([await seen('number/turnover'), await seen('object/invoice')]).toEqual([[], ['Sales desk']])
    await t.ok(m.editor, 'POST', base(`${id}/versions/${version}/restore`), { base: version + 1 })
    expect(await seen('number/turnover')).toEqual(['Sales desk'])
  })

  test('somebody else is responsible in the map, or others see the rows there: that is for each project to say, so none of them is behind', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'])
    await m.decide('number/turnover', { decision: 'give', owner: `person:${m.admin.userId}`, revision: (await m.entry('number/turnover')).revision } as never, m.owner)
    const { questions } = (await m.entry('object/invoice', m.owner)).content as { questions: object }
    await t.change('object/invoice', { questions: { ...questions, rows: [{ who: 'role:finance', all: true }] } })
    expect((await m.entry('number/turnover')).content.owner).toBe(`person:${m.admin.userId}`)
    const { map, copyOf, copies } = await t.ofProject(id, m.owner)
    expect([copyOf, copies.map(({ state }) => state)]).toEqual([map, ['same', 'same']])
    for (const name of ['number/turnover', 'object/invoice']) expect([name, await t.uses(name, m.owner)]).toMatchObject([name, [{ id, isBehind: false, version: map }]])
    // the formula is for everybody
    await t.change('number/turnover', { formula: 'sum(amount) * 2' })
    expect([await seen('number/turnover'), await seen('object/invoice')]).toEqual([['Sales desk behind'], ['Sales desk']])
  })

  test('the page of the map names the projects that somebody may open, with what is newer there, and counts no others', async () => {
    const [one, two] = [await t.project(), await t.project(undefined, m.editor, 'Key customers')]
    for (const id of [one, two]) await t.take(id, ['number/turnover'])
    await t.project(undefined, m.editor, 'Without a copy')
    await t.change('number/turnover', { formula: 'sum(amount) * 2' })
    const { projects, more, map } = await t.projects(m.owner)
    expect([projects.map(({ project, copies, newer, may }) => [project.title, copies, newer, may]), more]).toEqual([
      ['Key customers', 'Sales desk'].map((title) => [title, 2, { object: 0, thing: 0, link: 0, number: 1, word: 0, match: 0 }, { take: true, give: true }]), 0,
    ])
    expect([map!.number, projects[0]!.copyOf!.number]).toEqual([5, 4])

    await m.w.t.admin`update studio_projects set access = 'people' where id = ${two}`
    expect([(await t.projects(m.owner)).projects.map(({ project }) => project.title), (await t.projects(m.admin)).projects.map(({ project }) => project.title)]).toEqual([['Sales desk'], ['Sales desk']])
    expect((await t.projects()).projects).toHaveLength(2)
    expect(await seen('number/turnover', m.viewer)).toEqual([])
    // somebody who may not ask the source of it hears of no newer text
    expect((await t.projects(t.other)).projects.map(({ project, newer, copyOf }) => [project.title, newer.number, copyOf])).toEqual([['Sales desk', 0, null]])
    expect(await t.states(one, t.other)).toEqual(['number/turnover closed', 'object/invoice closed'])
  })

  test('a branch says nothing until the project has it, and a project that is deleted is nobody\'s use', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'])
    const { id: branch } = await t.ok(m.editor, 'POST', base(`${id}/branches`), { name: 'map' }, 201)
    await t.take(branch, ['object/customer'])
    await t.edit(branch, 'number/turnover', ['also: [sales]', 'also: [sales, our sales]'])
    expect([await seen('object/customer'), await seen('number/turnover'), (await t.projects(m.owner)).projects.length]).toEqual([[], ['Sales desk'], 1])
    // the project goes on to the newer text, and the branch comes with the older one and a change of its own
    await t.change('number/turnover', { formula: 'sum(amount) * 2' })
    await t.take(id, [])
    expect([await t.states(branch), await t.states(id)]).toEqual([['number/turnover newer changed', 'object/customer same', 'object/invoice same'], ['number/turnover same', 'object/invoice same']])
    await t.ok(m.editor, 'POST', base(`${branch}/promotions`), { into: id, way: 'direct', version: await t.version(branch), target: await t.version(id), message: 'Our word for it' }, 201)
    expect(await t.file(id, 'number/turnover')).toMatchObject({ formula: 'sum(amount) * 2', also: ['sales', 'our sales'] })
    expect([await t.states(id), await seen('number/turnover'), await seen('object/customer')]).toEqual([['number/turnover same changed', 'object/customer same', 'object/invoice same'], ['Sales desk'], ['Sales desk']])

    await t.ok(m.editor, 'DELETE', base(id), undefined, 204)
    expect([await seen('number/turnover'), (await t.projects(m.owner)).projects]).toEqual([[], []])
    await t.ok(m.editor, 'POST', base(`${id}/bring-back`), {})
    expect(await seen('number/turnover')).toEqual(['Sales desk'])
    await t.ok(m.editor, 'DELETE', base(id), undefined, 204)
    for (const one of [branch, id]) expect(await purgeProject((fn) => m.w.t.db.withOrg(m.c.orgA.id, fn, { name: 'test' }), one, () => true)).toBe(true)
    expect(await m.w.t.admin`select 1 from company_map_uses where org_id = ${m.c.orgA.id} and part = 'studio'`).toHaveLength(0)
  })

  test('a branch and its project that took two later texts of the map are joined: nobody is asked about the moment of a copy, only about words', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'])
    const { id: branch } = await t.ok(m.editor, 'POST', base(`${id}/branches`), { name: 'map' }, 201)
    const join = async () => t.call(m.editor, 'POST', base(`${branch}/promotions`), { into: id, way: 'direct', version: await t.version(branch), target: await t.version(id), message: 'The newest text' })
    await t.change('number/turnover', { title: 'Our turnover' })
    await t.take(id, [])
    await t.change('number/turnover', { also: ['sales', 'income'] })
    await t.take(branch, [])
    expect((await join()).status).toBe(201)
    expect([await t.states(id), await t.file(id, 'number/turnover')]).toMatchObject([['number/turnover same', 'object/invoice same'], { title: 'Our turnover', also: ['sales', 'income'] }])

    // the same place of both is for a person
    await t.change('number/turnover', { description: 'Without tax.' })
    await t.take(id, [])
    await t.change('number/turnover', { description: 'With tax.' })
    await t.take(branch, [])
    const { status, body } = await join()
    expect([status, body.error.details.conflicts.map(({ path }: { path: string[] }) => path)]).toEqual([409, [['description']]])
  })

  test('whoever made the project hears when a copy of it is behind, and not when it is as new as the map', async () => {
    const env = tellEnv(m.w.deps)
    const told = async () => {
      m.w.clock.now += REST_MS + 1_000
      await tellDue(env)
      const rows = await m.w.t.admin`with seen as (update notifications set archived_at = now() where org_id = ${m.c.orgA.id} and type = 'company_map.changed' and archived_at is null returning user_id, payload) select user_id, payload from seen`
      return (rows as unknown as Array<{ user_id: string; payload: { title: string; places: string[] } }>).map(({ user_id, payload }) => [user_id, payload.title, payload.places])
    }
    const [one, two] = [await t.project(undefined, m.owner), await t.project(undefined, m.owner, 'Key customers')]
    for (const id of [one, two]) await t.take(id, ['number/turnover'], {}, m.owner)
    await told()
    await t.change('number/turnover', { formula: 'sum(amount) * 2' })
    await t.take(two, [], {}, m.owner)
    expect(await told()).toEqual([[m.owner.userId, 'Turnover', ['Sales desk']]])
    expect(await told()).toEqual([])
    // who sees which rows is for the project to say, so there is nothing to take and nothing to hear. Another key of the table is for everybody
    const { questions } = (await m.entry('object/invoice', m.owner)).content as { questions: object }
    await t.change('object/invoice', { questions: { ...questions, rows: [{ who: 'role:finance', all: true }] } })
    expect(await told()).toEqual([])
    await t.change('object/invoice', { key: ['number', 'day'] })
    expect(await told()).toEqual([[m.owner.userId, 'Object invoice', ['Key customers', 'Sales desk']]])
  })
})

describe('what becomes of a copy', () => {
  test('of an entry that somebody took out of the map: it stays in the project, and says so', async () => {
    const id = await t.project()
    await t.take(id, ['link/belongs-to'])
    expect(await t.states(id)).toEqual(['link/belongs-to same', 'object/customer same', 'object/invoice same'])
    for (const name of ['number/turnover', 'link/belongs-to', 'object/customer']) {
      const { revision } = await m.entry(name, m.owner)
      await m.decide(name, { decision: 'take_out', revision, note: 'Nobody needs it.' }, m.owner)
    }
    expect(await t.states(id)).toEqual(['link/belongs-to gone', 'object/customer gone', 'object/invoice same'])
    expect((await t.effect(id, ['link/belongs-to'])).refused).toMatchObject([{ id: 'belongs-to', why: 'gone' }])
    expect((await t.effect(id, [])).entries).toEqual([])
    expect(await t.file(id, 'link/belongs-to')).toMatchObject({ id: 'belongs-to' })
  })

  test('one that somebody threw out of the project, and that came back with the same words as the copy of a later version, is as new as the map', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'])
    await t.edit(id, 'number/turnover', ['title: Turnover', 'title: Our turnover'])
    await t.give(id, ['number/turnover'])
    const { revision, proposals } = await m.entry('number/turnover')
    await m.decide('number/turnover', { decision: 'take', revision, proposal: proposals[0]!.digest }, m.owner)
    await m.approve('number/turnover')
    expect(await t.states(id)).toEqual(['number/turnover newer changed', 'object/invoice same'])
    await t.save(id, [], ['ontology/numbers/turnover.yaml'])
    expect(await t.states(id)).toEqual(['object/invoice same'])
    await t.take(id, ['number/turnover'])
    expect(await t.states(id)).toEqual(['number/turnover same', 'object/invoice same'])
    expect([(await t.effect(id, [])).entries, await seen('number/turnover')]).toEqual([[], ['Sales desk']])
  })

  test('an entry of the project with the same id and another meaning is never written over by itself', async () => {
    const id = await t.project()
    const content = 'id: turnover\ntitle: Our turnover\ndescription: Something else.\nobject: invoice\nformula: count()\nday: day\nstate: approved\nsource: { kind: person, ref: "person:x@a.test" }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n'
    await t.save(id, [{ path: 'ontology/numbers/turnover.yaml', content }])
    expect((await t.ofProject(id)).own).toMatchObject([{ id: 'turnover', inMap: true }])
    expect((await t.entries(id, '?kind=number')).entries).toMatchObject([{ id: 'turnover', here: 'own' }])
    expect(await seen('number/turnover')).toEqual([])
    const effect = await t.effect(id, ['number/turnover'])
    expect(effect.entries.find(({ id: entry }) => entry === 'turnover')).toMatchObject({ becomes: 'conflict' })
    await t.refused(t.takeCall(id, ['number/turnover']), 409, { reason: 'same_place_changed' })
    const decisions = effect.conflicts.map(({ file, path, what }) => ({ file, path, what, take: 'map' as const }))
    await t.take(id, ['number/turnover'], { decisions } as never)
    expect(await t.file(id, 'number/turnover')).toMatchObject({ title: 'Turnover', formula: 'sum(amount)', state: 'draft' })
  })
})
