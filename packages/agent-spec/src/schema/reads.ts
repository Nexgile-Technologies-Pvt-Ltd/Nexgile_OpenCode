/** `ontology/reads/<id>.yaml`: one way to read from a business system. It changes nothing there. */
import { z } from 'zod'
import { ReadCallSchema } from './calls.ts'
import { DataSchemaSchema, ObjectDataSchema } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { IdSchema } from './text.ts'

export const ReadSchema = z
  .strictObject({
    ...entryHead,
    object: IdSchema.describe('The business object that it gives. Left out when it gives something else, such as parts of documents.').optional(),
    connection: IdSchema.describe('A name in connections.yaml.'),
    call: ReadCallSchema.describe('How the system is read.'),
    input: ObjectDataSchema.describe('What the read needs, such as the number of the invoice.'),
    output: DataSchemaSchema.describe('What it gives. Fields that are not named here are left out.'),
    ...entryFields,
  })
  .meta({ id: 'Read', title: 'Read' })
export type Read = z.infer<typeof ReadSchema>
