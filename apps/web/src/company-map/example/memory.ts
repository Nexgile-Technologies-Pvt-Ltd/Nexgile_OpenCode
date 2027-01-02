/**
 * A company map in memory, with the routes of `COMPANY_MAP_ROUTES` (PRV-5): the made-up company that somebody tries the map with, and the map of the tests. It
 * answers the pages of the map as the service does, in this tab alone, and is gone with it. Every question and every answer goes through the schemas of the
 * routes, so nobody sees here what the service would never send.
 */
import { aloneBecause, ANSWERED_BY_A_LOOK, diffContents, fieldOf, freeId, idFrom, keepsAlone, namedInNumber, referencesIn, reviewRank, riskOf, sharedIds, type EntryContent, type MapEntry as OntologyEntry } from '@nexgile/agent-ontology/entry'
import { PACKAGE_PARTS, readPart } from '@nexgile/agent-spec/schema'
import {
  COMPANY_MAP_ROUTES, COMPANY_MAP_STATES, COMPANY_SOURCE_ROUTES, CompanyMapDecide, MEMBER_ROUTES, type CompanyMapDecideMany, type CompanyMapConflict, type CompanyMapDecision, type CompanyMapDecisionKind, type CompanyMapEntry, type CompanyMapEvent, type CompanyMapItem,
  type CompanyMapKind, type CompanyMapList, type CompanyMapRefusal, type CompanyMapState, type CompanySource, type CompanySourceTable,
} from '@nexgile/platform-client'
import type { StudioClient } from '../../studio/home-store'
import type { EventsClient } from '../live'
import { folded, holdsWords } from '../../shell/find-words'
import type { MapClient } from '../map'
import type { SourcesClient } from '../sources'
import { partOfKind } from '../write/package'

export interface Person { id: string; name: string; write: boolean; approve: boolean }

/** The sources that the forms ask, and what each has for tables. Never a row. */
export interface SourcesInMemory { sources: readonly CompanySource[]; tables: Readonly<Record<string, readonly CompanySourceTable[]>> }

export interface MemoryOptions extends SourcesInMemory {
  now(): string
  people: readonly Person[]
  /** How many people have to approve an action that cannot be taken back. */
  peopleForFinal: number
  /** Whoever looks at it approves what they wrote. Not said: they do when they are the only person. */
  isAlone?: boolean
}

/** One entry as the service keeps it. */
export interface Row {
  kind: CompanyMapKind
  content: EntryContent
  area: string | null
  state: CompanyMapState
  revision: number
  /** Who wrote it since it was approved last. Null: a program. */
  writers: (string | null)[]
  open: CompanyMapEntry['open']
  /** Where it comes from, as the service sends it. */
  origins: CompanyMapEntry['origins']
  /** The same in one word each, as the list says it. */
  sources: string[]
  given: { person: string; digest: string }[]
  approved: { by: string | null; at: string; content: EntryContent; note: string | null } | null
  outdated: string | null
  leaving?: { by: string; at: string; note: string } | undefined
  proposals: { digest: string; content: EntryContent }[]
  checks: CompanyMapEntry['checks']
  history: CompanyMapDecision[]
  /** People who may not see it. */
  hiddenFrom: string[]
}

export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: unknown = {}) { super(code) }
}
/** Another text has another one. Nobody proves anything with it here, so it need not be the real one, which a browser only works out behind a promise. */
export function digestOf(content: unknown): string {
  const text = JSON.stringify(content)
  let [one, two] = [0x811c9dc5, 0x1b873593]
  for (let at = 0; at < text.length; at++) { const letter = text.charCodeAt(at); one = Math.imul(one ^ letter, 0x01000193); two = Math.imul(two ^ letter, 0x5bd1e995) }
  return `sha256:${[one, two].map((half) => (half >>> 0).toString(16).padStart(8, '0')).join('').padEnd(64, '0')}`
}
const keyOf = ({ kind, content }: Row): string => `${kind}/${content.id}`
const countsNow = ({ approved, state }: Row): boolean => approved !== null && state !== 'removed' && state !== 'outdated'
const isOpen = (state: CompanyMapState): boolean => state === 'draft' || state === 'tested' || state === 'outdated'
const LETTERS = ({ id: _id, ...content }: EntryContent): string => JSON.stringify(content).toLowerCase()

