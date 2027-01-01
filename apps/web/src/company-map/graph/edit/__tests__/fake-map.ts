/** A map that answers as the service does, in this process: what the store of somebody's changes is tried with (GRF-2). */
import { around, type Content, keyOf, kindOf, idIn, type MapText } from '@nexgile/agent-ontology/edit'
import { COMPANY_MAP_GRAPH_ROUTES, PlatformApiError, type CompanyMapGraphSave, type CompanyMapGraphSaved, type CompanyMapGraphText } from '@nexgile/platform-client'
import type { EditCalls } from '../desk'

interface Row { text: MapText; revision: number; state: CompanyMapGraphText['state']; counts: boolean; more: boolean }
export const textOf = (kind: MapText['kind'], id: string, content: Content, sources: string[] = []): MapText => ({ kind, id, content, area: null, sources })
export const SHOP: MapText[] = [
  textOf('object', 'customer', { title: 'Customer', table: 'customers', key: 'number', fields: { number: {}, name: {} } }, ['database crm']),
  textOf('object', 'buyer', { title: 'Buyer', table: 'buyers', key: 'id', fields: { id: {}, name: {} } }, ['database erp']),
  textOf('object', 'order', { title: 'Order', table: 'orders', key: 'number', fields: { number: {}, customer: {} } }, ['database crm']),
  textOf('link', 'placed-by', { title: 'was placed by', from: { object: 'order', fields: ['customer'] }, to: { object: 'customer', fields: ['number'] }, many: 'from' }, ['database crm']),
  textOf('number', 'orders', { title: 'Orders', object: 'order', formula: 'count()' }, ['person somebody']),
]
export const conflict = (entries: { kind: string; id: string; reason: string }[]): PlatformApiError => new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason: 'some', entries } })
export const lineGone = (): PlatformApiError => new PlatformApiError({ status: 0, code: 'network', message: 'gone' })

export class FakeMap {
  readonly rows = new Map<string, Row>()
  /** How often something was written, by what keys. */
  readonly done: string[] = []
  private readonly answers = new Map<string, CompanyMapGraphSaved>()
  /** What happens to the next requests to save: `before` nothing was done, `after` only the answer is lost, `busy` another try is on its way. */
  fate: ('before' | 'after' | 'busy' | PlatformApiError)[] = []
  asked: string[][] = []
  alone = false
  constructor(texts: readonly MapText[] = SHOP) { for (const text of texts) this.rows.set(keyOf(text), { text, revision: 1, state: 'approved', counts: true, more: false }) }

  /** Somebody else writes it. */
  write(key: string, content: Content): void { const row = this.rows.get(key); this.rows.set(key, { text: { ...(row?.text ?? textOf(kindOf(key), idIn(key), {})), content }, revision: (row?.revision ?? 0) + 1, state: 'draft', counts: row?.counts ?? false, more: false }) }
  approve(key: string): void { const row = this.rows.get(key)!; this.rows.set(key, { ...row, revision: row.revision + 1, state: 'approved', counts: true }) }

  readonly calls: EditCalls = {
    name: 'company.test',
    texts: async (keys) => {
      this.asked.push([...keys])
      const all = new Map([...this.rows].map(([key, { text }]) => [key, text]))
      const wanted = around(all, keys)
      const entries = [...this.rows.values()].filter(({ text }) => wanted.has(keyOf(text))).map(({ text, ...row }) => ({ ...text, content: { ...text.content }, sources: [...text.sources], ...row }))
      return COMPANY_MAP_GRAPH_ROUTES['companyMapGraph.texts'].response.parse({ entries }).entries
    },
    tryLink: async () => ({ ok: false, why: 'no_way', source: null, because: null }),
    save: async (given, key) => {
      const fate = this.fate.shift()
      if (fate instanceof PlatformApiError) throw fate
      if (fate === 'busy') throw new PlatformApiError({ status: 409, code: 'conflict', message: 'busy', details: { reason: 'idempotency_in_progress' } })
      if (fate === 'before') throw lineGone()
      const body = COMPANY_MAP_GRAPH_ROUTES['companyMapGraph.save'].body.parse(given)
      const answer = this.answers.get(key) ?? this.put(body)
      this.answers.set(key, answer)
      if (fate === 'after') throw lineGone()
      return COMPANY_MAP_GRAPH_ROUTES['companyMapGraph.save'].response.parse(answer)
    },
  }
  /** What nobody of the page sees: the map gives the next id. */
  hidden = new Set<string>()
  private put({ entries, approve = false }: CompanyMapGraphSave): CompanyMapGraphSaved {
    const reasons = entries.flatMap((one) => {
      const key = `${one.kind}/${one.id}`
      const row = this.rows.get(key)
      const reason = one.do === 'make' ? (row ? 'taken' : null) : !row ? 'not_there' : row.revision !== one.revision ? 'changed' : null
      return reason ? [{ kind: one.kind, id: one.id, reason }] : []
    })
    if (reasons.length > 0) throw conflict(reasons)
    const saved = entries.map((one): CompanyMapGraphSaved['entries'][number] => {
      const isTaken = one.do === 'make' && this.hidden.has(`${one.kind}/${one.id}`)
      const id = isTaken ? `${one.id}-2` : one.id
      const key = `${one.kind}/${id}`
      const row = this.rows.get(key)
      this.done.push(`${one.do} ${key}`)
      const counts = this.alone && approve
      if (one.do === 'take_out') { this.rows.delete(key); return { kind: one.kind, id, was: null, became: 'out', revision: (row?.revision ?? 0) + 1, why: null } }
      const revision = (row?.revision ?? 0) + 1
      this.rows.set(key, { text: { kind: one.kind, id, content: one.content, area: one.do === 'make' ? (one.area ?? null) : (row?.text.area ?? null), sources: row?.text.sources ?? [] }, revision, state: counts ? 'approved' : 'draft', counts: counts || (row?.counts ?? false), more: false })
      return { kind: one.kind, id, was: isTaken ? one.id : null, became: counts ? 'counts' : 'draft', revision, why: null }
    })
    return { version: null, waits: false, entries: saved }
  }
}
