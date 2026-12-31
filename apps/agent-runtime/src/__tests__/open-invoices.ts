/**
 * The example `open-invoices` (STP-4) with a finance system that has as many open invoices as a test wants, and a made-up model that reads the list
 * as it stands in front of it, in either form. For the tests of the Runtime and for the Console.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { putConnection } from '@nexgile/agent-runtime/store'
import { writeShort } from '@nexgile/agent-spec/short-table'
import { type Asked, dataIn, type ScriptAnswer } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import type { TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/open-invoices')
export const openInvoicesFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))

export interface OpenInvoice extends JsonObject {
  invoiceId: string
  supplier: string
  due: string
  total: string
}
const SUPPLIERS = ['Lamps and more', 'Paper, pens and ink', 'North Freight', 'Müller "Süd" GmbH']
/** The same ones each time. Every fifth is due on the first of March. */
export const madeUpInvoices = (count: number): OpenInvoice[] =>
  Array.from({ length: count }, (_, at) => ({ invoiceId: `2026-${4401 + at}`, supplier: SUPPLIERS[at % SUPPLIERS.length]!, due: at % 5 === 0 ? '2027-03-01' : `2027-04-${String(10 + (at % 20)).padStart(2, '0')}`, total: ((at + 1) * 12.5).toFixed(2) }))

export interface FinanceSystem {
  url: string
  invoices: OpenInvoice[]
  asked: number
  stop(): Promise<void>
}
export function financeSystem(invoices = madeUpInvoices(40)): FinanceSystem {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => (system.asked++, Response.json(system.invoices)) })
  const system: FinanceSystem = { url: server.url.origin, invoices, asked: 0, stop: () => server.stop(true) }
  return system
}

/** What a good model pays on this day: what is due, in the form that it was asked for. */
export function paysWhatIsDue({ system, input, answers }: Asked): ScriptAnswer {
  if (answers.length === 0) return { tool: 'list-invoices', input: {} }
  const due = (dataIn(answers[0]!) as unknown as OpenInvoice[]).filter((one) => one.due <= String(input.day))
  const says = { payments: due.map(({ invoiceId, total, due: day }) => ({ invoiceId, total, why: `Due on ${day}, and today is ${String(input.day)}` })) }
  return { says: /\b[Ww]rite (?:it|all of it) in a short form\b/.test(system) ? writeShort(says) : says }
}

/** Makes the package the active one of an area, whose settings or database know the connection `ledgerly`. `change`: of its files. */
export async function activateOpenInvoices(program: Program, { url, sponsor, area = 'finance', change }: { url?: string; sponsor: TestCaller; area?: string; change?: Record<string, [from: string, to: string]> }): Promise<string> {
  const { store, clock, identities, releases } = program.runtime
  if (url !== undefined) await store.inArea(area, (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: { url, sign_in: 'none' }, by: 'test', at: clock.now() }))
  const releaseId = await installedRelease(program, { files: openInvoicesFiles(), ...(change && { change }) }, area)
  const result = await releases.activate({ areaId: area, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'payments-of-today'], ['agent', 'payment-planner']] as const) await identities.put(area, { kind, package: 'open-invoices', id, sponsor: sponsor.id, until: last, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
  return releaseId
}
