/** Whether a person has answered what a field asks for, and what the choice of a form has answered already. */
import type { FormField } from './form.ts'

/** The form that was chosen says it all, such as "stop" or nothing at all. In every other form something has to be filled in. */
export function isWord({ ways, way }: Pick<FormField, 'ways' | 'way'>): boolean {
  const blank = ways.find(({ id }) => id === way)?.blank
  return blank !== undefined && blank !== '' && (blank === null || typeof blank !== 'object')
}

/**
 * The one word on which a group rests, such as `kind: schedule`: it was chosen with the form of the group, or there is no other one. A word
 * that can also be left out, such as `sent_as: number`, is a decision, and somebody may want to take it back. In a `group` that is not
 * there yet, the word comes with the first field that a person fills in (`setField`).
 */
export const isSettled = ({ input, value, isMark, isRequired, ways }: FormField, group?: FormField): boolean =>
  ways.length === 0 && input.kind === 'choice' && input.options.length === 1 && (isMark === true || (isRequired && (value === input.options[0] || (value === undefined && group !== undefined && group.value === undefined))))

/**
 * True when something is written and nothing that has to be there is missing inside of it. Whether it is also right is said by the check:
 * an amount "abc" is an answer, and a wrong one.
 */
export function isComplete({ value, ways, way, input }: FormField): boolean {
  if (value === undefined || value === '') return false
  if (ways.length > 0 && way === undefined) return false
  if (isWord({ ways, way })) return true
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
