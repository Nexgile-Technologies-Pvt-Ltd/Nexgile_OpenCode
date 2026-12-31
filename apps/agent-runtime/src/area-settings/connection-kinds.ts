/**
 * What each kind of connection means for whoever may save one on a page (CNX-1, #2009): the switch that it needs, every address to which something
 * is sent, and where its secret and the texts of runs go. A further kind is one more entry here, and its form comes from the schema of its settings.
 */
import { isIP } from 'node:net'
import { APPS } from '@nexgile/agent-connectors/all'
import { openApp } from '@nexgile/agent-runtime/connectors/app'
import { addressOf, type CompanyIndexSettings } from '@nexgile/agent-runtime/connectors/company-index'
import { type FactGraphSettings, WAY_OF_GRAPH } from '@nexgile/agent-runtime/connectors/fact-graph'
import { type GitSettings, gitWayOf, USUAL_BRANCHES, USUALLY_NEVER, USUALLY_NOT_IN_CODE } from '@nexgile/agent-runtime/connectors/git'
import { signInAddresses } from '@nexgile/agent-runtime/connectors/mcp'
import { filesOfMirror, type Mirror, type SearchName, USUAL_PLACE, USUALLY_HIDDEN } from '@nexgile/agent-runtime/connectors/web'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { isRepositoryOf } from '@nexgile/agent-runtime/git'
import { isOfSites } from '@nexgile/agent-spec/schema'
import { GRAPH_HOST, siteOf } from '@nexgile/agent-runtime/connectors/document-systems'
import { wayOfDatabase, wayOfDocuments } from '@nexgile/agent-connectors/secrets'
import type { ConnectionSettings } from '../connectors-part.ts'
import type { AreaFeature } from '../features.ts'

export interface NamedAddress {
  /** Its place in the value. */
  path: string[]
  /** Null: it is none of one machine. */
  address: string | null
  /** Where somebody says that the way there is encrypted, when the address does not say it itself. */
  encryptedBy?: string[]
  /** The name stands for several machines, which are listed in the DNS under this one. */
  servers?: string
}
type Way = Array<[string[], unknown]>

export interface KindOfPages {
  switch: AreaFeature
  addresses(settings: JsonObject): NamedAddress[]
  /** Where a secret and the texts of runs go, and how that is protected: without the number of a client, which is no secret and leads nowhere. */
  way(settings: JsonObject): Way
  /** Hosts of which the settings say that they lie in the network of the Runtime. The settings file has to name each of them. */
  inside?(settings: JsonObject): Array<{ path: string[]; host: string }>
  /** The host at which the Runtime signs in as its own machine. Null: it does not. */
  machineAt?(settings: JsonObject): string | null
  /** What else a second administrator has to agree to, although it leads to the same place: it lets more happen there, or tells the other side more. */
  allowsMore?(from: JsonObject, to: JsonObject): Problem[]
}
interface Problem {
  path: string[]
  message: string
}

/** `{ oauth: { client_id: … } }` without the client, and a service account without the people in whose names it works (`appAllowsMore`). */
function signInWay(signIn: unknown): unknown {
  const [way, given] = typeof signIn === 'object' && signIn !== null ? Object.entries(signIn)[0]! : [signIn, null]
  const { client_id: _, acts_for: __, ...client } = (typeof given === 'object' && given !== null ? given : { given }) as JsonObject
  return [way, client]
}

