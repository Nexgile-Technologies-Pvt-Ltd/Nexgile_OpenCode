/**
 * A company with its rules in SharePoint: the gateway with the real ledger, record, approved pages and checks of the content on PostgreSQL,
 * and the real connector, which reads from the made-up Microsoft with the rights of the person who asks.
 */
import type { AgentPackage, Read } from '@nexgile/agent-spec/schema'
import { World as SharePoint } from '../../connectors/sharepoint/__tests__/world.ts'
import type { ActionRequest, ActionResult, JsonObject, RunScope, SourceDocument, ToolCall } from '../../contracts/index.ts'
import { gatewayWorld, type GatewayWorld } from '../../gateway/__tests__/world.ts'
import { putApprovedPage, type ApprovedPageRow } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredPages } from '../index.ts'

const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const search = (id: string, use: Read['use']): Read => ({
  id, title: 'Search the handbook', connection: 'handbook', call: { search: '${input.question}', limit: 10 }, ...(use && { use }),
  input: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] }, output: { type: 'array', items: { type: 'string' } }, ...stands,
}) as Read

/** The refunds with two ways into the handbook. */
export function withHandbook(pkg: AgentPackage): AgentPackage {
  Object.assign(pkg.connections!.connections, { handbook: { kind: 'sharepoint', access: 'person' } })
  Object.assign(pkg.reads, { 'ask-handbook': search('ask-handbook', undefined), 'find-rules': search('find-rules', 'decide') })
  for (const id of ['refund-agent', 'reader']) pkg.agents[id]!.tools.push('read:ask-handbook', 'read:find-rules')
  pkg.agents['refund-agent']!.team = { helpers: [{ agent: 'reader' }] }
  const workflow = pkg.workflows.refund!
  workflow.steps.push(...(['ask-handbook', 'find-rules'] as const).map((read) => ({ id: read, title: read, kind: 'read' as const, read, with: { question: '${input.invoiceId}' } })))
  // after the agent has decided, the workflow does something that needs no person by itself
  workflow.steps.push({ id: 'book-small', title: 'Book it', kind: 'action', action: 'book-small-refund', with: { invoiceId: '${input.invoiceId}', amount: '10.00' } })
  return pkg
}

export interface Company extends GatewayWorld {
  /** Made anew for each test: a site with a library, and Mia and Victor who may read it. */
  handbook: SharePoint
  /** The connector is called like this. */
  calls: ToolCall[]
  open(): Promise<void>
  find(scope: RunScope, more?: Partial<Omit<ActionRequest, 'input'>> & { question?: string; use?: 'explain' | 'decide' }): Promise<ActionResult>
  /** Approves a page of the handbook as it is now, by its title. `find`: words that it has. */
  approve(title: string, more?: Partial<ApprovedPageRow> & { find?: string }): Promise<ApprovedPageRow>
}

let count = 0

export async function company(): Promise<Company> {
  const w = (await gatewayWorld()) as Company
  withHandbook(w.package)
  w.calls = []
  const { of } = w.parts.connectors
  const { store } = w.people.t
  w.parts.connectors = {
    of: async (areaId, name) => {
      if (name !== 'handbook') return of(areaId, name)
      const connector = w.handbook.connector({ connectionOf: async (_area, _name, person) => ({ settings: w.handbook.settings, secret: (person !== null && w.handbook.tokens.get(person)) || null }) })
      return { ...connector, read: (call, signal) => (w.calls.push(call), connector.read(call, signal)) }
    },
  }
  w.parts.pages = new StoredPages({ store, clock: w.parts.clock })
  await openConnections(store, 'finance', w.package)
  w.open = async () => {
    w.handbook = await SharePoint.open()
    // Ada and Ben of the Runtime are Mia and Victor of the company
    w.handbook.tokens.set('ada', w.handbook.tokens.get('mia')!)
    w.handbook.tokens.set('ben', w.handbook.tokens.get('victor')!)
    w.calls.length = 0
    await w.people.sql`delete from approved_pages`
    w.restart()
  }
  w.find = (scope, { question = 'lantern', use = 'decide', ...more } = {}) =>
    w.gateway.act({ scope, requestKey: `find/${++count}`, tool: { kind: 'read', id: use === 'decide' ? 'find-rules' : 'ask-handbook' }, input: { question }, agentId: 'refund-agent', forPerson: 'ada', observationIds: [], about: {}, ...more })
  w.approve = async (title, { find = 'lantern', ...more } = {}) => {
    const seen = await w.handbook.connector().read({ areaId: 'support', connection: 'handbook', operation: { search: find, limit: 1 }, input: {} as JsonObject, outputSchema: null, forPerson: 'mia', attemptId: null, key: null, expectVersion: null, timeoutMs: 30_000, onlyPages: [] })
    const page = seen.kind === 'done' ? seen.documents!.find((one) => one.title === title) : undefined
    if (!page) throw new Error(`Nobody finds "${title}": ${JSON.stringify(seen)}`)
    const row = {
      connection: 'handbook', page: page.page, version: page.version, title, address: page.address, owner: 'finance-lead', from: '2026-01-01', until: '2030-12-31', holdsFor: {}, note: null, approvedBy: 'cora', approvedAt: w.people.clock.now(), newerVersion: null, newerAt: null, told: null,
      messageId: null, ...more,
    }
    await store.inArea('finance', (tx) => putApprovedPage(tx, row))
    return row
  }
  return w
}

export const textsOf = (result: ActionResult): string[] => (result.kind === 'done' ? (result.output as string[]) : [`${JSON.stringify(result)}`])
export const documentsOf = (result: ActionResult): SourceDocument[] => (result.kind === 'done' ? (result.documents ?? []) : [])
export const whyOf = (result: ActionResult) => Object.fromEntries(documentsOf(result).map(({ title, why }) => [title, why]))
