/**
 * What a model wrote itself, for a test out of something that happened (docs/agents/tests.md#from-a-real-case). It words a note anew each time, so a test
 * names what stood in the case and leaves out the rest.
 */
import type { Json } from '../schema/index.ts'

type JsonObject = { [name: string]: Json }

/** Words, and not a number, a moment or a choice: a model writes them anew each time. */
const isWritten = (text: string): boolean => /\p{L}/u.test(text) && /\s/.test(text.trim())
const spaced = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

/** All texts that a model did not write itself: what it was given, and what systems and people said. */
export class SaidByOthers {
  private readonly texts = new Set<string>()

  add(value: Json): void {
    if (typeof value === 'string') this.texts.add(spaced(value))
    else if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) this.add(one)
  }

  /** The model wrote this: others have not said these words. */
  isOwn(text: string): boolean {
    if (!isWritten(text)) return false
    const plain = spaced(text)
    for (const one of this.texts) if (one.includes(plain)) return false
    return true
  }

  /** With what a system was asked, without the fields that another run words in another way. `isLeftOut`: what else is another one each time. */
  sameAgain(input: JsonObject, isLeftOut: (text: string) => boolean = (text) => this.isOwn(text)): JsonObject {
    const isSame = (value: Json): boolean => (typeof value === 'string' ? !isLeftOut(value) : typeof value !== 'object' || value === null || Object.values(value).every(isSame))
    return Object.fromEntries(Object.entries(input).filter(([, value]) => isSame(value)))
  }
}
