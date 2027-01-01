/**
 * Finds the personal data of a case with the content checks of the Runtime (SHP-3), as strictly as they can: every kind, whatever the area does
 * with it otherwise, because this text leaves the company. Dates move together in `replace.ts`, so they are not looked for here, and nor are
 * times and ages, which a test needs to say the same as the case. Links, numbers of devices, towns, countries, regions, organisations and jobs count where the area does something with them. The words and patterns of the area count too, and what it wants to read as it is stays.
 */
import { createContentChecks, type ContentPolicy, DEFAULT_CONTENT_POLICY, type MeaningFinder, MemoryHiddenValues } from '../content-checks/index.ts'
import { newTag, signsIn } from '../content-checks/signs.ts'
import { CONTENT_PLACES, CONTENT_SHAPES, type ContentKind, type ContentShape, type Json, PLACE_MEANINGS, USUAL_SHAPES } from '../contracts/index.ts'

export interface Found {
  /** With a sign in every place where something stands. */
  value: Json
  /** What each sign stands for. A sign that is not here is one of the case itself, whose value nobody gives out. */
  values: ReadonlyMap<string, { kind: ContentKind; real: string }>
}
export type Finder = (value: Json, signal?: AbortSignal) => Promise<Found>

/** What of the rules of an area counts here too. Without `places` and `hiddenAs`: no kind that an area asks for by its name. */
export type RulesForTests = Pick<ContentPolicy, 'own' | 'readable'> & Partial<Pick<ContentPolicy, 'places' | 'hiddenAs'>>
const BY_CHOICE = ['link', 'device_number', ...PLACE_MEANINGS] as const satisfies readonly ContentShape[]

export function strictPolicy({ own, readable, places, hiddenAs = DEFAULT_CONTENT_POLICY.hiddenAs }: RulesForTests): ContentPolicy {
  const chosen = BY_CHOICE.filter((kind) => CONTENT_PLACES.some((place) => (places?.[place][kind] ?? 'let_through') !== 'let_through'))
  const rules = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, USUAL_SHAPES.includes(kind) || chosen.some((one) => one === kind) ? 'hide' : 'let_through'])) as ContentPolicy['places']['input']
  return {
    ...DEFAULT_CONTENT_POLICY,
    places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, rules])) as ContentPolicy['places'],
    hiddenAs: { ...DEFAULT_CONTENT_POLICY.hiddenAs, link: hiddenAs.link },
    own: own.map((rule) => ({ ...rule, places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, 'hide'])) as typeof rule.places })),
    readable,
  }
}

export function strictFinder(policy: RulesForTests, meanings: MeaningFinder): Finder {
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