const ROUTES = { ...COMPANY_MAP_ROUTES, ...COMPANY_SOURCE_ROUTES, 'orgs.members.list': MEMBER_ROUTES['orgs.members.list'] }
type RouteName = keyof typeof ROUTES

export class MapInMemory {
  readonly rows = new Map<string, Row>()
  /** The last version: how many there were, and when it was made. */
  private version: { at: string; number: number }
  private readonly answers = new Map<string, unknown>()
  private readonly streams = new Set<(event: CompanyMapEvent, id: number) => void>()
  private count = 0

  constructor(readonly options: MemoryOptions) { this.version = { at: options.now(), number: 1 } }
  get people(): readonly Person[] { return this.options.people }

  add(kind: CompanyMapKind, content: Record<string, unknown>, over: Partial<Row> = {}): Row {
    const { source, ...said } = content as EntryContent
    const from = [source ?? []].flat()
    const row: Row = {
      kind, content: said as EntryContent, area: null, state: 'draft', revision: 1, writers: [null], open: [], given: [], approved: null, outdated: null, proposals: [], checks: null, history: [], hiddenFrom: [],
      origins: from.map(originOf), sources: [...new Set(from.map((one) => `${String(one.kind)} ${String(one.ref)}`))], ...over,
    }
    if (row.state === 'approved' && !row.approved) row.approved = { by: null, content: row.content, note: null, at: this.options.now() }
    this.rows.set(keyOf(row), row)
    return row
  }

  row(kind: CompanyMapKind, id: string): Row {
    const row = this.rows.get(`${kind}/${id}`)
    if (!row) throw new Error(`There is no ${kind} ${id}.`)
    return row
  }

  /** What a person's page gets: the calls of the platform client, answered here. */
  clientOf(who: Person): MapClient & EventsClient & SourcesClient & StudioClient {
    return {
      call: async (id: string, input: unknown, opts: { idempotencyKey?: string } = {}) => this.answer(who, id as RouteName, input as Input, opts.idempotencyKey),
      events: async (_id: string, _input: unknown, { signal }: { signal: AbortSignal }) => new Response(this.stream(signal)),
    } as unknown as MapClient & EventsClient & SourcesClient & StudioClient
  }

  stream(signal: AbortSignal): ReadableStream<Uint8Array> {
    let send: ((event: CompanyMapEvent, id: number) => void) | null = null
    return new ReadableStream({
      start: (out) => {
        send = (event, id) => out.enqueue(new TextEncoder().encode(`id: ${id}\ndata: ${JSON.stringify(event)}\n\n`))
        this.streams.add(send)
        signal.addEventListener('abort', () => { if (send) this.streams.delete(send) })
      },
      cancel: () => { if (send) this.streams.delete(send) },
    })
  }

  async answer(who: Person, id: RouteName, input: Input, idempotencyKey?: string): Promise<unknown> {
    const route = ROUTES[id] as unknown as { body?: Schema; query?: Schema; response: Schema }
    const body = route.body ? route.body.parse(input.body) : undefined
    const query = route.query ? route.query.parse(input.query ?? {}) : undefined
    this.hears(id, { ...input.params, ...(body !== undefined && { body }), ...(query !== undefined && { query }) }, who)
    const kept = idempotencyKey && this.answers.get(idempotencyKey)
    if (kept) return kept
    const answer = route.response.parse(id === 'orgs.members.list' ? this.members() : id in COMPANY_SOURCE_ROUTES ? this.ofSources(who, id, input.params, query) : this.route(who, id as keyof typeof COMPANY_MAP_ROUTES, input.params, body, query))
    if (idempotencyKey) this.answers.set(idempotencyKey, answer)
    return answer
  }

  /** Each call before its answer. A test writes them down, and lets one fail. */
  protected hears(_id: string, _input: unknown, _who: Person): void {}

  private members(): unknown {
    return { items: this.people.map(({ id, name }) => ({ userId: id, displayName: name, role: 'editor', joinedAt: this.options.now() })), nextCursor: null }
  }

