/**
 * JSY-4 (#1093): a connection to Azure DevOps Boards without a database: how its address and its projects are read, which
 * hosts it may call, and the sign-in and the check against the made-up Azure DevOps (`test/fakes/fake-azure-devops.ts`), with
 * a personal access token, with an app and its secret, and with a certificate.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS } from '@nexgile/platform-client'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeAzureDevOps } from '../../../test/fakes/fake-azure-devops.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection } from './check.ts'
import { azureProjectOf, BusyProblem, ConnectionProblem, mayCall, organisationAddressOf, placesOf, type ConnectionConfig, type ConnectionCredential } from './kinds.ts'
import { openSession } from './session.ts'

let clock = Date.parse('2026-12-01T10:00:00Z')
const azure = createFakeAzureDevOps({ now: () => clock })
const org = azure.organisation('fabrikam')
const own = madeUpCertificate()
const APP = '89ea5c94-7736-4e25-95ad-3fa95f62b66e'
const WITH_CERTIFICATE = '89ea5c94-7736-4e25-95ad-3fa95f62b66f'
let server: SourceServer

beforeAll(async () => {
  server = await serveSources([azure])
  azure.app({ clientId: APP, secret: 'made-up-secret', name: 'Nexgile' })
  azure.certificateApp(WITH_CERTIFICATE, own)
  for (const name of ['Shop', 'Rückgaben & Zahlung', 'Shut']) org.project(name)
  const projects = { Shop: 'reader', 'Rückgaben & Zahlung': 'reader' } as const
  for (const who of [APP, WITH_CERTIFICATE, 'reader@fabrikam.test']) org.user(who, { level: 'stakeholder', projects })
  org.user('editor@fabrikam.test', { projects: { Shop: 'contributor' } })
  org.token('made-up-token', { person: 'reader@fabrikam.test', scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.azure_devops] })
  org.token('no-work', { person: 'reader@fabrikam.test', scopes: ['vso.project'] })
  org.token('no-project', { person: 'reader@fabrikam.test', scopes: ['vso.work'] })
  org.token('builds', { person: 'reader@fabrikam.test', scopes: ['vso.build'] })
  org.token('writes', { person: 'editor@fabrikam.test', scopes: ['vso.project', 'vso.work_write'] })
  // the scope of the token says it, whatever the account may do in the project
  org.token('writes-nowhere', { person: 'reader@fabrikam.test', scopes: ['vso.project', 'vso.work_write'] })
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
  azure.signInPage(401)
})

type Way = { token: string } | { secret: string; clientId?: string; tenant?: string } | { certificate: string; privateKey: string }
const sessionWith = (credential: Way, places: string[] = ['Shop'], address = 'https://dev.azure.com/fabrikam') => {
  const config: ConnectionConfig = 'token' in credential ? { address, credential: 'token', places: placesOf('azure_devops', places) } : { address, credential: 'secret' in credential ? 'secret' : 'certificate', tenant: ('tenant' in credential && credential.tenant) || azure.tenantName, clientId: 'secret' in credential ? (credential.clientId ?? APP) : WITH_CERTIFICATE, places: placesOf('azure_devops', places) }
  const { clientId: _c, tenant: _t, ...kept } = credential as { clientId?: string; tenant?: string }
  return openSession('azure_devops', config, kept as ConnectionCredential, { version: '1.2.3', now: () => clock, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init), timeoutMs: 2000 } })
}
const check = (credential: Way = { token: 'made-up-token' }, places?: string[], address?: string) => checkConnection(sessionWith(credential, places, address))
async function problem(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem) return err.code
    throw err
  }
  return 'none'
}

describe('what a person gives', () => {
  test('the organisation: its name, or an address in it, also the older one', async () => {
    for (const given of ['fabrikam', 'https://dev.azure.com/Fabrikam', 'dev.azure.com/fabrikam/Shop/_workitems/edit/12', 'https://fabrikam@dev.azure.com/fabrikam/Shop/_git/web', 'https://fabrikam.visualstudio.com/Shop']) expect([given, organisationAddressOf(given)]).toEqual([given, 'https://dev.azure.com/fabrikam'])
    for (const given of ['', 'https://fabrikam.atlassian.net', 'http://dev.azure.com/fabrikam', 'https://dev.azure.com', 'https://azure.fabrikam.test/tfs', 'https://dev.azure.com:8443/fabrikam', 'https://me:secret@dev.azure.com/fabrikam']) expect([given, await problem(() => organisationAddressOf(given))]).toEqual([given, 'address_invalid'])
  })

  test('a project: its name as people write it, or an address in it', () => {
    for (const given of ['Rückgaben & Zahlung', ' Rückgaben & Zahlung ', 'https://dev.azure.com/fabrikam/R%C3%BCckgaben%20%26%20Zahlung/_workitems/edit/12', 'https://fabrikam.visualstudio.com/R%C3%BCckgaben%20%26%20Zahlung', 'https://fabrikam.visualstudio.com/DefaultCollection/R%C3%BCckgaben%20%26%20Zahlung/_boards'])
      expect([given, azureProjectOf(given)]).toEqual([given, 'Rückgaben & Zahlung'])
    for (const given of ['', '  ', 'a/b', '../x', 'Shop#1', '_Shop', 'Shop.', 'x'.repeat(65), 'https://dev.azure.com/fabrikam']) expect([given, azureProjectOf(given)]).toEqual([given, null])
    expect(placesOf('azure_devops', ['Shop', 'shop', 'Team']).map((p) => p.ref)).toEqual(['Shop', 'Team'])
  })

  test('the hosts it may call', () => {
    const at = { address: 'https://dev.azure.com/fabrikam', places: [] }
    expect(['dev.azure.com', 'login.microsoftonline.com', 'vsaex.dev.azure.com', 'graph.microsoft.com', 'fabrikam.visualstudio.com'].map((h) => mayCall('azure_devops', at, h))).toEqual([true, true, false, false, false])
  })
})

describe('the check', () => {
  const ways: Array<[string, Way, string]> = [['a token', { token: 'made-up-token' }, 'basic'], ['an app with its secret', { secret: 'made-up-secret' }, 'bearer'], ['an app with a certificate', { certificate: own.certificate, privateKey: own.privateKey }, 'bearer']]
  test.each(ways)('%s: each project by its name, one that is hidden or not there, and nothing that writes', async (_name, credential, signIn) => {
    const found = await check(credential, ['shop', 'Rückgaben & Zahlung', 'Shut', 'None'])
    expect([found.problem, found.missingRights, found.excessRights]).toEqual([null, [], []])
    expect(found.places.map((p) => [p.ref, p.name, p.access, p.writable])).toEqual([['Shop', 'Shop', 'read', false], ['Rückgaben & Zahlung', 'Rückgaben & Zahlung', 'read', false], ['Shut', null, 'none', false], ['None', null, 'none', false]])
    expect(found.places[0]!.id).toMatch(/^[0-9a-f-]{36}$/)
    expect((await check(credential, ['Shut'])).problem).toBe('places_closed')
    expect(new Set(server.seen.filter((r) => r.host === 'dev.azure.com').map((r) => r.signIn))).toEqual(new Set([signIn] as never))
    expect(new Set(server.seen.map((r) => r.userAgent))).toEqual(new Set(['ISV|Nexgile|Specs/1.2.3']))
    // it asked what the account may write, and wrote nothing
    expect(org.boards.writes).toEqual([])
    expect((await check(credential, [])).problem).toBeNull()
  })

  test('an account that sees no project', async () => {
    org.user('nobody@fabrikam.test', { projects: {} })
    org.token('sees-nothing', { person: 'nobody@fabrikam.test', scopes: ['vso.project', 'vso.work'] })
    expect(await problem(() => check({ token: 'sees-nothing' }, []))).toBe('places_closed')
  })

  test('a token that lacks a scope, each by its name, although Azure DevOps answers as if the token were wrong; one that writes', async () => {
    expect(await check({ token: 'no-work' })).toMatchObject({ problem: 'rights_missing', missingRights: ['vso.work'], excessRights: [] })
    expect(await check({ token: 'no-project' })).toMatchObject({ problem: 'rights_missing', missingRights: ['vso.project'], excessRights: [] })
    expect(await problem(() => check({ token: 'builds' }))).toBe('credential_refused')
    for (const token of ['writes', 'writes-nowhere']) {
      expect(await check({ token })).toMatchObject({ problem: null, missingRights: [], excessRights: ['vso.work_write'], places: [{ access: 'read', writable: false }] })
      expect(await check({ token }, [])).toMatchObject({ problem: null, excessRights: ['vso.work_write'] })
    }
    expect(org.boards.writes).toEqual([])
  })

  test('SRC-9: whose account a token is of, where Azure DevOps says it; an app is of nobody', async () => {
    expect((await check()).accountAddress).toBe('reader@fabrikam.test')
    expect((await check({ secret: 'made-up-secret' })).accountAddress).toBeUndefined()
    for (const status of [401, 403, 503]) {
      server.fail({ path: 'connectionData' }, { kind: 'status', status })
      const found = await check()
      expect([found.problem, found.accountAddress]).toEqual([null, undefined])
    }
  })

  test('an app that may write in a project: the project says so', async () => {
    org.user(APP, { projects: { Shop: 'contributor', 'Rückgaben & Zahlung': 'reader' } })
    const found = await check({ secret: 'made-up-secret' }, ['Shop', 'Rückgaben & Zahlung'])
    expect([found.problem, found.excessRights, found.places.map((p) => p.writable)]).toEqual([null, [], [true, false]])
    org.user(APP, { projects: { Shop: 'reader', 'Rückgaben & Zahlung': 'reader' } })
  })

  test('a credential that is refused, in each form of the refusal: 401, a page to sign in on, or the way to it', async () => {
    for (const page of [401, 203, 302] as const) {
      azure.signInPage(page)
      expect([page, await problem(() => check({ token: 'another-token' }))]).toEqual([page, 'credential_refused'])
    }
  })

  test("an app: the words of Entra ID for a wrong tenant, app or secret, and an app that is no user of the organisation", async () => {
    expect(await problem(() => check({ secret: 'made-up-secret', tenant: 'nobody.onmicrosoft.com' }))).toBe('tenant_unknown')
    expect(await problem(() => check({ secret: 'made-up-secret', clientId: '89ea5c94-7736-4e25-95ad-3fa95f62b600' }))).toBe('app_unknown')
    expect(await problem(() => check({ secret: 'wrong' }))).toBe('credential_refused')
    azure.app({ clientId: '89ea5c94-7736-4e25-95ad-3fa95f62b601', secret: 'made-up-secret' })
    expect(await problem(() => check({ secret: 'made-up-secret', clientId: '89ea5c94-7736-4e25-95ad-3fa95f62b601' }))).toBe('credential_refused')
    const other = madeUpCertificate()
    expect(await problem(() => check({ certificate: other.certificate, privateKey: other.privateKey }))).toBe('certificate_unknown')
  })

  test('an organisation that is not there, a wait, a server that is down', async () => {
    expect(await problem(() => check(undefined, undefined, 'https://dev.azure.com/nobody'))).toBe('address_unknown')
    server.fail({ path: '/_apis/', times: 20 }, { kind: 'status', status: 502 })
    expect(await problem(() => check())).toBe('unreachable')
    server.clearFaults()
    server.fail({ path: '/_apis/', times: 30 }, { kind: 'status', status: 429, retryAfter: 90 })
    expect(await problem(() => check())).toBe('too_many_requests')
  })
})

describe('Azure DevOps slows the account down', () => {
  test('with an answer that worked: the next call waits, a few seconds itself, and longer by saying so', async () => {
    // a token of its own: a call of another test that is still under way would be held against it
    org.token('slow-token', { person: 'reader@fabrikam.test', scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.azure_devops] })
    azure.throttle({ retryAfter: 1 })
    const session = sessionWith({ token: 'slow-token' })
    const path = '/_apis/projects?api-version=7.1'
    expect((await session.request(path)).status).toBe(200)
    const from = performance.now()
    expect((await session.request(path)).status).toBe(200)
    expect(performance.now() - from).toBeGreaterThan(900)

    azure.throttle({ retryAfter: 300 })
    await session.request(path)
    // what was begun is brought to its end: some more calls, and then the wait
    let calls = 0
    const caught = await (async () => {
      for (;;) {
        await session.request(path)
        calls++
      }
    })().catch((err) => err)
    expect(caught).toBeInstanceOf(BusyProblem)
    expect(Number((caught as BusyProblem).retryAfter)).toBeGreaterThan(200)
    expect(calls).toBe(20)
    // another connection with the same token waits too: Azure DevOps counts the account
    clock += 301_000
    expect((await sessionWith({ token: 'slow-token' }).request(path)).status).toBe(200)
  })
})
