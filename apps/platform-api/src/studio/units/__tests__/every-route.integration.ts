/**
 * ORG-3 on PostgreSQL through platform-api: every route of Studio, asked by somebody of Europe about what belongs to the Americas: as if it were
 * not there, nothing told, and nothing changed. Then with each right in the unit of the project. The lists of routes are those of ORG-1
 * (../../access/__tests__/routes-by-right.ts), so a new route that forgets units fails here. Run by `bun run test:platform studio/units` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_PROJECT_RIGHTS, type StudioProjectRight, type StudioUnitRight } from '@nexgile/platform-client'
import { routeAction } from '../../../../test/helpers/isolation.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { memberAllows } from '../../../authz/policy.ts'
import { createHandlers } from '../../../handlers.ts'
import { askEveryRoute, errorOf, IN_UNITS, routeOf } from '../../access/__tests__/ask-every-route.ts'
import { BELOW, FOR_MORE, OF_THE_ORGANISATION } from '../../access/__tests__/routes-by-right.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(900_000)

let s: UnitsWorld
let handlers: Record<string, unknown>
let { setUp, send, studioOfA, askAll } = {} as ReturnType<typeof askEveryRoute>
/** An Editor who approves releases, so that the role refuses as little as it can for somebody who is not above all units. */
let emma: Person
beforeAll(async () => {
  s = await unitsWorld('units-every-route')
  ;({ setUp, send, studioOfA, askAll } = askEveryRoute(s))
  handlers = createHandlers(s.w.deps) as unknown as Record<string, unknown>
  emma = await s.member('emma', 'editor')
  await s.w.t.admin`update memberships set studio_approver = true where org_id = ${s.A} and user_id = ${emma.userId}`
})
afterAll(() => s?.close())

/** Puts everything of A into the Americas, and the units of a request below them. Emma and the viewer work in Europe, and `who` has this right in the Americas. */
async function intoTheAmericas(who?: Person, may?: StudioUnitRight): Promise<void> {
  const { admin } = s.w.t
  const [americas, europe] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await admin`delete from org_unit_people where org_id = ${s.A}`
  await admin`insert into org_units (id, org_id, path, name) values (${americas}, ${s.A}, array[${americas}::uuid], 'a-secret-americas'), (${europe}, ${s.A}, array[${europe}::uuid], 'Europe')`
  await admin`update org_units set path = array[${americas}::uuid] || path, parent_id = coalesce(parent_id, ${americas}::uuid) where org_id = ${s.A} and id not in (${americas}, ${europe}) and cardinality(path) < 4`
  for (const table of IN_UNITS) await admin`update ${admin(table)} set unit_id = coalesce(unit_id, ${americas}::uuid) where org_id = ${s.A}`
  for (const person of [emma, s.c.members.A.viewer]) await admin`insert into org_unit_people (id, org_id, unit_id, user_id, may) values (${Bun.randomUUIDv7()}, ${s.A}, ${europe}, ${person.userId}, 'manage')`
  if (who && may) await admin`insert into org_unit_people (id, org_id, unit_id, user_id, may) values (${Bun.randomUUIDv7()}, ${s.A}, ${americas}, ${who.userId}, ${may})`
  // each project is for everybody in its unit and names nobody, and a route before this one may have put somebody into a group
  await admin`update studio_projects set access = 'everyone' where org_id = ${s.A}`
  await admin`delete from studio_project_people where org_id = ${s.A}`
  await admin`delete from org_group_members where org_id = ${s.A}`
}
/** Everything of the Americas that has a name or a number. */
async function secrets(): Promise<string[]> {
  const rows = (await s.w.t.admin`
    select id::text as word from studio_projects where org_id = ${s.A} union select title from studio_projects where org_id = ${s.A} and title like 'a-secret%'
    union select id::text from studio_runtimes where org_id = ${s.A} union select name from studio_runtimes where org_id = ${s.A} and name like 'a-secret%'
    union select id::text from studio_texts where org_id = ${s.A} union select name from studio_texts where org_id = ${s.A} and name like 'a-secret%'
    union select id::text from studio_store_entries where org_id = ${s.A} union select title from studio_store_versions where org_id = ${s.A} and title like 'a-secret%'
    union select id::text from org_units where org_id = ${s.A} and name <> 'Europe' union select name::text from org_units where org_id = ${s.A} and name like 'a-secret%'`) as Array<{ word: string }>
  return rows.map(({ word }) => word)
}
const tells = (text: string, word: string) => new RegExp(`${word.replaceAll(/[^\w-]/g, '.')}(?!\\d)`).test(text)

