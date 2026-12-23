/** The fake Microsoft itself (SRC-2.2, #895): a test that uses it has to be able to trust it. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, generateKeyPairSync, sign as signWith } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { madeUpCertificate, signedInWith } from './fakes/certificate.ts'
import { createFakeGraph, type FakeGraph, type FakeLibrary, type FakeSite } from './fakes/fake-graph.ts'
import { createFakeNetwork } from './fakes/fake-network.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const FULL = 'app-full'
const READER = 'app-reader'

let clock = Date.parse('2026-01-09T08:00:00Z')
let graph: FakeGraph
let site: FakeSite
let library: FakeLibrary
let server: SourceServer
const tokens = new Map<string, string>()

const login = (clientId: string, fields: Record<string, string> = {}, tenant = graph.tenantId) =>
  server.ask(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, scope: 'https://graph.microsoft.com/.default', ...(fields.client_assertion ? {} : { client_secret: `secret of ${clientId}` }), ...fields }),
  })
async function get(path: string, app = READER, init: RequestInit = {}): Promise<{ status: number; headers: Headers; body: any }> {
  if (!tokens.has(app)) tokens.set(app, ((await (await login(app)).json()) as { access_token: string }).access_token)
  const answer = await server.ask(path.startsWith('https:') ? path : `${GRAPH}${path}`, { ...init, headers: { authorization: `Bearer ${tokens.get(app)}`, ...init.headers } })
  const text = await answer.text()
  return { status: answer.status, headers: answer.headers, body: text.startsWith('{') ? JSON.parse(text) : text }
}
/** Every page of a list, from this address on; the last page's change address too. */
async function all(path: string, app = READER, between?: (page: number) => void): Promise<{ items: any[]; pages: number; deltaLink?: string }> {
  const items: any[] = []
  let at: string | undefined = path
  let pages = 0
  let deltaLink: string | undefined
  while (at) {
    const { status, body } = await get(at, app)
    if (status !== 200) throw new Error(`${status} for ${at}`)
    items.push(...body.value)
    pages++
    deltaLink = body['@odata.deltaLink']
    at = body['@odata.nextLink']
    if (at) between?.(pages)
  }
  return { items, pages, deltaLink }
}
const names = (items: any[]) => items.map((i) => i.name ?? `gone ${i.id}`)

beforeAll(async () => {
  // one server for the file: each test has a fake of its own behind it
  server = await serveSources([{ answersFor: (h) => graph.answersFor(h), handle: (r) => graph.handle(r), failure: (s, r) => graph.failure(s, r) }], { now: () => clock })
})
afterAll(() => server.stop())
beforeEach(() => {
  graph = createFakeGraph({ now: () => clock })
  site = graph.site('/sites/finance', 'Finance')
  library = site.library('Documents')
  for (const [clientId, role] of [[FULL, 'fullcontrol'], [READER, 'read']] as const) {
    graph.app({ clientId, secret: `secret of ${clientId}`, permissions: ['Sites.Selected'] })
    site.grant(clientId, role)
  }
  tokens.clear()
  server.forget()
})
afterEach(() => server.clearFaults())

describe('what a test can make in one call', () => {
  test('a library of 4,000 files, each once in the pages of the list of changes', async () => {
    const started = performance.now()
    const ids = library.fill({ files: 4_000, among: [{ files: 90, type: 'heic' }, { files: 30, size: 60_000_000 }] })
    expect(performance.now() - started).toBeLessThan(2_000)
    const { items, pages } = await all(`/drives/${library.id}/root/delta`)
    const files = items.filter((i) => i.file)
    expect(files).toHaveLength(4_000)
    expect(new Set(files.map((f) => f.id))).toEqual(new Set(ids))
    expect(pages).toBe(Math.ceil(items.length / 200))
    expect(files.filter((f) => f.name.endsWith('.heic'))).toHaveLength(90)
    expect(files.filter((f) => f.size === 60_000_000)).toHaveLength(30)
    // a folder comes before what is in it, so that a reader of the list always knows the parent
    const seen = new Set<string>()
    for (const i of items) {
      if (i.parentReference.id) expect(seen.has(i.parentReference.id)).toBe(true)
      seen.add(i.id)
    }
  })

  test('the same content makes the same ids in another run', () => {
    const other = createFakeGraph({ now: () => clock })
    expect(other.site('/sites/finance', 'Finance').library('Documents').addFile('A/b.txt', 'x')).toBe(library.addFile('A/b.txt', 'x'))
  })
})

