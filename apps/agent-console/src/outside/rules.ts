/** What an area allows with people outside the company, as its page changes it. */
import { ApiError, type Answer } from '../api/client.ts'
import type { Shown } from '../state/console.tsx'

export type Rules = Answer<'outside_rules.get'>
export type Domain = Rules['domains'][number]
export type Kind = NonNullable<Rules['kinds']>['kinds'][number]
export const KINDS: readonly Kind[] = ['amount', 'person', 'text']

export interface RulesPart {
  area: string
  rules: Rules
  known: Shown<Rules>
  mayChange: boolean
}

/** `changed`: somebody else was faster, nothing was written, and the page shows what holds now. The other two: something is not filled in. */
export const refusal = (reason: 'changed' | 'no_domain' | 'no_package'): ApiError => new ApiError(reason === 'changed' ? 409 : 400, reason === 'changed' ? 'conflict' : 'bad_request', 'Nothing was changed.', [], null, reason)

/** For a dialog, which stays open with what was written when nothing was done. */
export async function done(answer: Promise<{ outcome: 'done' | 'same' | 'changed' }>): Promise<void> {
  if ((await answer).outcome === 'changed') throw refusal('changed')
}
