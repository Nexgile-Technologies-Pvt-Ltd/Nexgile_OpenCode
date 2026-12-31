import { areaPath } from '../state/address.ts'

/** The page on which somebody asks once more what a run has asked a knowledge base (KBS-5). The question is not in the address: that would keep it in the log of every proxy on the way. By itself, because the page of a run needs nothing else of a base. */
export function searchOfRunPath(area: string, place: string, run: string, read: string): string {
  // several that are searched as one stand there as `#service` or `+shops+travel`
  const group = place.startsWith('#') ? ['label', place.slice(1)] : place.startsWith('+') ? ['bases', place.slice(1).replaceAll('+', ',')] : null
  return `${group ? areaPath(area, 'knowledge-bases', '_test') : areaPath(area, 'knowledge-bases', place, 'test')}?${new URLSearchParams([...(group ? [group] : []), ['run', run], ['read', read]])}`
}
