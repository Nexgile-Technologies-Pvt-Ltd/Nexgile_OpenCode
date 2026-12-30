/**
 * BLD-8: a new repository for a project, on every Git host that Studio knows, each a made-up one with real Git behind it. The host makes it, it
 * gets its first commit and the project's files, and its branches follow. What the host does not allow is said with the right that is missing.
 * Run by `bun run test:platform studio-git-make` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { StudioGit, StudioGitOwners, type StudioFileInput, type StudioGitMake, type StudioGitNotMade, type StudioGitOwner } from '@nexgile/platform-client'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST } from '../../../../test/fakes/fake-azure-devops.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST } from '../../../../test/fakes/fake-bitbucket-cloud.ts'
import { createFakeBitbucketServer } from '../../../../test/fakes/fake-bitbucket-server.ts'
import { createFakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { FakeGitRepository } from '../../../../test/fakes/git-repository.ts'
import { serveSources } from '../../../../test/fakes/source-server.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { gitWorld, type GitWorld } from './git-world.ts'

setDefaultTimeout(120_000)

const file = (path: string, content: string): StudioFileInput => ({ path, content })
const FLOW = 'workflows/pay.yaml'
const flow = (step: string): string => `# How it is paid\nid: pay\nsteps:\n  - id: s0\n    title: ${step}\n    kind: agent\n`

/** One host as the tests ask it. */
interface Host {
  owner: string
  right: StudioGitOwner['right']
  sees: StudioGitOwner['sees']
  connectionId: string
  /** The repository of this name at the host. */
  git(name: string): Pick<FakeGitRepository, 'head' | 'history' | 'tree' | 'blob' | 'branches'>
  isPrivate(name: string): boolean
  /** Names of the repositories in the place. */
  names(): string[]
  /** An empty one, and one with a file, that somebody made there by hand. */
  put(name: string, isEmpty: boolean): void
  /** The connection loses the right, and gets it back. */
  right_(has: boolean): void | Promise<void>
  /** The organisation at the host forbids it; undefined where a host has no such rule. */
  allow?(allowed: boolean): void | Promise<void>
  /** The place takes no public one from now on. */
  shut?(): void
  away(is: boolean): void
}
let g: GitWorld
let eddie: Person
let adam: Person
const hosts = {} as Record<'GitHub' | 'GitLab' | 'Azure DevOps' | 'Bitbucket Cloud' | 'Bitbucket Data Center', Host>
const NAMES = ['GitHub', 'GitLab', 'Azure DevOps', 'Bitbucket Cloud', 'Bitbucket Data Center'] as const
const stops: Array<() => void | Promise<void>> = []

async function connect(body: object): Promise<string> {
  const res = await g.w.call(g.c.members.A.owner, 'POST', `/api/v1/orgs/${g.A}/git/connections`, body, { 'Idempotency-Key': randomUUID() })
  expect([res.status, res.text.slice(0, 600)]).toEqual([201, expect.any(String)])
  return res.body.installation.id
}

