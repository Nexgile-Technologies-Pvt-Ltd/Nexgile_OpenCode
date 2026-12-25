/** What a person can do at the made-up Microsoft with their own account (KDL-2, #1397): sign in, agree, search and read. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createFakeGraph, type FakeGraph, type FakeLibrary, type FakePerson, type FakeSite } from './fakes/fake-graph.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const APP = 'app-people'
const BACK = 'https://studio.example.test/back'
const VERIFIER = 'made-up-verifier-that-is-longer-than-forty-three-characters'

let clock = Date.parse('2026-01-09T08:00:00Z')
let graph: FakeGraph
let site: FakeSite
let library: FakeLibrary
let mia: FakePerson
let victor: FakePerson
let guest: FakePerson
let server: SourceServer

beforeAll(async () => {
  server = await serveSources([{ answersFor: (host) => graph.answersFor(host), handle: (request) => graph.handle(request), failure: (status, request) => graph.failure(status, request) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  clock = Date.parse('2026-01-09T08:00:00Z')
  graph = createFakeGraph({ now: () => clock })
  graph.app({ clientId: APP, name: 'Studio', secret: 'made-up-secret', permissions: ['Sites.FullControl.All'], redirectUris: [BACK] })
  ;[mia, victor] = [graph.person('Mia Member', 'mia@fabrikam.test'), graph.person('Victor Viewer', 'victor@fabrikam.test')]
  guest = graph.person('Gus Guest', 'gus@elsewhere.test', { guest: true })
  site = graph.site('/sites/handbook', 'Handbook')
  library = site.library('Documents')
})

const authorizeUrl = (scope = 'offline_access Files.Read.All Sites.Read.All', more: Record<string, string> = {}) =>
  `https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/authorize?${new URLSearchParams({ client_id: APP, response_type: 'code', redirect_uri: BACK, scope, state: 'state-1', code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256', ...more })}`
async function token(fields: Record<string, string>, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const answer = await server.ask(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, { method: 'POST', headers, body: new URLSearchParams({ ...(headers.authorization ? {} : { client_id: APP, client_secret: 'made-up-secret' }), ...fields }) })
  return { status: answer.status, body: await answer.json() }
}
const codeOf = (person: FakePerson, scope?: string) => new URL(graph.asPerson.agree(authorizeUrl(scope), person)).searchParams.get('code')!
const redeem = (code: string, more: Record<string, string> = {}) => token({ grant_type: 'authorization_code', code, redirect_uri: BACK, code_verifier: VERIFIER, ...more })
const accessOf = async (person: FakePerson, scope?: string): Promise<string> => (await redeem(codeOf(person, scope))).body.access_token
async function ask(access: string, path: string, body?: object): Promise<{ status: number; headers: Headers; body: any }> {
  const answer = await server.ask(`${GRAPH}${path}`, { headers: { authorization: `Bearer ${access}` }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  return { status: answer.status, headers: answer.headers, body: answer.status === 302 ? null : await answer.json() }
}
const query = (access: string, queryString: string, more: object = {}) => ask(access, '/search/query', { requests: [{ entityTypes: ['driveItem'], query: { queryString }, ...more }] })
const namesOf = async (access: string, queryString: string): Promise<string[]> => {
  const { status, body } = await query(access, queryString)
  if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
  return (body.value[0].hitsContainers[0].hits ?? []).map((hit: any) => hit.resource.name).sort()
}

describe('a person signs in', () => {
  test('on a page that names the app, what it asks for and the people', async () => {
    const page = await server.ask(authorizeUrl())
    const text = await page.text()
    expect([page.status, page.headers.get('content-type')]).toEqual([200, 'text/html; charset=utf-8'])
    for (const word of ['Studio', 'Files.Read.All', 'Agree as Mia Member', 'Refuse as Victor Viewer']) expect(text).toContain(word)
    const agreed = await server.ask(`${authorizeUrl()}&made_up_person=mia%40fabrikam.test&made_up_answer=agree`)
    const back = new URL(agreed.headers.get('location')!)
    expect([agreed.status, back.origin + back.pathname, back.searchParams.get('state')]).toEqual([302, BACK, 'state-1'])
    expect((await redeem(back.searchParams.get('code')!)).status).toBe(200)
    const refused = await server.ask(`${authorizeUrl()}&made_up_person=mia%40fabrikam.test&made_up_answer=refuse`)
    expect(new URL(refused.headers.get('location')!).searchParams.get('error')).toBe('access_denied')
  })

  test('and an unknown app or another address to go back to stays on the page', async () => {
    const [unknown, elsewhere] = [await server.ask(authorizeUrl(undefined, { client_id: 'nobody' })), await server.ask(authorizeUrl(undefined, { redirect_uri: 'https://elsewhere.example.test/' }))]
    expect([unknown.status, elsewhere.status]).toEqual([400, 400])
    expect(await unknown.text()).toContain('AADSTS700016')
    expect(await elsewhere.text()).toContain('AADSTS50011')
  })

  test('a code holds once, only with its verifier, its address and the secret of the app, and ten minutes', async () => {
    const code = codeOf(mia)
    expect((await redeem(code, { code_verifier: 'another' })).body).toMatchObject({ error: 'invalid_grant', error_codes: [501481] })
    expect((await redeem(code, { redirect_uri: 'https://elsewhere.example.test/' })).body.error_codes).toEqual([50011])
    expect((await redeem(code, { client_secret: 'wrong' })).body.error).toBe('invalid_client')
    expect((await redeem(code)).body).toMatchObject({ token_type: 'Bearer', expires_in: 3599, scope: 'https://graph.microsoft.com/Files.Read.All https://graph.microsoft.com/Sites.Read.All' })
    expect((await redeem(code)).body.error_codes).toEqual([54005])
    const late = codeOf(mia)
    clock += 11 * 60_000
    expect((await redeem(late)).body.error_codes).toEqual([70008])
  })

  test('the app may send its secret in the header, and nothing is renewed without offline_access', async () => {
    const answer = await token({ grant_type: 'authorization_code', code: codeOf(mia, 'Sites.Read.All'), redirect_uri: BACK, code_verifier: VERIFIER }, { authorization: `Basic ${Buffer.from(`${APP}:made-up-secret`).toString('base64')}` })
    expect(answer.status).toBe(200)
    expect(answer.body.refresh_token).toBeUndefined()
  })

  test('an access ends after an hour and is renewed, until the person takes back what they agreed to', async () => {
    const first = (await redeem(codeOf(mia))).body
    clock += 3_600_000
    expect((await query(first.access_token, 'orders')).status).toBe(401)
    const second = await token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })
    expect((await query(second.body.access_token, 'orders')).status).toBe(200)
    graph.asPerson.takeBackConsent(mia, APP)
    for (const refresh_token of [first.refresh_token, second.body.refresh_token]) expect((await token({ grant_type: 'refresh_token', refresh_token })).body).toMatchObject({ error: 'invalid_grant', error_codes: [65001] })
    expect((await query(second.body.access_token, 'orders')).status).toBe(200)
  })

  test('a scope that the person did not agree to is refused, and an account that was turned off gets nothing', async () => {
    const { refresh_token } = (await redeem(codeOf(mia, 'offline_access Files.Read.All'))).body
    expect((await token({ grant_type: 'refresh_token', refresh_token, scope: 'offline_access Sites.Read.All' })).body.error_codes).toEqual([65001])
    const access = await accessOf(mia)
    mia.enabled = false
    expect((await query(access, 'orders')).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token })).body.error_codes).toEqual([50057])
  })

  test('the token of a person is none of the app: the rights of the app itself do not count', async () => {
    library.addFile('Rules.md', 'orders')
    const access = await accessOf(mia)
    expect((await ask(access, `/drives/${library.id}/items/${library.idOf('Rules.md')}`)).status).toBe(403)
    expect((await ask(access, '/sites?search=*')).status).toBe(400)
  })
})

describe('what a person finds', () => {
  test('is what they may read: as themselves, by a group, by a group of the site or as everybody', async () => {
    const team = graph.group('Service', [graph.group('Evening shift', [victor])])
    site.siteGroup('Handbook Members', [mia])
    library.addFile('For members.md', 'orders')
    for (const [name, grants] of Object.entries({ 'For Victor.md': [{ person: victor }], 'For the team.md': [{ group: team }], 'For all.md': [{ everyoneExceptExternal: true as const }], 'For nobody.md': [] })) {
      library.addFile(name, 'orders')
      library.permissions(name, grants)
    }
    expect(await namesOf(await accessOf(mia), 'orders')).toEqual(['For all.md', 'For members.md'])
    expect(await namesOf(await accessOf(victor), 'orders')).toEqual(['For Victor.md', 'For all.md', 'For the team.md'])
    expect(await namesOf(await accessOf(guest), 'orders')).toEqual([])
  })

  test('changes at once with their rights, and later when the index is late; the file itself answers at once', async () => {
    library.addFile('Rules.md', 'orders')
    library.permissions('Rules.md', [{ person: mia }])
    const access = await accessOf(mia)
    const file = `/drives/${library.id}/items/${library.idOf('Rules.md')}`
    expect((await ask(access, file)).status).toBe(200)
    graph.asPerson.index.hold()
    library.permissions('Rules.md', [])
    expect(await namesOf(access, 'orders')).toEqual(['Rules.md'])
    for (const rest of ['', '/content', '/versions', '/versions/1.0/content']) expect((await ask(access, `${file}${rest}`)).status).toBe(403)
    graph.asPerson.index.catchUp()
    expect(await namesOf(access, 'orders')).toEqual([])
  })

  test('a link for the organisation gives nothing before it was opened, and never to a guest; one for named people does', async () => {
    library.addFile('Folder/Shared.md', 'orders')
    library.permissions('Folder', [{ link: 'organization' }])
    library.addFile('Named.md', 'orders')
    library.permissions('Named.md', [{ link: 'users', people: [victor] }])
    const [asMia, asVictor, asGuest] = [await accessOf(mia), await accessOf(victor), await accessOf(guest)]
    expect(await namesOf(asMia, 'orders')).toEqual([])
    expect(await namesOf(asVictor, 'orders')).toEqual(['Named.md'])
    for (const person of [mia, guest]) graph.asPerson.openLink(person, library.id, library.idOf('Folder/Shared.md'))
    expect(await namesOf(asMia, 'orders')).toEqual(['Shared.md'])
    expect(await namesOf(asGuest, 'orders')).toEqual([])
    library.permissions('Folder', [{ link: 'anonymous' }])
    expect(await namesOf(asGuest, 'orders')).toEqual(['Shared.md'])
  })

  test('site pages stand among it and are read as a page, also with rights of their own', async () => {
    const page = site.page('Returns', { parts: [{ html: '<p>Goods come back within 30 days.</p>' }] })
    site.siteGroup('Handbook Visitors', [mia, victor])
    page.permissions([{ person: mia }])
    const [asMia, asVictor] = [await accessOf(mia), await accessOf(victor)]
    expect(await namesOf(asVictor, 'goods')).toEqual([])
    const [hit] = (await query(asMia, 'goods')).body.value[0].hitsContainers[0].hits
    expect(hit.resource).toMatchObject({ name: 'Returns.aspx', webUrl: 'https://fabrikam.sharepoint.com/sites/handbook/SitePages/Returns.aspx', parentReference: { siteId: site.id, sharepointIds: { listItemUniqueId: page.id } } })
    const address = `/sites/${site.id}/pages/${hit.resource.parentReference.sharepointIds.listItemUniqueId}/microsoft.graph.sitePage?$expand=canvasLayout`
    expect((await ask(asMia, address)).body.canvasLayout.horizontalSections[0].columns[0].webparts[0].innerHtml).toBe('<p>Goods come back within 30 days.</p>')
    expect((await ask(asVictor, address)).status).toBe(403)
    expect((await ask(await accessOf(mia, 'Files.Read.All'), address)).status).toBe(403)
  })

  test('a draft that was never published is for those who may write; of another one the published text is found', async () => {
    const policies = site.library('Policies', { drafts: true })
    policies.addFile('New.md', 'orders', { published: false })
    policies.addFile('Old.md', 'orders')
    policies.change('Old.md', 'returns')
    site.siteGroup('Handbook Members', [mia])
    site.siteGroup('Handbook Visitors', [victor])
    const [asMia, asVictor] = [await accessOf(mia), await accessOf(victor)]
    expect(await namesOf(asMia, 'orders')).toEqual(['New.md', 'Old.md'])
    expect(await namesOf(asVictor, 'orders')).toEqual(['Old.md'])
    expect(await namesOf(asMia, 'returns')).toEqual([])
  })

  test('comes in pages, the best first, and says whether there is more', async () => {
    library.fill({ files: 30, text: (i) => 'orders '.repeat(i + 1) })
    library.permissions('', [{ person: mia }])
    const access = await accessOf(mia)
    const first = (await query(access, 'orders')).body.value[0].hitsContainers[0]
    expect([first.total, first.moreResultsAvailable, first.hits.length, first.hits[0].rank, first.hits[0].resource.name]).toEqual([30, true, 25, 1, 'Rule 00030.csv'])
    const last = (await query(access, 'orders', { from: 25, size: 25 })).body.value[0].hitsContainers[0]
    expect([last.moreResultsAvailable, last.hits.length, last.hits[0].rank]).toEqual([false, 5, 26])
  })

  test('nothing is found: no list of hits at all', async () => {
    expect((await query(await accessOf(mia), 'orders')).body.value[0].hitsContainers).toEqual([{ total: 0, moreResultsAvailable: false }])
  })
})

describe('the query language', () => {
  test.each([
    ['orders returns', ['Both.md']],
    ['orders OR returns', ['Both.md', 'Orders.md', 'Returns.md']],
    ['(orders OR returns) AND path:"https://fabrikam.sharepoint.com/sites/handbook/Documents/Returns.md"', ['Returns.md']],
    ['"returns and orders"', ['Both.md']],
    ['"orders and returns"', []],
    ['ord*', ['Both.md', 'Orders.md']],
    ['ord', []],
    ['returns NOT orders', ['Returns.md']],
    ['returns isDocument=true', ['Both.md', 'Returns.md']],
    ['注文', ['注文の規則.md']],
    ['الطلبات', ['قواعد الطلبات.md']],
  ])('%s', async (text, expected) => {
    for (const [name, content] of Object.entries({ 'Orders.md': 'all about orders', 'Returns.md': 'all about returns', 'Both.md': 'returns and orders', '注文の規則.md': '高額な注文は二人が承認する', 'قواعد الطلبات.md': 'يوافق شخصان على الطلبات الكبيرة' })) library.addFile(name, content)
    library.permissions('', [{ person: mia }])
    expect(await namesOf(await accessOf(mia), text)).toEqual(expected as string[])
  })

  test('a path is the beginning of an address: a site whose name begins the same is found too', async () => {
    for (const path of ['/sites/spec', '/sites/specs', '/sites/spec/sub']) {
      const other = graph.site(path, path)
      other.library('Documents').addFile(`${path.split('/').at(-1)}.md`, 'orders')
      other.siteGroup(`${path} Members`, [mia])
    }
    expect(await namesOf(await accessOf(mia), 'orders path:"https://fabrikam.sharepoint.com/sites/spec"')).toEqual(['spec.md', 'specs.md', 'sub.md'])
  })

  test('refuses what it does not understand, and an answer that has more than one request', async () => {
    const access = await accessOf(mia)
    for (const text of ['orders AND', '(orders', 'orders)', 'author:"Mia"', '???', 'a'.repeat(4097)]) expect({ text, status: (await query(access, text)).status }).toEqual({ text, status: 400 })
    const one = { entityTypes: ['driveItem'], query: { queryString: 'orders' } }
    expect((await ask(access, '/search/query', { requests: [one, one] })).status).toBe(400)
    expect((await query(access, 'orders', { entityTypes: ['message'] })).status).toBe(400)
    expect((await query(access, 'orders', { size: 1001 })).status).toBe(400)
    expect((await query(await accessOf(mia, 'User.Read'), 'orders')).status).toBe(403)
  })

  test('an ordered failure comes instead, with its Retry-After', async () => {
    const access = await accessOf(mia)
    server.fail({ path: '/search/query' }, { kind: 'status', status: 429, retryAfter: 7 })
    const refused = await query(access, 'orders')
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '7'])
    expect((await query(access, 'orders')).status).toBe(200)
  })
})
