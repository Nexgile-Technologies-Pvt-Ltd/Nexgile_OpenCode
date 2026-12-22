/** JSY-5: the versions SharePoint and Confluence keep of an original, read from the fakes over HTTP as a connector reads them. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createFakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeGraph } from '../../../test/fakes/fake-graph.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { confluenceVersions, SOURCE_VERSIONS_MAX, sharePointVersions, type SourceGet } from '../connectors/versions.ts'

let clock = Date.parse('2022-01-10T08:00:00Z')
const graph = createFakeGraph({ now: () => clock })
const wiki = createFakeConfluence({ now: () => clock })
let server: SourceServer
beforeAll(async () => {
  server = await serveSources([graph, wiki], { now: () => clock })
})
afterAll(() => server.stop())

/** A connector's `get`: its API's address, its credential and the count of its calls. */
function getter(base: string, headers: Record<string, string>): { get: SourceGet; calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    get: async (path) => {
      calls.push(path)
      const answer = await server.ask(path.startsWith('https:') ? path : `${base}${path}`, { headers })
      if (!answer.ok) throw new Error(`${answer.status} ${await answer.text()}`)
      return answer.json()
    },
  }
}

test('SharePoint: every version over several pages, with its number, its moment and who made it', async () => {
  graph.app({ clientId: 'reader', secret: 'made up', permissions: ['Sites.Read.All'] })
  const library = graph.site('/sites/finance', 'Finance').library('Documents')
  const ada = graph.person('Ada Example', 'ada@example.test')
  library.addFile('Rules.docx', 'v1', { by: ada })
  for (let v = 2; v <= 250; v++) {
    clock += 3_600_000
    library.change('Rules.docx', `v${v}`, ada)
  }
  const login = await server.ask(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'reader', scope: 'https://graph.microsoft.com/.default', client_secret: 'made up' }),
  })
  const { access_token } = (await login.json()) as { access_token: string }
  const { get, calls } = getter('https://graph.microsoft.com/v1.0', { authorization: `Bearer ${access_token}` })
  const versions = await sharePointVersions(get, library.id, library.idOf('Rules.docx'))
  expect(calls).toHaveLength(2)
  expect(versions).toHaveLength(250)
  expect(versions[0]).toEqual({ label: '250.0', madeAt: new Date(clock), by: 'Ada Example' })
  expect(versions.at(-1)).toEqual({ label: '1.0', madeAt: new Date('2022-01-10T08:00:00Z'), by: 'Ada Example' })
})

test('Confluence: every version with its note, and each account looked up once', async () => {
  const reader = wiki.person('Rules reader', 'reader@fabrikam.test')
  const taro = wiki.person('山田太郎', 'taro@fabrikam.test')
  wiki.token('reader', { account: reader, scopes: ['page', 'space', 'content-details'].map((s) => `read:${s}:confluence`) })
  const space = wiki.space('RULES', 'Rules')
  const page = space.addPage({ title: 'Refunds', body: '<p>1</p>', by: taro })
  for (let v = 2; v <= 300; v++) {
    clock += 3_600_000
    wiki.change(page, { body: `<p>${v}</p>`, by: v % 2 ? taro : reader, message: v === 300 ? 'Approved by the board' : '' })
  }
  const { get, calls } = getter(`https://api.atlassian.com/ex/confluence/${wiki.cloudId}/wiki`, { authorization: 'Bearer reader' })
  const asked: string[] = []
  const versions = await confluenceVersions(get, page, async (account) => (asked.push(account), account === taro.accountId ? '山田太郎' : null))
  expect(calls.length).toBeGreaterThan(1)
  expect(versions).toHaveLength(300)
  expect(asked.toSorted()).toEqual([reader.accountId, taro.accountId].toSorted())
  expect(versions.find((v) => v.label === '300')).toEqual({ label: '300', madeAt: new Date(clock), by: null, note: 'Approved by the board' })
  expect(versions.find((v) => v.label === '1')).toMatchObject({ by: '山田太郎', note: null })
})

test('what is no version is left out, a source that names the same page again ends, and at most a thousand are read', async () => {
  const at = '2023-03-12T10:00:00Z'
  const answers = [{ value: [null, 'x', { id: '1.0' }, { id: '', lastModifiedDateTime: at }, { id: '2.0', lastModifiedDateTime: 'yesterday' }, { id: '3.0', lastModifiedDateTime: at, lastModifiedBy: { user: null, application: { displayName: 'Migration' } } }], '@odata.nextLink': 'https://x.test/again' }]
  expect(await sharePointVersions(async () => answers[0], 'd', 'i')).toEqual(Array(2).fill({ label: '3.0', madeAt: new Date(at), by: 'Migration' }))
  expect(await sharePointVersions(async () => null, 'd', 'i')).toEqual([])
  expect(await confluenceVersions(async () => ({ results: [{ number: '1', createdAt: at }, { number: 2 }, { number: 3, createdAt: at }] }), 'p', async () => 'x')).toEqual([{ label: '3', madeAt: new Date(at), by: null, note: null }])
  let page = 0
  const endless = await sharePointVersions(async () => ({ value: Array.from({ length: 200 }, (_, i) => ({ id: `${page}.${i}`, lastModifiedDateTime: at })), '@odata.nextLink': `https://x.test/${++page}` }), 'a/b', 'i')
  expect([endless.length, page]).toEqual([SOURCE_VERSIONS_MAX, 5])
})
