/**
 * The document systems of the local stack (SRC-2.2, #895): what they start with, the commands that change it over HTTP,
 * and that the server runs alone, on 127.0.0.1, without the network. The fakes have their own tests
 * (`apps/platform-api/test/fake-graph.test.ts`, `fake-confluence.test.ts`, `fake-jira.test.ts`); the made-up Figma is
 * tested with what reads it (`apps/platform-api/src/specs/frames/__tests__/`), and so are the made-up Google,
 * Notion, Slack and Microsoft Teams (`apps/platform-api/src/knowledge/`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createECDH, createHash, createSign } from 'node:crypto'
import { join } from 'node:path'
import type { PushPayload } from '@nexgile/platform-client'
import { encryptPush, vapidAuthorization } from '../../../apps/platform-api/src/notifications/push/web-push.ts'
import { linearSignature } from '../fake-apps/linear.ts'
import { DEV_GITHUB, DEV_GITLAB, DEV_LINEAR_KEYS } from '../fake-issues.ts'
import { DEV_CONFLUENCE, DEV_CONFLUENCE_PUBLISHER, DEV_FIGMA, DEV_JIRA, DEV_LIBRARY, DEV_NOTION, DEV_PEOPLES_LIBRARY, DEV_SHAREPOINT, DEV_SLACK, DEV_TEAMS, FAKE_DOCUMENTS_PORT, parseArgs, startFakeDocuments, type FakeDocuments } from '../fake-documents.ts'
import { DEV_MEETINGS } from '../fake-meeting-places.ts'
import { DEV_SCANNERS } from '../fake-scanners.ts'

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
async function jira(product: 'cloud' | 'datacenter', path: string, body?: object, token: string = product === 'cloud' ? DEV_JIRA.cloudToken : DEV_JIRA.dataCenterToken): Promise<{ status: number; body: any }> {
  const root = product === 'cloud' ? `https://api.atlassian.com/ex/jira/${docs.jira.cloudId}/rest/api/3` : `${docs.jiraDataCenter.address}/rest/api/2`
  const answer = await docs.server.ask(`${root}${path}`, { headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  return { status: answer.status, body: await answer.json() }
}
async function figma(path: string, token: string = DEV_FIGMA.token): Promise<{ status: number; body: any }> {
  const answer = await docs.server.ask(`https://api.figma.com/v1${path}`, { headers: { 'x-figma-token': token } })
  return { status: answer.status, body: await answer.json() }
}
async function drive(path: string, query: Record<string, string>, keyFile: string): Promise<{ status: number; body: any }> {
  const key = JSON.parse(keyFile)
  const now = Math.floor(Date.now() / 1000)
  const text = [{ alg: 'RS256', typ: 'JWT' }, { iss: key.client_email, scope: 'https://www.googleapis.com/auth/drive.readonly', aud: key.token_uri, iat: now, exp: now + 600 }].map(x => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')
  const assertion = `${text}.${createSign('sha256').update(text).sign(key.private_key).toString('base64url')}`
  const signedIn = (await (await docs.server.ask(key.token_uri, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).json()) as { access_token?: string }
  const answer = await docs.server.ask(`https://www.googleapis.com/drive/v3${path}?${new URLSearchParams({ supportsAllDrives: 'true', ...query })}`, { headers: { authorization: `Bearer ${signedIn.access_token}` } })
  return { status: answer.status, body: await answer.json() }
}
/** Who may open a file of a shared drive, as the account is told: addresses and domains, in their order. */
async function readersOf(id: string, keyFile: string): Promise<string[] | number> {
  const { status, body } = await drive(`/files/${id}/permissions`, { fields: 'permissions(type,emailAddress,domain)' }, keyFile)
  return status === 200 ? body.permissions.map((p: any) => p.emailAddress ?? p.domain ?? p.type).sort() : status
}
async function notion(path: string, body?: object, token: string = DEV_NOTION.token): Promise<{ status: number; body: any }> {
  const answer = await docs.server.ask(`https://api.notion.com/v1${path}`, { headers: { authorization: `Bearer ${token}`, 'notion-version': '2026-03-11', 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  return { status: answer.status, body: await answer.json() }
}
const handbook = () => `/sites/${docs.graph.host}:/sites/handbook`

describe('what it starts with', () => {
  it('says what to enter in Nexgile, and that works', async () => {
    const { body } = await own('/_dev')
    expect(body.sharepoint).toMatchObject({ tenant: docs.graph.tenantName, site: 'https://fabrikam.sharepoint.com/sites/handbook', apps: { reader: DEV_SHAREPOINT.reader } })
    expect(Object.keys(body.commands)).toEqual(['app', 'site', 'library', 'file', 'list', 'sitepage', 'group', 'person', 'space', 'page', 'jira', 'ticket', 'webhook', 'figma', 'frame', 'drive', 'drivefile', 'google', 'notion', 'notionpage', 'policies', 'signins', 'notiontable', 'slack', 'slackchannel', 'slackmessage', 'slackaction', 'teams', 'teamschannel', 'teamsmessage', 'teamsaction', 'token', 'github', 'githubissue', 'gitlab', 'gitlabissue', 'linear', 'linearissue', 'meeting', 'meetingaccounts', 'scanner', 'scannerentry', 'scannerkey', 'weakshop', 'pushbrowser', 'pushmessages', 'pushdevice', 'notices', 'fail'].map(c => `POST /_dev/${c}`))
    expect((await graph(handbook())).body.displayName).toBe('Handbook')
    // SRC-14: a list and pages beside its libraries, one of them a draft; the pages are a list of their own (SRC-6.3)
    const { id } = (await graph(handbook())).body
    expect((await graph(`/sites/${id}/lists`)).body.value.map((l: any) => l.name)).toEqual(['Countries', 'Site Pages'])
    expect((await graph(`/sites/${id}/pages`)).body.value.map((p: any) => `${p.title}: ${p.publishingState.level}`)).toEqual(['Working from home: published', 'New colleagues: published', 'Summer party: draft'])
    expect((await graph(`/sites/${docs.graph.host}:/sites/people`)).status).toBe(403)
    expect((await graph(`/sites/${docs.graph.host}:/sites/people`, DEV_SHAREPOINT.wide)).status).toBe(200)
    expect((await wiki('cloud', '/api/v2/spaces')).body.results.map((s: any) => s.key)).toEqual(['SHOP'])
    expect((await wiki('datacenter', '/rest/api/space')).body.results.map((s: any) => s.key)).toEqual(['SHOP'])
    expect((await wiki('cloud', '/api/v2/labels')).body.results.map((l: any) => l.name)).toEqual(['approved'])
    // reading only
    const write = await docs.server.ask(`https://api.atlassian.com/ex/confluence/${docs.cloud.cloudId}/wiki/api/v2/pages`, { method: 'POST', headers: { authorization: `Bearer ${DEV_CONFLUENCE.cloudToken}` }, body: '{}' })
    expect(write.status).toBe(401)
  })

  it('an account that writes in one space, one that writes in all, and an app that writes on one site (SRC-17)', async () => {
    const { body } = await own('/_dev')
    expect(body.confluenceCloud.publisher).toMatchObject({ token: DEV_CONFLUENCE_PUBLISHER.cloudToken, space: 'SPECS' })
    expect(body.sharepoint.publishTo).toBe('https://fabrikam.sharepoint.com/sites/specs/Documents/Approved')
    const root = `https://api.atlassian.com/ex/confluence/${docs.cloud.cloudId}/wiki/api/v2`
    const spaces = Object.fromEntries((await wiki('cloud', '/api/v2/spaces', DEV_CONFLUENCE_PUBLISHER.cloudToken)).body.results.map((s: any) => [s.key, s.id]))
    expect(Object.keys(spaces).sort()).toEqual(['SHOP', 'SPECS'])
    const make = async (space: string, token: string) => (await docs.server.ask(`${root}/pages`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ spaceId: spaces[space], status: 'current', title: `Made with ${token}`, body: { representation: 'storage', value: '<p>x</p>' } }),
    })).status
    expect(await make('SPECS', DEV_CONFLUENCE_PUBLISHER.cloudToken)).toBe(200)
    expect(await make('SHOP', DEV_CONFLUENCE_PUBLISHER.cloudToken)).not.toBe(200)
    expect(await make('SHOP', DEV_CONFLUENCE_PUBLISHER.wideCloudToken)).toBe(200)
    expect((await graph(`/sites/${docs.graph.host}:/sites/specs`, DEV_SHAREPOINT.publisher)).body.displayName).toBe('Specs')
    expect((await graph(handbook(), DEV_SHAREPOINT.publisher)).status).toBe(403)
  })
})

