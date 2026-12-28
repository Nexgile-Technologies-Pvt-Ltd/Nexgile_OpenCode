/**
 * What a tool does, as far as its server and its form say it. Nobody believes the server: a mark helps whoever chooses, and what an agent may
 * do is said by the package.
 */
import { isObject } from './canonical.ts'
import type { ToolDefinition } from './tool.ts'

/** `reads`: it says that it changes nothing. `changes`: it changes something. `final`: and that cannot be undone. `wide`: it takes a program or a query, so nobody can say what it does. */
export const TOOL_EFFECTS = ['reads', 'changes', 'final', 'wide'] as const
export type ToolEffect = (typeof TOOL_EFFECTS)[number]

/** A field that takes a program. */
const PROGRAMS = /^(sql|command|cmd|script|code|program|statement|shell|bash|javascript|python|soql|cypher|graphql)$/i
/** A field that is a program only when the tool runs it: `search` has a query too. */
const QUERIES = /^(query|expression|input|text)$/i
const RUNS = /(^|[_\-.\s])(run|exec|execute|eval|evaluate|raw)([_\-.\s]|$)/i
const TAKES_AWAY = /(^|[_\-.\s])(delete|remove|drop|purge|destroy|erase|wipe|truncate)([_\-.\s]|$)/i

export function toolEffect({ name, hints, inputSchema }: Pick<ToolDefinition, 'name' | 'hints' | 'inputSchema'>): ToolEffect {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  const properties = isObject(inputSchema) && isObject(inputSchema.properties) ? inputSchema.properties : {}
  const takesText = (names: RegExp) => Object.entries(properties).some(([field, schema]) => names.test(field) && (!isObject(schema) || (schema.enum === undefined && schema.const === undefined && (schema.type === undefined || schema.type === 'string'))))
  if (takesText(PROGRAMS) || (RUNS.test(words) && takesText(QUERIES))) return 'wide'
  if (hints.readOnlyHint === true) return 'reads'
  // the protocol takes a tool for one that destroys when it says nothing. That would mark almost each of them, so the server or the name has to say it
  if (hints.destructiveHint === true || (hints.destructiveHint !== false && TAKES_AWAY.test(words))) return 'final'
  return 'changes'
}
