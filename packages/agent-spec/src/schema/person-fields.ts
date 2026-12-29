/**
 * The fields of an action that are the person for whom the run works (docs/agents/package-format.md, "The person in an action"). Nobody gives
 * them: no model, no step of a workflow and no form. The Runtime writes them in from its own list of people before anything else happens.
 */
import type { RunPersonField } from '../expr/tree.ts'
import type { Action } from './actions.ts'
import type { ObjectData } from './data.ts'

/** Each of these fields with what it says of the person, in the order of the package. */
export const personFieldsOf = ({ properties }: Pick<ObjectData, 'properties'>): [field: string, of: RunPersonField][] =>
  Object.entries(properties).flatMap(([name, field]) => (field.type === 'string' && field.from_person !== undefined ? [[name, field.from_person]] : []))

/** What a model, a step or a form gives: everything that the Runtime does not write in by itself. */
export function withoutPerson(input: ObjectData): ObjectData {
  const own = new Set(personFieldsOf(input).map(([name]) => name))
  if (own.size === 0) return input
  const { required, properties, ...rest } = input
  const left = required?.filter((name) => !own.has(name))
  return { ...rest, properties: Object.fromEntries(Object.entries(properties).filter(([name]) => !own.has(name))), ...(left !== undefined && { required: left }) }
}

/** What was done, without the person for whom it was done: what somebody asked for by themselves. */
export function inputWithoutPerson<Input extends object>(input: Pick<ObjectData, 'properties'>, value: Input): Input {
  const own = new Set(personFieldsOf(input).map(([name]) => name))
  return own.size === 0 ? value : (Object.fromEntries(Object.entries(value).filter(([name]) => !own.has(name))) as Input)
}

const NAMED = /\$\{\s*run\.person\.(id|name|email)\s*\}/g
/** What texts with references say of the person: `{ requester: "${run.person.email}" }`. Each once. */
export function personIn(value: unknown): RunPersonField[] {
  const found = new Set<RunPersonField>()
  const look = (one: unknown): void => {
    if (typeof one === 'string') for (const [, field] of one.matchAll(NAMED)) found.add(field as RunPersonField)
    else if (typeof one === 'object' && one !== null) Object.values(one).forEach(look)
  }
  look(value)
  return [...found]
}

/** What of the person has to be known before this action is done. Without it, the action is refused. */
export const personNeededBy = ({ call, key, limit, input }: Pick<Action, 'call' | 'key' | 'limit' | 'input'>): RunPersonField[] =>
  [...new Set([...personIn([call, key, limit]), ...personFieldsOf(input).flatMap(([name, of]) => (input.required?.includes(name) ? [of] : []))])]
