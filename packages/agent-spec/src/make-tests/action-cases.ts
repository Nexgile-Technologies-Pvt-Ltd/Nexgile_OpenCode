/**
 * The cases of one action: from when on a person has to say yes, how much its limit lets through, what it refuses, and the days on which it
 * holds. What the gateway decides for one input is worked out from the package here, in the order in which the gateway asks.
 *
 * Most cases end before a business system is called, so they need none. A case in which the action happens needs something that is there to
 * be changed: that start comes from a test which a person wrote. Without one, these cases are left out, and the notes say so.
 */
import { type CheckedExpression, type CheckedTemplate, evaluate, evaluateCondition, evaluateTemplate, ofRunPerson } from '../expr/index.ts'
import { checkPlace, placesOfAction } from '../places/index.ts'
import { type Action, type AddedUp, addedUpIn, type CountLimit, knownPlaceIn, limitsOf, needsApproval, type SumLimit } from '../schema/actions.ts'
import { checkData } from '../schema/data-check.ts'
import { isAddressOfPerson } from '../schema/asks.ts'
import { compareDecimals, type DataSchema } from '../schema/data.ts'
import type { AgentPackage } from '../schema/package.ts'
import { personFieldsOf, personIn, withoutPerson } from '../schema/person-fields.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'
import { type Case, chooseCases, inputOf } from './choose.ts'
import { daysOf, noon } from './days.ts'
import { type Field, fieldsOf, type Point, pointsOf } from './points.ts'
import { describedBy, sayPoints, titleOf } from './say.ts'
import { type Draft, type Drafts, type JsonFields, MADE_PERSON, type MakeOptions, runAt } from './types.ts'

/** What the gateway does with an input. `asks`: a person has to say yes first. */
interface Decided {
  end: 'refused' | 'over_limit' | 'done'
  asks: boolean
  why: string
}

/** The one step of a test of an action alone. */
const STEP = 'action'

class Decider {
  private readonly when: CheckedExpression | 'always' | null
  private readonly limits: { limit: SumLimit; amount: CheckedExpression }[]
  private readonly parts: { said: AddedUp; amount: CheckedExpression; same: CheckedTemplate[] } | null
  /** Where it goes and for whom (`approval.as_before`). */
  private readonly place: { asksFirst: boolean; of: CheckedTemplate[] } | null
  private readonly key: CheckedTemplate[]
  private readonly never: CheckedTemplate[]
  readonly expressions: CheckedExpression[]

  readonly action: Action

  constructor(action: Action, pkg: AgentPackage) {
    this.action = action
    const places = new Map(placesOfAction(action, pkg).map((place) => [place.path.join('.'), place]))
    const checked = <F extends 'expression' | 'template'>(path: string, form: F) => {
      const place = places.get(path)
      const found = place && checkPlace(place).checked
      if (found?.form !== form) throw new Broken(`The action has a mistake at "${path}".`)
      return found.checked as F extends 'expression' ? CheckedExpression : CheckedTemplate
    }
    const { approval, limit } = action
    this.when = !needsApproval(approval) ? null : approval.when === 'always' ? 'always' : checked('approval.when', 'expression')
    this.limits = limitsOf(action).flatMap((one, index) => ('sum_of' in one ? [{ limit: one, amount: checked(Array.isArray(limit) ? `limit.${index}.sum_of` : 'limit.sum_of', 'expression') }] : []))
    this.key = action.key.map((_, index) => checked(`key.${index}`, 'template'))
    this.never = neverIn(approval).map((_, index) => checked(`approval.never_by.${index}`, 'template'))
    const said = addedUpIn(approval)
    this.parts = said && { said, amount: checked('approval.in_parts.sum_of', 'expression'), same: said.same.map((_, index) => checked(`approval.in_parts.same.${index}`, 'template')) }
    const before = knownPlaceIn(approval)
    this.place = before && { asksFirst: before.first !== 'fine', of: (['to', 'for'] as const).flatMap((name) => before[name].map((_, index) => checked(`approval.as_before.${name}.${index}`, 'template'))) }
    // a limit is an edge of the amount as a comparison would be
    this.expressions = [...(typeof this.when === 'object' && this.when ? [this.when] : []), ...this.limits.map(({ limit: { max }, amount }) => atMost(amount, max)), ...(this.parts ? [atMost(this.parts.amount, this.parts.said.over)] : [])]
  }

