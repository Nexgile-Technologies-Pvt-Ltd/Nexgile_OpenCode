/**
 * LST (#2305): every route of a project, called by a colleague at the address of their own project, with the ids of what another team's
 * private project holds in the rest of the address, in the query and in the body (other-team-routes.integration.ts has the address of the
 * other project itself, which is closed).
 *
 * No answer tells of the other project, no row of it changes, and no row of the colleague's own project keeps an id of it: what is kept
 * once could be read, or changed, through it later.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import { createHandlers } from '../src/handlers.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'
import { ISOLATION_FIXTURES } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { leaked, requestFor, watchProjects, type TouchedRow } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let colleague: Person
let own = ''
let touched: () => Promise<TouchedRow[]>

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'own-operator-token' } })
  ctx = await twoOrgs(w, 'own')
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  createHandlers(w.deps)
  colleague = await w.signIn(uniqueEmail('colleague'))
  await addMember(w, ctx.orgA.id, colleague, 'editor')
  const limits = { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }
  own = await w.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => (await createProject(tx, { audit: w.deps.auditSink, limits, now: () => w.clock.now }, { userId: colleague.userId, source: 'person' }, { name: 'Of the colleague', key: 'COLL', visibility: 'private' })).id,
    { userId: colleague.userId },
  )
  touched = await watchProjects(ctx)
}, 120_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await w?.close()
})

/** What these tell of, or keep, is the organisation's: each of its projects may use it, and its name in the fixture is a secret of another organisation. */
const OF_THE_ORGANISATION: Readonly<Record<string, string>> = {
  'specs.repositories.connect': 'a repository that is connected to the organisation',
  'specs.repositoryCreations.create': 'a place of the organisation where repositories are made',
  'specs.publishing.get': 'the wikis that an administrator connected',
  'specs.publishing.set': 'the wikis that an administrator connected',
  'specs.controlLists.use': 'a list of controls of the organisation',
  'specs.topics.get': 'the topics of the organisation',
  'specs.requirementCases.get': "the organisation's list of cases",
  'specs.requirementCases.reset': "the organisation's list of cases",
  'specs.agentModels.list': 'the models that an administrator connected',
  'specs.standards.project': 'the rules of the organisation',
  'specs.standards.setKinds': 'the rules of the organisation',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/
const only = process.env.OWN_ONLY ? new RegExp(process.env.OWN_ONLY) : null
const routes = Object.entries(ROUTES).filter(([id, route]) => route.scope === 'org' && route.path.includes('/:projectId') && (!only || only.test(id)))

describe('every route of a project at the address of an own project, with the ids of another', () => {
  test('nothing of the other is told, changed or kept', async () => {
    const at = performance.now()
    const problems: string[] = []
    const answered: string[] = []
    let calls = 0
    for (const [id, route] of routes) {
      const fixture = ISOLATION_FIXTURES[id as keyof typeof ISOLATION_FIXTURES]
      if (!fixture || typeof fixture.setup !== 'function') continue
      const s = await fixture.setup(ctx)
      const other = s.input.params?.projectId
      if (!other || !UUID.test(other)) continue
      await w.t.admin`update spec_projects set visibility = 'private' where org_id = ${ctx.orgA.id} and kind <> 'org_knowledge' and visibility <> 'private'`
      // a route before this one may have put it away
      await w.t.admin`update spec_projects set archived_at = null where id = ${own} and archived_at is not null`
      const { method, path, body } = requestFor(route, { ...s.input, params: { ...s.input.params, projectId: own } })
      const ids = s.ids.map((v) => v.toLowerCase()).filter((v) => v.length >= 8)
      await touched()
      const answer = await w.call(colleague, method, path, body)
      calls++
      const said = `${path}\n${JSON.stringify(body ?? null)}`.toLowerCase()
      const line = `${id}: ${method} ${path} → ${answer.status}`
      if (answer.status >= 500 && answer.body?.error?.code === 'internal') problems.push(`${line} (${answer.text.slice(0, 160)})`)
      const rows = await touched()
      const changed = new Set(rows.filter((r) => r.projectId === other).map((r) => r.table))
      if (changed.size > 0) problems.push(`${line}: rows of the other project changed (${[...changed].join(', ')})`)
      if (answer.status < 300) answered.push(id)
      const told = leaked(answer, ids).filter((v) => !said.includes(v))
      const kept = new Set(rows.filter((r) => r.projectId === own && ids.some((v) => r.row.includes(v))).map((r) => r.table))
      if (Object.hasOwn(OF_THE_ORGANISATION, id)) {
        if (told.length + kept.size === 0) problems.push(`${line} tells of nothing and keeps nothing any more: take it out of OF_THE_ORGANISATION`)
        continue
      }
      if (told.length > 0) problems.push(`${line} tells of ${told.slice(0, 3).join(', ')}`)
      if (kept.size > 0) problems.push(`${line}: a row of the own project names something of the other (${[...kept].join(', ')})`)
    }
    console.info(`own project walk: ${calls} routes, answered ${answered.length}, ${problems.length} problems, ${Math.round(performance.now() - at)} ms`)
    if (process.env.OWN_LIST) console.info(answered.join('\n'))
    expect(problems).toEqual([])
    if (!only) expect(calls).toBeGreaterThan(900)
  }, Math.max(300_000, routes.length * 2_000))
})
