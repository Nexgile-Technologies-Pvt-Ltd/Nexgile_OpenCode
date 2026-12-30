/**
 * PAS-1: the list of the pull requests (merge requests) that were merged, of each kind of host against its fake: what an entry
 * has, page after page without a gap, and only what was merged after a moment.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest } from '../../../../test/helpers/host-clients.ts'
import { GitHubClient } from '../../../modules/git/github/client.ts'
import { PERMISSION_SETS } from '../../../modules/git/github/permission-sets.ts'
import { GitHubHostClient, type GitHostClient, type HostMergedRequest, type RepoRef } from '../git-host.ts'
import { GitLabHostClient } from '../gitlab-host-client.ts'

// each step of the fakes runs git, which is slow on Windows
setDefaultTimeout(60_000)

const REF: RepoRef = { orgId: 'org', repositoryId: 'repo', owner: 'acme-dev', name: 'hello-world' }
const DAY = 86_400_000
const START = Date.UTC(2024, 0, 1)
/** The day on which the made-up request `n` was merged. */
const dayOf = (n: number) => new Date(START + n * DAY)

async function all(host: Pick<GitHostClient, 'mergedRequests'>, since: Date | null = null, ref = REF) {
  const requests: HostMergedRequest[] = []
  let [pages, cursor]: [number, string | null] = [0, null]
  do {
    const page = await host.mergedRequests!(ref, since, cursor)
    requests.push(...page.requests)
    cursor = page.next
    pages++
  } while (cursor !== null && pages < 20)
  return { requests, pages, numbers: requests.map((r) => r.number) }
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => n - i)

