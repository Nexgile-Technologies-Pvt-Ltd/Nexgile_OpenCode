/**
 * PRQ-4: what the page of a pull request reads of GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center, with the same
 * cases: each over its fake and a real repository. GitHub's two queries are checked against the schema of the made-up GitHub.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSchema, parse, validate } from 'graphql'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, githubUnderTest, gitlabUnderTest } from '../../../../test/helpers/host-clients.ts'
import { azureRequests, bitbucketCloudRequests, bitbucketServerRequests, githubRequests, gitlabRequests, type LaterDriver } from '../../../../test/helpers/requests.ts'
import type { FileToRead, RequestsToRead } from '../../../specs/repo-sync/request-to-read.ts'
import { gitHubRequests, OPEN_REQUESTS_QUERY, REQUEST_QUERY } from '../github.ts'

setDefaultTimeout(60_000)

interface World {
  host: RequestsToRead
  requests: LaterDriver
  url: RegExp
  /** What this host leaves unsaid. */
  hasSizes: boolean
  reviewer: string
  /** Its default branch gets files before the pull requests are opened. */
  seed(files: Record<string, string>): Promise<void> | void
  stop(): Promise<void> | void
}

const WORLDS: Record<string, () => Promise<World>> = {
  GitHub: async () => {
    const h = await githubUnderTest()
    return {
      host: gitHubRequests({ client: h.client, repository: h.repository, token: async () => h.token }),
      requests: githubRequests(h.apiUrl, h.repository), url: h.pullRequestUrl, hasSizes: true, reviewer: 'octocat', seed: (files) => void h.git.write('main', files), stop: h.stop,
    }
  },
  GitLab: async () => {
    const h = await gitlabUnderTest()
    return { host: h.host, requests: gitlabRequests(h.fake, h.projectId), url: h.pullRequestUrl, hasSizes: false, reviewer: 'riley', seed: (files) => void h.fake.commitFiles(h.projectId, 'main', files, 'Files'), stop: h.stop }
  },
  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    return { host: h.host, requests: azureRequests(h.repository), url: h.pullRequestUrl, hasSizes: false, reviewer: 'Riley Reader', seed: (files) => void h.repository.write('main', files), stop: h.stop }
  },
  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    return { host: h.host, requests: bitbucketCloudRequests(h.repository, (name) => h.fake.person(name)), url: h.pullRequestUrl, hasSizes: true, reviewer: 'Riley Reader', seed: (files) => void h.repository.write('main', files), stop: h.stop }
  },
  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    return { host: h.host, requests: bitbucketServerRequests(h.repository, (name) => h.fake.user(name)), url: h.pullRequestUrl, hasSizes: false, reviewer: 'riley', seed: (files) => void h.repository.write('main', files), stop: h.stop }
  },
}

const lines = (from: number, to: number, change: Record<number, string> = {}) => `${Array.from({ length: to - from + 1 }, (_, i) => change[from + i] ?? `line ${from + i}`).join('\n')}\n`

