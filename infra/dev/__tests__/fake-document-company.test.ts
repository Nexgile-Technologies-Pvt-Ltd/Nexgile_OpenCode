/** The document systems of a company behind a proxy and with TLS, as the Runtime reaches them (KBS-8, #2001). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHAT_HOSTS, CHAT_SERVICES, COMPANY_CONNECTIONS, COMPANY_HOSTS } from '../fake-document-company/connections.ts'
import { DEV_ENTRA } from '../fake-apps/microsoft/entra.ts'
import { DEV_SLACK_APP, DEV_TELEGRAM_BOT, startFakeApps } from '../fake-apps.ts'
import { type DocumentCompany, parseArgs, startDocumentCompany } from '../fake-document-company.ts'

const folder = mkdtempSync(join(tmpdir(), 'document-company-'))
let company: DocumentCompany
beforeAll(async () => void (company = await startDocumentCompany({ folder })))
afterAll(async () => {
  await company.close()
  rmSync(folder, { recursive: true, force: true })
})

const kept = (name: string): string => readFileSync(join(folder, name), 'utf8')
const through = (address: string, init: RequestInit = {}) => fetch(address, { ...init, proxy: company.url, tls: { ca: kept('authority.pem') } } as RequestInit)
const own = async (method: string, path: string, body?: unknown) => {
  const answer = await fetch(`${company.url}${path}`, { method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  return { status: answer.status, body: (await answer.json()) as any }
}

test('each system is reached under its real name through the proxy, with TLS', async () => {
  const { cloudId } = (await (await through('https://fabrikam.atlassian.net/_edge/tenant_info')).json()) as { cloudId: string }
  const wiki = await through(`https://api.atlassian.com/ex/confluence/${cloudId}/wiki/api/v2/spaces`, { headers: { authorization: `Bearer ${kept('confluence.token')}` } })
  expect(((await wiki.json()) as { results: Array<{ key: string }> }).results.map(({ key }) => key)).toContain('ITHELP')
  const notes = await through('https://api.notion.com/v1/users/me', { headers: { authorization: `Bearer ${kept('notion.token')}`, 'notion-version': '2026-12-01' } })
  expect(notes.status).toBe(200)
  for (const host of COMPANY_HOSTS) expect((await through(`https://${host}/`)).status).toBeLessThan(500)
})

test('the settings of the connections are those of the made-up systems', () => {
  const { graph, cloud } = company.docs
  expect(COMPANY_CONNECTIONS['company-sharepoint'].settings).toMatchObject({ tenant: graph.tenantId, sites: [company.site.address] })
  expect(COMPANY_CONNECTIONS['company-wiki'].settings.url).toBe(new URL(cloud.address).origin)
  expect(COMPANY_HOSTS).toContain(graph.host as 'fabrikam.sharepoint.com')
  expect(JSON.parse(kept('google.json')).client_email).toBe(company.account.email)
  if (process.platform !== 'win32') for (const { file } of Object.values(COMPANY_CONNECTIONS)) expect(statSync(join(folder, file)).mode & 0o077).toBe(0)
})

test('any other host is refused and stands in the log', async () => {
  for (const address of ['https://www.example.com/', 'https://graph.microsoft.com:8443/']) await expect(through(address)).rejects.toThrow()
  expect((await through('http://graph.microsoft.com/')).status).toBe(403)
  expect(company.refused).toEqual(['www.example.com:443', 'graph.microsoft.com:8443'])
  expect((await own('GET', '/_dev/requests')).body).toMatchObject({ refused: ['www.example.com:443', 'graph.microsoft.com:8443'] })
})

test('a command changes what is there, and a page of another address can send none', async () => {
  const { body } = await own('GET', '/_dev')
  expect([Object.keys(body.connections), body.people.length > 4, typeof body.commands['POST /_dev/file']]).toEqual([Object.keys(COMPANY_CONNECTIONS), true, 'string'])
  const file = { site: '/sites/it-service', library: 'Documents' }
  expect((await own('POST', '/_dev/file', { ...file, path: 'Guides/Phones.md', content: '# Phones' })).status).toBe(200)
  expect(company.site.library('Documents').idOf('Guides/Phones.md')).toBeString()
  expect((await own('POST', '/_dev/file', { ...file, path: 'Guides/Nothing.md', rename: 'x' })).status).toBe(400)
  expect((await fetch(`${company.url}/_dev/file`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415)
  expect([(await own('GET', '/healthz')).body.name, (await own('GET', '/nothing')).status]).toEqual(['fake-document-company', 404])
})

test('with the chat programs beside them, a bot goes its real way through the same proxy, and names no address of this machine', async () => {
  const apps = await startFakeApps({ port: 0, ownNames: CHAT_SERVICES })
  const [here, both] = [mkdtempSync(join(tmpdir(), 'document-company-')), company]
  company = await startDocumentCompany({ folder: here, chats: apps.url })
  const over = (address: string, init: RequestInit = {}) => fetch(address, { ...init, proxy: company.url, tls: { ca: readFileSync(join(here, 'authority.pem'), 'utf8') } } as RequestInit)
  try {
    // two tenants sign in at the same address: that of the bot, and that of the documents
    const token = (tenant: string, id: string, secret: string) => over(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret, scope: 'https://api.botframework.com/.default' }) })
    const bot = await token(DEV_ENTRA.tenantId, DEV_ENTRA.bot.clientId, DEV_ENTRA.bot.clientSecret)
    expect([bot.status, typeof ((await bot.json()) as { access_token: string }).access_token]).toEqual([200, 'string'])
    const { settings } = COMPANY_CONNECTIONS['company-sharepoint']
    const documents = await token(settings.tenant, settings.client_id, 'wrong')
    expect([documents.status, ((await documents.json()) as { error: string }).error]).toEqual([401, 'invalid_client'])

    expect(((await (await over('https://login.botframework.com/v1/.well-known/openidconfiguration')).json()) as { jwks_uri: string }).jwks_uri).toStartWith('https://login.botframework.com/')
    expect((await (await over(`https://api.telegram.org/bot${DEV_TELEGRAM_BOT.token}/getMe`)).json()) as object).toMatchObject({ ok: true })
    const slack = (method: string, key: string) => over(`https://slack.com/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${key}` } }).then((answer) => answer.json()) as Promise<Record<string, string>>
    expect(await slack('auth.test', DEV_SLACK_APP.botToken)).toMatchObject({ ok: true })
    // a line that stays open
    await fetch(`${apps.url}/_dev/slack/app`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ socket_mode: true }) })
    const { url } = await slack('apps.connections.open', DEV_SLACK_APP.appToken)
    expect(url).toStartWith('wss://wss-primary.slack.com/')
    const said = await new Promise<string>((resolve, reject) => {
      const line = new WebSocket(url!, { proxy: company.url, tls: { ca: readFileSync(join(here, 'authority.pem'), 'utf8') } } as unknown as string[])
      line.onmessage = ({ data }) => (resolve(String(data)), line.close())
      line.onerror = () => reject(new Error('the line did not open'))
    })
    expect(JSON.parse(said)).toMatchObject({ type: 'hello' })
    for (const host of CHAT_HOSTS) expect([host, (await over(`https://${host}/`, { redirect: 'manual' })).status < 500]).toEqual([host, true])
    expect(company.refused).toEqual([])
  } finally {
    await company.close()
    company = both
    await apps.stop()
    rmSync(here, { recursive: true, force: true })
  }
  // without them, a chat program is a host like any other: nobody is led to it, nor to the real one
  await expect(through('https://slack.com/api/auth.test')).rejects.toThrow()
})

test('the options', () => {
  expect(parseArgs(['--keep', 'x'], {})).toEqual({ port: 4172, keep: 'x', chats: null, memories: null, pages: null })
  expect(parseArgs(['--keep', 'x', '--chats', 'http://127.0.0.1:4154/'], {}).chats).toBe('http://127.0.0.1:4154')
  for (const elsewhere of ['https://slack.com', 'http://10.0.0.1:4154', 'http://127.0.0.1:4154/x', 'http://127.0.0.1.example.com:80']) expect(() => parseArgs(['--keep', 'x', '--chats', elsewhere], {})).toThrow('of this machine')
  expect(parseArgs(['--keep', 'x', '--port', '0'], { NEXGILE_DEV_DOCUMENT_COMPANY_PORT: '4272' }).port).toBe(0)
  expect(parseArgs(['--keep', 'x'], { NEXGILE_DEV_DOCUMENT_COMPANY_PORT: '4272' }).port).toBe(4272)
  for (const wrong of [[], ['--keep'], ['--port', '1'], ['--keep', 'x', '--port', 'y'], ['--other', '1']]) expect(() => parseArgs(wrong, {})).toThrow()
})
