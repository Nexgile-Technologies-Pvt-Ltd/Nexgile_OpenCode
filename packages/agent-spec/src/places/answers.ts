/** Whether the output of a call over HTTP can hold what its answer gives: a text, or the rows of a table. */
import { sayType, typeOfData } from '../expr/index.ts'
import type { ExprProblem } from '../expr/index.ts'
import type { DataSchema } from '../schema/data.ts'
import { answerOf, type CsvAnswer, type HttpAnswer } from '../schema/xml.ts'
import type { PlacePath } from './index.ts'

type Problem = ExprProblem & { path: PlacePath }
interface Call {
  xml?: string | undefined
  soap?: Parameters<typeof answerOf>[0]['soap']
  answer?: HttpAnswer | undefined
}

export function checkAnswer(call: Call, output: DataSchema): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const add = (to: Problem[], code: ExprProblem['code'], path: PlacePath, message: string) => to.push({ code, message, from: 0, to: 0, path })
  const answer = answerOf({ ...(call.xml !== undefined && { xml: call.xml }), ...(call.soap && { soap: call.soap }), ...(call.answer && { answer: call.answer }) })
  const at: PlacePath = ['call', 'answer']
  const tooLong = (limit: number, most: number | undefined, name: string) => {
    if (most !== undefined && limit > most) add(warnings, 'may_be_too_long', [...at, 'limit'], `Up to ${limit} can come from this read, and its output takes only ${most}. When there are more, the whole read is refused. Write "limit: ${most}", or "${name}: ${limit}" in the output.`)
  }

  if (answer.kind === 'text') {
    if (output.type !== 'string' || output.format !== undefined) add(errors, 'wrong_type', ['output'], `This read gives a text, and its output is ${sayType(typeOfData(output))}. Write "type: string".`)
    else tooLong(answer.limit, output.maxLength, 'maxLength')
  }
  if (answer.kind === 'csv') {
    if (output.type !== 'array' || output.items.type !== 'object') add(errors, 'wrong_type', ['output'], 'This read gives rows. The output has to be a list of objects.')
    else {
      tooLong(answer.limit, output.maxItems, 'maxItems')
      const { properties, required = [] } = output.items
      for (const [name, field] of Object.entries(properties)) {
        if (field.type === 'object' || field.type === 'array') add(errors, 'wrong_type', ['output', 'items', 'properties', name], `A column has one value in each row, and this is ${sayType(typeOfData(field))}.`)
      }
      const named = namesIn(answer)
      if (named !== null) {
        named.forEach(({ name, place }) => {
          // a list has to name every column, also one that nobody needs
          if (!Object.hasOwn(properties, name) && !Array.isArray(answer.columns)) add(errors, 'unknown_field', [...at, 'columns', place], `There is no field "${name}" in the output of this read.`)
        })
        for (const name of Object.keys(properties)) {
          if (named.some((one) => one.name === name)) continue
          if (required.includes(name)) add(errors, 'missing', [...at, 'columns'], `No column gives the field "${name}" of the output, and it is required there. So every answer is refused.`)
          else add(warnings, 'never_filled', [...at, 'columns'], `No column gives the field "${name}" of the output, so it is never there, and nobody hears why.`)
        }
      }
    }
  }
  if (answer.kind === 'xml' && output.type === 'array' && output.items.type === 'array') add(errors, 'wrong_type', ['output', 'items'], 'A list inside of a list has no form in XML. Name the elements between them: a list of objects.')
  return { errors, warnings }
}

function namesIn({ columns }: CsvAnswer): Array<{ name: string; place: string | number }> | null {
  if (columns === undefined) return null
  return Array.isArray(columns) ? columns.map((name, place) => ({ name, place })) : Object.keys(columns).map((name) => ({ name, place: name }))
}