for (const [name, start] of Object.entries(WORLDS)) {
  describe(name, () => {
    let w: World
    beforeAll(async () => {
      w = await start()
      await w.seed({ 'src/orders.ts': lines(1, 40), 'src/old-name.ts': lines(100, 160), 'docs/gone.md': 'Gone\n' })
    })
    afterAll(() => w.stop())

    test('one of them: its people, its checks one by one, its commits in order and its changed files with their differences', async () => {
      const number = await w.requests.open({
        branch: 'feature/orders', title: 'Orders have a state', body: 'Why it is **needed**.',
        files: { 'src/orders.ts': lines(1, 40, { 5: 'line five', 30: 'line thirty' }), 'src/old-name.ts': null, 'src/new-name.ts': lines(100, 160), 'docs/gone.md': null, 'src/added.ts': 'one\ntwo\n' },
      })
      await w.requests.push(number, { 'src/added.ts': 'one\ntwo\nthree\n' }, 'A third line\n\nWith a reason.')
      await w.requests.ask(number, w.reviewer)
      const first = (await w.host.requestToRead(number))!
      expect(first).toMatchObject({ number, title: 'Orders have a state', body: 'Why it is **needed**.', state: 'open', headRef: 'feature/orders', baseRef: 'main', isByProgram: false, summary: { checks: 'none' }, checks: [], mergedAt: null })
      expect(first.url).toMatch(w.url)
      expect(first.headSha).toMatch(/^[0-9a-f]{40}$/)
      expect(first.author?.name).toBeTruthy()
      expect(first.openedAt).toBe(new Date(first.openedAt!).toISOString())
      expect(first.reviewers.map((r) => [r.name.toLowerCase(), r.state, r.isTeam])).toEqual([[w.reviewer.toLowerCase(), 'asked', false]])
      expect(first.reviewers[0]!.id).toBeTruthy()
      expect(first.files).toBe(4)
      if (w.hasSizes) expect([first.additions, first.deletions]).toEqual([5, 3])

      const { commits, isMore } = await w.host.commitsToRead(number, 100)
      expect(isMore).toBe(false)
      expect(commits.map((c) => c.title).at(-1)).toBe('A third line')
      expect(commits.at(-1)!.sha).toBe(first.headSha!)
      expect(commits.length).toBeGreaterThanOrEqual(2)
      expect(commits.at(-1)!.author).toBeTruthy()
      expect(Number.isNaN(Date.parse(commits.at(-1)!.at!))).toBe(false)
      const cut = await w.host.commitsToRead(number, 1)
      expect([cut.commits.length, cut.isMore]).toEqual([1, true])

      const read = await w.host.filesToRead(number, 100)
      expect(read.isMore).toBe(false)
      const by = Object.fromEntries(read.files.map((f): [string, FileToRead] => [f.path, f]))
      expect(Object.keys(by).sort()).toEqual(['docs/gone.md', 'src/added.ts', 'src/new-name.ts', 'src/orders.ts'])
      expect(by['src/orders.ts']).toMatchObject({ status: 'modified', previousPath: null, additions: 2, deletions: 2, without: null })
      expect(by['src/orders.ts']!.patch!.match(/^@@/gm)).toHaveLength(2)
      expect(by['src/orders.ts']!.patch).toContain('-line 5\n+line five\n')
      expect(by['src/added.ts']).toMatchObject({ status: 'added', additions: 3, deletions: 0, without: null })
      expect(by['src/new-name.ts']).toMatchObject({ status: 'renamed', previousPath: 'src/old-name.ts', additions: 0, deletions: 0, patch: null, without: null })
      expect(by['docs/gone.md']).toMatchObject({ status: 'removed' })
      expect((await w.host.filesToRead(number, 2))).toMatchObject({ files: { length: 2 }, isMore: true })

      await w.requests.build(number, 'failed')
      await w.requests.review(number, 'changes_requested', w.reviewer)
      const second = (await w.host.requestToRead(number))!
      expect(second.summary).toEqual({ checks: 'failing', review: 'changes_requested' })
      expect(second.checks).toHaveLength(1)
      expect(second.checks[0]).toMatchObject({ state: 'failed' })
      expect(second.reviewers.map((r) => r.state)).toEqual(['changes_requested'])

      await w.requests.merge(number)
      expect(await w.host.requestToRead(number)).toMatchObject({ state: 'merged', mergedAt: expect.any(String) })
      expect(await w.host.requestToRead(9_999)).toBeNull()
    })

    test('the open ones, with drafts and without merged ones; more than wanted is said', async () => {
      const [a, b, c] = [await w.requests.open({ branch: 'list/a', title: 'A', draft: true }), await w.requests.open({ branch: 'list/b', title: 'B' }), await w.requests.open({ branch: 'list/c', title: 'C' })]
      await w.requests.close(c)
      const { items, isMore } = await w.host.openRequests(50)
      expect(isMore).toBe(false)
      expect(items.map((r) => r.number).sort()).toEqual([a, b].sort())
      const draft = items.find((r) => r.number === a)!
      expect(draft).toMatchObject({ title: 'A', state: 'draft', headRef: 'list/a', baseRef: 'main', isByProgram: false })
      expect(draft.url).toMatch(w.url)
      expect(draft.author?.name).toBeTruthy()
      // Bitbucket Cloud's list has the beginning of it only
      if (name === 'Bitbucket Cloud') expect(draft.headSha).toBeNull()
      else expect(draft.headSha).toMatch(/^[0-9a-f]{40}$/)
      expect(items.find((r) => r.number === b)!.state).toBe('open')
      expect(await w.host.openRequests(1)).toMatchObject({ items: { length: 1 }, isMore: true })
    })
  })
}

test('GitHub: a list of more than one page is read to its end, and tells all that a row shows', async () => {
  const w = await WORLDS.GitHub!()
  try {
    for (let i = 1; i <= 53; i++) await w.requests.open({ branch: `many/${i}`, title: `Number ${i}`, files: { 'one.md': 'one\n' } })
    const all = await w.host.openRequests(500)
    expect([all.items.length, all.isMore]).toEqual([53, false])
    expect(all.items[0]).toMatchObject({ whole: { additions: 1, deletions: 0, files: 1, summary: { checks: 'none', review: 'none' } } })
    expect(await w.host.openRequests(50)).toMatchObject({ items: { length: 50 }, isMore: true })
  } finally {
    await w.stop()
  }
  // 53 branches of a real Git, one after the other, take 22 seconds on a busy machine
}, 60_000)

test('GitLab: a file whose difference is too large says so', async () => {
  const h = await gitlabUnderTest()
  try {
    const requests = gitlabRequests(h.fake, h.projectId)
    const number = requests.open({ branch: 'large', title: 'Large', files: { 'a.ts': 'a\n', 'b.png': '\u0000\u0001' } })
    h.fake.mergeRequest(h.projectId, number).tooLarge.add('a.ts')
    const { files } = await h.host.filesToRead(number, 10)
    expect(files.map((f) => [f.path, f.without, f.additions])).toEqual([['a.ts', 'too_large', null], ['b.png', 'binary', 0]])
  } finally {
    await h.stop()
  }
})

const SCHEMA = buildSchema(readFileSync(join(import.meta.dir, '../../../../../../infra/dev/fake-github/schema.graphql'), 'utf8'))
test.each([['OpenRequests', OPEN_REQUESTS_QUERY], ['RequestToRead', REQUEST_QUERY]])('the query %s fits the schema', (_, query) => {
  expect(validate(SCHEMA, parse(query)).map((e) => e.message)).toEqual([])
})