describe('sign-in', () => {
  test('a secret: good, wrong, expired; an unknown app, tenant and scope', async () => {
    const good = await login(READER)
    expect(good.status).toBe(200)
    const claims = JSON.parse(Buffer.from(((await good.json()) as any).access_token.split('.')[1], 'base64url').toString())
    expect(claims).toMatchObject({ aud: 'https://graph.microsoft.com', appid: READER, roles: ['Sites.Selected'], tid: graph.tenantId })
    expect((await login(READER, {}, graph.tenantName)).status).toBe(200)

    graph.app({ clientId: 'app-old', secret: 'secret of app-old', secretExpiresAt: clock - 1, permissions: [] })
    const refused = async (answer: Promise<Response>) => {
      const a = await answer
      const body = (await a.json()) as { error: string; error_codes: number[]; error_description: string }
      expect(body.error_description).toStartWith(`AADSTS${body.error_codes[0]}: `)
      return [a.status, body.error, body.error_codes[0]]
    }
    expect(await refused(login(READER, { client_secret: 'another' }))).toEqual([401, 'invalid_client', 7000215])
    expect(await refused(login('app-old'))).toEqual([401, 'invalid_client', 7000222])
    expect(await refused(login('nobody'))).toEqual([400, 'unauthorized_client', 700016])
    expect(await refused(login(READER, {}, 'another.test'))).toEqual([400, 'invalid_request', 90002])
    expect(await refused(login(READER, { scope: 'openid' }))).toEqual([400, 'invalid_scope', 70011])
    expect(await refused(login(READER, { grant_type: 'password' }))).toEqual([400, 'unsupported_grant_type', 70003])
  })

  test('a token: none, changed, expired, of an app that is gone', async () => {
    const path = `/sites/${site.id}`
    expect((await get(path)).status).toBe(200)
    const code = async (init: RequestInit) => {
      const a = await server.ask(`${GRAPH}${path}`, init)
      return [a.status, ((await a.json()) as any).error.code]
    }
    expect(await code({})).toEqual([401, 'InvalidAuthenticationToken'])
    expect(await code({ headers: { authorization: `Bearer ${tokens.get(READER)}x` } })).toEqual([401, 'InvalidAuthenticationToken'])
    clock += 3_600_000
    expect((await get(path)).status).toBe(401)
    clock -= 3_600_000
    graph.revokeTokens()
    expect((await get(path)).status).toBe(401)
    tokens.clear()
    expect((await get(path)).status).toBe(200)
    graph.removeApp(READER)
    expect((await get(path)).status).toBe(401)
  })

  const openssl = Bun.which('openssl')
  test.skipIf(!openssl)('a certificate: the assertion its key signed, and no other', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-graph-'))
    try {
      // the test's own configuration: a Windows openssl has none where it looks for one
      writeFileSync(join(dir, 'test.cnf'), '[req]\ndistinguished_name = dn\n[dn]\n')
      const made = Bun.spawnSync([openssl!, 'req', '-config', 'test.cnf', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '30', '-subj', '/CN=made-up'], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
      if (made.exitCode !== 0) throw new Error(made.stderr.toString())
      const certificate = readFileSync(join(dir, 'cert.pem'), 'utf8')
      const key = readFileSync(join(dir, 'key.pem'), 'utf8')
      graph.app({ clientId: 'app-cert', certificate, permissions: ['Sites.Selected'] })
      const der = Buffer.from(certificate.replace(/-----[^-]+-----|\s/g, ''), 'base64')
      const assertion = (o: { key?: string; aud?: string; iss?: string; exp?: number } = {}) => {
        const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
        const seconds = Math.floor(clock / 1000)
        const text = `${part({ alg: 'RS256', typ: 'JWT', 'x5t#S256': createHash('sha256').update(der).digest('base64url') })}.${part({ aud: o.aud ?? `https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, iss: o.iss ?? 'app-cert', sub: 'app-cert', jti: '1', nbf: seconds, exp: o.exp ?? seconds + 300 })}`
        return `${text}.${signWith('sha256', Buffer.from(text), o.key ?? key).toString('base64url')}`
      }
      const ask = async (a: string) => (await login('app-cert', { client_assertion: a, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' })).status
      expect(await ask(assertion())).toBe(200)
      expect(await ask(assertion({ key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }))).toBe(401)
      expect(await ask(assertion({ aud: 'https://another.test' }))).toBe(401)
      expect(await ask(assertion({ iss: READER }))).toBe(401)
      expect(await ask(assertion({ exp: Math.floor(clock / 1000) - 1 }))).toBe(401)
      // this app has no secret, and the reader no certificate
      expect((await login('app-cert')).status).toBe(401)
      expect((await login(READER, { client_assertion: assertion(), client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' })).status).toBe(401)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('rights', () => {
  test('Sites.Selected opens a site it was given and lists none', async () => {
    const other = graph.site('/sites/people', 'People')
    other.library('Documents').addFile('Salaries.txt', 'made up')
    expect((await get(`/sites/${graph.host}:/sites/finance`)).body.id).toBe(site.id)
    expect((await get(`/sites/${graph.host}:/sites/people`)).status).toBe(403)
    expect((await get(`/drives/${other.libraries()[0]!.id}/root/delta`)).status).toBe(403)
    expect((await get('/sites?search=*')).body.value).toEqual([])
    expect((await get(`/sites/${graph.host}:/sites/none`)).status).toBe(404)
    site.grant(READER, null)
    expect((await get(`/sites/${site.id}`)).status).toBe(403)

    graph.app({ clientId: 'app-wide', secret: 'secret of app-wide', permissions: ['Sites.Read.All'] })
    expect((await get('/sites?search=*', 'app-wide')).body.value.map((s: any) => s.displayName)).toEqual(['Finance', 'People'])
    expect((await get('/sites?search=peop', 'app-wide')).body.value).toHaveLength(1)
  })

  test('only an app that may write can write; an upload session leaves nothing', async () => {
    library.addFile('Rules.txt', 'one')
    const id = library.idOf('Rules.txt')
    const tries = (app: string) =>
      Promise.all([
        get(`/drives/${library.id}/root:/probe.txt:/createUploadSession`, app, { method: 'POST', body: '{}' }),
        get(`/drives/${library.id}/root:/new-${app}.txt:/content`, app, { method: 'PUT', body: 'new' }),
        get(`/drives/${library.id}/items/${id}`, app, { method: 'PATCH', body: JSON.stringify({ name: 'Rules.txt' }) }),
      ]).then((a) => a.map((x) => x.status))
    expect(await tries(READER)).toEqual([403, 403, 403])
    expect((await get(`/drives/${library.id}/items/${id}`, READER, { method: 'DELETE' })).status).toBe(403)
    expect(library.fileIds()).toEqual([id])
    expect(await tries(FULL)).toEqual([200, 201, 200])
    const session = await get(`/drives/${library.id}/root:/probe.txt:/createUploadSession`, FULL, { method: 'POST', body: '{}' })
    expect((await server.ask(session.body.uploadUrl, { method: 'DELETE' })).status).toBe(204)
    expect(names((await get(`/drives/${library.id}/root/children`)).body.value)).toEqual([`new-${FULL}.txt`, 'Rules.txt'])
  })

  test('permissions: all for an app with full control, none for one that reads', async () => {
    const mia = graph.person('Mia Member', 'mia@fabrikam.test')
    const guest = graph.person('Gil Guest', 'gil@guest.test', { guest: true })
    const team = graph.group('Rules team', [mia])
    library.addFile('Rules/Refunds.txt', 'one')
    library.addFile('Rules/Rates.txt', 'two')
    library.permissions('Rules', [{ group: team }, { person: guest, role: 'write' }])
    library.permissions('Rules/Rates.txt', [{ link: 'anonymous' }, { link: 'organization', type: 'edit' }, { link: 'users', people: [guest] }, { everyoneExceptExternal: true }, { unknown: { grantedToV2: { device: { id: '9' } } } }])
    const of = async (path: string, app = FULL) => (await get(`/drives/${library.id}/items/${library.idOf(path)}/permissions`, app)).body.value as any[]

    const inherited = await of('Rules/Refunds.txt')
    expect(inherited.map((p) => p.grantedToV2.group?.displayName ?? p.grantedToV2.user.displayName)).toEqual(['Rules team', 'Gil Guest'])
    expect(inherited.every((p) => p.inheritedFrom.id === library.idOf('Rules'))).toBe(true)
    expect(inherited[1].grantedToV2.siteUser.loginName).toBe('i:0#.f|membership|gil_guest.test#EXT#@fabrikam.onmicrosoft.test')
    expect((await of('Rules')).every((p) => p.inheritedFrom === undefined)).toBe(true)
    const own = await of('Rules/Rates.txt')
    expect(own.map((p) => p.link?.scope ?? p.grantedToV2.siteUser?.loginName ?? Object.keys(p.grantedToV2)[0])).toEqual(['anonymous', 'organization', 'users', `c:0-.f|rolemanager|spo-grid-all-users/${graph.tenantId}`, 'device'])
    expect(own[2].grantedToIdentitiesV2[0].user.email).toBe('gil@guest.test')
    expect(await of('Rules/Rates.txt', READER)).toEqual([])

    library.permissions('Rules/Rates.txt', null)
    expect(await of('Rules/Rates.txt')).toHaveLength(2)
    library.permissions('Rules', null)
    expect((await of('Rules/Rates.txt')).map((p) => p.grantedToV2.siteGroup.displayName)).toEqual(['Finance Owners', 'Finance Members', 'Finance Visitors'])
  })

  test('groups: in pages, people of groups in groups once, for an app that may read them', async () => {
    const people = Array.from({ length: 250 }, (_, i) => graph.person(`Person ${i}`, `person-${i}@fabrikam.test`))
    const inner = graph.group('Inner', people.slice(0, 150))
    const outer = graph.group('Outer', [inner, ...people.slice(100)])
    inner.members.push(outer) // a circle ends
    expect((await get(`/groups/${outer.id}/transitiveMembers`)).status).toBe(403)
    graph.app({ clientId: 'app-groups', secret: 'secret of app-groups', permissions: ['GroupMember.Read.All', 'User.ReadBasic.All'] })
    const members = await all(`/groups/${outer.id}/transitiveMembers/microsoft.graph.user`, 'app-groups')
    expect(members.pages).toBe(3)
    expect(new Set(members.items.map((m) => m.mail)).size).toBe(250)
    expect(members.items).toHaveLength(250)
    expect((await all(`/groups/${outer.id}/members?$top=999`, 'app-groups')).items).toHaveLength(151)
    expect((await get('/groups/none/members', 'app-groups')).status).toBe(404)
    expect((await get(`/users/${people[0]!.id}`, 'app-groups')).body.mail).toBe('person-0@fabrikam.test')

    // without a right to read people their ids are all it gets, and one person not at all
    graph.app({ clientId: 'app-ids', secret: 'secret of app-ids', permissions: ['GroupMember.ReadBasic.All'] })
    const ids = await all(`/groups/${outer.id}/transitiveMembers/microsoft.graph.user`, 'app-ids')
    expect(ids.items).toHaveLength(250)
    expect(ids.items[0]).toEqual({ '@odata.type': '#microsoft.graph.user', id: people[0]!.id, displayName: null, mail: null, userPrincipalName: null, userType: null })
    // a group in the group: its name needs `GroupMember.Read.All`
    const inGroup = (await all(`/groups/${outer.id}/members?$top=999`, 'app-ids')).items.find((m) => m['@odata.type'] === '#microsoft.graph.group')
    expect(inGroup).toMatchObject({ id: inner.id, displayName: null })
    expect((await get(`/users/${people[0]!.id}`, 'app-ids')).status).toBe(403)
  })

  test("a site's own groups: from SharePoint itself, for an app with a certificate and full control of the site", async () => {
    const mia = graph.person('Mia Member', 'mia@fabrikam.test')
    const team = graph.group('Rules team', [mia])
    const members = site.siteGroup('Finance Members', [mia, team, 'everyone-except-external'])
    expect(site.siteGroup('finance members')).toBe(members)
    expect(site.siteGroup('Auditors').id).toBe(20)
    const own = madeUpCertificate()
    const app = (clientId: string, more: { certificate?: string; sharePointPermissions?: string[] }, role: 'read' | 'fullcontrol') => {
      graph.app({ clientId, secret: `secret of ${clientId}`, permissions: ['Sites.Selected'], ...more })
      site.grant(clientId, role)
    }
    const users = async (clientId: string, fields: Record<string, string> = {}, id: number | string = members.id, scope = `https://${graph.host}/.default`) => {
      const { access_token: token } = (await (await login(clientId, { scope, ...fields })).json()) as { access_token: string }
      const answer = await server.ask(`${site.address}/_api/web/sitegroups/getbyid(${id})/users`, { headers: { authorization: `Bearer ${token}` } })
      return { status: answer.status, body: (await answer.json()) as any }
    }
    const signed = (clientId: string) => signedInWith(own, clientId, graph.tenantId, clock)

    app('app-own', { certificate: own.certificate, sharePointPermissions: ['Sites.Selected'] }, 'fullcontrol')
    const { body } = await users('app-own', signed('app-own'))
    expect(body.value.map((u: any) => [u.Title, u.PrincipalType, u.Email, u.LoginName])).toEqual([
      ['Mia Member', 1, 'mia@fabrikam.test', 'i:0#.f|membership|mia@fabrikam.test'],
      ['Rules team', 4, '', `c:0o.c|federateddirectoryclaimprovider|${team.id}`],
      ['Everyone except external users', 4, '', `c:0-.f|rolemanager|spo-grid-all-users/${graph.tenantId}`],
    ])
    expect((await users('app-own', signed('app-own'), 99)).status).toBe(404)
    // "all other options are blocked by SharePoint Online": a secret, and a token that was made for Graph
    expect(await users('app-own')).toEqual({ status: 401, body: { error_description: 'Unsupported app only token.' } })
    expect((await users('app-own', signed('app-own'), members.id, 'https://graph.microsoft.com/.default')).status).toBe(401)
    // full control in Graph alone, or a site it only reads
    app('app-graph', { certificate: own.certificate }, 'fullcontrol')
    app('app-reads', { certificate: own.certificate, sharePointPermissions: ['Sites.Selected'] }, 'read')
    for (const clientId of ['app-graph', 'app-reads']) expect([clientId, (await users(clientId, signed(clientId))).status]).toEqual([clientId, 403])
    // and SharePoint's token opens nothing of Graph
    const { access_token: token } = (await (await login('app-own', { scope: `https://${graph.host}/.default`, ...signed('app-own') })).json()) as { access_token: string }
    expect((await server.ask(`${GRAPH}/sites/${site.id}`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401)
  })
})

