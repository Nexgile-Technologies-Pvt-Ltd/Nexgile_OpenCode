/**
 * Personal data in texts that come whole, with a request (DSI-6 step 6): a knowledge note, a comment, a question to the
 * agent. They are looked at before anything is stored, in this process: at most a few hundred kilobytes, a few
 * milliseconds.
 *
 * - `checkText`: a note. A kind the policy asks about answers 422 `personal_data_found` with the kinds and counts, so
 *   that the person hides the values or says why they stay; a note the chat's agent wrote gets them hidden when a person
 *   accepts it.
 * - `enforceText`: comments and questions. The browser shows a hint before they are sent; here only what the policy
 *   refuses is refused and what it masks is masked.
 * - `refuse` cannot be passed in either.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonalDataPolicy } from '@nexgile/platform-client'
import { findPersonalData, maskPersonalData, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { ApiError } from '../../http/errors.ts'
import { countsOf, judgePersonalData, lookedFor, personalDataOn, personalDataPolicy, type PersonalDataDecision } from './policy.ts'
import { checkReason, type StoredState } from './store.ts'

export interface CheckedText {
  text: string
  state: StoredState | null
  found: PersonalDataFinding[]
  decision: PersonalDataDecision | null
}

const only = (found: readonly PersonalDataFinding[], kinds: readonly PersonalDataKind[]) => countsOf(found.filter((f) => kinds.includes(f.kind)))

/** What to do with a kind the policy asks about: keep it for a person's reason, hide it, or (neither) ask. */
export interface AskedText {
  /** False for a script's API token: nobody is there to ask, so what the policy asks about is refused, reason or not. */
  person?: boolean
  keep?: string | null
  hide?: boolean
}

/** The text as it may be stored. */
export function judgeText(rules: PersonalDataPolicy, text: string, asked: AskedText = {}): CheckedText {
  const person = asked.person ?? true
  const keep = person ? (asked.keep ?? null) : null
  if (keep !== null) checkReason(keep)
  const policy = asked.hide ? (Object.fromEntries(Object.entries(rules).map(([kind, rule]) => [kind, rule === 'ask' ? 'mask' : rule])) as PersonalDataPolicy) : rules
  const found = lookedFor(policy, findPersonalData(text))
  const kept = found.map((f) => f.kind).filter((k) => policy[k] === 'ask')
  const decision = keep !== null && kept.length > 0 ? { hide: [], leaveOut: [], kept, reason: keep } : null
  const verdict = judgePersonalData(policy, found, { person, decision })
  switch (verdict.do) {
    case 'refuse':
      throw new ApiError('personal_data_refused', undefined, { details: { found: only(found, verdict.kinds) } })
    case 'hold':
      throw new ApiError('personal_data_found', undefined, { details: { found: countsOf(found) } })
    case 'hide':
      return { text: maskPersonalData(text, { kinds: verdict.hide }).text, state: decision ? 'kept' : 'hidden', found, decision }
    case 'store':
      return { text, state: decision ? 'kept' : 'clear', found, decision }
  }
}

/** A note's text before it is stored. */
export async function checkText(tx: OrgTx, text: string, asked: AskedText = {}): Promise<CheckedText> {
  if (!personalDataOn(tx.orgId)) return { text, state: null, found: [], decision: null }
  return judgeText(await personalDataPolicy(tx), text, asked)
}

/** A comment or a question before it is stored: the text, with what the policy masks hidden (at most `max` characters). */
export async function enforceText(tx: OrgTx, text: string, max: number): Promise<string> {
  const found = findPersonalData(text)
  if (found.length === 0 || !personalDataOn(tx.orgId)) return text
  const policy = await personalDataPolicy(tx)
  const refused = found.map((f) => f.kind).filter((k) => policy[k] === 'refuse')
  if (refused.length > 0) throw new ApiError('personal_data_refused', undefined, { details: { found: only(found, refused) } })
  const mask = found.map((f) => f.kind).filter((k) => policy[k] === 'mask')
  if (mask.length === 0) return text
  const masked = maskPersonalData(text, { kinds: mask }).text
  // the markers can be longer than the values; a text that was at its limit is not cut behind the person's back
  if (Array.from(masked).length > max) throw new ApiError('personal_data_refused', undefined, { details: { found: only(found, mask) } })
  return masked
}
