/**
 * QAL-2: every route of an organisation, called by a colleague of another team: a member (Editor) with a private project of their own
 * and no role on the others, which are private too. All that the isolation fixtures make is of the other teams.
 *
 * **A new route of a project needs nothing here**: this test expects the 404 of somebody without a role. What an answer of any route,
 * also of those that belong to no project, may never say are the ids and the words of what those projects hold.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import { createHandlers } from '../src/handlers.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'
import { ISOLATION_FIXTURES } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { areaPass, outsideValuesOfA, type PassInput } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let colleague: Person
let handlers: Record<string, unknown>
let ownProject = ''

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'team-operator-token' } })
  ctx = await twoOrgs(w, 'oth')
  // as main.ts does: a repair of a finding starts a thread
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
  colleague = await w.signIn(uniqueEmail('colleague'))
  await addMember(w, ctx.orgA.id, colleague, 'editor')
  ownProject = await w.t.db.withOrg(
    ctx.orgA.id,
    async (tx) =>
      (await createProject(tx, { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }, { userId: colleague.userId, source: 'person' }, { name: 'Of the colleague', key: 'COLL', visibility: 'private' })).id,
    { userId: colleague.userId },
  )
}, 120_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await w?.close()
})

const only = process.env.AREA_ONLY ? new RegExp(process.env.AREA_ONLY) : null
const input = (): PassInput => ({
  app: w,
  routes: only ? Object.fromEntries(Object.entries(ROUTES).filter(([id]) => only.test(id))) : ROUTES,
  fixtures: ISOLATION_FIXTURES,
  ctx,
  handlers,
})
const LIMIT = Math.max(300_000, Object.keys(ROUTES).length * 1_000)

/** Every project and programme of the others is private, also those that a fixture just made, and the colleague has no role there. */
async function closeTheOthers(): Promise<ReadonlySet<string>> {
  const { admin } = w.t
  await admin`update spec_projects set visibility = 'private' where org_id = ${ctx.orgA.id} and kind <> 'org_knowledge' and visibility <> 'private'`
  return new Set()
}

describe('every route of the organisation as a colleague of another team', () => {
  test('what belongs to a project answers 404, and nobody tells of what it holds', async () => {
    const at = performance.now()
    // "Quality targets" is what an entry of the standard topics is called, which everybody reads
    const own = new Set(['of the colleague', ownProject, 'quality targets'])
    // Reading all that the projects hold takes longer than a call: it is done for every twentieth, and for each answer that seems to tell
    // of something; between them, what the route's own fixture made is added.
    let known: string[] = []
    let calls = 0
    const ofTheOthers = async (made: readonly string[] | null): Promise<string[]> => {
      if (made === null || calls++ % 20 === 0) known = await outsideValuesOfA(ctx, null, own)
      return made === null ? known : [...known, ...made.filter((v) => v.length >= 8).map((v) => v.toLowerCase())]
    }
    const walked = await areaPass(input(), colleague, closeTheOthers, new Set(), undefined, ofTheOthers)
    console.info(`colleague walk: ${walked.calls} routes, ${walked.closed} closed, answered ${walked.answered.length}, ${walked.problems.length} problems, ${Math.round(performance.now() - at)} ms`)
    if (process.env.AREA_LIST) console.info(walked.answered.join('\n'))
    expect(walked.problems).toEqual([])
  }, LIMIT)
})