describe('SharePoint for a person', () => {
  it('who signs in on the page finds and reads what they may, and nothing of a site that is closed to them (KDL-2)', async () => {
    const { clientId, secret } = DEV_SHAREPOINT.forPeople
    const back = 'http://127.0.0.1:4150/back'
    const accessOf = async (person: string): Promise<string> => {
      const page = `https://login.microsoftonline.com/${docs.graph.tenantName}/oauth2/v2.0`
      const asked = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: back, scope: 'offline_access Sites.Read.All', state: 's' })
      expect(await (await docs.server.ask(`${page}/authorize?${asked}`)).text()).toContain('Agree as Mia Member')
      const agreed = await docs.server.ask(`${page}/authorize?${asked}&made_up_person=${encodeURIComponent(person)}&made_up_answer=agree`)
      const code = new URL(agreed.headers.get('location')!).searchParams.get('code')!
      return ((await (await docs.server.ask(`${page}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: secret, code, redirect_uri: back }) })).json()) as { access_token: string }).access_token
    }
    const found = async (access: string, queryString: string): Promise<string[]> => {
      const answer = await docs.server.ask('https://graph.microsoft.com/v1.0/search/query', { method: 'POST', headers: { authorization: `Bearer ${access}` }, body: JSON.stringify({ requests: [{ entityTypes: ['driveItem'], query: { queryString } }] }) })
      return (((await answer.json()) as any).value[0].hitsContainers[0].hits ?? []).map((hit: any) => hit.resource.name)
    }
    const [mia, adam] = [await accessOf('member@acme.test'), await accessOf('admin@acme.test')]
    expect(await found(mia, 'returned')).toEqual(['Refunds.md'])
    expect(await found(adam, 'returned')).toEqual([])
    expect(await found(mia, 'Salaries')).toEqual([])
  })
})

describe('Figma', () => {
  const idOf = (link: string) => new URL(link).searchParams.get('node-id')!.replace('-', ':')

  it('starts with the screens of a shop, each with the link to paste, and with a picture', async () => {
    const { body } = await own('/_dev')
    expect(body.figma).toMatchObject({ token: DEV_FIGMA.token, file: 'https://www.figma.com/design/madeUpShop' })
    expect(Object.keys(body.figma.frames)).toEqual(['Pay', 'Pay, card refused', 'Pay later'])
    const id = idOf(body.figma.frames['Pay, card refused'])
    const { body: read } = await figma(`/files/${DEV_FIGMA.file}/nodes?ids=${id}`)
    expect(read.nodes[id].document).toMatchObject({ name: 'Pay, card refused', type: 'FRAME' })
    const { body: pictures } = await figma(`/images/${DEV_FIGMA.file}?ids=${id}&format=png&scale=1`)
    const picture = await docs.server.ask(pictures.images[id])
    expect(Buffer.from(await picture.arrayBuffer()).subarray(1, 4).toString()).toBe('PNG')
    expect((await figma(`/files/${DEV_FIGMA.file}/meta`, 'not a token')).status).toBe(403)
  })

  it('a file and an account of its own: a frame added, changed, moved, made ready and removed; the limit; a token that is taken back', async () => {
    await own('/_dev/token', { of: 'figma', token: 'mine', person: 'e2e@fabrikam.test' })
    expect((await own('/_dev/figma', { file: 'mine', name: 'Mine', readers: ['e2e@fabrikam.test'] })).body.address).toBe('https://www.figma.com/design/mine')
    expect((await figma('/files/mine/meta')).status).toBe(404)
    const { body: { id, link } } = await own('/_dev/frame', { file: 'mine', name: 'Basket', at: [10, 20] })
    expect(idOf(link)).toBe(id)
    const read = async () => (await figma(`/files/mine/nodes?ids=${id}`, 'mine')).body.nodes[id]?.document
    expect(await read()).toMatchObject({ name: 'Basket', absoluteBoundingBox: { x: 10, y: 20 } })
    await own('/_dev/frame', { file: 'mine', id, words: { 'Pay now': 'Order and pay' }, moveBy: [100, 0], ready: true })
    const now = await read()
    expect(now).toMatchObject({ absoluteBoundingBox: { x: 110, y: 20 }, devStatus: { type: 'READY_FOR_DEV' } })
    expect(JSON.stringify(now)).toContain('Order and pay')
    await own('/_dev/figma', { person: 'e2e@fabrikam.test', calls: 0, retryAfter: 60 })
    expect((await figma(`/files/mine/nodes?ids=${id}`, 'mine')).status).toBe(429)
    expect((await figma(`/files/${DEV_FIGMA.file}/nodes?ids=${id}`)).status).toBe(200)
    await own('/_dev/figma', { person: 'e2e@fabrikam.test', calls: null })
    await own('/_dev/frame', { file: 'mine', id, remove: true })
    expect(await read()).toBeUndefined()
    await own('/_dev/token', { of: 'figma', token: 'mine', revoke: true })
    expect((await figma('/files/mine/meta', 'mine')).status).toBe(403)
    expect((await own('/_dev/frame', { file: 'nowhere', name: 'x' })).body.error).toContain('there is no file nowhere')
  })
})

describe('Google Drive', () => {
  const filesOf = async (id: string, keyFile: string) => (await drive('/files', { corpora: 'drive', driveId: id, includeItemsFromAllDrives: 'true', q: 'trashed=false', pageSize: '1000', orderBy: 'name' }, keyFile)).body.files.map((f: any) => f.name)

  it('starts with shared drives, a key file to enter, and a Doc, a Sheet and Slides', async () => {
    const { body } = await own('/_dev')
    expect(JSON.parse(body.google.keyFile)).toMatchObject({ type: 'service_account', client_email: body.google.account })
    expect(body.google.drives).toEqual(['Shop handbook', 'Team notes', 'Finance', 'Board'])
    const { body: mine } = await drive('/drives', { fields: 'drives(id,name,capabilities(canDownload,canEdit))' }, body.google.keyFile)
    // the last one has another member
    expect(mine.drives.map((d: any) => [d.name, d.capabilities.canDownload, d.capabilities.canEdit])).toEqual([['Shop handbook', true, false], ['Team notes', true, true], ['Finance', false, false]])
    const names = await filesOf(mine.drives[0].id, body.google.keyFile)
    for (const name of ['Refunds.md', 'Suppliers', 'Prices', 'Next year', 'Salaries']) expect(names).toContain(name)
    expect(names).not.toContain('Salaries.md')
  })

  it('a drive and an account of its own: files made, changed, closed, moved and removed; a key that is taken back', async () => {
    const { body: { keyFile } } = await own('/_dev/google', { account: 'e2e' })
    const { body: { id } } = await own('/_dev/drive', { drive: 'Mine', account: 'e2e', files: 3, perFolder: 2 })
    expect(await filesOf(id, keyFile)).toEqual(['Folder 1', 'Folder 2', 'Rule 00001.md', 'Rule 00002.md', 'Rule 00003.md'])
    expect((await own('/_dev/drivefile', { drive: 'Mine', path: 'Plan', google: 'document' })).status).toBe(200)
    await own('/_dev/drivefile', { drive: 'Mine', path: 'Folder 1', limit: true })
    await own('/_dev/drivefile', { drive: 'Mine', path: 'Folder 2/Rule 00003.md', content: 'new', moveTo: '' })
    expect(await filesOf(id, keyFile)).toEqual(['Folder 1', 'Folder 2', 'Plan', 'Rule 00003.md'])
    await own('/_dev/drivefile', { drive: 'Mine', path: 'Plan', remove: true })
    expect(await filesOf(id, keyFile)).not.toContain('Plan')
    for (const wrong of [{ path: 'Nothing', rename: 'x' }, { path: 'Form', google: 'form' }]) expect((await own('/_dev/drivefile', { drive: 'Mine', ...wrong })).status).toBe(400)
    await own('/_dev/google', { api: false })
    expect((await drive('/drives', {}, keyFile)).body.error.errors[0].reason).toBe('accessNotConfigured')
    await own('/_dev/google', { api: true })
    await own('/_dev/drive', { drive: 'Mine', account: 'e2e', role: null })
    expect((await drive('/drives', {}, keyFile)).body.drives).toEqual([])
    await own('/_dev/google', { account: 'e2e', revoke: true })
    expect((await drive('/drives', {}, keyFile)).status).toBe(401)
    // the same name gets another key afterwards
    expect((await own('/_dev/google', { account: 'e2e' })).body.keyFile).not.toBe(keyFile)
  })
})

describe('who may open files of Google Drive', () => {
  it('starts with a drive that a group reads, a folder of it for two people, and a file for one more', async () => {
    const { body: { google: { account, keyFile } } } = await own('/_dev')
    const team = docs.drives.get('Team notes')!
    expect(await readersOf(team.idOf('Notes.md'), keyFile)).toEqual([account, 'shop-team@fabrikam.test'])
    expect(await readersOf(team.idOf('Contracts/Rent.md'), keyFile)).toEqual(['editor@acme.test', account, 'owner@acme.test'])
    expect(await readersOf(team.idOf('For the auditor.md'), keyFile)).toEqual([account, 'shop-team@fabrikam.test', 'viewer@acme.test'])
    // a Viewer is not told
    expect(await readersOf(docs.drives.get('Shop handbook')!.idOf('Planning/Prices'), keyFile)).toBe(403)
  })

  it('a group, a member of a drive, a file that is shared and shared no more', async () => {
    const { body: { keyFile, email } } = await own('/_dev/google', { account: 'told', groups: true })
    await own('/_dev/google', { group: 'Buyers', members: ['mia@acme.test'] })
    await own('/_dev/google', { group: 'All buyers', members: [{ group: 'Buyers' }, 'everybody'] })
    const { body: { id } } = await own('/_dev/drive', { drive: 'Told', account: 'told', role: 'writer', members: [{ group: 'All buyers' }, 'adam@acme.test'] })
    expect(await readersOf(id, keyFile)).toEqual(['adam@acme.test', 'all-buyers@fabrikam.test', email])
    await own('/_dev/drive', { drive: 'Told', leave: ['adam@acme.test'] })
    const { body: file } = await own('/_dev/drivefile', { drive: 'Told', path: 'Prices.md', content: 'x', share: ['eve@acme.test', { domain: 'fabrikam.test' }, 'anyone'] })
    expect(await readersOf(file.id, keyFile)).toEqual(['all-buyers@fabrikam.test', 'anyone', 'eve@acme.test', 'fabrikam.test', email].sort())
    await own('/_dev/drivefile', { drive: 'Told', path: 'Prices.md', unshare: ['anyone', { domain: 'fabrikam.test' }] })
    expect(await readersOf(file.id, keyFile)).toEqual(['all-buyers@fabrikam.test', 'eve@acme.test', email].sort())
    for (const [command, wrong] of [['drive', { drive: 'Told', members: [{ group: 'Nobody' }] }], ['google', { group: 'Buyers' }]] as const) expect((await own(`/_dev/${command}`, wrong)).status).toBe(400)
  })
})

describe('Notion', () => {
  const titles = async (token?: string) => (await notion('/search', { filter: { property: 'object', value: 'page' }, page_size: 100 }, token)).body.results.map((p: any) => (Object.values(p.properties) as any[]).find(v => v.type === 'title').title.map((t: any) => t.plain_text).join('')).sort()
  const textOf = async (id: string, token?: string) => (await notion(`/pages/${id}/markdown?markdown_version=v2`, undefined, token)).body.markdown

  it('starts with a handbook, its pages and a table, and with what the connection does not see', async () => {
    const { body } = await own('/_dev')
    expect(body.notion).toEqual({ ...DEV_NOTION, page: 'Shop handbook' })
    const all = await titles()
    for (const title of ['Shop handbook', 'Customer service', 'Refunds', 'Free shipping', 'Supplier 01', 'Supplier 15']) expect(all).toContain(title)
    for (const title of ['Salaries', 'Private notes']) expect(all).not.toContain(title)
  })

  it('a connection of its own: pages made, changed, moved, closed and in the trash; a table; a token that is replaced', async () => {
    const { body: { token } } = await own('/_dev/notion', { connection: 'e2e' })
    const { body: { id, address } } = await own('/_dev/notionpage', { page: 'Mine', text: 'One', share: 'e2e' })
    expect(address).toStartWith('https://app.notion.com/p/Mine-')
    await own('/_dev/notionpage', { page: 'Inside', in: 'Mine', nested: true })
    await own('/_dev/notionpage', { page: 'Closed', in: 'Mine', close: true })
    await own('/_dev/notiontable', { table: 'My table', in: 'Mine', rows: 2 })
    await own('/_dev/notiontable', { table: 'My table', add: { Name: 'Third' }, change: { row: 'My table 1', Name: 'First' } })
    expect(await titles(token)).toEqual(['First', 'Inside', 'Mine', 'My table 2', 'Third'])
    await own('/_dev/notionpage', { page: 'Mine', text: 'Two', rename: 'Ours' })
    expect(await textOf(id, token)).toStartWith('Two')
    await own('/_dev/notionpage', { page: 'Inside', trash: true })
    await own('/_dev/notionpage', { page: 'Closed', moveTo: null, share: 'e2e' })
    expect(await titles(token)).toEqual(['Closed', 'First', 'My table 2', 'Ours', 'Third'])
    await own('/_dev/notionpage', { page: 'Closed', unshare: 'e2e' })
    expect(await titles(token)).not.toContain('Closed')
    for (const [command, wrong] of [['notionpage', { page: 'x', in: 'nowhere' }], ['notionpage', { page: 'Ours', share: 'nobody' }], ['notiontable', { table: 'My table', change: { row: 'nothing' } }], ['notion', {}]] as const) expect((await own(`/_dev/${command}`, wrong)).status).toBe(400)
    const { body: { token: other } } = await own('/_dev/notion', { connection: 'e2e', refresh: true })
    expect([(await notion('/users/me', undefined, token)).status, (await notion('/users/me', undefined, other)).status]).toEqual([401, 200])
    // a person's token says whose it is
    expect((await notion('/users/me', undefined, (await own('/_dev/notion', { person: 'Mia Member' })).body.token)).body.bot.owner.type).toBe('user')
  })
})

describe('the library of policies, over MCP', () => {
  const ask = async (token: string, method: string, params: object = {}) => {
    const answer = await fetch(`${docs.server.url}${DEV_LIBRARY.path}`, {
      method: 'POST',
      headers: { 'x-fake-host': DEV_LIBRARY.host, 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    return { status: answer.status, text: await answer.text() }
  }

  it('says what to enter in Nexgile, answers with that token alone, and shows what was asked', async () => {
    const { body } = await own('/_dev')
    expect(body.library).toMatchObject({ address: `https://${DEV_LIBRARY.host}${DEV_LIBRARY.path}`, token: DEV_LIBRARY.token })
    expect((await ask('made-up-other', 'tools/list')).status).toBe(401)
    const listed = await ask(DEV_LIBRARY.token, 'tools/list')
    expect([listed.status, listed.text.includes('Search policies'), listed.text.includes('Change a policy')]).toEqual([200, true, true])
    await own('/_dev/policies', { token: 'made-up-second', policy: { id: 'POL-99', title: 'Bicycles', text: 'A bicycle is locked.' } })
    expect((await ask('made-up-second', 'tools/call', { name: 'search', arguments: { query: 'bicycle' } })).text).toContain('POL-99 Bicycles')
    expect((await own('/_dev/policies', { revoke: 'made-up-second', tools: ['search'] })).body).toMatchObject({ tools: ['search'], calls: [{ tool: 'search', arguments: { query: 'bicycle' }, token: 'made-up-second' }] })
    expect((await ask('made-up-second', 'tools/list')).status).toBe(401)
    expect((await ask(DEV_LIBRARY.token, 'tools/list')).text).not.toContain('Change a policy')
  })
})

describe('the library where each person signs in', () => {
  const at = (host: string, path: string, init: RequestInit = {}) => fetch(`${docs.server.url}${path}`, { ...init, headers: { 'x-fake-host': host, ...(init.headers as Record<string, string>) }, redirect: 'manual' })

  it('shows a page to choose who one is, sends the browser back, and each person finds their own policies', async () => {
    const { host, signInHost, path } = DEV_PEOPLES_LIBRARY
    expect((await own('/_dev')).body.peoplesLibrary).toMatchObject({ address: `https://${host}${path}` })
    const refused = await at(host, path, { method: 'POST', body: '{}' })
    expect([refused.status, refused.headers.get('www-authenticate')!.includes(`https://${host}/.well-known/oauth-protected-resource${path}`)]).toEqual([401, true])
    const { authorization_endpoint: page, registration_endpoint: register } = (await (await at(signInHost, '/.well-known/oauth-authorization-server')).json()) as Record<string, string>
    expect([page, register]).toEqual([`${docs.server.url}/_dev/sign-in`, `https://${signInHost}/register`])

    const redirect = 'http://localhost:5180/back'
    const { client_id: client } = (await (await at(signInHost, '/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [redirect] }) })).json()) as { client_id: string }
    const verifier = 'v'.repeat(43)
    const asked = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, state: 'a"b', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: `https://${host}${path}` })
    const shown = await (await fetch(`${page}?${asked}`)).text()
    const links = [...shown.matchAll(/href="\?([^"]*)">([^<]+)</g)].map(m => [m[2], new URLSearchParams(m[1]!.replaceAll('&#38;', '&'))] as const)
    expect(links.map(([name]) => name)).toEqual([...Object.keys(DEV_PEOPLES_LIBRARY.people), 'Do not allow it'])
    const follow = async (name: string) => new URL((await fetch(`${page}?${links.find(([n]) => n === name)![1]}`, { redirect: 'manual' })).headers.get('location')!)
    const denied = await follow('Do not allow it')
    expect([denied.searchParams.get('error'), denied.searchParams.get('state')]).toEqual(['access_denied', 'a"b'])
    const code = (await follow('Eddie Editor')).searchParams.get('code')!
    const form = { grant_type: 'authorization_code', code, client_id: client, redirect_uri: redirect, code_verifier: verifier, resource: `https://${host}${path}` }
    const { access_token: access } = (await (await at(signInHost, '/token', { method: 'POST', body: new URLSearchParams(form) })).json()) as { access_token: string }
    const search = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'payment supplier' } } }
    const found = await (await at(host, path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${access}` }, body: JSON.stringify(search) })).text()
    expect([found.includes('POL-20'), found.includes('POL-31')]).toEqual([true, false])
    const signins = await own('/_dev/signins', { signOut: 'Eddie Editor' })
    expect(signins.body).toEqual({ people: [], calls: [{ tool: 'search', arguments: { query: 'payment supplier' }, person: 'Eddie Editor' }] })
  })
})

describe('where people have their meetings', () => {
  const at = (host: string, path: string, init: RequestInit = {}) => fetch(`${docs.server.url}${path}`, { ...init, headers: { 'x-fake-host': host, ...(init.headers as Record<string, string>) }, redirect: 'manual' })
  const SIGN_IN = {
    teams_meetings: { host: 'login.microsoftonline.com', path: `/${DEV_MEETINGS.teams_meetings.tenant}/oauth2/v2.0/token`, scope: 'https://graph.microsoft.com/Calendars.ReadBasic' },
    zoom_meetings: { host: 'zoom.us', path: '/oauth/token', scope: '' },
    google_meet: { host: 'oauth2.googleapis.com', path: '/token', scope: 'https://www.googleapis.com/auth/calendar.events.owned.readonly' },
  }
  const verifier = 'v'.repeat(43)
  const pageOf = (kind: keyof typeof DEV_MEETINGS, redirect: string) =>
    `${docs.server.url}/_dev/sign-in?${new URLSearchParams({ place: kind, response_type: 'code', client_id: DEV_MEETINGS[kind].clientId, redirect_uri: redirect, state: 'a"b', scope: SIGN_IN[kind].scope, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })}`
  const accessAt = async (kind: keyof typeof DEV_MEETINGS, address: string): Promise<string> => {
    const redirect = 'http://localhost:5180/back'
    const back = await fetch(`${pageOf(kind, redirect)}&as=${encodeURIComponent(address)}`, { redirect: 'manual' })
    const code = new URL(back.headers.get('location')!).searchParams.get('code')!
    const { clientId, secret } = DEV_MEETINGS[kind]
    const form = { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, client_id: clientId, client_secret: secret }
    const { host, path } = SIGN_IN[kind]
    const headers = kind === 'zoom_meetings' ? { authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}` } : {}
    return ((await (await at(host, path, { method: 'POST', headers, body: new URLSearchParams(kind === 'zoom_meetings' ? { ...form, client_id: '', client_secret: '' } : form) })).json()) as { access_token: string }).access_token
  }

  it('shows a page for each place to choose who one is, says what to enter, and sends nobody to another machine', async () => {
    const { meetings } = (await own('/_dev')).body
    expect(Object.keys(meetings)).toEqual(['note', ...Object.keys(DEV_MEETINGS)])
    for (const kind of Object.keys(DEV_MEETINGS) as Array<keyof typeof DEV_MEETINGS>) {
      expect(meetings[kind]).toMatchObject(DEV_MEETINGS[kind])
      expect(meetings[kind].meetings).toEqual(['Weekly', 'Kick-off, customer service', 'Shop: questions of a customer'])
      const shown = await (await fetch(pageOf(kind, 'http://localhost:5180/back'))).text()
      const names = [...shown.matchAll(/href="\?([^"]*)">([^<]+)</g)].map((m) => m[2])
      expect(names.slice(0, 5)).toEqual(['Olivia Owner', 'Adam Admin', 'Eddie Editor', 'Mia Member', 'Victor Viewer'])
      expect(names.at(-1)).toBe('Do not allow it')
      const denied = new URL((await fetch(`${pageOf(kind, 'http://localhost:5180/back')}&as=`, { redirect: 'manual' })).headers.get('location')!)
      expect([denied.origin, denied.searchParams.get('error'), denied.searchParams.get('state')]).toEqual(['http://localhost:5180', 'access_denied', 'a"b'])
      const elsewhere = await fetch(`${pageOf(kind, 'https://evil.test/back')}&as=owner@acme.test`, { redirect: 'manual' })
      expect(elsewhere.headers.get('location') ?? '').not.toContain('evil.test')
    }
  })

  it('gives a person their own meetings; commands hold one more, change and forget it, and end a sign-in', async () => {
    const access = await accessAt('google_meet', 'owner@acme.test')
    const events = async (token = access) => {
      const answer = await at('www.googleapis.com', `/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: new Date(Date.now() - 20 * 86_400_000).toISOString(), timeMax: new Date().toISOString(), singleEvents: 'true' })}`, { headers: { authorization: `Bearer ${token}` } })
      return answer.status === 200 ? ((await answer.json()) as { items: Array<{ summary: string }> }).items.map((e) => e.summary) : answer.status
    }
    const before = ['Weekly', 'Weekly', 'Kick-off, customer service', 'Weekly', 'Shop: questions of a customer']
    expect(await events()).toEqual(before)
    expect(await events(await accessAt('google_meet', 'viewer@acme.test'))).toEqual([])
    const made = await own('/_dev/meeting', { place: 'google_meet', name: 'One more', by: 'owner@acme.test', with: ['editor@acme.test', 'guest@customer.test'], lines: [['Olivia Owner', 'Good morning.']] })
    expect(made.status).toBe(200)
    expect(await events()).toEqual([...before, 'One more'])
    expect((await own('/_dev/meeting', { place: 'google_meet', id: made.body.id, rename: 'Another name', isGone: true })).body.name).toBe('Another name')
    expect(await events()).toEqual(before)
    expect((await own('/_dev/meeting', { place: 'nowhere', name: 'x', by: 'owner@acme.test' })).status).toBe(400)
    expect((await own('/_dev/meetingaccounts', { place: 'google_meet', signOut: 'owner@acme.test' })).body.people).not.toContain('owner@acme.test')
    expect(await events()).toBe(401)
    // Teams and Zoom let the same person in with their own access
    for (const [kind, host, path] of [['teams_meetings', 'graph.microsoft.com', '/v1.0/me/calendarView?startDateTime=2026-01-01T00:00:00Z&endDateTime=2036-01-01T00:00:00Z'], ['zoom_meetings', 'api.zoom.us', `/v2/users/me/recordings?from=${new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`]] as const) {
      const headers = { authorization: `Bearer ${await accessAt(kind, 'owner@acme.test')}` }
      expect([kind, (await at(host, path, { headers })).status]).toEqual([kind, 200])
    }
  })
})

describe('Slack', () => {
  const slack = async (method: string, fields: Record<string, string> = {}, token: string = DEV_SLACK.token): Promise<any> =>
    (await docs.server.ask(`https://slack.com/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: new URLSearchParams(fields) })).json()
  const wordsIn = async (channel: string, ts: string, token?: string) => (await slack('conversations.replies', { channel, ts }, token)).messages?.map((m: any) => m.text)

  it('starts with a decision of twelve messages, a private channel that the app is in, and one that it is not in', async () => {
    const { body } = await own('/_dev')
    expect(body.slack).toEqual({ address: 'https://fabrikam.slack.com', ...DEV_SLACK, people: ['Olivia Owner', 'Adam Admin', 'Eddie Editor', 'Mia Member', 'Victor Viewer'], channels: ['shop', 'pricing', 'board'] })
    expect(await slack('auth.test')).toMatchObject({ ok: true, team: 'Fabrikam' })
    const [shop, pricing, board] = ['shop', 'pricing', 'board'].map(name => docs.slackChannels.get(name)!.id) as [string, string, string]
    expect([(await slack('conversations.info', { channel: shop })).channel.is_private, (await slack('conversations.info', { channel: pricing })).channel.is_private, (await slack('conversations.info', { channel: board })).error]).toEqual([false, true, 'channel_not_found'])
    expect((await slack('users.list')).members.map((m: any) => m.profile.email).filter(Boolean)).toEqual(['owner', 'admin', 'editor', 'member', 'viewer'].map(n => `${n}@acme.test`))
  })

  it('an app, a person, a channel and a thread of its own, which is changed and deleted', async () => {
    const { body: { token, signingSecret } } = await own('/_dev/slack', { app: 'e2e' })
    expect(signingSecret).toMatch(/^[0-9a-f]{32}$/)
    await own('/_dev/slack', { person: 'Nora New', email: 'nora@acme.test' })
    const { body: { id } } = await own('/_dev/slackchannel', { channel: 'mine', private: true, join: ['Nora New', 'e2e'] })
    const { body: { ts } } = await own('/_dev/slackmessage', { channel: 'mine', by: 'Nora New', text: 'Which colour?', answers: 2 })
    const { body: { ts: last } } = await own('/_dev/slackmessage', { channel: 'mine', by: 'Nora New', text: 'Blue', thread: ts, files: ['Blue.png'] })
    expect(await wordsIn(id, ts, token)).toEqual(['Which colour?', 'Answer 1', 'Answer 2', 'Blue'])
    await own('/_dev/slackmessage', { channel: 'mine', ts, text: 'Which colour do we take?' })
    await own('/_dev/slackmessage', { channel: 'mine', ts: last, delete: true })
    expect(await wordsIn(id, ts, token)).toEqual(['Which colour do we take?', 'Answer 1', 'Answer 2'])
    await own('/_dev/slackchannel', { channel: 'mine', leave: ['e2e'] })
    expect((await slack('conversations.replies', { channel: id, ts }, token)).error).toBe('channel_not_found')
    await own('/_dev/slackchannel', { channel: 'mine', private: false })
    expect((await slack('conversations.info', { channel: id }, token)).channel.is_private).toBe(false)
    await own('/_dev/slack', { person: 'Nora New', deactivated: true })
    expect((await slack('users.info', { user: docs.slackPeople.get('Nora New')!.id }, token)).user.deleted).toBe(true)
    await own('/_dev/slack', { app: 'e2e', revoke: true })
    expect((await slack('auth.test', {}, token)).error).toBe('invalid_auth')
    for (const [command, wrong] of [['slackchannel', { channel: 'x', join: ['Nobody'] }], ['slackmessage', { channel: 'nowhere', by: 'Nora New', text: 'x' }], ['slackmessage', { channel: 'mine', by: 'Nora New' }], ['slack', {}], ['slackaction', { by: 'Nora New', dialog: true }], ['slackaction', { by: 'Nora New', channel: 'mine', ts, app: 'none' }]] as const)
      expect((await own(`/_dev/${command}`, wrong)).status).toBe(400)
  })

  it('the message that Slack sends when somebody chooses the action, the dialog on their screen, and what they pick', async () => {
    const payloadOf = (body: { body: string }) => JSON.parse(new URLSearchParams(body.body).get('payload')!)
    const { body: { ts } } = await own('/_dev/slackmessage', { channel: 'shop', by: 'Mia Member', text: 'We close at six.' })
    const { body } = await own('/_dev/slackaction', { by: 'Mia Member', channel: 'shop', ts })
    expect(Object.keys(body.headers).sort()).toEqual(['content-type', 'x-slack-request-timestamp', 'x-slack-signature'])
    expect(payloadOf(body)).toMatchObject({ type: 'message_action', callback_id: 'save_to_specs', message: { text: 'We close at six.' } })
    const plain = (text: string) => ({ type: 'plain_text', text })
    const view = { type: 'modal', title: plain('Save'), submit: plain('Save'), blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Where to?' } }, { type: 'input', block_id: 'p', label: plain('Project'), element: { type: 'static_select', action_id: 'p', options: [{ text: plain('Shop'), value: '1' }] } }] }
    const opened = await docs.server.ask('https://slack.com/api/views.open', { method: 'POST', headers: { authorization: `Bearer ${DEV_SLACK.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ trigger_id: payloadOf(body).trigger_id, view }) })
    expect(await opened.json()).toMatchObject({ ok: true })
    expect((await own('/_dev/slackaction', { by: 'Mia Member', dialog: true })).body).toEqual({ words: 'Where to?\nProject', projects: ['Shop'] })
    expect((await own('/_dev/slackaction', { by: 'Adam Admin', dialog: true })).status).toBe(400)
    // brought to an address of this machine, signed
    const came = Promise.withResolvers<{ signature: string | null; payload: any }>()
    const app = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
      came.resolve({ signature: request.headers.get('x-slack-signature'), payload: payloadOf({ body: await request.text() }) })
      return new Response()
    } })
    try {
      await own('/_dev/slackaction', { by: 'Mia Member', project: 'Shop', url: `http://127.0.0.1:${app.port}/api/v1/webhooks/slack` })
      const { signature, payload } = await came.promise
      expect(signature).toMatch(/^v0=[0-9a-f]{64}$/)
      expect(payload).toMatchObject({ type: 'view_submission', view: { state: { values: { p: { p: { selected_option: { value: '1' } } } } } } })
    } finally {
      await app.stop(true)
    }
  })
})

