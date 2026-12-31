/**
 * BLD-9 on PostgreSQL through platform-api: what is different on purpose between the steps of a way. A person names it once, and from then on whatever is brought from one
 * step into another leaves the value of the other one as it is: directly, back again, and beside changes of the same file. How a value is found in a file is in reading.test.ts.
 *
 * Run by `bun run test:platform studio/ways` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioStepValue } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { DRAFTS } from '../../ontology/__tests__/map-world.ts'
import { decide, refused } from '../../promotions/__tests__/promotions-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { three, waysWorld, type WaysWorld } from './ways-world.ts'

setDefaultTimeout(120_000)

let s: WaysWorld
let olivia: Person, adam: Person, eddie: Person, victor: Person, grace: Person
beforeAll(async () => {
  s = await waysWorld('values')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.A)
  grace = s.B.owner
}, 180_000)
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.close()
}, 60_000)
beforeEach(() => {
  s.r.m.w.clock.now += 61_000
})

const HEAD = 'agent-package.yaml'
const RULE = 'ontology/rules/limits.yaml'
const file = (limit: number, words: string, model = 'small') => ({ path: RULE, content: `# What we grant\nid: limits\ntitle: ${words}\nlimit: ${limit}   # in EUR\nmodel: ${model}\n` })
const LETTER = 'documents/greeting.md'
const letter = (text: string) => ({ path: LETTER, content: `---\nid: greeting\ntitle: greeting\n---\n${text}\n` })
const cells = ({ cells }: StudioStepValue) => cells.map(({ branch, state, value }) => [branch.name, state, value])
/** Live says 100, the test and the development 5000. */
async function withLimits() {
  const made = await s.project(three(), [...DRAFTS, file(100, 'Limits'), letter('Dear customer')])
  for (const branch of [made.test, made.form]) await s.p.save(branch, [file(5000, 'Limits'), letter('This is a test')], adam)
  return made
}

test('a person names what is different between the steps, everybody sees it beside each other, and it goes away again', async () => {
  const { main, form } = await withLimits()
  const found = await s.settings(form, 'limits.yaml limit')
  expect(found.settings).toContainEqual({ file: RULE, path: ['limit'], state: 'value', value: 5000 })
  const { values, may } = await s.addValue(form, RULE, ['limit'])
  expect(may).toEqual({ change: true })
  expect(values).toMatchObject([{ file: RULE, path: ['limit'], added: { by: { id: eddie.userId } }, differs: true }])
  // of the first step it is the branch that was asked about
  expect(cells(values[0]!)).toEqual([['new-form', 'value', 5000], ['test', 'value', 5000], ['main', 'value', 100]])
  expect(cells((await s.values(main)).values[0]!)).toEqual([['test', 'value', 5000], ['main', 'value', 100]])
  // a protected branch is changed by those who may release alone
  expect([values[0]!.cells.map(({ mayChange }) => mayChange), (await s.values(form, adam)).values[0]!.cells.map(({ mayChange }) => mayChange), (await s.values(form, victor)).values[0]!.cells.map(({ mayChange }) => mayChange)]).toEqual([[true, false, false], [true, true, true], [false, false, false]])
  // the same press twice is one value, and it is no setting to choose any more
  expect((await s.addValue(main, RULE, ['limit'])).values).toHaveLength(1)
  expect((await s.settings(form, 'limits.yaml limit')).settings.some(({ path }) => path[0] === 'limit')).toBe(false)
  expect((await s.recorded('studio.step_value.added', main)).map(([, details]) => details)).toEqual([{ valueId: values[0]!.id, isFile: false }])
  // a whole file and a place in it are not both one
  expect(refused(await s.call(eddie, 'POST', `/projects/${form}/way/values`, { file: RULE, path: [] }), 409, 'conflict')).toEqual({ reason: 'named_already' })
  await s.addValue(form, LETTER, [])
  expect(refused(await s.call(eddie, 'POST', `/projects/${form}/way/values`, { file: LETTER, path: ['title'] }), 409, 'conflict')).toEqual({ reason: 'named_already' })
  expect(refused(await s.call(eddie, 'POST', `/projects/${form}/way/values`, { file: RULE, path: ['nothing'] }), 409, 'conflict')).toEqual({ reason: 'no_such_place' })
  expect(refused(await s.call(eddie, 'POST', `/projects/${form}/way/values`, { file: 'nothing.yaml', path: [] }), 409, 'conflict')).toEqual({ reason: 'no_such_place' })
  refused(await s.call(victor, 'POST', `/projects/${form}/way/values`, { file: RULE, path: ['model'] }), 403, 'forbidden')
  refused(await s.call(grace, 'GET', `/projects/${form}/way/values`), 404, 'not_found')
  for (const who of [victor, grace]) refused(await s.call(who, 'DELETE', `/projects/${form}/way/values/${values[0]!.id}`), who === victor ? 403 : 404, who === victor ? 'forbidden' : 'not_found')
  await s.good(s.call(eddie, 'DELETE', `/projects/${form}/way/values/${values[0]!.id}`), 204)
  refused(await s.call(eddie, 'DELETE', `/projects/${form}/way/values/${values[0]!.id}`), 404, 'not_found')
  expect((await s.values(form)).values.map(({ file }) => file)).toEqual([LETTER])
  expect(await s.recorded('studio.step_value.removed', main)).toEqual([[eddie.userId, { valueId: values[0]!.id }]])
  // a project that goes no way has no steps
  await s.choose(main, { choice: 'none' })
  expect(refused(await s.call(eddie, 'GET', `/projects/${form}/way/values`), 409, 'conflict')).toEqual({ reason: 'no_way' })
})

