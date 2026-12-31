/** The filters of the list of agents that ask for more than one word (BLD-3): between two days or amounts, how long ago, and what is noted. */
import { endsOf, manyOf, noteFilterOf, registryKeyOf, type StudioAgentUsed, type StudioNoteAsk } from '@nexgile/platform-client'
import { folded, holdsWords } from '../agents/service.ts'
import { isTimeZone, wrongZone } from '../improve/days.ts'
import type { Row } from './list.ts'
import { dayOf, numberOf } from './note-kinds.ts'
import type { FieldRow } from './values-store.ts'
import type { NoteNow } from './values.ts'

type Test = (row: Row) => boolean
const DAY_MS = 86_400_000

/** Every agent: of a filter that nobody asked for. */
export const yes: Test = () => true

/** The day of a moment in this time zone. It is made once for a whole list: a formatter costs more than its use. */
export function daysIn(timeZone: string): (at: string) => string {
  if (timeZone === 'UTC') return (at) => at.slice(0, 10)
  if (!isTimeZone(timeZone)) throw wrongZone('query.timeZone')
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' })
  return (at) => format.format(new Date(at))
}
/** Whole days, the first and the last one with it. `dayAt`: where the person is. */
export function betweenDays(asked: string | undefined, of: (row: Row) => string | null, dayAt: (at: string) => string): Test {
  if (asked === undefined) return yes
  const [from, to] = endsOf(asked)
  return (row) => {
    const at = of(row)
    if (at === null) return false
    const day = dayAt(at)
    return (from === null || day >= from) && (to === null || day <= to)
  }
}

/** Nobody knows what an agent costs that no Runtime tells of, so it is in no such list. */
export function betweenMoney(asked: string | undefined, of: (row: Row) => string | null): Test {
  if (asked === undefined) return yes
  const [from, to] = endsOf(asked)
  return (row) => {
    const amount = of(row)
    return amount !== null && inside(Number(amount), { from, to }, Number)
  }
}

export function usedLike(lastUsedAt: string | null, asked: StudioAgentUsed, now: number): boolean {
  if (lastUsedAt === null) return asked === 'never'
  const ago = now - Date.parse(lastUsedAt)
  return { within_7: ago <= 7 * DAY_MS, within_30: ago <= 30 * DAY_MS, over_30: ago > 30 * DAY_MS, over_90: ago > 90 * DAY_MS, never: false }[asked]
}

/** The notes among these columns or orders, `note:<id of a field, or name>`, by their names as `registryKeyOf` writes them. */
export const chosenNotes = (columns: readonly string[], fields: readonly FieldRow[]): string[] => columns.flatMap((one) => (one.startsWith('note:') ? [keyOf(one.slice('note:'.length), fields)] : []))
/** Those for which a filter asks. */
export const askedNotes = (note: string | readonly string[] | undefined, fields: readonly FieldRow[]): string[] => manyOf(note).map((asked) => keyOf(noteFilterOf(asked).note, fields))
/** A field that is not there any more has no agent. */
const keyOf = (note: string, fields: readonly FieldRow[]): string => fields.find(({ id }) => id === note)?.nameKey ?? registryKeyOf(note)

function passes(ask: StudioNoteAsk, note: NoteNow | undefined): boolean {
  if (ask.is === 'empty') return note === undefined
  if (!note) return false
  if (ask.is === 'there') return true
  if (ask.is === 'misfit') return note.problem !== null
  const { kept: { vals, personId }, row, kind, problem } = note
  if (ask.is === 'words') return holdsWords(ask.text)(folded([...vals, personId === null ? '' : (row?.personName ?? '')].join('\n')))
  if (ask.is === 'exactly') {
    if (personId !== null) return personId === ask.text
    const same = vals.some((value) => registryKeyOf(value) === registryKeyOf(ask.text))
    return same || (!problem && ((kind === 'number' && numberOf(ask.text) === vals[0]) || (kind === 'day' && dayOf(ask.text) === vals[0])))
  }
  if (problem || vals.length === 0 || ask.is !== 'between') return false
  if (kind === 'number') return inside(Number(vals[0]), ask, Number)
  return kind === 'day' && inside(vals[0]!, ask, (day) => day)
}
const inside = <T extends string | number>(value: T, { from, to }: { from: string | null; to: string | null }, read: (text: string) => T): boolean => (from === null || value >= read(from)) && (to === null || value <= read(to))

/** Several filters of one note: one is enough. Of several notes: each. */
export function notesFilter(asked: string | readonly string[] | undefined, fields: readonly FieldRow[]): Test {
  const all = manyOf(asked).map(noteFilterOf)
  if (all.length === 0) return yes
  const byNote = [...Map.groupBy(all, ({ note }) => keyOf(note, fields))]
  return ({ notes }) => byNote.every(([key, asks]) => asks.some(({ ask }) => passes(ask, notes.get(key))))
}