describe('Microsoft Teams', () => {
  const app = { clientId: DEV_TEAMS.clientId, secret: DEV_TEAMS.secret }
  const thread = async (channel: string, id: string, as: { clientId: string; secret: string } = app) => {
    const of = docs.teamsChannels.get(channel)!
    const { status, body } = await graph(`/teams/${of.team.id}/channels/${encodeURIComponent(of.id)}/messages/${id}/replies?$top=50`, as)
    return status === 200 ? body.value.map((m: any) => (m.deletedDateTime ? null : m.body.content)).reverse() : status
  }

  it('starts with a decision of twelve messages, a private channel that the app is in, and one that it is not in', async () => {
    const { body } = await own('/_dev')
    expect(body.teams).toEqual({ tenantId: docs.graph.tenantId, ...DEV_TEAMS, people: ['owner', 'admin', 'editor', 'member', 'viewer'].map(n => `${n}@acme.test`), channels: ['Shop/Decisions', 'Shop/Pricing', 'Shop/Board'] })
    const answer = await graph(`/teams/${docs.teamsTeams.get('Shop')!.id}/channels/${encodeURIComponent(docs.teamsChannels.get('Shop/Decisions')!.id)}`, app)
    expect(answer.body).toMatchObject({ displayName: 'Decisions', membershipType: 'standard' })
    // the app has no right on the tenant's sites, and the reader of the sites none on the teams
    expect((await graph('/sites/fabrikam.sharepoint.com:/sites/handbook', app)).status).toBe(403)
    expect(await thread('Shop/Decisions', '1', DEV_SHAREPOINT.reader)).toBe(403)
    expect(await thread('Shop/Board', '1')).toBe(403)
  })

  it('a team, a private channel and a thread of its own, which is changed and deleted', async () => {
    const mine = { clientId: '7c1d5f0e-0000-4000-a000-0000000000aa', secret: 'made-up-secret-of-a-test' }
    await own('/_dev/app', { ...mine, permissions: [] })
    await own('/_dev/person', { person: 'nora@acme.test', name: 'Nora New' })
    await own('/_dev/teams', { team: 'Paint', owner: 'nora@acme.test', join: ['member@acme.test'], app: mine.clientId })
    await own('/_dev/teamschannel', { channel: 'Paint/Colours', kind: 'private', join: ['nora@acme.test'], app: mine.clientId })
    const { body: { id } } = await own('/_dev/teamsmessage', { channel: 'Paint/Colours', by: 'nora@acme.test', text: '<p>Which colour?</p>', answers: 2 })
    const { body: { id: last } } = await own('/_dev/teamsmessage', { channel: 'Paint/Colours', by: 'nora@acme.test', text: '<p>Blue</p>', thread: id })
    expect(await thread('Paint/Colours', id, mine)).toEqual(['<p>Answer 1</p>', '<p>Answer 2</p>', '<p>Blue</p>'])
    await own('/_dev/teamsmessage', { channel: 'Paint/Colours', id: last, text: '<p>Red</p>' })
    expect(await thread('Paint/Colours', id, mine)).toEqual(['<p>Answer 1</p>', '<p>Answer 2</p>', '<p>Red</p>'])
    await own('/_dev/teamsmessage', { channel: 'Paint/Colours', id: last, delete: true })
    expect(await thread('Paint/Colours', id, mine)).toEqual(['<p>Answer 1</p>', '<p>Answer 2</p>', null])
    await own('/_dev/teamschannel', { channel: 'Paint/Colours', rename: 'Shades' })
    expect(await thread('Paint/Shades', id, mine)).toHaveLength(3)
    await own('/_dev/teamschannel', { channel: 'Paint/Shades', removeApp: mine.clientId })
    expect(await thread('Paint/Shades', id, mine)).toBe(403)
    await own('/_dev/teams', { team: 'Paint', remove: true })
    expect([docs.teamsTeams.has('Paint'), docs.teamsChannels.has('Paint/Shades')]).toEqual([false, false])
    for (const [command, wrong] of [['teamschannel', { channel: 'Nowhere/x' }], ['teamsmessage', { channel: 'Shop/Nowhere', by: 'nora@acme.test', text: 'x' }], ['teamsmessage', { channel: 'Shop/Decisions', by: 'nora@acme.test' }], ['teams', {}], ['teamsaction', { by: 'nora@acme.test', project: 'Shop' }], ['teamsaction', { by: 'nora@acme.test', channel: 'Shop/Decisions', id: '1', url: 'https://example.com/' }]] as const)
      expect((await own(`/_dev/${command}`, wrong)).status).toBe(400)
  })

  it('the message that Teams sends when somebody chooses the action, the dialog that is answered, and what they pick', async () => {
    const { body: { id } } = await own('/_dev/teamsmessage', { channel: 'Shop/Decisions', by: 'member@acme.test', text: '<p>We close at six.</p>' })
    const by = { by: 'member@acme.test' }
    const { body } = await own('/_dev/teamsaction', { ...by, channel: 'Shop/Decisions', id })
    expect(body.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    expect(JSON.parse(body.body)).toMatchObject({ name: 'composeExtension/fetchTask', value: { commandId: 'saveToSpecs', messagePayload: { id, body: { content: '<p>We close at six.</p>' } } } })
    const came: any[] = []
    const choices = [{ title: 'Shop', value: '1' }, { title: 'Garden', value: '2' }]
    const card = { contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', version: '1.5', body: [{ type: 'TextBlock', text: 'Where to?', wrap: true }, { type: 'Input.ChoiceSet', id: 'project', label: 'Project', choices, value: '2' }], actions: [{ type: 'Action.Submit', title: 'Save', data: {} }] } }
    const product = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
      came.push(await request.json())
      if (came.length === 3) return new Response('no', { status: 401 })
      return Response.json({ task: came.length === 1 ? { type: 'continue', value: { title: 'Save to Specs', height: 'medium', width: 'medium', card } } : { type: 'message', value: 'Saved.' } })
    } })
    const url = `http://127.0.0.1:${product.port}/api/v1/webhooks/teams`
    try {
      expect((await own('/_dev/teamsaction', { ...by, channel: 'Shop/Decisions', id, url })).body).toEqual({ words: 'Where to?\nProject', projects: ['Shop', 'Garden'], chosen: 'Garden', buttons: ['Save'], link: null })
      expect((await own('/_dev/teamsaction', { ...by, project: 'Shop', url })).body).toEqual({ words: 'Saved.', projects: [], chosen: null, buttons: [], link: null })
      expect(came[1]).toMatchObject({ name: 'composeExtension/submitAction', value: { data: { project: '1' } } })
      // the dialog is closed now, and a refusal is told
      expect((await own('/_dev/teamsaction', { ...by, project: 'Shop', url })).status).toBe(400)
      expect((await own('/_dev/teamsaction', { ...by, channel: 'Shop/Decisions', id, url })).body).toEqual({ status: 401, body: 'no' })
    } finally {
      await product.stop(true)
    }
  })
})

