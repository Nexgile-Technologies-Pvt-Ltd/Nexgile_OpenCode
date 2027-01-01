/**
 * ORG-4 on PostgreSQL through platform-api: every route of Studio below a project, asked while somebody has locked the whole project. Those
 * that would change it, or let a release of it out, answer 409 `locked` and leave everything as it was. All others go on as before, and none
 * of them leads to another version. The requests are those of the isolation suite, so they are real ones.
 *
 * A new route below a project stands in neither list and fails here: say in one of them what it does with a lock. That the same service refuses
 * what comes from Git and from the assistant's own work is in locked-git.integration.ts and locked-assistant.integration.ts.
 *
 * Run by `bun run test:platform studio/locks` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES, StudioLocked, type AnyRouteDef } from '@nexgile/platform-client'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type FixtureSetup, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'

setDefaultTimeout(600_000)

const idsOf = (words: string) => words.trim().split(/\s+/).map((id) => `studio.${id}`)
/** What a lock of the whole project refuses, as docs/agents/project-locks.md says it. */
const REFUSED = idsOf(`
  projects.update projects.delete versions.save versions.restore store.take texts.take readySkills.takeInto readySkills.takeNewerIn tests.make tests.accept caseTests.take improve.take decisionTables.take modelChoice.take toolTexts.start toolTexts.work toolTexts.take map.settings map.decide map.approve map.drafts
  pipeline.send judges.use judges.takeAll judges.setSeverity judges.propose assistant.start assistant.send assistant.accept releases.ask releases.signAgain releases.approve releases.sign releases.allow ways.putValue companyMap.take`)
/**
 * What goes on: reading, trying, testing, comparing, talking about it, saying no, taking a release back, sending one to the trial Runtime, and who sees the project.
 * Bringing a branch into another one is asked here from the locked one. That a locked one takes nothing in is in ../../promotions/__tests__/promotions.integration.ts.
 */
const GOES_ON = idsOf(`
  projects.get projects.bringBack versions.list versions.sittings versions.get versions.files versions.file versions.package versions.compare versions.download notes.people
  access.get access.open access.find access.add access.change access.remove units.placeProject locks.list locks.lock locks.unlock locks.ask
  branches.list branches.make branches.rename branches.rules branches.delete branches.bringBack branches.takeIn
  promotions.list promotions.look promotions.compare promotions.files promotions.bring promotions.get promotions.answer promotions.renew promotions.withdraw promotions.undo promotions.request promotions.merge
  store.origin texts.ofProject readySkills.inProject readySkills.newerIn readySkills.readers git.get git.connect git.look git.decide git.disconnect git.owners git.make
  map.list map.reviewers map.get map.history map.source map.compare map.serviceFile map.checks documents.read
  answers.ofChat answers.mark answers.unmark answers.notRight answers.done examples.list tables.asked tables.places tables.ask tables.work tables.stop systems.places systems.ask systems.work systems.stop
  assistant.get assistant.addDocument assistant.removeDocument assistant.chat assistant.events assistant.stop assistant.delete assistant.draft assistant.refuse
  tests.get tests.files tests.cases tests.createSet tests.updateSet tests.deleteSet tests.lookPast tests.keepPast tests.decide tests.lock tests.change tests.ask tests.takeBack tests.decline tests.saved tests.lookSaved tests.keepSaved tests.withRelease
  caseTests.list caseTests.get caseTests.decline testReports.list testReports.get testReports.file rounds.list rounds.get rounds.talk rounds.start rounds.stop rounds.judge
  improve.page improve.look improve.start improve.get improve.stop improve.refuse improve.allow findings.get findings.state findings.people findings.give watches.list watches.set
  pipeline.check pipeline.tests pipeline.release pipeline.places judges.ofProject judges.measure judges.stop judges.runs judges.try judges.tried judges.stopTry
  modelChoice.get modelChoice.ask modelChoice.hints modelChoice.try modelChoice.stop toolTexts.get toolTexts.calls toolTexts.estimate toolTexts.leave protect.try
  classes.list classes.get classes.add classes.case classes.mark classes.delete classes.take classes.measure classes.stop
  decisionTables.ofProject decisionTables.effect
  tries.list tries.look tries.chats tries.chat tryPins.list tryPins.add tryPins.delete tries.input tries.start tries.say tries.stop tryFiles.list tryFiles.add tryFiles.text tryFiles.delete
  releases.page releases.list releases.get releases.file releases.refuse releases.withdraw releases.statement releases.takeBack releases.addReport releases.runTests releases.stopTests
  ways.get ways.choose ways.values ways.settings ways.addValue ways.removeValue
  companyMap.ofProject companyMap.entries companyMap.effect companyMap.given companyMap.give
  trial.release trial.send`)

const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!

