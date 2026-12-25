/**
 * Reads one value of the format and says what is wrong with it, in sentences that a person or a model can act on.
 *
 * Zod finds the problems; this file gives them their words. `readPart` also refuses what Zod lets through or cannot survive: a key
 * `__proto__`, which Zod's maps drop in silence, and a value that is so deep or so large that a check would not end.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { nameWritten } from '../signs/index.ts'

export type ProblemPath = (string | number)[]

export interface Problem {
  /** The place in the value: `['limit', 'max']`. Empty for the value itself. */
  path: ProblemPath
  code: 'missing' | 'unknown_field' | 'wrong_type' | 'wrong_value' | 'too_large'
  /** A whole sentence, with what to write. */
  message: string
}

/** The most problems that `readPart` names for one value. Nobody reads more, and a file of nonsense must not take a minute. */
export const MOST_PROBLEMS = 100

export type PartResult<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

/** Words that people bring from other formats, and what to write here. */
const UNKNOWN_FIELD_HINTS: Record<string, string> = {
  $ref: 'Write the shape out here.',
  oneOf: 'A field has one shape.',
  anyOf: 'A field has one shape.',
  allOf: 'Write all fields into one "properties".',
  additionalProperties: 'It is not needed: a field that is not named is never let in.',
  pattern: 'Use "enum" for fixed values, or a rule.',
  default: 'Write the value where it is used.',
  url: 'An address is in the settings of the area, not in the package.',
  address: 'An address is in the settings of the area, not in the package.',
  base_url: 'An address is in the settings of the area, not in the package.',
  host: 'An address is in the settings of the area, not in the package.',
  password: 'A secret never stands in a package. It is in the settings of the area.',
  secret: 'A secret never stands in a package. It is in the settings of the area.',
  token: 'A secret never stands in a package. It is in the settings of the area.',
  api_key: 'A secret never stands in a package. It is in the settings of the area.',
  depends_on: 'Write "after" for the steps before this one.',
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]!
}

function nearest(name: string, known: readonly string[]): string | undefined {
  if (name.length > 60) return undefined
  const plain = (word: string) => word.toLowerCase().replace(/[-_ ]/g, '')
  const same = known.find((word) => plain(word) === plain(name))
  if (same) return same
  const best = known.map((word) => ({ word, distance: editDistance(name.toLowerCase(), word.toLowerCase()) })).sort((a, b) => a.distance - b.distance)[0]
  return best && best.distance <= Math.max(1, Math.floor(name.length / 4)) ? best.word : undefined
}

const shorten = (value: string) => (value.length > 60 ? `${value.slice(0, 57)}...` : value)
const quoted = (values: readonly unknown[]) => values.map((value) => `"${String(value)}"`).join(', ')

const TYPE_WORDS: Record<string, string> = {
  string: 'a text',
  int: 'a whole number',
  number: 'a whole number',
  boolean: 'true or false',
  array: 'a list',
  tuple: 'a list',
  object: 'a group of fields',
  record: 'a group of fields',
  null: 'null',
}

function describeInput(value: unknown): string {
  if (value === null) return 'nothing (null)'
  if (value instanceof Date) return 'a date object'
  if (Array.isArray(value)) return 'a list'
  if (typeof value === 'object') return 'a group of fields'
  if (typeof value === 'string') return `the text "${shorten(value)}"`
  if (typeof value === 'number') return `the number ${value}`
  if (typeof value === 'boolean') return `the value ${value}`
  return `a value of the kind ${typeof value}`
}

/** The words for an issue of Zod. A schema that has its own sentence for it wins. */
const sentence: z.core.$ZodErrorMap = (issue) => {
  const input = issue.input
  if (input === undefined && issue.code !== 'unrecognized_keys' && issue.code !== 'invalid_key') {
    const name = issue.path?.at(-1)
    const description = issue.inst ? z.globalRegistry.get(issue.inst as z.core.$ZodType)?.description : undefined
    return `${typeof name === 'string' ? `The field "${name}" is missing.` : 'A value is missing here.'}${description ? ` ${description}` : ''}`
  }
  switch (issue.code) {
    case 'invalid_type': {
      const wanted = TYPE_WORDS[issue.expected] ?? issue.expected
      if (issue.expected === 'int' && typeof input === 'number') return `Write a whole number. ${input} is not one.`
      const quotes = issue.expected === 'string' && (typeof input === 'number' || typeof input === 'boolean') ? ` Put it in quotes: "${input}".` : ''
      const day = input instanceof Date ? ' Put it in quotes.' : ''
      return `Here stands ${describeInput(input)}, but it has to be ${wanted}.${quotes}${day}`
    }
    case 'unrecognized_keys': {
      const known = Object.keys((issue.inst as unknown as { _zod: { def: { shape?: object } } } | undefined)?._zod.def.shape ?? {})
      // One line for each field: `collect` makes one problem of each.
      return issue.keys.slice(0, MOST_PROBLEMS).map((name) => unknownFieldSentence(name, known)).join('\n')
    }
    case 'invalid_value':
      return issue.values.length === 1 ? `Write ${quoted(issue.values)} here, not ${describeInput(input)}.` : `Write one of ${quoted(issue.values)}, not ${describeInput(input)}.`
    case 'too_big': {
      const count = Array.isArray(input) ? `There are ${input.length}.` : ''
      return issue.origin === 'array' ? `At most ${issue.maximum} are possible. ${count}`.trim() : `At most ${issue.maximum} is possible, not ${describeInput(input)}.`
    }
    case 'too_small':
      return issue.origin === 'array' ? (Number(issue.minimum) === 1 ? 'This list is empty. Write at least one.' : `At least ${issue.minimum} are needed.`) : `At least ${issue.minimum} is needed, not ${describeInput(input)}.`
    default:
      return undefined
  }
}

