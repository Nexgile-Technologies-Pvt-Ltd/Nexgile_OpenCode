/** What a person writes in the form of a shared text (#1771). It stays in the tab until it is sent (`unsent.ts`). */
import type { StudioText } from '@nexgile/platform-client'
import { isTyped, unsentOf } from '../unsent'

export interface Fields {
  title: string
  description: string
  body: string
  note: string
}
export const EMPTY: Fields = { title: '', description: '', body: '', note: '' }
export const FIELDS = ['title', 'description', 'body'] as const

export const fieldsOf = ({ text, body }: Pick<StudioText, 'text' | 'body'>): Fields => ({ title: text.title, description: text.description, body: body.replace(/\n$/, ''), note: '' })
/** The words count, and not the spaces around them or a note about nothing. */
export const isSame = (one: Fields, other: Fields): boolean => FIELDS.every((field) => one[field].trim() === other[field].trim())
export const missingIn = (fields: Fields): Array<(typeof FIELDS)[number]> => FIELDS.filter((field) => fields[field].trim() === '')

/** `base`: the version that the person was changing. */
export type Kept = Fields & { base: string }
const isKept = (kept: unknown): kept is Kept => isTyped(kept) && [...FIELDS, 'note', 'base'].every((field) => field in kept)
export const placeOf = (textId: string | null): string => `text.${textId ?? 'new'}`
export const keptOf = (textId: string | null): Kept | null => unsentOf(placeOf(textId), isKept)