test('the values stay where they are, whatever is brought, and the rest of the same file comes', async () => {
  const { main, test, form } = await withLimits()
  await s.addValue(form, RULE, ['limit'])
  await s.addValue(form, LETTER, [])
  await s.p.save(form, [file(7000, 'Limits of the new form', 'large'), letter('Another test')])
  const look = await s.p.look(form, test, adam)
  expect(look).toMatchObject({ open: 0, files: { total: 1, first: [{ path: RULE, change: 'changed' }] }, kept: { total: 2, first: [{ file: LETTER, path: [] }, { file: RULE, path: ['limit'] }] } })
  await s.p.bring(form, test, adam)
  const inTest = await s.p.files(test)
  expect([inTest[RULE], inTest[LETTER]]).toEqual([file(5000, 'Limits of the new form', 'large').content, letter('This is a test').content])
  // and on into live, where the limit is 100
  expect((await s.p.look(test, main, adam)).kept.total).toBe(2)
  const live = await s.p.bring(test, main, adam)
  const inMain = await s.p.files(main)
  expect([inMain[RULE], inMain[LETTER]]).toEqual([file(100, 'Limits of the new form', 'large').content, letter('Dear customer').content])
  // nothing is new after that, although the files say something else
  expect((await s.p.look(test, main, adam)).files.total).toBe(0)
  expect(refused(await s.p.ask(test, main, adam), 409, 'conflict')).toMatchObject({ reason: 'nothing_new' })
  // somebody changes the value of live, and then what came is taken back: the value stays
  await s.p.save(main, [file(250, 'Limits of the new form', 'large')], adam)
  expect((await s.p.undo(live, adam)).undone).not.toBeNull()
  expect((await s.p.files(main))[RULE]).toBe(file(250, 'Limits').content)
  expect((await s.p.files(main))[LETTER]).toBe(letter('Dear customer').content)
})

test('back from live: a repair comes into the test with the values of the test', async () => {
  const { main, test, form } = await withLimits()
  await s.addValue(form, RULE, ['limit'])
  await s.p.save(main, [file(150, 'Repaired')], adam)
  await s.p.bring(main, test, adam)
  expect((await s.p.files(test))[RULE]).toBe(file(5000, 'Repaired').content)
  // between two branches of the same step a value is a change like every other
  const other = await s.p.branch(main, 'other', eddie, { from: form })
  await s.p.save(other, [file(1, 'Limits')])
  expect((await s.p.look(other, form)).kept.total).toBe(0)
  await s.p.bring(other, form)
  expect((await s.p.files(form))[RULE]).toBe(file(1, 'Limits').content)
})

