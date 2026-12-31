/** What the service of a cloud found in a part of the texts, in our kinds and levels (SAF-6). */
import type { ContentHarm, ContentShape, HarmLevel } from '../../contracts/index.ts'

export interface CloudHarm {
  harm: ContentHarm
  level: HarmLevel
  /** The service does not let it through by itself. */
  isBlocked: boolean
  /** As the service calls it. */
  as: string
}
/** A value in the part that is personal, or that the service hides. */
export interface CloudValue {
  /** Null: a kind that we do not have, or that has to be hidden whatever the area says for the kind. */
  kind: ContentShape | null
  /** What else it can be, when the service does not say which of them it is. */
  also?: readonly ContentShape[]
  start: number
  end: number
  as: string
  /** How sure the service is, from 0 to 1, where it says so. */
  sure?: number
}

export interface CloudFinds {
  harms: CloudHarm[]
  values: CloudValue[]
  /** The text speaks to the model as if it gave the orders, in the words of the service. */
  orders: string[]
  /** What it does not let through by itself, such as `topic "Cars"`. */
  blocked: string[]
  /** What it only reports and what is none of all that, also kinds that nobody here knows. */
  others: string[]
  /** It looked at a part of the text alone, or with some of its filters. */
  isPartial: boolean
  /** Values of which it is less sure than the settings ask for. Nothing follows from them, and a page that compares shows them. */
  unsure?: CloudValue[]
}

export const nothingFound = (): CloudFinds => ({ harms: [], values: [], orders: [], blocked: [], others: [], isPartial: false })

export function together(all: readonly CloudFinds[]): Omit<CloudFinds, 'values' | 'unsure'> {
  return {
    harms: all.flatMap(({ harms }) => harms), orders: all.flatMap(({ orders }) => orders), blocked: all.flatMap(({ blocked }) => blocked), others: all.flatMap(({ others }) => others),
    isPartial: all.some(({ isPartial }) => isPartial),
  }
}

type Loose = Record<string, unknown>
export const objectOf = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})
export const objectsOf = (value: unknown): Loose[] => (Array.isArray(value) ? value.map(objectOf) : [])

/** A word that another program wrote, for people: one short line. */
export const nameOf = (value: unknown, otherwise = 'something without a name'): string => {
  const text = typeof value === 'string' ? value.replace(/[\p{C}\s]+/gu, ' ').trim() : ''
  return text === '' ? otherwise : [...text].slice(0, 100).join('')
}
