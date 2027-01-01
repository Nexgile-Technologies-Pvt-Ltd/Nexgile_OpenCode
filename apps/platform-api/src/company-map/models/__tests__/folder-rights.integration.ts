/** Where each person sees the repositories that they may read at the Git server (CTL-5): a folder of another one is not there, for whoever brings in a model (DRF-4). */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rightsWorld, type RightsWorld } from '../../../../test/helpers/rights-world.ts'

setDefaultTimeout(120_000)
let r: RightsWorld
beforeAll(async () => {
  r = await rightsWorld()
  await r.g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.company_map', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await r.app.deps.flags.refresh()
  await r.reset()
}, 120_000)
afterAll(() => r?.close(), 60_000)

/** One of them has no file yet, and says so to whoever may read it. */
const isThere = (answer: Awaited<ReturnType<typeof ask>>) => answer.status === 200 || answer.body.error.details?.reason === 'no_folder'
const ask = (who: RightsWorld['people'][keyof RightsWorld['people']], repositoryId: string) => r.call(who, 'GET', `/api/v1/orgs/${r.org.id}/company-map/models/folder?repositoryId=${repositoryId}`)

test('somebody who may not read a repository at GitHub gets the same answer as for one that nobody has', async () => {
  const { olivia, rita } = r.people
  const { main, pay } = r.hosts.GitHub
  // as long as everybody sees the list of the organisation, both are there
  for (const id of [main, pay]) expect(isThere(await ask(olivia, id))).toBe(true)

  expect((await r.choose('person')).status).toBe(200)
  await r.link(olivia, 'GitHub')
  await r.link(rita, 'GitHub')
  expect([isThere(await ask(olivia, main)), isThere(await ask(rita, main)), isThere(await ask(rita, pay))]).toEqual([true, true, true])
  const [closed, never] = [await ask(olivia, pay), await ask(olivia, Bun.randomUUIDv7())]
  const without = ({ error: { requestId: _, ...error } }: { error: Record<string, unknown> }) => error
  expect([closed.status, without(closed.body)]).toEqual([404, without(never.body)])

  // what GitHub says now counts, and not what it said before
  await r.role('octo-owner', r.hosts.GitHub.mainName, 'none')
  r.g.w.clock.now += 61_000
  expect(isThere(await ask(olivia, main))).toBe(false)
  await r.role('octo-owner', r.hosts.GitHub.mainName, 'write')
})
