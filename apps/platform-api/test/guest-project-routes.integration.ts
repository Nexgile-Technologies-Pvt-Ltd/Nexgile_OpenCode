/**
 * SGN-10: every route of an organisation, called by a guest who is an Editor of whole projects (docs/adr/0028-guests-of-a-project.md),
 * the walk of SGN-2 (guest-routes.integration.ts) for them. Twice:
 *
 * - with a project of their own and nothing else, they learn nothing of the other projects, which is where the ids come from;
 * - with a role on every project, the routes that are not made for them stay closed, and the open ones say nothing of the
 *   organisation: its members' addresses, its settings, connections, tokens and workspaces.
 *
 * **A new route needs nothing here**: it is closed to such a guest until `src/authz/guest-project-routes.ts` names it, and this test
 * expects the 404 of somebody outside.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { GUEST_PROJECT_ROUTES } from '../src/authz/guest-project-routes.ts'
import { createHandlers } from '../src/handlers.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { guestRows } from './helpers/guests.ts'
import { areaPass, orgValuesOfA, outsideValuesOfA, type PassInput } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let handlers: Record<string, unknown>
/** A guest of one new project, and one of every project; `stranger` is a member who has done nothing anywhere. */
let one: Person
let all: Person
let stranger: Person
let ownProject = ''

/** What is open to them; the pages of single documents (SGN-2) say nothing here, and guest-routes.integration.ts walks them. */
const OPEN: ReadonlySet<string> = new Set([...GUEST_PROJECT_ROUTES, ...Object.keys(ROUTES).filter((id) => id.startsWith('guest.'))])

const guests = new Map<string, string>()
/** An Editor's role on `projectIds`, for the guest `who`. */
async function giveProjects(who: Person, projectIds: readonly string[]): Promise<void> {
  const { admin } = w.t
  for (const projectId of projectIds) {
    const base = { orgId: ctx.orgA.id, projectId, by: ctx.members.A.owner.userId, role: 'editor' as const, now: w.clock.now }
    const guestId = guests.get(who.userId)
    if (!guestId) guests.set(who.userId, (await guestRows(admin, { ...base, userId: who.userId, email: who.email })).guestId)
    else
      await admin`insert into org_guest_grants (id, org_id, guest_id, project_id, role, ends_at, created_by, created_at)
        values (gen_random_uuid(), ${ctx.orgA.id}, ${guestId}, ${projectId}, 'editor', now() + interval '80 days', ${base.by}, now())`
  }
}
const projectsOfA = async (without: string): Promise<string[]> =>
  ((await w.t.admin`
    select p.id from spec_projects p where p.org_id = ${ctx.orgA.id} and p.kind = 'project' and p.archived_at is null
      and not exists (select 1 from org_guest_grants g where g.project_id = p.id and g.guest_id = ${without}::uuid)`) as Array<{ id: string }>).map((p) => p.id)

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'guest-operator-token', rateLimitFactor: 1000 } })
  ctx = await twoOrgs(w, 'gpr')
  handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
  one = await w.signIn(uniqueEmail('one', 'guests.test'))
  all = await w.signIn(uniqueEmail('all', 'guests.test'))
  stranger = await w.signIn(uniqueEmail('stranger'))
  await addMember(w, ctx.orgA.id, stranger, 'editor')
  await w.t.admin`update users set display_name = 'Zebulon Nobodyknows' where id = ${stranger.userId}`
  const owner = ctx.members.A.owner.userId
  ownProject = await w.t.db.withOrg(
    ctx.orgA.id,
    async (tx) =>
      (await createProject(tx, { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }, { userId: owner, source: 'person' }, { name: 'Of the guest', key: 'GOWN', visibility: 'private', description: 'Theirs to work in' })).id,
    { userId: owner },
  )
  await giveProjects(one, [ownProject])
}, 120_000)
afterAll(async () => {
  await w?.close()
  // beside other work, closing what thousands of calls used takes longer than the 5 seconds of a hook
}, 60_000)

const only = process.env.AREA_ONLY ? new RegExp(process.env.AREA_ONLY) : null
const input = (): PassInput => ({
  app: w,
  routes: only ? Object.fromEntries(Object.entries(ROUTES).filter(([id]) => only.test(id))) : ROUTES,
  fixtures: ISOLATION_FIXTURES,
  ctx,
  handlers,
})
const LIMIT = Math.max(300_000, Object.keys(ROUTES).length * 1_000)

describe('every route of the organisation as a guest who is an Editor', () => {
  test('an open route is a route, and has a fixture that calls it', () => {
    const fixtures = ISOLATION_FIXTURES as Record<string, IsolationFixture>
    expect([...GUEST_PROJECT_ROUTES].filter((id) => !(id in ROUTES))).toEqual([])
    expect([...GUEST_PROJECT_ROUTES].filter((id) => typeof fixtures[id]?.setup !== 'function')).toEqual([])
  })

  test('of a project of their own: they learn nothing of any other', async () => {
    const at = performance.now()
    const own = new Set(['of the guest', ownProject])
    const others = async () => [...(await outsideValuesOfA(ctx, null, own)), ...(await orgValuesOfA(ctx, one.userId)).filter((v) => !own.has(v)), stranger.userId, 'zebulon nobodyknows']
    const walked = await areaPass(input(), one, async () => new Set(), OPEN, others)
    console.info(`guest of one project: ${walked.calls} routes, ${walked.closed} closed, answered ${walked.answered.join(' ')}, ${Math.round(performance.now() - at)} ms`)
    expect(walked.problems).toEqual([])
    // the routes that ask about a thing of another project find nothing; those that answered are about themselves
    expect(walked.answered.filter((id) => !ANSWERS_WITHOUT_A_PROJECT.has(id))).toEqual([])
  }, LIMIT)

  test('of every project: what is not made for them stays closed, and nobody tells of the organisation', async () => {
    const at = performance.now()
    const give = async () => {
      await giveProjects(all, await projectsOfA(guests.get(all.userId) ?? crypto.randomUUID()))
      return new Set<string>()
    }
    const ofTheOrg = async () => [...(await orgValuesOfA(ctx, all.userId, true)), stranger.userId, 'zebulon nobodyknows']
    const walked = await areaPass(input(), all, give, OPEN, ofTheOrg)
    console.info(`guest of every project: ${walked.calls} routes, ${walked.closed} closed, ${walked.answered.length} answered, ${Math.round(performance.now() - at)} ms`)
    expect(walked.problems).toEqual([])
  }, LIMIT)
})

/** The open routes that name no project: they answer about the guest, or with what is theirs. */
const ANSWERS_WITHOUT_A_PROJECT = new Set<string>(['me.apiTokens.create', 'flags.org', 'orgs.personalData.get', 'guest.documents.list', 'guest.changeRequests.list', 'guest.evidence.check', 'guest.questionSets.list', 'specs.projects.list', 'specs.workItems.myWork'])