  /** Whoever may only read asks no source, and so sees none. */
  private ofSources(who: Person, id: string, params: Input['params'], query: unknown): unknown {
    if (!who.write) throw new Refused(403, 'forbidden')
    const answer = sourceAnswer(this.options, id, params, query as Parameters<typeof sourceAnswer>[3])
    if (answer === null) throw new Refused(404, 'not_found')
    return answer
  }

  private route(who: Person, id: keyof typeof COMPANY_MAP_ROUTES, params: Input['params'], body: unknown, query: unknown): unknown {
    const key = `${params.kind}/${params.entryId}`
    switch (id) {
      case 'companyMap.list': return this.list(who, query as Query)
      case 'companyMap.get': return this.entryOf(who, this.seen(who, key))
      case 'companyMap.history': return { decisions: this.before(this.seen(who, key), (query as { before: string }).before), more: false }
      case 'companyMap.try': { const { kind, content } = body as { kind: CompanyMapKind; content: EntryContent }; return { problems: this.problemsOf(kind, content), checks: [], risk: riskOf(asEntry(kind, content)), alone: aloneBecause(asEntry(kind, content)) } }
      case 'companyMap.create': return this.create(who, body as Created)
      case 'companyMap.decide': { const before = this.version; const entry = this.entryOf(who, this.decide(who, this.seen(who, key), body as CompanyMapDecide)); return { entry, version: this.version === before ? null : this.version } }
      case 'companyMap.decideMany': return this.together(who, body as CompanyMapDecideMany)
      default: throw new Error(`The map in memory has no answer for ${id}.`)
    }
  }

  private seen(who: Person, key: string): Row {
    const row = this.rows.get(key)
    if (!row || row.hiddenFrom.includes(who.id) || (!who.write && !who.approve && !row.approved)) throw new Refused(404, 'not_found')
    return row
  }

  protected problemsOf(kind: CompanyMapKind, content: EntryContent): { path: string[]; message: string }[] {
    const part = partOfKind(kind)
    if (!part) return []
    const read = readPart(PACKAGE_PARTS[part].schema, { source: { kind: 'database', ref: 'crm' }, ...content, state: 'draft' })
    return read.ok ? [] : read.problems.filter(({ path }) => !path.includes('variants')).map(({ path, message }) => ({ path: path.map(String), message })).slice(0, 50)
  }

  /** What the two ends of a link are called, as the service says it. */
  private endsOf(content: EntryContent, kind: CompanyMapKind): Pick<CompanyMapItem, 'ends'> {
    if (kind !== 'link') return {}
    const [from, to] = [content.from, content.to].map((end) => { const { thing, object } = (end ?? {}) as { thing?: string; object?: string }; return this.rows.get(thing === undefined ? `object/${object}` : `thing/${thing}`)?.content.title })
    return typeof from === 'string' && typeof to === 'string' ? { ends: { from, to } } : {}
  }

  private itemOf(who: Person, row: Row): CompanyMapItem {
    const { kind, content, area, revision, sources } = row
    const asked = asEntry(kind, content, row.open)
    const owner = typeof content.owner === 'string' ? content.owner : null
    const mayWork = who.write || who.approve
    return {
      kind, id: content.id, title: String(content.title ?? content.id), ...this.endsOf(content, kind), state: mayWork || row.state === 'outdated' ? row.state : 'approved', risk: kind === 'thing' || kind === 'word' ? 'low' : riskOf(asked), alone: kind === 'thing' || kind === 'word' ? null : aloneBecause(asked),
      keeps: !mayWork || row.state === 'approved' || row.state === 'removed' ? null : this.isYours(who, row) ? 'yours' : keepsAlone({ ...asked, state: row.state }),
      owner, ownerPerson: this.personOf(owner?.startsWith('person:') ? owner.slice(7) : null), sources, area, counts: countsNow(row), leaving: mayWork && row.leaving !== undefined, proposed: mayWork && countsNow(row) && row.proposals.length > 0, revision, digest: digestOf(content), updatedAt: this.options.now(),
    }
  }

  private personOf(id: string | null): { id: string; name: string } | null {
    const one = this.people.find((other) => other.id === id)
    return one ? { id: one.id, name: one.name } : null
  }

