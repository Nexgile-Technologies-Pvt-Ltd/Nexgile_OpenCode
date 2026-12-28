/** One field of a file. What stands beside it stays as it is, also what this version does not know. */
import { schemasAt } from '../hints/json-schema.ts'
import type { PartName } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'
import type { StepPath } from '../schema/workflows.ts'
import { EditError } from './problem.ts'
import { at, isFields, type Fields } from './raw.ts'

const nothingIn = (value: unknown): boolean => (Array.isArray(value) ? value.length === 0 : isFields(value) && Object.values(value).every((one) => one === undefined))

/** Whether the format needs a field at this place. What it does not know, it does not need. */
const isRequired = (part: PartName, value: unknown, path: StepPath): boolean => schemasAt(part, value, path.slice(0, -1)).some(({ required }) => required?.includes(String(path.at(-1))) === true)

/** The words that a new group cannot be without and that nobody can choose: `type: object` of an input. */
function settledIn(part: PartName, value: unknown, path: StepPath): Fields {
  const forms = schemasAt(part, value, path)
  if (forms.length !== 1) return {}
  const { properties = {}, required = [] } = forms[0]!
  return Object.fromEntries(required.flatMap((name) => (properties[name]?.const === undefined ? [] : [[name, properties[name].const]])))
}

/** A group with such words alone, which needs more than them: it was made for a field that is gone. */
function saysNothing(part: PartName, value: unknown, path: StepPath): boolean {
  const [group, words] = [at(value, path), settledIn(part, value, path)]
  const isBare = isFields(group) && Object.keys(words).length > 0 && Object.entries(group).every(([name, one]) => one === undefined || words[name] === one)
  return nothingIn(group) || (isBare && schemasAt(part, value, path)[0]!.required!.some((name) => !Object.hasOwn(words, name)))
}

/**
 * Sets one field, or takes it away when `value` is undefined. The groups on the way are made when they are not there. A group or a list that
 * has nothing left goes too, when the format does not need it: `retry: {}` says nothing.
 */
export function setField(part: PartName, value: Fields, path: StepPath, next: Json | undefined): void {
  if (path.length === 0) throw new EditError('not_there', 'Say which field.')
  let holder: Fields | unknown[] = value
  for (const [index, name] of path.slice(0, -1).entries()) {
    let inside: unknown = at(holder, [name])
    if (typeof inside !== 'object' || inside === null) {
      // Taking away what is not there changes nothing
      if (next === undefined) return
      inside = typeof path[index + 1] === 'number' ? [] : settledIn(part, value, path.slice(0, index + 1))
      put(holder, name, inside)
    }
    holder = inside as Fields | unknown[]
  }
  const last = path.at(-1)!
  if (next !== undefined) return put(holder, last, next)
  if (Array.isArray(holder)) {
    if (typeof last === 'number' && last < holder.length) holder.splice(last, 1)
  } else delete holder[last]
  for (let end = path.length - 1; end > 0; end--) {
    const above = path.slice(0, end)
    const name = above.at(-1)!
    if (typeof name === 'number' || !saysNothing(part, value, above) || isRequired(part, value, above)) return
    delete (at(value, above.slice(0, -1)) as Fields)[name]
  }
}

function put(holder: Fields | unknown[], name: string | number, value: unknown): void {
  if (Array.isArray(holder)) {
    if (typeof name !== 'number' || name < 0 || name > holder.length) throw new EditError('not_there', 'This entry of the list is not there any more.')
    holder[name] = value
  } else holder[name] = value
}
