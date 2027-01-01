/**
 * SRC-2.1 (#894): the rules of a connection that need no database: how addresses, sites and spaces are read, which hosts
 * a connection may call, and the sign-ins and the check against the made-up document systems (`test/fakes/`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_READER_RIGHTS, type KnowledgeConnectionKind, type MeetingConnectionKind, type TrackerConnectionKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeConfluence, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeGraph, type FakeGraph } from '../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection, sitePath } from './check.ts'
import { developmentRules, FAKE_DOCUMENT_HOSTS } from './development.ts'
import { baseAddressOf, BusyProblem, ConnectionProblem, gitlabAddressOf, mayCall, mcpAddressOf, placesOf, siteOf, spaceKeyOf, type ConnectionConfig, type ConnectionCredential } from './kinds.ts'
import { endOf } from './service.ts'
import { openSession, readCertificate, userAgentOf } from './session.ts'

const PUBLIC = ['93.184.215.14']
const CLIENT = '7c1d5f0e-0000-4000-a000-0000000000aa'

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
  test('a site: its own address, or the address of what is in it', () => {
    const site = 'https://contoso.sharepoint.com/sites/handbook'
    for (const given of [
      site,
      `${site}/`,
      'contoso.sharepoint.com/sites/handbook',
      'HTTPS://Contoso.SharePoint.com/sites/handbook',
      `${site}/SitePages/Home.aspx?web=1#top`,
      `${site}/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2Fhandbook`,
      `${site}/Policies/Forms/AllItems.aspx`,
      `${site}/_layouts/15/viewlsts.aspx`,
      'https://contoso.sharepoint.com/:w:/r/sites/handbook/_layouts/15/Doc.aspx?sourcedoc=1',
    ])
      expect(siteOf(given)).toBe(site)
    expect(siteOf('https://contoso.sharepoint.com')).toBe('https://contoso.sharepoint.com')
    expect(siteOf('https://contoso.sharepoint.com/SitePages/Home.aspx')).toBe('https://contoso.sharepoint.com')
    expect(siteOf('https://contoso.sharepoint.com/teams/Vertrieb Süd')).toBe('https://contoso.sharepoint.com/teams/Vertrieb%20S%C3%BCd')
    // SRC-3: a person's OneDrive for work is a site of its own, whatever in it is shown
    const drive = 'https://contoso-my.sharepoint.com/personal/mia_contoso_com'
    for (const given of [drive, `${drive}/Documents/Forms/All.aspx`, `${drive}/_layouts/15/onedrive.aspx?id=1`, 'contoso-my.sharepoint.com/:f:/g/personal/mia_contoso_com/EabC?e=1']) expect(siteOf(given)).toBe(drive)
    // a site below a site keeps its whole address
    expect(siteOf(`${site}/de/SitePages/Start.aspx`)).toBe(`${site}/de`)
  })

  test('what is no site: another host, a OneDrive of nobody, a port, a name in the address, half an address', () => {
    for (const given of ['http://contoso.sharepoint.com/sites/a', 'https://sharepoint.com/sites/a', 'https://contoso.sharepoint.com.evil.test/sites/a', 'https://evil.test/contoso.sharepoint.com', 'https://contoso-my.sharepoint.com', 'https://contoso-my.sharepoint.com/personal', 'https://contoso-my.sharepoint.com/sites/a', 'https://contoso-my.sharepoint.com/personal/..', 'https://contoso.sharepoint.com:8443/sites/a', 'https://a:b@contoso.sharepoint.com/sites/a', 'https://contoso.sharepoint.com/sites', 'https://contoso.sharepoint.com/sites/a%2F..%2Fb', 'handbook', '', 'https://'])
      expect(siteOf(given)).toBeNull()
  })

  test('an address that is too long as it is stored, where a sign of Japanese takes nine, is refused and not kept', () => {
    const long = '語'.repeat(120)
    for (const at of ['contoso.sharepoint.com/sites', 'contoso-my.sharepoint.com/personal']) expect([siteOf(`https://${at}/${long}`), siteOf(`https://${at}/語`)]).toEqual([null, `https://${at}/%E8%AA%9E`])
    expect(() => placesOf('sharepoint', [`https://contoso.sharepoint.com/sites/${long}`])).toThrow(expect.objectContaining({ code: 'place_invalid' }))
    for (const read of [mcpAddressOf, gitlabAddressOf, (text: string) => baseAddressOf('jira_datacenter', text)]) {
      expect(() => read(`https://intranet.fabrikam.test/${long}`)).toThrow(expect.objectContaining({ code: 'address_invalid', message: 'The address is too long.' }))
      expect(read('https://intranet.fabrikam.test/語')).toBe('https://intranet.fabrikam.test/%E8%AA%9E')
    }
  })

  test('a space: its key, or an address in it', () => {
    expect(spaceKeyOf('SHOP')).toBe('SHOP')
    expect(spaceKeyOf('~712020:abc-def')).toBe('~712020:abc-def')
    expect(spaceKeyOf('https://fabrikam.atlassian.net/wiki/spaces/SHOP/pages/123/Orders')).toBe('SHOP')
    expect(spaceKeyOf('https://wiki.fabrikam.test/display/~mia/Home')).toBe('~mia')
    for (const given of ['', 'two words', 'a/b', 'https://fabrikam.atlassian.net/wiki', 'SHOP&key=OTHER', 'S?x=1']) expect(spaceKeyOf(given)).toBeNull()
  })

  test("Confluence's address is cut to where its programs begin", () => {
    expect(baseAddressOf('confluence_cloud', 'fabrikam.atlassian.net')).toBe('https://fabrikam.atlassian.net/wiki')
    expect(baseAddressOf('confluence_cloud', 'https://Fabrikam.atlassian.net/wiki/spaces/SHOP/overview?x=1')).toBe('https://fabrikam.atlassian.net/wiki')
    expect(baseAddressOf('confluence_datacenter', 'https://intranet.fabrikam.test/confluence/display/SHOP')).toBe('https://intranet.fabrikam.test/confluence')
    expect(baseAddressOf('confluence_datacenter', 'https://wiki.fabrikam.test:8443/')).toBe('https://wiki.fabrikam.test:8443')
  })

  test('a wrong address of Confluence is refused with a reason', async () => {
    const given: Array<[KnowledgeConnectionKind, string]> = [
      ['confluence_cloud', 'https://wiki.fabrikam.test'],
      ['confluence_cloud', 'https://fabrikam.atlassian.net.evil.test'],
      ['confluence_cloud', 'http://fabrikam.atlassian.net'],
      ['confluence_datacenter', 'https://fabrikam.atlassian.net/wiki'],
      ['confluence_datacenter', 'http://wiki.fabrikam.test'],
      ['confluence_datacenter', 'https://mia:secret@wiki.fabrikam.test'],
      ['confluence_datacenter', 'https://'],
      ['confluence_datacenter', 'ftp://wiki.fabrikam.test'],
    ]
    for (const [kind, address] of given) expect([address, await problem(() => baseAddressOf(kind as 'confluence_cloud', address))]).toEqual([address, 'address_invalid'])
  })

  test('the same place twice is one place, and a wrong one is named by its number', () => {
    expect(placesOf('sharepoint', ['https://contoso.sharepoint.com/sites/A', 'https://contoso.sharepoint.com/sites/a/SitePages/Home.aspx']).map((p) => p.ref)).toEqual(['https://contoso.sharepoint.com/sites/A'])
    try {
      placesOf('confluence_cloud', ['SHOP', 'two words'])
      throw new Error('not refused')
    } catch (err) {
      expect(err).toMatchObject({ code: 'place_invalid', detail: '1' })
    }
  })
})

test('the hosts of each kind, and no other', () => {
  const sharepoint = { places: placesOf('sharepoint', ['https://contoso.sharepoint.com/sites/a']) }
  for (const host of ['login.microsoftonline.com', 'graph.microsoft.com', 'contoso.sharepoint.com']) expect(mayCall('sharepoint', sharepoint, host)).toBe(true)
  for (const host of ['fabrikam.sharepoint.com', 'evil.test', 'graph.microsoft.com.evil.test', 'api.atlassian.com']) expect(mayCall('sharepoint', sharepoint, host)).toBe(false)
  const cloud = { address: 'https://fabrikam.atlassian.net/wiki', places: [] }
  for (const host of ['fabrikam.atlassian.net', 'api.atlassian.com', 'api.media.atlassian.com']) expect(mayCall('confluence_cloud', cloud, host)).toBe(true)
  expect(mayCall('confluence_cloud', cloud, 'other.atlassian.net')).toBe(false)
  const own = { address: 'https://wiki.fabrikam.test:8443/confluence', places: [] }
  expect(mayCall('confluence_datacenter', own, 'wiki.fabrikam.test')).toBe(true)
  expect(mayCall('confluence_datacenter', own, 'api.atlassian.com')).toBe(false)
})

test('no right that is asked for lets us write', () => {
  const asked = Object.values(KNOWLEDGE_CONNECTION_RIGHTS).flat()
  expect(asked.length).toBeGreaterThan(5)
  // `vso.project` and `vso.work` are Azure DevOps' names for "read": its rights to write end in _write or _manage. Slack's `commands` puts
  // our action into the menu of a message; its rights to write end in :write. GitHub says the access after the permission, and `read_api` is GitLab's
  // The meetings of a person: Microsoft names what a right reads, `offline_access` keeps them signed in, and Zoom puts the kind of thing in front
  // `read` is Linear's; its others are `write`, `issues:create`, `comments:create` and `admin`
  for (const right of asked) expect(right).toMatch(/^read$|^read:|^[a-z_]+:read$|^Sites\.Selected$|\/auth\/drive\.readonly$|^Read content$|^vso\.(project|work)$|^(channels|groups):history$|^users:read\.email$|^commands$|^(Metadata|Issues): Read-only$|^read_api$|^Channel(Message|Member|Settings)\.Read\.Group$|^Calendars\.ReadBasic$|^OnlineMeetings\.Read$|^OnlineMeetingTranscript\.Read\.All$|^offline_access$|^(cloud_recording|meeting):read:list_(user_recordings|past_participants)$|\/auth\/(meetings\.space|calendar\.events\.owned)\.readonly$/)
})

test('the name we call with has our version and nothing that a header cannot hold', () => {
  expect(userAgentOf('1.4.0-rc.1+abc')).toBe('ISV|Nexgile|Specs/1.4.0-rc.1+abc')
  expect(userAgentOf('1 (x)\r\nevil: 1')).toBe('ISV|Nexgile|Specs/1xevil1')
  expect(userAgentOf('')).toBe('ISV|Nexgile|Specs/0')
})

// ── against the made-up document systems ─────────────────────────────────────

let graph: FakeGraph
let cloud: FakeConfluence
let own: FakeConfluence
let server: SourceServer
let net: FakeNetwork
let time = Date.parse('2026-12-22T12:00:00Z')

beforeAll(async () => {
  graph = createFakeGraph({ now: () => time })
  cloud = createFakeConfluence({ product: 'cloud', now: () => time })
  own = createFakeConfluence({ product: 'datacenter', now: () => time })
  server = await serveSources([graph, cloud, own], { now: () => time })
  net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: PUBLIC, port: server.port })
  net.route('wiki.internal.test', { addresses: ['10.0.0.5'], port: server.port })
  net.route('plain.example.test', { addresses: PUBLIC })
  graph.app({ clientId: CLIENT, secret: 'made-up-secret', permissions: ['Sites.Selected'] })
  graph.site('/sites/handbook', 'Handbook').grant(CLIENT, 'read')
  graph.site('/sites/handbook', 'Handbook').library('Documents').addFile('A.md', 'a')
  graph.site('/sites/empty', 'Empty').grant(CLIENT, 'read')
  graph.site('/sites/people', 'People').library('Documents')
  for (const wiki of [cloud, own]) {
    const reader = wiki.person('Reader', 'reader@fabrikam.test', { username: 'reader' })
    const other = wiki.person('Other', 'other@fabrikam.test')
    wiki.token('made-up-token', { account: reader, ...(wiki === cloud ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] } : {}) })
    if (wiki === cloud) wiki.token('made-up-narrow', { account: reader, scopes: ['read:user:confluence'] })
    wiki.space('SHOP', 'Shop handbook').addPage({ title: 'Orders', body: '<p>x</p>' })
    wiki.space('TEAM', 'Team notes', { readers: [{ person: other }] })
  }
})
afterAll(() => server?.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

/** Jira's are in connections-jira.test.ts, Google Drive's in connections-google.test.ts, Notion's in connections-notion.test.ts, Slack's in connections-slack.test.ts, Teams' in connections-teams.test.ts, those of the places of meetings in ../meetings/__tests__/arriving-meetings-connect.integration.ts, those of a system with an MCP server in ../__tests__/connected-systems.integration.ts, and nothing is called for a relay. */
const configs: Record<Exclude<KnowledgeConnectionKind, TrackerConnectionKind | MeetingConnectionKind | 'google_drive' | 'notion' | 'relay' | 'slack' | 'teams' | 'mcp'>, (places?: string[]) => ConnectionConfig> = {
  sharepoint: (places = ['https://fabrikam.sharepoint.com/sites/handbook']) => ({ tenant: 'fabrikam.onmicrosoft.test', clientId: CLIENT, credential: 'secret', places: placesOf('sharepoint', places) }),
  confluence_cloud: (places = ['SHOP']) => ({ address: 'https://fabrikam.atlassian.net/wiki', credential: 'token', places: placesOf('confluence_cloud', places) }),
  confluence_datacenter: (places = ['SHOP']) => ({ address: 'https://confluence.fabrikam.test', credential: 'token', places: placesOf('confluence_datacenter', places) }),
  figma: () => ({ credential: 'token', places: [] }),
}
const session = (kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential) => openSession(kind, config, credential, { version: '1.2.3', now: () => time, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } })
const checked = async (kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential) => {
  const found = await checkConnection(session(kind, config, credential))
  return { problem: found.problem, places: found.places.map((p) => [p.ref, p.name, p.access]) }
}
const SECRET = { secret: 'made-up-secret' }
const TOKEN = { token: 'made-up-token' }

