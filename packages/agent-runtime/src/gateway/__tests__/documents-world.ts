/** A knowledge base with contracts whose customers lie in a CRM on a real database (USE-11, #2475): an agent searches, a person looks after the base, and the background work compares both. */
import type { AgentPackage, Connection, Read } from '@nexgile/agent-spec/schema'
import { createKnowledgeConnector } from '../../connectors/knowledge/index.ts'
import { createSealer } from '../../content-checks/index.ts'
import type { ActionResult, JsonObject, RunScope } from '../../contracts/index.ts'
import { RecordDesk, RecordKeeper, type RecordKeeperParts, RecordSeals, RecordsInSearch } from '../../document-records/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { type Asker, BaseChooser, BaseKeeper, CardVectors, type GivenDocument, KnowledgeBases } from '../../knowledge-bases/index.ts'
import { RULES } from '../../knowledge-bases/__tests__/world.ts'
import { DocumentSearch, QuestionVectors } from '../../search/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { systemClock } from '../../clock/index.ts'
import { type AskedWorld, askedWorld } from './asked-world.ts'
import { RELEASE } from './world.ts'

const DAY = 86_400_000
const asker = (id: string, ...roles: string[]): Asker => ({ kind: 'person', id, roles: new Set(roles) })
/** Olivia looks after the base and sees every customer. Kim may read every contract and sees no customer. */
export const OLIVIA = asker('olivia', 'finance-lead')
export const MIA = asker('mia', 'sales-de')
export const KIM = asker('kim', 'care')
export const OLIVIAS_PROGRAM: Asker = { kind: 'access_key', id: 'key-1', roles: new Set(['finance-lead']) }
const stands = { state: 'approved', source: { kind: 'person', ref: 'Olivia' }, owner: 'role:finance-lead', valid: { from: '2027-01-01', until: null } } as const

export const CUSTOMER = {
  id: 'customer', title: 'Customer', description: 'A company that buys from us.', in: { crm: { object: 'customer', key: 'customer_no', strip: 'C-', zeros: 'none', fields: { name: 'name' } } }, leading: 'crm', ...stands,
} as unknown as AgentPackage['things'][string]

/** An order has no name, so a document says its number or nothing. */
export const ORDER = {
  id: 'order', title: 'Order', description: 'What a customer ordered.', in: { warehouse: { object: 'order', key: 'order_no', strip: 'O-', zeros: 'none' } }, leading: 'warehouse', ...stands,
} as unknown as AgentPackage['things'][string]

const TEXT = { type: 'string' } as const
const OR_NOTHING = { type: 'string', nullable: true } as const
const FOUND = {
  type: 'array', items: { type: 'object', properties: {
    title: TEXT, place: TEXT, text: TEXT,
    about: { type: 'array', items: { type: 'object', properties: {
      title: TEXT, key: OR_NOTHING, name: OR_NOTHING, in: TEXT, place: TEXT, is_asked: { type: 'boolean' }, may_be: { type: 'array', items: { type: 'object', properties: { key: OR_NOTHING, name: OR_NOTHING }, required: ['key', 'name'] } },
    }, required: ['title', 'key', 'name', 'in', 'place', 'is_asked'] } },
  }, required: ['title', 'place', 'text'] },
}

export interface Row { thing?: string; title: string; key: string | null; name: string | null; in: string; place: string; is_asked: boolean; may_be?: Array<{ key: string | null; name: string | null }> }
export interface FoundPart { title: string; place: string; text: string; about?: Row[] }
export interface DocumentsWorld extends AskedWorld {
  base: string
  bases: KnowledgeBases
  desk: RecordDesk
  seals: RecordSeals
  lines: Array<[event: string, details: Record<string, string | number>]>
  stopped: Set<string>
  /** One that compares what there is, once. */
  compare(more?: Partial<RecordKeeperParts>): Promise<void>
  put(documents: ReadonlyArray<Partial<GivenDocument> & { key: string; text: string }>, remove?: string[], base?: string): Promise<void>
  /** What an agent finds for this person. */
  find(person: string | null, question: string, more?: { customer?: string; scope?: RunScope; read?: string }): Promise<{ result: ActionResult; scope: RunScope; parts: FoundPart[]; notes: string }>
  /** Every customer row of the CRM is this from now on. */
  customers(work: string): Promise<void>
  /** Moves the time of everything. */
  later(ms: number): void
  textsInDatabase(): Promise<string>
}

