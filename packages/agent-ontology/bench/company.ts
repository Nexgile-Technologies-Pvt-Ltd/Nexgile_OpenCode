/** The company of the comparison (ONT-8): its 40 tables, its finance system and its two procedures, and the right map of them. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { WrittenDocument } from '../src/from-documents/index.ts'
import type { RightList, RightRule } from './procedures.ts'

export const COMPANY = join(import.meta.dir, 'company')
export const FINANCE_API = join(COMPANY, 'finance.yaml')
const PROCEDURES = ['returns-procedure', 'supplier-claims']

/** Columns of a table, or fields of a thing of a service. `at` is `public.returns` or `finance:Invoice`. */
export interface End { at: string; columns: string[] }
export interface RightObject { at: string; is: string; /** Each of them is a right key. None: nobody can say one. */ keys: string[][] }
export interface RightLink { from: End; to: End; /** This one says the same. */ or: End | null; key: boolean; /** Rows that find a partner, of those that have a value. Null: nobody can count them. */ found: [number, number] | null }
export interface RightOperation { call: string; kind: 'read' | 'action'; check: string[] }
export interface RightMap {
  objects: RightObject[]
  links: RightLink[]
  rules: RightRule[]
  operations: RightOperation[]
  /** Right too, and nobody has to find it. */
  also: { objects: string[]; links: Pick<RightLink, 'from' | 'to'>[]; operations: string[]; sentences: string[] }
}

/** `service.repairs (rma, pos)`. */
export function endOf(text: string): End {
  const [, at, columns] = /^(.+) \(([^()]+)\)$/.exec(text) ?? []
  if (at === undefined || columns === undefined) throw new Error(`“${text}” is no place: write public.returns (sku)`)
  return { at, columns: columns.split(',').map((name) => name.trim()) }
}

/** Makes the 20 tables of the returns desk in a database in which Stockly is installed, or makes them again. */
export const returnsDeskSql = (): string => `begin;\ndrop schema if exists service cascade;\n${readFileSync(join(COMPANY, 'returns-desk.sql'), 'utf8')}commit;`

const parsed = (name: string): unknown => parse(readFileSync(join(COMPANY, `${name}.yaml`), 'utf8'))

export const companyDocuments = (): WrittenDocument[] => companyProcedures().flatMap(({ files }) => files.map((name) => ({ name, text: readFileSync(join(COMPANY, name), 'utf8') })))
export const companyProcedures = (): (RightList & { title: string; files: string[] })[] => PROCEDURES.map((name) => parsed(name) as RightList & { title: string; files: string[] })

/** `STOCKLY_OBJECTS` and `STOCKLY_LINKS` of infra/dev/fake-business/stockly.ts, which another developer wrote. They are handed in, because this package may load nothing of the development stack. */
export interface Warehouse {
  objects: readonly { table: string; kind: 'table' | 'view'; title: string; /** Null: nothing makes one row different from all others. */ identity: string[] | null }[]
  links: readonly WarehouseLink[]
}
interface WarehouseLink { from: { table: string; columns: string[] }; to: { table: string; columns: string[] }; declared: boolean; /** Right, and nobody has to find it. */ implied: boolean; found: number; of: number }

export function rightMap(warehouse: Warehouse): RightMap {
  const file = parsed('right') as {
    objects: RightObject[]
    links: { from: string; to: string; or?: string; key?: true; found?: string }[]
    also_links: { from: string; to: string }[]
    operations: { call: string; kind: 'read' | 'action'; check?: string[] }[]
    also_operations: string[]
  }
  const sides = ({ from, to }: WarehouseLink) => ({ from: { at: from.table, columns: from.columns }, to: { at: to.table, columns: to.columns } })
  const procedures = companyProcedures()
  return {
    objects: [...warehouse.objects.filter(({ kind }) => kind === 'table').map(({ table, title, identity }) => ({ at: table, is: title, keys: identity ? [identity] : [] })), ...file.objects],
    links: [
      ...warehouse.links.filter(({ implied }) => !implied).map((link) => ({ ...sides(link), or: null, key: link.declared, found: [link.found, link.of] as [number, number] })),
      ...file.links.map(({ from, to, or, key = false, found }) => ({ from: endOf(from), to: endOf(to), or: or === undefined ? null : endOf(or), key, found: found === undefined ? null : (found.split('/').map(Number) as [number, number]) })),
    ],
    rules: procedures.flatMap(({ rules }) => rules),
    operations: file.operations.map((one) => ({ ...one, check: one.check ?? [] })),
    also: {
      objects: warehouse.objects.filter(({ kind }) => kind === 'view').map(({ table }) => table),
      links: [...warehouse.links.filter(({ implied }) => implied).map(sides), ...file.also_links.map(({ from, to }) => ({ from: endOf(from), to: endOf(to) }))],
      operations: file.also_operations,
      sentences: procedures.flatMap(({ also = [], contradictions = [], unclear = [] }) => [...also, ...unclear, ...contradictions.flatMap(({ quotes }) => quotes)]),
    },
  }
}
