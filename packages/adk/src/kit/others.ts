/**
 * Flows and agents of other packages (docs/agents/other-packages.md). Each one stands beside the package as a constant with what this package
 * relies on, so that the steps, the tests and the editor know what goes in and what comes back. Its own files stay in its own package.
 */
import { objectOf, type Described, type Duration, type Shape } from './data.ts'
import { DescriptionError, isGroup, needs, only, said } from './entry.ts'
import { passedOn } from './expr.ts'
import { callerPlace, type CodePlace } from './place.ts'

const OTHER = Symbol('nexgile.adk.other')
export const OTHER_FIELDS = ['release', 'input', 'output', 'changes'] as const
export const OTHER_ANSWER_FIELDS = ['of', 'with', 'gave', 'refused', 'takes'] as const

/** What this package relies on when it uses something of another one. */
export interface OtherSpec<I extends Shape, O extends Shape> {
  /** Which releases are taken: `^3.2` is 3.2 and every later one up to 4.0, `~3.2` is 3.2 with its corrections, `3.2.0` is this one alone. */
  release: string
  /** What it is given. */
  input: Described<I>
  /** What has to come back. What else it gives is left out. Without it, only that it is done. */
  output?: Described<O>
  /** It may change something in a business system. Without it, a release that changes something is not taken. */
  changes?: true
}
interface OfOther<I extends Shape, O extends Shape> {
  /** The name of the other package. */
  readonly package: string
  readonly id: string
  readonly input: I
  readonly output: O
  readonly [OTHER]: { readonly place: CodePlace | null; readonly written: Record<string, unknown> }
}
/** A workflow of another package. */
export interface OtherWorkflow<I extends Shape = Shape, O extends Shape = Shape> extends OfOther<I, O> {
  readonly kind: 'workflow'
}
/** An agent of another package. */
export interface OtherAgent<I extends Shape = Shape, O extends Shape = Shape> extends OfOther<I, O> {
  readonly kind: 'agent'
}
export type Other = OtherWorkflow<any, any> | OtherAgent<any, any>

function other(kind: 'workflow' | 'agent', packageName: string, id: string, spec: OtherSpec<Shape, Shape>): Other {
  const call = `${kind === 'workflow' ? 'otherWorkflow' : 'otherAgent'}('credit-check', '${kind === 'workflow' ? 'check-customer' : 'credit-expert'}', { release: '^3.2', input: { customerId: 'text' } })`
  if (typeof packageName !== 'string' || typeof id !== 'string') throw new DescriptionError(`The first two arguments are the name of the other package and the name of its ${kind}: ${call}.`)
  const what = `The ${kind} "${id}" of "${packageName}"`
  if (!isGroup(spec)) throw new DescriptionError(`${what} says which releases are taken and what goes in: ${call}.`)
  only(spec, what, OTHER_FIELDS)
  needs(spec, 'release', 'input')
  const written = said({
    package: packageName, release: spec.release, [kind]: id,
    expects: said({ input: objectOf(spec.input), output: spec.output === undefined ? undefined : objectOf(spec.output), changes: spec.changes }),
  }) as Record<string, unknown>
  return Object.freeze({ kind, package: packageName, id, input: spec.input, output: spec.output ?? {}, [OTHER]: Object.freeze({ place: callerPlace(), written }) }) as unknown as Other
}

/**
 * A workflow of another package that this one uses as a step: `w.workflow('check', checkCustomer, { … })`. It runs with its own rights, limits
 * and approvals, and only its result comes back. Its package has to name this one in `openTo`.
 *
 * @example
 * const checkCustomer = otherWorkflow('credit-check', 'check-customer', {
 *   release: '^3.2', input: { customerId: 'text', amount: decimal({ currency: 'EUR' }) }, output: { onAccount: 'boolean' }, changes: true,
 * })
 */
export function otherWorkflow<const I extends Shape, const O extends Shape = {}>(packageName: string, id: string, spec: OtherSpec<I, O>): OtherWorkflow<I, O> {
  return other('workflow', packageName, id, spec as OtherSpec<Shape, Shape>) as OtherWorkflow<I, O>
}

/**
 * An agent of another package that an agent of this one asks as a helper: `team: { helpers: [creditExpert] }`. It works with its own tools,
 * rights, limits and approvals, and only its answer comes back. Its package has to name this one in `openTo`.
 *
 * @example
 * const creditExpert = otherAgent('credit-check', 'credit-expert', {
 *   release: '^3.2', input: { customerId: 'text', question: 'text' }, output: { why: 'text' },
 * })
 */
export function otherAgent<const I extends Shape, const O extends Shape = {}>(packageName: string, id: string, spec: OtherSpec<I, O>): OtherAgent<I, O> {
  return other('agent', packageName, id, spec as OtherSpec<Shape, Shape>) as OtherAgent<I, O>
}

export const isOther = (value: unknown): value is Other => isGroup(value) && OTHER in value
/** As it stands in a step or among the helpers of an agent. */
export const writtenOther = (one: Other): Record<string, unknown> => structuredClone(one[OTHER].written)

type Fixed = string | number | boolean | null | readonly Fixed[] | { readonly [name: string]: Fixed }
/** What a flow or an agent of another package answers in a test. */
export type OtherAnswerSpec = {
  /** The one that answers: what `otherWorkflow()` or `otherAgent()` gave. */
  of: Other
  /** Only when it is asked with this. A field that is not named here may have any value. */
  with?: { readonly [field: string]: Fixed }
  /** How long it takes, such as "2h" when a person has to approve something there. */
  takes?: Duration
} & ({ /** What comes back. */ gave?: { readonly [field: string]: Fixed }; refused?: undefined } | { /** It fails. */ refused: { code: string; message: string }; gave?: undefined })

export function otherAnswerOf(one: OtherAnswerSpec, where: string): unknown {
  only(one, where, OTHER_ANSWER_FIELDS)
  if (!isOther(one.of)) throw new DescriptionError(`"${where}.of" says who answers, as a constant: { of: checkCustomer, gave: { onAccount: true } }, with const checkCustomer = otherWorkflow('credit-check', 'check-customer', { … }).`)
  return said({
    package: one.of.package,
    [one.of.kind]: one.of.id,
    with: one.with === undefined ? undefined : passedOn(one.with, `${where}.with`),
    gave: one.gave === undefined ? undefined : passedOn(one.gave, `${where}.gave`),
    refused: one.refused && { code: one.refused.code, message: one.refused.message },
    takes: one.takes,
  })
}
