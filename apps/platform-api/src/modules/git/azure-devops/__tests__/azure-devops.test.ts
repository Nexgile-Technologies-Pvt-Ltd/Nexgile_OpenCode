/**
 * RPO-3.1 (#970): the calls to Azure DevOps against the made-up one (`test/fakes/fake-azure-devops.ts`), without a
 * database: the address of an organisation in every form, the names of repositories, the sign-in of a service principal
 * with a secret and a certificate, each thing that can be missing and what it is called, the waits Azure DevOps asks for
 * (with status 200 too), 2,000 repositories and more, and the branches page by page.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureDevOps, type FakeAzureOrganisation } from '../../../../../test/fakes/fake-azure-devops.ts'
import { createFakeNetwork } from '../../../../../test/fakes/fake-network.ts'
import { madeUpCertificate } from '../../../../../test/fakes/certificate.ts'
import { serveSources, type SourceServer } from '../../../../../test/fakes/source-server.ts'
import { AzureBusyError, AzureDevOpsApi, AzureRefusedError, PATIENCE_REQUEST_MS, type AzureShared } from '../api.ts'
import { azureProblem, azureRepo } from '../connection.ts'
import { AzureSignInError, checkCredential, credentialOfInput, credentialOfStored, EntraTokens, type AzureCredential } from '../entra.ts'
import { organisationOf } from '../names.ts'
import { AzureOrganisationError, inspectOrganisation, listAzureBranches, listAzureRepositories, readRepositories, repositoryAddress, repositoryOf } from '../organisation.ts'
import { AzurePace } from '../pace.ts'
import { retryAfterSecondsOf } from '../../host-pace.ts'

const APP = '3f0a1c5e-1111-4222-8333-444455556666'
const PUBLIC = ['13.107.42.20']
const certificate = madeUpCertificate()
const servers: SourceServer[] = []
afterAll(async () => {
  for (const s of servers) await s.stop()
})

interface World {
  fake: FakeAzureDevOps
  org: FakeAzureOrganisation
  server: SourceServer
  clock: { now: number }
  slept: number[]
  shared: AzureShared
  api(credential?: AzureCredential, organisation?: string, patienceMs?: number): AzureDevOpsApi
  principal: AzureCredential
}

async function world(): Promise<World> {
  const clock = { now: Date.parse('2026-12-23T09:00:00Z') }
  const fake = createFakeAzureDevOps({ now: () => clock.now })
  const server = await serveSources([fake], { now: () => clock.now })
  servers.push(server)
  const net = createFakeNetwork()
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST]) net.route(host, { addresses: PUBLIC, port: server.port })
  const org = fake.organisation('contoso')
  org.project('Shop')
  org.repository('Shop', 'web')
  fake.app({ clientId: APP, secret: 'made-up-client-secret' })
  org.user(APP, { projects: { Shop: 'contributor' } })
  const slept: number[] = []
  // the clock moves while it waits, as the real one does
  const shared: AzureShared = { tokens: new EntraTokens(() => clock.now), pace: new AzurePace(), sleep: async (ms) => void (slept.push(ms), (clock.now += ms)) }
  const principal: AzureCredential = { tenant: fake.tenantId, clientId: APP, proof: { secret: 'made-up-client-secret' } }
  return {
    fake, org, server, clock, slept, shared, principal,
    api: (credential = principal, organisation = 'contoso', patienceMs) => new AzureDevOpsApi({ organisation, credential, shared, rules: { resolve: net.resolve, fetch: net.fetch }, now: () => clock.now, ...(patienceMs === undefined ? {} : { patienceMs }) }),
  }
}
let w: World
beforeEach(async () => {
  w = await world()
})

const problemOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (err) {
    if (err instanceof AzureSignInError) return `${err.problem} at ${err.field}`
    if (err instanceof AzureOrganisationError) return `${err.problem} at ${err.path}`
    return `${(err as Error).name}: ${(err as Error).message}`
  }
  return 'none'
}
const inspect = (credential = w.principal, organisation?: string) => inspectOrganisation(w.api(credential, organisation), credential)

describe('names and addresses', () => {
  test('an organisation: its name, its address, the older address, and a clone URL of any form', () => {
    const contoso = { organisation: 'contoso', baseUrl: 'https://dev.azure.com/contoso' }
    for (const given of ['contoso', ' contoso ', 'dev.azure.com/contoso', 'https://dev.azure.com/contoso', 'https://dev.azure.com/contoso/', 'https://DEV.azure.com/contoso/Shop/_git/web', 'https://contoso@dev.azure.com/contoso/My%20Shop/_git/web', 'https://contoso.visualstudio.com', 'https://contoso.visualstudio.com/DefaultCollection/Shop/_git/web']) expect(organisationOf(given), given).toEqual(contoso)
    expect(organisationOf('https://dev.azure.com/Contoso-Shop1')).toEqual({ organisation: 'Contoso-Shop1', baseUrl: 'https://dev.azure.com/Contoso-Shop1' })
    expect(organisationOf('a')).toMatchObject({ organisation: 'a' })
    expect(organisationOf('a'.repeat(50))).toMatchObject({ organisation: 'a'.repeat(50) })
  })

  test('what is none is refused with what to write', () => {
    for (const given of ['', ' ', 'https://dev.azure.com', 'https://dev.azure.com/', 'https://github.com/contoso', 'https://tfs.contoso.test/tfs/Default', 'contoso shop', '-contoso', 'contoso-', 'con_toso', 'a'.repeat(51), 'https://dev.azure.com:8443/contoso', 'https://dev.azure.com.evil.test/contoso', 'https://dev.azure.com/con%2Ftoso', 'https://.visualstudio.com', 'http://[', 'https://a.b.visualstudio.com']) {
      expect(organisationOf(given), given).toMatchObject({ problem: expect.stringMatching(/dev\.azure\.com\/contoso/) })
    }
    expect(organisationOf('http://dev.azure.com/contoso')).toEqual({ problem: 'must start with https://' })
    expect(organisationOf('ssh://git@ssh.dev.azure.com/v3/contoso/Shop/web')).toEqual({ problem: 'must start with https://' })
    expect(organisationOf('https://me:secret@dev.azure.com/contoso')).toEqual({ problem: 'must not contain a password' })
  })

  test('a repository with spaces, umlauts and special characters: the name as people know it, the address encoded once', () => {
    expect(repositoryAddress('contoso', { project: 'Online Shop (DE)', name: "Übersicht & Kasse 100%" })).toEqual({
      fullName: 'contoso/Online Shop (DE)/Übersicht & Kasse 100%',
      url: 'https://dev.azure.com/contoso/Online%20Shop%20(DE)/_git/%C3%9Cbersicht%20%26%20Kasse%20100%25',
    })
    const url = new URL(repositoryAddress('contoso', { project: 'Shop', name: 'a?b#c' }).url)
    expect([url.search, url.hash, decodeURIComponent(url.pathname)]).toEqual(['', '', '/contoso/Shop/_git/a?b#c'])
  })

  test('a repository of the answer: what is wrong or being deleted is left out, never guessed', () => {
    const id = '11111111-2222-4333-8444-555555555555'
    const good = { id: id.toUpperCase(), name: 'web', defaultBranch: 'refs/heads/release/1.x', project: { id, name: 'Shop', state: 'wellFormed', visibility: 'private' } }
    expect(repositoryOf(good)).toEqual({ id, name: 'web', projectId: id, project: 'Shop', private: true, disabled: false, defaultBranch: 'release/1.x' })
    expect(repositoryOf({ ...good, isDisabled: true, project: { ...good.project, visibility: 'public' }, defaultBranch: undefined })).toMatchObject({ disabled: true, private: false, defaultBranch: null })
    for (const bad of [{ ...good, id: '7' }, { ...good, name: 'a/b' }, { ...good, name: '' }, { ...good, name: 'a\nb' }, { ...good, project: null }, { ...good, project: { ...good.project, name: 'x/y' } }, { ...good, project: { ...good.project, state: 'deleting' } }]) expect(repositoryOf(bad)).toBeNull()
    expect(azureRepo({ ...repositoryOf(good)!, canPush: true, disabled: true }, 'contoso', 'conn')).toEqual({ externalId: `${id}@conn`, fullName: 'contoso/Shop/web', defaultBranch: 'release/1.x', private: true, archived: true, htmlUrl: 'https://dev.azure.com/contoso/Shop/_git/web', cloneUrl: 'https://dev.azure.com/contoso/Shop/_git/web', pushedAt: null, canPush: true })
  })
})

describe('the sign-in', () => {
  test('a secret and a certificate each give a token, which is asked for once and kept until five minutes before its end', async () => {
    expect((await inspect()).repositories.map((r) => r.name)).toEqual(['web'])
    await inspect()
    expect(w.fake.tokensGiven).toBe(1)
    w.clock.now += 54 * 60_000
    await inspect()
    expect(w.fake.tokensGiven).toBe(1)
    w.clock.now += 2 * 60_000
    await inspect()
    expect(w.fake.tokensGiven).toBe(2)

    w.fake.certificateApp(APP, certificate)
    const { credential } = credentialOfInput({ method: 'certificate', tenant: w.fake.tenantName, clientId: APP.toUpperCase(), ...certificate })
    expect((await inspect(credential)).repositories).toHaveLength(1)
    expect(w.fake.tokensGiven).toBe(3)
  })

  test('two calls at once ask Microsoft for one token', async () => {
    const api = w.api()
    await Promise.all([api.request('/_apis/projects'), api.request('/_apis/projects'), w.api().request('/_apis/projects')])
    expect(w.fake.tokensGiven).toBe(1)
  })

  test('a token that Azure DevOps refuses before its end is replaced once, then it is a refusal', async () => {
    await inspect()
    w.fake.endTokens()
    expect((await w.api().request('/_apis/projects')).status).toBe(200)
    expect(w.fake.tokensGiven).toBe(2)
    w.org.removeUser(APP)
    w.server.forget()
    await expect(w.api().request('/_apis/projects')).rejects.toBeInstanceOf(AzureRefusedError)
    expect(w.server.seen.filter((s) => s.host === DEVOPS_HOST)).toHaveLength(2)
  })

  test('what is wrong is named with its field: tenant, application, secret, certificate, key', async () => {
    const principal = w.principal as { tenant: string; clientId: string; proof: { secret: string } }
    expect(await problemOf(inspect({ ...principal, tenant: 'nobody.onmicrosoft.com' }))).toBe('tenant_unknown at tenant')
    expect(await problemOf(inspect({ ...principal, clientId: 'aaaaaaaa-1111-4222-8333-444455556666' }))).toBe('app_unknown at clientId')
    expect(await problemOf(inspect({ ...principal, proof: { secret: 'another-secret' } }))).toBe('credential_refused at secret')
    w.fake.app({ clientId: APP, secret: 'made-up-client-secret', secretExpiresAt: w.clock.now - 1 })
    expect(await problemOf(inspect())).toBe('credential_expired at secret')
    // Entra does not know this certificate
    expect(await problemOf(inspect({ ...principal, proof: certificate }))).toBe('certificate_unknown at certificate')
    // nothing was asked of Azure DevOps by any of them
    expect(w.server.seen.filter((s) => s.host === DEVOPS_HOST)).toEqual([])
  })

  test('a certificate is checked without a call: not one, another key, ended; its end is the credential\'s', () => {
    const now = Date.now()
    const { expiresAt } = checkCredential({ tenant: 't', clientId: APP, proof: certificate }, now)
    expect(expiresAt!.getTime()).toBeGreaterThan(now)
    const refused = (proof: { certificate: string; privateKey: string }, at = now) => {
      try {
        checkCredential({ tenant: 't', clientId: APP, proof }, at)
        return 'none'
      } catch (err) {
        return `${(err as AzureSignInError).problem} at ${(err as AzureSignInError).field}`
      }
    }
    expect(refused({ ...certificate, certificate: 'hello' })).toBe('certificate_invalid at certificate')
    expect(refused({ ...certificate, privateKey: 'hello' })).toBe('key_invalid at privateKey')
    expect(refused({ ...certificate, privateKey: madeUpCertificate().privateKey })).toBe('key_mismatch at privateKey')
    expect(refused(certificate, expiresAt!.getTime() + 1)).toBe('credential_expired at certificate')
    expect(refused(certificate, now - 400 * 86_400_000)).toBe('certificate_invalid at certificate')
    expect(checkCredential({ token: 'x' }, now)).toEqual({ expiresAt: null })
  })

  test('a credential stored and read again is the same one, and its plain columns hold nothing secret', () => {
    for (const input of [
      { method: 'certificate' as const, tenant: 'fabrikam.onmicrosoft.com', clientId: APP, ...certificate },
      { method: 'client_secret' as const, tenant: 'fabrikam.onmicrosoft.com', clientId: APP, secret: 'made-up-client-secret', expiresAt: '2027-06-01T00:00:00.000Z' },
      { method: 'token' as const, token: 'made-up-personal-token' },
    ]) {
      const { credential, stored, secretText, expiresAt } = credentialOfInput(input)
      expect(credentialOfStored(stored, secretText)).toEqual(credential)
      expect(JSON.stringify(stored)).not.toMatch(/PRIVATE|made-up/)
      expect(expiresAt?.toISOString() ?? null).toBe(input.method === 'client_secret' ? '2027-06-01T00:00:00.000Z' : null)
    }
  })

  test('Microsoft asks to wait, or does not answer: nothing is said about the credential', async () => {
    w.server.fail({ host: LOGIN_HOST }, { kind: 'status', status: 503, retryAfter: 40 })
    const err = await w.api().request('/_apis/projects').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AzureBusyError)
    expect((err as AzureBusyError).resetAt).toBe(w.clock.now + 40_000)
    w.server.fail({ host: LOGIN_HOST }, { kind: 'cut' })
    expect(azureProblem(await w.api().request('/_apis/projects').catch((e: unknown) => e))).toMatchObject({ refused: false, error: { path: 'baseUrl', reason: 'unreachable' } })
  })
})

describe('what is missing at the organisation', () => {
  test('an organisation that does not exist, a service principal that is no user of it, one of another tenant', async () => {
    expect(await problemOf(inspect(w.principal, 'nobody'))).toBe('organisation_unknown at baseUrl')
    w.org.removeUser(APP)
    expect(await problemOf(inspect())).toBe('not_in_organisation at signIn.clientId')
    const other = w.fake.organisation('northwind', { tenant: 'northwind.onmicrosoft.com' })
    other.project('Shop')
    other.user(APP, { projects: { Shop: 'contributor' } })
    expect(await problemOf(inspect(w.principal, 'northwind'))).toBe('not_in_organisation at signIn.clientId')
  })

  test('the access level Stakeholder is named, also "None"; a subscriber without a licence of the organisation is not refused', async () => {
    w.org.user(APP, { level: 'stakeholder' })
    expect(await problemOf(inspect())).toBe('access_level at signIn.clientId')
    w.org.user(APP, { level: 'none' })
    expect(await problemOf(inspect())).toBe('access_level at signIn.clientId')
    // the fake shows nothing to a "none", so what is missing is then the project
    w.org.user(APP, { level: 'none', licensingSource: 'msdn' })
    expect(await problemOf(inspect())).toBe('no_project at signIn.clientId')
  })

  test('without the right to read access levels, or when that host does not answer, the list of repositories decides', async () => {
    w.fake.levelsVisible(false)
    expect((await inspect()).repositories).toHaveLength(1)
    w.server.fail({ host: ENTITLEMENTS_HOST }, { kind: 'status', status: 500 })
    expect((await inspect()).repositories).toHaveLength(1)
    w.org.user(APP, { level: 'stakeholder' })
    const err = await inspect().catch((e: unknown) => e as Error)
    expect((err as AzureOrganisationError).problem).toBe('no_project')
    expect((err as Error).message).toContain('check that its access level is Basic, not Stakeholder')
  })

  test('a user in no project', async () => {
    w.org.user(APP, { projects: {} })
    expect(await problemOf(inspect())).toBe('no_project at signIn.clientId')
  })

  test('a personal access token: right, wrong, ended, revoked, and each way Azure DevOps shows its sign-in page', async () => {
    w.org.user('olivia@fabrikam.test', { projects: { Shop: 'reader' } })
    w.org.token('made-up-personal-token', { person: 'olivia@fabrikam.test', expiresAt: w.clock.now + 60_000 })
    const token: AzureCredential = { token: 'made-up-personal-token' }
    const info = await inspect(token)
    expect([info.repositories.map((r) => r.canPush), info.canPush]).toEqual([[false], false])
    expect(w.fake.tokensGiven).toBe(0)
    for (const page of [401, 203, 302] as const) {
      w.fake.signInPage(page)
      expect(await problemOf(inspect({ token: 'a-wrong-token' })), String(page)).toBe('token_refused at signIn.token')
    }
    w.clock.now += 61_000
    expect(await problemOf(inspect(token))).toBe('token_refused at signIn.token')
  })
})

// PRQ-8: the page of the connection says whether the logs of a failed check can be read
describe('may it read builds?', () => {
  test('with the right, without it, and when nobody can say; the connection itself is good each time', async () => {
    const seen = () => w.server.seen.filter((s) => s.path.includes('/_apis/build/builds')).length
    expect([(await inspect()).scopes, seen()]).toEqual([['code:read', 'build:read'], 1])
    w.org.noBuilds.add(APP)
    const without = await inspect()
    expect([without.scopes, without.repositories.length, without.canPush]).toEqual([['code:read'], 1, true])
    w.org.noBuilds.delete(APP)
    w.server.fail({ path: '/_apis/build/builds' }, { kind: 'status', status: 500 })
    expect([(await inspect()).scopes, (await inspect()).canPush]).toEqual([[], true])
  })

  test('a personal token needs the scope and the person the permission', async () => {
    w.org.user('olivia@fabrikam.test', { projects: { Shop: 'contributor' } })
    w.org.token('a-token-for-code', { person: 'olivia@fabrikam.test', scopes: ['vso.code_write'] })
    w.org.token('a-token-for-builds-too', { person: 'olivia@fabrikam.test', scopes: ['vso.code_write', 'vso.build'] })
    const scopesOf = async (token: string) => (await inspect({ token })).scopes
    expect([await scopesOf('a-token-for-code'), await scopesOf('a-token-for-builds-too')]).toEqual([['code:read'], ['code:read', 'build:read']])
    // the scope alone is not enough: the person must be allowed to see builds as well
    w.org.noBuilds.add('olivia@fabrikam.test')
    expect(await scopesOf('a-token-for-builds-too')).toEqual(['code:read'])
  })
})

describe('repositories and branches', () => {
  test('sorted by project and name; push per repository; public projects; a disabled one is listed as archived', async () => {
    w.org.project('Älteres')
    w.org.project('Public', { visibility: 'public' })
    w.org.project('Hidden')
    w.org.repository('Hidden', 'secret')
    w.org.repository('Älteres', 'Kasse (alt)', { disabled: true, defaultBranch: null })
    w.org.repository('Public', 'docs')
    w.org.repository('Shop', 'API').denyPush.add(APP)
    w.org.user(APP, { projects: { Shop: 'contributor', Älteres: 'reader' } })
    const info = await inspect()
    expect(info.repositories.map((r) => [r.project, r.name, r.canPush, r.private, r.disabled, r.defaultBranch])).toEqual([
      ['Public', 'docs', false, false, false, 'main'],
      ['Shop', 'API', false, true, false, 'main'],
      ['Shop', 'web', true, true, false, 'main'],
      ['Älteres', 'Kasse (alt)', false, true, true, null],
    ])
    expect(info.canPush).toBe(true)
  })

  test('2,100 repositories: the first 2,000 by name, and it says so; four calls for the push rights', async () => {
    w.org.fill('Shop', 2100)
    w.server.forget()
    const info = await readRepositories(w.api())
    expect([info.repositories.length, info.limitReached, info.repositories[0]!.name, info.repositories.at(-1)!.name]).toEqual([2000, true, 'r-0001', 'r-2000'])
    expect(w.server.seen.filter((s) => s.path.includes('permissionevaluationbatch'))).toHaveLength(4)
    expect(info.repositories.every((r) => r.canPush === true)).toBe(true)
  })

  test('more than fit: the repositories the connection has stay, a new one earlier in the alphabet waits', async () => {
    for (const name of ['b', 'c', 'd']) w.org.repository('Shop', name)
    const ids = async (keep?: Set<string>) => (await listAzureRepositories(w.api(), { max: 3, ...(keep ? { keep } : {}) })).repositories
    const first = await ids()
    expect(first.map((r) => r.name)).toEqual(['b', 'c', 'd'])
    w.org.repository('Shop', 'a')
    expect((await ids()).map((r) => r.name)).toEqual(['a', 'b', 'c'])
    const known = new Set(first.map((r) => r.id))
    expect((await ids(known)).map((r) => r.name)).toEqual(['b', 'c', 'd'])
    w.org.removeRepository('Shop', 'c')
    expect((await ids(known)).map((r) => r.name)).toEqual(['a', 'b', 'd'])
  })

  test('push rights that cannot be read are not known, and the connection works', async () => {
    w.server.fail({ path: 'permissionevaluationbatch' }, { kind: 'status', status: 403 })
    const info = await readRepositories(w.api())
    expect([info.repositories[0]!.canPush, info.canPush]).toEqual([null, true])
  })

  test('branches page by page, with their commits and locks; none for one that is gone or turned off', async () => {
    const repo = w.org.repository('Shop', 'web')
    for (let n = 0; n < 2_300; n++) repo.branches[`feature/${String(n).padStart(4, '0')}`] = String(n).padStart(40, '0')
    repo.locked.add('main')
    const [stored] = (await listAzureRepositories(w.api())).repositories
    w.server.forget()
    const branches = await listAzureBranches(w.api(), stored!.id)
    expect(branches).toHaveLength(2_301)
    expect(branches[0]).toEqual({ name: 'feature/0000', sha: '0'.repeat(40), protected: false })
    expect(branches.at(-1)).toMatchObject({ name: 'main', protected: true })
    expect(w.server.seen).toHaveLength(3)
    repo.disabled = true
    expect(await listAzureBranches(w.api(), stored!.id)).toEqual([])
    w.org.removeRepository('Shop', 'web')
    expect(await listAzureBranches(w.api(), stored!.id)).toEqual([])
  })
})

describe('the waits Azure DevOps asks for', () => {
  test('Retry-After with status 200: the answer counts, and the next call waits that long', async () => {
    await w.api().signIn()
    w.fake.throttle({ retryAfter: 7 })
    const api = w.api()
    expect((await api.request('/_apis/projects')).status).toBe(200)
    expect(w.slept).toEqual([])
    expect((await api.request('/_apis/projects')).status).toBe(200)
    expect(w.slept).toEqual([7_000])
    await api.request('/_apis/projects')
    expect(w.slept).toEqual([7_000])
  })

  test('a wait is for the identity: another client of it waits too, another identity does not', async () => {
    w.fake.throttle({ retryAfter: 5 })
    await w.api().request('/_apis/projects')
    w.org.user('olivia@fabrikam.test', { projects: { Shop: 'reader' } })
    w.org.token('made-up-personal-token', { person: 'olivia@fabrikam.test' })
    await w.api({ token: 'made-up-personal-token' }).request('/_apis/projects')
    expect(w.slept).toEqual([])
    await w.api().request('/_apis/projects')
    expect(w.slept).toEqual([5_000])
  })

  test('429 with Retry-After: tried again after it; longer than the caller waits is an error with the time, and nothing more is sent', async () => {
    w.server.fail({ path: '/_apis/projects' }, { kind: 'status', status: 429, retryAfter: 3 })
    expect((await w.api().request('/_apis/projects')).status).toBe(200)
    expect(w.slept).toEqual([3_000])
    w.server.fail({ path: '/_apis/projects' }, { kind: 'status', status: 429, retryAfter: 90 })
    const at = w.clock.now
    const err = await w.api().request('/_apis/projects').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AzureBusyError)
    expect((err as AzureBusyError).resetAt).toBe(at + 90_000)
    w.server.forget()
    await expect(w.api().request('/_apis/projects')).rejects.toBeInstanceOf(AzureBusyError)
    expect(w.server.requests).toBe(0)
    // a job has the patience
    expect((await w.api(w.principal, 'contoso', 120_000).request('/_apis/projects')).status).toBe(200)
  })

  test('the patience is for the whole piece of work, not for each call', async () => {
    w.fake.throttle({ retryAfter: 6 }, 10)
    const api = w.api()
    await api.request('/_apis/projects')
    await api.request('/_apis/projects')
    await api.request('/_apis/projects')
    expect(w.slept).toEqual([6_000, 6_000])
    expect(PATIENCE_REQUEST_MS).toBeLessThan(18_000)
    await expect(api.request('/_apis/projects')).rejects.toBeInstanceOf(AzureBusyError)
  })

  test('three refusals in a row end it; a call that writes is never sent twice', async () => {
    w.server.fail({ path: '/_apis/projects', times: 5 }, { kind: 'status', status: 503, retryAfter: 1 })
    await expect(w.api().request('/_apis/projects')).rejects.toBeInstanceOf(AzureBusyError)
    expect(w.server.seen.filter((s) => s.path.includes('/_apis/projects'))).toHaveLength(3)
    w.server.clearFaults()
    w.clock.now += 60_000
    w.server.forget()
    w.server.fail({ path: 'permissionevaluationbatch' }, { kind: 'status', status: 429, retryAfter: 1 })
    await expect(w.api().request('/_apis/security/permissionevaluationbatch', { method: 'POST', json: { evaluations: [] } })).rejects.toBeInstanceOf(AzureBusyError)
    expect(w.server.requests).toBe(1)
  })

  test('little left of the limit: calls are spread out; nothing left: they wait for the new period', () => {
    const now = 1_000_000_000_000
    const pace = new AzurePace()
    const answer = (headers: Record<string, string>, status = 200) => ({ status, headers: new Headers(headers) })
    pace.note('a', answer({ 'x-ratelimit-remaining': '150', 'x-ratelimit-limit': '200', 'x-ratelimit-reset': String(now / 1000 + 100) }), now)
    expect(pace.until('a', now)).toBeNull()
    pace.note('a', answer({ 'x-ratelimit-remaining': '10', 'x-ratelimit-limit': '200', 'x-ratelimit-reset': String(now / 1000 + 20) }), now)
    expect(pace.until('a', now)).toBe(now + 2_000)
    pace.note('b', answer({ 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '200', 'x-ratelimit-reset': String(now / 1000 + 20) }), now)
    expect(pace.until('b', now)).toBe(now + 20_000)
    expect(pace.until('b', now + 20_000)).toBeNull()
    pace.note('c', answer({}, 429), now)
    expect(pace.until('c', now)).toBe(now + 30_000)
    // a header that makes no sense never stops the service for long
    pace.note('d', answer({ 'retry-after': '999999999' }), now)
    expect(pace.until('d', now)).toBe(now + 3_600_000)
    pace.note('e', answer({ 'retry-after': 'soon', 'x-ratelimit-remaining': '-3', 'x-ratelimit-reset': 'x' }), now)
    expect(pace.until('e', now)).toBeNull()
  })

  test('Retry-After as seconds, with a fraction, as a date, and as nothing sensible', () => {
    const now = Date.parse('2026-12-23T09:00:00Z')
    expect([retryAfterSecondsOf('12', now), retryAfterSecondsOf('0.4', now), retryAfterSecondsOf('Wed, 23 Dec 2026 09:01:00 GMT', now), retryAfterSecondsOf('Wed, 23 Dec 2026 08:00:00 GMT', now), retryAfterSecondsOf('', now), retryAfterSecondsOf(null, now)]).toEqual([12, 1, 60, 0, null, null])
  })
})

test('an error of the server, an unreachable host and a private address are not the credential\'s fault', async () => {
  w.server.fail({ path: 'connectionData' }, { kind: 'status', status: 500 })
  expect(azureProblem(await inspect().catch((e: unknown) => e))).toMatchObject({ refused: false, error: { reason: 'unreachable' } })
  w.server.fail({ path: 'connectionData' }, { kind: 'cut' })
  expect(azureProblem(await inspect().catch((e: unknown) => e))).toMatchObject({ refused: false, error: { reason: 'unreachable' } })
  const net = createFakeNetwork()
  net.route(LOGIN_HOST, { addresses: PUBLIC, port: w.server.port })
  net.route(DEVOPS_HOST, { addresses: ['10.0.0.8'], port: w.server.port })
  const api = new AzureDevOpsApi({ organisation: 'contoso', credential: w.principal, shared: w.shared, rules: { resolve: net.resolve, fetch: net.fetch }, now: () => w.clock.now })
  w.server.forget()
  expect(azureProblem(await inspectOrganisation(api, w.principal).catch((e: unknown) => e))).toMatchObject({ refused: false, error: { path: 'baseUrl', reason: 'address_blocked' } })
  expect(w.server.seen.filter((s) => s.host === DEVOPS_HOST)).toEqual([])
})

test('no error, and nothing the fake saw, has a credential in it', async () => {
  const messages: string[] = []
  const principal = w.principal as { tenant: string; clientId: string; proof: { secret: string } }
  for (const c of [{ ...principal, proof: { secret: 'wrong-secret-value' } }, { token: 'wrong-token-value' }] as AzureCredential[]) messages.push(await problemOf(inspect(c)), String(await inspect(c).catch((e: unknown) => (e as Error).stack)))
  await inspect()
  expect(`${messages.join('\n')}${JSON.stringify(w.server.seen)}`).not.toMatch(/wrong-secret|wrong-token|made-up-client-secret|made-up\./)
})
