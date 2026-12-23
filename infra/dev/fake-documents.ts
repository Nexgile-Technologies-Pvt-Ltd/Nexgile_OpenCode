#!/usr/bin/env bun
/**
 * The document systems of the local stack (SRC-2.2, service `fake-documents`, port 4140): a made-up Microsoft tenant
 * with SharePoint sites, a Confluence Cloud and a Confluence Data Center. Development and tests only: with NEXGILE_ENV
 * set to staging or production it exits 1 at once. It listens on 127.0.0.1 and calls nothing.
 *
 * The fakes are the ones the platform's tests use (`apps/platform-api/test/fakes/fake-graph.ts`, `fake-confluence.ts`).
 * A request names the real host in `x-fake-host` (`graph.microsoft.com`); under its own name the server answers:
 *
 * - `GET /healthz`: `{ ok: true }`;
 * - `GET /_dev`: what is in it: the addresses, the made-up apps, secrets and tokens to enter in Nexgile, and the commands;
 * - `GET /_dev/requests`: the last 200 requests (never a credential), the number of them all, and the most at a time;
 * - `POST /_dev/<command>` with JSON, to change what is in it by hand or from an end-to-end test (`COMMANDS` below), such
 *   as `curl -d '{"site":"/sites/handbook","library":"Big","files":4000}' http://127.0.0.1:4140/_dev/library`.
 *
 * What is in it is made up and gone when it stops. A test makes its own site, space and app, so that tests which use
 * the same server do not meet.
 *
 * Usage: bun infra/dev/fake-documents.ts [--port 4140]
 */
import { createFakeConfluence, type FakeConfluence, type PageStatus, type Reader } from '../../apps/platform-api/test/fakes/fake-confluence.ts'
import { createFakeGraph, type FakeGraph, type FakeGroup, type FakePerson, type ItemGrant, type SiteRole } from '../../apps/platform-api/test/fakes/fake-graph.ts'
import { serveSources, type FaultMatch, type SourceFake, type SourceFault, type SourceServer } from '../../apps/platform-api/test/fakes/source-server.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_DOCUMENTS_PORT = 4140

/** Made up: they open nothing but this server. */
export const DEV_SHAREPOINT = {
  reader: { clientId: '7c1d5f0e-0000-4000-a000-000000000001', name: 'Nexgile reader', secret: 'made-up-sharepoint-secret' },
  /** Too many rights, for the check that warns of them. */
  wide: { clientId: '7c1d5f0e-0000-4000-a000-000000000002', name: 'Nexgile with every right', secret: 'made-up-sharepoint-secret-wide' },
} as const
export const DEV_CONFLUENCE = { email: 'nexgile-reader@fabrikam.test', cloudToken: 'made-up-confluence-cloud-token', dataCenterToken: 'made-up-confluence-data-center-token' } as const
/** What the guide for Confluence Cloud asks for, and nothing that writes. */
const READING_SCOPES = ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map(s => `read:${s}:confluence`)

export interface FakeDocuments {
  server: SourceServer
  graph: FakeGraph
  cloud: FakeConfluence
  dataCenter: FakeConfluence
}

/** Small rules of a made-up shop, enough to try a search and an answer with a source. */
const RULES: ReadonlyArray<readonly [string, string]> = [
  ['Customer service/Refunds.md', '# Refunds\n\nA customer may send an article back within 30 days. The money is returned within 5 working days to the way it was paid.\n\n## Exceptions\n\nOpened hygiene articles and made-to-order articles are not taken back.\n'],
  ['Customer service/Complaints.md', '# Complaints\n\nEach complaint gets a first answer within one working day. A manager reads every complaint about a delay of more than 10 days.\n'],
  ['Shipping/Free shipping.md', '# Free shipping\n\nShipping is free from an order value of 50 euros. Bulky articles always cost 29 euros.\n'],
  ['Shipping/Carriers.csv', 'carrier,country,days\nNorthpost,DE,2\nNorthpost,AT,3\nParcelline,CH,4\n'],
  ['Security/Passwords.md', '# Passwords\n\nA password has at least 12 characters. It is changed when it may be known to others, not after a fixed time.\n'],
]
const PAGES: ReadonlyArray<{ title: string; parent?: string; body: string; labels?: string[] }> = [
  { title: 'Shop handbook', body: '<p>How the made-up shop works. Each chapter has an owner.</p>' },
  { title: 'Orders', parent: 'Shop handbook', body: '<h2>From cart to delivery</h2><p>An order can be changed until it is packed.</p>', labels: ['approved'] },
  { title: 'Order limits', parent: 'Orders', body: '<table><tbody><tr><th>Customer</th><th>Highest order</th></tr><tr><td>New</td><td>500 euros</td></tr><tr><td>Known</td><td>5,000 euros</td></tr></tbody></table>', labels: ['approved'] },
  { title: 'Vouchers', parent: 'Orders', body: '<p>One voucher for each order. A voucher is valid for one year.</p>' },
  { title: 'Accessibility', parent: 'Shop handbook', body: '<p>Every page can be used with a keyboard alone.</p>', labels: ['approved'] },
]

