/** Which values code can hold against each other, so that nobody has to trust a model that two of them mean the same (docs/agents/knowledge.md). */
import type { DataSchema, ObjectData } from './data.ts'

const FORMATS: ReadonlySet<string | undefined> = new Set(['decimal', 'date', 'date-time', 'time'])

/** A number, an amount, a day, a choice, yes or no, and a list of these. Two free texts can say the same in other words. */
export function isComparable(schema: DataSchema): boolean {
  switch (schema.type) {
    case 'boolean':
    case 'integer':
      return true
    case 'string':
      return schema.enum !== undefined || FORMATS.has(schema.format)
    case 'array':
      return isComparable(schema.items)
    default:
      return false
  }
}

/** The fields of an answer that are one: `days`, or `terms.days` for a field in a field. */
export function comparablePaths({ properties }: ObjectData, before = ''): string[] {
  return Object.entries(properties).flatMap(([name, schema]) => (schema.type === 'object' ? comparablePaths(schema, `${before}${name}.`) : isComparable(schema) ? [`${before}${name}`] : []))
}
