/** Which promises somebody wants to see, as it stands in the address of the page. */
import type { Answer } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

export type Promised = Answer<'promises.list'>['promises'][number]
export const LISTS = ['nobody', 'held', 'over'] as const
export type Which = (typeof LISTS)[number]
export interface Asked {
  list: Which
  /** `next` of the page before, or empty. */
  after: string
}

/** What somebody writes into the address and nobody knows counts as nothing. */
export const askedOf = (address: URLSearchParams): Asked => ({ list: LISTS.find((one) => one === address.get('list')) ?? 'nobody', after: address.get('after')?.trim() ?? '' })

export function pathToPromises(area: string, { list = 'nobody', after = '' }: Partial<Asked> = {}): string {
  const text = new URLSearchParams(Object.entries({ list: list === 'nobody' ? '' : list, after }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'promises') + (text && `?${text}`)
}
