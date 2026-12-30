/** Whether a person has to say yes before a change, by what the description of the action says in `asks_first`. */
import type { ActionDescription, AsksFirst } from '../schema/index.ts'

type When = NonNullable<NonNullable<ActionDescription['asks_first']>[number]['when']>

const isGiven = (value: unknown): boolean => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)
function isMet(when: When, input: Readonly<Record<string, unknown>>): boolean {
  const value = Object.hasOwn(input, when.field) ? input[when.field] : undefined
  if ('given' in when) return isGiven(value) === when.given
  if ('is' in when) return (when.is as readonly unknown[]).includes(value)
  return Array.isArray(value) ? value.length > when.more_than : isGiven(value) && !(Number(value) <= when.more_than)
}

/** Why a person is asked before this call, each reason once. `input`: by the names of the action, in our words. Empty: the system wants nobody asked. */
export const asksFirstOf = ({ asks_first: asks = [] }: Pick<ActionDescription, 'asks_first'>, input: Readonly<Record<string, unknown>>): AsksFirst[] =>
  [...new Set(asks.filter(({ when }) => when === undefined || isMet(when, input)).map(({ because }) => because))]
