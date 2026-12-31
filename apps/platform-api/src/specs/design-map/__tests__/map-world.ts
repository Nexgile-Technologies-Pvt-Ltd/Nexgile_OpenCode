/** DGN-1: a world whose projects are connected to repositories of OPS-01's fake GitHub, with any files, for the tests of the map that is made from code. */
import { expect } from 'bun:test'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { changeFlag } from '../../../flags/store.ts'
import { connectionsWorld, type ConnectionsWorld, type Project } from '../../connections/__tests__/world.ts'

export interface MapWorld extends Omit<ConnectionsWorld, 'close'> {
  gh: FakeGitHub
  /** The id of each repository, by its short name. */
  git: Record<string, string>
  /** A commit of `files` on main, which it answers; null takes a file out. */
  push(name: string, files: Record<string, string | null>): Promise<string>
  connect(p: Project, ...names: string[]): Promise<void>
  fullDepth(on: boolean): Promise<void>
  stop(): Promise<void>
}

/** `repositories`: the files of each, by its short name; the owner is `octo-org`. */
export async function mapWorld(name: string, repositories: Record<string, Record<string, string>>, options: Parameters<typeof connectionsWorld>[1] = {}): Promise<MapWorld> {
  const names = Object.keys(repositories)
  const full = (n: string) => `octo-org/${n}`
  const fixtures = testFixtures()
  fixtures.repositories = names.map((n, i) => ({ fullName: full(n), id: 54_000 + i, private: true, defaultBranch: 'main' }))
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: names.map(full), users: ['octo-owner'] }]
  const gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  const { close, ...x } = await connectionsWorld(name, { ...options, config: { ...options?.config, github: githubConfigOf(gh) } })
  const admin = x.w.t.admin
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  const git: Record<string, string> = {}
  await admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${x.A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${x.P.owner.userId}, ${now}, ${now})`
  for (const [i, n] of names.entries()) {
    git[n] = Bun.randomUUIDv7()
    await admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[n]}, ${x.A}, ${installation}, 'github', ${String(54_000 + i)}, ${full(n)}, 'main', true, ${`${gh.webUrl}/${full(n)}`}, ${`${gh.webUrl}/${full(n)}.git`}, ${now})`
  }

  async function push(n: string, files: Record<string, string | null>): Promise<string> {
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    const answer = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
    const { token } = (await answer.json()) as { token: string }
    const api = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${gh.apiUrl}/repos/${full(n)}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      expect(res.status).toBeLessThan(300)
      return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
    }
    const head = await api('GET', '/branches/main')
    const tree = await api('POST', '/git/trees', { base_tree: head.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', ...(content === null ? { sha: null } : { content }) })) })
    const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [head.commit.sha] })
    await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
    return commit.sha
  }
  for (const n of names) await push(n, repositories[n]!)

  return {
    ...x,
    gh,
    git,
    push,
    async connect(p, ...which) {
      for (const n of which) {
        x.w.clock.now += 61_000
        await x.ok(x.P.owner, 'POST', `/spec-projects/${p.id}/repositories`, { gitRepositoryId: git[n] })
      }
    },
    async fullDepth(on) {
      await changeFlag(x.w.t.db, 'specs.full_depth', () => ({ enabled: true, ...(on ? { allowOrgs: [x.A] } : { denyOrgs: [x.A] }) }), { audit: x.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DGN-1 test' })
      await x.w.deps.flags.refresh()
    },
    async stop() {
      await close()
      await gh.stop()
    },
  }
}
