import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { baseUrlOf, LOCAL_EMAIL, main, ORG_NAME, ORG_SLUG, RESOURCE_CLASS, setup, SetupError, type SetupApi, syntheticUser, USAGE, WORKSPACE_NAME } from '../synthetic-setup.ts'

interface Installation {
  id: string
  provider: string
  suspended: boolean
  accountLogin: string
  repositories: Array<{ id: string; fullName: string }>
}

/** An API with the person's organisations, installations and workspaces in memory; `calls` records each write. */
class FakeApi implements SetupApi {
  orgList: Array<{ id: string; slug: string }> = [{ id: 'org-other', slug: 'acme' }]
  installationsByOrg = new Map<string, Installation[]>()
  workspaceList = new Map<string, Array<{ id: string; name: string; resourceClass: string }>>()
  calls: string[] = []
  private next = 1

  async orgs() {
    return this.orgList.map((o) => ({ ...o }))
  }
  async createOrg(body: { name: string; slug: string }) {
    this.calls.push(`createOrg ${body.slug} ${body.name}`)
    const org = { id: `org-${this.next++}`, slug: body.slug }
    this.orgList.push(org)
    return { ...org }
  }
  async installations(orgId: string) {
    return (this.installationsByOrg.get(orgId) ?? []).map(({ repositories: _r, ...i }) => i)
  }
  async repositories(orgId: string, installationId: string) {
    const installation = (this.installationsByOrg.get(orgId) ?? []).find((i) => i.id === installationId)
    if (!installation) throw new Error(`no installation ${installationId}`)
    return installation.repositories.map((r) => ({ ...r }))
  }
  async workspaces(orgId: string) {
    return (this.workspaceList.get(orgId) ?? []).map((w) => ({ ...w }))
  }
  async createWorkspace(orgId: string, body: { name: string; repositoryIds: string[]; resourceClass: typeof RESOURCE_CLASS }) {
    this.calls.push(`createWorkspace ${orgId} ${body.name} ${body.repositoryIds.join(',')} ${body.resourceClass}`)
    const workspace = { id: `ws-${this.next++}`, name: body.name, resourceClass: body.resourceClass }
    this.workspaceList.set(orgId, [...(this.workspaceList.get(orgId) ?? []), workspace])
    return { id: workspace.id, name: workspace.name }
  }
  /** The synthetic organisation's id, once made. */
  get syntheticOrgId(): string {
    const org = this.orgList.find((o) => o.slug === ORG_SLUG)
    if (!org) throw new Error('no synthetic organisation yet')
    return org.id
  }
  install(orgId: string, installation: Partial<Installation> & { repositories: Installation['repositories'] }) {
    const all = this.installationsByOrg.get(orgId) ?? []
    all.push({ id: `inst-${all.length + 1}`, provider: 'github', suspended: false, accountLogin: 'nexgile-synthetic', ...installation })
    this.installationsByOrg.set(orgId, all)
  }
}

const BASE = 'http://localhost:5180'
const PASSWORD = 'correct-horse-battery-staple-7' // gitleaks:allow: a made-up password the tests check is never printed, not a secret (OPS-05)

async function runMain(api: FakeApi, env: Record<string, string | undefined> = {}, args = ['--env', 'local']) {
  const out: string[] = []
  const err: string[] = []
  const signIns: Array<{ env: string; baseUrl: string; email: string; password: string | null }> = []
  const code = await main(args, {
    env,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    signIn: async (e, baseUrl, person) => {
      signIns.push({ env: e, baseUrl, ...person })
      return 'session=fake'
    },
    api: async () => api,
  })
  return { code, out, err, signIns }
}