function fillConfluence(wiki: FakeConfluence): void {
  const reader = wiki.person('Nexgile reader', DEV_CONFLUENCE.email, { username: 'nexgile-reader' })
  const olivia = wiki.person('Olivia Owner', 'owner@acme.test')
  const eddie = wiki.person('Eddie Editor', 'editor@acme.test')
  wiki.token(wiki.product === 'cloud' ? DEV_CONFLUENCE.cloudToken : DEV_CONFLUENCE.dataCenterToken, { account: reader, ...(wiki.product === 'cloud' ? { scopes: READING_SCOPES } : {}) })
  const space = wiki.space('SHOP', 'Shop handbook')
  const ids = new Map<string, string>()
  for (const p of PAGES) ids.set(p.title, space.addPage({ title: p.title, body: p.body, labels: p.labels, parent: p.parent ? ids.get(p.parent) : undefined, by: olivia }))
  wiki.attach(ids.get('Order limits')!, 'limits.csv', 'customer,limit\nnew,500\nknown,5000\n')
  const secret = space.addPage({ title: 'Prices of suppliers', parent: ids.get('Shop handbook'), body: '<p>Only the owner and the reader see this page.</p>', by: olivia })
  wiki.restrict(secret, [{ person: olivia }, { person: reader }])
  wiki.space('TEAM', 'Team notes', { readers: [{ person: eddie }] }).addPage({ title: 'Not for the reader', body: '<p>The connection does not see this space.</p>', by: eddie })
}

function fillGraph(graph: FakeGraph): void {
  const { reader, wide } = DEV_SHAREPOINT
  graph.app({ clientId: reader.clientId, name: reader.name, secret: reader.secret, permissions: ['Sites.Selected'] })
  graph.app({ clientId: wide.clientId, name: wide.name, secret: wide.secret, permissions: ['Sites.FullControl.All', 'GroupMember.Read.All', 'Files.ReadWrite.All'] })
  const olivia = graph.person('Olivia Owner', 'owner@acme.test')
  const mia = graph.person('Mia Member', 'member@acme.test')
  const victor = graph.person('Victor Viewer', 'viewer@acme.test')
  const service = graph.group('Customer service', [mia, victor])
  const handbook = graph.site('/sites/handbook', 'Handbook')
  handbook.grant(reader.clientId, 'read')
  const documents = handbook.library('Documents')
  for (const [path, text] of RULES) documents.addFile(path, text, { by: olivia })
  documents.permissions('Customer service', [{ group: service }, { person: olivia, role: 'owner' }])
  documents.permissions('Security', [{ person: olivia, role: 'owner' }])
  const policies = handbook.library('Policies', { drafts: true })
  policies.addFile('Data protection.md', '# Data protection\n\nPersonal data of a customer is deleted 3 years after the last order.\n', { by: olivia })
  policies.addFile('Travel (draft).md', '# Travel\n\nNot decided yet.\n', { by: olivia, published: false })
  // a site the reader was not given
  graph.site('/sites/people', 'People').library('Documents').addFile('Salaries.md', '# Salaries\n\nThe connection does not see this file.\n')
}

// ── commands ───────────────────────────────────────────────────────────────

type Input = Record<string, any>
type PersonRef = { person: string } | { group: string }

class BadCommand extends Error {}

