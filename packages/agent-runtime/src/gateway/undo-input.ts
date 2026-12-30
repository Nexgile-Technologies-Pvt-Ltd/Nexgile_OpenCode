/** What the action that takes another one back is asked with: its own fields, out of what the first one took and what it gave. */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'

/**
 * An answer names each of its fields, also one that says nothing, such as the talk of a message that begins one. Where the undo does not need such a
 * field and takes no "nothing" in it, it is left out.
 */
export function givenToUndo({ properties, required = [] }: ObjectData, known: JsonObject): JsonObject {
  const isGiven = (name: string, value: Json): boolean => value !== null || properties[name]!.nullable === true || required.includes(name)
  return Object.fromEntries(Object.entries(known).filter(([name, value]) => Object.hasOwn(properties, name) && isGiven(name, value)))
}
