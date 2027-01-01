/**
 * Services that a company has made for itself, as a test describes them: `{ "Z_SALES_SRV": { "version": 2, "sets": { "Customers": { "key": ["Kunnr"], "fields":
 * { "Kunnr": { "type": "Edm.String", "length": 10 } }, "rows": [{ "Kunnr": "4711" }] } } } }`. They can be read and not changed.
 */
import { BadCommand, isRecord } from '../core.ts'
import { type OwnField, type Row, SERVICES, type Table, TABLES, type Value } from './tables.ts'

export interface OwnService { version: 2 | 4; path: string; tables: Record<string, Table>; rows: Record<string, Row[]> }
/** Where such a service lies. */
export const ownPath = (name: string, version: 2 | 4): string => (version === 2 ? `/sap/opu/odata/sap/${name}` : `/sap/opu/odata4/sap/${name.toLowerCase()}_group/srvd_a2x/sap/${name}/0001`)

const TYPES = new Set(['Edm.String', 'Edm.Guid', 'Edm.Int32', 'Edm.Int64', 'Edm.Decimal', 'Edm.Double', 'Edm.Boolean', 'Edm.DateTimeOffset'])
const TYPES_OF: Readonly<Record<2 | 4, ReadonlySet<string>>> = { 2: new Set([...TYPES, 'Edm.DateTime', 'Edm.Time']), 4: new Set([...TYPES, 'Edm.Date', 'Edm.TimeOfDay']) }

export function readServices(value: unknown): Map<string, OwnService> {
  if (!isRecord(value)) throw new BadCommand('services is an object, by the name of each service')
  const names = new Set<string>(Object.keys(TABLES))
  return new Map(Object.entries(value).map(([name, one]): [string, OwnService] => {
    if (!/^[A-Z]\w{1,40}$/.test(name) || Object.hasOwn(SERVICES, name) || !isRecord(one) || (one.version !== 2 && one.version !== 4) || !isRecord(one.sets)) throw new BadCommand(`${JSON.stringify(name)} needs a name of its own, a version (2 or 4) and sets`)
    const { version } = one
    const tables: Record<string, Table> = {}
    const rows: Record<string, Row[]> = {}
    for (const [set, said] of Object.entries(one.sets)) {
      if (names.has(set) || !/^\w{1,60}$/.test(set)) throw new BadCommand(`there is a set ${JSON.stringify(set)} already`)
      names.add(set)
      if (!isRecord(said) || !isRecord(said.fields) || !Array.isArray(said.key)) throw new BadCommand(`${set} needs a key and fields`)
      const { key, fields, rows: given = [], ...more } = said as unknown as { key: string[]; fields: Record<string, OwnField>; rows?: unknown } & Pick<Table, 'label' | 'refs' | 'sums' | 'counts' | 'page'>
      const wrong = Object.entries(fields).find(([, field]) => !TYPES_OF[version].has(field.type))
      if (wrong) throw new BadCommand(`${set}.${wrong[0]} has no type that version ${version} of OData knows`)
      if (key.length === 0 || key.some(field => !Object.hasOwn(fields, field))) throw new BadCommand(`the key of ${set} is made of its fields`)
      tables[set] = { service: name, keys: key, fields, ...more }
      rows[set] = rowsFrom(tables[set], given)
    }
    return [name, { version, path: ownPath(name, version), tables, rows }]
  }))
}

/** Numbers are texts too, so that no digit gets lost. */
export function rowsFrom({ service, fields, keys }: Table, given: unknown): Row[] {
  if (!Array.isArray(given)) throw new BadCommand('rows is a list')
  return given.map((row) => {
    if (!isRecord(row)) throw new BadCommand('each row is an object')
    const wrong = Object.entries(row).find(([name, value]) => !Object.hasOwn(fields, name) || !(value === null || typeof value === 'string' || typeof value === 'boolean'))
    if (wrong) throw new BadCommand(`${service}: ${JSON.stringify(wrong[0])} is no field, or its value is no text`)
    if (keys.some(name => typeof row[name] !== 'string')) throw new BadCommand(`${service}: each row has its key`)
    return row as Record<string, Value>
  })
}
