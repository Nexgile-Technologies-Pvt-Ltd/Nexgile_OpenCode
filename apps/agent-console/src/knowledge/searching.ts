/** How a knowledge base is searched, as a person writes it: what is wrong in it, and what of it is sent. The Runtime says no to the same (`packages/agent-runtime/src/search/settings.ts`). */
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { ageOf, type WrittenAge, type WrongAge, writtenAge, wrongAge } from './age.ts'
import { areValues, isFieldName, listOf, valuesIn } from './fields.ts'

export type HowSearched = Answer<'knowledge_bases.settings'>
export type Settings = HowSearched['settings']
export type Condition = Settings['where'][number]
/** What the last change asked for, also while all documents are read again for it. The next change goes on from there. */
export const wantedOf = ({ settings, rebuild }: HowSearched): Settings => rebuild?.settings ?? settings

export const WAYS = ['both', 'meaning', 'words'] as const satisfies ReadonlyArray<Settings['by']>
export const KINDS = ['equals', 'not_equals', 'one_of', 'begins_with', 'at_least', 'at_most', 'more', 'less', 'is_not_empty', 'is_empty'] as const satisfies ReadonlyArray<Condition['is']>
/** They compare with nothing. */
export const isBare = (is: Condition['is']): boolean => is === 'is_empty' || is === 'is_not_empty'
/** They compare with a day too. */
export const mayBeToday = (is: Condition['is']): boolean => !isBare(is) && is !== 'one_of' && is !== 'begins_with'
const isInOrder = (is: Condition['is']): boolean => ['less', 'at_most', 'more', 'at_least'].includes(is)

export interface WrittenCondition extends Omit<Condition, 'values'> {
  /** With commas between them. */
  values: string
}
export interface WrittenSettings extends Omit<Settings, 'limit' | 'draftUsd' | 'length' | 'shared' | 'where' | 'age'> {
  age: WrittenAge
  limit: string
  draftUsd: string
  length: string
  shared: string
  where: readonly WrittenCondition[]
}
export const MOST_CONDITIONS = 10
export const NEW_CONDITION: WrittenCondition = { field: '', is: 'equals', values: '', today: false, orEmpty: false }

export const writtenOf = ({ limit, draftUsd, length, shared, where, age, ...rest }: Settings): WrittenSettings => ({
  ...rest, age: writtenAge(age), limit: String(limit), draftUsd: clearOf(String(draftUsd)), length: String(length), shared: String(shared),
  where: where.map(({ values, ...one }) => ({ ...one, values: listOf(values) })),
})

/** A whole number, else null. */
const whole = (text: string): number | null => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : null)
/** `1,5` is one and a half too, as it is written in German. Null: it is no amount, or one that can be read in two ways, such as `1.500`. */
export const money = (text: string): number | null => (!isUnclear(text.trim()) && /^\d{1,5}([.,]\d{1,4})?$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null)

const HAS_ORDER = /^(-?\d{1,30}(\.\d{1,30})?|\d{4}-\d{2}-\d{2}([T ].*)?)$/i

export interface WrongSettings {
  limit?: TextKey
  draftUsd?: TextKey
  length?: TextKey
  shared?: TextKey
  age?: WrongAge
  /** The first of the conditions that says nothing. */
  where?: { at: number; text: TextKey }
}

function wrongWhere(where: readonly WrittenCondition[]): WrongSettings['where'] {
  for (const [at, { field, is, values, today }] of where.entries()) {
    if (!isFieldName(field.trim())) return { at, text: 'bases.how.wrong.field' }
    if (isBare(is) || (today && mayBeToday(is))) continue
    const all = valuesIn(values)
    if (!areValues(all)) return { at, text: 'bases.how.wrong.value' }
    if (isInOrder(is) && !all.every((value) => HAS_ORDER.test(value))) return { at, text: 'bases.how.wrong.order' }
  }
}

export function wrongSettings({ limit, draft, draftUsd, length, shared, where, age }: WrittenSettings): WrongSettings {
  const [parts, usd, letters, again] = [whole(limit), money(draftUsd), whole(length), whole(shared)]
  const [wrong, wrongInAge] = [wrongWhere(where), wrongAge(age)]
  return {
    ...((parts === null || parts < 1 || parts > 50) && { limit: 'bases.how.wrong.limit' }),
    ...(wrongInAge && { age: wrongInAge }),
    // the money of drafts that nobody makes is asked for only once they are wanted
    ...(draft && (usd === null || usd < 0.01 || usd > 1_000) && { draftUsd: isUnclear(draftUsd.trim()) ? 'inbox.field.unclear' : 'bases.how.wrong.usd' }),
    ...((letters === null || letters < 200 || letters > 4_000) && { length: 'bases.how.wrong.length' }),
    ...((again === null || (letters !== null && again > letters / 2)) && { shared: 'bases.how.wrong.shared' }),
    ...(wrong && { where: wrong }),
  }
}

const settingsOf = ({ limit, draftUsd, length, shared, where, age, ...rest }: WrittenSettings, { draftUsd: before }: Pick<Settings, 'draftUsd'>): Settings => ({
  ...rest, age: ageOf(age), limit: whole(limit)!, draftUsd: rest.draft ? money(draftUsd)! : before, length: whole(length)!, shared: whole(shared)!,
  where: where.map(({ field, is, values, today, orEmpty }) => {
    const isToday = today && mayBeToday(is)
    return { field: field.trim(), is, values: isBare(is) || isToday ? [] : valuesIn(values), today: isToday, orEmpty: orEmpty && !isBare(is) }
  }),
})

const NAMES = ['by', 'meaning', 'limit', 'least', 'alike', 'sort', 'age', 'draft', 'draftUsd', 'where', 'length', 'shared'] as const satisfies ReadonlyArray<keyof Settings>
export type SettingName = (typeof NAMES)[number]
export const differentIn = (one: Settings, other: Settings): SettingName[] => NAMES.filter((name) => JSON.stringify(one[name]) !== JSON.stringify(other[name]))

/** Only what is different, so that what somebody else has changed in the meantime stays. Nothing may be wrong in it. */
export function changedIn(before: Settings, written: WrittenSettings): Partial<Settings> {
  const now = settingsOf(written, before)
  return Object.fromEntries(differentIn(before, now).map((name) => [name, now[name]]))
}

/** The fields in which somebody has written something else since then. */
export const writtenSince = (then: WrittenSettings, now: WrittenSettings): Partial<WrittenSettings> =>
  Object.fromEntries(Object.entries(now).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(then[name as keyof WrittenSettings])))

/** Then all documents are read once more. */
export const needsReading = (changed: Partial<Settings>): boolean => changed.length !== undefined || changed.shared !== undefined