describe('synthetic-setup setup()', () => {
  test('makes the organisation, then waits for the GitHub App, then makes the workspace once; a re-run changes nothing', async () => {
    const api = new FakeApi()
    const first = await runMain(api)
    expect(first.code).toBe(3)
    expect(api.calls).toEqual([`createOrg ${ORG_SLUG} ${ORG_NAME}`])
    const orgId = api.syntheticOrgId
    expect(first.out).toContain(`NEXGILE_SYNTHETIC_ORG_ID=${orgId}`)
    expect(first.out.at(-1)).toMatch(/waits for the GitHub App: sign in to http:\/\/localhost:5180 as the synthetic person, open nexgile-synthetic's Settings > Git/)
    expect(first.out.join('\n')).not.toContain('NEXGILE_SYNTHETIC_WORKSPACE_ID')

    // The App installed on the account with one repository
    api.install(orgId, { repositories: [{ id: 'repo-1', fullName: 'nexgile-synthetic/hello-world' }] })
    const second = await runMain(api)
    expect(second.code).toBe(0)
    expect(second.out).toContain(`organisation ${ORG_SLUG}: exists, ${orgId}`)
    expect(api.calls).toEqual([`createOrg ${ORG_SLUG} ${ORG_NAME}`, `createWorkspace ${orgId} ${WORKSPACE_NAME} repo-1 small`])
    const workspaceId = api.workspaceList.get(orgId)![0]!.id
    expect(second.out.slice(-2)).toEqual([`NEXGILE_SYNTHETIC_ORG_ID=${orgId}`, `NEXGILE_SYNTHETIC_WORKSPACE_ID=${workspaceId}`])

    const third = await runMain(api)
    expect(third.code).toBe(0)
    expect(api.calls).toHaveLength(2)
    expect(third.out).toContain(`workspace ${WORKSPACE_NAME}: exists, ${workspaceId} (resource class small)`)
    expect(third.out.slice(-2)).toEqual(second.out.slice(-2))
  })

  test('finds an organisation and workspace made by hand by their slug and name, whatever else the person has', async () => {
    const api = new FakeApi()
    api.orgList.push({ id: 'org-made', slug: ORG_SLUG })
    api.workspaceList.set('org-made', [
      { id: 'ws-a', name: 'another', resourceClass: 'large' },
      { id: 'ws-made', name: WORKSPACE_NAME, resourceClass: 'medium' },
    ])
    const lines: string[] = []
    const result = await setup(api, { baseUrl: BASE, say: (l) => lines.push(l) })
    expect(result).toEqual({ orgId: 'org-made', workspaceId: 'ws-made', waits: null })
    expect(api.calls).toEqual([])
    expect(lines).toEqual([`organisation ${ORG_SLUG}: exists, org-made`, `workspace ${WORKSPACE_NAME}: exists, ws-made (resource class medium)`])
  })

  test('a suspended installation, or another provider, does not count: it still waits for the App', async () => {
    const api = new FakeApi()
    api.orgList.push({ id: 'org-s', slug: ORG_SLUG })
    api.install('org-s', { suspended: true, repositories: [{ id: 'repo-1', fullName: 'nexgile-synthetic/hello-world' }] })
    api.install('org-s', { provider: 'gitlab', repositories: [{ id: 'repo-2', fullName: 'nexgile-synthetic/hello-world' }] })
    const result = await setup(api, { baseUrl: BASE, say: () => {} })
    expect(result.workspaceId).toBeNull()
    expect(result.waits).toMatch(/waits for the GitHub App/)
    expect(api.calls).toEqual([])
  })

  test('two repositories need NEXGILE_SYNTHETIC_REPOSITORY (exit 2); naming one picks it, in any case, from its account only', async () => {
    const api = new FakeApi()
    api.orgList.push({ id: 'org-m', slug: ORG_SLUG })
    api.install('org-m', {
      accountLogin: 'Nexgile-Synthetic',
      repositories: [
        { id: 'repo-1', fullName: 'Nexgile-Synthetic/hello-world' },
        { id: 'repo-2', fullName: 'Nexgile-Synthetic/other' },
      ],
    })
    api.install('org-m', { accountLogin: 'someone-else', repositories: [{ id: 'repo-3', fullName: 'someone-else/hello-world' }] })

    const unnamed = await runMain(api)
    expect(unnamed.code).toBe(2)
    expect(unnamed.err).toEqual(['synthetic-setup: the installations give 3 repositories: name the synthetic one in NEXGILE_SYNTHETIC_REPOSITORY (owner/name)'])
    expect(api.calls).toEqual([])

    const named = await runMain(api, { NEXGILE_SYNTHETIC_REPOSITORY: ' nexgile-synthetic/Hello-World ' })
    expect(named.code).toBe(0)
    expect(api.calls).toEqual([`createWorkspace org-m ${WORKSPACE_NAME} repo-1 small`])
    expect(named.out).toContain(`workspace ${WORKSPACE_NAME}: created, ${api.workspaceList.get('org-m')![0]!.id} (resource class small, on Nexgile-Synthetic/hello-world)`)
  })

  test('a named repository outside the App\'s selection waits for it (exit 3), and its account\'s App when there is none', async () => {
    const api = new FakeApi()
    api.orgList.push({ id: 'org-n', slug: ORG_SLUG })
    api.install('org-n', { repositories: [{ id: 'repo-1', fullName: 'nexgile-synthetic/hello-world' }] })
    const missing = await runMain(api, { NEXGILE_SYNTHETIC_REPOSITORY: 'nexgile-synthetic/ping' })
    expect(missing.code).toBe(3)
    expect(missing.out.at(-1)).toBe("the workspace waits for nexgile-synthetic/ping in the GitHub App's repository selection on GitHub; then run this again")
    const otherAccount = await runMain(api, { NEXGILE_SYNTHETIC_REPOSITORY: 'elsewhere/ping' })
    expect(otherAccount.code).toBe(3)
    expect(otherAccount.out.at(-1)).toMatch(/install the App on elsewhere; then run this again$/)
    expect(api.calls).toEqual([])
  })
})

describe('synthetic-setup settings', () => {
  test('the person: locally the development address; elsewhere JSON with an email and a password', () => {
    expect(syntheticUser('local', {})).toEqual({ email: LOCAL_EMAIL, password: null })
    expect(syntheticUser('local', { NEXGILE_SYNTHETIC_USER: '{"email":" Probe@Example.TEST "}' })).toEqual({ email: 'probe@example.test', password: null })
    expect(syntheticUser('staging', { NEXGILE_SYNTHETIC_USER: JSON.stringify({ email: 'probe@example.test', password: PASSWORD }) })).toEqual({ email: 'probe@example.test', password: PASSWORD })
    const refused: Array<[Parameters<typeof syntheticUser>[0], string | undefined, RegExp]> = [
      ['staging', undefined, /--env staging needs NEXGILE_SYNTHETIC_USER/],
      ['production', '  ', /--env production needs NEXGILE_SYNTHETIC_USER/],
      ['staging', `email=probe@example.test password=${PASSWORD}`, /is not JSON/],
      ['staging', 'null', /no usable "email"/],
      ['staging', JSON.stringify({ email: 'not-an-address', password: PASSWORD }), /no usable "email"/],
      ['staging', JSON.stringify({ email: 'probe@example.test' }), /no "password"/],
      ['production', JSON.stringify({ email: 'probe@example.test', password: '' }), /no "password"/],
    ]
    for (const [env, raw, message] of refused) {
      let thrown: unknown
      try {
        syntheticUser(env, { NEXGILE_SYNTHETIC_USER: raw })
      } catch (err) {
        thrown = err
      }
      expect(thrown).toBeInstanceOf(SetupError)
      expect((thrown as SetupError).exitCode).toBe(2)
      expect((thrown as SetupError).message).toMatch(message)
      expect((thrown as SetupError).message).not.toContain(PASSWORD)
    }
  })

  test('the web origin: the dev web port locally; appUrl with the environment\'s domain elsewhere', () => {
    expect(baseUrlOf('local', {})).toBe('http://localhost:5180')
    expect(baseUrlOf('local', { NEXGILE_DEV_WEB_PORT: '6100' })).toBe('http://localhost:6100')
    expect(() => baseUrlOf('local', { NEXGILE_DEV_WEB_PORT: '61; rm' })).toThrow(SetupError)
    expect(baseUrlOf('staging', { NEXGILE_STAGING_DOMAIN: 'staging.example.test' })).toBe('https://app.staging.example.test')
    expect(baseUrlOf('production', { NEXGILE_PRODUCTION_DOMAIN: 'example.test' })).toMatch(/^https:\/\/[a-z0-9.-]*example\.test$/)
    let thrown: unknown
    try {
      baseUrlOf('staging', {})
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(SetupError)
    expect((thrown as SetupError).exitCode).toBe(2)
  })
})

describe('synthetic-setup main()', () => {
  test('usage: --env is required and must be one of the three', async () => {
    for (const args of [[], ['--env'], ['--env', 'dev'], ['--env', 'local', 'extra'], ['--other']]) {
      const r = await runMain(new FakeApi(), {}, args)
      expect(r.code).toBe(2)
      expect(r.err).toEqual([USAGE])
      expect(r.signIns).toEqual([])
    }
  })

  test('staging signs in as the person on the environment\'s origin; nothing it prints holds the password or the cookie', async () => {
    const api = new FakeApi()
    api.orgList.push({ id: 'org-st', slug: ORG_SLUG })
    api.workspaceList.set('org-st', [{ id: 'ws-st', name: WORKSPACE_NAME, resourceClass: 'small' }])
    const r = await runMain(api, { NEXGILE_SYNTHETIC_USER: JSON.stringify({ email: 'probe@example.test', password: PASSWORD }), NEXGILE_STAGING_DOMAIN: 'staging.example.test' }, ['--env', 'staging'])
    expect(r.code).toBe(0)
    expect(r.signIns).toEqual([{ env: 'staging', baseUrl: 'https://app.staging.example.test', email: 'probe@example.test', password: PASSWORD }])
    expect(r.out[0]).toBe('synthetic setup on staging (https://app.staging.example.test) as probe@example.test')
    const printed = [...r.out, ...r.err].join('\n')
    expect(printed).not.toContain(PASSWORD)
    expect(printed).not.toContain('session=fake')
  })

  test('a failed sign-in or API call exits 1 with no message from a sign-in library; the API\'s own errors keep theirs', async () => {
    const env = { NEXGILE_SYNTHETIC_USER: JSON.stringify({ email: 'probe@example.test', password: PASSWORD }), NEXGILE_STAGING_DOMAIN: 'staging.example.test' }
    const failing = (thrown: unknown) =>
      main(['--env', 'staging'], {
        env,
        out: () => {},
        err: (l) => lines.push(l),
        signIn: async () => {
          throw thrown
        },
      })
    const lines: string[] = []
    expect(await failing(new TypeError(`fill("${PASSWORD}") timed out`))).toBe(1)
    expect(lines).toEqual(['synthetic-setup: TypeError'])

    lines.length = 0
    expect(await failing(new SetupError('probe@example.test could not sign in on https://app.staging.example.test (Error); check the account on the account server'))).toBe(1)
    expect(lines[0]).toMatch(/could not sign in/)

    lines.length = 0
    const api = new FakeApi()
    api.orgs = async () => {
      throw new PlatformApiError({ status: 403, code: 'forbidden', message: 'orgs.list: forbidden', routeId: 'orgs.list' })
    }
    const code = await main(['--env', 'local'], { env: {}, out: () => {}, err: (l) => lines.push(l), signIn: async () => 'session=fake', api: async () => api })
    expect(code).toBe(1)
    expect(lines).toEqual(['synthetic-setup: orgs.list: forbidden'])
  })
})
