/** What the address of the page Limits asks for, so that "back" and a link come to the same: `?new=yes` has the box for a new one, and `?open=help-desk-day` the row of this one open. */
import { areaPath } from '../state/address.ts'

export interface AskedLimits {
  isNew: boolean
  /** Null: none. */
  open: string | null
}
export const askedOf = (address: URLSearchParams): AskedLimits => ({ isNew: address.has('new'), open: address.get('open')?.trim() || null })
export const pathToNew = (area: string): string => `${areaPath(area, 'limits')}?new=yes`
export const pathToLimit = (area: string, id: string): string => `${areaPath(area, 'limits')}?${new URLSearchParams({ open: id }).toString()}`