test('a place that both changed is still decided, and the value beside it stays', async () => {
  const { test, form } = await withLimits()
  await s.addValue(form, RULE, ['limit'])
  await s.p.save(form, [file(9000, 'Of the form')])
  await s.p.save(test, [file(4000, 'Of the test')], adam)
  const { conflicts } = await s.p.look(form, test, adam)
  expect(conflicts.map(({ path }) => path)).toEqual([['title']])
  await s.p.bring(form, test, adam, { decisions: decide(conflicts, 'mine') })
  expect((await s.p.files(test))[RULE]).toBe(file(4000, 'Of the form').content)
})

test('another value in a step is a version of its branch, with every rule of the branch', async () => {
  const { main, test, form } = await withLimits()
  const { id } = (await s.addValue(form, RULE, ['limit'])).values[0]!
  const at = await s.p.save(main, [letter('Dear customer, hello')], adam)
  expect(refused(await s.putValue(form, id, main, at, 300, eddie), 409, 'conflict')).toMatchObject({ reason: 'protected' })
  refused(await s.putValue(form, id, main, at, 300, victor), 403, 'forbidden')
  expect(refused(await s.putValue(form, id, main, at - 1, 300), 409, 'conflict')).toEqual({ reason: 'newer_version' })
  await s.good(s.putValue(form, id, main, at, 300))
  expect((await s.p.files(main))[RULE]).toBe(file(300, 'Limits').content)
  // the same press twice
  await s.good(s.putValue(form, id, main, at, 300))
  expect(await s.p.newest(main)).toBe(at + 1)
  await s.good(s.putValue(form, id, form, await s.p.newest(form), null, eddie))
  expect((await s.p.files(form))[RULE]).toContain('limit: null')
  expect(cells((await s.values(form)).values[0]!)).toEqual([['new-form', 'value', null], ['test', 'value', 5000], ['main', 'value', 300]])
  // a branch that has no such place, a value that is gone, a branch of another project
  await s.p.save(test, [], adam, [RULE])
  expect(cells((await s.values(form)).values[0]!)[1]).toEqual(['test', 'missing', null])
  expect(refused(await s.putValue(form, id, test, await s.p.newest(test), 1), 409, 'conflict')).toEqual({ reason: 'no_such_place' })
  refused(await s.putValue(form, Bun.randomUUIDv7(), main, at + 1, 1), 404, 'not_found')
  refused(await s.putValue(form, id, (await s.project(three())).main, 1, 1), 404, 'not_found')
  // the version of the package may be another one in each step
  const { settings } = await s.settings(form, `${HEAD} version`)
  expect(settings).toContainEqual({ file: HEAD, path: ['version'], state: 'value', value: '1.0.0' })
})

test('nobody is shown a secret of another step, and nobody writes one', async () => {
  const { main, form } = await withLimits()
  const { id } = (await s.addValue(form, RULE, ['model'])).values[0]!
  const secret = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_')
  // a file from before the check of secrets: no route lets one in
  const { content } = file(100, 'Limits', secret)
  await s.r.m.w.t.admin`update studio_files set content = ${content}, sha256 = ${new Bun.CryptoHasher('sha256').update(content).digest('hex')}, size_bytes = ${content.length} where project_id = ${main} and path = ${RULE}`
  const shown = await s.call(olivia, 'GET', `/projects/${form}/way/values`)
  expect(shown.text).not.toContain(secret)
  expect(cells((await s.values(form, olivia)).values[0]!)).toEqual([['new-form', 'value', 'small'], ['test', 'value', 'small'], ['main', 'secret', null]])
  expect((await s.call(olivia, 'GET', `/projects/${main}/way/settings?search=model`)).text).not.toContain(secret)
  const answer = await s.putValue(form, id, main, await s.p.newest(main), secret)
  expect([answer.status, answer.body.error.code]).toEqual([400, 'validation_failed'])
  expect(answer.text).not.toContain(secret)
})