/** How it signs in, with what stands behind that: `{ program: { … } }`. A key has nothing. */
const wayIn = ({ sign_in: signIn }: JsonObject): [way: string, given: JsonObject] | null => (typeof signIn === 'object' && signIn !== null ? (Object.entries(signIn)[0] as [string, JsonObject] | undefined) ?? null : null)
/** In whose names or in which mailboxes it works. It stays the same account, and keeps its secret, whoever stands here. */
const peopleOf = (settings: JsonObject): string[] => (wayIn(settings)?.[1]?.acts_for as string[] | undefined) ?? []
/** The ways whose secret can reach everybody over there, whoever stands on the list. An account of a person or of the area reaches only what somebody has opened to it. */
const REACHES_ALL: readonly string[] = ['service_account', 'program', 'certificate']
/** One administrator alone neither names more people behind a key that reaches all of them, nor takes a person out of what waits for a yes. */
const appAllowsMore = (from: JsonObject, to: JsonObject): Problem[] => [...worksForMore(from, to), ...asksFewer(from, to)]
function asksFewer(from: JsonObject, to: JsonObject): Problem[] {
  const before = new Set((from.asks_nobody as string[] | undefined) ?? [])
  const added = ((to.asks_nobody as string[] | undefined) ?? []).filter((one) => !before.has(one))
  if (added.length === 0) return []
  return [{ path: ['settings', 'asks_nobody'], message: `has more in it: nobody would be asked before ${added.slice(0, 3).map((one) => `"${one}"`).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''} any longer` }]
}
/** Its key reaches everybody over there. */
function worksForMore(from: JsonObject, to: JsonObject): Problem[] {
  const [way] = wayIn(to) ?? []
  // another way leads elsewhere, and that is said already
  if (way === undefined || !REACHES_ALL.includes(way) || wayIn(from)?.[0] !== way) return []
  const before = new Set(peopleOf(from).map((one) => one.toLowerCase()))
  const added = peopleOf(to).filter((one) => !before.has(one.toLowerCase()))
  if (added.length === 0) return []
  return [{ path: ['settings', 'sign_in', way, 'acts_for'], message: `has more in it: it would work in the name of ${added.slice(0, 3).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}, too` }]
}
/** Who it is over there: the secret of one is never given to another. */
export function identityOf(settings: JsonObject): string {
  const [way, given] = wayIn(settings) ?? []
  if (way === undefined || way === 'service_account') return way ?? JSON.stringify(settings.sign_in)
  const { acts_for: _, ...client } = given ?? {}
  return JSON.stringify({ [way]: client })
}

/** A service with an address of its own. */
const service = (own: KindOfPages['switch']): KindOfPages => ({
  switch: own,
  addresses: ({ url, sign_in: signIn, openapi }) => [
    { path: ['settings', 'url'], address: url as string },
    ...signInAddresses(signIn).map(([path, address]) => ({ path: ['settings', ...path], address })),
    // a path behind the address stays with it
    ...(typeof openapi === 'string' && !openapi.startsWith('/') ? [{ path: ['settings', 'openapi'], address: openapi }] : []),
  ],
  way: ({ url, sign_in: signIn, tls, ca, client_certificate: shows }) => [
    [['settings', 'url'], url], [['settings', 'sign_in'], signInWay(signIn)], [['settings', 'tls'], tls ?? 'verify'],
    // who may say that the system is the right one, and what it is shown
    [['settings', 'ca'], ca ?? null], [['settings', 'client_certificate'], shows ?? false],
  ],
})

/** What may be the name of one machine. A driver reads more into other signs, such as a second machine behind a comma. */
const MACHINE = /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/i
const ofWay = (settings: JsonObject, name: string): string => String(wayOfDatabase(settings).find(([field]) => field === name)![1])
/** Of a database: `https:` stands for an encrypted line, because the rules for addresses speak of that. */
const databaseAddress = (settings: JsonObject): string | null => hostAddress(ofWay(settings, 'host'), settings)
function hostAddress(name: string, { port, tls }: JsonObject): string | null {
  if (isIP(name) === 0 && !MACHINE.test(name)) return null
  const address = `${tls === 'off' ? 'http' : 'https'}://${isIP(name) === 6 ? `[${name}]` : name}${port === undefined ? '' : `:${String(port)}`}`
  return URL.canParse(address) ? address : null
}

/** Beside the host: where a warehouse in the cloud asks for its token or its password. */
const SIGN_IN_OF_DATABASE = ['token_url', 'credentials_url', 'sts_url', 'sign_in_url']
/** The identity or the ticket that the machine of the Runtime has. */
const OF_MACHINE: ReadonlySet<string> = new Set(['machine', 'kerberos'])

