/** Whether a person has answered what a field asks for. */
import { isFields } from '../hints/json-schema.ts'
import type { FormField } from './form.ts'

/**
 * True when something is written and nothing that has to be there is missing inside of it. Whether it is also right is said by the check:
 * an amount "abc" is an answer, and a wrong one.
 */
export function isComplete({ value, ways, way, input }: FormField): boolean {
  if (value === undefined || value === '') return false
  if (ways.length > 0) {
    const now = ways.find(({ id }) => id === way)
    if (!now) return false
    // A word says it all, such as "stop" or null
    if (!isFields(now.blank) && !Array.isArray(now.blank) && now.blank !== '') return true
  }
  switch (input.kind) {
    case 'open': return false
    case 'group':
    case 'named': return input.fields.every((field) => (field.value === undefined ? !field.isRequired || field.isIdle === true : isComplete(field)))
    case 'list': return input.items.length >= (input.least ?? 0) && input.items.every(isComplete)
    case 'steps': return input.count > 0
    // The name of something that is not there
    case 'name': return input.of.length === 0 || input.names.some(({ name }) => name === value)
    default: return true
  }
}