beforeAll(async () => {
  g = await gitWorld('bld8m')
  ;({ editor: eddie, admin: adam } = g.c.members.A)
  const now = () => g.w.clock.now
  const net = createFakeNetwork()
  Object.assign(g.w.deps.gitTokens, { fetchRules: { resolve: net.resolve, fetch: net.fetch } })
  g.w.deps.gitTokens.bitbucket.sleep = async () => {}
  const route = (port: number, ...names: string[]) => (is: boolean): void => {
    for (const name of names) net.route(name, { addresses: ['93.184.215.14'], ...(!is && { port }) })
  }

  {
    const { gh } = g
    let gone: (() => void) | null = null
    const [connection] = (await g.w.t.admin`select installation_id as id from repositories where id = ${g.repositoryId}`) as Array<{ id: string }>
    const known = gh.state.fixtures.installations.find(({ id }) => id === 42)!
    const all = { contents: 'write', metadata: 'read', pull_requests: 'write', repository_creation: 'write' }
    const grant = async (has: boolean) => {
      const { repository_creation: _, ...less } = all
      known.permissions = has ? all : less
      await g.w.t.admin`update git_installations set permissions = ${known.permissions}::jsonb where id = ${connection!.id}`
    }
    await grant(true)
    hosts.GitHub = {
      owner: 'octo-org', right: 'github_repository_creation', sees: null, connectionId: connection!.id,
      git: (name) => new FakeGitRepository(gh.state.gitDir(`octo-org/${name}`)),
      isPrivate: (name) => gh.state.repo(`octo-org/${name}`)!.private,
      names: () => gh.state.fixtures.repositories.filter(({ fullName }) => fullName.startsWith('octo-org/')).map(({ fullName }) => fullName.split('/')[1]!),
      put: (name, empty) => void gh.state.createRepository({ owner: 'octo-org', name, template: null, private: true, grant: true, empty }),
      right_: grant,
      allow: (allowed) => void (allowed ? gh.state.creationRefused.delete('octo-org') : gh.state.creationRefused.add('octo-org')),
      away(is) {
        gone?.()
        gone = is ? gh.fault({ path: /^\/(?:app|orgs|repos)\//, status: 502 }) : null
      },
    }
  }
  {
    const fake = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
    stops.push(() => fake.stop())
    const away = route(fake.port, 'gitlab.test')
    away(false)
    fake.addGroup({ id: 77, fullPath: 'acme' })
    fake.addGroup({ id: 78, fullPath: 'acme/money', parentId: 77 })
    fake.addProject({ id: 7001, path: 'ledger', groupId: 78 })
    const token = `glpat-${randomBytes(15).toString('base64url')}`
    const scopes = ['api', 'read_repository', 'write_repository']
    fake.addToken(token, { kind: 'group', targetId: 77, scopes })
    const of = (name: string) => [...fake.projects.values()].find((p) => p.groupId === 78 && p.path === name)!
    hosts.GitLab = {
      owner: 'acme/money', right: 'gitlab_api', sees: null, connectionId: await connect({ provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'GitLab' }), away,
      git: (name) => new FakeGitRepository(fake.repositoryPath(of(name).id)),
      isPrivate: (name) => of(name).visibility === 'private',
      names: () => [...fake.projects.values()].filter(({ groupId }) => groupId === 78).map(({ path }) => path),
      put(name, isEmpty) {
        const { id } = fake.addProject({ id: 7100 + fake.projects.size, path: name, groupId: 78 })
        if (isEmpty) fake.emptyRepository(id)
        else fake.seedRepository(id)
      },
      right_: (has) => fake.addToken(token, { kind: 'group', targetId: 77, scopes: has ? scopes : ['read_api', 'read_repository', 'write_repository'] }),
      allow: (allowed) => fake.refuseCreation(78, !allowed),
      shut: () => fake.makePrivate(78),
    }
  }
  const [azure, cloud, dataCenter] = [createFakeAzureDevOps({ now }), createFakeBitbucketCloud({ now }), createFakeBitbucketServer({ basePath: '/git', now })]
  const server = await serveSources([azure, cloud, dataCenter], { now })
  stops.push(() => server.stop())
  {
    const away = route(server.port, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST)
    away(false)
    const organisation = azure.organisation('contoso')
    organisation.project('Refunds & Money')
    organisation.repository('Refunds & Money', 'ledger').write('main', { 'README.md': '# Ledger\n' })
    const [clientId, secret] = [randomUUID(), `made-up-${randomBytes(18).toString('base64url')}`]
    azure.app({ clientId, secret })
    organisation.user(clientId, { projects: { 'Refunds & Money': 'contributor' } })
    organisation.repositoryMakers.add(clientId)
    const made = new Map<string, ReturnType<typeof organisation.repository>>()
    const of = (name: string) => made.get(name) ?? (made.set(name, organisation.repository('Refunds & Money', name)), made.get(name)!)
    hosts['Azure DevOps'] = {
      owner: 'contoso/Refunds & Money', right: 'azure_create_repository', sees: 'private', away,
      connectionId: await connect({ provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', label: 'Azure', signIn: { method: 'client_secret', tenant: azure.tenantName, clientId, secret } }),
      git: (name) => of(name).git,
      isPrivate: () => true,
      names: () => organisation.names('Refunds & Money'),
      put: (name, isEmpty) => void (isEmpty ? organisation.repository('Refunds & Money', name, { defaultBranch: null }) : of(name).write('main', { 'a.md': 'a' })),
      right_: (has) => void (has ? organisation.repositoryMakers.add(clientId) : organisation.repositoryMakers.delete(clientId)),
    }
  }
  {
    const away = route(server.port, API_HOST, WEB_HOST)
    away(false)
    const workspace = cloud.workspace('contoso')
    workspace.project('PAY')
    workspace.repository('ledger', { project: 'PAY' }).write('main', { 'README.md': '# Ledger\n' })
    const token = `ATCTT3xFfGN0${randomBytes(18).toString('base64url')}`
    const scopes = ['repository:write', 'pullrequest:write', 'repository:admin']
    cloud.token(token, { kind: 'workspace', target: 'contoso', scopes })
    hosts['Bitbucket Cloud'] = {
      owner: 'contoso', right: 'bitbucket_repository_admin', sees: null, connectionId: await connect({ provider: 'bitbucket', baseUrl: 'https://bitbucket.org/contoso', label: 'Cloud', token }), away,
      git: (name) => workspace.repository(name).git,
      isPrivate: (name) => workspace.repository(name).private,
      names: () => workspace.names(),
      put: (name, isEmpty) => void (isEmpty ? workspace.repository(name, { mainBranch: null }) : workspace.repository(name).write('main', { 'a.md': 'a' })),
      right_: (has) => void cloud.token(token, { kind: 'workspace', target: 'contoso', scopes: has ? scopes : scopes.slice(0, 2) }),
      allow: (allowed) => workspace.refuseCreation(!allowed),
    }
  }
  {
    const away = route(server.port, new URL(dataCenter.baseUrl).host)
    away(false)
    dataCenter.repository('PAY/ledger').write('main', { 'README.md': '# Ledger\n' })
    const token = randomBytes(33).toString('base64')
    const as = (permission: 'write' | 'admin') => void dataCenter.token(token, { kind: 'project', target: 'PAY', permission })
    as('admin')
    hosts['Bitbucket Data Center'] = {
      owner: 'PAY', right: 'bitbucket_project_admin', sees: null, connectionId: await connect({ provider: 'bitbucket', baseUrl: `${dataCenter.baseUrl}/projects/PAY`, label: 'Data Center', token }), away,
      git: (name) => dataCenter.repository(`PAY/${name}`).git,
      isPrivate: (name) => !dataCenter.repository(`PAY/${name}`).public,
      names: () => dataCenter.names('PAY'),
      put: (name, isEmpty) => void (isEmpty ? dataCenter.repository(`PAY/${name}`) : dataCenter.repository(`PAY/${name}`).write('main', { 'a.md': 'a' })),
      right_: (has) => as(has ? 'admin' : 'write'),
    }
  }
}, 180_000)
afterAll(async () => {
  for (const stop of stops) await stop()
  await g?.close()
}, 60_000)

const at = (id: string, path = '') => `/api/v1/orgs/${g.A}/studio/projects/${id}/git${path}`
const owners = async (who = adam): Promise<StudioGitOwner[]> => {
  const id = await g.project([], 'Owners')
  return StudioGitOwners.parse((await g.w.call(who, 'GET', at(id, '/owners'))).body).owners
}
const ask = (id: string, h: Host, more: Partial<StudioGitMake> & { name: string }, who = adam) => {
  // a person makes a few in a minute at most
  g.w.clock.now += 7_000
  return g.w.call(who, 'POST', at(id, '/repository'), { connectionId: h.connectionId, owner: h.owner, folder: 'agents/refund', ...more } satisfies StudioGitMake)
}
const project = (step = 'Read it') => g.project([file(FLOW, flow(step))], 'Refunds')
const refusal = async (id: string, h: Host, name: string) => {
  const { status, body } = await ask(id, h, { name })
  return { status, reason: body.error?.details?.reason as StudioGitNotMade | undefined, right: body.error?.details?.right }
}
const filesOf = (git: ReturnType<Host['git']>, branch = 'main'): Record<string, string> =>
  Object.fromEntries((git.tree(git.head(branch)!, true) ?? []).filter(({ type }) => type === 'blob').map(({ path, sha }) => [path, git.blob(sha).toString()]))
afterEach(() => void (g.w.clock.now += 61_000))

for (const name of NAMES) {
  describe(name, () => {
    const h = () => hosts[name]

    test('names the place with the right that it needs', async () => {
      const place = (await owners()).find(({ connectionId, owner }) => connectionId === h().connectionId && owner === h().owner)
      expect(place).toMatchObject({ right: h().right, sees: h().sees, problem: null })
    })

    test('makes a private repository, with a README, the files of the project and then its branches', async () => {
      const id = await project()
      const made = await ask(id, h(), { name: 'refund-one' })
      expect([made.status, made.text.slice(0, 500)]).toEqual([201, expect.any(String)])
      expect(StudioGit.parse(made.body).connection).toMatchObject({ folder: 'agents/refund', branch: 'main', mode: 'branch', state: 'working' })
      await g.work()
      const git = h().git('refund-one')
      expect(h().isPrivate('refund-one')).toBe(true)
      expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null, version: 1 })
      expect(git.history('main', 10).map(({ message }) => message.split('\n')[0])).toEqual(['Version 1', expect.any(String)])
      const files = filesOf(git)
      expect(files['README.md']).toContain('agents/refund')
      expect(files[`agents/refund/${FLOW}`]).toBe(flow('Read it'))

      // it is one of the organisation's repositories from now on
      const [row] = (await g.w.t.admin`select private, default_branch as branch from repositories where org_id = ${g.A} and installation_id = ${h().connectionId} and full_name = ${`${h().owner}/refund-one`}`) as Array<{ private: boolean; branch: string | null }>
      expect(row).toMatchObject({ private: true })
      const audit = (await g.w.t.admin`select details from audit_events where action = 'studio.git.repository_made' and target_id = ${id}`) as Array<{ details: unknown }>
      expect(audit.map(({ details }) => details)).toEqual([expect.objectContaining({ private: true, wasThere: false })])

      const branch = await g.w.call(eddie, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/branches`, { name: 'shorter/letters' })
      expect(branch.status).toBe(201)
      await g.save(branch.body.id, [file(FLOW, flow('Read it once'))], { message: 'Once' })
      await g.work()
      expect(filesOf(git, 'shorter/letters')[`agents/refund/${FLOW}`]).toBe(flow('Read it once'))
      expect(git.history('shorter/letters', 1)[0]!.message.split('\n')[0]).toBe('Once')
      expect(filesOf(git)[`agents/refund/${FLOW}`]).toBe(flow('Read it'))
      expect((await g.w.call(eddie, 'DELETE', `/api/v1/orgs/${g.A}/studio/projects/${id}/branches/${branch.body.id}?version=2&git=true`)).status).toBe(204)
      await g.work()
      expect(Object.keys(git.branches())).toEqual(['main'])
    })

    test('the same press twice, one after the other and at the same moment, makes one', async () => {
      const id = await project()
      const both = await Promise.all([ask(id, h(), { name: 'refund-twice' }), ask(id, h(), { name: 'refund-twice' })])
      expect(both.map(({ status }) => status)).toEqual([201, 201])
      const again = await ask(id, h(), { name: 'refund-twice' })
      expect(again.status).toBe(201)
      expect(new Set([...both, again].map(({ body }) => body.connection.repository.id)).size).toBe(1)
      expect(h().names().filter((one) => one === 'refund-twice')).toEqual(['refund-twice'])
      await g.work()
      expect((await g.connection(id)).state).toBe('in_step')
      expect(h().git('refund-twice').history('main', 10)).toHaveLength(2)
      // another one for a project that has one
      const other = await ask(id, h(), { name: 'refund-other' })
      expect([other.status, other.body.error.details.reason, h().names().includes('refund-other')]).toEqual([409, 'already_connected', false])
    })

    test('takes an empty one of that name, and leaves one with files alone', async () => {
      h().put('there-empty', true)
      h().put('there-full', false)
      const id = await project()
      expect(await refusal(id, h(), 'there-full')).toEqual({ status: 409, reason: 'name_taken', right: h().right })
      expect((await ask(id, h(), { name: 'there-empty' })).status).toBe(201)
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 1 })
      expect(filesOf(h().git('there-empty'))[`agents/refund/${FLOW}`]).toBe(flow('Read it'))
      expect(Object.keys(filesOf(h().git('there-full')))).not.toContain(`agents/refund/${FLOW}`)
    })

    test('without the right, the answer names it, and nothing is connected', async () => {
      const id = await project()
      await h().right_(false)
      try {
        expect(await refusal(id, h(), 'refund-right')).toEqual({ status: 409, reason: 'no_right', right: h().right })
      } finally {
        await h().right_(true)
      }
      expect(h().names()).not.toContain('refund-right')
      expect(StudioGit.parse((await g.w.call(adam, 'GET', at(id))).body).connection).toBeNull()
      expect((await ask(id, h(), { name: 'refund-right' })).status).toBe(201)
    })

    test('an organisation that forbids new repositories', async () => {
      const { allow } = h()
      if (!allow) return expect(['Azure DevOps', 'Bitbucket Data Center']).toContain(name)
      const id = await project()
      await allow(false)
      try {
        expect(await refusal(id, h(), 'refund-forbidden')).toEqual({ status: 409, reason: 'not_allowed', right: h().right })
      } finally {
        await allow(true)
      }
      expect(h().names()).not.toContain('refund-forbidden')
    })

    test('a host that is away: nothing is connected, and the next press does it', async () => {
      const id = await project()
      h().away(true)
      const res = await ask(id, h(), { name: 'refund-away' })
      h().away(false)
      expect([res.status, res.body.error.details.reason]).toEqual([503, 'git_host_unavailable'])
      expect(StudioGit.parse((await g.w.call(adam, 'GET', at(id))).body).connection).toBeNull()
      expect((await ask(id, h(), { name: 'refund-away' })).status).toBe(201)
    })
  })
}

describe('who may see the repository', () => {
  test('a public one is public where the host lets each say so, and is refused where the place decides', async () => {
    for (const name of NAMES) {
      const h = hosts[name]
      const res = await ask(await project(), h, { name: 'refund-open', private: false })
      if (h.sees === null) expect([name, res.status, h.isPrivate('refund-open')]).toEqual([name, 201, false])
      else expect([name, res.status, res.body.error.details.reason, h.names().includes('refund-open')]).toEqual([name, 409, 'place_decides', false])
    }
  })
  test('a group that is private has no public project: the host says so, and a private one is made', async () => {
    const h = hosts.GitLab
    h.shut!()
    const id = await project()
    const { status, body } = await ask(id, h, { name: 'refund-shut', private: false })
    expect([status, body.error.details.reason, h.names().includes('refund-shut')]).toEqual([409, 'place_decides', false])
    expect((await ask(id, h, { name: 'refund-shut' })).status).toBe(201)
  })
})

describe('the whole repository', () => {
  test('can be the folder of the project: the README stays beside its files, also with every version so far', async () => {
    const h = hosts.GitHub
    const id = await project()
    await g.save(id, [file(FLOW, flow('Read it twice'))], { message: 'Twice' })
    expect((await ask(id, h, { name: 'refund-whole', folder: '', history: true })).status).toBe(201)
    await g.work()
    expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null, version: 2, folder: '', others: { total: 1, names: ['README.md'] } })
    const files = filesOf(h.git('refund-whole'))
    expect(files[FLOW]).toBe(flow('Read it twice'))
    expect(files['README.md']).toContain('Refunds')
    expect(h.git('refund-whole').history('main', 10).map(({ message }) => message.split('\n')[0])).toEqual(['Twice', 'Version 1', expect.any(String)])
  })
})

describe('what is not allowed', () => {
  test('viewers and editors, another organisation, a connection that is not there, a wrong body, a branch, and the switch', async () => {
    const h = hosts.GitLab
    const id = await project()
    for (const who of [eddie, g.c.members.A.viewer]) {
      expect((await g.w.call(who, 'GET', at(id, '/owners'))).status).toBe(403)
      expect((await ask(id, h, { name: 'refund-no' }, who)).status).toBe(403)
    }
    expect([403, 404]).toContain((await ask(id, h, { name: 'refund-no' }, g.c.members.B.owner)).status)
    expect((await ask(id, { ...h, connectionId: Bun.randomUUIDv7() }, { name: 'refund-no' })).status).toBe(404)
    expect((await ask(id, { ...h, owner: 'somebody-else' }, { name: 'refund-no' })).status).toBe(404)
    for (const name of ['', '.', '..', 'a b', 'a/b', 'über', 'x.git', '-x', 'a'.repeat(101)]) expect([name, (await ask(id, h, { name })).status]).toEqual([name, 400])
    for (const folder of ['../x', '/x', 'a//b', '.git/x']) expect([folder, (await ask(id, h, { name: 'refund-no', folder })).status]).toEqual([folder, 400])
    const branch = await g.w.call(eddie, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/branches`, { name: 'side' })
    const onIt = await ask(branch.body.id, h, { name: 'refund-no' })
    expect([onIt.status, onIt.body.error.details]).toEqual([409, { reason: 'main_decides', main: id }])
    expect(h.names()).not.toContain('refund-no')

    await g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.lib', ${{ enabled: false }}::jsonb, now(), 'test')`
    await g.w.deps.flags.refresh()
    try {
      expect((await ask(id, h, { name: 'refund-no' })).body.error.details).toEqual({ flag: 'studio.gaps.lib' })
      expect((await g.w.call(adam, 'GET', at(id, '/owners'))).body.error.details).toEqual({ flag: 'studio.gaps.lib' })
    } finally {
      await g.w.t.admin`delete from feature_flags where key = 'studio.gaps.lib'`
      await g.w.deps.flags.refresh()
    }
  })

  test('a host whose kill switch is off is asked for nothing, and makes nothing', async () => {
    for (const [name, key] of [['Azure DevOps', 'cloud.azure_devops'], ['Bitbucket Cloud', 'cloud.bitbucket']] as const) {
      const id = await project()
      await g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: false }}::jsonb, now(), 'test')`
      await g.w.deps.flags.refresh()
      try {
        const res = await ask(id, hosts[name], { name: 'refund-off' })
        expect([name, res.status, res.body.error.details]).toEqual([name, 404, { reason: 'owner_unknown' }])
        const { owners } = (await g.w.call(adam, 'GET', at(id, '/owners'))).body as StudioGitOwners
        expect(owners.map(({ provider }) => provider)).not.toContain(name.split(' ')[0] === 'Azure' ? 'azure_devops' : 'bitbucket')
        expect(hosts[name].names()).not.toContain('refund-off')
      } finally {
        await g.w.t.admin`delete from feature_flags where key = ${key}`
        await g.w.deps.flags.refresh()
      }
    }
  })

  test('the token of one repository, a person at GitHub and an App that is suspended are named before anybody presses', async () => {
    const [connection] = (await g.w.t.admin`select account_type as type from git_installations where id = ${hosts.GitHub.connectionId}`) as Array<{ type: string }>
    const problem = async (change: () => Promise<unknown>, back: () => Promise<unknown>) => {
      await change()
      try {
        return (await owners()).find(({ connectionId }) => connectionId === hosts.GitHub.connectionId)!.problem
      } finally {
        await back()
      }
    }
    const { t } = g.w
    const id = hosts.GitHub.connectionId
    expect(await problem(() => t.admin`update git_installations set account_type = 'user' where id = ${id}`, () => t.admin`update git_installations set account_type = ${connection!.type} where id = ${id}`)).toBe('personal_account')
    expect(await problem(() => t.admin`update git_installations set suspended_at = now() where id = ${id}`, () => t.admin`update git_installations set suspended_at = null where id = ${id}`)).toBe('suspended')
    await hosts.GitHub.right_(false)
    expect((await owners()).find(({ connectionId }) => connectionId === id)!.problem).toBe('no_right')
    await hosts.GitHub.right_(true)
  })
})