/** More skills are none of it: each one has its rules in the package that uses it. */
function agentAllowsMore(from: JsonObject, to: JsonObject): Problem[] {
  const [before, after] = [from, to].map(({ skills = {}, hide = [], signed = false }) => ({ skills: skills as Record<string, string>, hide: hide as string[], signed })) as [AgentRules, AgentRules]
  const told = before.hide.filter((shape) => !after.hide.includes(shape))
  return [
    ...(before.signed && !after.signed ? [{ path: ['settings', 'signed'], message: 'is gone: a card that nobody has signed would be used' }] : []),
    ...(told.length > 0 ? [{ path: ['settings', 'hide'], message: `has less in it: the other agent would be told ${told.join(', ')}` }] : []),
    ...Object.entries(after.skills).flatMap(([id, way]) => (way === 'reads' && Object.hasOwn(before.skills, id) && before.skills[id] === 'changes' ? [{ path: ['settings', 'skills', id], message: 'would only read, and it counts as a change now' }] : [])),
  ]
}
/** Of an index over HTTP. A store at Google is named by its project and its region, and answers at an address of Google. */
const placeOfIndex = (settings: JsonObject): string => addressOf(settings as unknown as CompanyIndexSettings)
/** Which parts somebody sees is what the field of the rights says, or that there is none. Another index or another base brings other parts to other people. */
function indexAllowsMore(from: JsonObject, to: JsonObject): Problem[] {
  const [before, after] = [from, to].map((settings) => ({ ...settings, field: (settings.fields as JsonObject | undefined)?.rights ?? null })) as [IndexRules, IndexRules]
  const isOpened = after.open_to_all !== undefined && before.open_to_all === undefined
  const isOther = (name: 'field' | 'rights' | 'everybody') => (before[name] ?? null) !== (after[name] ?? null)
  const says = 'is not what holds now, and it decides who sees which part'
  return [
    ...(before.base !== after.base ? [{ path: ['settings', 'base'], message: 'is another knowledge base: whoever searches there would see what stands in this index' }] : []),
    ...(before.use !== after.use ? [{ path: ['settings', 'use'], message: after.use === 'write' ? 'is "write": the Runtime would make an index there, and send the vectors of the documents to it' : 'is "read": agents would search in what the company has there, and not in the documents of the knowledge base' }] : []),
    ...(after.texts !== undefined && before.texts === undefined && before.use === after.use ? [{ path: ['settings', 'texts'], message: 'lets the texts of the documents lie in the store, too. Only vectors are there now' }] : []),
    ...(isOpened ? [{ path: ['settings', 'open_to_all'], message: 'opens the index: everybody who may search in the knowledge base would see all of it' }] : []),
    ...(!isOpened && isOther('field') ? [{ path: ['settings', 'fields', 'rights'], message: says }] : []),
    ...(!isOpened && isOther('rights') ? [{ path: ['settings', 'rights'], message: says }] : []),
    ...(!isOpened && isOther('everybody') ? [{ path: ['settings', 'everybody'], message: says }] : []),
    ...(before.ask_as_person !== after.ask_as_person && !isOpened && !isOther('field') ? [{ path: ['settings', 'ask_as_person'], message: says }] : []),
    ...(after.open_to_all !== undefined && !isOpened && before.index !== after.index ? [{ path: ['settings', 'index'], message: 'is another index, and everybody who may search in the knowledge base would see all of it' }] : []),
  ]
}
interface IndexRules {
  base: string
  use: string
  index?: string
  open_to_all?: unknown
  texts?: unknown
  field: string | null
  rights?: string
  everybody?: string
  ask_as_person?: true
}

/** Whoever reaches that database sees every fact in it, and what an administrator opens of it is seen by everybody who may search in the knowledge base. */
function graphAllowsMore(from: FactGraphSettings, to: FactGraphSettings): Problem[] {
  const seen = ({ reads }: FactGraphSettings): string[] => [
    ...Object.values(reads?.kinds ?? {}).flatMap(({ label, name, shows = [] }) => [label, ...[name, ...shows].map((property) => `${label}.${property}`)]),
    ...Object.values(reads?.links ?? {}).flatMap(({ type, from: a, to: b, shows = [] }) => { const way = `${type} from ${reads!.kinds[a]?.label} to ${reads!.kinds[b]?.label}`; return [way, ...shows.map((property) => `${way}, ${property}`)] }),
  ]
  const [before, added] = [new Set(seen(from)), seen(to)]
  const more = added.filter((one) => !before.has(one))
  return [
    ...(from.base !== to.base ? [{ path: ['settings', 'base'], message: 'is another knowledge base: its facts would lie there, and whoever searches in it would see what stands in this graph' }] : []),
    ...(to.keeps && !from.keeps ? [{ path: ['settings', 'keeps'], message: 'is new: the facts would lie there, with the words of the documents, and everybody who may read in this database could see all of them' }] : []),
    ...(more.length > 0 ? [{ path: ['settings', 'reads'], message: `has more in it: agents would see ${named(more)}` }] : []),
  ]
}

