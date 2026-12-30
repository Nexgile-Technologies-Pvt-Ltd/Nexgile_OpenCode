import type { Cents } from '../../../packages/common/src/money.ts'

export const CATEGORIES = ['plants', 'seeds', 'bulbs', 'tools', 'raised-beds'] as const
export type Category = (typeof CATEGORIES)[number]

export const LIGHTS = ['sun', 'half-shade', 'shade'] as const
export type Light = (typeof LIGHTS)[number]

export interface Product {
  id: string
  name: string
  /** Plants, seeds and bulbs only. */
  latinName: string | null
  category: Category
  light: Light | null
  /** The months in which it is planted or sown, 1 to 12. */
  plantingMonths: number[]
  price: Cents
  /** A lower price until this day. */
  offer: { price: Cents; until: string } | null
  /** Too large for a parcel. */
  bulky: boolean
  text: string
}
