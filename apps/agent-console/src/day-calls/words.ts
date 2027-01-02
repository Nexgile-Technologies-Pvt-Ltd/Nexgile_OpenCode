/** What the page of a connection says about the calls of a day. */
import type { Answer } from '../api/client.ts'

type Calls = Pick<Answer<'connections.calls'>, 'perDay' | 'keptForOthers' | 'company' | 'days'>

/** From so many calls of the whole company on, the Runtime makes none. */
export const stopsAt = (all: number, keptForOthers: number): number => Math.ceil(all * (1 - keptForOthers / 100))

/** Why no run gets a call now: the Runtime has made all that it may make, the whole company has, or what is left stays for the other programs. What the system said yesterday says nothing about today. */
export function isUsedUp({ perDay, keptForOthers, days }: Calls): 'own' | 'all' | 'others' | null {
  const today = days[0]
  if (today === undefined) return null
  if (perDay !== null && today.calls >= perDay) return 'own'
  if (keptForOthers === null || today.company === null) return null
  const { used, all } = today.company
  return used >= all ? 'all' : used >= stopsAt(all, keptForOthers) ? 'others' : null
}