/** A site more is one that nobody of the area has looked at. The account may read it, and sources could take what is in it. */
function documentsAllowMore(from: JsonObject, to: JsonObject): Problem[] {
  const [before, after] = [from, to].map(({ sites = [] }) => (sites as string[]).map(siteOf)) as [string[], string[]]
  const added = after.filter((one) => !before.includes(one))
  return added.length === 0 ? [] : [{ path: ['settings', 'sites'], message: `has more in it: ${named(added)}` }]
}

interface AgentRules {
  skills: Record<string, string>
  hide: string[]
  signed: unknown
}

/** Where it answers: the server itself, and its programming interface when that is another machine. */
const placesOfGit = (settings: JsonObject): string[] => {
  const { site, url } = gitWayOf(settings as unknown as GitSettings)
  return [...new Set([site, new URL(url).host === new URL(site).host ? site : url])]
}
/** One more repository is one that nobody of the area has looked at, and with a rule less, agents change more there. */
function gitAllowsMore(from: JsonObject, to: JsonObject): Problem[] {
  const [before, after] = [from, to].map(({ repositories, branches = USUAL_BRANCHES, never = USUALLY_NEVER, hide = USUALLY_NOT_IN_CODE }) => ({ repositories, branches, never, hide }) as unknown as GitRules) as [GitRules, GitRules]
  const added = after.repositories.filter((one) => !before.repositories.some((other) => other.toLowerCase() === one.toLowerCase()) && !(one !== '*' && isRepositoryOf(one.replace(/\/\*$/, '/x'), before.repositories.filter((other) => other === '*' || other.endsWith('/*')))))
  const [free, told] = [before.never.filter((one) => !after.never.includes(one)), before.hide.filter((one) => !after.hide.includes(one))]
  return [
    ...(added.length > 0 ? [{ path: ['settings', 'repositories'], message: `has more in it: ${named(added)}` }] : []),
    ...(after.branches.startsWith(before.branches) ? [] : [{ path: ['settings', 'branches'], message: `is another one: agents could push to branches that begin with "${after.branches}"` }]),
    ...(free.length > 0 ? [{ path: ['settings', 'never'], message: `has less in it: agents could change ${named(free)}` }] : []),
    ...(told.length > 0 ? [{ path: ['settings', 'hide'], message: `has less in it: a push could hold ${told.join(', ')}` }] : []),
  ]
}
interface GitRules {
  repositories: string[]
  branches: string
  never: string[]
  hide: string[]
}

const placeOfSearch = ({ search, url }: JsonObject): string => (typeof url === 'string' ? url : USUAL_PLACE[search as SearchName].url)

