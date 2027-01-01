/**
 * PRQ-4: the list and the page over the made-up servers of GitHub, GitLab, Azure DevOps and Bitbucket (Cloud and Data Center), each with a real repository behind it:
 * the same way for each of them, through our routes.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, githubUnderTest, gitlabUnderTest, type HostUnderTest } from '../../../test/helpers/host-clients.ts'
import { azureRequests, bitbucketCloudRequests, bitbucketServerRequests, githubRequests, gitlabRequests, type LaterDriver } from '../../../test/helpers/requests.ts'
import type { GitHostClient } from '../../specs/repo-sync/git-host.ts'
import type { RequestsToRead } from '../../specs/repo-sync/request-to-read.ts'
import { gitHubRequests } from '../hosts/github.ts'
import type { PullRequestProvider } from '../hosts/index.ts'
import { pullRequestsWorld, type PullRequestsWorld } from './pull-requests-world.ts'

setDefaultTimeout(60_000)

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

interface Host {
  provider: PullRequestProvider
  requests: RequestsToRead
  files: GitHostClient
  driver: LaterDriver
  /** GitHub is asked by the name of the repository, the others by its number. */
  name?: string
  git: HostUnderTest['git']
  stop(): Promise<void> | void
}
const START: Record<string, () => Promise<Host>> = {
  GitHub: async () => {
    const h = await githubUnderTest()
    return { provider: 'github', name: h.repository, requests: gitHubRequests({ client: h.client, repository: h.repository, token: async () => h.token }), files: h.host, driver: githubRequests(h.apiUrl, h.repository), git: h.git, stop: h.stop }
  },
  GitLab: async () => {
    const h = await gitlabUnderTest()
    return { provider: 'gitlab', requests: h.host, files: h.host, driver: gitlabRequests(h.fake, h.projectId), git: h.git, stop: h.stop }
  },
  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    return { provider: 'azure_devops', requests: h.host, files: h.host, driver: azureRequests(h.repository), git: h.git, stop: h.stop }
  },
  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    return { provider: 'bitbucket', requests: h.host, files: h.host, driver: bitbucketCloudRequests(h.repository, (name) => h.fake.person(name)), git: h.git, stop: h.stop }
  },
  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    return { provider: 'bitbucket', requests: h.host, files: h.host, driver: bitbucketServerRequests(h.repository, (name) => h.fake.user(name)), git: h.git, stop: h.stop }
  },
}

let x: PullRequestsWorld
const hosts = new Map<string, Host>()
beforeAll(async () => {
  x = await pullRequestsWorld()
}, 120_000)
afterAll(async () => {
  for (const host of hosts.values()) await host.stop()
  await x?.close()
}, 60_000)

