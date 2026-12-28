/** The fake Confluences themselves (SRC-2.2, #895), Cloud and Data Center: a test that uses them has to be able to trust them. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeConfluence, type ConfluencePerson, type ConfluenceSpace, type FakeConfluence } from './fakes/fake-confluence.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'

const SCOPES = ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map((s) => `read:${s}:confluence`)

let clock = Date.parse('2026-01-09T08:00:00Z')
let wiki: FakeConfluence
let space: ConfluenceSpace
let reader: ConfluencePerson
let server: SourceServer

beforeAll(async () => {
  server = await serveSources([{ answersFor: (h) => wiki.answersFor(h), handle: (r) => wiki.handle(r), failure: (s, r) => wiki.failure(s, r) }], { now: () => clock })
})
afterAll(() => server.stop())
afterEach(() => server.clearFaults())

type Answer = { status: number; headers: Headers; body: any }
async function ask(address: string, headers: Record<string, string>, init: RequestInit = {}): Promise<Answer> {
  const answer = await server.ask(address, { ...init, headers })
  const text = await answer.text()
  return { status: answer.status, headers: answer.headers, body: /^[[{]/.test(text) ? JSON.parse(text) : text }
}
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const basic = (email: string, token: string) => ({ authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` })
const ids = (answer: Answer) => answer.body.results.map((r: any) => String(r.id))
const cql = (query: string) => `/rest/api/content/search?cql=${encodeURIComponent(query)}`

describe('Cloud', () => {
  const gateway = () => `https://api.atlassian.com/ex/confluence/${wiki.cloudId}/wiki`
  const get = (path: string, token = 'reader', init?: RequestInit) => ask(`${gateway()}${path}`, bearer(token), init)
  async function all(path: string, between?: (page: number) => void, token = 'reader'): Promise<{ items: any[]; pages: number }> {
    const items: any[] = []
    let at: string | undefined = path
    let pages = 0
    while (at) {
      const answer: Answer = await get(at, token)
      if (answer.status !== 200) throw new Error(`${answer.status} for ${at}`)
      items.push(...answer.body.results)
      pages++
      // `next` starts with /wiki, which the gateway's address has already
      at = answer.body._links.next?.replace(/^\/wiki/, '')
      if (at) between?.(pages)
    }
    return { items, pages }
  }

  beforeEach(() => {
    wiki = createFakeConfluence({ now: () => clock })
    reader = wiki.person('Rules reader', 'reader@fabrikam.test')
    wiki.token('reader', { account: reader, scopes: SCOPES })
    space = wiki.space('RULES', 'Rules')
    server.forget()
  })

  test('a tree of six levels in one call, and every page of it in the pages of the list', async () => {
    const made = space.fill({ pages: 600, levels: 6, perPage: 3 })
    const { items, pages } = await all(`/api/v2/spaces/${space.id}/pages?limit=250`)
    expect(pages).toBe(3)
    expect(new Set(items.map((p) => p.id))).toEqual(new Set(made))
    const parentOf = new Map(items.map((p) => [p.id, p.parentId as string | null]))
    const levelOf = (id: string): number => (parentOf.get(id) ? 1 + levelOf(parentOf.get(id)!) : 1)
    const levels = made.map(levelOf)
    expect([Math.min(...levels), Math.max(...levels)]).toEqual([1, 6])
    expect(new Set(levels).size).toBe(6)
    const below = await all(`/api/v2/pages/${made[0]}/descendants?depth=5&limit=250`)
    expect(Math.max(...below.items.map((d) => d.depth))).toBe(5)
    expect(ids(await get(`/api/v2/pages/${made[0]}/descendants?depth=1`))).toHaveLength(3)
  })

  describe('sign-in', () => {
    test('a scoped token works at the gateway only, a classic one at the site only', async () => {
      wiki.token('classic', { account: reader })
      const page = space.addPage({ title: 'One' })
      const at = async (root: string, headers: Record<string, string>) => (await ask(`${root}/api/v2/pages/${page}`, headers)).status
      expect(await at(gateway(), bearer('reader'))).toBe(200)
      expect(await at(gateway(), basic(reader.email, 'reader'))).toBe(200)
      expect(await at(wiki.address, basic(reader.email, 'reader'))).toBe(401)
      expect(await at(wiki.address, basic(reader.email, 'classic'))).toBe(200)
      expect(await at(gateway(), basic(reader.email, 'classic'))).toBe(401)
      expect(await at(wiki.address, basic('another@fabrikam.test', 'classic'))).toBe(401)
      expect(await at(wiki.address, bearer('classic'))).toBe(401)
      expect(await at(gateway(), {})).toBe(401)
      expect((await ask(new URL('/_edge/tenant_info', wiki.address).href, {})).body).toEqual({ cloudId: wiki.cloudId })
      expect(await at('https://api.atlassian.com/ex/confluence/another/wiki', bearer('reader'))).toBe(404)
    })

    test('expired, revoked, and outside its scopes: 401', async () => {
      const page = space.addPage({ title: 'One' })
      wiki.token('short', { account: reader, scopes: ['read:page:confluence'], expiresAt: clock + 1_000 })
      expect((await get(`/api/v2/pages/${page}`, 'short')).status).toBe(200)
      expect((await get('/api/v2/spaces', 'short')).status).toBe(401)
      expect((await get('/api/v2/labels', 'short')).body.message).toContain('scope')
      clock += 1_000
      expect((await get(`/api/v2/pages/${page}`, 'short')).status).toBe(401)
      wiki.revoke('reader')
      expect((await get(`/api/v2/pages/${page}`)).status).toBe(401)
      // members of a group need two granular scopes, or the classic one
      const team = wiki.group('Team', [reader])
      for (const [token, scopes, status] of [['g1', ['read:group:confluence'], 401], ['g2', ['read:group:confluence', 'read:user:confluence'], 200], ['g3', ['read:confluence-groups'], 200]] as const) {
        wiki.token(token, { account: reader, scopes: [...scopes] })
        expect((await get(`/rest/api/group/${team.id}/membersByGroupId`, token)).status).toBe(status)
      }
    })

    test('writing needs the scope and a right of the account', async () => {
      const editor = wiki.person('Eddie', 'eddie@fabrikam.test', { editor: true })
      wiki.token('may', { account: editor, scopes: [...SCOPES, 'write:page:confluence', 'delete:page:confluence'] })
      wiki.token('scope-only', { account: reader, scopes: [...SCOPES, 'write:page:confluence'] })
      wiki.token('right-only', { account: editor, scopes: SCOPES })
      const page = space.addPage({ title: 'One' })
      const post = (token: string) => get('/api/v2/pages', token, { method: 'POST', body: JSON.stringify({ spaceId: space.id, title: `By ${token}`, body: { representation: 'storage', value: '<p>new</p>' } }) })
      const put = (token: string, number: number) => get(`/api/v2/pages/${page}`, token, { method: 'PUT', body: JSON.stringify({ id: page, status: 'current', title: 'One', version: { number }, body: { representation: 'storage', value: '<p>2</p>' } }) })
      expect([(await post('right-only')).status, (await put('right-only', 2)).status]).toEqual([401, 401])
      expect([(await post('scope-only')).status, (await put('scope-only', 2)).status]).toEqual([404, 404]) // the documents have no 403 here: https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-put
      expect(wiki.pageCount()).toBe(1)
      expect((await put('may', 5)).status).toBe(409)
      expect((await put('may', 2)).body.version.number).toBe(2)
      const made = await post('may')
      expect(made.body).toMatchObject({ title: 'By may', authorId: editor.accountId })
      expect((await post('may')).status).toBe(400) // the title is taken
      expect((await get(`/api/v2/pages/${made.body.id}`, 'may', { method: 'DELETE' })).status).toBe(204)
      expect((await get(`/api/v2/pages/${made.body.id}`)).body.status).toBe('trashed')
    })
  })

  describe('paging', () => {
    test('a page that goes away or comes while the list is read moves nothing', async () => {
      const made = space.fill({ pages: 10 })
      let added = ''
      const { items } = await all(`/api/v2/spaces/${space.id}/pages?limit=4`, (page) => {
        if (page !== 1) return
        wiki.remove(made[1]!)
        added = space.addPage({ title: 'New' })
      })
      expect(items.map((p) => p.id).sort()).toEqual([...made, added].sort())
    })

    test('the next page is in the answer and in Link, keeps the query, and a made-up cursor is refused', async () => {
      space.fill({ pages: 3 })
      const first = await get(`/api/v2/spaces/${space.id}/pages?limit=2&body-format=storage`)
      expect(first.body._links.next).toStartWith(`/wiki/api/v2/spaces/${space.id}/pages?`)
      expect(first.headers.get('link')).toContain(`<${first.body._links.next}>; rel="next"`)
      const second = await get(first.body._links.next.replace(/^\/wiki/, ''))
      expect(second.body.results[0].body.storage.value).toStartWith('<p>Made-up page number 3')
      expect(second.body._links.next).toBeUndefined()
      expect(second.headers.has('link')).toBe(false)
      expect((await get(`/api/v2/spaces/${space.id}/pages?cursor=x.y`)).status).toBe(400)
    })

    test('the newest first, for what changed since the last time', async () => {
      const [a, b, c] = space.fill({ pages: 3, levels: 1 })
      clock += 60_000
      wiki.change(b!, { body: '<p>changed</p>' })
      clock += 60_000
      wiki.change(a!, { title: 'Renamed' })
      const { items, pages } = await all('/api/v2/pages?sort=-modified-date&limit=2')
      expect([items.map((p) => p.id), pages]).toEqual([[a, b, c], 2])
      expect(items[0].version).toMatchObject({ number: 2, createdAt: new Date(clock).toISOString() })
    })
  })

  describe('pages', () => {
    test('text, versions, labels, place, status', async () => {
      const top = space.addPage({ title: 'Rules' })
      const id = space.addPage({ title: 'Refunds', parent: top, body: '<p>14 days</p>', labels: ['approved'] })
      wiki.change(id, { body: '<p>30 days</p>', message: 'longer' })
      expect((await get(`/api/v2/pages/${id}`)).body.body).toEqual({})
      expect((await get(`/api/v2/pages/${id}?body-format=storage&include-labels=true`)).body).toMatchObject({ parentId: top, parentType: 'page', version: { number: 2, message: 'longer' }, body: { storage: { value: '<p>30 days</p>' } }, labels: { results: [{ name: 'approved' }] } })
      expect((await get(`/api/v2/pages/${id}?version=1&body-format=storage`)).body.body.storage.value).toBe('<p>14 days</p>')
      expect((await get(`/api/v2/pages/${id}?version=9`)).status).toBe(404)

      const other = space.addPage({ title: 'Other' })
      wiki.move(id, other)
      expect((await get(`/api/v2/pages/${id}`)).body).toMatchObject({ parentId: other, version: { number: 3 } })
      expect(() => wiki.move(other, id)).toThrow()

      const draft = space.addPage({ title: 'Draft', status: 'draft' })
      expect((await get(`/api/v2/pages/${draft}`)).status).toBe(404)
      expect((await get(`/api/v2/pages/${draft}?get-draft=true`)).status).toBe(200)
      wiki.status(id, 'archived')
      wiki.status(other, 'trashed')
      const listed = async (query = '') => (await all(`/api/v2/spaces/${space.id}/pages${query}`)).items.map((p) => [p.title, p.status])
      expect(await listed()).toEqual([['Rules', 'current'], ['Refunds', 'archived']])
      expect(await listed('?status=trashed&status=draft')).toEqual([['Other', 'trashed'], ['Draft', 'draft']])
      wiki.remove(other)
      expect((await get(`/api/v2/pages/${other}`)).status).toBe(404)
    })

    test('attachments, their versions and their bytes', async () => {
      const id = space.addPage({ title: 'Refunds' })
      const file = wiki.attach(id, 'Rates 2026.pdf', 'one')
      expect(wiki.attach(id, 'Rates 2026.pdf', 'three')).toBe(file)
      wiki.attach(id, 'photo.png', new Uint8Array([1, 2, 3]))
      const listed = await get(`/api/v2/pages/${id}/attachments?mediaType=application/pdf`)
      expect(listed.body.results).toMatchObject([{ id: file, title: 'Rates 2026.pdf', fileSize: 5, version: { number: 2 } }])
      expect((await get(listed.body.results[0].downloadLink)).body).toBe('three')
      expect((await get(`/download/attachments/${id}/Rates%202026.pdf?version=1`)).body).toBe('one')
      const moved = await get(`/rest/api/content/${id}/child/attachment/${file}/download`)
      expect(moved.status).toBe(302)
      expect((await ask(moved.headers.get('location')!, {})).body).toBe('three')
      wiki.detach(id, 'Rates 2026.pdf')
      expect(ids(await get(`/api/v2/pages/${id}/attachments`))).toHaveLength(1)
      expect((await get(`/api/v2/attachments/${file}`)).status).toBe(404)
    })

    test('version 1 without the parts Atlassian removed', async () => {
      const id = space.addPage({ title: 'One' })
      expect((await get(`/rest/api/content/${id}`)).status).toBe(410)
      expect((await get('/rest/api/content')).status).toBe(410)
      expect((await get('/rest/api/space')).status).toBe(404)
      expect((await get('/rest/api/user/current')).body.accountId).toBe(reader.accountId)
    })
  })

  describe('who may read', () => {
    test('a restriction holds for the page and everything below it', async () => {
      const mia = wiki.person('Mia', 'mia@fabrikam.test')
      const [top, child, grandchild] = [0, 1, 2].reduce<string[]>((made, i) => [...made, space.addPage({ title: `Level ${i + 1}`, parent: made.at(-1) })], []) as [string, string, string]
      const open = space.addPage({ title: 'Open' })
      wiki.restrict(child, [{ person: mia }])
      const seen = async () => ids(await get(`/api/v2/spaces/${space.id}/pages`))
      expect(await seen()).toEqual([top, open])
      // not there: the same answer as for a page that never was
      expect((await get(`/api/v2/pages/${grandchild}`)).body).toEqual((await get('/api/v2/pages/1')).body)
      expect((await get(`/api/v2/pages/${grandchild}`)).status).toBe(404)
      expect((await get(`/api/v2/pages/${top}/descendants`)).body.results).toEqual([])
      expect(ids(await get(cql('space = "RULES" and type = page')))).toEqual([top, open])

      const team = wiki.group('Rules team', [reader])
      wiki.restrict(child, [{ person: mia }, { group: team }])
      expect(await seen()).toEqual([top, child, grandchild, open])
      // "direct" permissions: the page below has none of its own
      expect((await get(`/api/v2/pages/${child}/permissions`)).body.results.map((r: any) => r.principal)).toEqual([{ principalType: 'user', principalId: mia.accountId }, { principalType: 'group', principalId: team.id }])
      expect((await get(`/api/v2/pages/${grandchild}/permissions`)).body.results).toEqual([])
      expect([(await get(`/api/v2/pages/${child}/restriction-state`)).body.state, (await get(`/api/v2/pages/${grandchild}/restriction-state`)).body.state]).toEqual(['VIEW_RESTRICTED', 'OPEN'])
      // both have to let the reader in
      wiki.restrict(grandchild, [{ person: mia }])
      expect(await seen()).toEqual([top, child, open])
      wiki.restrict(child, null)
      wiki.restrict(grandchild, null)
      expect(await seen()).toHaveLength(4)
    })

    test('a space: for people, for groups, for everyone', async () => {
      const page = space.addPage({ title: 'One' })
      const roles = async () => (await get(`/api/v2/spaces/${space.id}/role-assignments`)).body.results.map((r: any) => r.principal)
      expect(await roles()).toEqual([{ principalType: 'ACCESS_CLASS', principalId: 'anonymous-users' }])
      const team = wiki.group('Team', [reader])
      wiki.spaceReaders('RULES', [{ group: team }])
      expect((await get(`/api/v2/spaces/${space.id}/permissions`)).body.results.map((r: any) => r.principal)).toEqual([{ type: 'group', id: team.id }])
      team.members.length = 0
      expect((await get(`/api/v2/pages/${page}`)).status).toBe(404)
      expect(ids(await get('/api/v2/spaces'))).toEqual([])
    })

    test('people: an address is empty when the profile hides it', async () => {
      const shy = wiki.person('Shy', 'shy@fabrikam.test', { emailShown: false })
      const team = wiki.group('Team', [reader, shy])
      expect((await get(`/rest/api/group/${team.id}/membersByGroupId`)).body.results.map((p: any) => p.email)).toEqual(['reader@fabrikam.test', ''])
      expect((await get(`/rest/api/user?accountId=${shy.accountId}`)).body).toMatchObject({ displayName: 'Shy', email: '' })
      const bulk = (accountIds: string[], token = 'reader') => get('/api/v2/users-bulk', token, { method: 'POST', body: JSON.stringify({ accountIds }) })
      expect((await bulk([shy.accountId, 'nobody', reader.accountId])).body.results.map((p: any) => [p.displayName, p.email])).toEqual([['Shy', ''], [reader.name, 'reader@fabrikam.test']])
      expect([(await bulk([])).status, (await bulk(Array.from({ length: 251 }, (_, i) => String(i)))).status]).toEqual([400, 400])
      wiki.token('no-people', { account: reader, scopes: SCOPES.filter((s) => !s.includes('user')) })
      expect((await bulk([shy.accountId], 'no-people')).status).toBe(401)
    })

    test("the organisation knows every address, for a key of its own with the scope", async () => {
      const shy = wiki.person('Shy', 'shy@fabrikam.test', { emailShown: false })
      const ask = async (path: string, key: string, body?: object) => {
        const answer = await server.ask(`https://api.atlassian.com/admin${path}`, { headers: { authorization: `Bearer ${key}` }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
        return { status: answer.status, body: (await answer.json()) as any }
      }
      const search = `/v2/orgs/${wiki.organisationId}/directories/-/users/search`
      wiki.organisationKey('org-key', { scopes: ['read:directories:admin'] })
      wiki.organisationKey('org-other', { scopes: ['read:groups:admin'] })
      wiki.organisationKey('org-old', { scopes: ['read:directories:admin'], expiresAt: clock - 1 })
      expect((await ask('/v1/orgs', 'org-key')).body.data.map((o: any) => o.id)).toEqual([wiki.organisationId])
      expect((await ask(search, 'org-key', { accountIds: [shy.accountId] })).body.data.map((p: any) => [p.accountId, p.email, p.emailVerified])).toEqual([[shy.accountId, 'shy@fabrikam.test', true]])
      const first = (await ask(search, 'org-key', { limit: 1 })).body
      expect((await ask(search, 'org-key', { limit: 1, cursor: first.links.next })).body.data[0].accountId).not.toBe(first.data[0].accountId)
      expect(await Promise.all(['org-other', 'org-old', 'reader'].map(async (key) => (await ask(search, key, {})).status))).toEqual([403, 401, 401])
      // the key opens no page
      expect((await get('/api/v2/spaces', 'org-key')).status).toBe(401)
    })
  })

  test('folders: named by the pages in them, read one by one with a scope of their own, and in no list of pages', async () => {
    const outer = space.addFolder('Rules')
    const inner = space.addFolder('Tax', { parent: outer })
    const id = space.addPage({ title: 'VAT', parent: inner })
    const board = space.addFolder('Ideas', { kind: 'whiteboard' })
    const below = space.addPage({ title: 'On the board', parent: board })
    const { items } = await all(`/api/v2/spaces/${space.id}/pages`)
    expect(items.map((p) => [p.id, p.parentId, p.parentType])).toEqual([[id, inner, 'folder'], [below, board, 'whiteboard']])
    expect((await get(`/api/v2/folders/${inner}`)).body).toMatchObject({ id: inner, title: 'Tax', type: 'folder', parentId: outer, parentType: 'folder' })
    for (const other of [id, board, '99999']) expect([other, (await get(`/api/v2/folders/${other}`)).status]).toEqual([other, 404])
    wiki.token('no-folders', { account: reader, scopes: SCOPES.filter((s) => !s.includes('folder')) })
    expect((await get(`/api/v2/folders/${inner}`, 'no-folders')).status).toBe(401)
  })

  test('search', async () => {
    const old = space.addPage({ title: 'Old rule', labels: ['approved'] })
    clock += 86_400_000
    const other = wiki.space('SALES', 'Sales').addPage({ title: 'Prices', labels: ['approved'] })
    const child = space.addPage({ title: 'New rule', parent: old })
    const today = new Date(clock).toISOString().slice(0, 10)
    const find = async (query: string) => ids(await get(cql(query)))
    expect(await find('label = "approved"')).toEqual([old, other])
    expect(await find('space in ("RULES", "SALES") and label = approved and space != SALES')).toEqual([old])
    expect(await find(`lastmodified >= "${today}"`)).toEqual([other, child])
    expect(await find('type = page order by lastmodified desc')).toEqual([other, child, old])
    expect(await find(`ancestor = ${old}`)).toEqual([child])
    expect(await find('title ~ "rule*"')).toEqual([old, child])
    expect(await find('type = blogpost')).toEqual([])
    expect((await get(cql('colour = red'))).status).toBe(400)
  })

  test('failures as Atlassian documents them', async () => {
    const id = space.addPage({ title: 'One' })
    const path = `/api/v2/pages/${id}`
    for (const status of [401, 403, 404, 410, 429, 503]) {
      server.fail({ host: 'api.atlassian.com' }, { kind: 'status', status })
      const failed = await get(path)
      expect(failed.status).toBe(status)
      if (status !== 401) expect(failed.body.errors[0].status).toBe(status)
      expect(failed.headers.has('retry-after')).toBe(status === 429 || status === 503)
      if (status === 429) expect(failed.headers.get('ratelimit-reason')).toBe('confluence-quota-global-based')
    }
    server.fail({ path: '/pages/' }, { kind: 'cut' })
    await expect(get(path)).rejects.toThrow()
    server.fail({ path: '/pages/' }, { kind: 'cut', afterBytes: 20 })
    await expect(get(path)).rejects.toThrow()
    expect((await get(path)).status).toBe(200)
  })
})

describe('Data Center', () => {
  const get = (path: string, token = 'reader', init?: RequestInit) => ask(`${wiki.address}${path}`, bearer(token), init)

  beforeEach(() => {
    wiki = createFakeConfluence({ product: 'datacenter', address: 'https://wiki.fabrikam.test/confluence', now: () => clock })
    reader = wiki.person('Rules reader', 'reader@fabrikam.test')
    wiki.token('reader', { account: reader })
    space = wiki.space('RULES', 'Rules')
  })

  test('its own address and path, a personal access token, and nothing of Cloud', async () => {
    const id = space.addPage({ title: 'One' })
    expect((await get(`/rest/api/content/${id}`)).body).toMatchObject({ id, title: 'One', space: { key: 'RULES' }, version: { number: 1 } })
    expect((await ask(`https://wiki.fabrikam.test/rest/api/content/${id}`, bearer('reader'))).status).toBe(404)
    expect((await ask(`${wiki.address}/rest/api/content/${id}`, basic(reader.email, 'reader'))).status).toBe(401)
    expect((await get(`/api/v2/pages/${id}`)).status).toBe(404)
    expect((await ask(`https://api.atlassian.com/ex/confluence/${wiki.cloudId}/wiki/api/v2/pages/${id}`, bearer('reader'))).status).toBe(502)
    wiki.token('old', { account: reader, expiresAt: clock })
    expect((await get(`/rest/api/content/${id}`, 'old')).body).toMatchObject({ statusCode: 401, reason: 'Unauthorized' })
  })

  test('paging by number: an entry that goes away while the list is read moves the others', async () => {
    const made = space.fill({ pages: 6, levels: 1 })
    const first = await get('/rest/api/content?spaceKey=RULES&limit=3')
    expect(first.body).toMatchObject({ start: 0, limit: 3, size: 3 })
    wiki.remove(made[0]!)
    const second = await get(first.body._links.next)
    // the fourth is not told: a reader has to begin again, or read with a page in common
    expect([...ids(first), ...ids(second)]).toEqual([made[0], made[1], made[2], made[4], made[5]])
    expect(second.body._links.next).toBeUndefined()
  })

  test('a scan goes on by a cursor: an entry that goes away meanwhile moves no other; before version 7.18 there is none', async () => {
    const made = space.fill({ pages: 7, levels: 1 })
    space.addPage({ title: 'Draft', status: 'draft' })
    const first = await get('/rest/api/content/scan?type=page&spaceKey=RULES&limit=3')
    expect(first.body).toMatchObject({ limit: 3, size: 3 })
    wiki.remove(made[0]!)
    const second = await get(first.body._links.next)
    const third = await get(second.body._links.next)
    expect([...ids(first), ...ids(second), ...ids(third)]).toEqual(made)
    expect(third.body._links.next).toBeUndefined()
    wiki.hasScan = false
    expect((await get('/rest/api/content/scan?type=page&spaceKey=RULES&limit=3')).status).toBe(404)
  })

  test('a page names 25 of its attached files at most, and where the others are; each is content of its own', async () => {
    const id = space.addPage({ title: 'Many files' })
    const files = Array.from({ length: 30 }, (_, i) => wiki.attach(id, `file-${i}.txt`, `${i}`))
    const inline = (await get(`/rest/api/content/${id}?expand=children.attachment`)).body.children.attachment
    expect(inline.results).toHaveLength(25)
    const rest = (await get(inline._links.next)).body
    expect([...inline.results, ...rest.results].map((a: any) => a.id).sort()).toEqual([...files].sort())
    expect((await get(`/rest/api/content/${files[3]}?expand=version`)).body).toMatchObject({ id: files[3], type: 'attachment', title: 'file-3.txt' })
    wiki.restrict(id, [{ person: wiki.person('Someone', 'someone@fabrikam.test') }])
    expect((await get(`/rest/api/content/${files[3]}`)).status).toBe(404)
  })

  test('what `expand` names, labels, attachments and restrictions', async () => {
    const top = space.addPage({ title: 'Rules' })
    const id = space.addPage({ title: 'Refunds', parent: top, body: '<p>14 days</p>', labels: ['approved'] })
    wiki.attach(id, 'rates.pdf', 'rates')
    const plain = (await get('/rest/api/content?spaceKey=RULES&title=Refunds')).body.results[0]
    expect(['body', 'ancestors', 'version', 'space'].some((k) => k in plain)).toBe(false)
    const full = (await get(`/rest/api/content/${id}?expand=body.storage,ancestors,version,metadata.labels,restrictions.read.restrictions.user,children.attachment`)).body
    expect(full).toMatchObject({ ancestors: [{ id: top }], body: { storage: { value: '<p>14 days</p>' } }, metadata: { labels: { results: [{ name: 'approved' }] } }, children: { attachment: { results: [{ title: 'rates.pdf' }] } } })
    expect((await get(full.children.attachment.results[0]._links.download)).body).toBe('rates')
    expect(full.restrictions.read.restrictions.user.results).toEqual([])

    wiki.restrict(id, [{ person: reader }])
    const restriction = (await get(`/rest/api/content/${id}/restriction/byOperation/read`)).body
    expect(restriction.restrictions.user.results[0]).toMatchObject({ username: 'reader', userKey: reader.userKey })
    // people have no address here, so matching by address needs another way
    expect(JSON.stringify(restriction)).not.toContain('@fabrikam.test')
    expect(ids(await get(cql('label = approved')))).toEqual([id])
  })

  test('groups and the permissions of a space: for an administrator only', async () => {
    const admin = wiki.person('Ada', 'ada@fabrikam.test', { admin: true })
    wiki.token('admin', { account: admin })
    const team = wiki.group('Rules team', [reader])
    wiki.spaceReaders('RULES', [{ group: team }, { person: admin }, { anonymous: true }])
    for (const path of ['/rest/api/space/RULES/permissions', '/rest/api/group/Rules%20team/member']) {
      expect((await get(path)).status).toBe(403)
      expect((await get(path, 'admin')).status).toBe(200)
    }
    expect((await get('/rest/api/space/RULES/permissions', 'admin')).body.map((r: any) => r.subject?.name ?? r.subject?.username ?? 'anonymous')).toEqual(['Rules team', 'ada', 'anonymous'])
    expect((await get('/rest/api/space/RULES/permissions/anonymous', 'admin')).body).toHaveLength(1)
    expect((await get('/rest/api/group/member?groupName=Rules%20team', 'admin')).body.results[0].username).toBe('reader')
    // the only answer with addresses is the list of active people
    expect((await get('/rest/api/admin/users/list/active')).status).toBe(403)
    expect((await get('/rest/api/admin/users/list/active', 'admin')).body.results.find((p: any) => p.username === 'reader')).toMatchObject({ userKey: reader.userKey, email: 'reader@fabrikam.test' })
  })

  test('writing needs a right of the account; failures have its own error body', async () => {
    const id = space.addPage({ title: 'One' })
    const body = JSON.stringify({ type: 'page', title: 'Two', space: { key: 'RULES' }, body: { storage: { value: '<p>2</p>', representation: 'storage' } } })
    expect((await get('/rest/api/content', 'reader', { method: 'POST', body })).status).toBe(403)
    expect((await get(`/rest/api/content/${id}`, 'reader', { method: 'DELETE' })).status).toBe(403)
    wiki.token('editor', { account: wiki.person('Eddie', 'eddie@fabrikam.test', { editor: true }) })
    expect((await get('/rest/api/content', 'editor', { method: 'POST', body })).body.title).toBe('Two')
    server.fail({ path: '/rest/api/' }, { kind: 'status', status: 429 })
    expect((await get(`/rest/api/content/${id}`)).body).toMatchObject({ statusCode: 429, reason: 'Too Many Requests' })
  })
})