describe('the list of changes', () => {
  test('in the order things changed, each once, at its latest', async () => {
    library.addFile('A/one.txt', '1')
    library.addFile('A/two.txt', '2')
    const first = await all(`/drives/${library.id}/root/delta`)
    expect(names(first.items)).toEqual(['root', 'A', 'one.txt', 'two.txt'])
    expect((await all(first.deltaLink!)).items).toEqual([])

    library.change('A/two.txt', '22')
    library.addFile('A/three.txt', '3')
    library.change('A/two.txt', '222')
    library.rename('A', 'B')
    library.move('B/one.txt', 'C')
    const second = await all(first.deltaLink!)
    // a new name of a folder does not list what is in it; an item changed twice is there once, where its last change was
    expect(names(second.items)).toEqual(['three.txt', 'two.txt', 'B', 'C', 'one.txt'])
    expect(second.items[1].size).toBe(3)
    expect(second.items[4].parentReference.id).toBe(library.idOf('C'))
    // no path and no cTag in this list
    expect(second.items.some((i) => 'path' in i.parentReference || 'cTag' in i)).toBe(false)
    // the same address answers the same again
    expect(names((await all(first.deltaLink!)).items)).toEqual(names(second.items))
  })

  test('an item that changed while the list was read comes again, and one that was deleted is told as gone', async () => {
    for (let i = 0; i < 6; i++) library.addFile(`${i}.txt`, String(i))
    const removed = library.idOf('1.txt')
    const { items } = await all(`/drives/${library.id}/root/delta?$top=3`, READER, (page) => {
      if (page !== 1) return
      library.change('0.txt', 'changed')
      library.remove('1.txt')
      library.addFile('new.txt', 'new')
    })
    expect(names(items)).toEqual(['root', '0.txt', '1.txt', '2.txt', '3.txt', '4.txt', '5.txt', '0.txt', `gone ${removed}`, 'new.txt'])
    expect(items.find((i) => i.deleted)).toMatchObject({ id: removed, deleted: { state: 'deleted' } })
    // a first reading does not tell of what was deleted before it began
    expect((await all(`/drives/${library.id}/root/delta`)).items.some((i) => i.deleted)).toBe(false)
  })

  test('a deleted folder: it and everything in it', async () => {
    library.addFile('A/B/one.txt', '1')
    library.addFile('A/two.txt', '2')
    const ids = ['A', 'A/B', 'A/B/one.txt', 'A/two.txt'].map((p) => library.idOf(p))
    const { deltaLink } = await all(`/drives/${library.id}/root/delta`)
    library.remove('A')
    const gone = await all(deltaLink!)
    expect(gone.items.every((i) => i.deleted)).toBe(true)
    expect(new Set(gone.items.map((i) => i.id))).toEqual(new Set(ids))
    expect((await get(`/drives/${library.id}/items/${ids[2]}`)).status).toBe(404)
    // the name is free again
    library.addFile('A/B/one.txt', 'again')
    expect(names((await all(deltaLink!)).items).slice(-3)).toEqual(['A', 'B', 'one.txt'])
  })

  test('of one folder: only what is in it', async () => {
    library.addFile('In/one.txt', '1')
    library.addFile('Out/two.txt', '2')
    const first = await all(`/drives/${library.id}/items/${library.idOf('In')}/delta`)
    expect(names(first.items)).toEqual(['In', 'one.txt'])
    library.change('Out/two.txt', 'x')
    expect((await all(first.deltaLink!)).items).toEqual([])
    library.move('Out/two.txt', 'In')
    expect(names((await all(first.deltaLink!)).items)).toEqual(['two.txt'])
  })

  test('`token=latest`: a marker without a list', async () => {
    library.addFile('one.txt', '1')
    const latest = await get(`/drives/${library.id}/root/delta?token=latest`)
    expect(latest.body.value).toEqual([])
    library.addFile('two.txt', '2')
    expect(names((await all(latest.body['@odata.deltaLink'])).items)).toEqual(['two.txt'])
  })

  test('an expired marker: 410, one of the two codes, and where to start again', async () => {
    library.addFile('one.txt', '1')
    const { deltaLink } = await all(`/drives/${library.id}/root/delta?$select=id,name`)
    for (const code of ['resyncChangesApplyDifferences', 'resyncChangesUploadDifferences'] as const) {
      library.expireMarkers(code)
      const gone = await get(deltaLink!)
      expect([gone.status, gone.body.error.code]).toEqual([410, code])
      const fresh = await all(gone.headers.get('location')!)
      expect(Object.keys(fresh.items[1]).sort()).toEqual(['id', 'name'])
      expect((await get(fresh.deltaLink!)).status).toBe(200)
    }
    // not a marker, and one of another library
    expect((await get(`/drives/${library.id}/root/delta?token=nonsense`)).status).toBe(400)
    const other = site.library('Other')
    expect((await get(`/drives/${other.id}/root/delta?token=${new URL(deltaLink!).searchParams.get('token')}`)).status).toBe(400)
  })

  test('a change of who may read: told to an app with full control that asks for it', async () => {
    library.addFile('one.txt', '1')
    const { deltaLink } = await all(`/drives/${library.id}/root/delta`)
    library.permissions('one.txt', [{ link: 'anonymous' }])
    const prefer = { headers: { prefer: 'deltashowremovedasdeleted, deltatraversepermissiongaps, deltashowsharingchanges' } }
    expect((await get(deltaLink!, FULL, prefer)).body.value).toMatchObject([{ name: 'one.txt', '@microsoft.graph.sharedChanged': 'True' }])
    expect((await get(deltaLink!, FULL)).body.value).toEqual([])
    expect((await get(deltaLink!, READER, prefer)).body.value).toEqual([])
  })
})

