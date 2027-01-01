/**
 * BLD-9 on PostgreSQL through platform-api: the ways of an organisation, which one a project goes, what a step asks for before something comes into it, and which
 * areas of Runtimes get its releases. The values of the steps are in values.integration.ts, and the way at the Git hosts in ../promotions/__tests__/promotions-git.integration.ts.
 *
 * Run by `bun run test:platform studio/ways` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import { STUDIO_PROMOTION_ROUTES, STUDIO_WAY_ROUTES } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { refused } from '../../promotions/__tests__/promotions-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { forgetWriter } from '../../privacy.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { named, step, three, waysWorld, type WaysWorld } from './ways-world.ts'

setDefaultTimeout(120_000)

let s: WaysWorld
let olivia: Person, adam: Person, eddie: Person, victor: Person, grace: Person, ada: Person
beforeAll(async () => {
  s = await waysWorld('ways')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.A)
  grace = s.B.owner
  ada = await s.r.m.w.signIn(uniqueEmail('ada', 'a.test'))
  await addMember(s.r.m.w, s.r.m.c.orgA.id, ada, 'admin')
}, 180_000)
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.deps.studioLink.close()
  await s?.r.m.w.close()
}, 60_000)
beforeEach(() => {
  s.r.m.w.clock.now += 61_000
})
const doc = (name: string, text = 'Words') => ({ path: `documents/${name}.md`, content: `---\nid: ${name}\ntitle: ${name}\n---\n${text}\n` })
const steps = (n: number) => [step('One', { kind: 'others' }), ...Array.from({ length: n - 1 }, (_, at) => step(`Step ${at}`, named(`step-${at}`)))]

describe('the ways of an organisation', () => {
  test('an Owner or Admin makes them, everybody sees them, and nobody else does anything', async () => {
    const made = await s.make([step('Development', { kind: 'others' }), step('Live', { kind: 'main' }, { needs: { tests: true, second: true, people: [adam.userId, olivia.userId], title: 'Head of finance', judge: 4.2 } })], true, adam, 'Finance')
    expect(made).toMatchObject({ name: 'Finance', isDefault: true, version: 1, projects: 0, changed: { by: { id: adam.userId } }, steps: [{ name: 'Development', branch: { kind: 'others' } }, { name: 'Live', needs: { tests: true, second: true, title: 'Head of finance', judge: 4.2, gone: 0, people: [{ id: adam.userId }, { id: olivia.userId }] } }] })
    const [seen, own] = [await s.list(victor), await s.list(olivia)]
    expect(seen.ways.find(({ id }) => id === made.id)).toEqual(made)
    expect([seen.may, seen.people, seen.places]).toEqual([{ change: false }, [], []])
    expect(own.may).toEqual({ change: true })
    expect(own.people.map(({ id }) => id).sort()).toEqual([olivia.userId, adam.userId, ada.userId].sort())
    for (const who of [eddie, victor]) {
      refused(await s.call(who, 'POST', '/ways', { name: 'x', isDefault: false, steps: three() }), 403, 'forbidden')
      refused(await s.put(made, { name: 'x' }, who), 403, 'forbidden')
      refused(await s.call(who, 'DELETE', `/ways/${made.id}?version=1`), 403, 'forbidden')
    }
    for (const org of [s.r.m.c.orgA.id, s.r.m.c.orgB.id]) refused(await s.call(grace, 'PUT', `/ways/${made.id}?version=1`, { name: 'x', isDefault: false, steps: three() }, org), 404, 'not_found')
    expect(await s.recorded('studio.way.made')).toEqual([[adam.userId, { wayId: made.id, steps: 2, isDefault: true }]])
    // only one is the default
    const other = await s.make(three(), true)
    expect((await s.list()).ways.map(({ id, isDefault }) => [id, isDefault])).toEqual([[other.id, true], [made.id, false]])
    for (const { id, version } of (await s.list()).ways) expect((await s.call(olivia, 'DELETE', `/ways/${id}?version=${version}`)).status).toBe(204)
    expect((await s.list()).ways).toEqual([])
    expect(await s.recorded('studio.way.deleted')).toHaveLength(2)
  })

  test('nobody writes over what somebody else changed, a name stands once, and the same press twice is one change', async () => {
    const way = await s.make(three())
    const [, live] = [way.steps[1]!, way.steps[2]!]
    const changed = await s.good(s.put(way, { name: 'Sales', steps: s.again(way).map((one) => (one.id === live.id ? { ...one, name: 'Shop' } : one)) }))
    expect(changed).toMatchObject({ name: 'Sales', version: 2, steps: [{ id: way.steps[0]!.id }, { id: way.steps[1]!.id }, { id: live.id, name: 'Shop' }] })
    expect(await s.good(s.put(way, { name: 'Sales', steps: s.again(changed) }))).toMatchObject({ version: 2 })
    expect(refused(await s.put(way, { name: 'Something else' }), 409, 'conflict')).toEqual({ reason: 'newer_version' })
    expect(refused(await s.call(olivia, 'DELETE', `/ways/${way.id}?version=1`), 409, 'conflict')).toEqual({ reason: 'newer_version' })
    expect(refused(await s.call(olivia, 'POST', '/ways', { name: 'sALES', isDefault: false, steps: three() }), 409, 'conflict')).toEqual({ reason: 'name_taken' })
    await s.good(s.call(olivia, 'POST', '/ways', { name: 'Größe', isDefault: false, steps: three() }), 201)
    expect(refused(await s.call(olivia, 'POST', '/ways', { name: 'Gro\u0308ße', isDefault: false, steps: three() }), 409, 'conflict')).toEqual({ reason: 'name_taken' })
    const other = await s.make(three())
    expect(refused(await s.put(other, { name: 'SALES' }), 409, 'conflict')).toEqual({ reason: 'name_taken' })
    expect(await s.recorded('studio.way.changed')).toEqual([[olivia.userId, { wayId: way.id, steps: 3, isDefault: false, projects: 0 }]])
    refused(await s.call(olivia, 'DELETE', `/ways/${Bun.randomUUIDv7()}?version=1`), 404, 'not_found')
    refused(await s.put({ ...way, id: Bun.randomUUIDv7() }, {}), 404, 'not_found')
  })

  test('a way that makes no sense is refused, and says where', async () => {
    const [first, test, live] = three() as [ReturnType<typeof step>, ReturnType<typeof step>, ReturnType<typeof step>]
    const wrong = async (written: unknown[], path: string) => {
      const answer = await s.call(olivia, 'POST', '/ways', { name: 'Wrong', isDefault: false, steps: written })
      expect([answer.status, answer.body.error.code, answer.body.error.details.map((one: { path: string }) => one.path)]).toEqual([400, 'validation_failed', expect.arrayContaining([expect.stringContaining(path)])])
    }
    await wrong([first], 'steps')
    await wrong(steps(7), 'steps')
    await wrong([test, live], 'steps.0.branch')
    await wrong([first, first], 'steps.1.branch')
    await wrong([first, test, { ...test, name: 'Other', branch: named('TEST') }], 'steps.2.branch')
    await wrong([first, test, { ...live, name: 'TEST' }], 'steps.2.name')
    await wrong([{ ...first, needs: { ...first.needs, tests: true } }, live], 'steps.0.needs')
    await wrong([first, { ...live, needs: { ...live.needs, title: 'Head' } }], 'steps.1.needs')
    await wrong([first, { ...live, needs: { ...live.needs, people: [adam.userId, adam.userId] } }], 'steps.1.needs')
    // somebody who may not release, somebody of another organisation, and nobody
    for (const id of [eddie.userId, grace.userId, Bun.randomUUIDv7()]) await wrong([first, { ...live, needs: { ...live.needs, people: [id] } }], 'steps.1.needs.people')
    await wrong([first, { ...live, places: [{ runtimeId: Bun.randomUUIDv7(), area: 'finance' }] }], 'steps.1.places')
    await wrong([first, { ...live, id: Bun.randomUUIDv7() }], 'steps.1.id')
    await wrong([first, { ...live, name: ' ' }], 'steps.1.name')
    await wrong([first, { ...live, name: 'a\u202eb' }], 'steps.1.name')
    expect((await s.make(steps(6))).steps).toHaveLength(6)
    expect((await s.make([first, { ...live, name: 'n'.repeat(60) }], false, olivia, 'w'.repeat(60))).name).toHaveLength(60)
  })
})

describe('the way of a project', () => {
  test('it goes the default one until somebody chooses another one or none', async () => {
    const id = await s.r.m.project()
    expect(await s.of(id)).toMatchObject({ choice: 'default', way: null, here: null, may: { choose: false, change: false } })
    const [usual, own] = [await s.make(three(), true), await s.make(three())]
    const now = await s.of(id)
    expect(now).toMatchObject({ choice: 'default', way: { id: usual.id }, here: usual.steps[2]!.id })
    expect(now.way!.steps.map(({ at, waits }) => [at, waits])).toEqual([[null, null], [null, null], [{ id, name: 'main', version: 1 }, null]])
    expect(await s.choose(id, { choice: 'own', wayId: own.id })).toMatchObject({ choice: 'own', way: { id: own.id }, may: { choose: true } })
    expect((await s.list()).ways.find((one) => one.id === own.id)!.projects).toBe(1)
    expect(await s.choose(id, { choice: 'none' })).toMatchObject({ choice: 'none', way: null, here: null })
    expect(await s.choose(id, { choice: 'none' })).toMatchObject({ choice: 'none' })
    expect(await s.recorded('studio.way.chosen', id)).toEqual([[olivia.userId, { choice: 'own', wayId: own.id }], [olivia.userId, { choice: 'none', wayId: null }]])
    refused(await s.call(eddie, 'PUT', `/projects/${id}/way`, { choice: 'none' }), 403, 'forbidden')
    refused(await s.call(olivia, 'PUT', `/projects/${id}/way`, { choice: 'own', wayId: Bun.randomUUIDv7() }), 404, 'not_found')
    refused(await s.call(grace, 'GET', `/projects/${id}/way`), 404, 'not_found')
    refused(await s.call(grace, 'GET', `/projects/${id}/way`, undefined, s.r.m.c.orgB.id), 404, 'not_found')
    // an Admin who only looks at this project chooses nothing for it, and is not told that they may
    const { admin } = s.r.m.w.t
    await admin`update studio_projects set access = 'people' where id = ${id}`
    await admin`insert into studio_project_people (id, org_id, project_id, user_id, may, how) values (gen_random_uuid(), ${s.r.m.c.orgA.id}, ${id}, ${adam.userId}, 'look', 'added')`
    expect((await s.of(id, adam)).may).toEqual({ choose: false, change: true })
    refused(await s.call(adam, 'PUT', `/projects/${id}/way`, { choice: 'own', wayId: own.id }), 403, 'forbidden')
    await admin`update studio_projects set access = 'everyone' where id = ${id}`
    // and whoever does not see it is told that there is one more that goes this way
    await s.choose(id, { choice: 'own', wayId: own.id })
    await admin`update studio_projects set access = 'people' where id = ${id}`
    const seen = async (who: Person) => (await s.list(who)).ways.filter((way) => way.id === own.id).map(({ projects, unseen }) => [projects, unseen])
    expect([await seen(olivia), await seen(adam)]).toEqual([[[0, 1]], [[1, 0]]])
    // who may not delete it hears nothing of that one
    expect(await seen(victor)).toEqual([[0, 0]])
    await admin`update studio_projects set access = 'everyone' where id = ${id}`
    // a way that is deleted is no choice any more
    await s.choose(id, { choice: 'own', wayId: own.id })
    expect((await s.call(olivia, 'DELETE', `/ways/${own.id}?version=1`)).status).toBe(204)
    expect(await s.of(id)).toMatchObject({ choice: 'default', way: { id: usual.id } })
    expect((await s.call(olivia, 'DELETE', `/ways/${usual.id}?version=1`)).status).toBe(204)
  })

  test('two people choose at the same time: the second one is told, and the first choice holds', async () => {
    const id = await s.r.m.project()
    const [one, other] = [await s.make(three()), await s.make(three())]
    const own = (wayId: string) => ({ choice: 'own', wayId })
    const choose = (who: Person, body: object, was: object) => s.call(who, 'PUT', `/projects/${id}/way`, { ...body, was })
    expect((await choose(olivia, own(one.id), { choice: 'default' })).body).toMatchObject({ choice: 'own', way: { id: one.id } })
    // the page of the second one still says "default"
    expect(refused(await choose(adam, { choice: 'none' }, { choice: 'default' }), 409, 'conflict')).toEqual({ reason: 'changed_meanwhile', now: { way: one.id } })
    expect(refused(await choose(adam, own(other.id), { choice: 'default' }), 409, 'conflict')).toEqual({ reason: 'changed_meanwhile', now: { way: one.id } })
    expect(await s.of(id)).toMatchObject({ way: { id: one.id } })
    // the same wish, or the same request twice, is no conflict
    expect((await choose(adam, own(one.id), { choice: 'default' })).status).toBe(200)
    // whoever knows it replaces it
    expect((await choose(adam, { choice: 'none' }, own(one.id))).body).toMatchObject({ choice: 'none' })
    expect(refused(await choose(olivia, { choice: 'default' }, own(one.id)), 409, 'conflict')).toEqual({ reason: 'changed_meanwhile', now: { way: 'none' } })
    expect((await choose(olivia, { choice: 'default' }, { choice: 'none' })).body).toMatchObject({ choice: 'default' })
    refused(await choose(olivia, { choice: 'none' }, { choice: 'own' }), 400, 'validation_failed')
  })

  test('its steps say which branch each one is, what waits before it, and what was released there', async () => {
    const { main, test, form, way } = await s.project(three())
    await s.p.save(form, [doc('one')])
    await s.p.save(form, [doc('two')])
    const [ofMain, ofForm] = [await s.of(main), await s.of(form)]
    expect(ofMain.here).toBe(way.steps[2]!.id)
    expect(ofMain.way!.steps.map(({ at, waits }) => [at?.name ?? null, waits])).toEqual([[null, null], ['test', null], ['main', 0]])
    expect(ofForm.here).toBe(way.steps[0]!.id)
    expect(ofForm.way!.steps.map(({ at, waits }) => [at?.id ?? null, waits])).toEqual([[form, null], [test, 2], [main, 0]])
    // from each branch, the one into which it goes next
    expect(await Promise.all([form, test, main].map(async (id) => (await s.p.branches(id, adam)).next))).toEqual([test, main, null])
    const { branches } = await s.p.branches(main, adam)
    expect(Object.fromEntries(branches.map((one) => [one.name, [one.step, one.protected, one.mayRelease]]))).toEqual({
      main: [{ id: way.steps[2]!.id, name: 'Live', protects: true, releases: false }, true, true], test: [{ id: way.steps[1]!.id, name: 'Test', protects: true, releases: false }, true, false],
      'new-form': [{ id: way.steps[0]!.id, name: 'Development', protects: false, releases: false }, false, false],
    })
  })

  test('a branch of a later step is protected, whatever its own rules say; a project with one branch is not', async () => {
    const [id, way] = [await s.r.m.project(), await s.make(three())]
    await s.choose(id, { choice: 'own', wayId: way.id })
    await s.p.save(id, [doc('alone')], eddie)
    const test = await s.p.branch(id, 'test', adam)
    for (const branch of [id, test]) {
      expect(refused(await s.call(eddie, 'POST', `/projects/${branch}/versions`, { base: await s.p.newest(branch), files: [doc('x')], deleted: [] }), 409, 'conflict')).toMatchObject({ reason: 'protected' })
      expect(refused(await s.call(adam, 'PUT', `/projects/${id}/branches/${branch}/rules`, { protected: false, mayRelease: branch === id, was: { protected: true, mayRelease: branch === id } }), 409, 'conflict')).toMatchObject({ reason: 'step' })
      await s.p.save(branch, [doc('x')], adam)
    }
    // without the way each has the rules of its own again
    await s.choose(id, { choice: 'none' })
    await s.p.save(test, [doc('y')], eddie)
  })

  test('only somebody who may release the project makes the branch of a later step', async () => {
    const [id, way] = [await s.r.m.project(), await s.make(three())]
    await s.choose(id, { choice: 'own', wayId: way.id })
    const mine = await s.p.branch(id, 'mine')
    expect(refused(await s.call(eddie, 'POST', `/projects/${id}/branches`, { name: 'Test' }), 409, 'conflict')).toMatchObject({ reason: 'step_name', step: { id: way.steps[1]!.id, name: 'Test' } })
    expect(refused(await s.call(eddie, 'PATCH', `/projects/${id}/branches/${mine}`, { name: 'tesT', was: 'mine' }), 409, 'conflict')).toMatchObject({ reason: 'step_name' })
    const test = await s.p.branch(id, 'test', adam)
    await s.good(s.call(adam, 'DELETE', `/projects/${id}/branches/${test}?version=1`), 204)
    expect(refused(await s.call(eddie, 'POST', `/projects/${id}/branches/${test}/bring-back`), 409, 'conflict')).toMatchObject({ reason: 'step_name' })
  })
})

describe('what a step asks for', () => {
  test('it comes only from the step before, only with tests that passed, and only with a yes', async () => {
    const { main, test, form, way } = await s.project(three({ tests: true }, { second: true }))
    await s.p.save(form, [doc('one')])
    const skips = await s.p.look(form, main)
    expect(skips.needs.step).toMatchObject({ way: { id: way.id }, from: { name: 'Development' }, to: { name: 'Live' }, kind: 'skips', before: { name: 'Test' } })
    for (const who of [eddie, olivia]) expect(refused(await s.p.ask(form, main, who), 409, 'conflict')).toEqual({ reason: 'skips_step', step: { id: way.steps[1]!.id, name: 'Test' } })
    // no tests, then failed ones, then ones of a version before
    const holds = async (ok: boolean) => expect((await s.p.look(form, test)).needs.step).toMatchObject({ kind: 'next', tests: { ok }, judge: null, second: null, people: null })
    const notReady = async (who = adam) => expect(refused(await s.p.ask(form, test, who), 409, 'conflict')).toEqual({ reason: 'step_not_ready', missing: ['tests'] })
    await holds(false)
    await notReady()
    await s.r.addReport(form, { failed: ['small-refund'] })
    await holds(false)
    await notReady(eddie)
    await s.r.addReport(form)
    await holds(true)
    await s.p.save(form, [{ path: 'agents/letter-reader.yaml', content: (await s.p.files(form))['agents/letter-reader.yaml']!.replace('Do not promise', 'Never promise') }])
    await notReady()
    await s.r.addReport(form)
    // the editor asks, and somebody who may release says yes
    const asked = await s.p.bring(form, test)
    expect(asked.state).toBe('asked')
    expect(await s.p.get(form, asked.id)).toMatchObject({ needs: { yes: { because: ['protected'], title: null } }, may: { answer: false, yes: false } })
    expect(await s.p.get(form, asked.id, adam)).toMatchObject({ may: { answer: true, yes: true } })
    expect(await s.good(s.p.step(form, asked.id, 'answer', adam, { said: 'yes', note: '', target: await s.p.newest(test) }))).toMatchObject({ state: 'done' })
    // test to live: whoever wrote something of it is no second person
    await s.p.save(test, [doc('two')], adam)
    const wants = await s.p.look(test, main, adam)
    expect(wants.needs).toMatchObject({ step: { from: { name: 'Test' }, to: { name: 'Live' }, tests: null, second: { ok: false } }, yes: { because: ['second'] } })
    expect(wants.needs.yes!.who.map(({ id }) => id).sort()).toEqual([olivia.userId, ada.userId].sort())
    const second = await s.p.bring(test, main, adam)
    expect(second.state).toBe('asked')
    expect(await s.p.get(test, second.id, adam)).toMatchObject({ may: { answer: true, yes: false } })
    expect(refused(await s.p.step(test, second.id, 'answer', adam, { said: 'yes', note: '', target: 1 }), 409, 'conflict')).toMatchObject({ reason: 'not_yours' })
    expect(refused(await s.p.step(test, second.id, 'answer', eddie, { said: 'yes', note: '', target: 1 }), 403, 'forbidden')).toEqual({})
    expect(await s.p.newest(main)).toBe(1)
    expect(await s.good(s.p.step(test, second.id, 'answer', olivia, { said: 'yes', note: 'Read', target: 1 }))).toMatchObject({ state: 'done', answers: [{ said: 'yes' }] })
    expect(await s.p.files(main)).toEqual(await s.p.files(form).then(async () => s.p.files(test)))
    // whoever asks and has written nothing of it is the second person
    await s.p.save(test, [doc('three')], adam)
    expect((await s.p.bring(test, main, olivia)).state).toBe('done')
  })

  test('one of the people whom the step names has to say yes', async () => {
    const { main, test } = await s.project(three({}, { people: [ada.userId], title: 'Head of finance' }))
    await s.p.save(test, [doc('one')], adam)
    const promotion = await s.p.bring(test, main, adam)
    expect(await told(promotion.id)).toEqual([ada.userId])
    const { needs } = await s.p.get(test, promotion.id, olivia)
    expect(needs).toEqual({ yes: { because: ['people'], title: 'Head of finance', who: [expect.objectContaining({ id: ada.userId })], more: 0 }, step: expect.objectContaining({ people: { ok: false, title: 'Head of finance' } }) })
    expect(refused(await s.p.step(test, promotion.id, 'answer', olivia, { said: 'yes', note: '', target: 1 }), 409, 'conflict')).toMatchObject({ reason: 'not_yours' })
    // everybody who may release can say no
    expect(await s.good(s.p.step(test, promotion.id, 'answer', olivia, { said: 'no', note: 'Not now' }))).toMatchObject({ state: 'asked' })
    expect(await s.good(s.p.step(test, promotion.id, 'answer', ada, { said: 'yes', note: '', target: 1 }))).toMatchObject({ state: 'done' })
    await s.p.save(test, [doc('two')], ada)
    // without a second person, one of them brings it alone
    expect((await s.p.bring(test, main, ada)).state).toBe('done')
  })

  test('somebody who may not release asks for it: only a yes that brings it on is offered and taken', async () => {
    const { main, test } = await s.project(three({}, { people: [ada.userId], title: null }))
    await s.p.save(test, [doc('one')], adam)
    const promotion = await s.p.bring(test, main)
    // the branch is protected and the step names Ada: her yes is both, and one of Olivia would be neither
    expect(await s.p.get(test, promotion.id, olivia)).toMatchObject({ needs: { yes: { because: ['protected', 'people'] } }, may: { answer: true, yes: false } })
    expect(refused(await s.p.step(test, promotion.id, 'answer', olivia, { said: 'yes', note: '', target: 1 }), 409, 'conflict')).toMatchObject({ reason: 'not_yours' })
    expect(await s.p.get(test, promotion.id, ada)).toMatchObject({ promotion: { answers: [] }, may: { yes: true } })
    expect(await s.good(s.p.step(test, promotion.id, 'answer', ada, { said: 'yes', note: '', target: 1 }))).toMatchObject({ state: 'done' })
  })

  /** Who hears that it waits for them, since the last look (BLD-9). */
  const told = async (promotionId: string): Promise<string[]> => {
    const rows = (await s.r.m.w.t.admin`delete from notifications where type = 'studio.promotion.waits' and payload->>'promotionId' = ${promotionId} returning user_id as id`) as Array<{ id: string }>
    return rows.map(({ id }) => id).sort()
  }
  test('a yes that is not all: whoever can say the rest hears of it then', async () => {
    const { main, test } = await s.project(three({}, { second: true, people: [adam.userId], title: null }))
    await s.p.save(test, [doc('one')], adam)
    await s.p.save(test, [doc('two')], olivia)
    // the named one wrote a part of it, so their yes is not the one of a second person
    const promotion = await s.p.bring(test, main, olivia)
    expect(await s.p.get(test, promotion.id, ada)).toMatchObject({ needs: { yes: { because: ['second', 'people'] } } })
    expect(await told(promotion.id)).toEqual([adam.userId])
    expect(await s.good(s.p.step(test, promotion.id, 'answer', adam, { said: 'yes', note: '', target: 1 }))).toMatchObject({ state: 'asked' })
    expect(await told(promotion.id)).toEqual([ada.userId])
    expect(await s.good(s.p.step(test, promotion.id, 'answer', ada, { said: 'yes', note: '', target: 1 }))).toMatchObject({ state: 'done' })
    expect(await told(promotion.id)).toEqual([])
  })

  test('a second person and a named one: each yes counts for what it can', async () => {
    const { main, test, way } = await s.project(three({}, { second: true, people: [adam.userId], title: null }))
    await s.p.save(test, [doc('one')], adam)
    const promotion = await s.p.bring(test, main, adam)
    expect(await s.p.get(test, promotion.id, ada)).toMatchObject({ needs: { yes: { because: ['second'] }, step: { second: { ok: false }, people: { ok: true } } } })
    expect(await s.good(s.p.step(test, promotion.id, 'answer', ada, { said: 'yes', note: '', target: 1 }))).toMatchObject({ state: 'done' })
    // the way changes while something waits: the new one holds
    await s.p.save(test, [doc('two')], adam)
    const waiting = await s.p.bring(test, main, adam)
    await s.good(s.put(way, { steps: s.again(way).map((one) => (one.name === 'Live' ? { ...one, needs: { ...one.needs, tests: true } } : one)) }))
    expect(await s.p.get(test, waiting.id, ada)).toMatchObject({ needs: { step: { tests: { ok: false } } }, may: { yes: false } })
    expect(refused(await s.p.step(test, waiting.id, 'answer', ada, { said: 'yes', note: '', target: 2 }), 409, 'conflict')).toEqual({ reason: 'step_not_ready', missing: ['tests'] })
    await s.r.addReport(test, {}, adam)
    expect(await s.good(s.p.step(test, waiting.id, 'answer', ada, { said: 'yes', note: '', target: 2 }))).toMatchObject({ state: 'done' })
  })

  test('its judges have to give enough', async () => {
    const { main, test } = await s.project(three({}, { judge: 4.2 }))
    await s.p.save(test, [doc('one')], adam)
    const said = async () => (await s.p.look(test, main, adam)).needs.step!.judge
    expect(await said()).toEqual({ least: 4.2, average: null, title: null, ok: false })
    expect(refused(await s.p.ask(test, main, adam), 409, 'conflict')).toEqual({ reason: 'step_not_ready', missing: ['judge'] })
    const judge = (id: string, result: number): JudgeResult => ({ judge: id, title: `Is it ${id}?`, version: 1, result, least: 0, most: 5, goodFrom: 3, good: result >= 3, reason: 'I read it.', asked: 1, costUsd: '0.001' })
    const report = (...results: number[]) => s.r.addReport(test, { judges: results.map((result) => [judge('complete', 5), judge('polite', result)]) }, adam)
    await report(4, 4, 4)
    expect(await said()).toEqual({ least: 4.2, average: 4, title: 'Is it polite?', ok: false })
    expect(refused(await s.p.ask(test, main, adam), 409, 'conflict')).toEqual({ reason: 'step_not_ready', missing: ['judge'] })
    await report(5, 4, 5)
    expect(await said()).toMatchObject({ average: expect.closeTo(4.67, 1), ok: true })
    expect((await s.p.bring(test, main, adam)).state).toBe('done')
  })

  test('back from a later step asks for nothing but the yes of a protected branch', async () => {
    const { main, test, form } = await s.project(three({ tests: true, second: true }, { tests: true }))
    await s.p.save(main, [doc('hotfix')], adam)
    expect((await s.p.look(main, test)).needs).toMatchObject({ step: { kind: 'back', tests: null, second: null, people: null }, yes: { because: ['protected'] } })
    expect((await s.p.bring(main, test, adam)).state).toBe('done')
    expect((await s.p.look(test, form)).needs).toMatchObject({ step: { kind: 'back' }, yes: null })
    expect((await s.p.bring(test, form)).state).toBe('done')
    // between two branches of the first step there is no step
    const other = await s.p.branch(main, 'other', eddie, { from: form })
    await s.p.save(other, [doc('more')])
    expect((await s.p.look(other, form)).needs).toEqual({ yes: null, step: null })
  })
})

