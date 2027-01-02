/** The page with the cases that wait at a stop. Apart from its words, so that a line about it on another page needs nothing else. */
import { areaPath } from '../state/address.ts'

export type StoppedList = 'waiting' | 'late'
export const stoppedPath = (area: string, stop: string, { list = 'waiting', after }: { list?: StoppedList; after?: string } = {}): string => {
  const query = new URLSearchParams({ ...(list === 'late' && { list }), ...(after && { after }) }).toString()
  return areaPath(area, 'runs', 'stopped', stop) + (query === '' ? '' : `?${query}`)
}
