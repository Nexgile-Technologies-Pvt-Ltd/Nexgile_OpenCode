/** The fields of an input that take a file and that a name says alone: `photo`, and `sender.letter` in a group. */
import type { ObjectData } from '../schema/index.ts'

export const fileFieldsIn = ({ properties }: ObjectData): string[] =>
  Object.entries(properties).flatMap(([name, schema]) => {
    let inner = schema
    while (inner.type === 'array') inner = inner.items
    if (inner.type === 'string' && inner.format === 'file') return [name]
    return schema.type === 'object' ? fileFieldsIn(schema).map((field) => `${name}.${field}`) : []
  })