describe('which areas get a release', () => {
  const connected = async (name: string): Promise<MadeUpRuntime> => {
    const { pairing } = await s.good(s.call(olivia, 'POST', '/runtimes', { name }), 201)
    const program = new MadeUpRuntime(s.r.m.w, s.r.m.w.clock)
    expect((await program.pair(pairing.code)).status).toBe(200)
    await program.news()
    return program
  }
  test('a Runtime hears only of releases for its areas, and is told which', async () => {
    const [one, two] = [await connected('Plant one'), await connected('Plant two')]
    const id = await s.r.approved()
    const at = (program: MadeUpRuntime, ...areas: string[]) => areas.map((area) => ({ runtimeId: program.id, area }))
    const way = await s.make([step('Development', { kind: 'others' }), step('Live', { kind: 'main' }, { places: at(one, REAL_AREA.id, TEST_AREA.id) })])
    expect(way.steps[1]!.places).toEqual([{ runtimeId: one.id, area: REAL_AREA.id, name: 'Plant one', isTest: false, isThere: true }, { runtimeId: one.id, area: TEST_AREA.id, name: 'Plant one', isTest: true, isThere: true }])
    expect((await s.list(olivia)).places.map(({ name, area }) => [name, area])).toEqual([['Plant one', 'finance'], ['Plant one', 'try-out'], ['Plant two', 'finance'], ['Plant two', 'try-out']])
    // the page before a release counts only the areas to which it would go
    const goesTo = async () => (await s.r.page(id)).places.map(({ name, area }) => [name, area])
    expect(await goesTo()).toEqual([['Plant one', 'finance'], ['Plant two', 'finance']])
    await s.choose(id, { choice: 'own', wayId: way.id })
    expect(await goesTo()).toEqual([['Plant one', 'finance'], ['Plant one', 'try-out']])
    // the clock goes on with every test, and a key wants somebody who has just signed in
    await s.r.m.w.t.admin`update user_sessions set authenticated_at = ${new Date(s.r.m.w.clock.now)}`
    await s.r.haveKey()
    const release = async (version: string) => {
      await s.r.number(id, version, adam)
      await s.r.addReport(id, {}, adam)
      const { id: asked } = await s.r.ask(id, {}, adam)
      await s.r.approve(id, asked, olivia)
      return s.r.sign(id, asked)
    }
    const signed = await release('2.0.0')
    expect(signed.places).toEqual([{ runtime: 'Plant one', area: 'finance' }, { runtime: 'Plant one', area: 'try-out' }])
    const heard = async (program: MadeUpRuntime) => (await program.news()).releases?.releases.filter(({ digest }) => digest === signed.digest).map(({ areas }) => areas) ?? []
    expect(await heard(one)).toEqual([['finance', 'try-out']])
    expect(await heard(two)).toEqual([])
    expect((await one.send('GET', `/releases/${signed.digest}`)).status).toBe(200)
    expect((await two.send('GET', `/releases/${signed.digest}`)).status).toBe(404)
    expect((await s.of(id)).way!.steps[1]!.release).toMatchObject({ id: signed.id, version: '2.0.0' })
    // a way that changes afterwards changes no release that is signed
    await s.good(s.put(way, { steps: s.again(way).map((each) => (each.name === 'Live' ? { ...each, places: at(two, TEST_AREA.id) } : each)) }))
    expect(await heard(two)).toEqual([])
    const next = await release('2.1.0')
    expect(next.places).toEqual([{ runtime: 'Plant two', area: 'try-out' }])
  })
})

