/**
 * SWI-4 (#2274): a whole company, copied. 25 people, groups in groups, a folder tree in a SharePoint library, a shared drive of Google and a
 * space of Confluence (Cloud and Data Center), with rights of every kind on folders and files; then 500 random changes over there, with
 * failures in the middle of the copying.
 *
 * - **Who may read:** for every person and every file (more than 5,000 pairs) the answer here is the one of the model below, which knows the rules
 *   of each system by itself and shares no code with the connectors: after the first copy, at the first answer after the hour that the guide
 *   names (docs/specs/knowledge.md, "Before an answer"), and after the daily reading also the other way round: who may, does.
 * - **Nothing lost, nothing doubled:** after each round every original is here once, with its newest text, its name and nothing that is gone.
 *
 * The random numbers have a seed, which a failure names: SEED=… runs the same company again. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS, KnowledgeConnection } from '@nexgile/platform-client'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeConfluence, type ConfluenceGroup, type ConfluencePerson, type ConfluenceSpace, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeGoogle, type FakeGoogleGroup } from '../../../test/fakes/fake-google-drive.ts'
import { createFakeGraph, type FakeGroup, type FakePerson, type ItemGrant } from '../../../test/fakes/fake-graph.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceFault, type SourceServer } from '../../../test/fakes/source-server.ts'
import { addMember, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { connectorsFor } from '../connectors/registry.ts'
import { SharePointConnector } from '../connectors/sharepoint.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { INGEST_JOB, READERS_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import { createReadingHandler, startDueReadings } from '../readers/daily.ts'
import { A, connected, depsWith, files, lastRun, log, nextJob, now, openSyncWorld, P, project, runJob, start, w } from './sync-world.ts'

setDefaultTimeout(process.env.ALL ? 3_600_000 : 900_000)

const PEOPLE = 25
const FILES = 52
const ROUNDS = 10
const CHANGES = 500
const SEED = Number(process.env.SEED ?? 2274)
let state = SEED
/** mulberry32 */
const random = () => {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}
const below = (n: number) => Math.floor(random() * n)
const one = <T>(list: readonly T[]): T => list[below(list.length)]!
const some = <T>(list: readonly T[], n: number): T[] => [...list].sort(() => random() - 0.5).slice(0, n)

// ── the company, as it is over there ─────────────────────────────────────────

/** People by their number; groups by name, which hold people and groups. */
type Who = number | string
const GROUPS = ['Staff', 'Payroll', 'Legal', 'Board', 'Outside'] as const
interface Node {
  key: string
  id: string
  name: string
  parent: Node | null
  isFolder: boolean
  text: string
  /** Rights of its own; null: those from above. */
  rights: Who[] | null
  /** Rights that a link gives, by the kind of link. */
  link: 'company' | 'anyone' | null
}
abstract class Place {
  nodes: Node[] = []
  groups = new Map<string, Set<Who>>(GROUPS.map((g) => [g, new Set<Who>()]))
  /** Who sees the place as a whole. */
  base: Who[] = []
  sourceId = ''
  /** Everybody of the company has an account there but the last three; these two are guests there. */
  readonly known = Array.from({ length: PEOPLE - 3 }, (_, i) => i)
  readonly guests = new Set([PEOPLE - 4, PEOPLE - 5])
  count = 0

  constructor(
    readonly kind: string,
    readonly hosts: readonly string[],
  ) {}
  abstract makeSource(): Promise<string>
  abstract add(n: Node): string
  abstract text(n: Node): void
  abstract rename(n: Node, name: string): void
  abstract move(n: Node, to: Node | null): void
  abstract remove(n: Node): void
  abstract rights(n: Node): void
  abstract group(name: string): void
  abstract everybody(): void
  /** Whether what somebody may read there is a file here too. */
  isFile(n: Node): boolean {
    return !n.isFolder
  }

