/**
 * What an area hides stands in the steps of a run as a sign, such as `[iban 1 kfzqt]` (docs/agents/content-checks.md). A condition and a rule
 * are code of the package, and code has to decide about the value and not about its sign. What comes out of them has the sign again.
 */
import { signsIn } from '../content-checks/signs.ts'
import type { ContentChecks, Json, RunScope } from '../contracts/index.ts'
import { foundAgain } from './found-again.ts'

const looked = new WeakMap<object, boolean>()

/** Each value is looked through once: a loop asks about the same long list at every item. */
export function holdsSigns(value: unknown): boolean {
  if (typeof value === 'string') return signsIn(value).length > 0
  if (typeof value !== 'object' || value === null) return false
  let holds = looked.get(value)
  if (holds === undefined) looked.set(value, (holds = signsIn(JSON.stringify(value)).length > 0))
  return holds
}

export interface Known<T extends Json> {
  /** With the true values. A key or a token is still its sign. */
  value: T
  /** Whether something that the area hides stands in a text. Left out: it hides nothing here. */
  hides?: (text: string) => boolean
  /**
   * Something that was made with them, with the signs in their place. A number becomes the sign too. `names`: also in the names of fields, for
   * something whose names are not those of the package, such as what stood in an opened text.
   */
  hide<Made extends Json>(made: Made, names?: 'names too'): Made
}

/** Call it in a durable step. Whatever comes out of the step goes through `hide`, unless it cannot hold a value, such as yes or no. */
export async function knownValues<T extends Json>(content: Pick<ContentChecks, 'reveal'>, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, value: T): Promise<Known<T>> {
  const signs = [...new Set(signsIn(JSON.stringify(value)).map(({ sign }) => sign))]
  if (signs.length === 0) return { value, hide: made => made }
  const [known, ...values] = (await content.reveal({ areaId, caseId, value: [value, ...signs] })).value as [T, ...string[]]
  // a key or a token is its own sign here
  const hidden = foundAgain(signs.map((sign, index) => ({ sign, value: values[index]! })))
  const numbers = new Map(signs.map((sign, index) => [values[index]!, sign]))
  const hide = (made: Json, names?: 'names too'): Json => {
    if (typeof made === 'string') return hidden.signed(made)
    if (typeof made === 'number') return numbers.get(String(made)) ?? made
    if (Array.isArray(made)) return made.map(one => hide(one, names))
    return made !== null && typeof made === 'object' ? Object.fromEntries(Object.entries(made).map(([name, is]) => [names ? hidden.signed(name) : name, hide(is, names)])) : made
  }
  return { value: known, hides: hidden.isIn, hide: (made, names) => hide(made, names) as typeof made }
}
