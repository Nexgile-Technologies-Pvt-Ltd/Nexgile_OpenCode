/**
 * Signatures on the pages (SGN-11, docs/specs/signatures.md), as data: the meanings a policy offers while they are edited,
 * the sign-in of a signature and the way back, and the sentences of a check. No React here.
 */
import { SIGNATURE_RULE_LIMITS, type DocumentSignature, type SignatureCheck, type SignatureRule, type SignInWay, type SigningRequest } from '@nexgile/platform-client'
import { browserTimeZone } from '../../format'
import { signingIdOf } from '../paths'

type Translate = (key: string, values?: Record<string, string | number>) => string

// ---- what a policy asks for ----

/** The meanings that a policy starts with, in the language of whoever sets it up. */
const FIRST_MEANINGS = ['specs.signatures.policy.author', 'specs.signatures.policy.reviewer', 'specs.signatures.policy.approver', 'specs.signatures.policy.responsible'] as const
export const firstMeanings = (t: Translate): string => FIRST_MEANINGS.map((key) => t(key)).join('\n')

/**
 * What the field holds when **Approvals are signed** is ticked: the meanings that stood there before the box was unticked in
 * this dialog, so that a slip of the mouse does not cost what somebody wrote, and the standard ones where there were none.
 */
export const meaningsAgain = (last: string | null, t: Translate): string => (last !== null && meaningsOf(last).length > 0 ? last : firstMeanings(t))

/** The meanings of a text with one in each line. */
export const meaningsOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

export type MeaningsFault = 'none' | 'tooMany' | 'tooLong' | 'twice'

/** What the server would not take of these lines; null when it takes them. */
export function meaningsFault(text: string): MeaningsFault | null {
  const meanings = meaningsOf(text)
  if (meanings.length === 0) return 'none'
  if (meanings.length > SIGNATURE_RULE_LIMITS.meanings) return 'tooMany'
  if (meanings.some((m) => m.length > SIGNATURE_RULE_LIMITS.meaningChars)) return 'tooLong'
  return new Set(meanings.map((m) => m.toLowerCase())).size < meanings.length ? 'twice' : null
}

export const sameRule = (a: SignatureRule | undefined, b: SignatureRule | undefined): boolean => a === b || (a !== undefined && b !== undefined && a.meanings.length === b.meanings.length && a.meanings.every((m, i) => m === b.meanings[i]))

// ---- signing ----

/** What a request for a signature says beside the approval: the meaning, the person's time zone, and this page. */
export function signingBody(meaning: string, at: Pick<Location, 'pathname' | 'search'>): { meaning: string; timeZone: string; returnTo: string } {
  return { meaning, timeZone: browserTimeZone() ?? 'UTC', returnTo: withoutSigning(at) }
}

/** The page without the signature that its address asks for. */
export function withoutSigning({ pathname, search }: Pick<Location, 'pathname' | 'search'>): string {
  const query = new URLSearchParams(search)
  query.delete('sign')
  const rest = query.toString()
  return rest ? `${pathname}?${rest}` : pathname
}

export { signingIdOf }

/** Goes to the sign-in. `back`: the browser shows this page as it was left, with its Back button. */
export function leaveToSignIn(request: Pick<SigningRequest, 'signInUrl'>, back: () => void): void {
  window.addEventListener('pageshow', back, { once: true })
  window.location.assign(request.signInUrl)
}

/** What somebody is told of a request that they cannot sign now. */
export const STATE_KEYS: Readonly<Record<Exclude<SigningRequest['state'], 'ready'>, string>> = {
  sign_in: 'specs.signatures.sign.signIn',
  old_sign_in: 'specs.signatures.sign.oldSignIn',
  signed: 'specs.signatures.sign.signed',
  ended: 'specs.signatures.sign.ended',
}
/** The refusals of signing that say where the request stands: it is read again then. */
export const isState = (reason: string | undefined): boolean => reason !== undefined && Object.hasOwn(STATE_KEYS, reason)

// ---- a signature ----

/** `2026-12-23 20:56:12 +05:30 (Asia/Kolkata)`: written as in every file, on the clock of who signed. */
export const printedMoment = (s: { signedLocal: string; timeZone: string }): string => `${s.signedLocal.slice(0, 10)} ${s.signedLocal.slice(11, 19)} ${s.signedLocal.slice(19)} (${s.timeZone})`

export const WAY_KEYS: Readonly<Record<SignInWay, string>> = {
  account: 'specs.signatures.way.account',
  email_code: 'specs.signatures.way.emailCode',
  single_sign_on: 'specs.signatures.way.singleSignOn',
}

/** Who signed, as it is printed: a guest with their mail domain, a deputy with whom they signed for. */
export function signerWords(s: Pick<DocumentSignature, 'printedName' | 'guest' | 'signedFor'>, t: Translate): string {
  const name = s.guest ? t('specs.guests.nameWithMark', { name: s.printedName, domain: s.guest.domain }) : s.printedName
  return s.signedFor ? t('specs.deputies.nameFor', { name, person: s.signedFor }) : name
}

export interface CheckLine {
  key: string
  values?: Record<string, string | number>
}

/** What a check found, in sentences: that all fits, or each thing that does not. */
export function checkLines(check: SignatureCheck): CheckLine[] {
  const { text, others, record } = check
  if (check.fits) return [{ key: 'specs.signatures.check.fits', values: { revision: text.revision } }]
  const lines: CheckLine[] = []
  if (text.found === null) lines.push({ key: 'specs.signatures.check.textGone', values: { revision: text.revision } })
  else if (text.found !== text.signed) lines.push({ key: 'specs.signatures.check.textChanged', values: { revision: text.revision, found: text.found } })
  else lines.push({ key: 'specs.signatures.check.textFits', values: { revision: text.revision } })
  if (others !== undefined) lines.push({ key: 'specs.signatures.check.others', values: { count: others } })
  if (record !== 'intact') lines.push({ key: record === 'changed' ? 'specs.signatures.check.recordChanged' : 'specs.signatures.check.recordUnknown' })
  return lines
}
