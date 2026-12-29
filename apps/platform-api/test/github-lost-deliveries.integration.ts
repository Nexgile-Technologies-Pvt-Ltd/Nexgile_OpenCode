/**
 * QAL-1: webhooks that GitHub could not deliver, against OPS-01's fake GitHub (which sends each once and nothing again by itself) and PostgreSQL:
 * platform-api was away for a while, and GitHub is asked for what it missed.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { gitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { askForLost, LOST_DELIVERIES_JOB, registerLostDeliveries } from '../src/modules/git/github/lost-deliveries.ts'
import { SYNC_JOB } from '../src/modules/git/github/sync.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import type { JobContext } from '../src/jobs/registry.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'
import { BASE } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

let g: GitHubWorld
/** What happens to a webhook on its way: it arrives, nobody answers, a proxy answers for us, or it arrives and the answer comes too late. */
let way: 'open' | 'down' | 'bad gateway' | 'late' = 'open'
const heard: GitEvent[] = []
let stop: () => void

beforeAll(async () => {
  g = await githubWorld({
    withoutLostDeliveries: true,
    webhookTarget: async (request) => {
      if (way === 'down') throw new Error('connection refused')
      if (way === 'bad gateway') return new Response('Bad Gateway', { status: 502 })
      const res = await g.w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers: Object.fromEntries(request.headers), body: await request.text() })
      return way === 'late' ? new Response('Gateway Timeout', { status: 504 }) : res
    },
  })
  expect((await g.install(g.members.admin, g.org.id, { installation: 42 })).location).toContain('installed=1')
  await g.until(10_000, async () => (await repositories()).length === 3, 'the first sync')
  stop = gitEventBus.subscribe('test.lost', {}, async (e) => void heard.push(e))
}, 120_000)
afterAll(async () => {
  stop?.()
  await g?.close()
})
beforeEach(() => {
  way = 'open'
  heard.length = 0
})

const repositories = async () => (await g.w.t.admin`select id, external_id as "externalId", full_name as "fullName", default_branch as branch from repositories where org_id = ${g.org.id} and removed_at is null order by 2`) as Array<{ id: string; externalId: string; fullName: string; branch: string }>
const pushOf = (n: number) => ({ ref: 'refs/heads/main', before: 'a'.repeat(40), after: String(n).repeat(40), commits: [], repository: { id: 50_001, full_name: 'octo-org/alpha', default_branch: 'main', pushed_at: 1_800_000_000 + n }, installation: { id: 42 } })
const send = async (event: string, payload: unknown): Promise<string> => {
  const before = g.fake.deliveries.length
  await g.fake.sendWebhook(event, payload)
  return g.fake.deliveries[before]!.id
}
const status = async (id: string) => ((await g.w.t.admin`select status from webhook_deliveries where delivery_id = ${id}`)[0] as { status: string } | undefined)?.status ?? null
const isDone = (id: string) => async () => ['done', 'ignored'].includes((await status(id)) ?? '')
const ask = (minutesLater = 0) => askForLost(g.w.deps.git, g.w.t.db, () => new Date(Date.now() + minutesLater * 60_000))

