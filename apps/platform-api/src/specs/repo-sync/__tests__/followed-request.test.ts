/**
 * SPC-12: what the work items that follow a pull request read of it, on GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center
 * with the same cases: each over its fake and a real repository.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, gitlabUnderTest } from '../../../../test/helpers/host-clients.ts'
import { azureRequests, bitbucketCloudRequests, bitbucketServerRequests, gitlabRequests, type RequestDriver } from '../../../../test/helpers/requests.ts'
import type { FollowedHost } from '../followed-request.ts'

setDefaultTimeout(60_000)

const DAY_MS = 86_400_000

interface World {
  host: FollowedHost
  requests: RequestDriver
  url: RegExp
  stop(): Promise<void> | void
}

const WORLDS: Record<string, () => Promise<World>> = {
  GitLab: async () => {
    const h = await gitlabUnderTest()
    return { host: h.host, requests: gitlabRequests(h.fake, h.projectId), url: h.pullRequestUrl, stop: h.stop }
  },
  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    return { host: h.host, requests: azureRequests(h.repository), url: h.pullRequestUrl, stop: h.stop }
  },
  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    return { host: h.host, requests: bitbucketCloudRequests(h.repository, (name) => h.fake.person(name)), url: h.pullRequestUrl, stop: h.stop }
  },
  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    return { host: h.host, requests: bitbucketServerRequests(h.repository, (name) => h.fake.user(name)), url: h.pullRequestUrl, stop: h.stop }
  },
}

for (const [name, start] of Object.entries(WORLDS)) {
  describe(name, () => {
    let w: World
    beforeAll(async () => {
      w = await start()
    })
    afterAll(() => w.stop())
    const read = async (number: number) => (await w.host.followedRequest(number))!

    test('a pull request from draft to merged, with its build and its review; null for a number that is not there', async () => {
      const number = w.requests.open({ branch: 'feature/GOV-12-refunds', title: 'GOV-12: refunds', body: 'Closes GOV-12', draft: true })
      const draft = await read(number)
      expect(draft).toMatchObject({ number, title: 'GOV-12: refunds', body: 'Closes GOV-12', state: 'draft', checks: 'none', review: 'none', headRef: 'feature/GOV-12-refunds', mergedAt: null })
      expect(draft.url).toMatch(w.url)
      expect(draft.author).toBeTruthy()
      // Azure DevOps does not say when an open one last changed
      if (name === 'Azure DevOps') expect(draft.updatedAt).toBeNull()
      else expect(draft.updatedAt).toBe(new Date(draft.updatedAt!).toISOString())

      w.requests.edit(number, { draft: false })
      w.requests.build(number, 'running')
      expect(await read(number)).toMatchObject({ state: 'open', checks: 'pending' })
      w.requests.build(number, 'failed')
      expect(await read(number)).toMatchObject({ checks: 'failing' })
      w.requests.build(number, 'passed')
      w.requests.needApproval(number)
      expect(await read(number)).toMatchObject({ checks: 'passing', review: 'review_required' })

      w.requests.merge(number)
      const merged = await read(number)
      expect(merged.state).toBe('merged')
      expect(Math.abs(Date.now() - Date.parse(merged.mergedAt!))).toBeLessThan(60_000)
      expect(merged.updatedAt).not.toBeNull()
      expect(await w.host.followedRequest(9_999)).toBeNull()
    })

    test('approved, asked for changes, closed', async () => {
      const [good, bad] = [w.requests.open({ branch: 'good', title: 'Good' }), w.requests.open({ branch: 'bad', title: 'Bad' })]
      w.requests.review(good, 'approved')
      w.requests.review(bad, 'changes_requested')
      expect(await read(good)).toMatchObject({ review: 'approved', body: '' })
      expect(await read(bad)).toMatchObject({ review: 'changes_requested' })
      w.requests.close(bad)
      expect(await read(bad)).toMatchObject({ state: 'closed', mergedAt: null })
      w.requests.close(good)
    })

    test('the open ones with whole descriptions, and those merged since a day', async () => {
      const long = `${'A long text. '.repeat(60)}\nImplements GOV-77`
      const [a, b, c] = [w.requests.open({ branch: 'list/a', title: 'A', body: long }), w.requests.open({ branch: 'list/b', title: 'B' }), w.requests.open({ branch: 'list/c', title: 'C' })]
      w.requests.merge(c)
      const open = await w.host.followedRequests({ state: 'open' }, 50)
      expect(open.map((r) => r.number).sort()).toEqual([a, b].sort())
      expect(open.find((r) => r.number === a)).toEqual({ number: a, title: 'A', body: long, headRef: 'list/a' })
      expect(await w.host.followedRequests({ state: 'open' }, 1)).toHaveLength(1)
      const merged = await w.host.followedRequests({ state: 'merged', since: new Date(Date.now() - DAY_MS) }, 50)
      expect(merged.map((r) => r.number)).toContain(c)
      expect(merged.map((r) => r.number)).not.toContain(a)
      expect(await w.host.followedRequests({ state: 'merged', since: new Date(Date.now() + DAY_MS) }, 50)).toEqual([])
    })
  })
}

test('a long list is read page by page', async () => {
  const w = await WORLDS.GitLab!()
  try {
    for (let i = 1; i <= 103; i++) w.requests.open({ branch: `many/${i}`, title: `Number ${i}` })
    expect(await w.host.followedRequests({ state: 'open' }, 500)).toHaveLength(103)
    expect(await w.host.followedRequests({ state: 'open' }, 101)).toHaveLength(101)
  } finally {
    await w.stop()
  }
})