test('a project of the Americas is not there for somebody of Europe, whatever route they ask: nothing is told and nothing changes', async () => {
  const wrong: unknown[] = []
  for (const { id } of BELOW) {
    const { input, ids } = await setUp(id)
    await intoTheAmericas()
    const before = await studioOfA()
    const shut = await send(id, emma, input)
    const never = await send(id, emma, { ...input, params: { ...input.params, projectId: Bun.randomUUIDv7() } })
    if (!Bun.deepEquals(errorOf(shut), errorOf(never))) wrong.push({ id, shut: errorOf(shut), never: errorOf(never) })
    // the role may come first: that says nothing about the project
    const action = routeAction(handlers[id], { params: {} }, emma)!
    if (shut.status !== (memberAllows({ role: 'editor', studioApprover: true }, action) ? 404 : 403)) wrong.push({ id, status: shut.status, action })
    const told = ids.filter((secret) => shut.text.includes(secret))
    if (told.length > 0) wrong.push({ id, told })
    if ((await studioOfA()) !== before) wrong.push({ id, changed: true })
  }
  expect(wrong).toEqual([])
})

test('no route of the whole organisation tells somebody of Europe of anything in the Americas, or changes it', async () => {
  const wrong: unknown[] = []
  for (const id of OF_THE_ORGANISATION) {
    for (const who of [emma, s.c.members.A.viewer]) {
      const { input } = await setUp(id)
      await intoTheAmericas()
      const words = await secrets()
      const before = await studioOfA()
      const answer = await send(id, who, input)
      // what the person sent comes back in no error either
      const told = words.filter((word) => tells(answer.text, word))
      if (told.length > 0) wrong.push({ id, told, text: answer.text.slice(0, 300) })
      if (answer.status >= 500) wrong.push({ id, status: answer.status })
      // a request that names a thing of the Americas finds it as little as one that never was
      const named = Object.entries(input.params ?? {}).filter(([name, value]) => name !== 'orgId' && words.includes(value))
      if (named.length === 0) continue
      const never = await send(id, who, { ...input, params: { ...input.params, ...Object.fromEntries(named.map(([name]) => [name, Bun.randomUUIDv7()])) } })
      if (!Bun.deepEquals(errorOf(answer), errorOf(never)) || ![403, 404].includes(answer.status)) wrong.push({ id, answer: errorOf(answer), never: errorOf(never) })
      if ((await studioOfA()) !== before) wrong.push({ id, changed: true })
    }
  }
  expect(wrong).toEqual([])
})

/** What each right in a unit is on its projects, as docs/agents/units.md says it. */
const GIVES: Record<StudioUnitRight, StudioProjectRight> = { look: 'look', change: 'change', release: 'release', people: 'look', manage: 'manage' }
/** One that is not only for some people is deleted by whoever may make one there. */
const TO_DELETE = ['studio.projects.delete', 'studio.projects.bringBack']
describe('each right in the unit of the project, for an Editor who approves releases', () => {
  for (const [right, gives] of Object.entries(GIVES) as Array<[StudioUnitRight, StudioProjectRight]>) {
    test(`${right}: what it holds works, and everything else is refused with its reason`, async () => {
      const has = STUDIO_PROJECT_RIGHTS.indexOf(gives)
      expect(await askAll(emma, () => intoTheAmericas(emma, right), ({ id, needs }) => {
        const action = FOR_MORE[id]?.action ?? routeAction(handlers[id], { params: {} }, emma)!
        if (!memberAllows({ role: 'editor', studioApprover: true }, action)) return 'role'
        return STUDIO_PROJECT_RIGHTS.indexOf(TO_DELETE.includes(id) ? 'change' : (FOR_MORE[id]?.right ?? needs)) <= has ? null : 'project_right'
      })).toEqual([])
    })
  }
})

test('every route that names a unit, a Runtime, a text or an entry is asked here', () => {
  expect(OF_THE_ORGANISATION.filter((id) => /:(unit|runtime|text|entry)Id/.test(routeOf(id).path)).length).toBeGreaterThan(25)
})
