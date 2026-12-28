/**
 * Finds the personal data of a case with the content checks of the Runtime (SHP-3), as strictly as they can: every kind, whatever the area does
 * with it otherwise, because this text leaves the company. The words and patterns of the area count too, and what it wants to read as it is stays.
 */
import { createContentChecks, type ContentPolicy, DEFAULT_CONTENT_POLICY, type MeaningFinder, MemoryHiddenValues } from '../content-checks/index.ts'
import { newTag, signsIn } from '../content-checks/signs.ts'
import { CONTENT_PLACES, CONTENT_SHAPES, type ContentKind, type Json } from '../contracts/index.ts'

export interface Found {
  /** With a sign in every place where something stands. */
  value: Json
  /** What each sign stands for. A sign that is not here is one of the case itself, whose value nobody gives out. */
  values: ReadonlyMap<string, { kind: ContentKind; real: string }>
}
export type Finder = (value: Json, signal?: AbortSignal) => Promise<Found>

const HIDE_ALL = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'hide'])) as ContentPolicy['places']['input']
const EVERYWHERE = Object.fromEntries(CONTENT_PLACES.map((place) => [place, HIDE_ALL])) as ContentPolicy['places']

export const strictPolicy = ({ own, readable }: Pick<ContentPolicy, 'own' | 'readable'>): ContentPolicy => ({
  ...DEFAULT_CONTENT_POLICY,
  places: EVERYWHERE,
  own: own.map((rule) => ({ ...rule, places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, 'hide'])) as typeof rule.places })),
  readable,
})

export function strictFinder(policy: Pick<ContentPolicy, 'own' | 'readable'>, meanings: MeaningFinder): Finder {
  const ref = { areaId: 'case-test', caseId: 'case-test' }
  return async (value, signal) => {
    const kept = new MemoryHiddenValues(newTag)
    const checks = createContentChecks({ values: kept, policyOf: () => strictPolicy(policy), meanings })
    // as what a model is about to read: nothing is taken out of the text then, also not an order that somebody wrote into it
    const answer = await checks.check({ ...ref, place: 'to_model', value }, signal)
    // a text that goes too deep or could not be looked at is no text that may leave
    if (answer.gaps.some(({ kind }) => kind !== 'picture')) throw new NotLookedAt()
    const signs = new Map<string, ContentKind>()
    const look = (one: Json): void => {
      if (typeof one === 'string') for (const { sign, kind } of signsIn(one)) signs.set(sign, kind)
      else if (Array.isArray(one)) one.forEach(look)
      else if (typeof one === 'object' && one !== null) Object.entries(one).forEach(([key, inner]) => (look(key), look(inner)))
    }
    look(answer.value)
    const values = await kept.valuesOf(ref, [...signs.keys()])
    return { value: answer.value, values: new Map([...values].map(([sign, real]) => [sign, { kind: signs.get(sign)!, real }])) }
  }
}

/** A part of the case could not be looked through, so nothing of it is given out. */
export class NotLookedAt extends Error {
  override readonly name = 'NotLookedAt'
}