describe('SharePoint', () => {
  test('signs in once, reads each site and one item of it, and names us in every call', async () => {
    const refs = ['https://fabrikam.sharepoint.com/sites/handbook', 'https://fabrikam.sharepoint.com/sites/people', 'https://fabrikam.sharepoint.com/sites/empty', 'https://fabrikam.sharepoint.com/sites/nowhere']
    expect(await checked('sharepoint', configs.sharepoint(refs), SECRET)).toEqual({ problem: null, places: [[refs[0], 'Handbook', 'read'], [refs[1], null, 'none'], [refs[2], 'Empty', 'read'], [refs[3], null, 'none']] })
    expect(server.seen.filter((r) => r.host === 'login.microsoftonline.com')).toHaveLength(1)
    expect(new Set(server.seen.map((r) => r.userAgent))).toEqual(new Set(['ISV|Nexgile|Specs/1.2.3']))
    // the only write is the one that is refused: asked for each site that can be read
    expect(server.seen.filter((r) => r.method !== 'GET' && r.host !== 'login.microsoftonline.com').map((r) => [r.method, r.path.split('/drive/')[1]!.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, '…')])).toEqual([['POST', 'root:/nexgile-check-….txt:/createUploadSession'], ['POST', 'root:/nexgile-check-….txt:/createUploadSession']])
  })

  test('no place that can be read, and none at all', async () => {
    expect((await checked('sharepoint', configs.sharepoint(['https://fabrikam.sharepoint.com/sites/people']), SECRET)).problem).toBe('places_closed')
    expect(await checked('sharepoint', configs.sharepoint([]), SECRET)).toEqual({ problem: null, places: [] })
  })

  test('each refused sign-in has its word', async () => {
    const at = (over: Partial<ConnectionConfig>) => ({ ...configs.sharepoint(), ...over })
    expect(await problem(() => checked('sharepoint', configs.sharepoint(), { secret: 'another-secret' }))).toBe('credential_refused')
    expect(await problem(() => checked('sharepoint', at({ tenant: 'nobody.test' }), SECRET))).toBe('tenant_unknown')
    expect(await problem(() => checked('sharepoint', at({ clientId: crypto.randomUUID() }), SECRET))).toBe('app_unknown')
    const expired = crypto.randomUUID()
    graph.app({ clientId: expired, secret: 'made-up-secret', secretExpiresAt: time - 1, permissions: ['Sites.Selected'] })
    expect(await problem(() => checked('sharepoint', at({ clientId: expired }), SECRET))).toBe('credential_expired')
  })

  test('a token that ends early is asked for again once; one that ends in time is renewed', async () => {
    const s = session('sharepoint', configs.sharepoint(), SECRET)
    const read = async () => (await s.request('/sites/fabrikam.sharepoint.com:/sites/handbook')).status
    expect(await read()).toBe(200)
    graph.revokeTokens()
    expect(await read()).toBe(200)
    expect(server.seen.filter((r) => r.host === 'login.microsoftonline.com')).toHaveLength(2)
    time += 3_400_000
    expect(await read()).toBe(200)
    expect(server.seen.filter((r) => r.host === 'login.microsoftonline.com')).toHaveLength(3)
    expect(await read()).toBe(200)
    expect(server.seen.filter((r) => r.host === 'login.microsoftonline.com')).toHaveLength(3)
  })

  test('waits, failures and cut connections end the check', async () => {
    const after = async (match: Parameters<SourceServer['fail']>[0], fault: Parameters<SourceServer['fail']>[1]) => {
      const undo = server.fail({ times: Number.POSITIVE_INFINITY, ...match }, fault)
      const found = await problem(() => checked('sharepoint', configs.sharepoint(), SECRET))
      undo()
      return found
    }
    expect(await after({ host: 'graph.microsoft.com' }, { kind: 'status', status: 429, retryAfter: 60 })).toBe('too_many_requests')
    expect(await after({ host: 'graph.microsoft.com' }, { kind: 'status', status: 500 })).toBe('unreachable')
    expect(await after({ host: 'graph.microsoft.com' }, { kind: 'cut' })).toBe('unreachable')
    expect(await after({ host: 'login.microsoftonline.com' }, { kind: 'status', status: 503 })).toBe('unreachable')
    expect(await after({ host: 'graph.microsoft.com' }, { kind: 'slow', ms: 4000 })).toBe('unreachable')
    // refused with a fresh token too: the app may not sign in to Graph any more
    expect(await after({ host: 'graph.microsoft.com' }, { kind: 'status', status: 401 })).toBe('credential_refused')
  })

  test('what asks for time says how long, in the words it used: 429 and 503, at the sign-in and at a call', async () => {
    const waits = async (kind: keyof typeof configs, host: string, status: number, retryAfter?: number | string) => {
      const undo = server.fail({ host, times: 1 }, { kind: 'status', status, ...(retryAfter === undefined ? {} : { retryAfter }) })
      const found = await session(kind, configs[kind](), kind === 'sharepoint' ? SECRET : TOKEN)
        .request(kind === 'sharepoint' ? '/sites/root' : '/rest/api/user/current')
        .then(() => null, (err: unknown) => err)
      undo()
      return found instanceof BusyProblem ? [found.code, found.retryAfter] : found instanceof ConnectionProblem ? found.code : found
    }
    expect(await waits('sharepoint', 'login.microsoftonline.com', 429, 60)).toEqual(['too_many_requests', '60'])
    expect(await waits('sharepoint', 'login.microsoftonline.com', 503, 7)).toEqual(['unreachable', '7'])
    expect(await waits('sharepoint', 'graph.microsoft.com', 503, 'Wed, 23 Dec 2026 07:28:00 GMT')).toEqual(['unreachable', 'Wed, 23 Dec 2026 07:28:00 GMT'])
    expect(await waits('confluence_cloud', 'fabrikam.atlassian.net', 429, 30)).toEqual(['too_many_requests', '30'])
    expect(await waits('confluence_datacenter', 'confluence.fabrikam.test', 429, 'x'.repeat(5000))).toEqual(['too_many_requests', 'x'.repeat(40)])
    expect(await waits('confluence_datacenter', 'confluence.fabrikam.test', 500)).toBe('unreachable')
  })

  test('an answer cannot send the credential to another host', async () => {
    const s = session('sharepoint', configs.sharepoint(), SECRET)
    expect(await problem(() => s.request('https://evil.test/v1.0/sites'))).toBe('address_invalid')
    expect(await problem(() => s.request('https://graph.microsoft.com.evil.test/v1.0/sites'))).toBe('address_invalid')
    expect(net.calls.filter((a) => a.includes('evil'))).toEqual([])
  })

  test('a site is asked for by its address as Microsoft documents it', () => {
    expect(sitePath('https://contoso.sharepoint.com')).toBe('/sites/contoso.sharepoint.com')
    expect(sitePath('https://contoso.sharepoint.com/sites/a%20b')).toBe('/sites/contoso.sharepoint.com:/sites/a%20b')
  })
})

