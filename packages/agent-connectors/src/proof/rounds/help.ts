/** What several rounds need. */
import { about, type Here, missing } from '../round.ts'
import type { Thing } from '../../things/index.ts'

interface Field {
  name: string
  type: string
  choices?: Array<{ value: string }>
  most?: number
  isNeeded?: true
  isFixed?: true
}

/** A value that such a field takes, or undefined. */
function valueFor({ type, choices = [], most }: Field, here: Here): any {
  switch (type) {
    case 'text': return here.name('x').slice(0, most ?? 200)
    case 'integer': return 3
    case 'decimal': return '3'
    case 'boolean': return true
    case 'date': return here.day(5)
    case 'date-time': return here.at(5 * 1_440)
    case 'choice': return choices[0]?.value
    case 'choices': return choices[0] && [choices[0].value]
    default: return undefined
  }
}

/** One field that the company has added, with a value. `kind`: what `fields` gave. */
export function ownField(kind: any, here: Here, isWanted: (field: Field) => boolean = () => true): Record<string, any> {
  if (!Array.isArray(kind?.fields)) return kind
  // which choices there are can be another matter in each place, so one of them comes last
  const all = (kind.fields as Field[]).filter((field) => !field.isFixed && isWanted(field)).sort((a, b) => Number(a.type.startsWith('choice')) - Number(b.type.startsWith('choice')))
    .map((field) => [field.name, valueFor(field, here)] as const).filter(([, value]) => value !== undefined)
  return all[0] ? { [all[0][0]]: all[0][1] } : missing({ why: 'thing_missing', about: 'a field of its own' satisfies Thing })
}
/** Those that a new record needs, beside `but`. */
export function neededFields(kind: any, here: Here, but: readonly string[] = []): Record<string, any> {
  if (!Array.isArray(kind?.fields)) return {}
  return Object.fromEntries((kind.fields as Field[]).filter((field) => field.isNeeded && !field.isFixed && !but.includes(field.name)).map((field) => [field.name, valueFor(field, here)]).filter(([, value]) => value !== undefined))
}

export const has = (field: string, value: unknown) => about(value, (all: any[]): boolean => all.some((one) => one[field] === value))
export const always = () => true
export const TEXT = 'text/plain'

/**
 * The files of what a customer has sent: no program can send one in a customer's name, so the newest places are looked at until one has a file. That a file
 * which somebody has deleted since then is only named is right, so nothing is said about that.
 */
export async function customersFiles({ read, pick }: Here, field: 'ticket' | 'conversation', places: readonly any[]): Promise<void> {
  const found: any[] = []
  for (const place of places.slice(0, 15)) {
    const { files } = await read('read-files', { [field]: place, withFiles: false })
    if (Array.isArray(files)) found.push(...files.map(({ message }: any) => ({ place, message })))
    if (found.length > 0) break
  }
  const { place, message } = pick(found, always, 'a message with a file')
  await read('read-files', { [field]: place, message }, { has: { files: (all: any[]) => all.length > 0 && all.every((one) => one.message === message) } })
}

/** The first Monday after so many days: nobody asks for a day off on a Sunday. */
export function mondayAfter(days: number, here: Here): string {
  const day = new Date(`${here.day(days)}T00:00:00Z`)
  return new Date(day.getTime() + ((8 - day.getUTCDay()) % 7) * 86_400_000).toISOString().slice(0, 10)
}

/** A picture of one point. */
export const POINT = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (sign) => sign.charCodeAt(0))
