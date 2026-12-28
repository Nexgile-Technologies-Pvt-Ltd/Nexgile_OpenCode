/**
 * What a workflow keeps from one run for the next one (docs/agents/kept-values.md). It stands beside the workflow as a constant, so that the
 * steps, the tests and the editor know what is in it: `w.remember('count', lettersOfCustomer, { add: 1 })`.
 */
import { dataOf, type Duration, type FieldSpec, type HoldsOf } from './data.ts'
import { DescriptionError, isGroup, needs, only, said } from './entry.ts'
import { describing, expressionText, passedOn, root, touch, type AnyExpr, type BooleanExpr, type ExprOf, type FixedOf, type NamedExpr, type UnknownExpr, type ValueFor } from './expr.ts'
import { callerPlace, sayPlace, type CodePlace } from './place.ts'

const KEPT = Symbol('nexgile.adk.kept')
export const KEPT_FIELDS = ['description', 'holds', 'entries', 'begin', 'key', 'keep'] as const
/** The ways in which a step works with something that is kept. It takes one of them. `onlyIf` belongs to `set`, and `key` to each. */
export const WAY_FIELDS = ['key', 'set', 'onlyIf', 'add', 'put', 'look', 'forget'] as const

interface KeptSpec {
  /** What it is, for the people who look at it on the page Memory. */
  description?: string
  /** Each key has a value of its own: a customer, a supplier. Without it, all runs share one value. */
  key?: string | ((values: { input: UnknownExpr }) => AnyExpr | string)
  /** So long after its last change it is still kept. For a list of `entries`: so long after each entry came in. */
  keep: Duration
}
export interface KeptValueSpec<Of extends FieldSpec> extends KeptSpec {
  /** What the value is: a field like those of an input. */
  holds: Of
  /** What it is before the first run. Without it, there is no value then. */
  begin?: FixedOf<HoldsOf<Of>>
  entries?: undefined
}
export interface KeptListSpec<Of extends FieldSpec> extends KeptSpec {
  /** What an entry of a long list is: a text or a whole number. The list only answers whether something is in it. */
  entries: Of
  holds?: undefined
  begin?: undefined
}

interface Named {
  readonly name: string
  readonly [KEPT]: { readonly place: CodePlace | null; readonly compile: (input: unknown) => unknown }
}
/** A value that a workflow keeps. */
export interface KeptValue<Of extends FieldSpec = FieldSpec> extends Named {
  readonly holds: Of
  /** The value as the run has found it when it began. What the run changes itself, the step that changes it gives. */
  readonly value: ExprOf<Of>
}
/** A long list that a workflow keeps: up to a million entries, and it only answers whether something is in it. */
export interface KeptList<Of extends FieldSpec = FieldSpec> extends Named {
  readonly entries: Of
}
export type Kept = KeptValue<any> | KeptList<any>

type IsNumber<Of> = HoldsOf<Of> extends { kind: 'integer' | 'decimal' } ? true : false
type EntryOf<K> = K extends KeptList<infer Of> ? Of : K extends KeptValue<infer Of> ? (HoldsOf<Of> extends { kind: 'list'; of: infer Item extends FieldSpec } ? Item : never) : never
type ValueOf<K> = K extends KeptValue<infer Of> ? Of : never
type Entry<K> = [EntryOf<K>] extends [never] ? never : ValueFor<EntryOf<K>>

/** What a step can do with something that is kept. It does one of them. */
export interface KeptWay<K extends Kept> {
  /** Which one, when each key has a value of its own. The key that stands at the value itself when nothing is written. */
  key?: AnyExpr | string
  /** The new value. */
  set?: [ValueOf<K>] extends [never] ? never : ValueFor<ValueOf<K>>
  /** With `set`: only when this is still the value. When another run has changed it meanwhile, the step fails, and nothing is written over. */
  onlyIf?: [ValueOf<K>] extends [never] ? never : ValueFor<ValueOf<K>> | null
  /** Adds this to a number. Several runs at the same time all count. */
  add?: IsNumber<ValueOf<K>> extends true ? ValueFor<ValueOf<K>> : never
  /** Puts this into a list when it is not there. The step then says in `wasThere` whether it was. */
  put?: Entry<K>
  /** True: gives the value as it is now. For a list: says in `wasThere` whether this is in it. */
  look?: K extends KeptList ? Entry<K> : true | Entry<K>
  /** True: deletes the value, and gives in `before` what it was. For a list: takes this out of it. */
  forget?: K extends KeptList ? Entry<K> : true | Entry<K>
}

