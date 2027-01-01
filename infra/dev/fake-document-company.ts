#!/usr/bin/env bun
/**
 * The document systems of a company, as the Runtime reaches them (KBS-8, #2001; port 4172): the made-up Microsoft, Google, Confluence and Notion of
 * `fake-documents.ts` under their real names, behind a proxy and with a certificate of an authority that this program made itself. The Runtime goes
 * its real way there. Any other host is refused and stands in the log, so nothing leaves this machine.
 *
 * With `--chats` it leads to the chat programs of `fake-apps.ts` too (Microsoft Teams, Slack, Telegram), under their real names. So a bot that somebody
 * sets up on the page Channels of the Console signs in, hears and answers here, and asks nothing of the real ones.
 *
 * Somebody keeps the documents of an IT service there: a site of SharePoint with guides for everybody and a folder for a few, a shared drive about
 * laptops, a space of Confluence and a page of Notion. The people are those of the development sign-in (`owner@acme.test` and the others), so whoever
 * signs in at the Console has an account there too.
 *
 * With `--memories` it passes on what is for the made-up memory services (`fake-memories.ts`): Microsoft and Google give a token for both at the same address.
 * With `--pages` it does the same for the made-up services that read pages (`fake-page-readers.ts`), which have a token of Google.
 *
 *   CONNECT graph.microsoft.com:443   the systems, through the proxy
 *   GET  /healthz                     { "ok": true, "name": "fake-document-company" }
 *   GET  /_dev                        what is here, the settings of the connections, and the commands
 *   POST /_dev/<command>              changes something there, as in `fake-documents.ts`: a file, who may open it, a page, a space
 *   GET  /_dev/requests               the last requests to the systems, and the hosts that were refused
 *
 * Usage: bun infra/dev/fake-document-company.ts --keep <folder> [--port 4172] [--chats http://127.0.0.1:4154] [--memories http://127.0.0.1:4173] [--pages http://127.0.0.1:4176]
 * The folder gets the certificate of the authority (`authority.pem`, the same over starts) and what each connection signs in with.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { authorityIn, certificateFor } from './authority.ts'
import { selfSignedClient } from './certificates.ts'
import { CHAT_HOSTS, COMPANY_APP, COMPANY_CONNECTIONS, COMPANY_HOSTS, type CompanyConnection } from './fake-document-company/connections.ts'
import { DEV_ENTRA } from './fake-apps/microsoft/entra.ts'
import { type FakeDocuments, startFakeDocuments } from './fake-documents.ts'
import { MEMORY_PROJECT, MEMORY_TENANT } from './fake-memories/hosts.ts'
import { PAGE_READER_PROJECT } from './fake-page-readers/hosts.ts'
import { isForProject } from './google-token.ts'
import { refuseOutsideDevelopment } from './guard.ts'
import { leadsTo } from './proxy.ts'

export const FAKE_DOCUMENT_COMPANY_PORT = 4172
const PORT_VARIABLE = 'NEXGILE_DEV_DOCUMENT_COMPANY_PORT'
const HOST = '127.0.0.1'

const WIKI_TOKEN = 'made-up-token-of-the-runtime'
const NOTES_TOKEN = 'made-up-notion-token-of-the-runtime'
const READING = ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map((one) => `read:${one}:confluence`)

const guide = (title: string, ...paragraphs: string[]): string => `# ${title}\n\n${paragraphs.join('\n\n')}\n`
const GUIDES: ReadonlyArray<readonly [string, string]> = [
  ['Guides/Getting started.md', guide('Getting started', 'Whoever is new gets a laptop, a phone and an account on the first day. The IT service brings them to the desk.')],
  ['Guides/Laptops/Set up a laptop.md', guide('Set up a laptop', 'Turn it on, sign in with the address of the company, and wait until every program is there. It takes about 40 minutes.', 'The laptop asks for a PIN of 6 digits. Nobody else may know it.')],
  ['Guides/Laptops/A lost laptop.md', guide('A lost laptop', 'Call the IT service at once, also at night. It locks the laptop within 15 minutes.', 'A new one is there after two working days.')],
  ['Guides/Network/The way into the office network.md', guide('The way into the office network', 'Open the program VPN and choose the office Hamburg. It works with the PIN of the laptop.')],
  ['Guides/Network/Guests.md', guide('Guests', 'A guest gets a word for the wireless network at the reception. It ends after 24 hours.')],
  ['Guides/Printers.md', guide('Printers', 'Each floor has two printers. Hold the card of the company to the reader and choose what is printed.')],
]
const OF_THE_BOARD = guide('Codes of the server room', 'The door of the server room opens with 4711. Only the owner and the administrator know it.')
const MODELS = ['Aero 13', 'Aero 15', 'Forge 16'].map((name, at) => [`Models/${name}.md`, guide(name, `The ${name} weighs ${(1.1 + at * 0.3).toFixed(1)} kilograms and works ${14 - at * 3} hours without a cable.`)] as const)
const PAGES: ReadonlyArray<{ title: string; under?: string; body: string }> = [
  { title: 'IT help', body: '<p>What everybody asks the IT service.</p>' },
  { title: 'Passwords', under: 'IT help', body: '<p>A password has at least 12 characters. It is changed when somebody else may know it.</p>' },
  { title: 'New password', under: 'Passwords', body: '<p>Whoever has forgotten the password calls the IT service. It asks for the number of the employee.</p>' },
  { title: 'Programs', under: 'IT help', body: '<p>A program that is not on the laptop is asked for on the page Programs. A team lead has to agree.</p>' },
]

/** Fills the systems with the documents of the IT service, and makes an account for the Runtime in each. */
function fill(docs: FakeDocuments): { secrets: Record<CompanyConnection, string>; site: ReturnType<FakeDocuments['graph']['site']>; account: ReturnType<FakeDocuments['google']['account']> } {
  const { graph, google, cloud, notion, graphPeople } = docs
  const [olivia, adam] = ['owner', 'admin'].map((name) => graphPeople.get(`${name}@acme.test`)!) as [NonNullable<ReturnType<typeof graphPeople.get>>, NonNullable<ReturnType<typeof graphPeople.get>>]

  const { certificate, key } = selfSignedClient(365)
  graph.app({ ...COMPANY_APP, certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.Read.All'], sharePointPermissions: ['Sites.Selected'] })
  const site = graph.site('/sites/it-service', 'IT Service')
  site.grant(COMPANY_APP.clientId, 'fullcontrol')
  site.siteGroup('IT Service Visitors', [graph.group('Everybody at Acme', [...graphPeople.values()])])
  const library = site.library('Documents')
  for (const [path, text] of GUIDES) library.addFile(path, text, { by: olivia })
  library.addFile('Server room/Codes.md', OF_THE_BOARD, { by: olivia })
  library.permissions('Server room', [{ person: olivia, role: 'owner' }, { person: adam }])

  const account = google.account('nexgile-runtime')
  google.admin(account, { groups: true, users: true })
  const everybody = ['owner', 'admin', 'editor', 'member', 'viewer'].map((name) => google.user(name, { domain: 'acme.test' }))
  const drive = google.drive('Laptops')
  drive.member(account, 'writer')
  const all = google.group('Everybody of the IT', everybody)
  drive.member(all, 'reader')
  for (const [path, text] of MODELS) drive.addFile(path, text, { by: 'Olivia Owner' })
  drive.addFile('Handover.md', guide('Handover', 'Whoever gets a laptop signs for it. The IT service keeps the paper for 3 years.'), { by: 'Olivia Owner' })

  // so that a command finds them by their names
  docs.googleAccounts.set('nexgile-runtime', account)
  docs.googleGroups.set(all.name, all)
  docs.drives.set(drive.name, drive)

  const reader = cloud.person('Nexgile Runtime', 'nexgile-runtime@fabrikam.test')
  cloud.token(WIKI_TOKEN, { account: reader, scopes: READING })
  const people = [['Adam Admin', 'admin'], ['Mia Member', 'member'], ['Victor Viewer', 'viewer'], ['Olivia Owner', 'owner'], ['Eddie Editor', 'editor']].map(([name, address]) => cloud.person(name!, `${address}@acme.test`))
  const space = cloud.space('ITHELP', 'IT help', { readers: [{ person: reader }, { group: cloud.group('it-help-readers', people) }] })
  const ids = new Map<string, string>()
  for (const { title, under, body } of PAGES) ids.set(title, space.addPage({ title, body, ...(under !== undefined && { parent: ids.get(under)! }) }))

  const notes = notion.connection('Nexgile Runtime', ['read'], NOTES_TOKEN)
  const handbook = notion.page('IT handbook', { text: 'Everything that the IT service has agreed with the teams.' })
  notion.page('Working hours', { in: handbook, text: 'Somebody of the IT service answers from 7 to 19 on working days.' })
  handbook.share(notes)
  docs.notionConnections.set(notes.name, notes)
  docs.notionPages.set('IT handbook', handbook)

  return {
    site, account,
    secrets: { 'company-sharepoint': `${certificate}\n${key}`, 'company-drive': account.keyFile, 'company-wiki': WIKI_TOKEN, 'company-notes': NOTES_TOKEN },
  }
}

export interface DocumentCompany extends Pick<ReturnType<typeof fill>, 'site' | 'account'> {
  docs: FakeDocuments
  /** The address of the proxy, and of what stands under its own name. */
  url: string
  /** Hosts that somebody wanted to reach through it and that are none of its own, in their order. */
  refused: string[]
  close(): Promise<void>
}

/** A token for the memory services: the tenant in the address says it at Microsoft, and at Google the account that asks. */
function isForMemories(host: string, pathname: string, body: ArrayBuffer): boolean {
  if (host === 'login.microsoftonline.com') return pathname.startsWith(`/${MEMORY_TENANT}/`)
  return isForProject(MEMORY_PROJECT, host, body)
}

/** What a line to a chat program that stays open carries from one end to the other. */
interface Bridge { to: string; there?: WebSocket; early: Array<string | Buffer> }

/** With `port` 0 it takes a free one. In `folder` it writes the certificate of its authority and what the connections sign in with. `chats`: where `fake-apps.ts` listens, `memories`: where `fake-memories.ts` does, `pages`: where `fake-page-readers.ts` does. */
export async function startDocumentCompany({ port = 0, folder, chats = null, memories = null, pages = null }: { port?: number; folder: string; chats?: string | null; memories?: string | null; pages?: string | null }): Promise<DocumentCompany> {
  mkdirSync(folder, { recursive: true })
  const authority = authorityIn(folder, 'Made-up document systems of the local stack')
  const docs = await startFakeDocuments({ port: 0 })
  const { secrets, ...world } = fill(docs)
  for (const [name, { file }] of Object.entries(COMPANY_CONNECTIONS)) writeFileSync(join(folder, file), secrets[name as CompanyConnection], { mode: 0o600 })

  const hosts: [string, ...string[]] = [...COMPANY_HOSTS, ...(chats === null ? [] : CHAT_HOSTS)]
  /** The bots of the chat programs sign in at Microsoft too, in a tenant of their own. */
  const isOfChats = (host: string, pathname: string): boolean => chats !== null && ((CHAT_HOSTS as readonly string[]).includes(host) || (host === 'login.microsoftonline.com' && pathname.toLowerCase().startsWith(`/${DEV_ENTRA.tenantId}/`)))
  /** A line ends here with the certificate for all names, and the address says which system is meant. */
  const door = Bun.serve<Bridge, never>({
    port: 0,
    hostname: HOST,
    idleTimeout: 60,
    tls: certificateFor(authority, hosts),
    async fetch(request, server) {
      const { host, pathname, search } = new URL(request.url)
      const isChat = isOfChats(host, pathname)
      if (isChat && request.headers.get('upgrade')?.toLowerCase() === 'websocket') return server.upgrade(request, { data: { to: `${chats!.replace(/^http/, 'ws')}/${host}${pathname}${search}`, early: [] } }) ? undefined : new Response(null, { status: 400 })
      const body = await request.arrayBuffer()
      const onwards = isChat ? chats : memories !== null && isForMemories(host, pathname, body) ? memories : pages !== null && isForProject(PAGE_READER_PROJECT, host, body) ? pages : null
      if (onwards !== null) {
        const headers = new Headers(request.headers)
        for (const name of ['host', 'connection', 'accept-encoding', 'content-length']) headers.delete(name)
        const there = await fetch(`${onwards}/${host}${pathname}${search}`, { method: request.method, headers, redirect: 'manual', ...(body.byteLength > 0 && { body }) }).catch(() => null)
        // somebody has stopped the other made-up program: what a proxy says then
        return there ? new Response(there.body, { status: there.status, headers: there.headers }) : new Response('Nobody answers at this address.', { status: 502 })
      }
      return docs.server.ask(`https://${host}${pathname}${search}`, { method: request.method, headers: request.headers, ...(body.byteLength > 0 && { body }) })
    },
    websocket: {
      open(line) {
        const there = (line.data.there = new WebSocket(line.data.to))
        there.binaryType = 'nodebuffer'
        there.onopen = () => { for (const said of line.data.early.splice(0)) there.send(said) }
        there.onmessage = ({ data }) => void line.send(data as string | Buffer)
        there.onclose = ({ code, reason }) => line.close(code === 1005 || code === 1006 ? 1011 : code, reason)
      },
      message({ data: { there, early } }, said) {
        if (there?.readyState === WebSocket.OPEN) there.send(said)
        else early.push(said)
      },
      close({ data: { there } }) {
        there?.close()
      },
    },
  })

  const own = async (method: string, path: string, headers: Record<string, string>, body: Uint8Array): Promise<Response> => {
    const { pathname } = new URL(path, 'http://here')
    if (method === 'GET' && pathname === '/healthz') return Response.json({ ok: true, name: 'fake-document-company' })
    if (method === 'GET' && pathname === '/_dev') {
      const { commands } = (await (await fetch(`${docs.server.url}/_dev`)).json()) as { commands: Record<string, string> }
      return Response.json({ people: [...docs.graphPeople.keys()], connections: Object.fromEntries(Object.entries(COMPANY_CONNECTIONS).map(([name, { settings, file }]) => [name, { settings, secret: join(folder, file) }])), hosts, commands })
    }
    if (method === 'GET' && pathname === '/_dev/requests') return Response.json({ ...((await (await fetch(`${docs.server.url}/_dev/requests`)).json()) as object), refused: way.refused })
    // no page of another address may order something here
    if (method === 'POST' && headers['content-type']?.split(';')[0] !== 'application/json') return Response.json({ error: 'A command is sent as application/json.' }, { status: 415 })
    if (!pathname.startsWith('/_dev/')) return Response.json({ error: 'There is nothing at this address. GET /_dev says what there is.' }, { status: 404 })
    return fetch(`${docs.server.url}${pathname}`, { method, ...(method === 'POST' && { body }) })
  }
  const server = createServer((request, response) => {
    void (async () => {
      const parts: Buffer[] = []
      for await (const part of request) parts.push(part as Buffer)
      const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]))
      const given = /^https?:\/\//i.test(request.url ?? '') ? new Response('This proxy knows only the made-up document systems, over TLS.', { status: 403 }) : await own(request.method ?? 'GET', request.url ?? '/', headers, Buffer.concat(parts))
      response.writeHead(given.status, { 'content-type': given.headers.get('content-type') ?? 'text/plain', 'cache-control': 'no-store' }).end(Buffer.from(await given.arrayBuffer()))
    })().catch((error: unknown) => {
      console.error('[fake-document-company]', error)
      if (!response.headersSent) response.writeHead(500).end()
    })
  })
  const way = leadsTo(server, hosts, () => door.port!)
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, HOST, resolve))
  } catch (error) {
    await door.stop(true)
    await docs.server.stop()
    throw error
  }
  return {
    ...world, docs, refused: way.refused,
    url: `http://${HOST}:${(server.address() as AddressInfo).port}`,
    async close() {
      way.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await door.stop(true)
      await docs.server.stop()
    },
  }
}

