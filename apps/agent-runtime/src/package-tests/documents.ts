/**
 * The documents of one test (#1528). SharePoint is only read, and each person signs in there with their own account. So nobody builds a
 * SharePoint for each test: its documents stand in the test, below `start`. The connector is the real one, with its search, its limits and
 * the look right before an action. Only what Microsoft would answer comes from here, for the few questions that the connector has about the
 * pages of a site (`packages/agent-runtime/src/connectors/sharepoint/graph.ts`). Nothing leaves the program.
 *
 * The files of SharePoint, and those of a server for files, lie beside them (`stored-files.ts`).
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { GivenAccount } from '@nexgile/agent-runtime/connectors/person'
import { likeness, wordsOf } from '@nexgile/agent-runtime/documents'
import { CannotTest, type FaultOrder, type TestSystem } from '@nexgile/agent-runtime/evals'
import type { Fetch } from '@nexgile/agent-runtime/http'
import type { NewApprovedPage } from '@nexgile/agent-runtime/store'
import { durationMs, type TestDocument, type TestStoredFile } from '@nexgile/agent-spec/schema'
import type { ToolConnector } from '@nexgile/agent-runtime/contracts'
import { FaultLine } from './faults.ts'
import { isAboutFiles, StoredFiles } from './stored-files.ts'

/** No name below `.invalid` leads anywhere (RFC 2606): a request that comes past this file ends at once. */
const HOST = 'https://documents.invalid'
/** Where the documents lie when no settings name a site. */
const SITE = 'https://example.sharepoint.com/sites/documents'
/** The number of the one site. Its pages have the places of the documents in the test, from 1. */
const SITE_NUMBER = 'test'
const DAY_MS = 86_400_000

/** Nobody opens a line there: the files lie in the test. */
const NOWHERE: JsonObject = { host: 'files.invalid', user: 'test', host_key: `SHA256:${'A'.repeat(43)}`, folder: '/', may_write: true }

/** A document as it is at one moment. */
type State = Pick<TestDocument, 'title' | 'text' | 'seen_by'> & { version: string; changedAt: string }

export interface Shelf {
  /** The kind of its connection. */
  kind: 'git' | 'sftp' | 'sharepoint' | 'web'
  /** Nobody can change a document or a page. What is different at the end are files. */
  system: TestSystem
  /** The settings of the connection in the area of this test. */
  settings: JsonObject
  /** The access of a person, as if they had agreed at Microsoft. Null: nobody has one there. */
  accountOf(account: string): GivenAccount | null
  /** The connector with the files of this test. Without it: what the connector asks is answered here. */
  around?(connector: ToolConnector): ToolConnector
  /** What the owners have approved, as the table of the area has it. */
  approved(): Array<NewApprovedPage>
  close(): void
}

export interface ShelfOptions {
  areaId: string
  connection: string
  kind?: 'sftp' | 'sharepoint'
  documents?: readonly TestDocument[]
  files?: readonly TestStoredFile[]
  /** The settings that the company has for this connection: their addresses stand in what an agent reads. */
  sites?: unknown
  now(): Date
}

interface Open {
  site: string
  now(): Date
  stateOf(at: number): State | null
  addressOf(at: number): string
  count: number
  /** What goes wrong with the next questions, in the order in which the test names it. */
  faults: FaultsOfReads
}

export class TestDocuments {
  private readonly open = new Map<string, Open>()

