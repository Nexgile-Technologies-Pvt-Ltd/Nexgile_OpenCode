/**
 * What the last check of a connection keeps beside its report (RDY-3): whose account it was, what somebody has named for it, and what it has made over there and
 * not taken away yet. Names and addresses of an account are in it, so it is encrypted. The report has none of it.
 */
import type { CheckReport, LeftBehind, Made } from '@nexgile/agent-connectors/proof'
import type { RuntimeKeys } from '../record/index.ts'
import { openSecret, sealSecret, type SealedSecret } from '../secrets/index.ts'
import type { ConnectionCheckRow } from '../store/index.ts'

export interface AccountOfCheck {
  id: string
  name: string
}
/** What one check has made. Each has a number of its own, and all that it makes is called so. */
export interface MadeByOne {
  number: number
  account: AccountOfCheck
  /** Whose account it is, where each person has one of their own. */
  forPerson: string | null
  made: Made[]
}
/** Something that nobody has taken away, and in which account it lies. */
export interface Left extends LeftBehind {
  account: string
}
export interface KeptOfCheck {
  account: AccountOfCheck
  /** How it signed in. */
  way: string
  /** It was a made-up copy, and no real account. */
  isMadeUp: boolean
  given: Readonly<Record<string, string>>
  /** The oldest first. */
  made: MadeByOne[]
  /** For whoever looks at the page, when the last one is over. */
  left: Left[]
}

export const sealKept = (keys: RuntimeKeys, areaId: string, connection: string, kept: KeptOfCheck): SealedSecret => sealSecret(keys, ['connection_check', areaId, connection], JSON.stringify(kept))
export const openKept = (keys: RuntimeKeys, areaId: string, row: Pick<ConnectionCheckRow, 'connection' | 'ciphertext' | 'keyId'>): KeptOfCheck => JSON.parse(openSecret(keys, ['connection_check', areaId, row.connection], row)) as KeptOfCheck

/** What is known while it goes on, and after it. It names actions, codes and times, and nothing of the account. */
export interface CheckNow extends Omit<CheckReport, 'left'> {
  /** It stands in the name of everything that this check makes. */
  number: number
  /** The action that is tried now. */
  doing: string | null
  /** Why nothing happens at the moment. */
  waits: 'busy' | 'away' | 'late' | null
}

/** Why a check has ended before its time, or never began. */
export const ENDS = {
  asked: 'stopped',
  stop: 'stopped',
  no_role: 'stopped',
  not_for_tests: 'stopped',
  changed: 'stopped',
  gone: 'failed',
  sign_in: 'failed',
  away: 'failed',
  other_account: 'failed',
  tries: 'failed',
  key_lost: 'failed',
} as const
export type WhyEnded = keyof typeof ENDS
/** How it stands when everything that it could take away is gone. */
export const endOf = (why: string | null): 'done' | 'stopped' | 'failed' => (why === null ? 'done' : (ENDS[why as WhyEnded] ?? 'failed'))

/** What somebody has to do over there in the middle of a check, because nothing else can. */
export interface Question {
  number: number
  words: { en: string; de: string }
  link: string | null
  /** They do it now, and the check looks for it. */
  isAgreed: boolean
}
