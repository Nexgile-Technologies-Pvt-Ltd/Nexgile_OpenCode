/**
 * SGN-7: every route of an organisation, called by a supplier: a member with a role on one feature of each project, and nothing
 * else of it (docs/adr/0027-project-areas.md). All that the isolation fixtures make is outside that part.
 *
 * **A new route of a project needs nothing here**: it is closed to people with a role on a part, and this test expects the 404 of
 * somebody without a role. One that is opened to them (`src/authz/area-routes.ts`) must then say nothing of the rest of the
 * project: the test looks for the ids and the words of everything the project holds in what it answers.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { AREA_ROUTES } from '../src/authz/area-routes.ts'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import { createHandlers } from '../src/handlers.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { areaPass, type PassInput } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let supplier: Person
let handlers: Record<string, unknown>
const own = new Set<string>()

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'area-operator-token' } })
  ctx = await twoOrgs(w, 'are')
  // as main.ts does: a repair of a finding starts a thread
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
  supplier = await w.signIn(uniqueEmail('supplier'))
  await addMember(w, ctx.orgA.id, supplier, 'editor')
}, 120_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await w?.close()
})

const sha = new Bun.CryptoHasher('sha256').update('# Shipping').digest('hex')

/** A role on a feature "Shipping" of its own, as an Editor, in every project A has now. */
async function giveParts(): Promise<ReadonlySet<string>> {
  const { admin } = w.t
  await admin`update spec_projects set visibility = 'private' where org_id = ${ctx.orgA.id} and kind <> 'org_knowledge' and visibility <> 'private'`
  const missing = (await admin`
    select p.id from spec_projects p where p.org_id = ${ctx.orgA.id} and p.kind = 'project' and p.archived_at is null
      and not exists (select 1 from spec_project_area_members a where a.project_id = p.id and a.user_id = ${supplier.userId})
      -- one they made themselves on the way is all theirs
      and not exists (select 1 from spec_project_members m where m.project_id = p.id and m.user_id = ${supplier.userId})`) as Array<{ id: string }>
  for (const { id } of missing) {
    const feature = crypto.randomUUID()
    own.add(feature)
    await admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, position)
      values (${feature}, ${ctx.orgA.id}, ${id}, 'feature', ${`shipping-${feature.slice(0, 8)}`}, 'Shipping of the supplier', '# Shipping', ${sha}, 10, 'a1')`
    await admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${ctx.orgA.id}, ${id}, ${supplier.userId}, 'editor', now(), now())`
    await admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${ctx.orgA.id}, ${id}, ${supplier.userId}, ${feature})`
  }
  return new Set([...own, 'shipping of the supplier', '# shipping', ...[...own].map((id) => `shipping-${id.slice(0, 8)}`)])
}

const input = (): PassInput => ({ app: w, routes: ROUTES, fixtures: ISOLATION_FIXTURES, ctx, handlers })
const LIMIT = Math.max(300_000, Object.keys(ROUTES).length * 1_000)

describe('every route of the organisation as a supplier with a role on a part', () => {
  test('an open route is a route, and has a fixture that calls it', () => {
    const fixtures = ISOLATION_FIXTURES as Record<string, IsolationFixture>
    expect([...AREA_ROUTES].filter((id) => !(id in ROUTES))).toEqual([])
    expect([...AREA_ROUTES].filter((id) => typeof fixtures[id]?.setup !== 'function')).toEqual([])
  })

  test('closed ones answer 404, and nobody tells of the rest of the project', async () => {
    const at = performance.now()
    const only = process.env.AREA_ONLY ? new RegExp(process.env.AREA_ONLY) : null
    const all = input()
    const walked = await areaPass(only ? { ...all, routes: Object.fromEntries(Object.entries(ROUTES).filter(([id]) => only.test(id))) } : all, supplier, giveParts, AREA_ROUTES)
    console.info(`supplier walk: ${walked.calls} routes, ${walked.closed} closed, ${walked.problems.length} problems, ${Math.round(performance.now() - at)} ms`)
    expect(walked.problems).toEqual([])
  }, LIMIT)
})