test('a person whose account is gone stands in no way any more, and the step still waits for one', async () => {
  const gone = await s.r.m.w.signIn(uniqueEmail('gone', 'a.test'))
  await addMember(s.r.m.w, s.r.m.c.orgA.id, gone, 'admin')
  const { main, test, way } = await s.project(three({}, { people: [gone.userId] }))
  await forgetWriter(s.r.m.w.t.db, gone.userId)
  const [now] = (await s.list()).ways.filter(({ id }) => id === way.id)
  expect(now).toMatchObject({ version: 2, steps: [{}, {}, { needs: { people: [], gone: 1 } }] })
  expect((await s.r.m.w.t.admin`select steps::text as steps from studio_ways where id = ${way.id}`)[0].steps).not.toContain(gone.userId)
  await s.p.save(test, [doc('one')], adam)
  const promotion = await s.p.bring(test, main, olivia)
  expect(await s.p.get(test, promotion.id, olivia)).toMatchObject({ promotion: { state: 'asked' }, needs: { yes: { because: ['people'], who: [], more: 0 } }, may: { yes: false } })
  // whoever manages the ways says who it is now
  const again = s.again(now!)
  await s.good(s.put(now!, { steps: again.map((one, at) => (at === 2 ? { ...one, needs: { ...one.needs, people: [ada.userId] } } : one)) }))
  expect(await s.good(s.p.step(test, promotion.id, 'answer', ada, { said: 'yes', note: '', target: 1 }))).toMatchObject({ state: 'done' })
})

