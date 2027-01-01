/** What an entry of the company map says in one text (CMP-6), for agents, notes and terms alike. */
import { textOfEntry } from '@nexgile/agent-ontology/sayings'
import type { CountingEntry } from '../counting.ts'

export const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim()
const textIn = ({ content }: CountingEntry, field: string): string | null => { const value = content[field]; return typeof value === 'string' && value.trim() !== '' ? oneLine(value) : null }
/** How a number is worked out, in the words of its entry. */
export function workedOut(entry: CountingEntry): string | null {
  const formula = textIn(entry, 'formula')
  if (formula === null) return null
  const [where, over, unit] = [textIn(entry, 'where'), textIn(entry, 'object') ?? textIn(entry, 'thing'), textIn(entry, 'unit')]
  return `Worked out as ${formula}${where ? ` where ${where}` : ''}${over ? `, over ${over}` : ''}${unit ? `, in ${unit}` : ''}.`
}
/** What an entry says: its sentence, or how it is worked out. */
export const sayingOf = (entry: CountingEntry): string | null => textOfEntry(entry.content) ?? workedOut(entry)
