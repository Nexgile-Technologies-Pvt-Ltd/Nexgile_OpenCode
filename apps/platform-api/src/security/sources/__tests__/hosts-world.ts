/** The made-up GitHub and GitLab of the stack, connected to the first organisation of sources-world.ts, for the tests of what the Git hosts find themselves (SCN-3). */
import { randomBytes } from 'node:crypto'
import { type FakeGitHub, startFakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { findingsWorld } from '../../findings/__tests__/world.ts'
import { sourcesWorld, type SourcesWorld } from './sources-world.ts'

export const GITHUB = 'octo-org/shop'
export const GITLAB_PROJECT = 7_301
export const ALL_RIGHTS = { security_events: 'write', secret_scanning_alerts: 'write', vulnerability_alerts: 'write', actions: 'read', contents: 'read', metadata: 'read' }

export interface HostsWorld {
  s: SourcesWorld
  gh: FakeGitHub
  gitlab: FakeGitLab
  /** The repositories, at the platform. */
  github: string
  gitlabId: string
  /** The token of the connection to GitLab. */
  token: string
  /** What the App of the organisation may do, at GitHub and as the platform knows it. */
  rights(permissions: Record<string, string>): Promise<void>
  /** A new list of findings, and nothing at the hosts. */
  /** The platform asks GitHub for a new token before the next question. */
  forgetTokens(): void
  anew(): Promise<void>
  close(): Promise<void>
}

export async function hostsWorld(tag: string): Promise<HostsWorld> {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: GITHUB, id: 52_300, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [GITHUB], users: ['octo-owner'], permissions: { ...ALL_RIGHTS } }]
  const gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  const gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addProject({ id: GITLAB_PROJECT, path: 'web', groupId: 77 })
  gitlab.seedRepository(GITLAB_PROJECT, { 'README.md': '# Web\n' })
  const s = await sourcesWorld(tag, await findingsWorld(tag, { config: { github: githubConfigOf(gh) } }))
  s.net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  const { w, org, ctx } = s.f
  Object.assign(gh.state.alerts, { now: () => w.clock.now })
  const [installation, github, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${org}, 'github', '42', 'octo-org', 'organization', 'selected', ${ALL_RIGHTS}::jsonb, ${ctx.members.A.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${github}, ${org}, ${installation}, 'github', '52300', ${GITHUB}, 'main', true, ${`${gh.webUrl}/${GITHUB}`}, ${`${gh.webUrl}/${GITHUB}.git`}, ${now})`
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'project', targetId: GITLAB_PROJECT, scopes: ['api', 'read_api', 'read_repository'] })
  const connected = await s.app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${org}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'web' })
  if (connected.status !== 201) throw new Error(`the connection to GitLab answered ${connected.status} ${connected.text}`)
  const world: HostsWorld = {
    s, gh, gitlab, github, token, gitlabId: connected.body.repositories[0].id,
    async rights(permissions) {
      gh.state.fixtures.installations[0]!.permissions = { ...permissions }
      await w.t.admin`update git_installations set permissions = ${permissions}::jsonb where id = ${installation}`
    },
    forgetTokens() {
      s.app.deps.git.tokens!.forgetInstallation(installation)
    },
    async anew() {
      for (const table of ['security_batches', 'security_sources', 'security_findings', 'security_settings']) await w.t.admin.unsafe(`delete from ${table} where org_id = '${org}'`)
      await w.t.admin`delete from jobs where kind like 'security.%'`
      gh.clearFaults()
      ;(gh.state.alerts as unknown as { of: Map<string, unknown> }).of.clear()
      gitlab.findings.all.length = 0
      Object.assign(gitlab.findings, { refuseChanges: false })
      Object.assign(gitlab.findings.has, { report: true, age: 'new' })
      await world.rights(ALL_RIGHTS)
      s.f.after(601_000)
    },
    async close() {
      await s.close()
      await s.f.close()
      gitlab.stop()
      await gh.stop()
    },
  }
  return world
}
