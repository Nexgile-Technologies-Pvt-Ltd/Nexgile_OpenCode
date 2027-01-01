/** What a new entry begins with, and what is sent of it (CMP-4). */
import type { CompanyMapKind } from '@nexgile/platform-client'
import { dayHere } from '../../format'
import { serverNow } from '../../server-clock'
import type { Fields } from '../../studio/ontology/questions/form-parts'
import { isGroup, keepUnsent, unsentOf } from '../../studio/unsent'

/** What a form of this kind begins with: nothing that counts is chosen for the person. */
const START: Readonly<Record<CompanyMapKind, Fields>> = {
  number: { title: '', formula: '' }, link: { title: '', from: { object: '', fields: [''] }, to: { object: '', fields: [''] } }, object: { title: '' }, rule: { title: '' }, example: { title: '' }, read: { title: '' }, action: { title: '' }, thing: { title: '' }, word: { title: '' },
  match: { title: '', from: { object: '' }, to: { object: '' }, compare: [] },
}
/** An entry counts by the day in UTC. In the morning in Sydney that is still the day before, and what holds "from today on" would count for nobody until eleven o'clock. So: the earlier of both days. */
const dayOf = (now: Date): string => [dayHere(now.getTime()), now.toISOString().slice(0, 10)].sort()[0]!

/** It holds from today on. The person may say another day. */
export const startOf = (kind: CompanyMapKind, now = new Date(serverNow())): Fields => ({ ...START[kind], valid: { from: dayOf(now), until: null } })

/** `source`: of an object, the source whose table it is. */
export interface SaidBeside { owner: string | null; area: string; source: string }

type Me = { id: string; displayName?: string | null; email?: string | null } | undefined
/** What somebody wrote who knows it. */
export const fromPerson = (me: Me) => ({ kind: 'person', ref: me?.displayName?.trim() || me?.email || me?.id || '' })

/** The table of an object, as the source that the entry comes from. Null: nobody has said yet where it lies. */
export function fromTable(kind: CompanyMapKind, content: Record<string, unknown>, source: string) {
  const table = typeof content.table === 'string' ? content.table.trim() : ''
  return kind === 'object' && source.trim() !== '' ? { kind: 'database', ref: source.trim(), ...(table !== '' && { place: table }) } : null
}
/**
 * No form and no text asks where an entry comes from, so what somebody writes does not say it. One that is not saved yet still knows it: it comes from where it came before, and from the new table
 * when it came from its table and has another one now.
 */
export function withSource(kind: CompanyMapKind, was: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const { source } = was
  if (source === undefined || next.source !== undefined) return next
  const [before, table] = [was.table, next.table].map((one) => (typeof one === 'string' ? one.trim() : ''))
  const isMoved = kind === 'object' && isGroup(source) && source.kind === 'database' && source.place === before && table !== '' && table !== before
  return { ...next, source: isMoved ? { ...source, place: table } : source }
}
/** Whoever reads the entry has to see where it comes from: the source that has the table, or the person who wrote it. */
export function bodyOf(kind: CompanyMapKind, content: Record<string, unknown>, { owner, area, source }: SaidBeside, me: Me) {
  const from = fromTable(kind, content, source) ?? fromPerson(me)
  return { kind, content: { ...content, ...(owner !== null && { owner }), source: from }, ...(area.trim() !== '' && { area: area.trim() }) }
}

/** Where the words of a new entry wait in the tab until it is saved. `map`: the name of its calls. */
export const newPlace = (map: string, kind: CompanyMapKind): string => `map.${map}.new.${kind}`

const hasFormula = (kept: unknown): kept is unknown => isGroup(kept) && isGroup(kept.writing) && isGroup(kept.writing.content) && typeof kept.writing.content.formula === 'string' && kept.writing.content.formula.trim() !== ''
/** The form of a new number, begun by another page with what it knows. A number that somebody is writing there already stays. */
export function beginNew(map: string, kind: 'number', content: Fields, me: Me): void {
  const place = newPlace(map, kind)
  if (unsentOf(place, hasFormula) === null) keepUnsent(place, { writing: { content: { ...startOf(kind), ...content }, text: null }, owner: { to: 'person', role: '', person: me?.id ?? '' }, area: '', source: '' })
}