  decide(input: JsonFields, at: string): Decided {
    const refused = (why: string): Decided => ({ end: 'refused', asks: false, why })
    // the gateway writes the person in before it looks at anything else
    const all = { ...input, ...Object.fromEntries(personFieldsOf(this.action.input).map(([name, of]) => [name, ofRunPerson(runAt(at).person, of)!])) }
    const [problem] = checkData(this.action.input, all)
    if (problem) return refused(`${problem.path.join('.')}: ${problem.message}`)
    const values = { input: all, run: runAt(at) }
    for (const template of this.key) {
      const result = evaluateTemplate(template, values)
      if (!result.ok || String(result.value) === '') return refused('A part of its key is empty.')
    }
    let over: Decided['why'] | null = null
    for (const { limit, amount } of this.limits) {
      const result = evaluate(amount, values)
      if (!result.ok) return refused(`The amount for its limit cannot be told: ${result.problem.message}`)
      if (result.currency !== undefined && result.currency !== limit.currency) return refused(`Its limit counts ${limit.currency}.`)
      const value = String(result.value)
      if (value.startsWith('-') && compareDecimals(value, '0') < 0) return refused('Its limit cannot count an amount below zero.')
      if (compareDecimals(value, limit.max) > 0) over ??= `More than its limit of ${limit.max} ${limit.currency} for each ${limit.per}.`
    }
    const asks = this.asks(values)
    if (over === null && asks && !this.isKnownWho(values)) return refused('Nobody can tell who must not decide about it.')
    return over === null ? { end: 'done', asks, why: asks ? 'A person has to say yes.' : 'Nobody has to say yes.' } : { end: 'over_limit', asks, why: over }
  }

  /** A condition that cannot be decided is one more reason to ask. */
  private asks(values: Parameters<typeof evaluateCondition>[1]): boolean {
    if (this.when === null || this.when === 'always') return this.when !== null
    const result = evaluateCondition(this.when, values)
    return !result.ok || result.value || this.addsUp(values) || this.isElsewhere(values)
  }

  /** Nothing went anywhere before in such a test, so this is the first one. */
  private isElsewhere(values: Parameters<typeof evaluateCondition>[1]): boolean {
    return this.place !== null && (this.place.asksFirst || this.place.of.some((template) => isEmpty(template, values)))
  }

  /** Whom the package keeps out has to stand there by their address, or nobody is asked. */
  private isKnownWho(values: Parameters<typeof evaluateCondition>[1]): boolean {
    return this.never.every((template) => {
      const one = evaluateTemplate(template, values)
      const all = one.ok ? [one.value].flat() : []
      return all.length > 0 && all.every((address) => typeof address === 'string' && isAddressOfPerson(address.trim()))
    })
  }

  /** Nothing went out before in such a test, so it is this one alone. What nobody can add up is asked about too. */
  private addsUp(values: Parameters<typeof evaluateCondition>[1]): boolean {
    if (this.parts === null) return false
    const { said, amount, same } = this.parts
    const result = evaluate(amount, values)
    if (!result.ok || (result.currency !== undefined && result.currency !== said.currency) || compareDecimals(String(result.value), '0') < 0 || compareDecimals(String(result.value), said.over) > 0) return true
    return same.some((template) => isEmpty(template, values))
  }
}

function isEmpty(template: CheckedTemplate, values: Parameters<typeof evaluateCondition>[1]): boolean {
  const one = evaluateTemplate(template, values)
  return !one.ok || String(one.value).trim() === ''
}

const neverIn = (approval: Action['approval']): readonly string[] => (needsApproval(approval) ? (approval.never_by ?? []) : [])

/** The input with an address in each field that says who must not decide, also when its schema takes any text there: in a case with another one nobody is asked. */
function withAddresses({ input, approval }: Action): Action['input'] {
  const named = new Set(neverIn(approval).flatMap((template) => /^\$\{input\.([^.}]+)\}$/.exec(template)?.[1] ?? []))
  const asAddress = (schema: DataSchema): DataSchema =>
    schema.type === 'array' ? { ...schema, items: asAddress(schema.items) } : schema.type === 'string' && schema.format === undefined && schema.enum === undefined ? { ...schema, format: 'email' } : schema
  return named.size === 0 ? input : { ...input, properties: Object.fromEntries(Object.entries(input.properties).map(([name, schema]) => [name, named.has(name) ? asAddress(schema) : schema])) }
}

class Broken extends Error {}

