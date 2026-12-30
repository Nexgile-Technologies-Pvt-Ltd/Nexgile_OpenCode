/**
 * What is written down as it came in, before any check, such as the message of another system (GRD-1). Its place is encrypted, and all the same it is a
 * place: when the rules of the area keep a kind of value nowhere, whoever writes such a thing down asks here first.
 */
import { CONTENT_PLACES, CONTENT_SHAPES, type Json } from '../contracts/index.ts'
import { createContentChecks } from './checks.ts'
import { MemoryHiddenValues } from './hidden-values.ts'
import { type ContentPolicy, kindsNotKept, NOTHING_ASKED } from './policy.ts'

/** Whether a value holds something that the rules of the area keep nowhere. Nothing of it is written down, and no check of others is asked. */
export type HoldsNotKept = (areaId: string, value: Json) => Promise<boolean>

/** The rules of the area for the kinds that it keeps nowhere, and for nothing else. Null: it has none. */
function onlyNotKept(policy: ContentPolicy): ContentPolicy | null {
  const { readable } = policy
  const kinds = kindsNotKept(policy)
  if (kinds.length === 0) return null
  const rules = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, kinds.includes(kind) ? 'hide' : 'let_through'])) as ContentPolicy['places']['input']
  return { ...NOTHING_ASKED, readable, places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, rules])) as ContentPolicy['places'] }
}

export function holdsNotKept(policyOf: (areaId: string, of: object) => Promise<ContentPolicy> | ContentPolicy, meanings?: Parameters<typeof createContentChecks>[0]['meanings']): HoldsNotKept {
  return async (areaId, value) => {
    const policy = onlyNotKept(await policyOf(areaId, {}))
    if (policy === null) return false
    const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy, ...(meanings && { meanings }) })
    return (await checks.check({ areaId, caseId: 'none', place: 'from_outside', value })).found.length > 0
  }
}