/** A site more is one that nobody of the area has looked at, and with a rule less, more leaves the area. */
function webAllowsMore(from: JsonObject, to: JsonObject): Problem[] {
  const [before, after] = [from, to].map(({ sites, never = [], inside = [], forms = [], hide = USUALLY_HIDDEN, browser = false, sign_ins = {}, programs = false, packages = {} }) => ({ sites, never, inside, forms, hide, browser, sign_ins, programs, packages }) as unknown as WebRules) as [WebRules, WebRules]
  const lost = (now: readonly string[], then: readonly string[]) => then.filter((one) => !now.includes(one))
  const more = (['sites', 'inside', 'forms'] as const).flatMap((field) => {
    const added = after[field].filter((one) => !isOfSites(one.replace(/^\*\./, '_.'), before[field]) && !before[field].includes(one))
    return added.length === 0 ? [] : [{ path: ['settings', field], message: `has more in it: ${named(added)}` }]
  })
  const accounts = Object.entries(after.sign_ins).flatMap(([site, { name }]) => (before.sign_ins[site]?.name === name ? [] : [`${name} on ${site}`]))
  const [seen, told] = [lost(after.never, before.never), lost(after.hide, before.hide)]
  return [
    ...more,
    ...(seen.length > 0 ? [{ path: ['settings', 'never'], message: `has less in it: ${named(seen)} could be opened` }] : []),
    ...(told.length > 0 ? [{ path: ['settings', 'hide'], message: `has less in it: a search could say ${told.join(', ')}` }] : []),
    ...(after.browser && !before.browser ? [{ path: ['settings', 'browser'], message: 'is new: pages would be opened in a browser, too' }] : []),
    ...(accounts.length > 0 ? [{ path: ['settings', 'sign_ins'], message: `has more in it: an agent could sign in as ${named(accounts)}` }] : []),
    ...(after.programs && !before.programs ? [{ path: ['settings', 'programs'], message: 'is new: commands of an agent could reach the sites, too' }] : []),
    ...Object.entries(after.packages).flatMap(([kind, mirror]) => mirrorAllowsMore(before.packages[kind], mirror).map((message) => ({ path: ['settings', 'packages', kind], message }))),
  ]
}
/** A package brings a program of somebody else, and another place could give another one for the same name. */
function mirrorAllowsMore(before: Mirror | undefined, after: Mirror): string[] {
  if (!before) return ['is new: agents could install packages from there']
  const added = after.only && before.only ? after.only.filter((one) => !before.only!.includes(one)) : []
  const hosts = filesOfMirror(after).filter((one) => !filesOfMirror(before).includes(one))
  return [
    ...(before.address === after.address ? [] : ['has another address: the packages would come from there']),
    ...(before.only && !after.only ? ['has no list of names any more: every package could be installed'] : added.length > 0 ? [`has more in it: ${named(added)}`] : []),
    ...(hosts.length > 0 && before.address === after.address ? [`has more in it: files could come from ${named(hosts)}`] : []),
    ...(after.login && after.login.name !== before.login?.name ? [`has another account: ${after.login.name}`] : []),
  ]
}
const named = (all: readonly string[]): string => `${all.slice(0, 3).join(', ')}${all.length > 3 ? ` and ${all.length - 3} more` : ''}`
interface WebRules {
  sites: string[]
  never: string[]
  inside: string[]
  forms: string[]
  hide: string[]
  browser: boolean
  sign_ins: Record<string, { name: string }>
  programs: boolean
  packages: Record<string, Mirror>
}

/** Whether a folder is the other one, or lies below it. One without "/" in front begins where the account begins, and nobody here knows where that is. */
function isBelow(folder: string, above: string): boolean {
  const [own, other] = [folder, above].map((path) => path.replace(/^\.(\/|$)/, '').replace(/\/+$/, '')) as [string, string]
  if (other === '') return folder.startsWith('/') === above.startsWith('/')
  return own === other || own.startsWith(`${other}/`)
}
/** More files than before, or a change of them. `at`: where the two fields stand. */
function filesAllowMore(from: JsonObject | undefined, to: JsonObject | undefined, at: string[]): Problem[] {
  if (!to) return []
  if (!from) return [{ path: at, message: 'is new: agents would reach files there' }]
  return [
    ...(isBelow(to.folder as string, from.folder as string) ? [] : [{ path: [...at, 'folder'], message: 'does not lie below the folder that holds now' }]),
    ...(to.may_write === true && from.may_write !== true ? [{ path: [...at, 'may_write'], message: 'is on: agents would change files there, and now they only read them' }] : []),
  ]
}

const http = service('connections')
const agent = service('a2a')

