/**
 * Fills the references of a call with the input: `{ number: "${input.orderId}" }`, and with the person for whom the run works:
 * `{ requester: "${run.person.email}" }`. A connector does this right before it calls the business system. It knows no types, no step and
 * nothing else of the run: the package was checked before (`checkExpressions`), and the input was compared with its schema.
 */
import { ofRunPerson, type RunPerson } from './evaluate.ts'
import { parseExpression } from './parse.ts'
import { fieldOfRunPerson, isOfRunPerson, writeReference } from './tree.ts'
import { type FileField, isFileField } from './types.ts'
import { fieldOf, isMissing } from './values.ts'
import type { Json } from './values.ts'

export type Filled = { ok: true; value: Json } | { ok: false; code: 'missing' | 'wrong_value'; message: string; path: (string | number)[] }

/** For a connector that opens files: a field of the file whose number stands in the input. Undefined: there is no such file. */
export type FieldOfFile = (id: string, field: FileField) => Json | undefined

/** What a call can hold beside its input. */
export interface BesideInput {
  fieldOfFile?: FieldOfFile | undefined
  /** For whom the run works. Null, or left out: for nobody. */
  person?: RunPerson | null | undefined
}

const MISSING = Symbol('missing')

/**
 * The value with everything filled in. As in a workflow, a field that is only a reference to something missing is left out, and in a longer
 * text or a list a missing value is an error. A person who is not there is always one, because a system that hears of nobody would do the
 * work for somebody else. A message names the field and never its value. A text with any other reference throws, because no package that was
 * checked has one here.
 */
export function fillFromInput(json: Json, input: Json, beside: BesideInput = {}): Filled {
  const at = (path: (string | number)[], value: Json): Json | typeof MISSING => {
    if (typeof value === 'string') return fillText(value, input, path, beside)
    if (Array.isArray(value)) {
      return value.map((item, index) => {
        const filled = at([...path, index], item)
        if (filled === MISSING) throw new FillError('missing', 'A value of this list is missing.', [...path, index])
        return filled
      })
    }
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).flatMap(([name, item]) => {
      const filled = at([...path, name], item)
      return filled === MISSING ? [] : [[name, filled]]
    }))
  }
  try {
    const value = at([], json)
    return value === MISSING ? { ok: false, code: 'missing', message: `${json as string} is missing.`, path: [] } : { ok: true, value }
  } catch (error) {
    if (error instanceof FillError) return { ok: false, code: error.code, message: error.message, path: error.path }
    throw error
  }
}

class FillError extends Error {
  readonly code: 'missing' | 'wrong_value'
  readonly path: (string | number)[]

  constructor(code: 'missing' | 'wrong_value', message: string, path: (string | number)[]) {
    super(message)
    this.code = code
    this.path = path
  }
}

function fillText(text: string, input: Json, path: (string | number)[], { fieldOfFile, person }: BesideInput): Json | typeof MISSING {
  if (!text.includes('${')) return text
  let result = ''
  let at = 0
  for (let start = text.indexOf('${'); start >= 0; start = text.indexOf('${', at)) {
    const end = text.indexOf('}', start)
    const parsed = end < 0 ? null : parseExpression(text.slice(start, end + 1))
    const reference = parsed?.ok && parsed.expr.kind === 'reference' ? parsed.expr.reference : null
    if (reference?.root === 'run' && isOfRunPerson(reference.field)) {
      const of = ofRunPerson(person, fieldOfRunPerson(reference.field))
      if (of === null) throw new FillError('missing', `${writeReference(reference)} is missing: this run works for nobody, or nothing is known of it.`, path)
      result += text.slice(at, start) + of
      at = end + 1
      continue
    }
    if (reference?.root !== 'input') throw new TypeError(`A call can only refer to the input and to the person: ${text.slice(start, start + 60)}`)
    const value = reference.path.reduce<unknown>((json, name) => (fieldOfFile && typeof json === 'string' && isFileField(name) ? fieldOfFile(json, name) : fieldOf(json, name)), input)
    if (start === 0 && end === text.length - 1) return isMissing(value) ? MISSING : (value as Json)
    if (isMissing(value)) throw new FillError('missing', `${writeReference(reference)} is missing.`, path)
    if (typeof value === 'object') throw new FillError('wrong_value', `${writeReference(reference)} is a list or an object, and cannot be written into a text.`, path)
    result += text.slice(at, start) + String(value)
    at = end + 1
  }
  return result + text.slice(at)
}
