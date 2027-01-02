/**
 * The code for the page of one entry. What every entry needs comes beside the entry itself, and so does what only its kind has. What only some of them need, such as the words for a change that waits
 * or for a problem, comes when the entry says so, and the page shows the entry with it. The form and the file come when somebody opens them (`write/ChangeForm.tsx`, `AsFile.tsx`).
 */
import { lateCode, type LateCode } from '../shell/late-code'
import { changeWords, hasChanges } from '../studio/ontology/change-words'
import type { MapEntry, MapKey, MapKind } from '../studio/ontology/map-entry'
import { needsPointCode, pointCode } from '../studio/ontology/point-code'
import { ruleCode } from './rule-code'

export const openCode = lateCode(() => import('./open-entry'))
export const matchCode = lateCode(() => import('./matches/MatchOfEntry'))
export const thingCode = lateCode(() => import('./leads/LeadingFields'))
export const numberCode = lateCode(() => import('./watched/NumberAtWork'))
export const problemCode = lateCode(() => import('./problem-words'))

const OF_KIND: Partial<Record<MapKind, LateCode<unknown>>> = { match: matchCode, thing: thingCode, number: numberCode, rule: ruleCode }

/** Asks for the code of an entry of this kind, before anybody knows what the entry says. */
export const askFor = (kind: MapKind): Promise<unknown> => Promise.all([openCode.ask(), OF_KIND[kind]?.ask()])

/** An entry is there when all of its page is. Code that does not arrive is an error as the entry itself would be. */
export const withItsCode = <Entry extends MapEntry>(get: (key: MapKey) => Promise<Entry>) => async (key: MapKey): Promise<Entry> => {
  const [entry] = await Promise.all([get(key), askFor(key.kind)])
  await Promise.all([hasChanges(entry) && changeWords.ask(), entry.problems.length > 0 && problemCode.ask(), needsPointCode(entry) && pointCode.ask()])
  return entry
}

/** For the time in which the browser has nothing else to do: whoever opens an entry from the list finds all of it there. */
export const restOfCode: readonly LateCode<unknown>[] = [openCode, numberCode, thingCode, matchCode, changeWords, problemCode, ruleCode]
