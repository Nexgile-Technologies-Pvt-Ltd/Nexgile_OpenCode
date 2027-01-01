/** The service of DRF-4 in memory, for the tests: one source with two tables, a map that a test fills, and every call written down. What the real one does is tested in platform-api (company-map/models/__tests__). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CompanyModel, CompanyModelChoice, CompanyModelCompared, CompanyModelTables, CompanyModelTake, CompanyModelTried } from '@nexgile/platform-client'
import { answer } from '../answers'
import { ModelStore, type ChosenFile, type ModelDeps } from '../model-store'

const LUMINA = join(import.meta.dir, '../../../../../../infra/dev/company/models')
export const fileOf = (path: string, text: string | Uint8Array): ChosenFile => {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text
  return { path, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer }
}
export const ofLumina = (path: string, name = path): ChosenFile => fileOf(name, readFileSync(join(LUMINA, path)))

/** Two tables, four numbers that can be said here, and one that cannot. */
export const SHOP = `semantic_models:
  - name: orders
    model: ref('orders')
    defaults: { agg_time_dimension: placed_at }
    entities:
      - { name: order, type: primary, expr: id }
      - { name: customer, type: foreign, expr: customer_id }
    dimensions:
      - { name: placed_at, type: time, type_params: { time_granularity: day } }
      - { name: state, type: categorical }
    measures:
      - { name: turnover, agg: sum, expr: total }
      - { name: orders, agg: count, expr: id }
  - name: customers
    model: ref('customers')
    entities:
      - { name: customer, type: primary, expr: id }
    dimensions:
      - { name: city, type: categorical }
    measures:
      - { name: customers, agg: count_distinct, expr: id }
metrics:
  - { name: turnover, label: Turnover, description: What we bill., type: simple, type_params: { measure: turnover } }
  - { name: orders, label: Number of orders, type: simple, type_params: { measure: orders } }
  - { name: average_order, label: Average order, type: ratio, type_params: { numerator: turnover, denominator: orders } }
  - { name: customers, label: Customers, type: simple, type_params: { measure: customers } }
  - { name: turnover_this_year, label: Turnover so far, type: cumulative, type_params: { measure: turnover, grain_to_date: year } }
`

type Found = CompanyModelTables['found'][number]
export const table = (name: string, columns: [string, string][], source = 'erp'): Found => ({
  source: { key: source, name: source === 'erp' ? 'ERP of the shop' : source, system: 'postgres' },
  table: { schema: 'sales', name, kind: 'table', about: null, primaryKey: ['id'], columns: columns.map(([one, type]) => ({ name: one, type, nullable: true, about: null, shown: 'all' })) },
  object: null,
}) as never
const OF_ORDERS: [string, string][] = [['id', 'integer'], ['customer_id', 'integer'], ['total', 'numeric'], ['placed_at', 'date'], ['state', 'text']]
export const ORDERS = table('orders', OF_ORDERS)
export const OLD_ORDERS = table('orders', OF_ORDERS, 'old-erp')
export const CUSTOMERS = table('customers', [['id', 'integer'], ['city', 'text']])

export const digest = (text: string): string => `sha256:${new Bun.CryptoHasher('sha256').update(text).digest('hex')}`
type Entry = CompanyModelCompared['entries'][number]
export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: Record<string, unknown> = {}) { super(code) }
}

export class ModelsService {
  readonly asked: { id: string; body: unknown; key?: string }[] = []
  readonly failing = new Map<string, unknown>()
  tables: Found[] = [ORDERS, CUSTOMERS]
  models: CompanyModel[] = []
  /** What a test says about an entry of the comparison, by its kind and title. Everything else is new. */
  readonly knows = new Map<string, Partial<Entry>>()
  readonly results = new Map<string, Partial<CompanyModelTried['numbers'][number]>>()
  /** Holds the answers of this route back until the test lets them go. */
  readonly holding = new Map<string, Promise<unknown>>()

  readonly call = async (id: string, input: { body?: unknown; query?: unknown }, options: { idempotencyKey?: string; signal?: AbortSignal } = {}): Promise<unknown> => {
    const body = input.body ?? input.query
    this.asked.push({ id, body: structuredClone(body), ...(options.idempotencyKey && { key: options.idempotencyKey }) })
    await this.holding.get(id)
    options.signal?.throwIfAborted()
    const fails = this.failing.get(id)
    if (fails !== undefined) { this.failing.delete(id); throw fails }
    return this.answer(id, body as never)
  }

  private answer(id: string, body: { tables: { name: string }[]; numbers: string[]; entries: CompanyModelTake['entries']; choices: { at: number; choice: CompanyModelChoice }[] }): unknown {
    switch (id) {
      case 'companyMapModels.list': return { models: this.models }
      case 'companyMapModels.tables': return { found: this.tables.filter(({ table: { name } }) => body.tables.some((one) => one.name.toLowerCase() === name)), isCut: false, sources: 1 } satisfies CompanyModelTables
      case 'companyMapModels.compare': return { entries: this.compared(body.entries) }
      case 'companyMapModels.take': {
        const entries = this.compared(body.entries)
        const said = new Map(body.choices.map(({ at, choice }) => [at, choice]))
        const undecided = entries.filter(({ at, ours: one, choice }) => one?.says === 'other' && !one.isSame && !(said.get(at) ?? choice)).length
        return { drafted: { added: entries.length - undecided, updated: 0, unchanged: 0, proposed: 0, stayRemoved: 0, notReadable: 0, noSuchSource: 0, sameNames: [] }, numbers: entries.flatMap(({ kind, id: one, title }) => (kind === 'number' ? [{ id: one!, title }] : [])), undecided }
      }
      case 'companyMapModels.try': return { numbers: body.numbers.map((one) => ({ id: one, title: one, why: null, note: null, value: '12345.5', unit: 'EUR', ms: 3, ...this.results.get(one) })) } satisfies CompanyModelTried
      default: throw new Error(`no answer for ${id}`)
    }
  }

  private compared(entries: CompanyModelTake['entries']): Entry[] {
    return entries.map(({ kind, content }, at) => ({ at, kind, id: content.id ?? String(content.title).toLowerCase().replaceAll(' ', '-'), title: String(content.title), becomes: 'added', changes: [], ours: null, choice: null, ...this.knows.get(`${kind} ${content.title}`) }) as unknown as Entry)
  }

  of(id: string) { return this.asked.filter((one) => one.id === id) }
}

/** A number of the map that says something else than the model. */
export const ours = (title: string, content: Record<string, unknown>, over: Partial<NonNullable<Entry['ours']>> = {}): Partial<Entry> =>
  ({ becomes: 'proposed', ours: { id: title.toLowerCase(), title, state: 'approved', digest: digest(JSON.stringify(content)), content: { id: title.toLowerCase(), title, ...content }, isSame: false, says: 'other', ...over } }) as never

export const storeOf = (service: ModelsService, kept?: ModelDeps['kept']): ModelStore => new ModelStore({ ...(kept && { kept }), client: service as never, orgId: '00000000-0000-4000-8000-0000000000a1', ask: async (files, question) => structuredClone(answer(files, question)), now: () => '2027-01-04T08:00:00.000Z' })
