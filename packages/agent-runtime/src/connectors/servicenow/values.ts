/** Between the texts that ServiceNow stores and the values of a package. Every value of an instance is a text: "3", "true", "2026-12-01 01:15:00". */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import type { ColumnKind } from './columns.ts'

const STORED_MOMENT = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/
const STORED_DAY = /^\d{4}-\d\d-\d\d$/

/** The moment that a stored time means, or null. ServiceNow stores times in UTC, whoever asks. */
export function momentIn(stored: string): Date | null {
  if (!STORED_MOMENT.test(stored)) return null
  const at = new Date(`${stored.replace(' ', 'T')}Z`)
  return Number.isNaN(at.getTime()) ? null : at
}

export const storedMoment = (at: Date): string => at.toISOString().slice(0, 19).replace('T', ' ')

/** What a value of a package is in the system, or why it cannot be that. */
export function toStored(value: Json, kind: ColumnKind): { text: string } | { problem: string } {
  if (typeof value === 'object') return { problem: 'has to be one value: a text, a number, true or false' }
  const text = String(value)
  if (!text.isWellFormed() || text.includes('\0')) return { problem: 'has a broken sign in it' }
  switch (kind) {
    case 'whole':
      return /^-?\d{1,19}$/.test(text) ? { text } : { problem: 'has to be a whole number' }
    case 'decimal':
      return /^-?\d+(\.\d+)?$/.test(text) ? { text } : { problem: 'has to be a number' }
    case 'truth':
      return text === 'true' || text === 'false' ? { text } : { problem: 'has to be true or false' }
    case 'day':
      return STORED_DAY.test(text) ? { text } : { problem: 'has to be a day such as "2026-12-31"' }
    case 'moment': {
      if (momentIn(text)) return { text }
      // without a zone nobody knows which moment it is
      const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(text) ? new Date(text) : null
      return at && !Number.isNaN(at.getTime()) ? { text: storedMoment(at) } : { problem: 'has to be a time with its zone, such as "2026-12-31T17:00:00Z"' }
    }
    default:
      return { text }
  }
}

/** A stored text in the form that the package wants. A text that has another form than its column says stays as it is, and the schema refuses it. */
export function fromStored(stored: string, kind: ColumnKind, schema: DataSchema | undefined): Json | undefined {
  if (stored === '') {
    if (!schema || schema.nullable) return null
    // an empty text is a text. An empty number, day or reference is none
    return kind === 'text' && schema.type === 'string' && schema.format === undefined && schema.enum === undefined ? '' : undefined
  }
  if (kind === 'truth' && schema?.type !== 'string') return stored === 'true' || stored === '1' ? true : stored === 'false' || stored === '0' ? false : stored
  if ((kind === 'whole' && !schema) || schema?.type === 'integer') return /^-?\d{1,16}$/.test(stored) && Number.isSafeInteger(Number(stored)) ? Number(stored) : stored
  if (kind === 'moment') return momentIn(stored)?.toISOString().replace('.000Z', 'Z') ?? stored
  return stored
}