export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): { port: number; keep: string; chats: string | null; memories: string | null; pages: string | null } {
  let port = Number(env[PORT_VARIABLE] || FAKE_DOCUMENT_COMPANY_PORT)
  let keep = ''
  let chats: string | null = null
  let memories: string | null = null
  let pages: string | null = null
  for (let i = 0; i < argv.length; i += 2) {
    const [option, value] = [argv[i]!, argv[i + 1]]
    if (value === undefined || !['--port', '--keep', '--chats', '--memories', '--pages'].includes(option)) throw new Error(`"${option.slice(0, 40)}" is not an option with a value: --port <number>, --keep <folder>, --chats <address>, --memories <address>, --pages <address>`)
    if (option === '--port') port = Number(value)
    else if (option === '--chats') chats = value.replace(/\/+$/, '')
    else if (option === '--memories') memories = value.replace(/\/+$/, '')
    else if (option === '--pages') pages = value.replace(/\/+$/, '')
    else keep = value
  }
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('--port takes a number from 0 to 65535')
  if (keep === '') throw new Error('--keep names the folder for the certificate of the authority and the sign-ins')
  const isHere = (address: string): boolean => /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(address)
  if (chats !== null && !isHere(chats)) throw new Error('--chats is where the made-up outside services of this machine listen, such as http://127.0.0.1:4154')
  if (memories !== null && !isHere(memories)) throw new Error('--memories is where the made-up memory services of this machine listen, such as http://127.0.0.1:4173')
  if (pages !== null && !isHere(pages)) throw new Error('--pages is where the made-up page readers of this machine listen, such as http://127.0.0.1:4176')
  return { port, keep, chats, memories, pages }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-document-company')
  const { port, keep, chats, memories, pages } = parseArgs(process.argv.slice(2))
  const company = await startDocumentCompany({ port, folder: keep, chats, memories, pages })
  console.log(`[fake-document-company] listening on ${company.url}: SharePoint, Google Drive, Confluence and Notion of a made-up IT service, reached through it as a proxy. ${company.url}/_dev says what is there.`)
  const stop = (): void => void company.close().finally(() => process.exit(0))
  // (the cast: the type settings that check this file know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGINT', stop)
  signals.on('SIGTERM', stop)
}
