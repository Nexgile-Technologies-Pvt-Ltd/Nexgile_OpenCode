/**
 * A company map in memory, with the routes of `COMPANY_MAP_ROUTES` (CMP-4): what the page of the map asks, and what it gets back, without a service and its
 * database. Every question and every answer goes through the schemas of the routes, so a test cannot rest on something that the service would never send.
 */
import { createHash } from 'node:crypto'
import { aloneBecause, diffContents, idFrom, freeId, riskOf, type EntryContent, type MapEntry as OntologyEntry } from '@nexgile/agent-ontology/entry'
import { PACKAGE_PARTS, readPart } from '@nexgile/agent-spec/schema'
import {
  COMPANY_MAP_ROUTES, COMPANY_MAP_STATES, COMPANY_SOURCE_ROUTES, CompanyMapDecide, type CompanyMapConflict, type CompanyMapDecision, type CompanyMapDecisionKind, type CompanyMapEntry, type CompanyMapEvent, type CompanyMapItem,
  type CompanyMapKind, type CompanyMapList, type CompanyMapRefusal, type CompanyMapState,
} from '@nexgile/platform-client'
import { EXAMPLES } from '../../studio/ontology/__tests__/made-up'
import type { EventsClient } from '../live'
import type { MapClient } from '../map'
import type { SourcesClient } from '../sources'
import { partOfKind } from '../write/package'
import { sourceAnswer } from './source-answers'

export interface Person { id: string; name: string; write: boolean; approve: boolean }
const person = (at: number, name: string, write: boolean, approve: boolean): Person => ({ id: `00000000-0000-4000-8000-0000000001${String(at).padStart(2, '0')}`, name, write, approve })
export const OLIVIA = person(1, 'Olivia Owner', true, true)
export const ADAM = person(2, 'Adam Admin', true, true)
export const EDDIE = person(3, 'Eddie Editor', true, false)
export const VICTOR = person(4, 'Victor Viewer', false, false)
export const PEOPLE = [OLIVIA, ADAM, EDDIE, VICTOR]

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const NOW = '2026-12-20T08:00:00.000Z'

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
  sources: string[]
  given: { person: string; digest: string }[]
  approved: { by: string | null; content: EntryContent; note: string | null } | null
  outdated: string | null
  proposals: { digest: string; content: EntryContent }[]
  checks: CompanyMapEntry['checks']
  history: CompanyMapDecision[]
  /** People who may not see it. */
  hiddenFrom: string[]
}

export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: unknown = {}) { super(code) }
}
const digestOf = (content: unknown): string => `sha256:${createHash('sha256').update(JSON.stringify(content)).digest('hex')}`
const keyOf = ({ kind, content }: Row): string => `${kind}/${content.id}`
const isOpen = (state: CompanyMapState): boolean => state === 'draft' || state === 'tested' || state === 'outdated'
const LETTERS = ({ id: _id, ...content }: EntryContent): string => JSON.stringify(content).toLowerCase()

const ROUTES = { ...COMPANY_MAP_ROUTES, ...COMPANY_SOURCE_ROUTES }
type RouteName = keyof typeof ROUTES

export class CompanyServer {
  readonly rows = new Map<string, Row>()
  version = 1
  peopleForFinal = 2
  /** Every call, in its order. */
  readonly asked: { id: string; input: unknown; by: string }[] = []
  /** Set by a test: what the next call of this route gets instead of its answer. */
  readonly failing = new Map<string, unknown>()
  private readonly answers = new Map<string, unknown>()
  private readonly streams = new Set<(event: CompanyMapEvent, id: number) => void>()
  private count = 0

  constructor(readonly people: readonly Person[] = PEOPLE) {}

  add(kind: CompanyMapKind, content: Record<string, unknown>, over: Partial<Row> = {}): Row {
    const { source, ...said } = content as EntryContent
    const from = [source ?? []].flat()
    const row: Row = {
      kind, content: said as EntryContent, area: null, state: 'draft', revision: 1, writers: [null], open: [], given: [], approved: null, outdated: null, proposals: [], checks: null, history: [], hiddenFrom: [],
      sources: from.length > 0 ? from.map((one) => `${String(one.kind)} ${String(one.ref)}`) : ['database crm'], ...over,
    }
    if (row.state === 'approved' && !row.approved) row.approved = { by: ADAM.id, content: row.content, note: null }
    this.rows.set(keyOf(row), row)
    return row
  }

  row(kind: CompanyMapKind, id: string): Row {
    const row = this.rows.get(`${kind}/${id}`)
    if (!row) throw new Error(`There is no ${kind} ${id}.`)
    return row
  }