describe('files', () => {
  test('children in pages; a list that grows while it is read keeps its place', async () => {
    for (let i = 10; i < 20; i++) library.addFile(`F/${i}.txt`, String(i))
    const path = `/drives/${library.id}/items/${library.idOf('F')}/children`
    expect(names((await all(`${path}?$top=4`)).items)).toEqual(Array.from({ length: 10 }, (_, i) => `${i + 10}.txt`))
    expect((await all(`${path}?$top=4`)).pages).toBe(3)
    expect(names((await all(`${path}?$top=4`, READER, (page) => page === 1 && void library.addFile('F/99.txt', 'new'))).items)).toContain('99.txt')
    expect((await get(`/drives/${library.id}/root:/F/12.txt`)).body.name).toBe('12.txt')
    expect((await get(`/drives/${library.id}/root:/F/none.txt`)).status).toBe(404)
  })

  test('the bytes: behind an address that needs no sign-in and expires', async () => {
    library.addFile('Größe & Maß.txt', 'zwölf')
    const id = library.idOf('Größe & Maß.txt')
    const to = await get(`/drives/${library.id}/items/${id}/content`)
    expect(to.status).toBe(302)
    const address = to.headers.get('location')!
    expect(new URL(address).host).toBe(graph.host)
    expect(await (await server.ask(address)).text()).toBe('zwölf')
    expect(server.seen.at(-1)).toMatchObject({ signIn: 'none', status: 200 })
    expect(await (await server.ask(address, { headers: { range: 'bytes=0-1' } })).text()).toBe('zw')
    expect((await server.ask(address.replace('tempauth=', 'tempauth=x'))).status).toBe(401)
    clock += 6 * 60_000
    expect((await server.ask(address)).status).toBe(401)
  })

  test('versions: major ones, and drafts between them where a library keeps drafts', async () => {
    library.addFile('one.txt', 'a')
    library.change('one.txt', 'bb')
    const versions = async (l: FakeLibrary, path: string) => (await get(`/drives/${l.id}/items/${l.idOf(path)}/versions`)).body.value.map((v: any) => v.id)
    expect(await versions(library, 'one.txt')).toEqual(['2.0', '1.0'])
    const old = await get(`/drives/${library.id}/items/${library.idOf('one.txt')}/versions/1.0/content`)
    expect(await (await server.ask(old.headers.get('location')!)).text()).toBe('a')

    const drafts = site.library('Policies', { drafts: true })
    drafts.addFile('two.txt', 'draft', { published: false })
    const level = async () => (await get(`/drives/${drafts.id}/items/${drafts.idOf('two.txt')}?$select=publication`)).body.publication
    expect(await level()).toMatchObject({ versionId: '0.1' })
    drafts.publish('two.txt')
    expect(await level()).toMatchObject({ level: 'published', versionId: '1.0' })
    drafts.change('two.txt', 'next')
    expect(await versions(drafts, 'two.txt')).toEqual(['1.1', '1.0', '0.1'])
    drafts.checkOut('two.txt', graph.person('Mia', 'mia@fabrikam.test'))
    expect((await level()).level).toBe('checkout')
  })
})

