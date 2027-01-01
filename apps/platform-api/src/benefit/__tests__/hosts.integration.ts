/**
 * CTL-11: the pull requests of one repository over the made-up servers of GitHub, GitLab, Azure DevOps and Bitbucket (Cloud and Data Center), each with a real
 * repository behind it: which were merged or closed since a day, who made them, what a person changed and what was taken back. The same for each of them.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CO_AUTHOR_TRAILER } from '@nexgile/shared/config'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, githubUnderTest, gitlabUnderTest } from '../../../test/helpers/host-clients.ts'
import { azureRequests, bitbucketCloudRequests, bitbucketServerRequests, githubRequests, gitlabRequests, type LaterDriver } from '../../../test/helpers/requests.ts'
import { gitHubRequests } from '../../pull-requests/hosts/github.ts'
import { withEnded, type PullRequestProvider, type RequestsOfHost } from '../../pull-requests/hosts/index.ts'
import { runCount } from '../jobs.ts'
import { report } from '../report.ts'
import { benefitWorld, DAY, type BenefitWorld } from './benefit-world.ts'

setDefaultTimeout(60_000)

interface Host {
  provider: PullRequestProvider
  requests: RequestsOfHost
  driver: LaterDriver
  name?: string
  /** A version of the host that does not say when it was closed. */
  forgetsClosed?(number: number): void
  stop(): Promise<void> | void
}
const START: Record<string, () => Promise<Host>> = {
  GitHub: async () => {
    const h = await githubUnderTest()
    return { provider: 'github', name: h.repository, requests: gitHubRequests({ client: h.client, repository: h.repository, token: async () => h.token }), driver: githubRequests(h.apiUrl, h.repository), stop: h.stop }
  },
  GitLab: async () => {
    const h = await gitlabUnderTest()
    return { provider: 'gitlab', requests: withEnded(h.host), driver: gitlabRequests(h.fake, h.projectId), forgetsClosed: (number) => void Object.assign(h.fake.mergeRequest(h.projectId, number), { isClosedLongAgo: true }), stop: h.stop }
  },
  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    return { provider: 'azure_devops', requests: withEnded(h.host), driver: azureRequests(h.repository), stop: h.stop }
  },
  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    return { provider: 'bitbucket', requests: withEnded(h.host), driver: bitbucketCloudRequests(h.repository, (name) => h.fake.person(name)), stop: h.stop }
  },
  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    return { provider: 'bitbucket', requests: withEnded(h.host), driver: bitbucketServerRequests(h.repository, (name) => h.fake.user(name)), stop: h.stop }
  },
}

let x: BenefitWorld
const stops: Host[] = []
beforeAll(async () => {
  x = await benefitWorld('hosts')
}, 120_000)
afterAll(async () => {
  for (const host of stops) await host.stop()
  await x?.close()
}, 60_000)

/** Git writes the time of a commit in whole seconds. */
const nextSecond = () => Bun.sleep(1_100)