  /** What a person's page gets: the calls of the platform client, answered here. */
  clientOf(who: Person): MapClient & EventsClient & SourcesClient {
    return {
      call: async (id: string, input: unknown, opts: { idempotencyKey?: string } = {}) => this.answer(who, id as RouteName, input as Input, opts.idempotencyKey),
      events: async (_id: string, _input: unknown, { signal }: { signal: AbortSignal }) => new Response(this.stream(signal)),
    } as unknown as MapClient & EventsClient & SourcesClient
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
    this.asked.push({ id, input: { ...input.params, ...(body !== undefined && { body }), ...(query !== undefined && { query }) }, by: who.id })
    const fails = this.failing.get(id)
    if (fails !== undefined) { this.failing.delete(id); throw fails }
    const kept = idempotencyKey && this.answers.get(idempotencyKey)
    if (kept) return kept
    const answer = route.response.parse(id in COMPANY_SOURCE_ROUTES ? this.ofSources(who, id, input.params, query) : this.route(who, id as keyof typeof COMPANY_MAP_ROUTES, input.params, body, query))
    if (idempotencyKey) this.answers.set(idempotencyKey, answer)
    return answer
  }

  /** Whoever may only read asks no source, and so sees none. */
  private ofSources(who: Person, id: string, params: Input['params'], query: unknown): unknown {
    if (!who.write) throw new Refused(403, 'forbidden')
    const answer = sourceAnswer(id, params, query as Parameters<typeof sourceAnswer>[2])
    if (answer === null) throw new Refused(404, 'not_found')
    return answer
  }

  private route(who: Person, id: keyof typeof COMPANY_MAP_ROUTES, params: Input['params'], body: unknown, query: unknown): unknown {
    const key = `${params.kind}/${params.entryId}`
    switch (id) {
      case 'companyMap.list': return this.list(who, query as Query)
      case 'companyMap.get': return this.entryOf(who, this.seen(who, key))
      case 'companyMap.history': return { decisions: [], more: false }
      case 'companyMap.try': { const { kind, content } = body as { kind: CompanyMapKind; content: EntryContent }; return { problems: this.problemsOf(kind, content), checks: [], risk: riskOf(asEntry(kind, content)), alone: aloneBecause(asEntry(kind, content)) } }
      case 'companyMap.create': return this.create(who, body as Created)
      case 'companyMap.decide': return { entry: this.entryOf(who, this.decide(who, this.seen(who, key), body as CompanyMapDecide)), version: { at: NOW, number: this.version } }
      case 'companyMap.decideMany': return this.together(who, body as Together)
      default: throw new Error(`The map in memory has no answer for ${id}.`)
    }
  }

  private seen(who: Person, key: string): Row {
    const row = this.rows.get(key)
    if (!row || row.hiddenFrom.includes(who.id) || (!who.write && !who.approve && !row.approved)) throw new Refused(404, 'not_found')
    return row
  }

  private problemsOf(kind: CompanyMapKind, content: EntryContent): { path: string[]; message: string }[] {
    const part = partOfKind(kind)
    if (!part) return []
    const read = readPart(PACKAGE_PARTS[part].schema, { source: { kind: 'database', ref: 'crm' }, ...content, state: 'draft' })
    return read.ok ? [] : read.problems.filter(({ path }) => !path.includes('variants')).map(({ path, message }) => ({ path: path.map(String), message })).slice(0, 50)
  }

