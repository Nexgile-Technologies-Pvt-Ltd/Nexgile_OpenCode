/** What is hidden in a case is opened for a look of a program, and nobody gets to see it: whoever is told something of it reads the signs again. */
import { addressesInText, textsAt } from '@nexgile/agent-spec/mail-addresses'
import { type ContentChecks, type Json, KINDS_FOR_WORK, type RunScope } from '../contracts/index.ts'
import { signsIn } from './signs.ts'

type Reveals = Pick<ContentChecks, 'reveal'>
type OfCase = Pick<RunScope, 'areaId' | 'caseId'>

/** With the true values. What cannot be opened any more stays as it is. */
export async function openedIn<T extends Json>(content: Reveals, { areaId, caseId }: OfCase, value: T): Promise<T> {
  return textsAt(value).some(({ text }) => signsIn(text).length > 0) ? ((await content.reveal({ areaId, caseId, value: value as Json, kinds: KINDS_FOR_WORK })).value as T) : value
}

/** The sign of each address that these values hide. */
export async function signsOfAddresses(content: Reveals, scope: OfCase, values: readonly Json[]): Promise<ReadonlyMap<string, string>> {
  const signs = [...new Set(textsAt(values).flatMap(({ text }) => signsIn(text).map(({ sign }) => sign)))]
  const opened = signs.length === 0 ? [] : await openedIn(content, scope, signs)
  return new Map(signs.flatMap((sign, at) => addressesInText(String(opened[at])).map((address) => [address, sign] as const)))
}