describe('GitHub', () => {
  const REPO = 'acme-dev/hello-world'
  let gh: FakeGitHub
  let host: GitHubHostClient
  let count = 0
  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    host = new GitHubHostClient(new GitHubClient({ apiUrl: gh.apiUrl, webUrl: gh.webUrl }), async () => gh.state.createInstallationToken(1001, [REPO], PERMISSION_SETS.change_reason).token, 'inst')
    gh.state.pulls.length = 0
    const dev = async (path: string, body: unknown = {}) => (await (await fetch(`${gh.webUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { number: number }
    const { number } = await dev(`pulls/${REPO}`, { title: 'Raise the limit to 500', body: 'The auditors asked for it: BIL-12.', head: 'limit' })
    await dev(`pulls/${REPO}/${number}/push`, { files: { 'src/limit.ts': '// 500\n' }, message: 'Raise it' })
    await dev(`pulls/${REPO}/${number}/merge`)
    const one = gh.state.pull(REPO, number)!
    count = 230
    const copies = Array.from({ length: count }, (_, i) => ({ ...one, number: i + 1, title: `Change ${i + 1}`, mergedAt: dayOf(i + 1).toISOString(), updatedAt: dayOf(i + 1).toISOString() }))
    // closed without being merged
    copies[4] = { ...copies[4]!, merged: false, mergedAt: null as unknown as string }
    gh.state.pulls.splice(0, gh.state.pulls.length, one, ...copies)
    one.number = 999
  })
  afterAll(() => gh.stop())

  test('what an entry has, and page after page without those that were not merged', async () => {
    const { requests, pages, numbers } = await all(host)
    expect(requests[0]).toEqual({ name: '#999', number: 999, title: 'Raise the limit to 500', body: 'The auditors asked for it: BIL-12.', url: `${gh.webUrl}/${REPO}/pull/999`, comments: [], people: ['acme-owner'], commit: gh.state.sha(REPO, 'main')!, mergedAt: expect.any(Date) })
    expect(numbers).toEqual([999, ...upTo(count).filter((n) => n !== 5)])
    expect(pages).toBe(3)
  })

  test('only what was merged after a moment, without reading the pages before it', async () => {
    const { numbers, pages } = await all(host, dayOf(200))
    expect(numbers).toEqual([999, ...upTo(count).filter((n) => n > 200)])
    expect(pages).toBe(1)
  })

  test('a cursor that is none of ours', async () => {
    for (const cursor of ['0', '-1', 'x', '1.5', '1&state=open']) await expect(host.mergedRequests(REF, null, cursor)).rejects.toThrow(TypeError)
  })
})

describe('GitLab', () => {
  const PROJECT = 7001
  let gitlab: FakeGitLab
  let host: GitLabHostClient
  beforeAll(() => {
    gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
    const net = createFakeNetwork()
    net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
    gitlab.addGroup({ id: 77, fullPath: 'acme' })
    gitlab.addProject({ id: PROJECT, path: 'shop', groupId: 77 })
    gitlab.seedRepository(PROJECT, { 'README.md': '# Shop\n' })
    const token = `glpat-${crypto.randomUUID()}`
    gitlab.addToken(token, { kind: 'project', targetId: PROJECT, scopes: ['read_api', 'read_repository'] })
    host = new GitLabHostClient(async () => ({ baseUrl: 'https://gitlab.test', projectId: PROJECT, token, scopes: ['read_api', 'read_repository'] }), { resolve: net.resolve, fetch: net.fetch })
    gitlab.commitFiles(PROJECT, 'limit', { 'src/limit.ts': '500\n' }, 'Raise the limit', 'main')
    for (let n = 1; n <= 130; n++) {
      const mr = gitlab.openMergeRequest(PROJECT, { source: 'limit', title: `Change ${n}`, description: `Closes SHOP-${n}`, author: 'kim' })
      mr.state = n === 7 ? 'closed' : 'merged'
      mr.mergeCommitSha = 'c'.repeat(40)
      mr.updatedAt = dayOf(n).toISOString()
    }
  })
  afterAll(() => gitlab.stop())

  test('what an entry has, page after page, and only what is new', async () => {
    const { requests, pages, numbers } = await all(host)
    expect(requests[0]).toEqual({ name: '!130', number: 130, title: 'Change 130', body: 'Closes SHOP-130', url: 'https://gitlab.test/acme/shop/-/merge_requests/130', comments: [], people: ['kim', 'kim'], commit: 'c'.repeat(40), mergedAt: dayOf(130) })
    expect(numbers).toEqual(upTo(130).filter((n) => n !== 7))
    expect(pages).toBe(2)
    expect((await all(host, dayOf(128))).numbers).toEqual([130, 129])
  })
})

describe('Azure DevOps and Bitbucket', () => {
  const KIM = { name: 'Kim Lee', email: 'kim.lee@contoso.test' }

  test('Azure DevOps: completed ones, a mention without its id', async () => {
    let time = START
    const s = await azureUnderTest({ now: () => time })
    try {
      s.repository.write('limit', { 'src/limit.ts': '500\n' }, { message: 'Raise the limit' })
      const first = s.repository.pullRequest({ source: 'limit', title: 'Raise the limit to 500', description: 'Agreed with @<8C8C7D32-6B1F-47F4-B2E9-30B477B5AB3D>, #12', author: KIM })
      time = dayOf(1).getTime()
      expect(s.repository.complete(first.id)).toBe(true)
      const { requests: [found] } = await all(s.host, null, s.ref)
      expect(found).toEqual({ name: `!${first.id}`, number: first.id, title: 'Raise the limit to 500', body: 'Agreed with @somebody, #12', url: expect.stringContaining(`/pullrequest/${first.id}`), comments: [], people: [KIM.name, KIM.email], commit: s.git.head('main')!, mergedAt: dayOf(1) })
      for (let n = 2; n <= 120; n++) Object.assign(s.repository.pullRequest({ source: 'limit', title: `Change ${n}`, author: KIM }), { status: 'completed', closedAt: dayOf(n).getTime() })
      s.repository.pullRequest({ source: 'limit', title: 'Still open', author: KIM })
      const { requests, pages } = await all(s.host, null, s.ref)
      expect(requests.map((r) => r.title)).toEqual([...upTo(120).slice(0, 119).map((n) => `Change ${n}`), 'Raise the limit to 500'])
      expect(pages).toBe(2)
      expect((await all(s.host, dayOf(118), s.ref)).requests.map((r) => r.title)).toEqual(['Change 120', 'Change 119'])
    } finally {
      s.stop()
    }
  })

  for (const [name, underTest, size] of [['Bitbucket Cloud', bitbucketUnderTest, 50], ['Bitbucket Data Center', bitbucketServerUnderTest, 100]] as const) {
    test(`${name}: merged ones, page after page, and only what is new`, async () => {
      let time = START
      const s = await underTest({ now: () => time })
      try {
        s.repository.write('limit', { 'src/limit.ts': '500\n' }, { message: 'Raise the limit' })
        const first = s.repository.pullRequest({ source: 'limit', title: 'Raise the limit to 500', description: 'BIL-12' })
        time = dayOf(1).getTime()
        expect(s.repository.merge(first.id)).toBe(true)
        const { requests: [found] } = await all(s.host, null, s.ref)
        expect(found).toMatchObject({ name: `#${first.id}`, number: first.id, title: 'Raise the limit to 500', body: 'BIL-12', comments: [], mergedAt: dayOf(1) })
        expect(found!.url).toMatch(s.pullRequestUrl)
        expect(found!.people.length).toBeGreaterThan(0)
        expect(s.git.head('main')!).toStartWith(found!.commit!)
        const total = size + 10
        for (let n = 2; n <= total; n++) Object.assign(s.repository.pullRequest({ source: 'limit', title: `Change ${n}` }), { state: n === 4 ? 'DECLINED' : 'MERGED', closedAt: dayOf(n).getTime(), updatedAt: dayOf(n).getTime() })
        const { requests, pages } = await all(s.host, null, s.ref)
        expect(requests.map((r) => r.title)).toEqual([...upTo(total).slice(0, -1).filter((n) => n !== 4).map((n) => `Change ${n}`), 'Raise the limit to 500'])
        expect(pages).toBe(2)
        expect((await all(s.host, dayOf(total - 2), s.ref)).requests.map((r) => r.title)).toEqual([`Change ${total}`, `Change ${total - 1}`])
      } finally {
        s.stop()
      }
    })
  }
})
