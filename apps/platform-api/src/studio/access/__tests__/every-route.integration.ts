/**
 * ORG-1 on PostgreSQL through platform-api: every route of Studio, asked by somebody to whom the project is shut (404, exactly as for a
 * project that is not there, and nothing changes), and asked with each right on the project and each role in the organisation. The requests
 * are those of the isolation suite (test/isolation-fixtures.ts), so they are real ones: with the right each does something.
 *
 * A new route that stands in neither list of routes-by-right.ts fails here. Run by `bun run test:platform studio/access` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_ROLES, STUDIO_PROJECT_RIGHTS, type StudioProjectRight } from '@nexgile/platform-client'
import { routeAction } from '../../../../test/helpers/isolation.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { roleAllows } from '../../../authz/policy.ts'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { createHandlers } from '../../../handlers.ts'
import { accessWorld, type AccessWorld } from './access-world.ts'
import { askEveryRoute, errorOf, routeOf } from './ask-every-route.ts'
import { BELOW, FINDS, FOR_MORE, OF_THE_ORGANISATION } from './routes-by-right.ts'

setDefaultTimeout(900_000)

const isBelowProject = (id: string) => routeOf(id).path.includes('/studio/projects/:projectId')

let s: AccessWorld
let handlers: Record<string, unknown>
let { setUp, send, studioOfA, askAll } = {} as ReturnType<typeof askEveryRoute>
/** Somebody whose role allows everything that an Admin may do, and who has no right on any project. */
let outsider: Person
beforeAll(async () => {
  s = await accessWorld('every-route')
  ;({ setUp, send, studioOfA, askAll } = askEveryRoute(s))
  handlers = createHandlers(s.w.deps) as unknown as Record<string, unknown>
  outsider = await s.member('outsider', 'admin')
})
afterAll(() => s?.close())

/** Shuts every project of A. Only its maker, and `who` with this right, see it. */
async function shutAll(who?: Person, may?: StudioProjectRight): Promise<void> {
  const { admin } = s.w.t
  await admin`update studio_projects set access = 'people' where org_id = ${s.A}`
  await admin`delete from studio_project_people where org_id = ${s.A} and (user_id is distinct from ${s.c.members.A.editor.userId} or may <> 'manage') and group_id is null`
  // a route before this one may have put somebody into a group
  await admin`delete from org_group_members where org_id = ${s.A} and user_id <> ${s.c.members.A.editor.userId}`
  if (who && may) {
    await admin`insert into studio_project_people (id, org_id, project_id, user_id, may, how) select gen_random_uuid(), org_id, id, ${who.userId}, ${may}, 'added' from studio_projects where org_id = ${s.A}`
  }
}

test('each route of Studio is in one of the two lists, and its place in it is right', () => {
  expect([...BELOW.map(({ id }) => id), ...OF_THE_ORGANISATION].sort()).toEqual([...STUDIO_ROUTE_IDS].sort())
  expect(BELOW.filter(({ id }) => !isBelowProject(id))).toEqual([])
  expect(OF_THE_ORGANISATION.filter(isBelowProject)).toEqual([])
})

test('a project that is shut to somebody answers each route as one that is not there, tells nothing, and nothing changes', async () => {
  const wrong: unknown[] = []
  for (const { id } of BELOW) {
    const { input, ids } = await setUp(id)
    await shutAll()
    const before = await studioOfA()
    const shut = await send(id, outsider, input)
    const never = await send(id, outsider, { ...input, params: { ...input.params, projectId: Bun.randomUUIDv7() } })
    if (shut.status !== 404 || !Bun.deepEquals(errorOf(shut), errorOf(never))) wrong.push({ id, shut: errorOf(shut), never: errorOf(never) })
    const told = ids.filter((secret) => shut.text.includes(secret))
    if (told.length > 0) wrong.push({ id, told })
    if ((await studioOfA()) !== before) wrong.push({ id, changed: true })
  }
  expect(wrong).toEqual([])
})

test('no route of the whole organisation tells of a project that is shut to whoever asks', async () => {
  const wrong: unknown[] = []
  for (const id of OF_THE_ORGANISATION) {
    for (const who of [outsider, s.c.members.A.viewer]) {
      const { input } = await setUp(id)
      await shutAll()
      const projects = (await s.w.t.admin`select id, title from studio_projects where org_id = ${s.A} and title like 'a-secret%'`) as Array<{ id: string; title: string }>
      expect(projects.length).toBeGreaterThan(0)
      const answer = await send(id, who, input)
      const told = projects.filter((project) => answer.text.includes(project.id) || new RegExp(`${project.title}(?!\\d)`).test(answer.text))
      if (FINDS.includes(id) && who === outsider) expect(told.length).toBeGreaterThan(0)
      // whoever lets themselves in sees that one from then on
      else if (id === 'studio.access.letIn' && who === outsider) expect(told.map((project) => project.id)).toEqual([input.params!.projectId!])
      else if (told.length > 0) wrong.push({ id, told })
      if (answer.status >= 500) wrong.push({ id, status: answer.status })
    }
  }
  expect(wrong).toEqual([])
})

describe('each right on the project, for an Admin', () => {
  for (const right of STUDIO_PROJECT_RIGHTS) {
    test(`${right}: what it holds works, and everything else answers 403 project_right`, async () => {
      const has = STUDIO_PROJECT_RIGHTS.indexOf(right)
      expect(await askAll(outsider, () => shutAll(outsider, right), ({ id, needs }) => (STUDIO_PROJECT_RIGHTS.indexOf(FOR_MORE[id]?.right ?? needs) <= has ? null : 'project_right'))).toEqual([])
    })
  }
})

describe('the role holds: the right to manage a project gives nobody more than their role does', () => {
  for (const role of ORG_ROLES) {
    test(role, async () => {
      const who = await s.member(`role-${role}`, role)
      expect(await askAll(who, () => shutAll(who, 'manage'), ({ id }) => {
        const action = FOR_MORE[id]?.action ?? routeAction(handlers[id], { params: {} }, who)!
        return roleAllows(role, action) ? null : 'role'
      })).toEqual([])
    })
  }
})
