/** What a person types about an agent of another platform (LIB-1), and what of it can be sent. Without React. */
import type { StudioAgentCard, StudioAgentDoes, StudioOutsideAgent, StudioOutsideInput } from '@nexgile/platform-client'
import { dayHere } from '../../../format'
import { isTyped, unsentOf } from '../../unsent'

export const FIELDS = ['name', 'platform', 'purpose', 'does', 'sees', 'address', 'contractUntil', 'cardAddress'] as const
export type Field = (typeof FIELDS)[number]
export type Fields = Record<Field, string>
/** Beside them, for a new one. */
export const MORE = ['ownerKind', 'ownerId', 'ownerName', 'role', 'folder', 'tags'] as const
export type NewFields = Fields & Record<(typeof MORE)[number], string>

export const EMPTY: Fields = { name: '', platform: '', purpose: '', does: '', sees: '', address: '', contractUntil: '', cardAddress: '' }
export const EMPTY_NEW: NewFields = { ...EMPTY, ownerKind: 'person', ownerId: '', ownerName: '', role: '', folder: '', tags: '' }

export const fieldsOf = (agent: StudioOutsideAgent): Fields => ({
  name: agent.name, platform: agent.platform, purpose: agent.purpose, does: agent.does, sees: agent.sees, address: agent.address, contractUntil: agent.contractUntil ?? '', cardAddress: agent.cardAddress ?? '',
})
export const isSame = <T extends Record<string, string>>(a: T, b: T): boolean => Object.keys(b).every((key) => (a[key] ?? '').trim() === (b[key] ?? '').trim())

/** `id` null: a new one. */
export const placeOf = (id: string | null): string => `agents.outside.${id ?? 'new'}`
/** What the person wrote before and did not send. `revision`: of the agent that they saw. */
export function keptOf(id: string | null): (Record<string, string> & { revision?: string }) | null {
  return unsentOf(placeOf(id), isTyped)
}

export type Wrong = 'missing' | 'notHttps'
/** What keeps it from being sent, by field. */
export function wrongIn(fields: Fields): Partial<Record<Field, Wrong>> {
  const missing = (['name', 'platform', 'purpose', 'does', 'sees'] as const).filter((field) => fields[field].trim() === '')
  const card = fields.cardAddress.trim()
  return { ...Object.fromEntries(missing.map((field) => [field, 'missing' as const])), ...(card !== '' && !/^https:\/\/\S+$/.test(card) && { cardAddress: 'notHttps' as const }) }
}

/** Without what is around the words. Call it when nothing is wrong. */
export const inputOf = (fields: Fields): Omit<StudioOutsideInput, 'owner' | 'folder' | 'tags'> => ({
  name: fields.name.replace(/\s+/g, ' ').trim(), platform: fields.platform.replace(/\s+/g, ' ').trim(), purpose: fields.purpose.trim(), does: fields.does as StudioAgentDoes, sees: fields.sees.trim(),
  address: fields.address.trim(), contractUntil: fields.contractUntil || null, cardAddress: fields.cardAddress.trim() || null,
})

/** A contract holds to the end of its last day, where the reader is: in the evening in America that day is over in UTC only. */
export const hasEnded = (lastDay: string, now: number): boolean => lastDay < dayHere(now)

type FromCard = Pick<Fields, 'name' | 'platform' | 'purpose' | 'address'>
export const fromCard = (card: StudioAgentCard): FromCard => ({ name: card.name, platform: card.provider ?? '', purpose: card.description, address: card.address ?? '' })
/** The form with what a card says. What the person typed stays, and what the card before put there goes. */
export function withCard<T extends Fields>(fields: T, card: StudioAgentCard, cardAddress: string | null, before: FromCard | null): { fields: T; filled: (keyof FromCard)[] } {
  const said = fromCard(card)
  const filled = (Object.keys(said) as (keyof FromCard)[]).filter((field) => said[field] !== '' && (fields[field].trim() === '' || fields[field] === before?.[field]))
  return { fields: { ...fields, ...Object.fromEntries(filled.map((field) => [field, said[field]])), ...(cardAddress !== null && { cardAddress }) }, filled }
}
