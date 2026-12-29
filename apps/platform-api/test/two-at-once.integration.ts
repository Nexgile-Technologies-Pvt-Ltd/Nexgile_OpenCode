/**
 * Two people who press the same button at the same moment: what is written down is what two people write who press one
 * after the other. A route that reads what is there, writes, and records the change has to hold the row before it reads
 * it; else both find it unchanged, both answer that they did it, and the record says it twice.
 *
 * The routes here did that until 2026-12-29, when all 1,003 changing routes of an organisation with a fixture were called
 * so (#1865); a few that always held are there too, so that the comparison itself is seen to work.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES, type RouteId } from '@nexgile/platform-client'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { requestFor } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

/** Only one of the two does it: the other one is told so. */
const ONE_DOES_IT: readonly RouteId[] = [
  'git.installations.detach',
  'git.connections.repositories.remove',
  'specs.repositoryTemplates.delete',
  'specs.changeRequests.decide',
  'specs.openPoints.decide',
  'specs.projectRequests.accept',
  'specs.phases.approve',
]
/** Both are answered that it is so; it is written down once. */
const WRITTEN_ONCE: readonly RouteId[] = ['specs.publishing.set', 'specs.versions.rename']
/** Each says "ready" with their own name: two entries, one after the other as at the same moment. */
const AS_ONE_AFTER_THE_OTHER: readonly RouteId[] = ['specs.programmeReleases.name']

let w: OrgsWorld
let ctx: TwoOrgContext
let people: Person[]

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'two-at-once')
  const second = await w.signIn(uniqueEmail('second-owner'))
  await addMember(w, ctx.orgA.id, second, 'owner')
  people = [ctx.members.A.owner, second]
}, 120_000)

afterAll(async () => {
  await w?.close()
})

/** A new thing of the route's fixture, with both people as Owners of its project. */
async function made(id: RouteId): Promise<ReturnType<typeof requestFor>> {
  const { input } = await (ISOLATION_FIXTURES[id] as Extract<IsolationFixture, { setup: unknown }>).setup(ctx)
  await w.t.admin`
    insert into spec_project_members (org_id, project_id, user_id, role, added_by)
    select org_id, id, ${people[1]!.userId}, 'owner', ${people[0]!.userId} from spec_projects where org_id = ${ctx.orgA.id} and kind = 'project'
    on conflict do nothing`
  return requestFor(ROUTES[id], input)
}

const written = async (): Promise<number> => ((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${ctx.orgA.id}`) as Array<{ n: number }>)[0]!.n

async function press(id: RouteId, atOnce: boolean): Promise<{ done: number; refused: number[]; written: number }> {
  const { method, path, body } = await made(id)
  const before = await written()
  const call = async (p: Person) => (await w.call(p, method, path, body)).status
  const statuses = atOnce ? await Promise.all(people.map(call)) : [await call(people[0]!), await call(people[1]!)]
  return { done: statuses.filter((s) => s < 300).length, refused: statuses.filter((s) => s >= 300), written: (await written()) - before }
}

describe('two Owners press at the same moment', () => {
  for (const id of ONE_DOES_IT)
    test(`${id}: one of them does it, the other one is told`, async () => {
      const after = await press(id, false)
      expect([after.done, after.refused.length]).toEqual([1, 1])
      expect([404, 409]).toContain(after.refused[0]!)
      for (let i = 0; i < 4; i++) expect(await press(id, true)).toEqual(after)
    })

  for (const id of WRITTEN_ONCE)
    test(`${id}: both are told that it is so, and it is written down once`, async () => {
      expect(await press(id, false)).toEqual({ done: 2, refused: [], written: 1 })
      for (let i = 0; i < 4; i++) expect(await press(id, true)).toEqual({ done: 2, refused: [], written: 1 })
    })

  for (const id of AS_ONE_AFTER_THE_OTHER)
    test(`${id}: written down as often as one after the other`, async () => {
      const after = await press(id, false)
      expect(after.done).toBe(2)
      for (let i = 0; i < 4; i++) expect(await press(id, true)).toEqual(after)
    })
})

/** They write into a project, and answer with what they read of it again: nothing, when it was archived in between. */
const WHILE_ARCHIVED: readonly RouteId[] = ['specs.changeRequests.send', 'specs.overlaps.withdraw', 'specs.standards.ask']

describe('one Owner changes something while the other archives the project', () => {
  for (const id of WHILE_ARCHIVED)
    test(`${id}: it is done, or there is no such thing any more, and never an error of the server`, async () => {
      for (let i = 0; i < 6; i++) {
        const { method, path, body } = await made(id)
        const [project] = (await w.t.admin`select id from spec_projects where org_id = ${ctx.orgA.id} and kind = 'project' order by created_at desc, id desc limit 1`) as [{ id: string }]
        const change = w.call(people[1]!, method, path, body)
        await Bun.sleep(i * 2)
        const [changed, archived] = await Promise.all([change, w.call(people[0]!, 'DELETE', `/api/v1/orgs/${ctx.orgA.id}/spec-projects/${project.id}`)])
        expect(archived.status).toBe(202)
        expect([200, 201, 404]).toContain(changed.status)
      }
    })
})
