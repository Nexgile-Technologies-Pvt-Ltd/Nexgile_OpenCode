/**
 * JSY-1.1 (#1087): a connection to Jira without a database: how its address and its projects are read, which hosts it may
 * call, and the sign-in and the check against the made-up Jira (`test/fakes/fake-jira.ts`), Cloud and Data Center.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS, type TrackerConnectionKind } from '@nexgile/platform-client'
import { createFakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeJira } from '../../../test/fakes/fake-jira.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { setAllowedInside } from '../../modules/installation/gate.ts'
import { checkConnection } from './check.ts'
import { FAKE_DOCUMENT_HOSTS } from './development.ts'
import { baseAddressOf, ConnectionProblem, mayCall, placesOf, projectKeyOf, type ConnectionConfig } from './kinds.ts'
import { openSession } from './session.ts'

const cloud = createFakeJira()
const own = createFakeJira({ product: 'datacenter' })
const net = createFakeNetwork()
let server: SourceServer

beforeAll(async () => {
  // Confluence answers at the same two addresses of Atlassian, as it does in a real site
  server = await serveSources([cloud, own, createFakeConfluence()])
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  net.route('jira.internal.test', { addresses: ['10.0.0.5'], port: server.port })
  for (const jira of [cloud, own]) {
    const account = jira.person('Reader', 'reader@fabrikam.test')
    const scopes = [...KNOWLEDGE_CONNECTION_RIGHTS.jira_cloud] as string[]
    const holder = (over: { editor?: boolean; scopes?: string[] } = {}) => ({ account: over.editor ? jira.person('Editor', 'editor@fabrikam.test', { editor: true }) : account, ...(jira === cloud ? { scopes: over.scopes ?? scopes } : {}) })
    jira.token('made-up-token', holder())
    jira.token('no-work', holder({ scopes: ['read:jira-user'] }))
    jira.token('no-user', holder({ scopes: ['read:jira-work'] }))
    jira.token('writes', holder({ editor: true, scopes: [...scopes, 'write:jira-work'] }))
    jira.project('SHOP', 'Shop').addTicket({ title: 'Refunds' })
    jira.project('SHUT', 'Shut', { readers: [jira.person('Eddie', 'eddie@fabrikam.test')] })
  }
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
})

const configOf = (kind: TrackerConnectionKind, places: string[] = ['SHOP'], address = kind === 'jira_cloud' ? cloud.address : own.address): ConnectionConfig => ({ address, credential: 'token', places: placesOf(kind, places) })
const check = (kind: TrackerConnectionKind, config = configOf(kind), token = 'made-up-token', email?: string) =>
  checkConnection(openSession(kind, config, { token, ...(email ? { email } : {}) }, { version: '1.2.3', now: Date.now, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } }))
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
  test('a project: its key, or an address in it', () => {
    for (const given of ['SHOP', 'shop', 'https://fabrikam.atlassian.net/browse/SHOP-12', 'https://fabrikam.atlassian.net/browse/SHOP', 'https://fabrikam.atlassian.net/jira/software/c/projects/SHOP/boards/4?view=1', 'https://jira.fabrikam.test/projects/SHOP/issues'])
      expect([given, projectKeyOf(given)]).toEqual([given, 'SHOP'])
    expect(projectKeyOf('PROJ_2')).toBe('PROJ_2')
    for (const given of ['', '2SHOP', 'SHOP-12', 'A B', 'https://fabrikam.atlassian.net/wiki', '../x', 'SHOP" OR 1']) expect([given, projectKeyOf(given)]).toEqual([given, null])
    expect(placesOf('jira_cloud', ['SHOP', 'shop', 'TEAM']).map((p) => p.ref)).toEqual(['SHOP', 'TEAM'])
  })

  test('the address: up to where Jira starts, and Cloud and Data Center told apart', async () => {
    for (const given of ['https://fabrikam.atlassian.net', 'fabrikam.atlassian.net/jira/projects', 'https://Fabrikam.atlassian.net/browse/SHOP-1']) expect(baseAddressOf('jira_cloud', given)).toBe('https://fabrikam.atlassian.net')
    // `/jira` is where a Jira of one's own often is
    for (const given of ['https://tools.fabrikam.test/jira', 'https://tools.fabrikam.test/jira/browse/SHOP-1', 'https://tools.fabrikam.test/jira/secure/Dashboard.jspa']) expect(baseAddressOf('jira_datacenter', given)).toBe('https://tools.fabrikam.test/jira')
    expect(await problem(() => baseAddressOf('jira_cloud', 'https://jira.fabrikam.test'))).toBe('address_invalid')
    expect(await problem(() => baseAddressOf('jira_datacenter', 'https://fabrikam.atlassian.net'))).toBe('address_invalid')
    expect(await problem(() => baseAddressOf('jira_datacenter', 'http://jira.fabrikam.test'))).toBe('address_invalid')
  })

  test('the hosts it may call', () => {
    const at = { address: 'https://fabrikam.atlassian.net', places: [] }
    expect(['fabrikam.atlassian.net', 'api.atlassian.com', 'other.atlassian.net', 'graph.microsoft.com'].map((h) => mayCall('jira_cloud', at, h))).toEqual([true, true, false, false])
    const home = { address: 'https://jira.fabrikam.test:8443/jira', places: [] }
    expect(['jira.fabrikam.test', 'api.atlassian.com'].map((h) => mayCall('jira_datacenter', home, h))).toEqual([true, false])
  })
})

describe('the check', () => {
  for (const kind of ['jira_cloud', 'jira_datacenter'] as const) {
    test(`${kind}: each project by its name, one that is hidden or not there, and nothing that writes`, async () => {
      const found = await check(kind, configOf(kind, ['shop', 'SHUT', 'NONE']))
      expect([found.problem, found.missingRights, found.excessRights]).toEqual([null, [], []])
      expect(found.places.map((p) => [p.ref, p.name, p.access, p.writable])).toEqual([['SHOP', 'Shop', 'read', false], ['SHUT', null, 'none', false], ['NONE', null, 'none', false]])
      expect([cloud, own].map((j) => j.keys('SHOP').length)).toEqual([1, 1])
      expect((await check(kind, configOf(kind, ['SHUT']))).problem).toBe('places_closed')
      expect(new Set(server.seen.map((r) => r.userAgent))).toEqual(new Set(['ISV|Nexgile|Specs/1.2.3']))
    })

    test(`${kind}: without a chosen project, the account has to see one`, async () => {
      expect((await check(kind, configOf(kind, []))).problem).toBeNull()
      const jira = kind === 'jira_cloud' ? cloud : own
      const nobody = jira.person('Nobody', 'nobody@fabrikam.test')
      jira.token('sees-nothing', { account: nobody, ...(jira === cloud ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.jira_cloud] } : {}) })
      jira.projectReaders('SHOP', [jira.person('Reader', 'reader@fabrikam.test')])
      expect(await problem(() => check(kind, configOf(kind, []), 'sees-nothing'))).toBe('places_closed')
      jira.projectReaders('SHOP', null)
    })

    test(`${kind}: a token that is refused, a wait, a server that is down`, async () => {
      expect(await problem(() => check(kind, undefined, 'another-token'))).toBe('credential_refused')
      const path = '/rest/api/'
      server.fail({ path }, { kind: 'status', status: 429, retryAfter: 90 })
      expect(await problem(() => check(kind))).toBe('too_many_requests')
      server.fail({ path, times: 20 }, { kind: 'status', status: 502 })
      expect(await problem(() => check(kind))).toBe('unreachable')
    })
  }

  test('Cloud: each scope that is missing by name, and one that writes; no ticket is made', async () => {
    expect(await check('jira_cloud', undefined, 'no-work')).toMatchObject({ problem: 'rights_missing', missingRights: ['read:jira-work'], excessRights: [] })
    expect(await check('jira_cloud', undefined, 'no-user')).toMatchObject({ problem: 'rights_missing', missingRights: ['read:jira-user'], excessRights: [] })
    expect(await check('jira_cloud', undefined, 'writes')).toMatchObject({ problem: null, missingRights: [], excessRights: ['write:jira-work'] })
    expect(cloud.keys('SHOP')).toHaveLength(1)
  })

  test('Cloud: the token with the email address of its account, and with another one', async () => {
    expect((await check('jira_cloud', undefined, 'made-up-token', 'reader@fabrikam.test')).problem).toBeNull()
    expect(await problem(() => check('jira_cloud', undefined, 'made-up-token', 'other@fabrikam.test'))).toBe('credential_refused')
  })

  test('Data Center: an account that may change tickets is told, without a try', async () => {
    const found = await check('jira_datacenter', undefined, 'writes')
    expect([found.places.map((p) => p.writable), found.excessRights]).toEqual([[true], []])
    // no project named: every project can be chosen, so what the account may do in any of them is said by name
    const anywhere = await check('jira_datacenter', configOf('jira_datacenter', []), 'writes')
    expect([anywhere.problem, anywhere.places, anywhere.excessRights]).toEqual([null, [], ['Create Issues', 'Edit Issues', 'Transition Issues', 'Add Comments', 'Delete Issues', 'Administer Projects']])
    expect((await check('jira_datacenter', configOf('jira_datacenter', []))).excessRights).toEqual([])
    expect(server.seen.every((r) => r.method === 'GET')).toBe(true)
  })

  test('an address that is no Jira, one that does not exist, and one in a private network', async () => {
    server.fail({ path: '/myself' }, { kind: 'status', status: 200, body: '<html>Sign in</html>' })
    expect(await problem(() => check('jira_datacenter'))).toBe('not_jira')
    server.fail({ path: 'tenant_info' }, { kind: 'status', status: 404 })
    expect(await problem(() => check('jira_cloud'))).toBe('not_jira')
    expect(await problem(() => check('jira_datacenter', configOf('jira_datacenter', ['SHOP'], 'https://nowhere.fabrikam.test')))).toBe('address_unknown')
    expect(await problem(() => check('jira_datacenter', configOf('jira_datacenter', ['SHOP'], 'https://jira.internal.test')))).toBe('address_private')
    expect(server.seen.some((r) => r.host === 'jira.internal.test')).toBe(false)
  })

  test('CTL-10: one inside the network of a company that runs the product itself is called where PLATFORM_ALLOW_PRIVATE_DATA_HOSTS names that part', async () => {
    const inside = () => problem(() => check('jira_datacenter', configOf('jira_datacenter', ['SHOP'], 'https://jira.internal.test')))
    setAllowedInside({ sources: ['10.0.0.0/24'] })
    try {
      // the made-up one has another name, so it is asked and sends an error
      expect(await inside()).toBe('unreachable')
      expect(server.seen.some((r) => r.host === 'jira.internal.test')).toBe(true)
      server.forget()
      setAllowedInside({ sources: ['10.0.1.0/24'] })
      expect(await inside()).toBe('address_private')
      expect(server.seen).toEqual([])
    } finally {
      setAllowedInside({})
    }
  })
})