function unknownFieldSentence(name: string, known: readonly string[]): string {
  const hint = Object.hasOwn(UNKNOWN_FIELD_HINTS, name) ? ` ${UNKNOWN_FIELD_HINTS[name]}` : ''
  const near = hint ? undefined : nearest(name, known)
  const fields = !hint && !near && known.length > 0 ? ` Possible here: ${known.join(', ')}.` : ''
  return `There is no field "${nameWritten(shorten(name)).replace(/\s/g, ' ')}" here.${near ? ` Did you mean "${near}"?` : ''}${hint}${fields}`
}

type Issue = z.core.$ZodIssue

/** How far a branch of a union is from what was written: the branch with the smallest number was meant. From 1,000 on, none was. */
function distance(issues: readonly Issue[]): number {
  return issues.reduce((sum, issue) => {
    if (issue.path.length === 0 && (issue.code === 'invalid_type' || issue.code === 'invalid_value')) return sum + 1_000
    if (issue.path.length === 0 && issue.code === 'invalid_union' && issue.errors.length > 0) return sum + Math.min(...issue.errors.map(distance))
    if (issue.code === 'unrecognized_keys') return sum + 10 * issue.keys.length
    // A fixed word that is not there decides which form was meant: `max: none`, `when: never`.
    if (issue.code === 'invalid_value') return sum + 5
    return sum + 2
  }, 0)
}

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let value = root
  for (const key of path) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined
    value = (value as Record<PropertyKey, unknown>)[key]
  }
  return value
}

function collect(issues: readonly Issue[], root: unknown, before: ProblemPath, into: Problem[]): void {
  for (const issue of issues) {
    if (into.length >= MOST_PROBLEMS) return
    const path = [...before, ...(issue.path as ProblemPath)]
    if (issue.code === 'invalid_union') {
      const best = [...issue.errors].map((errors) => ({ errors, distance: distance(errors) })).sort((a, b) => a.distance - b.distance)[0]
      if (best && best.distance < 1_000 && valueAt(root, path) !== undefined) {
        collect(best.errors, root, path, into)
        continue
      }
    }
    if (issue.code === 'invalid_key' && issue.issues.length > 0) {
      for (const inner of issue.issues) into.push({ path, code: 'wrong_value', message: inner.message })
      continue
    }
    if (issue.code === 'unrecognized_keys') {
      // One problem for each field, so that each has its own place.
      const sentences = issue.message.split('\n')
      issue.keys.slice(0, MOST_PROBLEMS).forEach((key, index) => into.push({ path: [...path, key], code: 'unknown_field', message: sentences[index] ?? issue.message }))
      continue
    }
    const missing = path.length > 0 && valueAt(root, path) === undefined && issue.code !== 'custom'
    // A union says what to write, but not that nothing is there.
    const message = missing && issue.code === 'invalid_union' ? `The field "${String(path.at(-1))}" is missing. ${issue.message}` : issue.message
    into.push({ path, code: missing ? 'missing' : issue.code === 'invalid_type' ? 'wrong_type' : issue.code === 'too_big' ? 'too_large' : 'wrong_value', message })
  }
}

/** What no schema sees: keys that JavaScript hides, and values that are too deep or too many to be checked. */
function shapeProblems(root: unknown): Problem[] {
  const problems: Problem[] = []
  let count = 0
  const open: { value: unknown; path: ProblemPath }[] = [{ value: root, path: [] }]
  while (open.length > 0) {
    const { value, path } = open.pop()!
    if (++count > PACKAGE_LIMITS.values) return [{ path: [], code: 'too_large', message: `This file holds more than ${PACKAGE_LIMITS.values} values.` }]
    if (typeof value !== 'object' || value === null) continue
    if (path.length >= PACKAGE_LIMITS.depth) return [{ path: path.slice(0, 5), code: 'too_large', message: `This is deeper than ${PACKAGE_LIMITS.depth} levels. Make it flatter, or move a part into a file of its own.` }]
    if (Array.isArray(value)) {
      value.forEach((item, index) => open.push({ value: item, path: [...path, index] }))
      continue
    }
    for (const key of Object.keys(value)) {
      if (key === '__proto__') problems.push({ path: [...path, key], code: 'unknown_field', message: '"__proto__" cannot be the name of a field, because programs use this word for something else. Choose another one.' })
      else open.push({ value: (value as Record<string, unknown>)[key], path: [...path, key] })
    }
  }
  return problems
}

/** Reads a value with a schema of this folder. It gives the same value back, with its fields in the same order, and never throws because of it. */
export function readPart<T>(schema: z.ZodType<T>, value: unknown): PartResult<T> {
  const shape = shapeProblems(value)
  if (shape.length > 0) return { ok: false, problems: shape }
  const result = schema.safeParse(value, { error: sentence })
  if (result.success) return { ok: true, value: value as T }
  const problems: Problem[] = []
  collect(result.error.issues, value, [], problems)
  return { ok: false, problems: problems.slice(0, MOST_PROBLEMS) }
}

/** `limit.max` or `steps[2].on_failure`, for a message. */
export function pathText(path: ProblemPath): string {
  return path.reduce<string>((text, part) => (typeof part === 'number' ? `${text}[${part}]` : text === '' ? part : `${text}.${part}`), '')
}