  inGroup(who: number, group: string, seen = new Set<string>()): boolean {
    if (seen.has(group)) return false
    seen.add(group)
    return [...this.groups.get(group)!].some((m) => (typeof m === 'number' ? m === who : this.inGroup(who, m, seen)))
  }
  named = (who: number, list: readonly Who[]) => list.some((x) => (typeof x === 'number' ? x === who : this.inGroup(who, x)))
  abstract mayRead(who: number, n: Node): boolean
  live = () => this.nodes.filter((n) => this.isFile(n))
  folders = () => this.nodes.filter((n) => n.isFolder)
  path = (n: Node | null): string => (n === null ? '' : n.parent ? `${this.path(n.parent)}/${n.name}` : n.name)
  isIn = (n: Node | null, top: Node): boolean => n !== null && (n === top || this.isIn(n.parent, top))
}
const textOf = (n: { key: string }, version: number) => `# ${n.key}\n\nThe kingfisher of ${n.key} in version ${version}: mark-${n.key}-v${version}-end.\n`
const markOf = (text: string) => /mark-[\w-]+?-end/.exec(text)![0]

/** Some people and groups; mostly few. */
const whoever = (place: Place): Who[] => [...some(place.known, 1 + below(3)), ...(random() < 0.5 ? [one(GROUPS)] : [])]
const FAULTS: readonly SourceFault[] = [
  { kind: 'status', status: 429, retryAfter: 7 }, { kind: 'status', status: 503 }, { kind: 'status', status: 500 }, { kind: 'cut' }, { kind: 'cut', afterBytes: 0 }, { kind: 'cut', afterBytes: 90 }, { kind: 'slow', ms: 40 },
]

let server: SourceServer
let deps: ConnectionDeps
let app: WorldApp
const people: Person[] = []
const org = () => `/api/v1/orgs/${A}`
const { certificate, privateKey } = madeUpCertificate()
const graph = createFakeGraph({ now: () => w.clock.now })
const google = createFakeGoogle({ now: () => w.clock.now })
const cloud = createFakeConfluence({ product: 'cloud', now: () => w.clock.now })
const dataCenter = createFakeConfluence({ product: 'datacenter', now: () => w.clock.now })
let made = 0
async function connect(body: Record<string, unknown>): Promise<KnowledgeConnection> {
  const res = await app.call(P.admin, 'POST', `${org()}/knowledge-connections`, { name: `Company ${++made}`, ...body })
  if (res.status !== 201) throw new Error(`the connection answered ${res.status} ${res.text}`)
  return KnowledgeConnection.parse(res.body.connection)
}

// ── what each system makes of it ─────────────────────────────────────────────

