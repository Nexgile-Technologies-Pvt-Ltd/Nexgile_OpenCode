/**
 * ORG-1 on PostgreSQL through platform-api: every route of Studio, asked by somebody to whom the project is shut (404, exactly as for a
 * project that is not there, and nothing changes), and asked with each right on the project and each role in the organisation. The requests
 * are those of the isolation suite (test/isolation-fixtures.ts), so they are real ones: with the right each does something.
 *
 * A new route below a project stands in none of the lists of `NEEDS` and fails here, as does a new one of the whole organisation that is
 * not in `OF_THE_ORGANISATION`. Run by `bun run test:platform studio/access` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_ROLES, ROUTES, STUDIO_PROJECT_RIGHTS, type AnyRouteDef, type StudioProjectRight } from '@nexgile/platform-client'
import { requestFor, routeAction } from '../../../../test/helpers/isolation.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type FixtureSetup, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import type { Action } from '../../../authz/actions.ts'
import { roleAllows } from '../../../authz/policy.ts'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { createHandlers } from '../../../handlers.ts'
import { accessWorld, type AccessWorld } from './access-world.ts'

setDefaultTimeout(900_000)

/** The right on the project that each route below a project needs, as docs/agents/project-members.md says it. */
const NEEDS: Record<StudioProjectRight, string> = {
  look: `
    access.get locks.list projects.get versions.list versions.sittings versions.get versions.files versions.file versions.package versions.download versions.compare store.origin texts.ofProject git.get
    map.list map.reviewers map.get map.history map.source tests.get tests.files tests.cases judges.ofProject tries.list tries.look tries.input tryFiles.list releases.page releases.list releases.get releases.file pipeline.tests pipeline.release`,
  change: `
    locks.ask projects.update versions.save versions.restore store.take texts.take notes.people git.look git.decide map.drafts map.compare map.serviceFile map.checks documents.read
    assistant.get assistant.start assistant.addDocument assistant.removeDocument assistant.chat assistant.send assistant.events assistant.stop assistant.delete assistant.draft assistant.accept assistant.refuse
    judges.use judges.measure judges.stop
    tests.make tests.createSet tests.lookPast tests.keepPast tries.start tries.say tries.stop tryFiles.add tryFiles.text tryFiles.delete releases.ask releases.withdraw releases.addReport releases.runTests releases.stopTests pipeline.send pipeline.check`,
  release: `
    locks.lock locks.unlock map.settings map.decide map.approve tests.updateSet tests.deleteSet tests.decide tests.lock releases.approve releases.refuse releases.allow releases.statement releases.sign releases.takeBack`,
  manage: `access.open access.find access.add access.change access.remove git.connect git.disconnect projects.delete projects.bringBack`,
}
/** A route that asks for more when its request does, as the one of the isolation suite: the locked cases are for whoever may approve. */
const FOR_MORE: Record<string, { right: StudioProjectRight; action: Action }> = { 'studio.tests.files': { right: 'release', action: 'studio.entry.approve' } }
const idsOf = (words: string) => words.trim().split(/\s+/).map((id) => `studio.${id}`)
const BELOW = STUDIO_PROJECT_RIGHTS.flatMap((right) => idsOf(NEEDS[right]).map((id) => ({ id, needs: right })))
/** The routes of the whole organisation. None of them tells of a project that is shut to whoever asks, but the first, which is there for Owners and Admins to find one. */
const FINDS = 'studio.access.shut'
const OF_THE_ORGANISATION = idsOf(`
  access.shut access.letIn access.settings access.updateSettings groups.list groups.create groups.get groups.find groups.update groups.delete groups.add groups.remove
  home.get projects.list projects.create agents.list progress.list texts.list texts.create texts.get texts.write texts.version texts.delete
  judges.list judges.create judges.get judges.write judges.version judges.delete judges.answers judges.addAnswers judges.answer judges.mark judges.deleteAnswer
  store.list store.putIn store.use store.delete store.withdraw store.bringBack store.compare store.package store.decide store.takeBack
  registry.list registry.csv registry.agent registry.note registry.makeFolder registry.renameFolder registry.deleteFolder registry.addOutside registry.outside registry.changeOutside registry.deleteOutside
  registry.readCard registry.views registry.keepView registry.deleteView registry.settings
  runtimes.list runtimes.create runtimes.get runtimes.rename runtimes.delete runtimes.newCode runtimes.takeBack runtimes.numbers signing.get signing.setKey signing.update`)

const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
const isBelowProject = (id: string) => routeOf(id).path.includes('/studio/projects/:projectId')