const nowhere = { from: 0, to: 0 }
const atMost = (amount: CheckedExpression, max: string): CheckedExpression => ({ ...amount, expr: { kind: 'compare', op: '<=', left: amount.expr, right: { kind: 'literal', type: 'decimal', value: max, ...nowhere }, ...nowhere } })

/** Where a case finds something to change: a test by hand, and what it hands to the action. */
interface Example {
  test: string
  start: PackageTest['start']
  input: JsonFields
}

export function casesOfAction(action: Action, pkg: AgentPackage, { most }: MakeOptions): Drafts {
  const personal = whyNotAlone(action, pkg)
  if (personal) return { cases: [], notes: [personal] }
  let decider: Decider
  try {
    decider = new Decider(action, pkg)
  } catch (error) {
    if (error instanceof Broken) return { cases: [], notes: [error.message] }
    throw error
  }
  const rests = [action, pkg.objects[action.object], pkg.reads[action.check.read]].filter((entry) => entry !== undefined)
  const days = daysOf(rests)
  if (!days) return { cases: [], notes: ['There is no day on which this action, its object and its check all hold.'] }
  const named = { ...action, input: withAddresses(action) }
  const fields = fieldsOf(withoutPerson(named.input))
  if (fields.length === 0) return { cases: [], notes: ['The action has no input.'] }
  const at = noon(days.usual)
  const example = exampleFor(named, pkg)
  const found = pointsOf(fields, decider.expressions, at)
  const points = example ? withExample(named, fields, found, example) : found

  const { cases, notes } = chooseCases({
    fields, points, most, others: 7, budget: 20_000, quiet: 'done asks',
    decide: (input) => {
      const { end, asks } = decider.decide(input, at)
      return `${end}${asks ? ' asks' : ''}`
    },
  })
  const make = new Maker(decider, fields, example)
  const drafts = cases.map(({ points: chosen }) => make.case(chosen, at, 'usual'))
  const first = (mark: string) => cases.find((one) => one.mark === mark)
  // Where a person is asked only from an amount on: just above it and not far, because the business system has to hold so much when the action happens
  const justAbove = first('done') && cases.find(({ mark, points: chosen }) => mark === 'done asks' && chosen.some(({ kind }) => kind === 'edge'))
  const asked = justAbove ?? first('done asks')
  if (asked) for (const answer of ['yes', 'no', 'none'] as const) drafts.push(make.case(asked.points, at, 'usual', answer))
  const passes: Case | undefined = asked ?? (example ? first('done') : undefined)
  if (passes) {
    for (const which of ['before', 'first', 'last', 'after'] as const) if (days[which] !== null) drafts.push(make.case(passes.points, noon(days[which]), which))
  }

  const made = drafts.filter((draft) => draft !== null).slice(0, most)
  const left = drafts.filter((draft) => draft === null).length
  if (left > 0) notes.push(`${left === 1 ? 'One case in which the action happens is left out: it needs' : `${left} cases in which the action happens are left out: they need`} something that is there to be changed. Write one test by hand with "action: ${action.id}" and "start", and make the cases again.`)
  else if (example && made.some(({ start }) => start !== undefined)) notes.push(`What the business system holds at the start comes from the test "${example.test}".`)
  for (const limit of limitsOf(action)) if ('count_of' in limit) notes.push(aboutCount(limit))
  return { cases: made, notes }
}

const aboutCount = ({ max, per }: CountLimit): string => `The limit of ${max} actions for each ${per} is not tested here: each of these cases has one action.`

/** Only somebody who knows the systems for tests can name a person who has an account there. */
function whyNotAlone(action: Action, pkg: AgentPackage): string | null {
  if (limitsOf(action).some((limit) => limit.for === 'person')) return 'This action has a limit for each person. Write its test by hand, and name one in "person".'
  const connection = pkg.connections && Object.hasOwn(pkg.connections.connections, action.connection) ? pkg.connections.connections[action.connection] : undefined
  return connection?.access === 'person' ? 'This action uses the access of a person. Write its test by hand, and name one in "person" who has an account in the systems for tests.' : null
}

