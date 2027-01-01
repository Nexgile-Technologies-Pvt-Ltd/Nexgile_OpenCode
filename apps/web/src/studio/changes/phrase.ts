/**
 * What every phrase of a value is made of (`values.ts`), and the two that stand in lists: who it is, and where it came from. Apart from the rest, so that a list does not wait for
 * the words of all that an entry or a change can hold.
 */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { i18n } from '@nexgile/shared/i18n'
import type { StepTitles } from '../words'

/** The language, and what a reference such as `${input.amount}` means where the change is. */
export interface Speaker {
  t: TFunction
  titles: StepTitles
}
/** Makes a phrase of one side of a change. */
export type Phrase = (value: Json | undefined, speaker: Speaker) => string

/**
 * A draft can hold any text where the format has a few words, and any field. A word that is none of ours stands for itself: asking for its
 * text would load every other string of the app and report a missing one.
 */
export const speakerOf = (t: TFunction, titles: StepTitles): Speaker => ({
  t: ((key: string, values?: Record<string, unknown>) => (i18n.exists(key, values) ? t(key, values) : key)) as unknown as TFunction,
  titles,
})

export const MISSING = '…'
export type Fields = { [name: string]: Json | undefined }

export const fieldsOf = (value: Json | undefined): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
export const itemsOf = (value: Json | undefined): readonly Json[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])
/** A text or a number as it is, and anything else as JSON. */
export const raw = (value: Json | undefined): string => (value === undefined ? MISSING : typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value))
export const has = (value: Json | undefined): value is Json => value !== undefined && value !== null

/** The word of this group for it. One that only a newer server knows stays as it is. */
export function wordOf(group: string, name: string, say: Speaker, values?: Record<string, string>): string {
  const key = `studio.changes.word.${group}.${name}`
  const said = say.t(key, values)
  return said === key ? name : said
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** `role:finance-lead` is "the role finance-lead", and a person has their name. */
export const who: Phrase = (value, say) => {
  if (!has(value)) return say.t('studio.changes.value.nobody')
  const text = raw(value)
  if (text === 'outside') return say.t('studio.changes.value.somebodyOutside')
  if (text.startsWith('role:')) return say.t('studio.changes.value.role', { name: text.slice(5) })
  if (!text.startsWith('person:')) return text
  // nobody reads the id of a person
  return UUID.test(text.slice(7)) ? say.t('studio.changes.value.person') : text.slice(7)
}
/** Where an entry came from: "the database orders; the document prices.pdf". */
export const sources: Phrase = (value, say) =>
  itemsOf(value).map((source) => {
    const { kind, ref, place } = fieldsOf(source)
    const said = typeof kind === 'string' ? wordOf('source', kind, say, { name: kind === 'person' ? who(ref ?? MISSING, say) : raw(ref) }) : raw(source)
    return has(place) ? say.t('studio.changes.value.sourcePlace', { source: said, place: raw(place) }) : said
  }).join('; ') || say.t('studio.changes.value.none')