describe('Jira', () => {
  it('starts with a shop, an old project and one the reader does not see, beside Confluence at the same address', async () => {
    const { body } = await own('/_dev')
    expect(body.jiraCloud).toMatchObject({ address: 'https://fabrikam.atlassian.net', cloudId: body.confluenceCloud.cloudId, token: DEV_JIRA.cloudToken, project: 'SHOP' })
    expect(body.jiraDataCenter).toMatchObject({ address: docs.jiraDataCenter.address, project: 'SHOP' })
    for (const product of ['cloud', 'datacenter'] as const) {
      expect((await jira(product, '/project')).body.map((p: any) => p.key).sort()).toEqual(['OLD', 'SHOP'])
      const { body: shop } = await jira(product, product === 'cloud' ? '/search/jql' : '/search', { jql: 'project = SHOP ORDER BY id ASC', maxResults: 50, fields: ['summary', 'issuetype', 'status'] })
      expect(shop.issues).toHaveLength(9)
      expect(shop.issues[2].fields).toMatchObject({ summary: 'Zahlung per Karte', issuetype: { name: 'Anforderung' }, status: { name: 'Erledigt', statusCategory: { key: 'done' } } })
      expect((await wiki(product, product === 'cloud' ? '/api/v2/spaces' : '/rest/api/space')).status).toBe(200)
      // reading only
      expect((await jira(product, '/issue', { fields: {} })).status).toBeGreaterThanOrEqual(400)
    }
  })

  it('a project with tickets of a list, their epic, their person and what was said; the list is added once', async () => {
    const [ada, ben] = [{ name: 'Ada List', email: 'ada@list.test' }, { name: 'Ben List', email: 'ben@list.test' }]
    const list = [
      { title: 'Paying', type: 'Epic', by: ada, at: '2025-02-03' },
      { title: 'Pay by card', type: 'Story', status: 'Done', by: ben, at: '2025-02-04', text: ['First words.', 'Second words.'], epic: 'LST-1', labels: ['card'], comments: [{ by: ada, at: '2025-02-05', text: 'Only once.' }] },
    ]
    const make = () => own('/_dev/jira', { product: 'cloud', project: 'LST', name: 'List', types: ['Epic', 'Story'], list })
    // two at the same time, and once more
    for (const { body } of [...(await Promise.all([make(), make()])), await make()]) expect(body).toMatchObject({ key: 'LST', tickets: 2 })
    const { body } = await jira('cloud', '/search/jql', { jql: 'project = LST ORDER BY id ASC', maxResults: 50, fields: ['summary', 'status', 'parent', 'reporter', 'created', 'labels', 'description', 'comment'] })
    expect(body.issues.map((i: any) => i.key)).toEqual(['LST-1', 'LST-2'])
    const { fields } = body.issues[1]
    expect(fields).toMatchObject({ summary: 'Pay by card', status: { name: 'Done' }, parent: { key: 'LST-1' }, reporter: { displayName: 'Ben List' }, labels: ['card'] })
    expect(new Date(fields.created).toISOString()).toStartWith('2025-02-04')
    expect(JSON.stringify(fields.description)).toContain('Second words.')
    expect(fields.comment.comments).toHaveLength(1)
    expect(fields.comment.comments[0].author.displayName).toBe('Ada List')
  })

  it('an account that may write, with a token of its own; what a project refuses is said in its words, there alone', async () => {
    const { body } = await own('/_dev')
    const fields = (project: string) => ({ fields: { project: { key: project }, issuetype: { name: 'Story' }, summary: 'Made by a call' } })
    for (const product of ['cloud', 'datacenter'] as const) {
      const token = body[product === 'cloud' ? 'jiraCloud' : 'jiraDataCenter'].writerToken
      expect((await jira(product, '/issue', fields('SHOP'))).status).toBe(product === 'cloud' ? 401 : 400)
      const { status, body: made } = await jira(product, '/issue', fields('SHOP'), token)
      expect(status).toBe(201)
      expect((await own('/_dev/ticket', { product, key: made.key })).body).toMatchObject({ title: 'Made by a call', type: 'Story', status: 'To Do' })
      await own('/_dev/jira', { product, project: 'STRICT', refuse: { summary: 'A title starts with a verb.' } })
      expect((await jira(product, '/issue', fields('STRICT'), token)).body.errors).toEqual({ summary: 'A title starts with a verb.' })
      expect((await jira(product, '/issue', fields('SHOP'), token)).status).toBe(201)
      await own('/_dev/jira', { product, project: 'STRICT', refuse: { summary: null } })
      expect((await jira(product, '/issue', fields('STRICT'), token)).status).toBe(201)
      await own('/_dev/jira', { product, project: 'STRICT', fields: [{ id: 'customfield_12001', name: 'Reference', type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textfield' }], screen: [{ id: 'customfield_12001', required: true }] })
      expect((await jira(product, '/issue', fields('STRICT'), token)).body.errors).toEqual({ customfield_12001: 'Reference is required.' })
      const said = await jira(product, '/issue', { fields: { ...fields('STRICT').fields, customfield_12001: 'REF-1' } }, token)
      expect((await own('/_dev/ticket', { product, key: said.body.key })).body.fields).toEqual({ customfield_12001: 'REF-1' })
    }
  })

  it('a project of its own: thousands of tickets, one added, changed, moved and removed; a token that is taken back', async () => {
    for (const product of ['cloud', 'datacenter'] as const) {
      const search = product === 'cloud' ? '/search/jql' : '/search'
      const read = async (jql: string) => (await jira(product, search, { jql, maxResults: 5, fields: ['summary', 'status'] }, 'mine')).body
      await own('/_dev/token', { product, of: 'jira', token: 'mine', person: 'e2e@fabrikam.test', ...(product === 'cloud' ? { scopes: ['read:jira-work', 'read:jira-user'] } : {}) })
      expect((await own('/_dev/jira', { product, project: 'MINE', name: 'Mine', tickets: 2_000 })).body).toMatchObject({ key: 'MINE', made: 2_000, tickets: 2_000 })
      const { body: made } = await own('/_dev/ticket', { product, project: 'MINE', title: 'One', text: 'First.\n\nSecond.' })
      expect(made.key).toBe('MINE-2001')
      await own('/_dev/ticket', { product, key: made.key, title: 'Two', status: 'Done' })
      expect((await read(`key = ${made.key}`)).issues[0].fields).toMatchObject({ summary: 'Two', status: { name: 'Done' } })
      const { body: moved } = await own('/_dev/ticket', { product, key: made.key, moveTo: 'SHOP' })
      expect(moved.key).toMatch(/^SHOP-/)
      await own('/_dev/ticket', { product, key: moved.key, remove: true })
      await own('/_dev/jira', { product, project: 'MINE', readers: ['owner@acme.test'] })
      expect((await jira(product, '/project/MINE', undefined, 'mine')).status).toBe(404)
      await own('/_dev/token', { product, of: 'jira', token: 'mine', revoke: true })
      expect((await jira(product, '/project', undefined, 'mine')).status).toBe(401)
    }
  })

  it('a webhook brings each change to an address of this machine, signed, until it is turned off or taken out, and a change that a call made too', async () => {
    const heard: Array<{ signature: string | null; body: any }> = []
    const listener = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => (heard.push({ signature: request.headers.get('x-hub-signature'), body: await request.json() }), new Response(null, { status: 202 })) })
    const hook = { product: 'cloud', url: `http://127.0.0.1:${listener.port}/hook` }
    const change = async (body: object) => {
      const before = heard.length
      await own('/_dev/ticket', { product: 'cloud', key, ...body })
      for (let i = 0; i < 40 && heard.length === before; i++) await Bun.sleep(5)
      return heard.slice(before)
    }
    await own('/_dev/jira', { product: 'cloud', project: 'HOOK' })
    const { body: { key } } = await own('/_dev/ticket', { product: 'cloud', project: 'HOOK', title: 'One' })
    try {
      await own('/_dev/webhook', { ...hook, secret: 'made-up', project: 'HOOK' })
      const [message] = await change({ priority: 'High', due: '2027-01-31', sprint: 'Sprint 1', assignee: { name: 'Eddie Editor', email: 'editor@acme.test' } })
      expect(message!.signature).toStartWith('sha256=')
      expect(message!.body.issue.fields).toMatchObject({ priority: { name: 'High' }, duedate: '2027-01-31', assignee: { displayName: 'Eddie Editor' }, customfield_10020: [{ name: 'Sprint 1' }] })
      await own('/_dev/webhook', { ...hook, enabled: false })
      expect(await change({ title: 'Two' })).toEqual([])
      await own('/_dev/webhook', { ...hook, enabled: true })
      expect(await change({ title: 'Three', assignee: null })).toHaveLength(1)
      const before = heard.length
      await own('/_dev/token', { product: 'cloud', of: 'jira', token: 'writer', person: 'e2e-writer@fabrikam.test', editor: true, scopes: ['read:jira-work', 'write:jira-work'] })
      await docs.server.ask(`https://api.atlassian.com/ex/jira/${docs.jira.cloudId}/rest/api/3/issue/${key}`, { method: 'PUT', headers: { authorization: 'Bearer writer', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { summary: 'By a call' } }) })
      for (let i = 0; i < 100 && heard.length === before; i++) await Bun.sleep(10)
      expect(heard.slice(before).map(m => m.body.issue.fields.summary)).toEqual(['By a call'])
      await own('/_dev/webhook', { ...hook, remove: true })
      expect(await change({ title: 'Four' })).toEqual([])
    } finally {
      await listener.stop(true)
    }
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
    // a Word file or a picture: its bytes, and nothing else than a text or these
    const word = await own('/_dev/file', { ...at, path: 'A/word.docx', content: { base64: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff]).toString('base64') } })
    expect((await graph(`/drives/${library.id}/items/${word.body.id}`, app)).body).toMatchObject({ name: 'word.docx', size: 5 })
    expect((await own('/_dev/file', { ...at, path: 'A/other.docx', content: { bytes: [1] } })).status).toBe(400)
    await own('/_dev/file', { ...at, path: 'A/word.docx', remove: true })
    const { body: group } = await own('/_dev/group', { name: 'Readers', members: [{ person: 'member@acme.test' }] })
    expect((await own('/_dev/file', { ...at, path: 'A/one.md', grants: [{ group: 'Readers' }, { person: 'owner@acme.test', role: 'owner' }, { link: 'users', people: ['viewer@acme.test'] }] })).status).toBe(200)
    expect((await graph(`${item}/permissions`, app)).body.value.map((p: any) => p.grantedToV2?.group?.displayName ?? p.grantedToV2?.user.email ?? p.grantedToIdentitiesV2[0].user.email)).toEqual(['Readers', 'owner@acme.test', 'viewer@acme.test'])
    // SRC-7: a guest in the group; the same name again changes who is in it, and a kind of permission nobody knows is passed on
    const member = async () => (await graph(`/groups/${group.id}/members`, app)).body.value.map((p: any) => `${p.mail} ${p.userType}`)
    await own('/_dev/app', { ...app, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'] })
    await own('/_dev/person', { person: 'guest@globex.test', guest: true })
    expect((await own('/_dev/group', { name: 'Readers', members: [{ person: 'guest@globex.test' }] })).body).toEqual({ id: group.id })
    expect(await member()).toEqual([expect.stringContaining('guest@globex.test')])
    expect((await own('/_dev/person', { person: 'guest@globex.test', guest: false })).status).toBe(400)
    await own('/_dev/file', { ...at, path: 'A/one.md', grants: [{ unknown: { grantedToV2: { robot: { id: '1' } } } }] })
    expect((await graph(`${item}/permissions`, app)).body.value).toMatchObject([{ grantedToV2: { robot: { id: '1' } } }])
    await own('/_dev/file', { ...at, path: 'A/one.md', moveTo: 'B' })
    await own('/_dev/file', { ...at, path: 'B/one.md', rename: 'two.md' })
    expect((await graph(item, app)).body).toMatchObject({ name: 'two.md', parentReference: { name: 'B' } })
    await own('/_dev/file', { ...at, path: 'B/two.md', remove: true })
    expect((await graph(item, app)).status).toBe(404)
    await own('/_dev/site', { site: '/sites/mine', app: app.clientId, role: null })
    expect((await graph(`/sites/${site.id}`, app)).status).toBe(403)
  })

  it('a list and a page of a site: made, changed and removed', async () => {
    const site = { site: '/sites/lists' }
    await own('/_dev/app', { clientId: 'app-lists', secret: 'made-up', permissions: ['Sites.Selected'] })
    const { body: made } = await own('/_dev/site', { ...site, name: 'Lists', app: 'app-lists' })
    const mine = { clientId: 'app-lists', secret: 'made-up' }
    const { body: list } = await own('/_dev/list', { ...site, list: 'Carriers', columns: ['Title', 'Country'], rows: 2_500 })
    const rows = async () => (await graph(`/sites/${made.id}/lists/${list.id}/items?$top=5000&$expand=fields`, mine)).body.value.map((row: any) => row.fields)
    expect((await rows()).length).toBe(2_500)
    const { body: added } = await own('/_dev/list', { ...site, list: 'Carriers', add: { Title: 'Northpost', Country: 'DE' } })
    await own('/_dev/list', { ...site, list: 'Carriers', change: { id: added.row, Country: 'AT' }, removeRow: 1 })
    expect(await rows()).toHaveLength(2_500)
    expect((await rows()).at(-1)).toMatchObject({ Title: 'Northpost', Country: 'AT' })
    await own('/_dev/list', { ...site, list: 'Carriers', close: true })
    expect((await graph(`/sites/${made.id}/lists/${list.id}`, mine)).status).toBe(403)

    const pages = async () => (await graph(`/sites/${made.id}/pages`, mine)).body.value.map((p: any) => `${p.title} ${p.publishingState.level} ${p.publishingState.versionId}`)
    await own('/_dev/sitepage', { ...site, page: 'Packing', html: '<p>In paper.</p>', webParts: ['Image'] })
    expect(await pages()).toEqual(['Packing published 1.0'])
    await own('/_dev/sitepage', { ...site, page: 'Packing', html: '<p>In boxes.</p>' })
    expect(await pages()).toEqual(['Packing draft 1.1'])
    await own('/_dev/sitepage', { ...site, page: 'Packing', publish: true })
    expect(await pages()).toEqual(['Packing published 2.0'])
    await own('/_dev/sitepage', { ...site, page: 'Packing', remove: true })
    expect(await pages()).toEqual([])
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

  it('issues of GitHub and GitLab, as the maker runs them and on a server of their own, of which a token sees its own only', async () => {
    const github = async (query: string, token: string, root = 'https://api.github.com/graphql') => {
      const answer = await docs.server.ask(root, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query }) })
      return { status: answer.status, body: (await answer.json()) as any }
    }
    const titles = 'query { repository(owner: "fabrikam", name: "shop") { issues(first: 10) { nodes { title } } } }'
    const { body: start } = await own('/_dev')
    expect(start.github).toMatchObject({ address: 'https://github.com/fabrikam', own: 'https://github.fabrikam.test/fabrikam', token: DEV_GITHUB.token })
    expect(start.gitlab).toMatchObject({ address: 'https://gitlab.com', own: 'https://gitlab.fabrikam.test', token: DEV_GITLAB.token })
    for (const root of ['https://api.github.com/graphql', 'https://github.fabrikam.test/api/graphql']) {
      expect((await github(titles, DEV_GITHUB.token, root)).body.data.repository.issues.nodes.map((n: any) => n.title)).toEqual(['Paying', 'Pay by card', 'The total is wrong with a voucher'])
      expect((await github(titles, 'made-up-other', root)).status).toBe(401)
    }

    // GitHub gives a closed issue the status of its reason, so the made-up organisation has one for each of the three
    const reasons = 'query { repository(owner: "fabrikam", name: "shop") { planningStatuses(first: 100) { nodes { category { stateReason } } } } }'
    const closing = (await github(reasons, DEV_GITHUB.token)).body.data.repository.planningStatuses.nodes.flatMap((n: any) => (n.category.stateReason ? [n.category.stateReason] : []))
    expect(closing.sort()).toEqual(['COMPLETED', 'DUPLICATE', 'NOT_PLANNED'])

    // each test makes its own owner
    const mine = { repository: 'contoso-1/web', people: { mia: 'READ' }, tokens: { 'mine-github': { person: 'mia', issues: 'read' } } }
    await own('/_dev/github', { ...mine, has: { types: ['Bug'] }, fill: 3 })
    const { body: made } = await own('/_dev/githubissue', { repository: mine.repository, title: 'The door is stuck', type: 'Bug' })
    expect(made).toEqual({ number: 4 })
    await own('/_dev/githubissue', { repository: mine.repository, number: 4, title: 'The door is open', closed: 'not_planned' })
    await own('/_dev/githubissue', { repository: mine.repository, number: 4, comment: 'Nobody uses it.' })
    expect((await own('/_dev/githubissue', { repository: mine.repository, number: 4 })).body).toMatchObject({ title: 'The door is open', type: 'Bug', state: 'not_planned', comments: ['Nobody uses it.'] })
    expect((await github('query { repository(owner: "contoso-1", name: "web") { issues(first: 10) { totalCount } } }', 'mine-github')).body.data.repository.issues.totalCount).toBe(4)
    expect((await github('query { repository(owner: "contoso-1", name: "web") { id } }', DEV_GITHUB.token)).body.data.repository).toBeNull()

    const gitlab = async (path: string, token: string, root = 'https://gitlab.com') => (await docs.server.ask(`${root}/api/v4${path}`, { headers: { authorization: `Bearer ${token}` } })).status
    for (const root of ['https://gitlab.com', 'https://gitlab.fabrikam.test']) expect([await gitlab('/user', DEV_GITLAB.token, root), await gitlab('/user', 'made-up-other', root)]).toEqual([200, 401])
    await own('/_dev/gitlab', { project: 'contoso-1/web', has: { statuses: [{ name: 'To do', category: 'to_do' }, { name: 'Done', category: 'done' }] }, people: { mia: 'reporter' }, tokens: { 'mine-gitlab': { username: 'mia' } } })
    const { body: epic } = await own('/_dev/gitlabissue', { project: 'contoso-1', title: 'Doors', type: 'Epic' })
    const { body: item } = await own('/_dev/gitlabissue', { project: 'contoso-1/web', title: 'The door is stuck', parent: epic.id, status: 'To do' })
    expect([epic.key, item.key]).toEqual(['contoso-1&1', 'contoso-1/web#1'])
    await own('/_dev/gitlabissue', { id: item.id, status: 'Done' })
    expect((await own('/_dev/gitlabissue', { key: 'contoso-1/web#1' })).body).toMatchObject({ status: 'Done', open: false, parent: 'contoso-1&1' })
  })

  it('Linear: what each key may do, a team of a test of its own, and an app that signs in for itself', async () => {
    const linear = async (query: string, token: string, variables: object = {}) => {
      const answer = await docs.server.ask('https://api.linear.app/graphql', { method: 'POST', headers: { authorization: token, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) })
      return { status: answer.status, body: (await answer.json()) as any }
    }
    const { body: start } = await own('/_dev')
    expect(start.linear).toMatchObject({ address: 'https://linear.app/acme', team: 'ENG', token: DEV_LINEAR_KEYS.token })
    const titles = 'query ($team: String!) { issues(filter: { team: { key: { eq: $team } } }) { nodes { identifier title } } }'
    expect((await linear(titles, DEV_LINEAR_KEYS.token, { team: 'ENG' })).body.data.issues.nodes.length).toBeGreaterThan(1)
    expect((await linear(titles, 'made-up-other', { team: 'ENG' })).status).toBe(401)
    const make = 'mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success } }'
    expect((await linear(make, DEV_LINEAR_KEYS.token, { input: { teamId: crypto.randomUUID(), title: 'x' } })).body.errors[0].extensions.code).toBe('FORBIDDEN')
    expect((await linear(make, DEV_LINEAR_KEYS.writerToken, { input: { teamId: crypto.randomUUID(), title: 'x' } })).body.errors[0].extensions.code).not.toBe('FORBIDDEN')

    await own('/_dev/linear', { team: 'WEBA', name: 'Web A', fill: 2, keys: { 'mine-linear': { person: 'mia', scopes: ['read'], teams: ['WEBA'] } } })
    const { body: made } = await own('/_dev/linearissue', { team: 'WEBA', title: 'The door is stuck', parent: 'WEBA-1', by: 'mia' })
    expect(made).toEqual({ issue: 'WEBA-3' })
    await own('/_dev/linearissue', { issue: 'WEBA-3', state: 'Done', labels: ['Bug'] })
    await own('/_dev/linearissue', { issue: 'WEBA-3', comment: 'Nobody uses it.', by: 'mia' })
    expect((await own('/_dev/linearissue', { issue: 'WEBA-3' })).body).toMatchObject({ title: 'The door is stuck', state: 'Done', labels: ['Bug'], parent: 'WEBA-1', comments: [{ body: 'Nobody uses it.', by: 'mia' }], sessions: [] })
    await own('/_dev/linearissue', { issue: 'WEBA-2', remove: true })
    expect((await own('/_dev/linearissue', { issue: 'WEBA-2' })).body).toMatchObject({ in_trash: true })
    await own('/_dev/linear', { team: 'WEBA', rename: 'SHOPA' })
    expect((await linear(titles, 'mine-linear', { team: 'SHOPA' })).body.data.issues.nodes.map((n: any) => n.identifier).toSorted()).toEqual(['SHOPA-1', 'SHOPA-3'])
    expect((await own('/_dev/linearissue', { issue: 'SHOPA-3', move: 'OPS' })).body).toEqual({ issue: expect.stringMatching(/^OPS-/) })
    expect((await own('/_dev/linearissue', { comment: 'About nothing' })).status).toBe(400)

    const signIn = async () => (await docs.server.ask('https://api.linear.app/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'read', client_id: start.linear.app.clientId, client_secret: start.linear.app.clientSecret }) })).status
    expect(await signIn()).toBe(200)
    await own('/_dev/linear', { team: 'ENG', app_signs_in: false })
    expect(await signIn()).toBe(400)
    await own('/_dev/linear', { team: 'ENG', app_signs_in: true })
  })

  it('a webhook made by hand in GitHub, GitLab or Linear brings a change to an address of this machine, and to no other one', async () => {
    const heard: Array<{ headers: Headers; body: string }> = []
    const product = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async request => (heard.push({ headers: request.headers, body: await request.text() }), new Response('', { status: 202 })) })
    const until = async (count: number) => { for (let n = 0; n < 100 && heard.length < count; n++) await Bun.sleep(20) }
    try {
      const url = `http://127.0.0.1:${product.port}/hook`
      await own('/_dev/github', { repository: 'contoso-2/web', webhook: { url, secret: 'made-up' } })
      await own('/_dev/github', { repository: 'contoso-2/web', webhook: { url: 'https://example.com/hook', secret: 'made-up' } })
      await own('/_dev/githubissue', { repository: 'contoso-2/web', title: 'One' })
      await until(1)
      expect(heard[0]!.headers.get('x-github-event')).toBe('issues')
      expect(heard[0]!.headers.get('x-hub-signature-256')).toMatch(/^sha256=[0-9a-f]{64}$/)
      await own('/_dev/gitlab', { project: 'contoso-2/web', webhook: { url, secret: 'made-up' } })
      await own('/_dev/gitlabissue', { project: 'contoso-2/web', title: 'One' })
      await until(2)
      expect(heard[1]!.headers.get('x-gitlab-token')).toBe('made-up')
      // Linear thinks of the secret itself, which a person copies from its page
      const { body: hook } = await own('/_dev/linear', { team: 'WEBB', webhook: { url } })
      expect(hook.secret).toMatch(/^lin_wh_/)
      await own('/_dev/linearissue', { team: 'WEBB', title: 'One' })
      await until(3)
      expect(heard[2]!.headers.get('linear-signature')).toBe(linearSignature(hook.secret, heard[2]!.body))
      expect(heard.length).toBe(3)
      expect(await own('/_dev/github', {})).toMatchObject({ status: 400, body: { error: 'repository is missing' } })
    } finally {
      await product.stop(true)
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

describe('who is told of changes (KNW-7)', () => {
  it('a notice of SharePoint reaches an address of this machine, and no other one; it gets lost, waits or comes again as a test orders', async () => {
    const arrived: Array<{ path: string; event: string | null }> = []
    const receiver = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const { pathname, searchParams } = new URL(request.url)
        const word = searchParams.get('validationToken')
        if (word !== null) return new Response(word)
        const [one] = ((await request.json()) as { value: Array<{ clientState: string; lifecycleEvent?: string }> }).value
        arrived.push({ path: pathname, event: one!.lifecycleEvent ?? null })
        return new Response(null, { status: 202 })
      },
    })
    try {
      const site = docs.graph.site('/sites/notices', 'Notices')
      site.grant(DEV_SHAREPOINT.reader.clientId, 'read')
      await own('/_dev/file', { site: '/sites/notices', library: 'Rules', path: 'One.md', content: '# One' })
      const signedIn = await docs.server.ask(`https://login.microsoftonline.com/${docs.graph.tenantName}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: DEV_SHAREPOINT.reader.clientId, client_secret: DEV_SHAREPOINT.reader.secret, scope: 'https://graph.microsoft.com/.default' }) })
      const { access_token: token } = (await signedIn.json()) as { access_token: string }
      const drive = ((await graph(`/sites/${(await graph('/sites/fabrikam.sharepoint.com:/sites/notices')).body.id}/drives`)).body.value as Array<{ id: string; name: string }>).find(({ name }) => name === 'Rules')!.id
      const subscribe = async (address: string) =>
        (await docs.server.ask('https://graph.microsoft.com/v1.0/subscriptions', {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ changeType: 'updated', resource: `/drives/${drive}/root`, notificationUrl: address, lifecycleNotificationUrl: address, clientState: 'a secret', expirationDateTime: new Date(Date.now() + 3_600_000).toISOString() }),
        })).status
      // nothing goes out of this machine, so nobody answers there
      expect(await subscribe('https://agents.example.test/notices')).toBe(400)
      expect(await subscribe(`http://127.0.0.1:${receiver.port}/here`)).toBe(201)

      const change = (text: string) => own('/_dev/file', { site: '/sites/notices', library: 'Rules', path: 'One.md', content: text })
      const notices = async (order: object = {}) => (await own('/_dev/notices', { system: 'sharepoint', ...order })).body
      await change('# Two')
      expect(await notices()).toMatchObject({ watched: [{ of: `/drives/${drive}/root` }], lost: 0, waiting: 0 })
      expect(JSON.stringify(await notices())).not.toContain('a secret')
      expect(arrived.splice(0)).toEqual([{ path: '/here', event: null }])

      await notices({ lose: 1 })
      await change('# Three')
      expect([(await notices()).waiting, arrived]).toEqual([0, []])
      await notices({ closed: true })
      await change('# Four')
      expect([(await notices()).waiting, arrived]).toEqual([1, []])
      expect((await notices({ closed: false, again: true })).waiting).toBe(0)
      expect(arrived.splice(0)).toHaveLength(1)

      await notices({ word: 'missed' })
      expect(arrived.splice(0)).toEqual([{ path: '/here', event: 'missed' }])
      expect((await notices({ word: 'subscriptionRemoved' })).watched).toEqual([])
      expect(arrived.splice(0)).toEqual([{ path: '/here', event: 'subscriptionRemoved' }])
      expect(await subscribe(`http://127.0.0.1:${receiver.port}/here`)).toBe(201)
      expect((await notices({ end: true })).watched).toEqual([])
      await change('# Five')
      expect(arrived).toEqual([])
      expect((await own('/_dev/notices', { system: 'nobody' })).status).toBe(400)
      expect(await own('/_dev/notices', { system: 'google' })).toMatchObject({ status: 200, body: { watched: [] } })
    } finally {
      await receiver.stop(true)
    }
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

describe('the push service of a made-up browser (EVR-1)', () => {
  it('a message of the platform arrives opened, waits for a device that is off, and is refused when it is signed with another key', async () => {
    const pair = createECDH('prime256v1')
    pair.generateKeys()
    const key = { kid: 'k', publicKey: pair.getPublicKey().toString('base64url'), privateKey: new Uint8Array(pair.getPrivateKey()) }
    const { body: browser } = await own('/_dev/pushbrowser', { key: key.publicKey })
    const { endpoint, keys } = browser.subscription as { endpoint: string; keys: { p256dh: string; auth: string } }
    expect(endpoint).toBe(`${docs.server.url}/push/${browser.id}`)
    const payload: PushPayload = { v: 1, do: 'close', tag: 'thread-1', at: 1 }
    const send = async (authorization: string) =>
      (await fetch(endpoint, { method: 'POST', headers: { authorization, ttl: '60', topic: 'thread-1', 'content-encoding': 'aes128gcm' }, body: Buffer.from(encryptPush(new TextEncoder().encode(JSON.stringify(payload)), keys)) })).status
    const good = await vapidAuthorization(key, docs.server.url, 'mailto:dev@nexgile.test', Date.now())
    expect(await send(good)).toBe(201)
    await own('/_dev/pushdevice', { id: browser.id, online: false })
    expect(await send(good)).toBe(201)
    const read = async () => (await own('/_dev/pushmessages', { id: browser.id })).body
    expect((await read()).messages.map((m: { payload: PushPayload }) => m.payload)).toEqual([payload])
    await own('/_dev/pushdevice', { id: browser.id, online: true })
    expect((await read()).messages).toHaveLength(2)
    expect(await send(good.replace(/k=.*/, 'k=another'))).toBe(403)
    expect((await read()).problems).toEqual([expect.stringContaining('another key')])
    await own('/_dev/pushdevice', { id: browser.id, refuses: { status: 410 } })
    expect(await send(good)).toBe(410)
    expect((await own('/_dev/pushmessages', { id: 'nobody' })).status).toBe(400)
    expect((await fetch(`${docs.server.url}/push/nobody`, { method: 'POST' })).status).toBe(404)
  })
})

describe('scanners (SCN-3)', () => {
  const snyk = async (path: string, key: string = DEV_SCANNERS.snyk.key) => {
    const answer = await docs.server.ask(`https://api.snyk.io${path}`, { headers: { authorization: `token ${key}` } })
    return { status: answer.status, body: (await answer.json()) as any }
  }
  const sonar = async (path: string, name: 'sonarqube' | 'sonarcloud' = 'sonarqube', key: string = DEV_SCANNERS[name].key) => {
    const answer = await docs.server.ask(`${DEV_SCANNERS[name].address}/api/${path}`, { headers: { authorization: `Bearer ${key}` } })
    return { status: answer.status, body: (await answer.json()) as any }
  }

  it('hold two repositories from the start, and /_dev says what to enter', async () => {
    const { body } = await own('/_dev')
    expect(body.scanners.snyk).toEqual({ ...DEV_SCANNERS.snyk })
    expect((await sonar('components/search?qualifiers=TRK')).body.components.map(({ key }: { key: string }) => key)).toEqual(['fabrikam_billing', 'fabrikam_shop'])
    expect((await sonar('components/search?qualifiers=TRK&organization=fabrikam', 'sonarcloud')).body.components).toHaveLength(2)
    expect((await snyk(`/rest/orgs/${DEV_SCANNERS.snyk.organization}/projects?version=2024-10-15&limit=100`)).body.data).toHaveLength(2)
    expect((await sonar('components/search', 'sonarqube', 'wrong')).status).toBe(401)
    expect((await snyk(`/rest/orgs/${DEV_SCANNERS.snyk.organization}/projects?version=2024-10-15&limit=100`, 'wrong')).status).toBe(401)
  })

  it('a command puts a repository with entries into each, shows one again and changes it, and makes a key that sees less', async () => {
    const repository = 'https://bitbucket.org/shop-1/web'
    const { body: ofSnyk } = await own('/_dev/scanner', { of: 'snyk', repository, entries: [{ key: 'SNYK-JS-AXIOS-1', title: 'Leak', severity: 'high', dependency: { name: 'axios', version: '1.0.0', fixedIn: '1.0.1' } }] })
    const { body: ofSonar } = await own('/_dev/scanner', { of: 'sonarqube', repository, entries: [{ message: 'A query out of texts' }], hotspots: [{}] })
    expect([ofSnyk.entries.length, ofSonar.key, ofSonar.entries.length, ofSonar.hotspots.length]).toEqual([1, 'shop-1_web', 1, 1])
    // the same place again is the same project
    expect((await own('/_dev/scanner', { of: 'snyk', repository, again: true })).body.id).toBe(ofSnyk.id)
    expect((await own('/_dev/scannerentry', { id: ofSnyk.entries[0] })).body).toMatchObject({ title: 'Leak', status: 'open', ignore: null })
    expect((await own('/_dev/scannerentry', { id: ofSonar.entries[0], set: { status: 'RESOLVED', resolution: 'FIXED' } })).body).toMatchObject({ status: 'RESOLVED', resolution: 'FIXED' })
    await own('/_dev/scannerkey', { of: 'sonarqube', key: 'made-up-key-of-one', projects: ['shop-1_web'] })
    expect((await sonar('components/search?qualifiers=TRK', 'sonarqube', 'made-up-key-of-one')).body.components.map(({ key }: { key: string }) => key)).toEqual(['shop-1_web'])
    expect((await own('/_dev/scanner', { of: 'other', repository })).status).toBe(400)
    expect((await own('/_dev/scannerentry', { id: 'none' })).body.error).toContain('there is no entry none')
  })
})