describe('what is missing, and what is too much', () => {
  const rights = async (kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential) => {
    const { missingRights, excessRights, places, problem: why } = await checkConnection(session(kind, config, credential))
    return { missing: missingRights, excess: excessRights, writable: places.filter((p) => p.writable).map((p) => p.name), problem: why }
  }
  const site = (path: string) => `https://fabrikam.sharepoint.com${path}`
  const app = (permissions: string[]) => {
    const clientId = crypto.randomUUID()
    graph.app({ clientId, secret: 'made-up-secret', permissions })
    return clientId
  }
  const scoped = (name: string, scopes: string[], account = cloud.person('Scoped', `${name}@fabrikam.test`)) => {
    cloud.token(name, { account, scopes })
    return { token: name }
  }
  const all = [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] as string[]

  test('an app with exactly what is asked for: nothing', async () => {
    expect(await rights('sharepoint', configs.sharepoint(), SECRET)).toEqual({ missing: [], excess: [], writable: [], problem: null })
  })

  test('SharePoint: each permission besides ours by its name, and every site it can write to', async () => {
    // User.Read.All is asked for since SRC-7, for files of the whole company
    const clientId = app(['Sites.Selected', 'Sites.ReadWrite.All', 'User.ReadWrite.All', 'User.Read.All'])
    const config = { ...configs.sharepoint([site('/sites/handbook'), site('/sites/people')]), clientId }
    expect(await rights('sharepoint', config, SECRET)).toEqual({ missing: [], excess: ['Sites.ReadWrite.All', 'User.ReadWrite.All'], writable: ['Handbook', 'People'], problem: null })
  })

  test('SharePoint: a role that writes on one site only is found by the write that is tried, and what was allowed is cancelled without the token', async () => {
    const clientId = app(['Sites.Selected'])
    graph.site('/sites/handbook', 'Handbook').grant(clientId, 'read')
    graph.site('/sites/people', 'People').grant(clientId, 'write')
    const before = graph.site('/sites/people', 'People').library('Documents').fileIds().length
    expect(await rights('sharepoint', { ...configs.sharepoint([site('/sites/handbook'), site('/sites/people')]), clientId }, SECRET)).toEqual({ missing: [], excess: [], writable: ['People'], problem: null })
    const upload = server.seen.filter((r) => r.path.includes('uploadSession'))
    expect(upload.map((r) => [r.method, r.host, r.signIn])).toEqual([['DELETE', 'fabrikam.sharepoint.com', 'none']])
    expect(graph.site('/sites/people', 'People').library('Documents').fileIds().length).toBe(before)
  })

  test('SharePoint: without its permission no site is asked for and it is named; with a stronger one instead it works and both are named', async () => {
    const without = app([])
    graph.site('/sites/handbook', 'Handbook').grant(without, 'read')
    server.forget()
    expect(await rights('sharepoint', { ...configs.sharepoint(), clientId: without }, SECRET)).toEqual({ missing: ['Sites.Selected'], excess: [], writable: [], problem: 'rights_missing' })
    expect(server.seen.filter((r) => r.host === 'graph.microsoft.com')).toEqual([])
    expect(await rights('sharepoint', { ...configs.sharepoint(), clientId: app(['Sites.Read.All']) }, SECRET)).toEqual({ missing: ['Sites.Selected'], excess: ['Sites.Read.All'], writable: [], problem: null })
  })

  test('Confluence Cloud: every scope that is asked for is tried, and each one that is missing is named', async () => {
    for (const left of all) expect([left, await rights('confluence_cloud', configs.confluence_cloud(), scoped(`without-${left.replaceAll(/[^a-z]/g, '-')}`, all.filter((r) => r !== left)))]).toEqual([left, { missing: [left], excess: [], writable: [], problem: 'rights_missing' }])
    expect((await rights('confluence_cloud', configs.confluence_cloud(), scoped('none-at-all', ['read:user:confluence']))).missing).toEqual(all)
  })

  test('Confluence Cloud: the places are not called closed when it is the token that cannot look', async () => {
    const found = await checkConnection(session('confluence_cloud', configs.confluence_cloud(), scoped('no-spaces', all.slice(1))))
    expect(found.places.map((p) => p.access)).toEqual(['unknown'])
  })

  test('Confluence Cloud: a token that may write pages, whether its account may or not; no page is made', async () => {
    const pages = cloud.pageCount()
    for (const editor of [true, false]) {
      const account = cloud.person('Writer', `writer-${editor}@fabrikam.test`, { editor })
      expect(await rights('confluence_cloud', configs.confluence_cloud(), scoped(`writes-${editor}`, [...all, 'write:page:confluence'], account))).toEqual({ missing: [], excess: ['write:page:confluence'], writable: [], problem: null })
    }
    expect(cloud.pageCount()).toBe(pages)
  })

  test('Confluence Data Center: an account that may write in a space; no page is made', async () => {
    const pages = own.pageCount()
    own.token('writes', { account: own.person('Writer', 'writer@fabrikam.test', { editor: true }) })
    expect(await rights('confluence_datacenter', configs.confluence_datacenter(['SHOP', 'TEAM']), { token: 'writes' })).toEqual({ missing: [], excess: [], writable: ['Shop handbook'], problem: null })
    expect(await rights('confluence_datacenter', configs.confluence_datacenter(), TOKEN)).toEqual({ missing: [], excess: [], writable: [], problem: null })
    expect(own.pageCount()).toBe(pages)
  })

  describe('who may open files', () => {
    const readers = async (kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential) => {
      const { missingReaderRights, missingRights, excessRights, places, problem: why } = await checkConnection(session(kind, config, credential))
      return { missing: missingReaderRights, others: [...missingRights, ...excessRights], places: places.map((p) => p.readers), problem: why }
    }

    test('SharePoint: with full control and a certificate all; with a secret not those in a group of the site; else none', async () => {
      const { certificate, privateKey } = madeUpCertificate()
      const make = (permissions: string[], sharePointPermissions: string[] = []) => {
        const clientId = crypto.randomUUID()
        graph.app({ clientId, secret: 'made-up-secret', certificate, permissions, sharePointPermissions })
        for (const [path, name] of [['/sites/handbook', 'Handbook'], ['/sites/people', 'People']] as const) graph.site(path, name).grant(clientId, name === 'People' ? 'fullcontrol' : 'read')
        return { ...configs.sharepoint([site('/sites/handbook'), site('/sites/people'), site('/sites/nowhere')]), clientId }
      }
      const certified = (config: ConnectionConfig): [ConnectionConfig, ConnectionCredential] => [{ ...config, credential: 'certificate' }, { certificate, privateKey }]
      const every = ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All']
      expect(await readers('sharepoint', ...certified(make(every, ['Sites.Selected'])))).toEqual({ missing: [], others: [], places: ['none', 'all', undefined], problem: null })
      // SharePoint's own permission is not given
      expect((await readers('sharepoint', ...certified(make(every)))).places).toEqual(['none', 'people', undefined])
      expect((await readers('sharepoint', make(every, ['Sites.Selected']), SECRET)).places).toEqual(['none', 'people', undefined])
      expect(await readers('sharepoint', make(['Sites.Selected']), SECRET)).toEqual({ missing: ['GroupMember.ReadBasic.All', 'User.ReadBasic.All'], others: [], places: ['none', 'people', undefined], problem: null })
      // a stronger one holds the one that is asked for, and is too much
      expect(await readers('sharepoint', make(['Sites.Selected', 'Directory.Read.All']), SECRET)).toEqual({ missing: [], others: ['Directory.Read.All'], places: ['none', 'people', undefined], problem: null })
    })

    test('Confluence Cloud: each scope for it is tried and named, and none of them is missing for the copies or too much', async () => {
      const ours = [...KNOWLEDGE_READER_RIGHTS.confluence_cloud]
      expect(await readers('confluence_cloud', configs.confluence_cloud(), scoped('readers-all', [...all, ...ours]))).toEqual({ missing: [], others: [], places: ['all'], problem: null })
      for (const left of ours) expect([left, await readers('confluence_cloud', configs.confluence_cloud(), scoped(`readers-without-${left.replaceAll(/[^a-z]/g, '-')}`, [...all, ...ours.filter((r) => r !== left)]))]).toEqual([left, { missing: [left], others: [], places: ['all'], problem: null }])
    })

    test('Confluence Data Center: an administrator is told, another account is not', async () => {
      own.token('admin', { account: own.person('Admin', 'admin@fabrikam.test', { admin: true }) })
      expect(await readers('confluence_datacenter', configs.confluence_datacenter(), { token: 'admin' })).toEqual({ missing: [], others: [], places: ['all'], problem: null })
      expect(await readers('confluence_datacenter', configs.confluence_datacenter(), TOKEN)).toEqual({ missing: [], others: [], places: ['none'], problem: null })
    })
  })

  test('a token whose contents cannot be read says nothing; the write that is tried still does', async () => {
    const clientId = app(['Sites.ReadWrite.All'])
    const undo = server.fail({ host: 'login.microsoftonline.com', times: 1 }, { kind: 'status', status: 200, body: JSON.stringify({ access_token: 'opaque', expires_in: 3600 }), headers: { 'content-type': 'application/json' } })
    const s = session('sharepoint', { ...configs.sharepoint(), clientId }, SECRET)
    await s.signIn()
    expect(s.granted()).toBeNull()
    undo()
    // Graph refuses the made-up token once; the session signs in again and finds the site writable
    const found = await s.request('/sites/fabrikam.sharepoint.com:/sites/handbook')
    expect(found.status).toBe(200)
    expect(s.granted()).toEqual(['Sites.ReadWrite.All'])
  })
})

