/**
 * The document systems of the local stack (SRC-2.2, #895): what they start with, the commands that change it over HTTP,
 * and that the server runs alone, on 127.0.0.1, without the network. The fakes have their own tests
 * (`apps/platform-api/test/fake-graph.test.ts`, `fake-confluence.test.ts`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { DEV_CONFLUENCE, DEV_SHAREPOINT, FAKE_DOCUMENTS_PORT, parseArgs, startFakeDocuments, type FakeDocuments } from '../fake-documents.ts'

const ROOT = join(import.meta.dir, '..', '..', '..')

let docs: FakeDocuments
beforeAll(async () => { docs = await startFakeDocuments({ port: 0 }) })
afterAll(() => docs.server.stop())

const own = async (path: string, body?: object, url = docs.server.url): Promise<{ status: number; body: any }> => {
  const answer = await fetch(`${url}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  return { status: answer.status, body: await answer.json() }
}
async function graph(path: string, app: { clientId: string; secret: string } = DEV_SHAREPOINT.reader): Promise<{ status: number; body: any }> {
  const signedIn = await docs.server.ask(`https://login.microsoftonline.com/${docs.graph.tenantName}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: app.clientId, client_secret: app.secret, scope: 'https://graph.microsoft.com/.default' }) })
  const { access_token: token } = (await signedIn.json()) as { access_token: string }
  const answer = await docs.server.ask(`https://graph.microsoft.com/v1.0${path}`, { headers: { authorization: `Bearer ${token}` } })
  return { status: answer.status, body: await answer.json() }
}
async function wiki(product: 'cloud' | 'datacenter', path: string, token: string = product === 'cloud' ? DEV_CONFLUENCE.cloudToken : DEV_CONFLUENCE.dataCenterToken): Promise<{ status: number; body: any }> {
  const root = product === 'cloud' ? `https://api.atlassian.com/ex/confluence/${docs.cloud.cloudId}/wiki` : docs.dataCenter.address
  const answer = await docs.server.ask(`${root}${path}`, { headers: { authorization: `Bearer ${token}` } })
  return { status: answer.status, body: await answer.json() }
}
const handbook = () => `/sites/${docs.graph.host}:/sites/handbook`

describe('what it starts with', () => {
  it('says what to enter in Nexgile, and that works', async () => {
    const { body } = await own('/_dev')
    expect(body.sharepoint).toMatchObject({ tenant: docs.graph.tenantName, site: 'https://fabrikam.sharepoint.com/sites/handbook', apps: { reader: DEV_SHAREPOINT.reader } })
    expect(Object.keys(body.commands)).toEqual(['app', 'site', 'library', 'file', 'group', 'space', 'page', 'token', 'fail'].map(c => `POST /_dev/${c}`))
    expect((await graph(handbook())).body.displayName).toBe('Handbook')
    expect((await graph(`/sites/${docs.graph.host}:/sites/people`)).status).toBe(403)
    expect((await graph(`/sites/${docs.graph.host}:/sites/people`, DEV_SHAREPOINT.wide)).status).toBe(200)
    expect((await wiki('cloud', '/api/v2/spaces')).body.results.map((s: any) => s.key)).toEqual(['SHOP'])
    expect((await wiki('datacenter', '/rest/api/space')).body.results.map((s: any) => s.key)).toEqual(['SHOP'])
    expect((await wiki('cloud', '/api/v2/labels')).body.results.map((l: any) => l.name)).toEqual(['approved'])
    // reading only
    const write = await docs.server.ask(`https://api.atlassian.com/ex/confluence/${docs.cloud.cloudId}/wiki/api/v2/pages`, { method: 'POST', headers: { authorization: `Bearer ${DEV_CONFLUENCE.cloudToken}` }, body: '{}' })
    expect(write.status).toBe(401)
  })
})

describe('commands', () => {
  it('a library of 4,000 files, and a tree of six levels, in one call each', async () => {
    const made = await own('/_dev/library', { site: '/sites/handbook', library: 'Big', files: 4_000 })
    expect(made.body).toMatchObject({ made: 4_000, files: 4_000 })
    expect((await graph(`/drives/${made.body.id}/root/delta?$top=5`)).body.value).toHaveLength(5)
    const tree = await own('/_dev/space', { product: 'cloud', space: 'TREE', pages: 40, levels: 6, perPage: 2 })
    expect(tree.body.pages).toHaveLength(40)
    expect(Math.max(...(await wiki('cloud', `/api/v2/pages/${tree.body.pages[0]}/descendants?depth=10&limit=250`)).body.results.map((d: any) => d.depth))).toBe(5)
  })

  it('a site, an app and files of its own: changed, moved, renamed, restricted, removed', async () => {
    const app = { clientId: 'e2e-app', secret: 'made-up' }
    await own('/_dev/app', { ...app, permissions: ['Sites.Selected'] })
    const { body: site } = await own('/_dev/site', { site: '/sites/mine', name: 'Mine', app: app.clientId, role: 'fullcontrol' })
    const at = { site: '/sites/mine', library: 'Documents' }
    const { body: file } = await own('/_dev/file', { ...at, path: 'A/one.md', content: 'one' })
    await own('/_dev/file', { ...at, path: 'A/one.md', content: 'three' })
    const { body: library } = await own('/_dev/library', at)
    const item = `/drives/${library.id}/items/${file.id}`
    expect((await graph(item, app)).body).toMatchObject({ name: 'one.md', size: 5 })
    await own('/_dev/group', { name: 'Readers', members: [{ person: 'member@acme.test' }] })
    expect((await own('/_dev/file', { ...at, path: 'A/one.md', grants: [{ group: 'Readers' }, { person: 'owner@acme.test', role: 'owner' }, { link: 'users', people: ['viewer@acme.test'] }] })).status).toBe(200)
    expect((await graph(`${item}/permissions`, app)).body.value.map((p: any) => p.grantedToV2?.group?.displayName ?? p.grantedToV2?.user.email ?? p.grantedToIdentitiesV2[0].user.email)).toEqual(['Readers', 'owner@acme.test', 'viewer@acme.test'])
    await own('/_dev/file', { ...at, path: 'A/one.md', moveTo: 'B' })
    await own('/_dev/file', { ...at, path: 'B/one.md', rename: 'two.md' })
    expect((await graph(item, app)).body).toMatchObject({ name: 'two.md', parentReference: { name: 'B' } })
    await own('/_dev/file', { ...at, path: 'B/two.md', remove: true })
    expect((await graph(item, app)).status).toBe(404)
    await own('/_dev/site', { site: '/sites/mine', app: app.clientId, role: null })
    expect((await graph(`/sites/${site.id}`, app)).status).toBe(403)
  })

  it('a page: added, changed, restricted, removed; a token of its own', async () => {
    for (const product of ['cloud', 'datacenter'] as const) {
      const read = async (id: string) => (product === 'cloud' ? await wiki(product, `/api/v2/pages/${id}?body-format=storage`, 'mine') : await wiki(product, `/rest/api/content/${id}?expand=body.storage`, 'mine'))
      await own('/_dev/token', { product, token: 'mine', person: 'e2e@fabrikam.test', ...(product === 'cloud' ? { scopes: ['read:page:confluence'] } : {}) })
      const { body: page } = await own('/_dev/page', { product, space: 'MINE', title: 'One', body: '<p>1</p>' })
      await own('/_dev/page', { product, id: page.id, body: '<p>2</p>', attach: { name: 'a.txt', content: 'a' }, label: 'approved' })
      expect((await read(page.id)).body.body.storage.value).toBe('<p>2</p>')
      await own('/_dev/page', { product, id: page.id, readers: ['owner@acme.test'] })
      expect((await read(page.id)).status).toBe(404)
      await own('/_dev/page', { product, id: page.id, readers: null })
      expect((await read(page.id)).status).toBe(200)
      await own('/_dev/page', { product, id: page.id, remove: true })
      expect((await read(page.id)).status).toBe(404)
      await own('/_dev/token', { product, token: 'mine', revoke: true })
      expect((await read(page.id)).status).toBe(401)
    }
  })

  it('a failure, once, and taken back; the requests are listed without a credential', async () => {
    await own('/_dev/fail', { match: { path: '/sites/' }, fault: { kind: 'status', status: 429, retryAfter: 7 } })
    expect((await graph(handbook())).status).toBe(429)
    expect((await graph(handbook())).status).toBe(200)
    await own('/_dev/fail', { match: { path: '/sites/', times: 5 }, fault: { kind: 'status', status: 503 } })
    await own('/_dev/fail', { clear: true })
    expect((await graph(handbook())).status).toBe(200)
    const { body } = await own('/_dev/requests')
    expect(body.last.at(-1)).toMatchObject({ host: 'graph.microsoft.com', signIn: 'bearer', status: 200 })
    expect(JSON.stringify(body)).not.toContain('made-up')
  })

  it('says what is wrong with a command', async () => {
    expect(await own('/_dev/nothing', {})).toMatchObject({ status: 404 })
    expect(await own('/_dev/library', {})).toMatchObject({ status: 400, body: { error: 'site is missing' } })
    expect(await own('/_dev/file', { site: '/sites/handbook', library: 'Documents', path: 'none.md', remove: true })).toMatchObject({ status: 400, body: { error: 'there is no none.md' } })
    expect(await own('/_dev/fail', { fault: { kind: 'other' } })).toMatchObject({ status: 400 })
    expect((await own('/_dev/library')).status).toBe(405)
  })
})

describe('the command', () => {
  it('reads its port', () => {
    expect(FAKE_DOCUMENTS_PORT).toBe(4140)
    expect(parseArgs([], {})).toEqual({ port: 4140 })
    expect(parseArgs([], { NEXGILE_DEV_DOCUMENTS_PORT: '4141' })).toEqual({ port: 4141 })
    expect(parseArgs(['--port', '4142'], { NEXGILE_DEV_DOCUMENTS_PORT: '4141' })).toEqual({ port: 4142 })
    expect(() => parseArgs(['--port', 'x'], {})).toThrow('not a port number')
    expect(() => parseArgs(['--host', '0.0.0.0'], {})).toThrow('unknown option --host')
  })

  it('runs alone, with every way out closed, and not on staging', async () => {
    const run = (env: Record<string, string>) => Bun.spawn([process.execPath, 'infra/dev/fake-documents.ts', '--port', '0'], { cwd: ROOT, env: { ...process.env, HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '', ...env }, stdout: 'pipe', stderr: 'pipe' })
    const refused = run({ NEXGILE_ENV: 'staging' })
    expect(await refused.exited).toBe(1)
    expect(await new Response(refused.stderr).text()).toContain('fake-documents is for development and test only')

    const alone = run({ NEXGILE_ENV: 'development' })
    try {
      let line = ''
      for await (const part of alone.stdout as unknown as AsyncIterable<Uint8Array>) {
        line += new TextDecoder().decode(part)
        if (line.includes('\n')) break
      }
      const url = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(line)![1]!
      expect((await own('/healthz', undefined, url)).body).toEqual({ ok: true })
      expect((await own('/_dev', undefined, url)).body.confluenceCloud.space).toBe('SHOP')
    } finally {
      alone.kill()
      await alone.exited
    }
  })
})
