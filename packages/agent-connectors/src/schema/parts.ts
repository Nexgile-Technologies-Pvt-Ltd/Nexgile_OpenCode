/** What is asked of a description without checking it. Nothing here brings the library of the checks along, so a page can use it. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'

export const LANGUAGES = ['en', 'de'] as const
export type Language = (typeof LANGUAGES)[number]

/** In the order of the catalogue. */
export const GROUPS = ['office', 'tickets', 'customers', 'finance', 'files', 'messages'] as const
export type Group = (typeof GROUPS)[number]

/** Whether an action gives a list, page by page. */
export const isList = ({ output }: { output: DataSchema }): boolean => output.type === 'array'
export const rightsOf = ({ right }: { right: string | string[] }): string[] => (typeof right === 'string' ? [right] : right)

/** The fields of one entry of an output. */
export function entryOf(output: DataSchema): ObjectData['properties'] {
  const one = output.type === 'array' ? output.items : output
  return one.type === 'object' ? one.properties : {}
}