export async function documentsWorld(): Promise<DocumentsWorld> {
  const w = await askedWorld(300, { isAcross: true })
  const { store } = w.people.t
  const { clock } = w.parts
  const base = 'contracts'
  const pkg = w.package
  pkg.things = { ...pkg.things, customer: structuredClone(CUSTOMER), order: structuredClone(ORDER) }
  // what a name is compared by, and the people of a country see only some of them
  Object.assign(pkg.connections!.connections, { contracts: { kind: 'knowledge', base, title: 'Contracts', access: 'person' } as unknown as Connection, papers: { kind: 'knowledge', bases: [base, 'offers'], title: 'Papers', access: 'person' } as unknown as Connection })
  const search = (id: string, more: JsonObject): Read => ({
    id, title: 'Search the contracts', connection: 'contracts', call: { search: '${input.question}', limit: 8, by: 'words', ...more },
    input: { type: 'object', properties: { question: { type: 'string' }, customer: { type: 'string' } }, required: ['question'] }, output: FOUND, ...stands,
  }) as unknown as Read
  const reads = {
    'find-contracts': search('find-contracts', { things: ['customer'], across: ['crm'], about: '${input.customer}' }),
    'find-plain': search('find-plain', {}),
    'find-both': search('find-both', { things: ['customer', 'order'], across: ['crm', 'warehouse'], about: '${input.customer}' }),
    // in several bases as in one
    'find-group': { ...search('find-group', { things: ['customer'], across: ['crm'], about: '${input.customer}' }), connection: 'papers' } as unknown as Read,
    // its package says nothing of where the names go
    'find-short': { ...search('find-short', { things: ['customer'], across: ['crm'] }), output: { type: 'array', items: { type: 'object', properties: { title: TEXT, text: TEXT }, required: ['title', 'text'] } } } as unknown as Read,
    'find-texts': { ...search('find-texts', { things: ['customer'], across: ['crm'], about: '${input.customer}' }), output: { type: 'array', items: { type: 'string' } } } as unknown as Read,
  }
  // the same people who may ask about the figures may look into the contracts
  pkg.policies = { ...pkg.policies, contracts: Object.keys(reads).map((id) => `permit (principal, action == Action::"${id}", resource);`).join('\n') }
  Object.assign(pkg.reads, reads)
  for (const id of Object.keys(reads)) pkg.agents.figures!.tools.push(`read:${id}`)
  w.restart()

  const files = new Files({ store, keys: w.keys, clock, rulesOf: () => ({ ...USUAL_FILE_RULES, keepUnusedMs: 400 * DAY }), onError: (error) => console.error(error) })
  const lines: DocumentsWorld['lines'] = []
  const log = { info: (event: string, details: Record<string, string | number>) => void lines.push([event, details]), warn: (event: string, details: Record<string, string | number>) => void lines.push([event, details]) }
  const stopped = new Set<string>()
  const isStopped = async (area: string) => stopped.has(area)
  const bases = new KnowledgeBases({ store, clock, files, usersOf: async () => new Map(), ring: () => {} })
  const keeper = new BaseKeeper({ store, clock, files, areas: () => ['finance'], isStopped, log })
  const models = madeUpModels(madeUpVectorModel())
  const seen = { store, clock: systemClock, models, forVendor: async <T,>(_area: string, text: T) => text }
  const questions = new QuestionVectors(seen)
  const words = new DocumentSearch({ ...seen, questions })
  const seals = new RecordSeals(createSealer(w.keys))
  const connector = createKnowledgeConnector({
    store, clock: { now: () => clock.now(), waitUntil: (time, signal) => systemClock.waitUntil(new Date(Date.now() + time.getTime() - clock.now().getTime()), signal) }, search: words,
    group: { chooser: new BaseChooser({ modelOf: () => models.now, questions, cards: new CardVectors(seen) }), again: null },
    records: new RecordsInSearch({ store, seals }), addressOf: ({ base: of, name, version }) => `https://console.acme.test/${of}/${name}?version=${version}`,
  })
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (areaId, name) => (name.startsWith('knowledge/') ? connector : of(areaId, name)) }
  w.restart()
  const active = async () => ({ name: 'figures', digest: RELEASE })
  const wayTo = (way: Parameters<typeof w.gateway.forDocuments>[0]) => w.gateway.forDocuments(way)
  const desk = new RecordDesk({ store, clock, seals, isOn: (area) => w.parts.mayAskAcross?.(area) === true, packages: async () => [{ digest: RELEASE, pkg: w.package }], wayTo, ring: () => {} })

  for (const id of [base, 'offers']) await bases.make('finance', asker('ada', 'administrator'), { ...RULES, id, title: id === base ? 'Contracts' : 'Offers', owner: 'finance-lead', editors: ['sales-de'], searchers: ['care', 'sales-at'] })
  let asked = 0
  return Object.assign(w, {
    base, bases, desk, seals, lines, stopped,
    async compare(more: Partial<RecordKeeperParts> = {}) {
      await new RecordKeeper({ store, clock, seals, areas: () => ['finance'], isStopped, packageOf: active, wayTo, log, ...more }).compareAll('finance', new AbortController().signal)
    },
    async put(documents: ReadonlyArray<Partial<GivenDocument> & { key: string; text: string }>, remove: string[] = [], into = base) {
      await bases.change('finance', OLIVIA, into, { put: documents.map((one) => ({ ...one })) as GivenDocument[], remove })
      await keeper.round('finance', new AbortController().signal)
    },
    async find(person: string | null, question: string, { customer, scope, read = 'find-contracts' }: { customer?: string; scope?: RunScope; read?: string } = {}) {
      const at = scope ?? (await w.newRun(person ?? 'olivia'))
      // a run searches in the version that answered when it began
      if (!scope) await w.people.sql`update runs set started_at = ${clock.now()} where id = ${at.runId}`
      const result = await w.gateway.act({ scope: at, requestKey: `find/${++asked}`, tool: { kind: 'read', id: read }, input: { question, ...(customer !== undefined && { customer }) }, agentId: 'figures', forPerson: person, observationIds: [] })
      return { result, scope: at, parts: result.kind === 'done' ? (result.output as unknown as FoundPart[]) : [], notes: 'notes' in result ? (result.notes ?? []).join(' ') : '' }
    },
    async customers(work: string) { await w.crm.unsafe(work.replaceAll('$customers', w.place('customer'))) },
    later: (ms: number) => void (w.people.clock.at += ms),
    async textsInDatabase() {
      const rows = await w.people.sql`select to_jsonb(r)::text as row from knowledge_document_records r union all select to_jsonb(k)::text from knowledge_record_kinds k union all select details::text from area_events where type like 'base.%'`
      return rows.map(({ row }: { row: string }) => row).join('\n')
    },
  }) as unknown as DocumentsWorld
}
