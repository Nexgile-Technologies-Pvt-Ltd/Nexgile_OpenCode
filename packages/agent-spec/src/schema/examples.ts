/**
 * `ontology/examples/<id>.yaml`: a question whose answer was right, with the query that gave it (DAT-6). Later questions like it get the query as a pattern.
 * Somebody approves it, like everything else in the business map, and it is only used while its query still fits the map.
 */
import { z } from 'zod'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { QUERY_CHARACTERS } from './question-read.ts'
import { sameWord } from './questions.ts'
import { text } from './text.ts'

const question = text({ max: PACKAGE_LIMITS.exampleQuestion })

export const ExampleSchema = z
  .strictObject({
    ...entryHead,
    question: question.describe('What a person asked: "How did turnover in DACH change by month this year?"'),
    also: z
      .array(question)
      .min(1)
      .max(PACKAGE_LIMITS.exampleWordings)
      .superRefine((wordings, ctx) => {
        wordings.forEach((one, index) => {
          if (wordings.findIndex((other) => sameWord(other) === sameWord(one)) !== index) ctx.addIssue({ code: 'custom', message: 'This question stands here twice.', path: [index] })
        })
      })
      .describe('The same question in other words. Each of them helps to find the example.')
      .optional(),
    query: text({ max: QUERY_CHARACTERS }).describe('The query that gave the right answer, over the names of the business map: SELECT turnover FROM order WHERE …'),
    ...entryFields,
  })
  .meta({ id: 'Example', title: 'Example of a right answer' })
export type PackageExample = z.infer<typeof ExampleSchema>
