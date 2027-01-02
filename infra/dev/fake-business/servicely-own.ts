/**
 * The tables that somebody has made in a Servicely of their own. Nearly every company has some: `u_customer`, `x_acme_contract`. A start names them under
 * `own_tables`, each with its fields and its records:
 *
 *   { "u_customer": { "label": "Customer", "fields": { "u_name": { "type": "string" }, "u_owner": { "type": "reference", "reference": "sys_user" } }, "records": [{ "u_name": "Lumina" }] } }
 *
 * Everybody who signs in reads them, and `sys_db_object`, `sys_dictionary` and `sys_choice` say what they are like.
 */
import { isRecord } from './core.ts'
import type { FieldType, ServicelyField, ServicelyTable } from './servicely.ts'

export const SERVICELY_OWN_TABLES = 'own_tables'
export const SERVICELY_MOST_OWN_ROWS = 20_000
const TYPES: readonly FieldType[] = ['string', 'integer', 'boolean', 'glide_date_time', 'reference', 'journal_input', 'html', 'GUID', 'decimal', 'float', 'currency', 'glide_date', 'glide_duration', 'glide_time', 'glide_list', 'password2']
const NAME = /^[ux]_[a-z0-9_]{1,70}$/

export interface OwnTables {
  tables: ServicelyTable[]
  records: Record<string, unknown>
  /** With what the number of a record begins, for a table that extends `task`. */
  prefixes: Record<string, string>
}

export function ownTablesIn(given: unknown, standard: readonly string[], bad: (words: string) => never): OwnTables {
  const made: OwnTables = { tables: [], records: {}, prefixes: {} }
  if (given === undefined) return made
  if (!isRecord(given)) return bad(`${SERVICELY_OWN_TABLES} is an object with a table under each name`)
  const names = [...standard, ...Object.keys(given)]
  for (const [name, one] of Object.entries(given)) {
    const where = `${SERVICELY_OWN_TABLES}.${name}`
    if (!NAME.test(name)) bad(`${where}: the name of an own table begins with "u_" or "x_"`)
    if (!isRecord(one)) return bad(`${where} is { label, extends?, display?, fields, records }`)
    const { label = name, extends: above, display = 'sys_id', fields = {}, records = [], ...others } = one
    if (Object.keys(others).length > 0) bad(`${where} has no ${Object.keys(others).join(', ')}`)
    if (typeof label !== 'string' || typeof display !== 'string' || !isRecord(fields)) return bad(`${where} has a "label", a "display" and "fields"`)
    if (above !== undefined && (typeof above !== 'string' || !names.includes(above))) return bad(`${where}.extends names another table`)
    made.tables.push({ name, label, display, ...(above !== undefined && { extends: above }), fields: Object.entries(fields).map(([field, said]) => fieldIn(field, said, `${where}.fields.${field}`, names, bad)) })
    made.records[name] = records
    if (above === 'task') made.prefixes[name] = name.replace(/^[ux]_/, '').slice(0, 3).toUpperCase()
  }
  return made
}

function fieldIn(name: string, said: unknown, where: string, tables: readonly string[], bad: (words: string) => never): ServicelyField {
  const { type = 'string', label = name, max, attributes, reference, choices, ...others } = isRecord(said) ? said : ({ others: said } as Record<string, unknown>)
  if (!/^[a-z][a-z0-9_]{0,79}$/.test(name) || Object.keys(others).length > 0) bad(`${where} is { type, label, max, attributes, reference, choices }`)
  if (!TYPES.includes(type as FieldType) || typeof label !== 'string') bad(`${where}.type is one of ${TYPES.join(', ')}`)
  if ((type === 'reference') !== (reference !== undefined) || (reference !== undefined && !tables.includes(reference as string))) bad(`${where}: a reference names the table to which it leads, and nothing else does`)
  if (choices !== undefined && !(isRecord(choices) && Object.values(choices).every(one => typeof one === 'string'))) bad(`${where}.choices has the text of each value`)
  return { name, type: type as FieldType, label: label as string, ...(typeof max === 'number' && { max }), ...(typeof attributes === 'string' && { attributes }), ...(reference !== undefined && { reference: reference as string }), ...(choices !== undefined && { choices: choices as Record<string, string> }) }
}