type Has<W, Name extends string> = W extends { readonly [N in Name]: infer Given } ? ([Given] extends [undefined] ? false : true) : false
/** What a step gives, by what it does. */
export type GivenByWay<K extends Kept, W> = K extends KeptValue<infer Of>
  ? Has<W, 'put'> extends true
    ? NamedExpr<{ value: ExprOf<Of>; wasThere: BooleanExpr }>
    : W extends { readonly look: true }
      ? NamedExpr<{ value: ExprOf<Of> }>
      : W extends { readonly forget: true }
        ? NamedExpr<{ before: ExprOf<Of> }>
        : Has<W, 'look' | 'forget'> extends true
          ? NamedExpr<{ wasThere: BooleanExpr }>
          : NamedExpr<{ value: ExprOf<Of>; before: ExprOf<Of> }>
  : NamedExpr<{ wasThere: BooleanExpr }>

/**
 * Something that a workflow keeps from one run for the next one: a value, or a long list that only answers whether something is in it. It
 * is named in `kept` of the workflow, and the step `remember` works with it. A run that reads what it needs only once takes `.value`.
 *
 * @example
 * const lastLetter = kept('last-letter', { description: 'The number of the last letter that was done.', holds: 'integer', keep: '400d' })
 * const lettersOfCustomer = kept('letters-of-customer', { holds: 'integer', begin: 0, key: ({ input }) => input.customer, keep: '365d' })
 * // up to a million entries, of which only digests are kept
 * const seen = kept('seen', { entries: text({ maxLength: 200 }), keep: '90d' })
 */
export function kept<const Of extends FieldSpec>(name: string, spec: KeptValueSpec<Of>): KeptValue<Of>
export function kept<const Of extends FieldSpec>(name: string, spec: KeptListSpec<Of>): KeptList<Of>
export function kept(name: string, spec: KeptValueSpec<FieldSpec> | KeptListSpec<FieldSpec>): KeptValue | KeptList {
  if (typeof name !== 'string') throw new DescriptionError(`The first argument of kept() is the name, a text such as "last-letter". This is ${name === null ? 'null' : typeof name}.`)
  const what = `What is kept as "${name}"`
  if (!isGroup(spec)) throw new DescriptionError(`${what} says what it holds and how long it is kept: kept('${name}', { holds: 'integer', keep: '400d' }).`)
  only(spec, what, KEPT_FIELDS)
  needs(spec, 'keep')
  if ((spec.holds === undefined) === (spec.entries === undefined)) throw new DescriptionError(`${what} has either "holds" for a value, or "entries" for a long list that only answers whether something is in it.`)
  const schema = spec.holds === undefined ? undefined : dataOf(spec.holds)
  const entries = spec.entries === undefined ? undefined : dataOf(spec.entries)
  const compile = (input: unknown) => {
    const key = typeof spec.key === 'function' ? describing(() => (spec.key as (values: object) => unknown)({ input }), touch) : spec.key
    return said({
      description: spec.description,
      schema,
      entries,
      begin: spec.begin === undefined ? undefined : passedOn(spec.begin, `"begin" of "${name}"`),
      key: key === undefined ? undefined : expressionText(key, `"key" of "${name}"`),
      keep: spec.keep,
    })
  }
  const inner = { name, [KEPT]: Object.freeze({ place: callerPlace(), compile }) }
  if (entries) return Object.freeze({ ...inner, entries: spec.entries! })
  return Object.freeze(Object.defineProperty({ ...inner, holds: spec.holds! }, 'value', { get: () => root(`kept.${name}`, schema, `the value that is kept as "${name}"`), enumerable: false })) as KeptValue
}

export const isKept = (value: unknown): value is Kept => isGroup(value) && KEPT in value

/** What a workflow keeps, as it stands in its file. */
export function keptOf(list: unknown, workflow: string, input: () => unknown): { all: ReadonlyMap<string, Kept>; written: Record<string, unknown> | undefined } {
  const all = new Map<string, Kept>()
  if (list === undefined) return { all, written: undefined }
  if (!Array.isArray(list)) throw new DescriptionError(`"kept" of the workflow "${workflow}" is a list of what kept() gave: kept: [lastLetter].`)
  const written: Record<string, unknown> = {}
  for (const [index, one] of list.entries()) {
    if (!isKept(one)) throw new DescriptionError(`kept[${index}] of the workflow "${workflow}" is no value that is kept. Describe it before the workflow: const lastLetter = kept('last-letter', { holds: 'integer', keep: '400d' }).`)
    const first = all.get(one.name)
    if (first) throw new DescriptionError(`The workflow "${workflow}" keeps two values that are called "${one.name}": the one of ${sayPlace(first[KEPT].place)} and the one of ${sayPlace(one[KEPT].place)}. Each one has a name of its own.`)
    all.set(one.name, one)
    written[one.name] = one[KEPT].compile(input())
  }
  return { all, written }
}