describe('ordered failures', () => {
  const path = () => `/drives/${library.id}`

  test('401, 403, 404, 410, 429 and 503, once each, with the documented error', async () => {
    const codes: Record<number, string> = { 401: 'InvalidAuthenticationToken', 403: 'accessDenied', 404: 'itemNotFound', 410: 'resyncChangesApplyDifferences', 429: 'TooManyRequests', 503: 'serviceNotAvailable' }
    for (const [status, code] of Object.entries(codes)) {
      server.fail({ path: '/root/delta' }, { kind: 'status', status: Number(status) })
      const failed = await get(`${path()}/root/delta`)
      expect([failed.status, failed.body.error.code]).toEqual([Number(status), code])
      expect(failed.headers.has('location')).toBe(status === '410')
      expect(failed.headers.has('retry-after')).toBe(status === '429' || status === '503')
      expect((await get(`${path()}/root/delta`)).status).toBe(200)
    }
  })

  test('Retry-After in seconds or as a date; after so many requests; until it is taken back', async () => {
    const date = new Date(clock + 60_000).toUTCString()
    server.fail({ path: '/drives/', skip: 1, times: 2 }, { kind: 'status', status: 429, retryAfter: 120 })
    server.fail({ path: '/drives/' }, { kind: 'status', status: 503, retryAfter: date })
    const got: Array<[number, string | null]> = []
    for (let i = 0; i < 5; i++) {
      const a = await get(path())
      got.push([a.status, a.headers.get('retry-after')])
    }
    expect(got).toEqual([[503, date], [429, '120'], [429, '120'], [200, null], [200, null]])
    const back = server.fail({ host: 'graph.microsoft.com', method: 'get', path: /^\/v1\.0\/drives/, times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 500 })
    expect((await get(path())).status).toBe(500)
    expect((await get(`/sites/${site.id}`)).status).toBe(200)
    expect((await get(path())).status).toBe(500)
    back()
    expect((await get(path())).status).toBe(200)
  })

  test('slow, and a connection that is cut before or within the answer', async () => {
    library.addFile('one.txt', 'x'.repeat(100_000))
    const address = (await get(`${path()}/items/${library.idOf('one.txt')}/content`)).headers.get('location')!
    server.fail({ path: '/drives/' }, { kind: 'slow', ms: 150 })
    const started = performance.now()
    expect((await get(path())).status).toBe(200)
    expect(performance.now() - started).toBeGreaterThan(140)
    server.fail({ path: '/drives/' }, { kind: 'slow', ms: 5_000 })
    await expect(server.ask(`${GRAPH}${path()}`, { signal: AbortSignal.timeout(50) })).rejects.toThrow()

    server.fail({ path: '/drives/' }, { kind: 'cut' })
    await expect(server.ask(`${GRAPH}${path()}`)).rejects.toThrow()
    server.fail({ host: graph.host }, { kind: 'cut', afterBytes: 1_000 })
    const cut = await server.ask(address)
    expect(cut.status).toBe(200)
    await expect(cut.arrayBuffer()).rejects.toThrow()
    expect((await (await server.ask(address)).arrayBuffer()).byteLength).toBe(100_000)
  })

  test('the sign-in fails as Microsoft documents it', async () => {
    server.fail({ host: 'login.microsoftonline.com' }, { kind: 'status', status: 401 })
    expect(((await (await login(READER)).json()) as any).error).toBe('invalid_client')
    expect((await login(READER)).status).toBe(200)
  })
})