function commandsOf(docs: FakeDocuments): Record<string, { takes: string; run(input: Input): unknown }> {
  const { graph, server } = docs
  const people = new Map<string, FakePerson>()
  const groups = new Map<string, FakeGroup>()
  const need = <T>(value: T | null | undefined, what: string): T => {
    if (value === undefined || value === null || value === '') throw new BadCommand(`${what} is missing`)
    return value
  }
  const personOf = (email: string): FakePerson => {
    const known = people.get(email)
    if (known) return known
    const made = graph.person(email.split('@')[0]!, email)
    people.set(email, made)
    return made
  }
  const groupOf = (name: string): FakeGroup => {
    const group = groups.get(name)
    if (!group) throw new BadCommand(`there is no group ${name}: make it with /_dev/group`)
    return group
  }
  const libraryOf = (i: Input) => graph.site(need(i.site, 'site'), i.site.split('/').at(-1)).library(need(i.library, 'library'), { drafts: i.drafts === true })
  const wikiOf = (i: Input) => (i.product === 'datacenter' ? docs.dataCenter : docs.cloud)
  const wikiPerson = (i: Input, email: string) => wikiOf(i).person(email.split('@')[0]!, email)
  const readersOf = (i: Input, readers: unknown[]): Array<Exclude<Reader, { anonymous: true }>> => (readers as string[]).map(email => ({ person: wikiPerson(i, email) }))
  const grantOf = (g: Input): ItemGrant =>
    'person' in g ? { person: personOf(g.person), role: g.role } : 'group' in g ? { group: groupOf(g.group), role: g.role } : 'link' in g && g.people ? { link: g.link, type: g.type, people: (g.people as string[]).map(personOf) } : (g as ItemGrant)

  return {
    app: { takes: '{ clientId, secret?, certificate?, permissions: ["Sites.Selected"], remove? }: an app registration', run: i => (i.remove ? graph.removeApp(need(i.clientId, 'clientId')) : graph.app({ clientId: need(i.clientId, 'clientId'), name: i.name, secret: i.secret, certificate: i.certificate, secretExpiresAt: i.secretExpiresAt, permissions: need(i.permissions, 'permissions') })) },
    site: {
      takes: '{ site, name?, app?, role?: "read" | "write" | "owner" | "fullcontrol" | null }: a site, and the role an app has on it',
      run(i) {
        const site = graph.site(need(i.site, 'site'), i.name ?? i.site.split('/').at(-1))
        if (i.app) site.grant(i.app, (i.role === undefined ? 'read' : i.role) as SiteRole | null)
        return { id: site.id, address: site.address }
      },
    },
    library: {
      takes: '{ site, library, drafts?, files?, perFolder?, levels?, types?, among?, size?, expireMarkers? }: a library, and thousands of made-up files in it',
      run(i) {
        const library = libraryOf(i)
        const made = i.files ? library.fill({ files: i.files, perFolder: i.perFolder, levels: i.levels, types: i.types, among: i.among, size: i.size }) : []
        if (i.expireMarkers) library.expireMarkers()
        return { id: library.id, made: made.length, files: library.fileIds().length }
      },
    },
    file: {
      takes: '{ site, library, path, content? | rename? | moveTo? | publish? | remove?, grants?: [{ person | group | link | everyoneExceptExternal, role? }] | null }: adds, changes or removes a file or folder',
      run(i) {
        const library = libraryOf(i)
        const path = need(i.path, 'path')
        let id: string | null = null
        try {
          id = library.idOf(path)
        } catch {
          if (i.content === undefined) throw new BadCommand(`there is no ${path}`)
        }
        if (i.content !== undefined) {
          if (id) library.change(path, i.content)
          else id = library.addFile(path, i.content, { published: i.publish })
        } else if (i.publish) library.publish(path)
        if (i.grants !== undefined) library.permissions(path, i.grants === null ? null : (i.grants as Input[]).map(grantOf))
        if (i.moveTo !== undefined) library.move(path, i.moveTo)
        else if (i.rename) library.rename(path, i.rename)
        else if (i.remove) library.remove(path)
        return { id }
      },
    },
    group: {
      takes: '{ name, members: [{ person: email } | { group: name }] }: a group of Microsoft Entra ID',
      run(i) {
        const group = graph.group(need(i.name, 'name'), (need(i.members, 'members') as PersonRef[]).map(m => ('person' in m ? personOf(m.person) : groupOf(m.group))))
        groups.set(i.name, group)
        return { id: group.id }
      },
    },
    space: {
      takes: '{ product: "cloud" | "datacenter", space, name?, pages?, levels?, perPage?, readers?: [email] }: a space, and a tree of made-up pages in it',
      run(i) {
        const space = wikiOf(i).space(need(i.space, 'space'), i.name ?? i.space)
        if (i.readers) wikiOf(i).spaceReaders(i.space, readersOf(i, i.readers))
        return { id: space.id, key: space.key, pages: i.pages ? space.fill({ pages: i.pages, levels: i.levels, perPage: i.perPage }) : [] }
      },
    },
    page: {
      takes: '{ product, space, title, body?, parent?, labels?, status? } adds a page; { product, id, title?, body?, status?, label?, readers?: [email] | null, attach?: { name, content }, remove? } changes one',
      run(i) {
        const wiki = wikiOf(i)
        if (!i.id) return { id: wiki.space(need(i.space, 'space'), i.space).addPage({ title: need(i.title, 'title'), body: i.body, parent: i.parent, labels: i.labels, status: i.status }) }
        if (i.title !== undefined || i.body !== undefined) wiki.change(i.id, { title: i.title, body: i.body })
        if (i.status) wiki.status(i.id, i.status as PageStatus)
        if (i.label) wiki.label(i.id, i.label)
        if (i.readers !== undefined) wiki.restrict(i.id, i.readers === null ? null : readersOf(i, i.readers))
        if (i.attach) wiki.attach(i.id, i.attach.name, i.attach.content)
        if (i.remove) wiki.remove(i.id)
        return { id: i.id }
      },
    },
    token: {
      takes: '{ product, token, person: email, scopes?, editor?, admin?, expiresAt?, revoke? }: a token of a Confluence account (Cloud: with scopes for api.atlassian.com, without them for the site)',
      run(i) {
        if (i.revoke) return wikiOf(i).revoke(need(i.token, 'token'))
        const email = need(i.person, 'person') as string
        wikiOf(i).token(need(i.token, 'token'), { account: wikiOf(i).person(email.split('@')[0]!, email, { editor: i.editor === true, admin: i.admin === true }), scopes: i.scopes, expiresAt: i.expiresAt })
      },
    },
    fail: {
      takes: '{ match: { method?, host?, path?, skip?, times? }, fault: { kind: "status", status, retryAfter? } | { kind: "slow", ms } | { kind: "cut", afterBytes? } } orders a failure; { clear: true } takes every one back',
      run(i) {
        if (i.clear) return server.clearFaults()
        const fault = need(i.fault, 'fault') as SourceFault
        if (!['status', 'slow', 'cut'].includes(fault.kind)) throw new BadCommand('fault.kind is status, slow or cut')
        server.fail((i.match ?? {}) as FaultMatch, fault)
      },
    },
  }
}

