/**
 * Fills the references of a call with the input alone: `{ number: "${input.orderId}" }`. A connector does this right before it calls the
 * business system. It knows no types, no step and no run: the package was checked before (`checkExpressions`), and the input was compared
 * with its schema.
 */
import { parseExpression } from './parse.ts'
import { writeReference } from './tree.ts'
import { type FileField, isFileField } from './types.ts'
import { fieldOf, isMissing } from './values.ts'
import type { Json } from './values.ts'

export type Filled = { ok: true; value: Json } | { ok: false; code: 'missing' | 'wrong_value'; message: string; path: (string | number)[] }

/** For a connector that opens files: a field of the file whose number stands in the input. Undefined: there is no such file. */
export type FieldOfFile = (id: string, field: FileField) => Json | undefined

const MISSING = Symbol('missing')

/**
 * The value with everything filled in. As in a workflow, a field that is only a reference to something missing is left out, and in a longer
 * text or a list a missing value is an error. A message names the field and never its value. A text with another reference than `${input…}`
 * throws, because no package that was checked has one here.
 */
export function fillFromInput(json: Json, input: Json, fieldOfFile?: FieldOfFile): Filled {
  const at = (path: (string | number)[], value: Json): Json | typeof MISSING => {
    if (typeof value === 'string') return fillText(value, input, path, fieldOfFile)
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

function fillText(text: string, input: Json, path: (string | number)[], fieldOfFile: FieldOfFile | undefined): Json | typeof MISSING {
  if (!text.includes('${')) return text
  let result = ''
  let at = 0
  for (let start = text.indexOf('${'); start >= 0; start = text.indexOf('${', at)) {
    const end = text.indexOf('}', start)
    const parsed = end < 0 ? null : parseExpression(text.slice(start, end + 1))
    if (!parsed?.ok || parsed.expr.kind !== 'reference' || parsed.expr.reference.root !== 'input') throw new TypeError(`A call can only refer to the input: ${text.slice(start, start + 60)}`)
    const { reference } = parsed.expr
    const value = reference.path.reduce<unknown>((json, name) => (fieldOfFile && typeof json === 'string' && isFileField(name) ? fieldOfFile(json, name) : fieldOf(json, name)), input)
    if (start === 0 && end === text.length - 1) return isMissing(value) ? MISSING : (value as Json)
    if (isMissing(value)) throw new FillError('missing', `${writeReference(reference)} is missing.`, path)
    if (typeof value === 'object') throw new FillError('wrong_value', `${writeReference(reference)} is a list or an object, and cannot be written into a text.`, path)
    result += text.slice(at, start) + String(value)
    at = end + 1
  }
  return result + text.slice(at)
}
