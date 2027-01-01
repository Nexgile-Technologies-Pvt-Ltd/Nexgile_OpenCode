/**
 * Names that come from outside and are kept where people see them who may not see values, or where a digest would prove them: the id of a
 * case, the name of a request. A sign would not do there, because a name has to say which one it is. So whoever keeps it asks first.
 */
import { CONTENT_MEANINGS, CONTENT_SHAPES, type ContentOf, type ContentRule } from '../contracts/index.ts'
import type { ContentPolicy } from './policy.ts'
import { atOnce } from '../clock/index.ts'
import { findInReading } from './find.ts'
import { findByMeaning } from './meaning/by-meaning.ts'
import type { MeaningFinder } from './meaning/finder.ts'
import { findOwn, OwnWork } from './own-rules.ts'
import { Readable } from './readable.ts'
import { readingOf } from '@nexgile/agent-spec/orders'

/**
 * Whether a name holds something that the rules hide, ask about or refuse when it comes in. Nothing is kept, and no check of others is asked.
 * `release`: the digest of the release whose run is about to begin with it. Null: nobody knows it, and the rules of the area hold alone.
 */
export type HidesInName = (areaId: string, name: string, release: string | null) => Promise<boolean>

export function hidesInNames(policyOf: (areaId: string, of: Partial<Pick<ContentOf, 'release'>>) => Promise<ContentPolicy> | ContentPolicy, meanings?: MeaningFinder): HidesInName {
  return async (areaId, name, release) => {
    const { places, own, readable } = await policyOf(areaId, release === null ? {} : { release })
    const reading = readingOf(name)
    const goesOn = (rule: ContentRule) => rule === 'let_through' || rule === 'note'
    const asked = new Set(CONTENT_SHAPES.filter((kind) => !goesOn(places.input[kind])))
    const allowed = new Readable(readable)
    const hides = (finds: ReadonlyArray<Parameters<Readable['isHere']>[1]>, text: string) => finds.some((find) => asked.has(find.kind) && !allowed.isHere(text, find))
    if (CONTENT_MEANINGS.some((kind) => asked.has(kind))) {
      if (!meanings) throw new Error('Nothing here finds names and addresses, and the area asks for it.')
      if (hides((await findByMeaning(meanings, [reading.read], asked))[0]!, reading.read)) return true
    }
    return hides(findInReading(name, reading, asked), name) || atOnce(findOwn(own, reading, new OwnWork())).hits.some(({ rule }) => !goesOn(rule.places.input))
  }
}
