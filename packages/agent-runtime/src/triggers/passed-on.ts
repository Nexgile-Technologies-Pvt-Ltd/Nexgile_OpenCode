/**
 * Headers of the request that starts a run, for the systems that the run calls, such as the tenant of the caller. The settings of a connection
 * name them (`pass_on`). Nothing else of the request is looked at, and what is no header never becomes one.
 */
import { type ContentChecks, isHeaderValue } from '../contracts/index.ts'

/** What a request has as headers: `Headers`, or a `Map` with names in small letters. */
export interface HeadersOfStart {
  get(name: string): string | null | undefined
}
/** By names in small letters. */
export type PassedOn = Readonly<Record<string, string>>
export interface WrongHeader {
  name: string
  message: string
}

/** A server has a limit for all of them together, mostly 8 or 16 KB, and there are at most 20 for each connection. */
export const LONGEST_PASSED_ON = 1_000

/** Those of `names` that the request has, or the first one that no system can get. Its value is never repeated. */
export function headersOfStart(names: readonly string[], headers: HeadersOfStart | undefined): { passOn: PassedOn } | { wrong: WrongHeader } {
  const passOn: Record<string, string> = {}
  for (const name of new Set(names.map((one) => one.toLowerCase()))) {
    const value = headers?.get(name)
    // an empty one says as much as none
    if (value === undefined || value === null || value === '') continue
    if (value.length > LONGEST_PASSED_ON) return { wrong: { name, message: `The header "${name}" has more than ${LONGEST_PASSED_ON} characters.` } }
    if (!isHeaderValue(value)) return { wrong: { name, message: `The header "${name}" has a sign in it that no header can hold, such as a line break. Only letters without accents, digits, usual signs and spaces between them go through.` } }
    passOn[name] = value
  }
  return { passOn }
}

export const isEmpty = (passOn: PassedOn): boolean => Object.keys(passOn).length === 0

/**
 * What the area hides goes to no system in a header: there a sign would stand in its place, and the system would take it for the value. Null:
 * nothing is hidden.
 */
export async function hiddenHeader(content: Pick<ContentChecks, 'check'>, at: { areaId: string; caseId: string }, passOn: PassedOn): Promise<WrongHeader | null> {
  for (const [name, value] of Object.entries(passOn)) {
    const answer = await content.check({ ...at, place: 'input', value, onlyHere: true })
    if (answer.verdict === 'refuse' || answer.value !== value) return { name, message: `The header "${name}" holds something that the rules of this area hide or refuse, so it goes to no system.` }
  }
  return null
}