  private entryOf(who: Person, row: Row): CompanyMapEntry {
    const { kind, approved, outdated } = row
    const mayWork = who.write || who.approve
    const content = mayWork || !approved ? row.content : approved.content
    const item = this.itemOf(who, { ...row, content })
    const problems = this.problemsOf(kind, content)
    const needed = kind === 'action' && content.effect === 'final' ? this.options.peopleForFinal : 1
    const given = row.given.filter(({ digest }) => digest === item.digest)
    const blocks: CompanyMapEntry['blocks'] = []
    if (!who.approve) blocks.push('no_right')
    if (row.state === 'approved' || row.state === 'removed') blocks.push('nothing_to_approve')
    else if (who.approve) {
      if (this.isYours(who, row)) blocks.push('you_wrote')
      if (!item.owner) blocks.push('no_owner')
      if (item.sources.length === 0) blocks.push('no_source')
      if (problems.length > 0) blocks.push('not_complete')
      if (given.some((one) => one.person === who.id)) blocks.push('you_did')
    }
    return {
      ...item, content, from: null, origins: row.origins.length > 0 ? row.origins : item.sources.map((source) => { const [kind = '', ...ref] = source.split(' '); return originOf({ kind, ref: ref.join(' ') }) }), more: false, names: this.namedIn(who, kind, content), open: mayWork ? row.open : [], problems, checks: row.checks,
      outdated: outdated === null ? null : { at: this.options.now(), reason: outdated }, leave: mayWork && row.leaving ? { by: this.personOf(row.leaving.by), byCode: false, at: row.leaving.at, note: row.leaving.note } : null, inCode: null,
      approved: approved && { by: this.personOf(approved.by), others: [], at: approved.at, tested: false, note: approved.note, changes: mayWork ? changesOf(approved.content, row.content) : [] },
      proposals: mayWork ? row.proposals.map((one) => ({ digest: one.digest, at: this.options.now(), from: null, changes: changesOf(row.content, one.content), open: [] })) : [],
      approvals: { needed, given: given.map((one) => ({ person: this.personOf(one.person), at: this.options.now() })) }, blocks, rejectMeans: approved ? 'back' : 'out', decides: who.approve ? 'all' : 'nothing', may: { write: who.write, approve: who.approve },
      history: row.history.slice(0, 20), olderHistory: row.history.length > 20,
    }
  }

  /** The entries that this one names, as this person sees them. */
  private namedIn(who: Person, kind: CompanyMapKind, content: EntryContent): CompanyMapEntry['names'] {
    const names = new Map<string, CompanyMapEntry['names'][number]>()
    const inNumber = kind === 'number' ? namedInNumber(content) : null
    const all = [
      ...referencesIn(kind, content).flatMap(([field, to]) => { const id = fieldOf(content, field); return typeof id === 'string' && to !== 'variant' ? [[to as CompanyMapKind, id] as const] : [] }),
      // a table in a formula is a thing, or else an object
      ...(inNumber?.tables ?? []).map(({ id }) => [this.rows.has(`thing/${id}`) ? 'thing' : 'object', id] as const), ...(inNumber?.numbers ?? []).map((id) => ['number', id] as const),
    ]
    for (const [to, id] of all) {
      const other = this.rows.get(`${to}/${id}`)
      const isSeen = other !== undefined && other.state !== 'removed' && !other.hiddenFrom.includes(who.id) && (who.write || who.approve || other.approved !== null)
      names.set(`${to}/${id}`, { kind: to, id, title: isSeen ? String(other.content.title ?? id) : null, state: isSeen ? other.state : null, counts: isSeen && countsNow(other) })
    }
    return [...names.values()]
  }

  private before(row: Row, decision: string): CompanyMapDecision[] {
    const at = row.history.findIndex(({ id }) => id === decision)
    return at < 0 ? [] : row.history.slice(at + 1)
  }

  private isAlone(): boolean { return this.options.isAlone ?? this.people.length === 1 }
  private isYours(who: Pick<Person, 'id'>, { writers }: Pick<Row, 'writers'>): boolean { return writers.includes(who.id) && !this.isAlone() }