  shelf({ areaId, connection, kind = 'sharepoint', documents = [], files = [], sites, now }: ShelfOptions): Shelf {
    const name = `${encodeURIComponent(areaId)}/${encodeURIComponent(connection)}`
    const begin = now()
    const site = Array.isArray(sites) && typeof sites[0] === 'string' ? sites[0].replace(/\/+$/, '') : SITE
    const addressOf = (at: number): string => `${site}/SitePages/${encodeURIComponent(wordsOf(documents[at]!.title).join('-') || 'page')}-${at + 1}.aspx`
    const stateOf = (at: number): State | null => {
      const document = documents[at]
      if (!document) return null
      const { title, text, seen_by, version = '1.0', changed_at: changedAt = begin.toISOString(), changes = [] } = document
      const past = now().getTime() - begin.getTime()
      const due = changes.map((change) => ({ ...change, ms: durationMs(change.after)! })).filter(({ ms }) => ms <= past).sort((a, b) => a.ms - b.ms)
      return due.reduce<State>(
        (state, { ms, title = state.title, text = state.text, seen_by = state.seen_by, version }) => ({ title, text, seen_by, version: version ?? state.version, changedAt: version === undefined ? state.changedAt : new Date(begin.getTime() + ms).toISOString() }),
        { title, text, seen_by, version, changedAt },
      )
    }
    const faults = new FaultsOfReads(connection, 'Documents', (call) => kind === 'sftp' || isAboutFiles(call))
    const stored = new StoredFiles({ kind, connection, files, at: kind === 'sftp' ? null : `${site}/Shared%20Documents`, faults: faults.line, now })
    this.open.set(name, { site, now, stateOf, addressOf, count: documents.length, faults })
    return {
      kind,
      around: (connector) => stored.around(connector),
      system: {
        state: async () => stored.state(),
        settle: () => Promise.resolve(),
        fault: (order) => faults.order(order),
      },
      settings: kind === 'sftp' ? NOWHERE : {
        sites: [site], url: `${HOST}/${name}`,
        // nobody opens these: the person of a test has agreed already, and their access does not end
        sign_in: { person: { authorize_url: `${HOST}/authorize`, token_url: `${HOST}/token`, client_id: 'test', scope: 'Sites.Read.All' } },
      },
      accountOf: (account) => (kind === 'sftp' ? null : { access: Buffer.from(account).toString('base64url'), refresh: null, seconds: null }),
      approved: () =>
        documents.flatMap(({ title, version = '1.0', approved }, at) => {
          if (!approved) return []
          const { owner, from = dayBefore(begin), until = dayOf(begin.getTime() + 365 * DAY_MS), for: holdsFor = {} } = approved
          return [{ connection, page: `page/${SITE_NUMBER}/${at + 1}`, version: approved.version ?? version, title, address: addressOf(at), owner: owner.slice('role:'.length), from, until, holdsFor, note: null, approvedBy: 'the test', approvedAt: begin }]
        }),
      close: () => void this.open.delete(name),
    }
  }

  /** Answers as Microsoft Graph does. The way of the connector of this kind, and of nothing else. */
  readonly fetch: Fetch = async (input, init) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init)
    const [, area, connection, ...path] = new URL(request.url).pathname.split('/')
    const shelf = this.open.get(`${area}/${connection}`)
    const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!shelf || !token) return problem(401, 'InvalidAuthenticationToken')
    const failure = await shelf.faults.next()
    if (failure) return failure
    const reader = Buffer.from(token, 'base64url').toString()
    if (path.join('/') === 'search/query') return Response.json(found(shelf, reader, (await request.json()) as SearchRequest))
    const [sites, site, pages, page] = path
    if (sites !== 'sites' || site !== SITE_NUMBER) return problem(404, 'itemNotFound')
    if (pages === undefined) return Response.json({ webUrl: shelf.site })
    const at = Number(page) - 1
    const state = shelf.stateOf(at)
    // Microsoft does not say that there is one which this person may not read
    return state && maySee(state, reader) ? Response.json(pageOf(state, shelf.addressOf(at))) : problem(404, 'itemNotFound')
  }
}

/** What can go wrong with a system that is only read. */
const FAULTS: Partial<Record<FaultOrder['fault'], (delayMs: number | null) => Promise<Response | null>>> = {
  slow: async (delayMs) => (await Bun.sleep(delayMs ?? 1_000), null),
  error_500: async () => problem(500, 'generalException'),
  limit_429: async (delayMs) => new Response(null, { status: 429, headers: { 'retry-after': String(Math.max(1, Math.round((delayMs ?? 1_000) / 1000))) } }),
  wrong_shape: async () => Response.json({ value: 'another shape' }),
}

/** What the test has ordered for the next calls of one connection, in the order in which it names them. */
export class FaultsOfReads {
  readonly line = new FaultLine()

  constructor(
    private readonly connection: string,
    private readonly what: 'Documents' | 'Pages',
    private readonly isOfFiles: (call: FaultOrder['call']) => boolean = () => false,
  ) {}