/** A test by hand in which this action happens: best one of the action alone, or else one of a workflow with fields of the same names. */
function exampleFor(action: Action, pkg: AgentPackage): Example | null {
  const byHand = Object.values(pkg.tests).filter(({ made_from: madeFrom, start }) => madeFrom === undefined && start !== undefined)
  const happens = (test: PackageTest) => test.expect.actions?.find(({ action: id, times }) => id === action.id && times > 0)
  const asked = withoutPerson(action.input)
  const alone = byHand.find((test) => test.action === action.id && happens(test))
  if (alone) return { test: alone.id, start: alone.start, input: alone.input as JsonFields }
  for (const test of byHand) {
    const found = test.workflow === undefined ? undefined : happens(test)
    if (!found) continue
    const known = { ...test.input, ...found.with }
    const input = Object.fromEntries(Object.entries(asked.properties).flatMap(([name, schema]) => (Object.hasOwn(known, name) && checkData(schema, known[name]).length === 0 ? [[name, known[name] as Json]] : [])))
    // the fields that say what is changed are texts; an amount is what the cases try out
    const names = (asked.required ?? []).filter((name) => isName(action, name))
    if (names.every((name) => Object.hasOwn(input, name))) return { test: test.id, start: test.start, input }
  }
  return null
}

const isName = (action: Action, name: string): boolean => {
  const schema = action.input.properties[name]!
  return schema.type === 'string' && schema.format === undefined && schema.enum === undefined
}

/** The values of the example come first, so that the other cases are the example with one thing changed. A name of its own finds nothing. */
function withExample(action: Action, fields: readonly Field[], points: readonly Point[][], example: Example): Point[][] {
  return fields.map(({ path: [name, ...inside] }, index) => {
    const all = points[index]!
    const value = inside.length > 0 || !Object.hasOwn(example.input, name!) ? undefined : example.input[name!]
    if (value === undefined || all.some((point) => point.value === value)) return all
    return [{ value, kind: 'usual', note: `as in the test "${example.test}"` }, ...(isName(action, name!) ? all.filter(({ kind }) => kind !== 'usual') : all)]
  })
}

class Maker {
  private readonly decider: Decider
  private readonly fields: readonly Field[]
  private readonly example: Example | null

  constructor(decider: Decider, fields: readonly Field[], example: Example | null) {
    this.decider = decider
    this.fields = fields
    this.example = example
  }

  /** Null when the action would happen and nobody said what it could change. */
  case(points: readonly Point[], at: string, day: 'usual' | 'before' | 'first' | 'last' | 'after', answer?: 'yes' | 'no' | 'none'): Draft | null {
    const { action } = this.decider
    const input = inputOf(this.fields, points)
    const holds = day !== 'before' && day !== 'after'
    const decided: Decided = holds ? this.decider.decide(input, at) : { end: 'refused', asks: false, why: day === 'before' ? 'The action does not hold yet.' : 'The action does not hold any more.' }
    // over its limit it is refused only after somebody said yes
    const says = answer ?? (decided.asks && decided.end === 'over_limit' ? 'yes' : undefined)
    const happens = decided.end === 'done' && (!decided.asks || says === 'yes')
    if (happens && !this.canHappen(points)) return null
    const waits = decided.asks && says === undefined
    const { approval } = action
    const onDay = { usual: '', before: ', a day too early', first: ', on the first day', last: ', on the last day', after: ', a day too late' }[day]
    const end = answer === undefined ? '' : { yes: ', and a person says yes', no: ', and a person says no', none: ', and nobody answers' }[answer]
    return {
      same: { input, day, answer: answer ?? null },
      title: titleOf(action.id, this.fields, points, `${onDay}${end}`),
      ...describedBy(decided.why, ...sayPoints(this.fields, points)),
      at,
      input,
      ...(personIn(action).length + personFieldsOf(action.input).length > 0 && { person: { ...MADE_PERSON } }),
      ...(happens && { start: this.example!.start }),
      ...(decided.asks && says !== undefined && needsApproval(approval) && { answers: answersOf(approval.by, says, approval.people ?? 1) }),
      expect: { state: waits ? 'waiting' : happens ? 'done' : 'failed', actions: [{ action: action.id, times: happens ? 1 : 0 }] },
    }
  }

  /** The names in the input have to be those of the example, or the business system does not know them. */
  private canHappen(points: readonly Point[]): boolean {
    if (!this.example) return false
    const input = inputOf(this.fields, points)
    return Object.keys(input).every((name) => !isName(this.decider.action, name) || !Object.hasOwn(this.example!.input, name) || input[name] === this.example!.input[name])
  }
}

const answersOf = (by: string, answer: 'yes' | 'no' | 'none', people: number): PackageTest['answers'] =>
  Array.from({ length: answer === 'yes' ? people : 1 }, () => ({ step: STEP, by, answer, ...(answer === 'no' && { reason: 'This is a test.' }) }))
