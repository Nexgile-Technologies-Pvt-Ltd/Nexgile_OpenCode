/** The document systems of a company behind a proxy and with TLS, as the Runtime reaches them (KBS-8, #2001). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMPANY_CONNECTIONS, COMPANY_HOSTS } from '../fake-document-company/connections.ts'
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

test('the options', () => {
  expect(parseArgs(['--keep', 'x'], {})).toEqual({ port: 4172, keep: 'x' })
  expect(parseArgs(['--keep', 'x', '--port', '0'], { NEXGILE_DEV_DOCUMENT_COMPANY_PORT: '4272' }).port).toBe(0)
  expect(parseArgs(['--keep', 'x'], { NEXGILE_DEV_DOCUMENT_COMPANY_PORT: '4272' }).port).toBe(4272)
  for (const wrong of [[], ['--keep'], ['--port', '1'], ['--keep', 'x', '--port', 'y'], ['--other', '1']]) expect(() => parseArgs(wrong, {})).toThrow()
})