  async order(order: FaultOrder): Promise<void> {
    const ofFiles = this.isOfFiles(order.call)
    const possible = [...Object.keys(FAULTS), ...(ofFiles ? ['lost_answer'] : [])]
    if (!possible.includes(order.fault)) throw new CannotTest('bad_fault', `The test orders "${order.fault}" of "${this.connection}". ${ofFiles ? 'With files' : `${this.what} are only read, so`} it is one of ${possible.join(', ')}.`)
    if (order.call !== null && !ofFiles) throw new CannotTest('bad_fault', `The test orders "${order.fault}" for one read of "${this.connection}". For ${this.what.toLowerCase()}, only an order without "tool" is possible.`)
    this.line.add(order)
  }

  /** How the next question ends. Null: well. */
  async next(): Promise<Response | null> {
    const next = this.line.next(null, (fault) => Object.hasOwn(FAULTS, fault))
    return next && FAULTS[next.fault]!(next.delayMs)
  }
}

const problem = (status: number, code: string): Response => Response.json({ error: { code, message: code } }, { status })
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
/** The area can lie in a time zone where it is still yesterday. */
const dayBefore = (time: Date): string => dayOf(time.getTime() - DAY_MS)

const maySee = ({ seen_by: seenBy }: State, reader: string): boolean => seenBy === undefined || seenBy.includes(reader)

interface SearchRequest {
  requests: [{ query: { queryString: string }; size: number }]
}

/** The words of the question and how they are joined, as `query.ts` of the connector writes them: "(a b)" for all of them, "(a OR b)" for one. */
function found(shelf: Open, reader: string, { requests: [{ query, size }] }: SearchRequest): JsonObject {
  const asked = /^\(([^)]*)\)/.exec(query.queryString)![1]!
  const isAny = asked.includes(' OR ')
  const words = asked.split(isAny ? ' OR ' : ' ').filter((word) => word !== '')
  const hits = Array.from({ length: shelf.count }, (_, at) => ({ at, state: shelf.stateOf(at)! }))
    .filter(({ state }) => maySee(state, reader))
    .map(({ at, state }) => {
      const there = new Set(wordsOf(`${state.title}\n${state.text}`))
      // the search of Microsoft knows the forms of a word, too
      return { at, count: words.filter((word) => there.has(word) || there.values().some((one) => likeness(word, one) > 0)).length }
    })
    .filter(({ count }) => (isAny ? count > 0 : count === words.length))
    .sort((a, b) => b.count - a.count)
  return {
    value: [{
      hitsContainers: [{
        moreResultsAvailable: hits.length > size,
        hits: hits.slice(0, size).map(({ at }) => ({ hitId: String(at + 1), resource: { webUrl: shelf.addressOf(at), parentReference: { siteId: SITE_NUMBER, driveId: SITE_NUMBER, sharepointIds: { listItemUniqueId: String(at + 1) } } } })),
      }],
    }],
  }
}

const pageOf = ({ title, text, version, changedAt }: State, address: string): JsonObject => ({
  title, webUrl: address, lastModifiedDateTime: changedAt, publishingState: { level: 'published', versionId: version },
  canvasLayout: { horizontalSections: [{ columns: [{ webparts: [{ innerHtml: htmlOf(text) }] }] }] },
})

const escaped = (text: string): string => text.replace(/[&<>]/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** Headings, quotes and paragraphs, as a page of a site has them. */
export function htmlOf(text: string): string {
  let html = ''
  let lines: string[] = []
  let isQuoted = false
  const flush = () => {
    if (lines.length > 0) html += isQuoted ? `<blockquote>${lines.join('<br>')}</blockquote>` : `<p>${lines.join('<br>')}</p>`
    lines = []
  }
  for (const line of text.split(/\r?\n/)) {
    const [, signs, words] = /^(#{1,6})\s+(.+)$/.exec(line) ?? []
    const isQuote = line.startsWith('> ')
    if (signs !== undefined || line.trim() === '' || isQuote !== isQuoted) flush()
    isQuoted = isQuote
    if (signs !== undefined) html += `<h${signs.length}>${escaped(words!)}</h${signs.length}>`
    else if (line.trim() !== '') lines.push(escaped(isQuote ? line.slice(2) : line))
  }
  flush()
  return html
}