const KINDS = {
  // an agent of another platform: beside its card, the host where it works
  a2a: {
    switch: agent.switch,
    addresses: (settings) => [...agent.addresses(settings), ...(typeof settings.agent_at === 'string' ? [{ path: ['settings', 'agent_at'], address: settings.agent_at }] : [])],
    way: (settings) => [...agent.way(settings), [['settings', 'agent_at'], settings.agent_at ?? null]],
    allowsMore: agentAllowsMore,
  },
  app: {
    switch: 'connections',
    addresses(settings) {
      const open = openApp(settings)
      if (!open) return []
      const path = ['settings', settings.made_up !== undefined ? 'made_up' : settings.fields !== undefined ? 'fields' : 'app']
      // a server of the company is named in a field of its own, and what is wrong with it stands there. Several addresses lead to it, and once is enough
      const servers = settings.made_up === undefined ? Object.entries(settings.fields ?? {}).map(([field, value]) => ({ field, host: String(value).split('/')[0]!.toLowerCase() })) : []
      const all = [open.url, ...Object.values(open.addresses), ...signInAddresses(open.sign_in).map(([, address]) => address)].map((address) => {
        const { host } = new URL(address)
        // the name of a company can be the first part of it: `acme` of acme.sharepoint.com
        return { address, host, field: servers.find((one) => one.host === host || (one.host !== '' && host.startsWith(`${one.host}.`)))?.field }
      })
      return all.filter((one, at) => all.findIndex((other) => other.address === one.address || (one.field !== undefined && other.field === one.field && other.host === one.host)) === at).map(({ address, field }) => ({ path: field === undefined ? path : [...path, field], address }))
    },
    way: ({ app, sign_in: signIn, fields, made_up, tls, ca }) => [
      [['settings', 'app'], app], [['settings', 'sign_in'], signInWay(signIn)], [['settings', 'fields'], fields ?? {}], [['settings', 'made_up'], made_up ?? null], [['settings', 'tls'], tls ?? 'verify'],
      [['settings', 'ca'], ca ?? null],
    ],
    allowsMore: appAllowsMore,
  },
  // an account that only reads. The clouds have addresses that the Runtime knows, and no setting leads to another one
  document_system: {
    switch: 'knowledge',
    addresses: ({ url }) => (typeof url === 'string' ? [{ path: ['settings', 'url'], address: url }] : []),
    way: (settings) => wayOfDocuments(settings).map(([field, value]) => [['settings', field], value]),
    machineAt: ({ sign_in: signIn }) => (typeof signIn === 'object' && signIn !== null && 'machine' in signIn ? GRAPH_HOST : null),
    allowsMore: documentsAllowMore,
  },
  // the repositories in which agents work: who signs in there may push
  git: {
    switch: 'connections',
    addresses: (settings) => placesOfGit(settings).map((address) => ({ path: ['settings', settings.url === undefined ? 'server' : 'url'], address })),
    way: (settings) => [
      [['settings', 'server'], settings.server], [['settings', 'url'], placesOfGit(settings)[0]!], [['settings', 'sign_in'], signInWay(settings.sign_in ?? 'token')], [['settings', 'tls'], settings.tls ?? 'verify'], [['settings', 'ca'], settings.ca ?? null],
    ],
    allowsMore: gitAllowsMore,
  },
  // where the facts of a knowledge base lie, or what is asked together with them: a database
  graph: {
    switch: 'knowledge_facts',
    addresses: (settings) => [{ path: ['settings', 'host'], address: hostAddress(String(settings.host), settings), encryptedBy: ['settings', 'tls'] }],
    way: (settings) => WAY_OF_GRAPH.map((field) => [['settings', field], settings[field] ?? (field === 'tls' ? 'verify' : null)]),
    allowsMore: (from, to) => graphAllowsMore(from as unknown as FactGraphSettings, to as unknown as FactGraphSettings),
  },
  http,
  // where the parts of a knowledge base are searched: a service with an address, or a database
  index: {
    switch: 'outside_index',
    addresses: (settings) => (settings.project !== undefined ? [{ path: ['settings', settings.url === undefined ? 'project' : 'url'], address: placeOfIndex(settings) }] : settings.host === undefined ? http.addresses(settings) : [{
      path: ['settings', 'host'], address: hostAddress(String(settings.host), settings), encryptedBy: ['settings', 'tls'],
      // without a port it is the name of a cluster
      ...(settings.store === 'mongodb-atlas' && settings.port === undefined && { servers: `_mongodb._tcp.${settings.host}` }),
    }]),
    way: ({ store, project, region, host, port, database, user, ...settings }) => [
      [['settings', 'store'], store], ...http.way(settings).filter(([path]) => path[1] !== 'client_certificate'),
      [['settings', 'project'], project ?? null], [['settings', 'region'], region ?? null],
      [['settings', 'host'], host ?? null], [['settings', 'port'], port ?? null], [['settings', 'database'], database ?? null], [['settings', 'user'], user ?? null],
    ],
    machineAt: ({ sign_in: signIn, host, ...settings }) => (signIn === 'machine' || (typeof signIn === 'object' && signIn !== null && 'machine' in signIn) ? (host === undefined ? new URL(placeOfIndex(settings)).hostname : String(host)) : null),
    allowsMore: indexAllowsMore,
  },
  mcp: service('mcp'),
  servicenow: http,
  // the sites are words of a search, and nothing is sent there
  sharepoint: { ...http, allowsMore: (from, to) => filesAllowMore(from.files as JsonObject | undefined, to.files as JsonObject | undefined, ['settings', 'files']) },
  sftp: {
    switch: 'files',
    addresses: (settings) => [{ path: ['settings', 'host'], address: databaseAddress(settings) }],
    way: ({ host, port, user, sign_in: signIn, host_key: key, next_host_key: next }) =>
      Object.entries({ host, port: port ?? 22, user, sign_in: signIn ?? 'password', host_key: key, next_host_key: next ?? null }).map(([field, value]) => [['settings', field], value]),
    allowsMore: (from, to) => filesAllowMore(from, to, ['settings']),
  },
  sql: {
    switch: 'connections',
    addresses: (settings) => [
      { path: ['settings', 'host'], address: databaseAddress(settings), encryptedBy: ['settings', 'tls'] },
      ...SIGN_IN_OF_DATABASE.flatMap((field) => (typeof settings[field] === 'string' ? [{ path: ['settings', field], address: settings[field] }] : [])),
    ],
    way: (settings) => wayOfDatabase(settings).map(([field, value]) => [['settings', field], value]),
    machineAt: (settings) => (OF_MACHINE.has(ofWay(settings, 'sign_in')) ? ofWay(settings, 'host') : null),
  },
  web: {
    switch: 'web',
    // the sites are no address for a secret: whoever opens one of them says nothing there
    addresses: (settings) => [
      ...(settings.search === undefined ? [] : [{ path: ['settings', settings.url === undefined ? 'search' : 'url'], address: placeOfSearch(settings) }]),
      ...Object.entries((settings.packages ?? {}) as unknown as Record<string, Mirror>).map(([kind, { address }]) => ({ path: ['settings', 'packages', kind, 'address'], address })),
    ],
    way: (settings) => [[['settings', 'search'], settings.search ?? null], [['settings', 'url'], settings.search === undefined ? null : placeOfSearch(settings)], [['settings', 'tls'], settings.tls ?? 'verify']],
    inside: ({ inside = [] }) => (inside as string[]).map((host, at) => ({ path: ['settings', 'inside', String(at)], host })),
    allowsMore: webAllowsMore,
  },
  // it comes to the Runtime itself, with an access key
  worker: { switch: 'connections', addresses: () => [], way: () => [] },
} satisfies Record<ConnectionSettings['kind'], KindOfPages>

