/**
 * The trading company of the package `figures` with its tables in three systems (#2459): orders in the warehouse, customers and their invoices in another database, and complaints in a file that
 * came with the package. The rows are the same, so each question has the same answer as over the one database of `figures.ts`.
 */
import { writeTable } from '@nexgile/agent-spec/own-tables'
import type { AgentPackage, BusinessObject } from '@nexgile/agent-spec/schema'
import type { FigureRow, FigureRows, FigureTable } from './figures.ts'

export const SYSTEM_OF: Record<FigureTable, 'warehouse' | 'crm' | 'files'> = { order: 'warehouse', 'order-line': 'warehouse', product: 'warehouse', customer: 'crm', invoice: 'crm', complaint: 'files' }
/** The one that the read of the package names first. */
export const FIRST = 'warehouse'

/** `map`: as `figureMap` gives it. */
export function inThreeSystems(map: AgentPackage, rows: FigureRows): AgentPackage {
  const whole = structuredClone(map)
  const { connections } = whole.connections!
  connections.crm = { kind: 'sql', title: 'The CRM', access: 'itself' } as never
  connections.files = { kind: 'tables', title: 'Files of the package', access: 'itself' } as never
  for (const [table, system] of Object.entries(SYSTEM_OF)) whole.objects[table]!.questions!.connection = system
  whole.objects.complaint!.table = 'complaints'
  const read = whole.reads['ask-figures']!
  Object.assign(read.call, { across: ['crm', 'files'] })
  return { ...whole, tables: { ...whole.tables, ...filesOf('complaints', whole.objects.complaint!.fields, rows.complaint) } }
}

/** A table as the files of a package have it. */
export function filesOf(name: string, fields: BusinessObject['fields'], rows: readonly FigureRow[]): Record<string, string> {
  const names = Object.keys(fields)
  const texts = writeTable(names.map((field) => fields[field]!.column ?? field), rows.map((row) => names.map((field) => (row[field] === null || row[field] === undefined ? null : String(row[field])))), 400_000)
  return Object.fromEntries(texts.map((text, at) => [at === 0 ? name : `${name}.${at + 1}`, text]))
}
