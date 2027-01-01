/** Which requests somebody wants to see, as it stands in the address of the page. */
import { areaPath } from '../state/address.ts'
import { type Kind, KINDS } from './words.ts'

export interface Asked {
  state: 'open' | 'over'
  /** Empty: every kind. */
  what: Kind | ''
  search: string
  /** `next` of the page before, or empty. */
  after: string
}

/** What somebody writes into the address and nobody knows counts as nothing. */
export function askedOf(address: URLSearchParams): Asked {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  return { state: read('state') === 'over' ? 'over' : 'open', what: KINDS.find((one) => one === read('what')) ?? '', search: read('search'), after: read('after') }
}

export function pathToRequests(area: string, { state = 'open', ...asked }: Partial<Asked> = {}): string {
  const text = new URLSearchParams(Object.entries({ state: state === 'over' ? state : '', ...asked }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'requests') + (text && `?${text}`)
}
export const pathToRequest = (area: string, number: number): string => areaPath(area, 'requests', String(number))
