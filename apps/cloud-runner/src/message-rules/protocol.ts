/** What the runner and the thread that looks at its texts (`worker.ts`) say to each other (CTL-13). */
import type { CheckedText, Found, RuleHere } from '@nexgile/agent-runtime/content-checks/messages'
import type { MessagePlace } from '@nexgile/platform-client'

export type { RuleHere }

/** The rules that count for some work, once for each list: `key` names it from then on. */
export interface RulesList {
  key: string
  rules: readonly RuleHere[]
  exceptions: readonly string[]
}

export interface TextsToCheck {
  texts: readonly string[]
  /** Written or attached by a person: every rule counts. Otherwise those that cost a call do only where they say so. */
  isGiven: boolean
  /** Which of the texts a command or a search printed: the parts of files that a rule names are left out of them. */
  isPrinted?: readonly boolean[]
  /** Only what a program finds: no model is asked, and no service. */
  isByProgram?: boolean
  /** Signs of an excerpt for each find; 0 for none. */
  excerpt: number
  /** What a person let through (`CheckedHere.asked`). */
  through: readonly string[]
  /** Where they stand and in whose work, for a service that has rules of its own. */
  from?: AskedFrom
}
export interface AskedFrom {
  place: MessagePlace
  person: string | null
}

/** A find, without the value: `ids` names each thing that was found, by a digest that only this workspace can make. */
export type FoundHere = Omit<Found, 'keys'> & { ids: string[] }
export interface CheckedHere extends Omit<CheckedText, 'text' | 'found' | 'passed'> {
  /** Null: the text goes on as it is. */
  text: string | null
  found: FoundHere[]
}

export type Ask =
  | { do: 'start'; secret: string }
  | { do: 'rules'; list: RulesList }
  | { do: 'forget'; key: string }
  | { id: number; do: 'check'; rules: string; what: TextsToCheck }
  | { id: number; do: 'file'; rules: string; path: string }
  | { id: number; do: 'signs'; text: string }
  | { id: number; do: 'put_back'; text: string; holder: string }
  | { do: 'stop'; id: number }
  | { do: 'said'; call: number; value: unknown }

/** What the thread asks for on its way: it has no address of a model or a service, and no token. */
export type Call = { kind: 'subjects'; rules: string[]; text: string } | { kind: 'service'; rule: string; text: string }
export type Answer = { id: number; value: unknown } | { id: number; error: string } | { of: number; call: number; asks: Call }

export interface FileRule {
  id: string
  name: string
  then: 'note' | 'hide' | 'ask' | 'refuse'
}
