/** How the Console calls a value that a workflow keeps from one run for the next one, and what it says of it in a line. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { decimalIn, moneyIn } from '../inbox/money.ts'
import { type Fields, NO_FIELDS, rowsOf } from '../inbox/rows.ts'
import { visible } from '../ui/outside.ts'

export type Kept = Answer<'kept.list'>['values'][number]
export type OneKept = Answer<'kept.get'>

/** Its name, and whose it is: "letters-of-customer · C-1". */
export function keptName({ t }: Pick<Texts, 't'>, { name, key }: Pick<Kept, 'name' | 'key'>): string {
  if (key === null) return name
  return key.is === 'plain' ? t('keeps.name.plain', { name, key: visible(key.value ?? '') }) : t(`keeps.name.${key.is}`, { name })
}

export const workflowName = ({ workflow, title }: Pick<Kept, 'workflow' | 'title'>): string => visible(title ?? workflow)

/** More letters than that no line of a list needs. */
const MOST = 80
const cut = (text: string): string => (text.length > MOST ? `${text.slice(0, MOST - 1).replace(/[\ud800-\udbff]$/, '')}…` : text)

/** A value in one line. A list and a group say how much is in them, when that is more than a line holds. */
export function inOneLine({ t, language }: Pick<Texts, 't' | 'language'>, { value, entries }: Pick<Kept, 'value' | 'entries'>, fields: Fields = NO_FIELDS): string {
  const count = (many: number): string => t('keeps.entries', { count: many })
  if (entries !== null) return count(entries)
  const { rows } = rowsOf(value, fields)
  const wordOf = ({ value: one, empty, as }: (typeof rows)[number]): string => {
    if (one === null || one === '') return t(empty ? `inbox.values.empty.${empty}` : one === '' ? 'inbox.values.empty.text' : 'runs.none')
    if (typeof one === 'boolean') return t(one ? 'runs.yes' : 'runs.no')
    if (typeof one === 'number') return new Intl.NumberFormat(language, { maximumFractionDigits: 20, useGrouping: false }).format(one)
    if (as?.format !== 'decimal') return visible(one)
    return as.currency === null ? decimalIn(language, one) : moneyIn(language, { value: one, currency: as.currency })
  }
  const text = rows.map((row) => (row.name === '' ? wordOf(row) : `${visible(row.name)}: ${wordOf(row)}`)).join(', ')
  return Array.isArray(value) && (value.length > 3 || text.length > MOST) && value.length > 0 ? count(value.length) : cut(text)
}

/** What the package says about the fields of a value, by their place, for the lines in which a page shows it. */
export function fieldsIn(schema: DataSchema | null): Fields {
  const titles: Fields['titles'] = {}
  const forms: Fields['forms'] = {}
  const look = (one: DataSchema, place: readonly string[]): void => {
    const name = place.join('.')
    if (one.title && name !== '') titles[name] = one.title
    if (one.type === 'string' && (one.format === 'decimal' || one.format === 'date-time')) forms[name] = { format: one.format, currency: null, currencyField: null }
    if (one.type === 'array') look(one.items, place)
    if (one.type === 'object') for (const [field, inside] of Object.entries(one.properties)) look(inside, [...place, field])
  }
  if (schema) look(schema, [])
  return { titles, forms }
}