describe('the end of a credential', () => {
  const now = Date.UTC(2026, 11, 25)
  const day = (days: number) => new Date(now + days * 86_400_000).toISOString()

  test('one that passed is refused, and one later than a token of Figma lasts', () => {
    expect(endOf('figma', { token: 'made-up' }, day(90), now)?.toISOString()).toBe(day(90))
    expect(() => endOf('figma', { token: 'made-up' }, day(200), now)).toThrow(ApiError)
    expect(endOf('notion', { token: 'made-up' }, day(200), now)?.toISOString()).toBe(day(200))
    expect(() => endOf('notion', { token: 'made-up' }, day(-1), now)).toThrow('has passed')
    expect(endOf('figma', { token: 'made-up' }, null, now)).toBeNull()
  })
})

const openssl = spawnSync('openssl', ['version']).status === 0

describe.skipIf(!openssl)('a certificate instead of a secret', () => {
  let dir = ''
  let pair: { certificate: string; privateKey: string }
  const make = (name: string, args: string[]) => {
    const config = join(dir, 'openssl.cnf')
    writeFileSync(config, '[req]\ndistinguished_name=dn\n[dn]\n')
    const made = spawnSync('openssl', ['req', '-x509', '-config', config, '-nodes', '-subj', '/CN=made-up', '-days', '365', '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.crt`), ...args])
    if (made.status !== 0) throw new Error(made.stderr.toString())
    return { certificate: readFileSync(join(dir, `${name}.crt`), 'utf8'), privateKey: readFileSync(join(dir, `${name}.key`), 'utf8') }
  }
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'connection-certificate-'))
    pair = make('app', ['-newkey', 'rsa:2048'])
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('signs in with it; one that was not uploaded is refused', async () => {
    const clientId = crypto.randomUUID()
    graph.app({ clientId, certificate: pair.certificate, permissions: ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(clientId, 'read')
    const before = time
    time = Date.now()
    try {
      const config = { ...configs.sharepoint(), clientId, credential: 'certificate' as const }
      expect((await checked('sharepoint', config, pair)).places).toEqual([['https://fabrikam.sharepoint.com/sites/handbook', 'Handbook', 'read']])
      expect(await problem(() => checked('sharepoint', config, make('other', ['-newkey', 'rsa:2048'])))).toBe('certificate_unknown')
    } finally {
      time = before
    }
  })

  test('its end is read from it, and a wrong pair is told before anything is called', async () => {
    const { expiresAt } = readCertificate(pair)
    expect(Math.round((expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(365)
    const other = make('second', ['-newkey', 'rsa:2048'])
    const curve = make('curve', ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'])
    const locked = spawnSync('openssl', ['pkcs8', '-topk8', '-in', join(dir, 'app.key'), '-passout', 'pass:made-up']).stdout.toString()
    expect(await problem(() => readCertificate({ certificate: pair.certificate, privateKey: other.privateKey }))).toBe('key_mismatch')
    expect(await problem(() => readCertificate({ certificate: 'no certificate', privateKey: pair.privateKey }))).toBe('certificate_invalid')
    expect(await problem(() => readCertificate({ certificate: pair.certificate, privateKey: 'no key' }))).toBe('key_invalid')
    expect(await problem(() => readCertificate({ certificate: pair.certificate, privateKey: locked }))).toBe('key_invalid')
    expect(await problem(() => readCertificate(curve))).toBe('key_invalid')
    expect(server.requests).toBe(0)
  })
})

describe('Confluence', () => {
  test('Cloud: the token goes to the gateway only, alone or with its address; the site is asked who it is without it', async () => {
    for (const credential of [TOKEN, { ...TOKEN, email: 'reader@fabrikam.test' }]) {
      server.forget()
      expect(await checked('confluence_cloud', configs.confluence_cloud(['shop', 'TEAM']), credential)).toEqual({ problem: null, places: [['SHOP', 'Shop handbook', 'read'], ['TEAM', null, 'none']] })
      expect(server.seen.filter((r) => r.host === 'fabrikam.atlassian.net').map((r) => [r.path, r.signIn])).toEqual([['/_edge/tenant_info', 'none']])
      expect(server.seen.filter((r) => r.host === 'api.atlassian.com').every((r) => r.signIn === ('email' in credential ? 'basic' : 'bearer'))).toBe(true)
    }
  })

  test('Data Center: a personal access token at the base address', async () => {
    expect(await checked('confluence_datacenter', configs.confluence_datacenter(['SHOP', 'TEAM']), TOKEN)).toEqual({ problem: null, places: [['SHOP', 'Shop handbook', 'read'], ['TEAM', null, 'none']] })
    expect(new Set(server.seen.map((r) => r.host))).toEqual(new Set(['confluence.fabrikam.test']))
  })

  test('Data Center: a version without the list we read is told by its number, also where another program answers 400', async () => {
    own.hasScan = false
    expect(await problem(() => checked('confluence_datacenter', configs.confluence_datacenter(), TOKEN))).toBe('version_too_old')
    own.hasScan = true
    const undo = server.fail({ host: 'confluence.fabrikam.test', path: /\/content\/scan/ }, { kind: 'status', status: 400 })
    expect(await problem(() => checked('confluence_datacenter', configs.confluence_datacenter(), TOKEN))).toBe('version_too_old')
    undo()
    expect((await checked('confluence_datacenter', configs.confluence_datacenter(), TOKEN)).problem).toBeNull()
  })

  test('without a place the token is tried all the same', async () => {
    for (const kind of ['confluence_cloud', 'confluence_datacenter'] as const) {
      expect(await checked(kind, configs[kind]([]), TOKEN)).toEqual({ problem: null, places: [] })
      expect(await problem(() => checked(kind, configs[kind]([]), { token: 'another-token' }))).toBe('credential_refused')
    }
  })

  test('a token without the scopes is not a wrong token', async () => {
    expect((await checked('confluence_cloud', configs.confluence_cloud(), { token: 'made-up-narrow' })).problem).toBe('rights_missing')
  })

  test('another program at the address, a site that does not exist, an address in a private network', async () => {
    const at = (address: string) => ({ ...configs.confluence_datacenter(), address })
    const undo = server.fail({ host: 'confluence.fabrikam.test', times: 1 }, { kind: 'status', status: 200, body: '<html>Welcome</html>', headers: { 'content-type': 'text/html' } })
    expect(await problem(() => checked('confluence_datacenter', configs.confluence_datacenter(), TOKEN))).toBe('not_confluence')
    undo()
    expect(await problem(() => checked('confluence_datacenter', at('https://confluence.fabrikam.test/other'), TOKEN))).toBe('not_confluence')
    expect(await problem(() => checked('confluence_datacenter', at('https://nowhere.fabrikam.test'), TOKEN))).toBe('address_unknown')
    expect(await problem(() => checked('confluence_datacenter', at('https://plain.example.test'), TOKEN))).toBe('unreachable')
    net.calls.length = 0
    for (const address of ['https://wiki.internal.test', 'https://127.0.0.1', 'https://169.254.169.254', 'https://[::1]', 'https://10.1.2.3:8443/confluence']) expect([address, await problem(() => checked('confluence_datacenter', at(address), TOKEN))]).toEqual([address, 'address_private'])
    expect(net.calls).toEqual([])
    const moved = server.fail({ host: 'confluence.fabrikam.test' }, { kind: 'status', status: 302, headers: { location: 'https://wiki.internal.test/' } })
    expect(await problem(() => checked('confluence_datacenter', configs.confluence_datacenter(), TOKEN))).toBe('address_invalid')
    moved()
  })
})

test('a development machine sends the made-up hosts to the fake and looks every other host up', async () => {
  const rules = developmentRules(server.url)
  expect(await rules.resolve!('graph.microsoft.com')).toEqual(PUBLIC)
  expect(await rules.resolve!('localhost')).toContain('127.0.0.1')
  const s = openSession('sharepoint', configs.sharepoint(), SECRET, { version: '1', now: () => time, rules })
  expect((await checkConnection(s)).places[0]!.access).toBe('read')
})
