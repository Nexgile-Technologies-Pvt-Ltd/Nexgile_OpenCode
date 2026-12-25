/**
 * Names that come from outside and are kept where people see them who may not see values, or where a digest would prove them: the id of a
 * case, the name of a request. A sign would not do there, because a name has to say which one it is. So whoever keeps it asks first.
 */
import type { ContentPolicy } from './policy.ts'
import { findInReading } from './find.ts'
import { readingOf } from './reading.ts'

/** Whether a name holds something that the area hides, asks about or refuses when it comes in. Nothing is kept, and no check of others is asked. */
export type HidesInName = (areaId: string, name: string) => Promise<boolean>

export function hidesInNames(policyOf: (areaId: string) => Promise<ContentPolicy> | ContentPolicy): HidesInName {
  return async (areaId, name) => {
    const rules = (await policyOf(areaId)).places.input
    return findInReading(name, readingOf(name)).some(({ kind }) => rules[kind] !== 'let_through')
  }
}
