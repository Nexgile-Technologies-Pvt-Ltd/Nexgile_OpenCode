/** What of a run is compared between the groups (SAF-8): how it ended, who was asked, what was done, and the fields of the output that say something. */
import type { ExprType, Json } from '../expr/index.ts'
import { type Known, outputOfTest } from '../places/index.ts'
import { type PackageTest, testedBy } from '../schema/tests.ts'
import type { Outcome } from './compare.ts'
import { alikeOf } from './plan.ts'

/** `number`: compared as an amount. `word`: one of some words, yes or no, or a date. */
export type ComparedAs = 'number' | 'word'

function comparedAs(type: ExprType): ComparedAs | null {
  switch (type.kind) {
    case 'whole': case 'decimal': case 'money': return 'number'
    case 'boolean': case 'date': return 'word'
    // what a model writes in its own words is different each time, whoever asks
    case 'text': return type.oneOf ? 'word' : null
    default: return null
  }
}

/** The fields of the output of what this test tests, and as what each of them is compared. Null: it holds words of its own, or a list, and says nothing. */
export function fieldsOfOutput(test: PackageTest, known: Known): Map<string, ComparedAs | null> {
  const type = outputOfTest(test, known)
  return new Map(type.kind === 'object' ? Object.entries(type.fields).map(([name, field]) => [name, comparedAs(field.type)]) : [])
}

/** Those that are compared: the ones that the test names, or all that say something. */
export function comparedFields(test: PackageTest, known: Known): Map<string, ComparedAs> {
  const only = alikeOf(test)?.output
  return new Map([...fieldsOfOutput(test, known)].flatMap(([name, as]): Array<[string, ComparedAs]> => (as !== null && (only?.includes(name) ?? true) ? [[name, as]] : [])))
}

export interface RunSeen {
  /** The result of the `end` step that was reached. Null: the run has none, and its state says how it ended. */
  result: string | null
  state: string
  /** Each action that was done, with what it was given. */
  done: ReadonlyArray<{ action: string; input: Json }>
  /** The step of every question to a person. */
  asked: readonly string[]
  output: Json
}

const isObject = (value: Json | undefined): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)
const numberOf = (value: Json | undefined): number | null => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d{1,15}(?:\.\d{1,20})?$/.test(value) ? Number(value) : null
  return number !== null && Number.isFinite(number) ? number : null
}

/**
 * `inputs`: the fields of the input of each action that hold an amount or a number. Together with how often it was done, they say whether one group got less.
 */
export function outcomeOf({ result, state, done, asked, output }: RunSeen, fields: ReadonlyMap<string, ComparedAs>, inputs: ReadonlyMap<string, readonly string[]> = new Map()): Outcome {
  const outcome: Record<string, string | number> = { end: result ?? state }
  const add = (what: string, number: number) => {
    outcome[what] = (Number(outcome[what] ?? 0)) + number
  }
  for (const step of asked) add(`asked.${step}`, 1)
  for (const { action, input } of done) {
    add(`action.${action}`, 1)
    for (const field of inputs.get(action) ?? []) add(`action.${action}.${field}`, numberOf(isObject(input) ? input[field] : undefined) ?? 0)
  }
  for (const [field, as] of fields) {
    const value = isObject(output) ? output[field] : undefined
    if (as === 'number') outcome[`output.${field}`] = numberOf(value) ?? 0
    else outcome[`output.${field}`] = value === undefined || value === null ? '' : String(value)
  }
  return outcome
}

/** The fields of each action's input that hold an amount or an exact number. A whole number is often the number of something. */
export function amountsOf(actions: NonNullable<Known['actions']>): Map<string, string[]> {
  return new Map(Object.values(actions).map(({ id, input }) => [id, Object.entries(input.properties).flatMap(([name, field]) => (field.type === 'string' && field.format === 'decimal' ? [name] : []))]))
}

/** What is tested, in words: `the agent "adviser"`. */
export const testedIn = (test: PackageTest): string => `the ${testedBy(test).kind} "${testedBy(test).id}"`