  private itemOf(who: Person, row: Row): CompanyMapItem {
    const { kind, content, area, revision, sources } = row
    const asked = asEntry(kind, content, row.open)
    const owner = typeof content.owner === 'string' ? content.owner : null
    const mayWork = who.write || who.approve
    return {
      kind, id: content.id, title: String(content.title ?? content.id), state: mayWork || row.state === 'outdated' ? row.state : 'approved', risk: kind === 'thing' || kind === 'word' ? 'low' : riskOf(asked), alone: kind === 'thing' || kind === 'word' ? null : aloneBecause(asked),
      owner, ownerPerson: this.personOf(owner?.startsWith('person:') ? owner.slice(7) : null), sources, area, counts: row.approved !== null && row.state !== 'removed' && row.state !== 'outdated', revision, digest: digestOf(content), updatedAt: NOW,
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
    const needed = kind === 'action' && content.effect === 'final' ? this.peopleForFinal : 1
    const given = row.given.filter(({ digest }) => digest === item.digest)
    const blocks: CompanyMapEntry['blocks'] = []
    if (!who.approve) blocks.push('no_right')
    if (row.state === 'approved' || row.state === 'removed') blocks.push('nothing_to_approve')
    else if (who.approve) {
      if (row.writers.includes(who.id) && !this.isAlone()) blocks.push('you_wrote')
      if (!item.owner) blocks.push('no_owner')
      if (item.sources.length === 0) blocks.push('no_source')
      if (problems.length > 0) blocks.push('not_complete')
      if (given.some((one) => one.person === who.id)) blocks.push('you_did')
    }
    return {
      ...item, content, origins: item.sources.map((source) => { const [kind = '', ...ref] = source.split(' '); return { kind, ref: ref.join(' '), place: null, quote: null, access: 'open' as const, file: null, readAt: null, foundBy: null } }), more: false, names: [], open: mayWork ? row.open : [], problems, checks: row.checks,
      outdated: outdated === null ? null : { at: NOW, reason: outdated },
      approved: approved && { by: this.personOf(approved.by), others: [], at: NOW, tested: false, note: approved.note, changes: mayWork ? changesOf(approved.content, row.content) : [] },
      proposals: mayWork ? row.proposals.map((one) => ({ digest: one.digest, at: NOW, changes: changesOf(row.content, one.content), open: [] })) : [],
      approvals: { needed, given: given.map((one) => ({ person: this.personOf(one.person), at: NOW })) }, blocks, rejectMeans: approved ? 'back' : 'out', decides: who.approve ? 'all' : 'nothing', may: { write: who.write, approve: who.approve },
      history: row.history.slice(0, 20), olderHistory: row.history.length > 20,
    }
  }

  private isAlone(): boolean { return this.people.length === 1 }

  private list(who: Person, query: Query): CompanyMapList {
    const all = [...this.rows.values()].filter((row) => !row.hiddenFrom.includes(who.id) && (who.write || who.approve || row.approved !== null))
    const items = all.map((row) => ({ row, item: this.itemOf(who, row) }))
    const states = Object.fromEntries(COMPANY_MAP_STATES.map((state) => [state, items.filter(({ item }) => item.state === state).length])) as CompanyMapList['states']
    const inState = items.filter(({ item }) => (query.state === 'all' ? item.state !== 'removed' : query.state === 'open' ? isOpen(item.state) : item.state === query.state))
    const words = query.search.toLowerCase().split(/\s+/).filter(Boolean)
    const left = inState
      .filter(({ row, item }) => (!query.kind || item.kind === query.kind) && (!query.risk || item.risk === query.risk) && (!query.owner || (query.owner === 'none' ? item.owner === null : item.owner === query.owner)))
      .filter(({ row, item }) => (!query.source || item.sources.includes(query.source)) && (!query.area || (query.area === 'none' ? item.area === null : item.area === query.area)) && words.every((word) => `${item.id} ${LETTERS(row.content)}`.includes(word)))
      .map(({ item }) => item)
    const from = query.after ? Number(query.after) : 0
    const count = <T>(of: (item: CompanyMapItem) => readonly T[]): { value: T; count: number }[] => {
      const counts = new Map<T, number>()
      for (const { item } of inState) for (const value of of(item)) counts.set(value, (counts.get(value) ?? 0) + 1)
      return [...counts].map(([value, number]) => ({ value, count: number })).sort((a, b) => b.count - a.count)
    }
    return {
      version: { at: NOW, number: this.version }, entries: left.slice(from, from + query.limit), next: from + query.limit < left.length ? String(from + query.limit) : null, total: left.length, states,
      facets: { kinds: count(({ kind }) => [kind]), risks: count(({ risk }) => [risk]), owners: count(({ owner }) => [owner]), sources: count(({ sources }) => sources), areas: count(({ area }) => [area]) },
      settings: { peopleForFinal: this.peopleForFinal, approvers: this.people.filter(({ approve }) => approve).length, alone: this.isAlone() },
      may: { write: who.write, approve: who.approve }, approvedByYou: { total: 0, keys: [] },
    }
  }

  /** As the service does it: an entry that does not say where it comes from is made, and nobody can approve it. */
  private create(who: Person, { kind, content, area }: Created): unknown {
    if (!who.write) throw new Refused(403, 'forbidden')
    const taken = new Set([...this.rows.values()].filter((row) => row.kind === kind).map((row) => row.content.id))
    const asked = typeof content.id === 'string' ? content.id : null
    if (asked && taken.has(asked)) throw new Refused(409, 'conflict', { reason: 'taken', entry: this.entryOf(who, this.row(kind, asked)) } satisfies CompanyMapConflict)
    const row = this.add(kind, { ...content, id: asked ?? freeId(idFrom(String(content.title), kind as Exclude<CompanyMapKind, 'thing' | 'word'>), taken) }, { writers: [who.id], area: area ?? null, ...(!content.source && { sources: [] }) })
    this.wrote(who, row, 'write', '')
    return { entry: this.entryOf(who, row), version: null }
  }

  private together(who: Person, { decision, entries, note }: Together): unknown {
    const no = entries.flatMap(({ kind, id, revision }) => {
      const row = this.rows.get(`${kind}/${id}`)
      const reason: CompanyMapRefusal | null = !row ? 'not_there' : row.revision !== revision ? 'changed' : this.entryOf(who, row).alone ? 'alone' : (this.entryOf(who, row).blocks[0] ?? null)
      return reason ? [{ kind, id, reason }] : []
    })
    if (decision !== 'approve') throw new Error(`The map in memory does not decide "${decision}" together.`)
    if (no.length > 0) throw new Refused(409, 'conflict', { reason: 'some', entries: no } satisfies CompanyMapConflict)
    for (const { kind, id, seen, revision } of entries) this.decide(who, this.row(kind, id), { decision, seen: seen!, revision, note: note ?? '' })
    return { decided: entries.map(({ kind, id }) => ({ kind, id })), version: { at: NOW, number: this.version } }
  }

  /** A decision as the service makes it: the right, then what the person saw, then what it does. */
  decide(who: Person, row: Row, asked: CompanyMapDecide): Row {
    const body = CompanyMapDecide.parse(asked)
    const now = this.entryOf(who, row)
    const no = (reason: CompanyMapRefusal): never => { throw new Refused(409, 'conflict', { reason, entry: now } satisfies CompanyMapConflict) }
    const isForApprovers = body.decision === 'approve' || body.decision === 'reject' || body.decision === 'stop'
    if (isForApprovers ? !who.approve : !who.write) throw new Refused(403, 'forbidden')
    if (body.revision !== row.revision || (body.decision === 'approve' && body.seen !== now.digest)) no('changed')
    const note = 'note' in body ? body.note : ''
    switch (body.decision) {
      case 'approve': {
        if (now.blocks[0]) no(now.blocks[0])
        row.given.push({ person: who.id, digest: now.digest })
        if (now.approvals.given.length + 1 >= now.approvals.needed) {
          Object.assign(row, { state: 'approved', outdated: null, approved: { by: who.id, content: row.content, note: note || null }, writers: [] } satisfies Partial<Row>)
          this.version++
        }
        break
      }
      case 'reject':
        if (!isOpen(row.state)) no('nothing_to_reject')
        if (row.approved) Object.assign(row, { content: row.approved.content, state: 'approved', writers: [] } satisfies Partial<Row>)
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
        this.version++
        break
      case 'take_out':
        if (row.state === 'removed') no('taken_out')
        if (row.approved) this.version++
        Object.assign(row, { state: 'removed', approved: null } satisfies Partial<Row>)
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
    Object.assign(row, { content: { ...said, id: row.content.id }, state: 'draft', writers, given: [] } satisfies Partial<Row>)
  }

  private wrote(who: Person, row: Row, decision: CompanyMapDecisionKind, note: string): void {
    this.count++
    row.history.unshift({ id: `00000000-0000-4000-8000-${String(this.count).padStart(12, '0')}`, decision, person: { id: who.id, name: who.name }, at: NOW, note, digest: digestOf(row.content), version: row.state === 'approved' ? { at: NOW, number: this.version } : null })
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
type Together = { decision: string; entries: { kind: CompanyMapKind; id: string; seen?: string; revision: number }[]; note?: string }

const asEntry = (kind: CompanyMapKind, content: EntryContent, open: CompanyMapEntry['open'] = []) => ({ kind, content, open }) as unknown as OntologyEntry
const changesOf = (before: EntryContent, after: EntryContent): CompanyMapEntry['proposals'][number]['changes'] => diffContents(before, after).slice(0, 50).map(({ path, ...sides }) => ({ path: [...path], ...sides }))

/** A map of a made-up shop: the entries of the examples of the package format, in several areas and states. */
export function madeUpMap(people: readonly Person[] = PEOPLE): CompanyServer {
  const server = new CompanyServer(people)
  const areas = ['Sales', 'Service', 'Finance', null]
  let at = 0
  for (const { kind, content } of EXAMPLES) {
    if (kind === 'variant' || server.rows.has(`${kind}/${String(content.id)}`)) continue
    server.add(kind, content, { area: areas[at % areas.length]!, state: at % 3 === 0 ? 'draft' : 'approved', sources: [at % 2 === 0 ? 'database crm' : 'database erp'] })
    at++
  }
  return server
}