for (const [name, start] of Object.entries(START)) {
  describe(name, () => {
    test('from the list to the difference: read, marked, a new commit, merged', async () => {
      const host = await start()
      const { id } = await x.repository({ provider: host.provider, ...(host.name ? { name: host.name } : {}) })
      hosts.set(id, host)
      x.hosts.delete(id)
      const api = x.makeApp({ requests: (_, r) => hosts.get(r.id)?.requests ?? x.hosts.get(r.id)!, files: (_, r) => hosts.get(r.id)?.files ?? (x.hosts.get(r.id)! as never) })
      const get = async (path: string) => {
        const res = await api.call(x.P.viewer, 'GET', path)
        if (res.status !== 200) throw new Error(`${path} answered ${res.status} ${res.text}`)
        return res.body
      }
      host.git.write('main', { 'src/orders.ts': 'one\ntwo\nthree\n', 'src/gone.ts': 'gone\n', 'bun.lock': 'a\n' })
      const number = await host.driver.open({ branch: 'feature/orders', title: 'Orders have a state', body: 'Why it is **needed**.', files: { 'src/orders.ts': 'one\n2\nthree\n', 'src/gone.ts': null, 'bun.lock': 'b\n', 'src/orders.test.ts': "import './orders'\n" } })
      await get(x.listAt())
      await x.work()
      const listed = await get(x.listAt(`repositoryId=${id}`))
      expect(listed.items.map((i: { number: number; title: string; state: string }) => [i.number, i.title, i.state])).toEqual([[number, 'Orders have a state', 'open']])
      expect(listed.look.problems.filter((p: { repository: { id: string } }) => p.repository.id === id)).toEqual([])

      const page = await get(x.at(id, number))
      expect(page).toMatchObject({ title: 'Orders have a state', body: 'Why it is **needed**.', state: 'open', headRef: 'feature/orders', baseRef: 'main', known: { problem: null } })
      const { files, groups } = await get(x.at(id, number, `/files?head=${page.head}`))
      expect(files.map((f: { path: string; status: string; quiet: string | null }) => [f.path, f.status, f.quiet]).sort()).toEqual([['bun.lock', 'modified', 'lock'], ['src/gone.ts', 'removed', null], ['src/orders.test.ts', 'added', null], ['src/orders.ts', 'modified', null]])
      expect(groups.map((g: { kind: string }) => g.kind)).toEqual(['code', 'tests', 'quiet'])
      const orders = files.findIndex((f: { path: string }) => f.path === 'src/orders.ts')
      const [difference] = (await get(x.at(id, number, `/differences?head=${page.head}&files=${orders}`))).files
      expect(difference.difference).toContain('-two')
      expect(difference.difference).toContain('+2')
      expect((await get(x.at(id, number, `/search?head=${page.head}&q=TWO`))).hits).toEqual([{ file: orders, side: 'old', line: 2, text: 'two' }])
      expect((await get(x.at(id, number, `/commits?head=${page.head}`))).commits.at(-1).sha).toBe(page.head)

      const read = await api.call(x.P.viewer, 'PUT', x.at(id, number, '/read-files'), { head: page.head, files: files.map((f: { path: string; digest: string }) => ({ path: f.path, digest: f.digest })), isRead: true })
      expect(read.body).toEqual({ read: 4 })
      await host.driver.push(number, { 'src/orders.test.ts': "import './orders'\ntest()\n" }, 'A test')
      x.w.clock.now += 60_000
      const next = await get(x.at(id, number))
      expect(next.head).not.toBe(page.head)
      const after = (await get(x.at(id, number, `/files?head=${next.head}`))).files
      expect(after.filter((f: { isRead: boolean }) => !f.isRead).map((f: { path: string }) => f.path)).toEqual(['src/orders.test.ts'])

      await host.driver.merge(number)
      x.w.clock.now += 60_000
      expect((await get(x.at(id, number))).state).toBe('merged')
      expect((await get(x.listAt(`repositoryId=${id}`))).items).toEqual([])
      // no other test reads this host again
      await x.w.t.admin`update repositories set removed_at = now() where id = ${id}`
    })

    test('a picture that changed, as it is and as it was', async () => {
      const [id, host] = [...hosts.entries()].at(-1)!
      await x.w.t.admin`update repositories set removed_at = null where id = ${id}`
      const api = x.makeApp({ requests: () => host.requests, files: () => host.files })
      host.git.write('main', { 'logo.png': PNG })
      const number = await host.driver.open({ branch: 'feature/logo', title: 'A new logo' })
      host.git.write('feature/logo', { 'logo.png': Buffer.concat([PNG, Buffer.from([0, 1, 2])]) })
      const { head } = (await api.call(x.P.viewer, 'GET', x.at(id, number))).body
      const { files } = (await api.call(x.P.viewer, 'GET', x.at(id, number, `/files?head=${head}`))).body
      const file = files.findIndex((f: { path: string }) => f.path === 'logo.png')
      expect(files[file]).toMatchObject({ isPicture: true, without: 'binary', quiet: null })
      for (const [side, size] of [['new', PNG.length + 3], ['old', PNG.length]] as const) {
        const res = await api.fetch(`http://localhost:8080${x.at(id, number, `/picture?head=${head}&file=${file}&side=${side}`)}`, { headers: { cookie: x.P.viewer.cookie } })
        expect([side, res.status, res.headers.get('content-type'), (await res.arrayBuffer()).byteLength]).toEqual([side, 200, 'image/png', size])
      }
      await x.w.t.admin`update repositories set removed_at = now() where id = ${id}`
    })
  })
}

test('GitHub: a program has the name that the REST API and our settings give it, and the page shows it without the ending', async () => {
  const h = await githubUnderTest()
  try {
    h.git.write('main', { 'a.txt': 'one\n' })
    h.git.write('of-the-app', { 'a.txt': 'two\n' })
    const made = await fetch(`${h.apiUrl}/repos/${h.repository}/pulls`, { method: 'POST', headers: { authorization: `token ${h.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'By the App', head: 'of-the-app', base: 'main' }) })
    const { number, user } = (await made.json()) as { number: number; user: { login: string; id: number } }
    expect([made.status, user.login]).toEqual([201, expect.stringMatching(/\[bot\]$/)])
    const requests = gitHubRequests({ client: h.client, repository: h.repository, token: async () => h.token })
    const author = { id: String(user.id), login: user.login, name: user.login.replace('[bot]', '') }
    const { items } = await requests.openRequests(100)
    expect(items.find((r) => r.number === number)).toMatchObject({ author, isByProgram: true })
    expect(await requests.requestToRead(number)).toMatchObject({ author, isByProgram: true })
  } finally {
    await h.stop()
  }
})