describe('platform-api was away', () => {
  test('GitHub is asked for one, and when it arrives for the others, the oldest first; what they start is started once', async () => {
    way = 'down'
    const lost = [await send('push', pushOf(1)), await send('push', pushOf(2)), await send('pull_request', { action: 'closed', number: 7, repository: { id: 50_001, full_name: 'octo-org/alpha' }, installation: { id: 42 } })]
    expect(await Promise.all(lost.map(status))).toEqual([null, null, null])
    // still away: one was asked for, and no hurry
    expect(await ask()).toEqual({ asked: 1, goesOn: true })
    await g.until(5000, async () => g.fake.deliveries.length > 3 && g.fake.deliveries.at(-1)!.error !== undefined, 'the attempt failed')
    way = 'open'
    // nothing arrived since, so again only one is asked for
    expect(await ask()).toEqual({ asked: 1, goesOn: false })
    await g.until(5000, isDone(lost[1]!), 'the second push arrived')
    // the way is open: all that is left, also the one that has just failed when its time has come
    expect(await ask(20)).toEqual({ asked: 2, goesOn: false })
    await g.until(5000, async () => (await isDone(lost[0]!)()) && (await isDone(lost[2]!)()), 'the others arrived')
    expect(heard.map((e) => e.deliveryId).sort()).toEqual([...lost].sort())
    expect(await ask(30)).toEqual({ asked: 0, goesOn: false })
    // the list is read once more after them, because an event that comes late says how it was then
    const syncs = (await g.w.t.admin`select run_at > now() + interval '1 minute' as later from jobs where kind = ${SYNC_JOB} and org_id = ${g.org.id} and dedupe_key like ${'%:webhook:lost:%'}`) as Array<{ later: boolean }>
    expect(syncs.length).toBeGreaterThan(0)
    expect(syncs.every((s) => s.later)).toBe(true)
  })

  test('a push that arrived although GitHub got no answer in time is not asked for again', async () => {
    way = 'late'
    const here = await send('push', pushOf(3))
    await g.until(5000, isDone(here), 'it is worked on')
    way = 'open'
    await send('ping', { zen: 'x' })
    expect(await ask()).toEqual({ asked: 0, goesOn: false })
    expect(heard.filter((e) => e.deliveryId === here).length).toBe(1)
  })

  test('renamed while we were away and renamed again after: the late event does not bring the older name back for good', async () => {
    const alpha = g.fixtures.repositories.find((r) => r.id === 50_001)!
    const about = (fullName: string) => ({ action: 'renamed', installation: { id: 42 }, repository: { id: 50_001, full_name: fullName, default_branch: 'main', private: true, archived: false, html_url: `${g.fake.webUrl}/${fullName}`, clone_url: `${g.fake.webUrl}/${fullName}.git` } })
    way = 'bad gateway'
    const first = await send('repository', about('octo-org/first'))
    way = 'open'
    const second = await send('repository', about('octo-org/second'))
    await g.until(5000, isDone(second), 'the second name is known')
    expect((await ask()).asked).toBe(1)
    await g.until(5000, isDone(first), 'the late one is worked on')
    g.fake.state.renameRepository(alpha, 'octo-org/second')
    await g.w.t.admin`update jobs set run_at = now() where kind = ${SYNC_JOB} and org_id = ${g.org.id} and status = 'queued'`
    await g.until(10_000, async () => (await repositories()).some((r) => r.fullName === 'octo-org/second'), 'the list says how it is now')
    g.fake.state.renameRepository(alpha, 'octo-org/alpha')
    await send('repository', about('octo-org/alpha'))
    await g.until(5000, async () => (await repositories()).some((r) => r.fullName === 'octo-org/alpha'), 'as before')
  })

  test('the App was suspended and given back while we were away: only the last is asked for', async () => {
    way = 'down'
    const installation = (suspended: string | null) => ({ installation: { id: 42, suspended_at: suspended, account: { login: 'octo-org' } } })
    const off = await send('installation', { action: 'suspend', ...installation(new Date().toISOString()) })
    const back = await send('installation', { action: 'unsuspend', ...installation(null) })
    way = 'open'
    await send('ping', { zen: 'x' })
    expect(await ask()).toEqual({ asked: 1, goesOn: false })
    await g.until(5000, isDone(back), 'given back')
    expect(await status(off)).toBeNull()
  })
})

describe('the job', () => {
  const registry = new JobRegistry()
  const run = async (): Promise<void> => {
    const ctx = { db: g.w.t.db, queue: g.w.deps.git.queue, log: g.w.deps.logger, now: () => new Date(), orgId: null, attempt: 1, maxAttempts: 3 } as unknown as JobContext
    await registry.get(LOST_DELIVERIES_JOB)!.handler({}, ctx)
  }
  beforeAll(() => registerLostDeliveries(registry, g.w.deps.git))
  const soon = async () => ((await g.w.t.admin`select count(*)::int as n from jobs where kind = ${LOST_DELIVERIES_JOB} and dedupe_key like ${'%:again:%'}`)[0] as { n: number }).n

  test('more wait: it comes back in a minute, once', async () => {
    const before = await soon()
    way = 'down'
    await send('push', pushOf(4))
    await send('push', pushOf(5))
    await run()
    expect(await soon()).toBe(before + 1)
    way = 'open'
    await send('ping', { zen: 'x' })
    await g.until(5000, async () => (await ask(60)).asked === 0, 'all is here')
  })

  test('a GitHub that has no such list, or refuses the App, is no error; without the App nobody is asked', async () => {
    for (const status of [404, 401]) {
      g.fake.fault({ path: '/app/hook/deliveries', status, times: 1 })
      await run()
      expect(g.w.lines.map((l) => JSON.parse(l) as { event?: string; status?: number }).some((l) => l.event === 'github_deliveries_unknown' && l.status === status)).toBe(true)
    }
    const asked = g.fake.requests.length
    const without = new JobRegistry()
    registerLostDeliveries(without, { ...g.w.deps.git, app: null })
    await without.get(LOST_DELIVERIES_JOB)!.handler({}, {} as JobContext)
    expect(g.fake.requests.length).toBe(asked)
  })
})