  private list(who: Person, query: Query): CompanyMapList {
    const all = [...this.rows.values()].filter((row) => !row.hiddenFrom.includes(who.id) && (who.write || who.approve || row.approved !== null))
    const items = all.map((row) => ({ row, item: this.itemOf(who, row) }))
    const states = Object.fromEntries(COMPANY_MAP_STATES.map((state) => [state, items.filter(({ item }) => item.state === state).length])) as CompanyMapList['states']
    const inState = items.filter(({ item }) => (query.state === 'all' ? item.state !== 'removed' : query.state === 'open' ? isOpen(item.state) || item.leaving || item.proposed : item.state === query.state))
    /** The riskiest first, and in a search what is called so before what only speaks of it. */
    const rankOf = ({ kind, id, title }: CompanyMapItem): number => { const { content, open, origins } = this.rows.get(`${kind}/${id}`)!; return (words === '' || folded(title) === words ? 0 : holdsWords(words, title) ? 1000 : 2000) + reviewRank(asEntry(kind, { ...content, source: origins.map(({ foundBy }) => ({ found_by: foundBy })) as never }, open)) }
    const words = folded(query.search).trim()
    const left = inState
      .filter(({ row, item }) => (!query.kind || item.kind === query.kind) && (!query.risk || item.risk === query.risk) && (!query.owner || (query.owner === 'none' ? item.owner === null : item.owner === query.owner)))
      .filter(({ row, item }) => (!query.source || item.sources.includes(query.source)) && (!query.area || (query.area === 'none' ? item.area === null : item.area === query.area)) && holdsWords(words, item.id, LETTERS(row.content)))
      .map(({ item }) => item)
      .sort((a, b) => rankOf(a) - rankOf(b) || (a.title < b.title ? -1 : 1))
    const from = query.after ? Number(query.after) : 0
    const count = <T>(of: (item: CompanyMapItem) => readonly T[]): { value: T; count: number }[] => {
      const counts = new Map<T, number>()
      for (const { item } of inState) for (const value of of(item)) counts.set(value, (counts.get(value) ?? 0) + 1)
      return [...counts].map(([value, number]) => ({ value, count: number })).sort((a, b) => b.count - a.count)
    }
    return {
      version: this.version, entries: left.slice(from, from + query.limit), next: from + query.limit < left.length ? String(from + query.limit) : null, total: left.length, states, leaving: items.filter(({ item }) => item.leaving && item.state === 'approved').length, proposed: items.filter(({ item }) => item.proposed && !item.leaving).length,
      facets: { kinds: count(({ kind }) => [kind]), risks: count(({ risk }) => [risk]), owners: count(({ owner }) => [owner]), sources: count(({ sources }) => sources), areas: count(({ area }) => [area]) },
      settings: { peopleForFinal: this.options.peopleForFinal, approvers: this.people.filter(({ approve }) => approve).length, alone: this.isAlone(), otherTools: true },
      may: { write: who.write, approve: who.approve }, approvedByYou: { total: 0, keys: [] },
    }
  }

  /** As the service does it: an entry that does not say where it comes from is made, and nobody can approve it. */
  private create(who: Person, { kind, content, area }: Created): unknown {
    if (!who.write) throw new Refused(403, 'forbidden')
    const taken = new Set([...this.rows.values()].filter((row) => sharedIds(kind).includes(row.kind)).map((row) => row.content.id))
    const asked = typeof content.id === 'string' ? content.id : null
    if (asked && taken.has(asked)) throw new Refused(409, 'conflict', { reason: 'taken', entry: this.entryOf(who, this.row(kind, asked)) } satisfies CompanyMapConflict)
    const row = this.add(kind, { ...content, id: asked ?? freeId(idFrom(String(content.title), kind as Exclude<CompanyMapKind, 'thing' | 'word' | 'match'>), taken) }, { writers: [who.id], area: area ?? null, ...(!content.source && { sources: [] }) })
    this.wrote(who, row, 'write', '')
    return { entry: this.entryOf(who, row), version: null }
  }