test('with the switch off nobody reaches any of it, and a project works as before', async () => {
  const { flags } = s.r.m.w.deps
  const id = await s.r.m.project()
  await s.r.m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.lib', ${{ enabled: false }}::jsonb, now(), 'test')`
  await flags.refresh()
  try {
    const way = { name: 'While it is off', isDefault: false, steps: three() }
    const bodies: Record<string, Record<string, unknown>> = {
      'studio.promotions.look': { into: id }, 'studio.promotions.compare': { into: id }, 'studio.promotions.files': { into: id, paths: ['agents/clerk.yaml'] },
      'studio.promotions.bring': { into: id, way: 'direct', version: 1, target: 1 }, 'studio.promotions.answer': { said: 'no', note: 'Off' }, 'studio.promotions.renew': { version: 1, target: 1 },
      'studio.promotions.undo': { target: 1 }, 'studio.promotions.merge': { head: 'a'.repeat(40), way: 'merge' }, 'studio.ways.create': way, 'studio.ways.change': way,
      'studio.ways.choose': { choice: 'none' }, 'studio.ways.addValue': { file: 'agent-package.yaml', path: ['name'] }, 'studio.ways.putValue': { branch: id, version: 1, value: 'other' },
    }
    const routes = Object.entries({ ...STUDIO_PROMOTION_ROUTES, ...STUDIO_WAY_ROUTES })
    expect(routes.length).toBeGreaterThan(20)
    for (const [name, { method, path }] of routes) {
      const rest = `${path.replace('/api/v1/orgs/:orgId/studio', '').replace(':projectId', id).replace(/:\w+/g, Bun.randomUUIDv7())}${/^studio\.ways\.(change|delete)$/.test(name) ? '?version=1' : ''}`
      expect([name, refused(await s.call(olivia, method, rest, bodies[name]), 403, 'feature_disabled')]).toEqual([name, { flag: 'studio.gaps.lib' }])
    }
    const { version } = await s.r.m.w.call(eddie, 'GET', `/api/v1/orgs/${s.r.m.c.orgA.id}/studio/projects/${id}`).then(({ body }) => body)
    expect((await s.call(eddie, 'POST', `/projects/${id}/versions`, { base: version, files: [doc('off')], deleted: [] })).status).toBe(200)
  } finally {
    await s.r.m.w.t.admin`delete from feature_flags where key = 'studio.gaps.lib'`
    await flags.refresh()
  }
  expect((await s.call(olivia, 'GET', '/ways')).status).toBe(200)
})
