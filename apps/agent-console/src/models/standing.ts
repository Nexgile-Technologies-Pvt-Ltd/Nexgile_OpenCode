/** Whether a model of a role can do its work now, and why not. The server says what it knows of the saved list; the rest follows from what a person has changed since. */
import type { Tone } from '../runs/sentence.ts'
import type { ModelOfCatalogue } from './catalogue.ts'
import { type Draft, keyOf, type ModelOfRole, type OneModel, type Role, type Test, testKey } from './draft.ts'

export type StaysOut = 'not_tested' | 'test_failed' | 'no_price'

/** What one million tokens cost. `new`: a person has just written it here, and it is not saved. */
export type Price = Omit<NonNullable<ModelOfRole['price']>, 'from'> & { from: 'settings' | 'list' | 'new' }

export interface Line {
  one: OneModel
  /** Of the saved list. Null: it is new. */
  known: ModelOfRole | null
  test: Test | null
  isTesting: boolean
  /** Nothing is known of it as it stands here, but the area has tested it before: in another role, with other values, or before another one took its place. */
  wasTested: boolean
  /** Why it steps in for nobody. Of the first one, `not_tested` says only that nothing is known of it: it works all the same. */
  staysOut: StaysOut | null
  price: Price | null
  /** The most tokens that it reads at once. Null: nobody has said it. */
  reads: number | null
  /** Nobody can say yet whether the list that comes with the Runtime has a price: it is new, and no test has shown it. */
  isPriceOpen: boolean
  /** Who says what the list has. Null: the list that comes with the Runtime. */
  source: ModelOfRole['source']
  /** Its maker says that it is there for tries. */
  onlyTries: boolean
}

/** What the catalogue says of a model that the role itself says nothing about: its price with what the area has written down, and how much it reads. */
export type Elsewhere = ReadonlyMap<string, Pick<ModelOfCatalogue, 'knownAs' | 'price' | 'reads' | 'usedIn' | 'facts' | 'tools' | 'source' | 'onlyTries'>>
const NOWHERE: Elsewhere = new Map()

/** `tests`: those that this person has made on this page, by `testKey`. */
export function linesOf(draft: Draft, role: Role, tests: ReadonlyMap<string, Test>, running: ReadonlySet<string>, elsewhere = NOWHERE): Line[] {
  const known = new Map(role.models.map((one) => [keyOf(one), one]))
  const savedOf = (one: OneModel): ModelOfRole | null => {
    const saved = known.get(keyOf(one)) ?? null
    return saved !== null && saved.knownAs === (one.knownAs ?? null) ? saved : null
  }
  const elsewhereOf = (one: OneModel) => {
    const there = elsewhere.get(keyOf(one))
    return there && (one.knownAs === undefined || one.knownAs === there.knownAs) ? there : undefined
  }
  const priceOf = (one: OneModel): Price | null => {
    if (one.prices) {
      const { input, output } = one.prices
      const saved = known.get(keyOf(one))?.price
      return saved?.from === 'settings' && saved.input === input && saved.output === output ? saved : { input, output, from: 'new', changed: null }
    }
    const there = elsewhereOf(one)
    if (there) return there.price
    const listed = savedOf(one)?.listed
    return listed ? { ...listed, from: 'list', changed: null } : null
  }
  const readsOf = (one: OneModel): number | null => {
    const there = elsewhereOf(one)
    const { contextTokens } = (there?.facts?.value ?? {}) as { contextTokens?: number }
    // another role can have written a number of its own
    return one.contextTokens ?? contextTokens ?? savedOf(one)?.limits.listed?.reads ?? (there?.usedIn.length === 0 ? there.reads : null)
  }
  /** Null: nobody can say it here. A good test of this page has counted what it cost, or had no price to count with. */
  const hasPrice = (one: OneModel): boolean | null => {
    if (priceOf(one) !== null) return true
    if (savedOf(one) !== null || elsewhereOf(one)) return false
    const test = tests.get(testKey({ ...one, ...draft.values }))
    return test?.problem === null ? test.costUsd !== null : null
  }
  const isPriced = draft.models.length > 0 && hasPrice(draft.models[0]!) === true
  return draft.models.map((one, index) => {
    const saved = known.get(keyOf(one)) ?? null
    const key = testKey({ ...one, ...draft.values })
    const isAsSaved = saved !== null && savedOf(one) !== null && key === testKey({ ...one, thinking: role.thinking, temperature: role.temperature, topP: role.topP })
    const test = newest(tests.get(key) ?? null, isAsSaved ? saved.test : null)
    const price = priceOf(one)
    const listed = savedOf(one) ?? elsewhereOf(one)
    return {
      one, known: saved, test, price, source: listed?.source ?? null, onlyTries: listed?.onlyTries === true,
      reads: readsOf(one),
      isPriceOpen: role.writes && hasPrice(one) === null,
      wasTested: test === null && elsewhereOf(one)?.tools?.from === 'test',
      isTesting: running.has(key) || (isAsSaved && saved.isTesting),
      staysOut: role.writes && hasPrice(one) === false && (index === 0 || isPriced) ? 'no_price' : test === null ? 'not_tested' : test.problem ? 'test_failed' : null,
    }
  })
}

const newest = (a: Test | null, b: Test | null): Test | null => (a === null || b === null ? (a ?? b) : a.at > b.at ? a : b)

/** How the last column says it: the worst thing first. `plain`: nothing is known, and nothing is wrong with that. */
export function toneOf({ known, staysOut, isTesting }: Line, index: number): Tone {
  if (isTesting) return 'waiting'
  if (staysOut === 'test_failed' || known?.stopped || known?.notAllowed) return 'bad'
  if (staysOut === 'not_tested') return index === 0 ? 'plain' : 'waiting'
  // without the first one, no agent works
  if (staysOut === 'no_price' && index === 0) return 'bad'
  return staysOut !== null || known?.away || (known?.notFor.length ?? 0) > 0 ? 'waiting' : 'good'
}