  /** Several with one click: all of them, or none. */
  private together(who: Person, body: CompanyMapDecideMany): unknown {
    const before = this.version
    const { lead, ...asked } = { lead: undefined, ...body }
    /** What is asked in the one that the person has open, they have read there. That they wrote it is said below. */
    const isAlone = ({ kind, id, keeps }: CompanyMapItem): boolean => keeps !== null && keeps !== 'yours' && !(keeps !== 'more' && ANSWERED_BY_A_LOOK.has(keeps) && body.entries.length > 1 && lead?.kind === kind && lead.id === id)
    const no = body.entries.flatMap(({ kind, id, revision }) => {
      const row = this.rows.get(`${kind}/${id}`)
      const reason: CompanyMapRefusal | null = !row ? 'not_there' : row.revision !== revision ? 'changed' : body.decision !== 'approve' ? null : isAlone(this.itemOf(who, row)) ? 'alone' : (this.entryOf(who, row).blocks[0] ?? null)
      return reason ? [{ kind, id, reason }] : []
    })
    if (no.length > 0) throw new Refused(409, 'conflict', { reason: 'some', entries: no } satisfies CompanyMapConflict)
    const { entries, ...said } = asked
    for (const { kind, id, ...one } of entries) this.decide(who, this.row(kind, id), { ...said, ...one } as CompanyMapDecide)
    return { decided: entries.map(({ kind, id }) => ({ kind, id })), version: this.version === before ? null : this.version }
  }

  /** A decision as the service makes it: the right, then what the person saw, then what it does. */
  decide(who: Person, row: Row, asked: CompanyMapDecide): Row {
    const body = CompanyMapDecide.parse(asked)
    const now = this.entryOf(who, row)
    const no = (reason: CompanyMapRefusal): never => { throw new Refused(409, 'conflict', { reason, entry: now } satisfies CompanyMapConflict) }
    const isForApprovers = body.decision === 'approve' || body.decision === 'reject' || body.decision === 'stop' || (body.decision === 'take_out' && row.approved !== null)
    if (isForApprovers ? !who.approve : !who.write && !(body.decision === 'keep' && who.approve)) throw new Refused(403, 'forbidden')
    if (body.revision !== row.revision || (body.decision === 'approve' && body.seen !== now.digest)) no('changed')
    const note = 'note' in body ? body.note : ''
    switch (body.decision) {
      case 'approve': {
        if (now.blocks[0]) no(now.blocks[0])
        row.given.push({ person: who.id, digest: now.digest })
        if (now.approvals.given.length + 1 >= now.approvals.needed) {
          Object.assign(row, { state: 'approved', outdated: null, approved: { by: who.id, at: this.options.now(), content: row.content, note: note || null }, writers: [], open: [] } satisfies Partial<Row>)
          this.counts()
        }
        break
      }
      case 'reject':
        if (!isOpen(row.state)) no('nothing_to_reject')
        if (row.approved) Object.assign(row, { content: row.approved.content, state: 'approved', outdated: null, writers: [] } satisfies Partial<Row>)
        else row.state = 'removed'
        break
      case 'change': this.write(who, row, body.content as EntryContent); break
      case 'give':
        if (row.content.owner === body.owner) no('same_owner')
        this.write(who, row, { ...row.content, owner: body.owner }, row.writers)
        break
      case 'area': row.area = body.area; break
      case 'take': {
        const found = row.proposals.find(({ digest }) => digest === body.proposal)
        if (!found) return no('no_such_proposal')
        row.proposals = []
        this.write(who, row, found.content)
        break
      }
      case 'turn_down': row.proposals = row.proposals.filter(({ digest }) => digest !== body.proposal); break
      case 'stop':
        if (row.state !== 'approved') no('nothing_to_stop')
        Object.assign(row, { state: 'outdated', outdated: note } satisfies Partial<Row>)
        this.counts()
        break
      case 'take_out':
        if (row.state === 'removed') no('taken_out')
        if (row.approved) this.counts()
        Object.assign(row, { state: 'removed', approved: null, leaving: undefined } satisfies Partial<Row>)
        break
      case 'want_out':
        if (row.state === 'removed') no('taken_out')
        // nobody approved it, so whoever writes takes it out
        if (row.approved) row.leaving = { by: who.id, at: this.options.now(), note }
        else row.state = 'removed'
        break
      case 'keep':
        if (!row.leaving) no('not_leaving')
        row.leaving = undefined
        break
      case 'bring_back':
        if (row.state !== 'removed') no('not_taken_out')
        row.state = 'draft'
        break
    }
    row.revision++
    this.wrote(who, row, body.decision, note)
    return row
  }