test('what was asked is kept without a credential, and how many at a time', async () => {
  await get(`/sites/${site.id}`)
  server.forget()
  server.fail({ path: '/sites/', times: 3 }, { kind: 'slow', ms: 40 })
  await Promise.all([get(`/sites/${site.id}`), get(`/sites/${site.id}`), get(`/sites/${site.id}`)])
  expect([server.requests, server.mostAtOnce]).toEqual([3, 3])
  expect(server.seen.map((s) => [s.method, s.host, s.signIn, s.status])).toEqual(Array.from({ length: 3 }, () => ['GET', 'graph.microsoft.com', 'bearer', 200]))
  await login(READER)
  expect(JSON.stringify(server.seen)).not.toContain('secret of')
  expect(JSON.stringify(server.seen)).not.toContain(tokens.get(READER)!)
})

test('behind the fake network of the tests, under the real host names', async () => {
  const network = createFakeNetwork()
  for (const host of ['graph.microsoft.com', 'login.microsoftonline.com', graph.host]) network.route(host, { addresses: ['20.190.128.1'], port: server.port })
  const answer = await network.fetch(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: READER, scope: 'https://graph.microsoft.com/.default', client_secret: `secret of ${READER}` }) })
  expect(answer.status).toBe(200)
  expect((await server.ask('https://another.test/v1.0/sites')).status).toBe(502)
})
