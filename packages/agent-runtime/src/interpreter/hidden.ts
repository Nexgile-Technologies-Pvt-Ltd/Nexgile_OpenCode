/**
 * What an area hides stands in the steps of a run as a sign, such as `[iban 1 kfzqt]` (docs/agents/content-checks.md). A condition and a rule
 * are code of the package, and code has to decide about the value and not about its sign. What comes out of them has the sign again.
 */
import { signsIn } from '../content-checks/signs.ts'
import type { ContentChecks, Json, RunScope } from '../contracts/index.ts'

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
  /** Something that was made with them, with the signs in their place. A number becomes the sign too. */
  hide<Made extends Json>(made: Made): Made
}

/** Call it in a durable step. Whatever comes out of the step goes through `hide`, unless it cannot hold a value, such as yes or no. */
export async function knownValues<T extends Json>(content: Pick<ContentChecks, 'reveal'>, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, value: T): Promise<Known<T>> {
  const signs = [...new Set(signsIn(JSON.stringify(value)).map(({ sign }) => sign))]
  if (signs.length === 0) return { value, hide: made => made }
  const [known, ...values] = (await content.reveal({ areaId, caseId, value: [value, ...signs] })).value as [T, ...string[]]
  // the longest first: one value can stand in another one. A key or a token is its own sign here
  const hidden = signs.map((sign, index) => ({ sign, value: values[index]! })).sort((a, b) => b.value.length - a.value.length)
  const inText = (text: string): string => hidden.reduce((rest, { sign, value: is }) => rest.replace(new RegExp(is.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'giu'), sign), text)
  const hide = (made: Json): Json => {
    if (typeof made === 'string') return inText(made)
    if (typeof made === 'number') return hidden.find(one => one.value === String(made))?.sign ?? made
    if (Array.isArray(made)) return made.map(hide)
    return made !== null && typeof made === 'object' ? Object.fromEntries(Object.entries(made).map(([name, is]) => [name, hide(is)])) : made
  }
  return { value: known, hide: made => hide(made) as typeof made }
}