let s: AccessWorld
beforeAll(async () => {
  s = await accessWorld('every-way')
})
afterAll(() => s?.close())

const setUp = (id: string): Promise<FixtureSetup> => (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)
const send = (id: string, input: FixtureRequest): Promise<Answer> => {
  const { method, path, body } = requestFor(routeOf(id), input)
  s.w.clock.now += 1_000
  // an Owner may do everything in it
  return s.w.call(s.c.members.A.owner, method, path, body)
}

/** What nobody may change while it is locked: its name, its versions, the map with its decisions, and how its releases stand. */
async function whatIsLocked(projectId: string): Promise<string> {
  const { admin } = s.w.t
  const sum = async (table: string, key: string, without = '{}') =>
    ((await admin.unsafe(`select coalesce(bit_xor(hashtextextended((to_jsonb(t) - '${without}'::text[])::text, 0)), 0)::text as sum, count(*)::int as n from ${table} t where ${key} = '${projectId}'`)) as Array<{ sum: string; n: number }>)[0]!
  return JSON.stringify([
    await admin`select title, description, version, deleted_at from studio_projects where id = ${projectId}`,
    // a comparison keeps its versions, which changes nothing in them
    await sum('studio_versions', 'project_id', '{kept_for}'), await sum('studio_files', 'project_id'), await sum('studio_map_decisions', 'project_id'),
    // whoever looks at the page of releases first makes the row of the map, with what it has without anybody's choice
    await admin`select people_for_final from studio_maps where project_id = ${projectId} and people_for_final <> 2`,
    await admin`select id, state from studio_releases where project_id = ${projectId} and state in ('approved', 'published') order by id`,
  ])
}

async function lock(projectId: string, path = ''): Promise<void> {
  await s.w.t.admin`
    insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by) values (${Bun.randomUUIDv7()}, ${s.A}, ${projectId}, ${path}, 'The audit looks at it.', 1, ${s.c.members.A.admin.userId})
    on conflict do nothing`
}
const isLocked = ({ status, body }: Answer) => status === 409 && body.error?.details?.reason === 'locked'

test('each route below a project is in one of the two lists', () => {
  expect([...REFUSED, ...GOES_ON].sort()).toEqual(STUDIO_ROUTE_IDS.filter((id) => routeOf(id).path.includes('/studio/projects/:projectId')).sort())
})

describe('the whole project is locked', () => {
  test('whatever would change it, or release it, answers 409 locked, and nothing of it changes', async () => {
    const wrong: unknown[] = []
    for (const id of REFUSED) {
      const { input } = await setUp(id)
      const { projectId } = input.params!
      await lock(projectId!)
      const before = await whatIsLocked(projectId!)
      const answer = await send(id, input)
      if (!isLocked(answer) || !StudioLocked.safeParse(answer.body.error.details).success) wrong.push({ id, status: answer.status, error: answer.body?.error })
      const after = await whatIsLocked(projectId!)
      if (after !== before) wrong.push({ id, before, after })
    }
    expect(wrong).toEqual([])
  })

  test('everything else goes on, and none of it changes what is locked', async () => {
    const wrong: unknown[] = []
    for (const id of GOES_ON) {
      const { input } = await setUp(id)
      const { projectId } = input.params!
      if (id !== 'studio.locks.lock') await lock(projectId!)
      const before = await whatIsLocked(projectId!)
      const answer = await send(id, input)
      if (isLocked(answer) || answer.status === 403) wrong.push({ id, status: answer.status, error: answer.body?.error })
      // bringing a deleted project back changes that it is deleted, and a release that is taken back is none any more
      const after = await whatIsLocked(projectId!)
      if (after !== before && !['studio.projects.bringBack', 'studio.releases.takeBack'].includes(id)) wrong.push({ id, before, after })
    }
    expect(wrong).toEqual([])
  })
})

test('the switch is off: nobody could unlock, so nothing is refused for a lock', async () => {
  await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
  await s.w.deps.flags.refresh()
  try {
    const refused: string[] = []
    for (const id of REFUSED) {
      const { input } = await setUp(id)
      await lock(input.params!.projectId!)
      if (isLocked(await send(id, input))) refused.push(id)
    }
    expect(refused).toEqual([])
    const { input } = await setUp('studio.projects.get')
    await lock(input.params!.projectId!)
    expect((await send('studio.projects.get', input)).body.locks).toBeUndefined()
    for (const id of ['studio.locks.list', 'studio.locks.lock', 'studio.locks.unlock', 'studio.locks.ask']) {
      const { body, status } = await send(id, (await setUp(id)).input)
      expect([id, status, body.error.code]).toEqual([id, 403, 'feature_disabled'])
    }
  } finally {
    await s.w.t.admin`delete from feature_flags where key = 'studio.gaps.org'`
    await s.w.deps.flags.refresh()
  }
})
