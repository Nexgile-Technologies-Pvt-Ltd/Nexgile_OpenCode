/**
 * Names that come from outside and are kept where people see them who may not see values, or where a digest would prove them: the id of a
 * case, the name of a request. A sign would not do there, because a name has to say which one it is. So whoever keeps it asks first.
 */
import type { ContentRule } from '../contracts/index.ts'
import type { ContentPolicy } from './policy.ts'
import { atOnce } from '../clock/index.ts'
import { findInReading } from './find.ts'
import { findOwn, OwnWork } from './own-rules.ts'
import { readingOf } from './reading.ts'

/** Whether a name holds something that the area hides, asks about or refuses when it comes in. Nothing is kept, and no check of others is asked. */
export type HidesInName = (areaId: string, name: string) => Promise<boolean>

export function hidesInNames(policyOf: (areaId: string) => Promise<ContentPolicy> | ContentPolicy): HidesInName {
  return async (areaId, name) => {
    const { places, own } = await policyOf(areaId)
    const reading = readingOf(name)
    const goesOn = (rule: ContentRule) => rule === 'let_through' || rule === 'note'
    return findInReading(name, reading).some(({ kind }) => !goesOn(places.input[kind])) || atOnce(findOwn(own, reading, new OwnWork())).hits.some(({ rule }) => !goesOn(rule.places.input))
  }
}
