/** Whether a model of a role can do its work now, and why not. The server says what it knows of the saved list; the rest follows from what a person has changed since. */
import type { Tone } from '../runs/sentence.ts'
import { type Draft, keyOf, type ModelOfRole, type OneModel, type Role, type Test, testKey } from './draft.ts'

export type StaysOut = 'not_tested' | 'test_failed' | 'no_price'

export interface Line {
  one: OneModel
  /** Of the saved list. Null: it is new. */
  known: ModelOfRole | null
  test: Test | null
  isTesting: boolean
  /** Why it steps in for nobody. Of the first one, that nothing is known of it: it works all the same. */
  staysOut: StaysOut | null
  price: { input: string; output: string } | null
}

/** `tests`: those that this person has made on this page, by `testKey`. */
export function linesOf(draft: Draft, role: Role, tests: ReadonlyMap<string, Test>, running: ReadonlySet<string>): Line[] {
  const known = new Map(role.models.map((one) => [keyOf(one), one]))
  const priceOf = (one: OneModel): Line['price'] => one.prices ?? known.get(keyOf(one))?.price ?? null
  const isPriced = draft.models.length > 0 && priceOf(draft.models[0]!) !== null
  return draft.models.map((one, index) => {
    const saved = known.get(keyOf(one)) ?? null
    const key = testKey({ ...one, ...draft.values })
    const isAsSaved = saved !== null && key === testKey({ ...one, thinking: role.thinking, temperature: role.temperature, topP: role.topP })
    const test = newest(tests.get(key) ?? null, isAsSaved ? saved.test : null)
    const price = priceOf(one)
    return {
      one, known: saved, test, price,
      isTesting: running.has(key) || (isAsSaved && saved.isTesting),
      // of a new one, only the server knows whether the list that comes with the Runtime has a price
      staysOut: index > 0 && isPriced && saved !== null && price === null ? 'no_price' : test === null ? 'not_tested' : test.problem ? 'test_failed' : null,
    }
  })
}

const newest = (a: Test | null, b: Test | null): Test | null => (a === null || b === null ? (a ?? b) : a.at > b.at ? a : b)

/** How the last column says it: the worst thing first. `plain`: nothing is known, and nothing is wrong with that. */
export function toneOf({ known, staysOut, isTesting }: Line, index: number): Tone {
  if (isTesting) return 'waiting'
  if (staysOut === 'test_failed' || known?.stopped || known?.notAllowed) return 'bad'
  if (staysOut === 'not_tested') return index === 0 ? 'plain' : 'waiting'
  return staysOut !== null || known?.away || (known?.notFor.length ?? 0) > 0 ? 'waiting' : 'good'
}