const APP = '7c1d5f0e-0000-4000-a000-0000000000bb'
/** Rights of its own replace those from above; links and "Everyone except external users" have a rule each. */
class SharePoint extends Place {
  site = (graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.Read.All'], sharePointPermissions: ['Sites.Selected'] }), graph.site('/sites/company', 'Company'))
  library = this.site.library('Files')
  who: FakePerson[] = []
  groupsThere = new Map<string, FakeGroup>()
  constructor() {
    super('sharepoint', ['graph.microsoft.com'])
    this.site.grant(APP, 'fullcontrol')
  }
  async makeSource() {
    const connection = await connect({ kind: 'sharepoint', tenant: graph.tenantName, clientId: APP, credential: { certificate, privateKey }, places: [this.site.address] })
    const at = { orgId: A, connectionId: connection.id }
    const opts = { signal: AbortSignal.timeout(20_000) }
    const sharepoint = new SharePointConnector(deps)
    const [inSite] = (await sharepoint.places(at, null, null, opts)).places
    const place = (await sharepoint.places(at, inSite!.id, null, opts)).places.find((p) => p.name === 'Files')!
    return connected({ kind: 'sharepoint', connectionId: connection.id, settings: (await sharepoint.choose(at, place.id, opts)).settings, readersRule: 'source' })
  }
  add = (n: Node) => (n.isFolder ? this.library.addFolder(this.path(n)) : this.library.addFile(this.path(n), n.text))
  text = (n: Node) => this.library.change(this.path(n), n.text)
  rename = (n: Node, name: string) => this.library.rename(this.path(n), name)
  move = (n: Node, to: Node | null) => this.library.move(this.path(n), this.path(to))
  remove = (n: Node) => this.library.remove(this.path(n))
  there = (x: Who) => (typeof x === 'number' ? { person: this.who[x]! } : { group: this.groupsThere.get(x)! })
  rights(n: Node) {
    const link: ItemGrant[] = n.link === 'company' ? [random() < 0.5 ? { link: 'organization' } : { everyoneExceptExternal: true }] : n.link === 'anyone' ? [{ link: 'anonymous' }] : []
    // some of the people are let in by a link that names them
    this.library.permissions(this.path(n), n.rights && [...link, ...n.rights.map((x): ItemGrant => (typeof x === 'number' && x % 3 === 0 ? { link: 'users', people: [this.who[x]!] } : { ...this.there(x), role: one(['read', 'write'] as const) }))])
  }
  group(name: string) {
    if (this.who.length === 0) this.who = this.known.map((i) => graph.person(`Person ${i}`, i % 2 ? people[i]!.email : people[i]!.email.toUpperCase(), { guest: this.guests.has(i) }))
    const known = this.groupsThere.get(name) ?? graph.group(name, [])
    this.groupsThere.set(name, known)
    known.members.splice(0, known.members.length, ...[...this.groups.get(name)!].map((x) => (typeof x === 'number' ? this.who[x]! : (this.groupsThere.get(x) ?? (this.group(x), this.groupsThere.get(x)!)))))
  }
  everybody = () => void this.site.siteGroup('Company Visitors', this.base.map((x) => (typeof x === 'number' ? this.who[x]! : this.groupsThere.get(x)!)))
  mayRead(who: number, n: Node): boolean {
    for (let at: Node | null = n; at; at = at.parent) if (at.rights) return this.named(who, at.rights) || (at.link === 'company' && this.known.includes(who) && !this.guests.has(who))
    return this.named(who, this.base)
  }
}

/** What is given above holds below as well. A folder with limited access keeps out whom it does not name. */
class GoogleDrive extends Place {
  account = google.account('company-reader')
  drive = google.drive('Company')
  given = new Map<string, Map<string, Parameters<typeof this.drive.share>[1]>>()
  constructor() {
    super('google_drive', ['www.googleapis.com'])
    google.admin(this.account, { groups: true, users: true })
    this.drive.member(this.account, 'writer')
  }
  makeSource = async () => connected({ kind: 'google_drive', connectionId: (await connect({ kind: 'google_drive', credential: { serviceAccountKey: this.account.keyFile } })).id, settings: { driveId: this.drive.id }, readersRule: 'source' })
  add = (n: Node) => (n.isFolder ? this.drive.addFolder(this.path(n)) : this.drive.addFile(this.path(n), n.text))
  text = (n: Node) => this.drive.change(this.path(n), n.text)
  rename = (n: Node, name: string) => this.drive.rename(this.path(n), name)
  move = (n: Node, to: Node | null) => this.drive.move(this.path(n), this.path(to))
  remove = (n: Node) => (random() < 0.5 ? this.drive.trash(this.path(n)) : this.drive.remove(this.path(n)))
  there = new Map<string, FakeGoogleGroup>()
  grantee = (x: Who) => (typeof x === 'number' ? people[x]!.email : this.there.get(x)!)
  /** Gives a node, or with '' the drive, exactly these. */
  give(key: string, list: readonly Who[], more: ReadonlyArray<{ domain: string } | 'anyone'>, set: (who: Parameters<typeof this.drive.share>[1], on: boolean) => void) {
    const before = this.given.get(key) ?? new Map()
    const next = new Map<string, Parameters<typeof set>[0]>([...list.map((x) => [String(x), this.grantee(x)] as const), ...more.map((x) => [JSON.stringify(x), x] as const)])
    for (const [k, who] of before) if (!next.has(k)) set(who, false)
    for (const [k, who] of next) if (!before.has(k)) set(who, true)
    this.given.set(key, next)
  }
  rights(n: Node) {
    const at = this.path(n)
    if (n.isFolder) {
      this.drive.limit(at, n.rights !== null)
      if (n.rights !== null) this.drive.share(at, this.account, 'writer')
    }
    this.give(n.key, n.rights ?? [], n.link === 'company' ? [{ domain: google.company.domain }] : n.link === 'anyone' ? ['anyone'] : [], (who, on) => this.drive.share(at, who, on ? 'reader' : null))
  }
  group = (name: string) => void this.there.set(name, google.group(name, [...this.groups.get(name)!].map((x) => (typeof x === 'number' ? people[x]!.email : (this.there.get(x) ?? google.group(x, []))))))
  everybody = () => this.give('', this.base, [], (who, on) => this.drive.member(who, on ? 'reader' : null))
  mayRead(who: number, n: Node): boolean {
    if (!this.known.includes(who)) return false
    for (let at: Node | null = n; at; at = at.parent) {
      if (at.rights && (this.named(who, at.rights) || (at.link === 'company' && !this.guests.has(who)))) return true
      if (at.isFolder && at.rights) return false
    }
    return this.named(who, this.base)
  }
}

/** Each restriction from the page to the top has to let somebody in, and the space too. Every page is a file, also one that has pages below it. */
class Confluence extends Place {
  readonly token = `made-up-${crypto.randomUUID()}`
  who: ConfluencePerson[] = []
  groupsThere = new Map<string, ConfluenceGroup>()
  readonly wiki: FakeConfluence
  readonly reader: ConfluencePerson
  readonly space: ConfluenceSpace
  constructor(wiki: FakeConfluence) {
    super(wiki.product === 'cloud' ? 'confluence_cloud' : 'confluence_datacenter', [new URL(wiki.address).host, 'api.atlassian.com'])
    this.wiki = wiki
    this.reader = wiki.person('Reader', 'reader@fabrikam.test', { admin: true })
    wiki.token(this.token, { account: this.reader, ...(wiki.product === 'cloud' ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence'] } : {}) })
    this.space = wiki.space('CO', 'Company', { readers: [{ person: this.reader }] })
  }
  override isFile = () => true
  /** The Cloud knows no groups in groups. */
  override inGroup(who: number, group: string, seen?: Set<string>): boolean {
    return this.wiki.product === 'cloud' ? this.groups.get(group)!.has(who) : super.inGroup(who, group, seen)
  }
  async makeSource() {
    const connection = await connect({ kind: this.kind, address: this.wiki.address, credential: { token: this.token }, places: ['CO'] })
    return connected({ kind: this.kind, connectionId: connection.id, settings: { space: { id: this.space.id, key: 'CO' } }, readersRule: 'source' })
  }
  body = (n: Node) => `<p>${n.text.replaceAll('\n', ' ')}</p>`
  add = (n: Node) => this.space.addPage({ title: n.name, body: this.body(n), ...(n.parent ? { parent: n.parent.id } : {}) })
  text = (n: Node) => this.wiki.change(n.id, { body: this.body(n) })
  rename = (n: Node, title: string) => this.wiki.change(n.id, { title })
  move = (n: Node, to: Node | null) => this.wiki.move(n.id, to?.id ?? null)
  remove = (n: Node) => (random() < 0.5 ? this.wiki.status(n.id, 'trashed') : this.wiki.remove(n.id))
  there = (x: Who) => (typeof x === 'number' ? { person: this.who[x]! } : { group: this.groupsThere.get(x)! })
  rights = (n: Node) => this.wiki.restrict(n.id, n.rights && [{ person: this.reader }, ...n.rights.map(this.there)])
  group(name: string) {
    if (this.who.length === 0) this.who = this.known.map((i) => this.wiki.person(`Person ${i}`, people[i]!.email))
    this.groupsThere.set(name, this.wiki.group(name, [...this.groups.get(name)!].flatMap((x) => (typeof x === 'number' ? this.who[x]! : this.wiki.product === 'cloud' ? [] : (this.groupsThere.get(x) ?? this.wiki.group(x, []))))))
  }
  everybody = () => this.wiki.spaceReaders('CO', [{ person: this.reader }, ...this.base.map(this.there)])
  mayRead(who: number, n: Node): boolean {
    for (let at: Node | null = n; at; at = at.parent) if (at.rights && !this.named(who, at.rights)) return false
    return this.named(who, this.base)
  }
}

// ── its days ─────────────────────────────────────────────────────────────────

let places: Place[] = []
const PEOPLE_GROUPS = { Staff: () => ['Payroll', ...some(places[0]!.known, 8)], Payroll: () => ['Legal', ...some(places[0]!.known, 3)], Legal: () => some(places[0]!.known, 3), Board: () => some(places[0]!.known, 2), Outside: () => some(places[0]!.known, 2) } satisfies Record<(typeof GROUPS)[number], () => Who[]>

function newNode(place: Place, parent: Node | null, isFolder: boolean): Node {
  const key = `${place.kind.replace('_', '')}${++place.count}`
  const isPage = place instanceof Confluence
  const n: Node = { key, id: '', name: isPage ? `Page ${key}` : isFolder ? `Folder ${key}` : `File ${key}.md`, parent, isFolder, text: textOf({ key }, 1), rights: null, link: null }
  n.id = place.add(n)
  place.nodes.push(n)
  return n
}
function giveRights(place: Place, n: Node): void {
  const isOwn = random() < 0.75
  n.rights = isOwn ? whoever(place) : null
  n.link = isOwn && !(place instanceof Confluence) && random() < 0.2 ? one(['company', 'anyone'] as const) : null
  // an upload that somebody opens for the whole company by a link is not limited to a folder
  if (place instanceof GoogleDrive && n.isFolder && n.rights === null) n.link = null
  place.rights(n)
}
function fill(place: Place): void {
  for (const name of [...GROUPS].reverse()) {
    place.groups.set(name, new Set(PEOPLE_GROUPS[name]()))
    place.group(name)
  }
  place.base = ['Staff', ...some(place.known, 3)]
  place.everybody()
  const tops = Array.from({ length: 4 }, () => newNode(place, null, true))
  const inner = tops.slice(0, 3).flatMap((t) => [newNode(place, t, true), newNode(place, t, true)])
  while (place.live().length < FILES) newNode(place, random() < 0.2 ? null : one([...tops, ...inner]), false)
  for (const n of place.nodes) if (random() < (n.isFolder ? 0.4 : 0.3)) giveRights(place, n)
}
const versions = new Map<string, number>()
/** One change over there; what it was. */
function change(place: Place): string {
  const n = one(place.nodes.filter((x) => !x.isFolder))
  const what = below(100)
  if (what < 25) {
    const version = (versions.get(n.key) ?? 1) + 1
    versions.set(n.key, version)
    n.text = textOf(n, version)
    place.text(n)
    return `text ${n.key}`
  }
  if (what < 35) {
    const name = n.name.replace(/( again\d+)?(\.md)?$/, ` again${++place.count}$2`)
    place.rename(n, name)
    n.name = name
    return `name ${n.key}`
  }
  if (what < 48) {
    const folder = random() < 0.25 ? one(place.folders()) : null
    const it = folder ?? n
    const to = random() < 0.2 ? null : one(place.folders())
    if (place.isIn(to, it) || to === it.parent) return change(place)
    place.move(it, to)
    it.parent = to
    return `move ${it.key} to ${to?.key ?? 'the top'}`
  }
  if (what < 60) return `new ${newNode(place, random() < 0.2 ? null : one(place.folders()), false).key}`
  if (what < 68) {
    if (place.nodes.some((x) => x.parent === n)) return change(place)
    place.remove(n)
    place.nodes = place.nodes.filter((x) => x !== n)
    return `gone ${n.key}`
  }
  if (what < 88) {
    const it = random() < 0.35 ? one(place.folders()) : n
    giveRights(place, it)
    return `rights ${it.key}`
  }
  if (what < 97) {
    const name = one(GROUPS)
    const members = place.groups.get(name)!
    const who = one(place.known)
    if (!members.delete(who)) members.add(who)
    place.group(name)
    return `group ${name}`
  }
  place.base = ['Staff', ...some(place.known, 3)]
  place.everybody()
  return 'the place'
}

/** Copies until nothing is left to do, and reads every new text beside it. A run that fails is one more run, as it is an hour later in the product. */
async function copy(place: Place): Promise<void> {
  const o = { deps: depsWith([], { connectors: connectorsFor(deps) }) }
  for (let runs = 1; ; runs++) {
    if (runs > 6) throw new Error(`${place.kind} was not copied: ${JSON.stringify(await lastRun(place.sourceId))}`)
    w.clock.now += 60_000
    if ((await start(place.sourceId)) === null) await w.t.admin`update knowledge_sources set wait_until = null where id = ${place.sourceId}`
    for (let job = await nextJob(place.sourceId); job; job = await nextJob(place.sourceId)) {
      if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
      await runJob(job, o)
      // the copying waits while too many files are not read yet
      await readTexts()
    }
    const run = await lastRun(place.sourceId)
    if (run.state === 'done' && run.failed === 0) return
    console.log(`[swi-4] ${place.kind} goes on after ${JSON.stringify({ state: run.state, error: run.error_code, failed: run.failed })}`)
    server.clearFaults()
  }
}
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
async function readTexts(): Promise<void> {
  const ingest = createIngestHandler({ objects: w.deps.objects, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 4), { synced: true })
  const jobs = (await w.t.admin`select id, payload from jobs where kind in (${INGEST_JOB}, ${SYNC_INGEST_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: { fileId: string; version: number } }>
  await inLanes(4, jobs, async (job) => {
    await ingest(job.payload, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  })
}
async function inLanes<T>(lanes: number, list: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  const rest = [...list]
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let next = rest.shift(); next !== undefined; next = rest.shift()) await work(next)
  }))
}

const anHourLater = async () => {
  await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - interval '61 minutes' where org_id = ${A}`
  await w.t.admin`update knowledge_principals set members_read_at = members_read_at - interval '61 minutes' where org_id = ${A}`
  await w.t.admin`update knowledge_sources set wait_until = null where org_id = ${A}`
}
async function theDailyReading(): Promise<void> {
  await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - interval '19 hours' where org_id = ${A} and access_state <> 'open'`
  await w.t.admin`update knowledge_principals set members_read_at = members_read_at - interval '19 hours' where org_id = ${A}`
  await w.t.admin`update knowledge_sources set readers_next_at = now(), wait_until = null where org_id = ${A}`
  const readers = { db: w.t.db, connectors: connectorsFor(deps), enabled: () => true, now: () => w.clock.now, logger: log.logger }
  const ctx = { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal }
  await startDueReadings(readers, ctx)
  for (let round = 0; round < 10; round++) {
    const jobs = (await w.t.admin`select id, payload from jobs where kind = ${READERS_JOB} and status = 'queued'`) as Array<{ id: string; payload: Record<string, unknown> }>
    if (jobs.length === 0) return
    for (const job of jobs) {
      await createReadingHandler(readers)(job.payload, ctx)
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    }
  }
}

/** The files here by the original: each once, with its newest words, and none that is gone. */
async function hereAs(place: Place): Promise<Map<Node, string>> {
  const rows = (await files(place.sourceId)).filter((f) => f.source_state === 'current')
  const texts = new Map(((await w.t.admin`
    select f.id, string_agg(c.text, ' ' order by c.ordinal) as text from knowledge_files f join knowledge_chunks c on c.file_id = f.id and c.version = f.current_version where f.source_id = ${place.sourceId} group by f.id`) as Array<{ id: string; text: string }>).map((r) => [r.id, r.text]))
  const here = new Map<Node, string>()
  const wrong: string[] = []
  for (const n of place.live()) {
    const found = rows.filter((f) => f.external_id === n.id || f.external_id.endsWith(`:${n.id}`) || f.external_id.endsWith(`/${n.id}`))
    if (found.length !== 1) wrong.push(`${n.key} is here ${found.length} times`)
    else if (!(texts.get(found[0]!.id) ?? '').includes(markOf(n.text))) wrong.push(`${n.key} has old words: ${found[0]!.status} ${(texts.get(found[0]!.id) ?? '').slice(0, 120)}, not ${markOf(n.text)}`)
    else if (!found[0]!.name.startsWith(n.name.replace(/\.md$/, ''))) wrong.push(`${n.key} is called ${found[0]!.name}, not ${n.name}`)
    if (found[0]) here.set(n, found[0].id)
  }
  if (rows.length !== place.live().length) wrong.push(`${rows.length} files here, ${place.live().length} there: ${rows.filter((f) => ![...here.values()].includes(f.id)).map((f) => f.name).join(', ')}`)
  expect({ seed: SEED, place: place.kind, wrong }).toEqual({ seed: SEED, place: place.kind, wrong: [] })
  return here
}
/** Who may read what over there: `<person> <file>`. */
const truth = () => new Set(places.flatMap((place) => place.live().flatMap((n) => people.flatMap((_, i) => (place.mayRead(i, n) ? [`${i} ${n.key}`] : [])))))
/** Every person and every file, or those of `which`: who opens it here though they may not there (`open`), and who does not though they may (`closed`). */
async function pairs(place: Place, here: ReadonlyMap<Node, string>, which?: (pair: string) => boolean): Promise<{ n: number; open: string[]; closed: string[] }> {
  const out = { n: 0, open: [] as string[], closed: [] as string[] }
  const all = [...here].flatMap(([n, id]) => people.map((person, i) => ({ n, id, person, i }))).filter(({ n, i }) => !which || which(`${i} ${n.key}`))
  await inLanes(8, all, async ({ n, id, person, i }) => {
    let { status } = await app.call(person, 'GET', `${org()}/knowledge/${id}`)
    // 3,000 requests of an organisation within a minute are too many
    while (status === 429) {
      w.clock.now += 20_000
      status = (await app.call(person, 'GET', `${org()}/knowledge/${id}`)).status
    }
    if (status !== 200 && status !== 404) throw new Error(`${n.key} answered ${status}`)
    const may = place.mayRead(i, n)
    out.n++
    if (status === 200 && !may) out.open.push(`person ${i} reads ${n.key} ${place.path(n)}`)
    if (status === 404 && may) out.closed.push(`person ${i} does not read ${n.key} ${place.path(n)}`)
  })
  return out
}
const readings = async (which?: (pair: string) => boolean) => (await Promise.all(places.map(async (p) => pairs(p, await hereAs(p), which)))).reduce((a, b) => ({ n: a.n + b.n, open: [...a.open, ...b.open], closed: [...a.closed, ...b.closed] }))

beforeAll(async () => {
  await openSyncWorld('company')
  const net = createFakeNetwork()
  server = await serveSources([graph, google, cloud, dataCenter], { now: () => w.clock.now })
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  deps = { ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  app = w.app({ deps: { knowledgeConnections: deps } })
  const run = Date.now().toString(36)
  for (let i = 0; i < PEOPLE; i++) {
    const person = await w.signIn(`co${i}-${run}@${google.company.domain}`)
    await addMember(w, A, person, 'viewer')
    people.push(person)
  }
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(A, async (tx) => {
    for (const person of people) await putMember(tx, sctx, owner, project, person.userId, 'viewer')
  }, { userId: P.owner.userId })
}, 120_000)
afterAll(async () => {
  await server?.stop()
  await w?.close()
})

test('5,000 pairs of a person and a file, and 500 changes with failures: nobody reads what they may not read there, and nothing is lost or doubled', async () => {
  places = [new SharePoint(), new GoogleDrive(), new Confluence(cloud), new Confluence(dataCenter)]
  for (const place of places) for (const i of place.known) if (place instanceof GoogleDrive) google.user(people[i]!.email.split('@')[0]!, { guest: place.guests.has(i) })
  for (const place of places) {
    fill(place)
    place.sourceId = await place.makeSource()
  }
  for (const place of places) await copy(place)
  const first = await readings()
  console.log(`[swi-4] first copy: ${first.n} pairs, ${first.open.length} open that are closed there, ${first.closed.length} closed that are open there`)
  expect({ seed: SEED, ...first }).toEqual({ seed: SEED, n: first.n, open: [], closed: [] })
  expect(first.n).toBeGreaterThanOrEqual(5_000)

  let [changes, faults, within, looked] = [0, 0, 0, 0]
  for (let round = 0; round < ROUNDS; round++) {
    const done: string[] = []
    const before = truth()
    for (const [i, place] of places.entries()) {
      const mine = Math.floor(CHANGES / ROUNDS / places.length) + (i < (CHANGES / ROUNDS) % places.length ? 1 : 0)
      for (let c = 0; c < mine; c++) done.push(`${place.kind}: ${change(place)}`)
      changes += mine
      for (const host of place.hosts) for (let f = 0; f < 3; f++) server.fail({ host, skip: below(25), times: 1 + below(2) }, (faults++, one(FAULTS)))
      await copy(place)
      server.clearFaults()
    }
    const after = truth()
    // every pair whose right went or came in this round, and one in ten of the others; all of them at the end, or with ALL=1 each time
    const isLast = round === ROUNDS - 1
    const which = isLast || process.env.ALL ? undefined : (pair: string) => before.has(pair) !== after.has(pair) || random() < 0.1
    // within the hour: what was copied again came with its readers; a right alone that went may still hold (docs/specs/knowledge.md)
    const soon = await readings((pair) => before.has(pair) && !after.has(pair))
    within += soon.open.length
    await anHourLater()
    const later = await readings(which)
    looked += soon.n + later.n
    expect({ seed: SEED, round, done, open: later.open }).toEqual({ seed: SEED, round, done, open: [] })
    if (round % 3 === 2 || isLast) {
      await theDailyReading()
      const nextDay = await readings(which)
      looked += nextDay.n
      expect({ seed: SEED, round, done, open: nextDay.open, closed: nextDay.closed }).toEqual({ seed: SEED, round, done, open: [], closed: [] })
    }
    console.log(`[swi-4] round ${round + 1}: ${looked} pairs so far`)
  }
  console.log(`[swi-4] ${changes} changes with ${faults} failures ordered: nothing lost or doubled, 0 of ${looked} pairs open after the hour; ${within} pairs were still open within it`)
})
