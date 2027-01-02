/** The fields of an action in words: what goes in and what comes back. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { TextKey, Texts, TextValues } from '../i18n/index.ts'

export interface FieldLine {
  name: string
  /** What the description of the system calls it. It is in English. */
  title: string | null
  kind: string
  isNeeded: boolean
}

export const linesOf = (texts: Texts, { properties, required = [] }: Pick<ObjectData, 'properties' | 'required'>): FieldLine[] =>
  Object.entries(properties).map(([name, field]) => ({ name, title: field.title ?? null, kind: kindOf(texts, field), isNeeded: required.includes(name) }))

const FORMATS: Readonly<Record<string, TextKey>> = {
  date: 'connections.kind.date', 'date-time': 'connections.kind.moment', time: 'connections.kind.time', email: 'connections.kind.mail', uri: 'connections.kind.link', decimal: 'connections.kind.number', file: 'connections.kind.file',
  iban: 'connections.kind.iban', bic: 'connections.kind.bic', 'routing-number': 'connections.kind.routing', 'vat-id': 'connections.kind.vat', gtin: 'connections.kind.article',
}
/** More values than this do not fit beside a name. */
const MOST_VALUES = 6

export function kindOf({ t, language }: Texts, field: DataSchema): string {
  const say = (key: TextKey, values?: TextValues): string => t(key, values)
  if (field.type === 'array') {
    const of = kindOf({ t, language }, field.items)
    return field.maxItems === undefined ? say('connections.kind.list', { of }) : say('connections.kind.listUpTo', { of, most: field.maxItems })
  }
  if (field.type === 'object') return say('connections.kind.group', { fields: Object.keys(field.properties).join(', ') })
  if (field.type === 'boolean') return say('connections.kind.yesNo')
  if (field.enum) return field.enum.length > MOST_VALUES ? say('connections.kind.oneOfMany', { count: field.enum.length }) : say('connections.kind.oneOf', { values: field.enum.join(', ') })
  if (field.type === 'integer') return say('connections.kind.whole')
  if (field.format !== undefined) return say(FORMATS[field.format] ?? 'connections.kind.text')
  return field.maxLength === undefined ? say('connections.kind.text') : say('connections.kind.textUpTo', { most: field.maxLength })
}
