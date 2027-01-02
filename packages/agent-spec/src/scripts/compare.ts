/** Compares what stands word for word in a script with the shapes that its step gives: the results of "run" and the fields of the input. */
import { closest } from '../expr/problem.ts'
import { fitAnswer, type DataSchema, type Json, type ObjectData } from '../schema/index.ts'
import type { UsedField, Written } from './reading.ts'

export interface ResultProblem {
  at: number
  /** The way to the value: `["days"]`, or empty for the whole result. */
  path: readonly (string | number)[]
  /** `left_out`: the output does not name the field, so no later step ever sees it. */
  is: 'missing' | 'wrong' | 'left_out'
  message: string
  /** A field with nearly the same name. */
  near: string | null
}

export function resultProblems(result: Written, shape: DataSchema): ResultProblem[] {
  const problems: ResultProblem[] = []
  const look = (written: Written, schema: DataSchema, path: readonly (string | number)[]): void => {
    const wrong = (value: Json) => {
      const fits = fitAnswer(schema, value)
      if (!fits.ok) problems.push({ at: written.at, path, is: 'wrong', message: fits.problems[0]!.message, near: null })
    }
    switch (written.is) {
      case 'unknown': return
      case 'null': return wrong(null)
      case 'boolean': return wrong(true)
      case 'number': return wrong(written.value)
      case 'text': return wrong(written.value)
      case 'list':
        if (schema.type !== 'array') return wrong([])
        written.items.forEach((item, index) => look(item, schema.items, [...path, index]))
        return
      case 'object': {
        if (schema.type !== 'object') return wrong({})
        const names = Object.keys(schema.properties)
        for (const [name, field] of written.fields) {
          const inner = Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined
          if (inner) look(field, inner, [...path, name])
          else problems.push({ at: field.at, path: [...path, name], is: 'left_out', message: `The output of the step does not name the field "${name}".`, near: closest(name, names.filter((other) => !written.fields.has(other))) })
        }
        if (written.isOpen) return
        for (const name of schema.required ?? []) {
          if (!written.fields.has(name)) problems.push({ at: written.at, path: [...path, name], is: 'missing', message: `The field "${name}" is missing in this result.`, near: closest(name, [...written.fields.keys()]) })
        }
      }
    }
  }
  look(result, shape, [])
  // a name with a mistake is one mistake: the field that is missing says it already
  const said = new Set(problems.flatMap(({ is, near }) => (is === 'missing' && near !== null ? [near] : [])))
  return problems.filter(({ is, path }) => is !== 'left_out' || !said.has(String(path.at(-1))))
}

export interface UseProblem {
  at: number
  /** `customer.name`. */
  name: string
  near: string | null
}

/** The fields that the script takes from its input and that the input never has. */
export function useProblems(uses: readonly UsedField[], shape: ObjectData | undefined): UseProblem[] {
  return uses.flatMap(({ at, path }): UseProblem[] => {
    let schema: DataSchema = shape ?? { type: 'object', properties: {} }
    for (const [index, name] of path.entries()) {
      // the length of a list and the letters of a text are no fields
      if (schema.type !== 'object') return []
      if (!Object.hasOwn(schema.properties, name)) return [{ at, name: path.slice(0, index + 1).join('.'), near: closest(name, Object.keys(schema.properties)) }]
      schema = schema.properties[name]!
    }
    return []
  })
}