describe.each(Object.entries(START))('%s', (_, start) => {
  test('merged, closed, changed by a person and taken back; the next look asks only for what is new', async () => {
    const host = await start()
    stops.push(host)
    const asked: string[] = []
    const requests = new Proxy(host.requests, {
      get(target, key) {
        const own = (target as unknown as Record<string | symbol, unknown>)[key]
        return typeof own !== 'function' ? own : (...args: unknown[]) => {
          asked.push(`${String(key)} ${typeof args[0] === 'number' ? args[0] : ''}`.trim())
          return own.apply(target, args)
        }
      },
    })
    const { id } = await x.repository({ provider: host.provider, ...(host.name ? { name: host.name } : {}) })
    const env = { ...x.env, requests: () => requests }
    const { driver } = host
    const byAgent = (thread: string) => `Work of an agent\n\n${x.trailer(thread)}\n${CO_AUTHOR_TRAILER}`
    const open = async (branch: string, title: string, body = '') => Number(await driver.open({ branch, title, body }))

    const plain = await open('nexgile/thread-0a1b2c3d/11111111', 'Show the price in euros')
    const changed = await open('nexgile/thread-0a1b2c3d/22222222', 'Sort the orders')
    const own = await open('feature/labels', 'Better labels')
    const closed = await open('feature/colours', 'Other colours')
    const left = await open('feature/later', 'For later')
    await nextSecond()
    await driver.push(plain, { 'price.ts': 'euros\n' }, byAgent('11111111'))
    await driver.push(changed, { 'orders.ts': 'sorted\n' }, byAgent('22222222'))
    await driver.push(changed, { 'orders.ts': 'sorted by day\n' }, 'By day, not by name')
    await driver.push(own, { 'labels.ts': 'better\n' }, 'A label more')
    for (const number of [plain, changed, own]) await driver.merge(number)
    await driver.close(closed)
    host.forgetsClosed?.(closed)
    const back = await open('feature/take-back', 'Revert "Show the price in euros"', `Reverts ${host.provider === 'gitlab' || host.provider === 'azure_devops' ? '!' : '#'}${plain}`)
    await driver.merge(back)

    // the day of all this is over
    x.w.clock.now = Date.now() + DAY
    asked.length = 0
    expect(await runCount(env, x.A)).toBe(true)
    const facts = async () => Object.fromEntries((await x.rows('benefit_requests')).filter((r) => r.repository_id === id).map((r) => [r.number, r]))
    let now = await facts()
    expect(Object.keys(now).map(Number)).toEqual([plain, changed, own, closed, left, back].sort((a, b) => a - b))
    expect(now[plain]).toMatchObject({ state: 'merged', made_by: 'agent', threads: ['11111111'], is_changed: false })
    expect(now[changed]).toMatchObject({ state: 'merged', made_by: 'agent', threads: ['22222222'], is_changed: true })
    expect(now[own]).toMatchObject({ state: 'merged', made_by: 'person', threads: [], is_changed: true })
    expect(now[closed]).toMatchObject({ state: 'closed', made_by: 'person', is_changed: null })
    expect(now[left]).toMatchObject({ state: 'open', made_by: 'person', ended_at: null })
    expect(now[back]).toMatchObject({ state: 'merged', made_by: 'person', takes_back: [plain] })
    for (const n of [plain, changed, own, closed]) expect(now[n].ended_at.getTime()).toBeGreaterThanOrEqual(now[n].opened_at.getTime())
    expect(now[plain].merge_commit).toMatch(/^[0-9a-f]{7,64}$/)
    // one by one: those that ended, and nothing of the one that is open
    expect(asked.filter((a) => a.startsWith('requestToRead')).map((a) => Number(a.split(' ')[1])).sort((a, b) => a - b)).toEqual([plain, changed, own, closed, back].sort((a, b) => a - b))
    const numbers = (query: object = {}) => x.w.t.db.withOrg(x.A, (tx) => report(tx, { repository: id, ...query }, new Date(x.w.clock.now)), { name: 'test.report' })
    expect(await numbers()).toMatchObject({ repositories: 1, notReadCount: 0, agents: { opened: 2, merged: 2, changed: { n: 1, of: 2 }, takenBack: { n: 0, of: 0 } }, people: { opened: 4, merged: 2, changed: { n: 1, of: 2 } } })

    // the day after: one was merged, one deleted at the host cannot be, and nothing is read twice
    await driver.merge(left)
    x.w.clock.now = Date.now() + 2 * DAY
    // a look begins an hour before the last one, so what ended since then is asked for by its number only when it is not known
    await x.w.t.admin`update benefit_repositories set looked_at = now() - interval '5 minutes' where repository_id = ${id}`
    asked.length = 0
    expect(await runCount(env, x.A)).toBe(true)
    expect(asked.filter((a) => a.startsWith('requestToRead'))).toEqual([`requestToRead ${left}`])
    now = await facts()
    expect(now[left]).toMatchObject({ state: 'merged', made_by: 'person', is_changed: false })

    // two weeks later it is known what was taken back
    x.w.clock.now = Date.now() + 17 * DAY
    expect(await runCount(env, x.A)).toBe(true)
    const month = new Date(now[plain].ended_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }).slice(0, 7)
    expect(await numbers({ from: month, to: month })).toMatchObject({ agents: { merged: 2, takenBack: { n: 1, of: 2 } }, people: { merged: 3, takenBack: { n: 0, of: 3 } } })
    await x.w.t.admin`update repositories set removed_at = now() where id = ${id}`
  })
})
