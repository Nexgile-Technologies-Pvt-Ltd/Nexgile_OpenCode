/**
 * What the lists of runs say of one person when the area has said that nobody is to see what one person has used (`usage.byPerson: false`, for example
 * because the works council asks for it). A run is still found by who started it, for whoever helps them. Nobody counts the runs of one person then, and no
 * file goes out in which somebody else could. docs/agents/single-people.md is the page.
 */
import type { Runtime } from '../runtime.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import type { FinderQuery } from './finder.ts'

type Parts = Pick<Runtime, 'areaSettings'>

export const isCountedByPerson = ({ areaSettings }: Parts, area: string): boolean => areaSettings.of(area, 'usage').byPerson

const REFUSED = {
  numbers: 'This area does not say what one person has used. The list finds the runs of a person, and nobody counts them.',
  chosen: 'This area does not say what one person has used, so nobody chooses all runs of single people by a filter. Leave the person out of it, or name the runs.',
  file: 'This area does not say what one person has used, so no file is made of the runs of single people. Leave the person out of the filter.',
} as const

/** What somebody has started themselves they may count. Also "all but these" is refused: of two such numbers, somebody works out the one. */
export function checkNotOfOne(parts: Parts, area: string, caller: Caller, { who }: Pick<FinderQuery, 'who'>, what: keyof typeof REFUSED): void {
  const me = caller.kind === 'person' ? caller.id : null
  if (!who?.some(({ kind, id }) => kind === 'person' && id !== me) || isCountedByPerson(parts, area)) return
  throw new HttpError('forbidden', REFUSED[what], { reason: 'people', fields: [{ field: 'who', message: 'names somebody else than you' }] })
}
