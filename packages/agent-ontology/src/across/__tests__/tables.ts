/** Tables of two made-up systems: companies with a number, and how the CRM and the ERP write them. */
import type { ColumnDescription, TableDescription } from '../../from-sql/describe.ts'
import { chance } from '../shape.ts'
import type { MemoryTable, Row } from './worlds.ts'

const next = chance(11)
export const WORDS = ['Nordlicht', 'Lumen', 'Kranz', 'Berger', 'Tallinn', 'Vidar', 'Solaris', 'Morgen', 'Falken', 'Ostsee', 'Rhein', 'Alster']
const CITIES = ['Berlin', 'Hamburg', 'Kiel', 'Bonn', 'Essen', 'Graz', 'Wien', 'Basel']
export interface Company { number: number; name: string; city: string; since: string }
export const companies = (from: number, count: number): Company[] => Array.from({ length: count }, (_, at) => ({ number: from + at, name: `${WORDS[next(12)]} ${WORDS[next(12)]} ${next(900)}`, city: CITIES[next(8)]!, since: `202${next(6)}-0${1 + next(9)}-1${next(9)}` }))

/** A table with its rows. The first column is its key. */
export function table(name: string, rows: Row[], more: Partial<TableDescription> & { types?: Record<string, Partial<ColumnDescription>> } = {}): MemoryTable {
  const { types = {}, ...described } = more
  const columns = Object.keys(rows[0] ?? { id: null }).map((column): ColumnDescription => ({ name: column, kind: /since|ERDAT|changed|LAST/.test(column) ? 'date' : 'text', type: 'varchar(80)', nullable: true, ...types[column] }))
  return { rows, table: { schema: 'public', name, kind: 'table', columns, primaryKey: [columns[0]!.name], uniqueKeys: [], foreignKeys: [], rows: { count: rows.length, how: 'counted' }, readable: true, ...described } }
}
export const inCrm = (list: readonly Company[]): Row[] => list.map(({ number, name, city, since }) => ({ account_no: `C-${String(number).padStart(6, '0')}`, name, city, customer_since: since }))
export const inErp = (list: readonly Company[], key = 'KUNNR'): Row[] => list.map(({ number, name, city, since }) => ({ [key]: String(number).padStart(10, '0'), NAME1: name.toUpperCase(), ORT01: city, ERDAT: since }))

export const all = companies(1_000, 600)
export const crm = all.slice(0, 560)
export const erp = all.slice(20)