/** The server under its own name: health, what is in it, and the commands. */
function ownPages(docs: () => FakeDocuments): SourceFake {
  const json = (status: number, body: object) => ({ status, body })
  let commands: ReturnType<typeof commandsOf> | null = null
  return {
    answersFor: host => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host),
    failure: status => json(status, { error: 'ordered' }),
    handle(request) {
      const { pathname } = request.url
      if (pathname === '/healthz') return json(200, { ok: true })
      const { graph, cloud, dataCenter, server } = docs()
      commands ??= commandsOf(docs())
      if (pathname === '/_dev' && request.method === 'GET') {
        return json(200, {
          sharepoint: { tenant: graph.tenantName, tenantId: graph.tenantId, site: `https://${graph.host}/sites/handbook`, apps: DEV_SHAREPOINT },
          confluenceCloud: { address: cloud.address, cloudId: cloud.cloudId, email: DEV_CONFLUENCE.email, token: DEV_CONFLUENCE.cloudToken, space: 'SHOP' },
          confluenceDataCenter: { address: dataCenter.address, token: DEV_CONFLUENCE.dataCenterToken, space: 'SHOP' },
          commands: Object.fromEntries(Object.entries(commands).map(([name, c]) => [`POST /_dev/${name}`, c.takes])),
        })
      }
      if (pathname === '/_dev/requests' && request.method === 'GET') return json(200, { requests: server.requests, mostAtOnce: server.mostAtOnce, last: server.seen.filter(s => !/^(127\.0\.0\.1|localhost)/.test(s.host)).slice(-200) })
      const command = commands[/^\/_dev\/(\w+)$/.exec(pathname)?.[1] ?? '']
      if (!command) return json(404, { error: 'not here: GET /_dev lists the commands' })
      if (request.method !== 'POST') return json(405, { error: `POST ${pathname} takes ${command.takes}` })
      try {
        return json(200, (command.run(JSON.parse(Buffer.from(request.body).toString() || '{}') as Input) as object | undefined) ?? { ok: true })
      } catch (error) {
        return json(400, { error: (error as Error).message, takes: command.takes })
      }
    },
  }
}

export async function startFakeDocuments(options: { port?: number; hostname?: string } = {}): Promise<FakeDocuments> {
  const graph = createFakeGraph()
  const cloud = createFakeConfluence()
  const dataCenter = createFakeConfluence({ product: 'datacenter' })
  fillGraph(graph)
  fillConfluence(cloud)
  fillConfluence(dataCenter)
  let docs: FakeDocuments | null = null
  const server = await serveSources([graph, cloud, dataCenter, ownPages(() => docs!)], { port: options.port ?? FAKE_DOCUMENTS_PORT, hostname: options.hostname })
  docs = { server, graph, cloud, dataCenter }
  return docs
}

export function parseArgs(argv: readonly string[], env: Record<string, string | undefined> = process.env): { port: number } {
  let port = Number(env.NEXGILE_DEV_DOCUMENTS_PORT || FAKE_DOCUMENTS_PORT)
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--port') throw new Error(`unknown option ${argv[i]}`)
    port = Number(argv[++i])
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port ${port} is not a port number`)
  return { port }
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('fake-documents')
  const { port } = parseArgs(process.argv.slice(2))
  const docs = await startFakeDocuments({ port })
  console.log(`[fake-documents] listening on ${docs.server.url}: Microsoft ${docs.graph.tenantName}, ${docs.cloud.address} and ${docs.dataCenter.address} (made up); what to enter in Nexgile and the commands: ${docs.server.url}/_dev`)
  const stop = async () => {
    await docs.server.stop()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`[fake-documents] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