  private write(who: Person, row: Row, content: EntryContent, writers = [...row.writers, who.id]): void {
    const { source: _source, ...said } = content
    const next = { ...said, id: row.content.id }
    const changed = new Set(diffContents(row.content, next).map(({ path }) => path[0]))
    // what a person wrote there is the answer to what was open there
    Object.assign(row, { content: next, state: 'draft', outdated: null, writers, given: [], open: row.open.filter(({ field }) => field === undefined || !changed.has(field.split('.')[0])) } satisfies Partial<Row>)
  }

  /** Something else counts from now on. */
  private counts(): void { this.version = { at: this.options.now(), number: this.version.number + 1 } }

  private wrote(who: Person, row: Row, decision: CompanyMapDecisionKind, note: string): void {
    this.count++
    row.history.unshift({ id: `00000000-0000-4000-8000-${String(this.count).padStart(12, '0')}`, decision, person: { id: who.id, name: who.name }, at: this.options.now(), note, digest: digestOf(row.content), version: row.state === 'approved' ? this.version : null })
    this.tell({ type: 'entry', kind: row.kind, id: row.content.id, change: decision === 'write' || decision === 'change' ? 'written' : 'decided', revision: row.revision, by: who.id })
  }

  tell(event: CompanyMapEvent): void {
    for (const send of [...this.streams]) send(event, ++this.count)
  }
}

interface Schema { parse(value: unknown): unknown }
export interface Input { params: { orgId: string; kind?: string; entryId?: string; source?: string }; query?: unknown; body?: unknown }
type Query = { state: string; kind?: string; risk?: string; owner?: string; source?: string; area?: string; search: string; after?: string; limit: number }
type Created = { kind: CompanyMapKind; content: EntryContent; area?: string | null }

const asEntry = (kind: CompanyMapKind, content: EntryContent, open: CompanyMapEntry['open'] = []) => ({ kind, content, open }) as unknown as OntologyEntry
const changesOf = (before: EntryContent, after: EntryContent): CompanyMapEntry['proposals'][number]['changes'] => diffContents(before, after).slice(0, 50).map(({ path, ...sides }) => ({ path: [...path], ...sides }))

function originOf(source: Record<string, unknown>): CompanyMapEntry['origins'][number] {
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
  const found = source.found_by as { method: string; share?: number; model?: string } | undefined
  return {
    kind: String(source.kind), ref: String(source.ref), place: text(source.place), quote: text(source.quote), access: 'open', file: null, readAt: text(source.read_at),
    foundBy: found ? { method: found.method, share: found.share ?? null, model: found.model ?? null } : null,
  }
}

/** What the service says of the sources. Null: there is no such source or table. */
function sourceAnswer({ sources, tables: all, now }: SourcesInMemory & Pick<MemoryOptions, 'now'>, id: string, { source: key }: { source?: string }, query: { query?: string; schema?: string; name?: string; limit?: number; cursor?: string }): unknown {
  const from = Number(query.cursor ?? 0)
  const page = <T>(rows: readonly T[]) => ({ items: rows.slice(from, from + query.limit!), nextCursor: rows.length > from + query.limit! ? String(from + query.limit!) : null })
  const tables = all[key ?? '']
  switch (id) {
    case 'companySources.list': return { ...page(sources), total: sources.length, waiting: null, may: { manage: false } }
    case 'companySources.tables': {
      if (!tables) return null
      const found = tables.filter(({ schema, name, about }) => holdsWords(query.query ?? '', `${schema}.${name}`, about ?? ''))
      return { ...page(found.map(({ primaryKey: _key, references: _references, columns, ...one }) => ({ ...one, columns: columns.length, hidden: columns.filter(({ shown }) => shown === 'nothing').length }))), schemas: [], readAt: tables.length > 0 ? now() : null }
    }
    case 'companySources.table': { const one = tables?.find(({ schema, name }) => schema === query.schema && name === query.name); return one ? { table: one } : null }
    default: throw new Error(`The sources in memory have no answer for ${id}.`)
  }
}