export const kindOfPages = (kind: ConnectionSettings['kind']): KindOfPages => KINDS[kind]

/**
 * What an administrator fills in for a ready system and what can be named like a key without being one: the "api_key" of a Trello app names the app and stands
 * in the address of every page where people agree. Only fields of which the description says what they look like, so that no secret of that system fits.
 */
const OPEN_FIELDS = new Set(Object.values(APPS).flatMap(({ settings = {} }) => Object.keys(settings).filter((name) => settings[name]!.pattern !== undefined)))
export const isOpenField = (path: ReadonlyArray<string | number>): boolean => path.length === 3 && path[0] === 'settings' && path[1] === 'fields' && OPEN_FIELDS.has(String(path[2]))

/** The switches that let a page save anything. */
export const SWITCHES_OF_PAGES: readonly AreaFeature[] = [...new Set(Object.values(KINDS).map((one) => one.switch))]

/** Whoever may be the machine may do in the cloud what the machine may do. */
export const isOfMachine = ({ sign_in: signIn }: JsonObject): boolean => typeof signIn === 'object' && signIn !== null && ((signIn as JsonObject).aws as JsonObject | undefined)?.access === 'machine'

/** What of a way is another one than before. */
export function otherWay(from: ConnectionSettings, to: ConnectionSettings): Problem[] {
  const message = 'is not what holds now'
  if (from.kind !== to.kind) return [{ path: ['kind'], message }]
  const before = KINDS[from.kind].way(from.settings)
  return KINDS[to.kind].way(to.settings).flatMap(([path, value], at) => (Bun.deepEquals(value, before[at]![1]) ? [] : [{ path, message }]))
}

/** What it would allow that it does not allow now. */
export const allowsMore = (from: ConnectionSettings, to: ConnectionSettings): Problem[] => (from.kind === to.kind ? (kindOfPages(to.kind).allowsMore?.(from.settings, to.settings) ?? []) : [])