let s: AccessWorld
let handlers: Record<string, unknown>
/** Somebody whose role allows everything that an Admin may do, and who has no right on any project. */
let outsider: Person
beforeAll(async () => {
  s = await accessWorld('every-route')
  handlers = createHandlers(s.w.deps) as unknown as Record<string, unknown>
  outsider = await s.member('outsider', 'admin')
})
afterAll(() => s?.close())

/** A project and what the request names, as if nobody had changed what a new project is. */
async function setUp(id: string): Promise<FixtureSetup> {
  await s.w.t.admin`delete from studio_access_settings where org_id = ${s.A}`
  return (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)
}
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
const send = (id: string, who: Person, input: FixtureRequest): Promise<Answer> => {
  const { method, path, body } = requestFor(routeOf(id), input)
  // more than a person asks in a minute
  s.w.clock.now += 1_000
  return s.w.call(who, method, path, body)
}
const errorOf = ({ status, body }: Answer) => ({ status, code: body.error?.code, message: body.error?.message, details: body.error?.details })

let tables: string[] = []
/** A sum of everything that Studio keeps of organisation A. */
async function studioOfA(): Promise<string> {
  if (tables.length === 0) {
    tables = ((await s.w.t.admin`
      select c.table_name as name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.column_name = 'org_id' and (c.table_name like 'studio\\_%' or c.table_name like 'org\\_group%' or c.table_name in ('jobs', 'notifications'))`) as Array<{ name: string }>).map(({ name }) => name)
    expect(tables.length).toBeGreaterThan(35)
  }
  const each = tables.map((name) => `select '${name}' || count(*) || ':' || coalesce(bit_xor(hashtextextended(row_to_json(t)::text, 0)), 0) as sum from ${name} t where org_id = '${s.A}'`)
  return ((await s.w.t.admin.unsafe(`select string_agg(sum, ' ' order by sum) as sums from (${each.join(' union all ')}) x`)) as Array<{ sums: string }>)[0]!.sums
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
      if (id === FINDS && who === outsider) expect(told.length).toBeGreaterThan(0)
      // whoever lets themselves in sees that one from then on
      else if (id === 'studio.access.letIn' && who === outsider) expect(told.map((project) => project.id)).toEqual([input.params!.projectId!])
      else if (told.length > 0) wrong.push({ id, told })
      if (answer.status >= 500) wrong.push({ id, status: answer.status })
    }
  }
  expect(wrong).toEqual([])
})

/** Asks each route, with a new project after each answer that may have changed something. `expected`: the refusal, or null. */
async function askAll(who: Person, may: StudioProjectRight, expected: (route: { id: string; needs: StudioProjectRight }) => string | null): Promise<unknown[]> {
  const wrong: unknown[] = []
  for (const route of BELOW) {
    const { input } = await setUp(route.id)
    await shutAll(who, may)
    const refusal = expected(route)
    const before = refusal === null ? '' : await studioOfA()
    const answer = await send(route.id, who, input)
    // a chat is its own person's, a try needs a Runtime, and Git needs an app (503): what is not there then is not the project
    const isGone = answer.status === 404 && /project/i.test(answer.body.error.message)
    const reason = answer.status === 403 ? (answer.body.error.details?.reason ?? 'role') : isGone ? 'not there' : answer.status >= 500 && answer.status !== 503 ? answer.status : null
    if (reason !== refusal) wrong.push({ id: route.id, expected: refusal, ...errorOf(answer) })
    if (refusal !== null && (await studioOfA()) !== before) wrong.push({ id: route.id, changed: true })
  }
  return wrong
}

describe('each right on the project, for an Admin', () => {
  for (const right of STUDIO_PROJECT_RIGHTS) {
    test(`${right}: what it holds works, and everything else answers 403 project_right`, async () => {
      const has = STUDIO_PROJECT_RIGHTS.indexOf(right)
      expect(await askAll(outsider, right, ({ id, needs }) => (STUDIO_PROJECT_RIGHTS.indexOf(FOR_MORE[id]?.right ?? needs) <= has ? null : 'project_right'))).toEqual([])
    })
  }
})

describe('the role holds: the right to manage a project gives nobody more than their role does', () => {
  for (const role of ORG_ROLES) {
    test(role, async () => {
      const who = await s.member(`role-${role}`, role)
      expect(await askAll(who, 'manage', ({ id }) => {
        const action = FOR_MORE[id]?.action ?? routeAction(handlers[id], { params: {} }, who)!
        return roleAllows(role, action) ? null : 'role'
      })).toEqual([])
    })
  }
})
