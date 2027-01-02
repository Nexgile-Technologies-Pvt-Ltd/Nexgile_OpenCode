/** Whether a person has to say yes before a change, by what the description of the action says in `asks_first`. */
import { addressesAt } from '@nexgile/agent-spec/mail-addresses'
import type { ActionDescription, AsksFirst } from '../schema/index.ts'

type When = NonNullable<NonNullable<ActionDescription['asks_first']>[number]['when']>

const isGiven = (value: unknown): boolean => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)
const addressesOf = (names: readonly string[], input: Readonly<Record<string, unknown>>): string[] =>
  [...new Set(names.flatMap((name) => (Object.hasOwn(input, name) ? addressesAt(input[name]) : [])).map(({ address }) => address))]

function isMet(when: When, input: Readonly<Record<string, unknown>>): boolean {
  if ('see_each_other' in when) return addressesOf(when.see_each_other, input).length > 1
  const value = Object.hasOwn(input, when.field) ? input[when.field] : undefined
  if ('given' in when) return isGiven(value) === when.given
  if ('is' in when) return (when.is as readonly unknown[]).includes(value)
  return Array.isArray(value) ? value.length > when.more_than : isGiven(value) && !(Number(value) <= when.more_than)
}

/** Why a person is asked before this call, each reason once. `input`: by the names of the action, in our words. Empty: the system wants nobody asked. */
export const asksFirstOf = ({ asks_first: asks = [] }: Pick<ActionDescription, 'asks_first'>, input: Readonly<Record<string, unknown>>): AsksFirst[] =>
  [...new Set(asks.filter(({ when }) => when === undefined || isMet(when, input)).map(({ because }) => because))]

/** The addresses that everybody reads who gets this, in small letters. Who of them know each other, or belong to the company itself, this does not know. */
export const seeEachOther = ({ asks_first: asks = [] }: Pick<ActionDescription, 'asks_first'>, input: Readonly<Record<string, unknown>>): string[] =>
  [...new Set(asks.flatMap(({ when }) => (when !== undefined && 'see_each_other' in when ? addressesOf(when.see_each_other, input) : [])))]

/** The addresses of those who get something, in small letters. Where an area can say to which domains it goes, there stands who gets it. Null: the system has no such field. */
export function whoGetsIt({ bounds = {} }: Pick<ActionDescription, 'bounds'>, input: Readonly<Record<string, unknown>>): string[] | null {
  const names = Object.entries(bounds).flatMap(([name, { of }]) => (of === 'mail_domains' ? [name] : []))
  return names.length === 0 ? null : addressesOf(names, input)
}
