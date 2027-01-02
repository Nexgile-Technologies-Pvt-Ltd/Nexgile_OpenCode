/**
 * Who must not decide (`never_by`, docs/agents/approvals.md#when-it-is-about-somebody-of-your-own): an expense report of the head of finance does not wait for the head of
 * finance. The data say who that is, by their email address. When they do not, nobody is asked: a request that waits for the one it is about looks like any other one.
 */
import { isAddressOfPerson } from '@nexgile/agent-spec/schema'
import { signsIn } from '../content-checks/signs.ts'
import type { Json, RunScope } from '../contracts/index.ts'
import type { PeopleDeps } from './deps.ts'
import { keyOfAddress } from './who.ts'

/** One thing can be for many people, such as a journey of a whole team. */
const MOST = 1000

/** An area can hide addresses, and then a sign stands in place of one. Whether it is one of an address is known where it is put back (`trueAddresses`): a rule of the area can have hidden it. */
const isHidden = (text: string): boolean => {
  const [sign, ...more] = signsIn(text)
  return sign !== undefined && more.length === 0 && sign.start === 0 && sign.end === text.length
}

/** The addresses in what the fields of `never_by` hold. `says`: why nobody can tell who it is, without the value, which can be anything. */
export function addressesOfNever(fields: ReadonlyArray<{ template: string; value: Json | undefined }>): { addresses: string[] } | { says: string } {
  const addresses: string[] = []
  for (const { template, value } of fields) {
    const given = Array.isArray(value) ? value : [value ?? null]
    const why = given.length === 0 ? 'is an empty list'
      : given.some((one) => one === null || (typeof one === 'string' && one.trim() === '')) ? (Array.isArray(value) ? 'has a place without an address' : 'is empty')
      : given.some((one) => typeof one !== 'string' || !(isAddressOfPerson(one.trim()) || isHidden(one.trim()))) ? 'is no email address'
      : null
    if (why !== null) return { says: `Somebody must not decide about this, and nobody can tell who: ${template} ${why}. So nobody was asked. Give the email address of this person, or a list of them.` }
    addresses.push(...given.map((one) => (one as string).trim()))
  }
  const all = [...new Set(addresses)]
  return all.length > MOST ? { says: `At most ${MOST} people can be kept out of one decision, and here are ${all.length}.` } : { addresses: all }
}

/** Each value of an input that is an email address, and nothing beside it. Not there: it has none. */
export function namedIn(input: Json): { named?: string[] } {
  const found = new Set<string>()
  const look = (value: Json | undefined): void => {
    if (found.size >= MOST) return
    if (typeof value === 'string') {
      if (isAddressOfPerson(value.trim())) found.add(keyOfAddress(value))
    } else if (typeof value === 'object' && value !== null) Object.values(value).forEach(look)
  }
  look(input)
  return found.size === 0 ? {} : { named: [...found] }
}

/** Whether the address of this person stands in the input. */
export const isNamedIn = ({ named = [] }: { named?: readonly string[] }, { email }: { email: string | null }): boolean => email !== null && named.includes(keyOfAddress(email))

/** The true addresses of `people.never`. Rejects when one of them cannot be read any more: then nobody would be kept out. Ask this outside of a transaction. */
export async function trueAddresses(deps: Pick<PeopleDeps, 'content'>, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, never: readonly string[] = []): Promise<string[]> {
  if (!never.some((one) => signsIn(one).length > 0)) return [...never]
  const back = await deps.content.reveal?.({ areaId, caseId, value: [...never] })
  const all = (back?.value ?? never) as string[]
  if (!all.every(isAddressOfPerson)) throw new Error('an address of who must not decide cannot be read any more')
  return all
}
