/** Tables that agents may be asked about, for the browser tests of DAT-4: a real Runtime with a database for tests, and made-up entries of the map. */
import type { APIRequestContext, Page } from '@playwright/test'
import type { StudioAsked, StudioProject } from '@nexgile/platform-client'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { mapPath, type Draft } from './map.ts'
import { makeProject, type TextFile } from './projects.ts'
import { startProgram, type RuntimeProgram } from './runtime-program.ts'
import type { StudioOrg } from './studio.ts'

type Project = Pick<StudioProject, 'id'>

/** A package with a head and its database. */
export const QUESTIONS: TextFile[] = [
  { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: questions-about-sales\nversion: 0.1.0\ntitle: Questions about sales\n' },
  { path: 'connections.yaml', content: 'connections:\n  warehouse: { kind: sql, title: Warehouse, access: itself }\n' },
]
export const makeQuestions = (request: APIRequestContext, org: StudioOrg, title = 'Questions about sales') => makeProject(request, org, title, QUESTIONS)

/** The real Runtime of apps/agent-runtime/src/__tests__/tables-runtime-program.ts, connected with the organisation. */
export async function startTablesRuntime(request: APIRequestContext, org: StudioOrg, name = 'Berlin'): Promise<RuntimeProgram & { id: string }> {
  const client = platformClient(request)
  const { runtime, pairing } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const program = startProgram('tables-runtime-program.ts', [stack.api, pairing.code])
  try {
    await program.says('ready')
    // it says which databases it has with its first question
    for (let look = 0; ; look++) {
      const { areas } = await client.call('studio.runtimes.get', { params: { orgId: org.id, runtimeId: runtime.id } })
      if (areas.length > 0) break
      if (look > 100) throw new Error('The Runtime says nothing about its areas.')
      await new Promise((done) => setTimeout(done, 200))
    }
  } catch (err) {
    await program.close()
    throw err
  }
  return { ...program, id: runtime.id }
}

export const askedOf = (request: APIRequestContext, org: StudioOrg, project: Project): Promise<StudioAsked> =>
  platformClient(request).call('studio.tables.asked', { params: { orgId: org.id, projectId: project.id } })
export const databasePath = (org: StudioOrg, project: Project) => mapPath(org, project, { page: 'database' })

const SAID = { owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } }
const SOURCE = { kind: 'database', ref: 'warehouse', place: 'table sales.orders', read_at: '2026-12-20T08:00:00Z', found_by: { method: 'key' } }

/** Orders as in the target picture, with so many columns more. */
export function askedTable(id: string, title: string, over: { columns?: number; table?: string; also?: string[]; rows?: unknown[]; fields?: Record<string, unknown> } = {}): Draft {
  const { columns = 0, table = `sales.${id}`, also, rows = [{ who: 'role:sales-de', where: 'region == "DE"' }, { who: 'role:finance-head', all: true }], fields = {} } = over
  return {
    kind: 'object',
    content: {
      id, title, description: 'What customers ordered in the shop.', ...SAID, table, key: ['id'], source: { ...SOURCE, place: `table ${table}` },
      questions: { connection: 'warehouse', ...(also && { also }), rows },
      fields: {
        id: { type: 'integer', title: 'Order number', description: 'The number on the invoice', agents_may: ['show', 'join'] },
        orderedAt: { type: 'string', format: 'date-time', column: 'ordered_at', title: 'Order date', description: 'When the customer pressed “Buy”', agents_may: ['show', 'group'] },
        region: { type: 'string', title: 'Region', description: 'Where it is delivered', agents_may: ['show', 'group'], examples: ['DE', 'AT', 'CH'] },
        netAmount: { type: 'string', format: 'decimal', column: 'net_amount', title: 'Net amount', description: 'Without tax, in euros', agents_may: ['show', 'add_up'] },
        state: { type: 'string', title: 'State', agents_may: ['show', 'group'], examples: ['open', 'paid', 'cancelled'] },
        email: { type: 'string', title: 'Email', personal: true, agents_may: 'never' },
        ...Object.fromEntries(Array.from({ length: columns }, (_, at) => [`${id}Column${at + 1}`, { type: 'string', title: `Column ${at + 1} of ${title}`, agents_may: ['show'] }])),
        ...fields,
      },
    },
  }
}
export const askedNumber = (id: string, title: string, object: string, over: Record<string, unknown> = {}): Draft => ({
  kind: 'number',
  content: { id, title, description: 'What was sold.', ...SAID, object, formula: 'sum(netAmount)', where: 'state != "cancelled"', unit: 'EUR', day: 'orderedAt', source: { ...SOURCE, place: `number ${id}` }, ...over },
})

export const askedRow = (page: Page, key: string) => page.locator(`[data-asked-row="${key}"]`)
