/**
 * Who hears that an agent, or a person here, was kept from something (LST-3): by what the person may not do (CTL-3), or by a set of rules (CTL-6).
 *
 * The chat, or whoever pressed the button, gets the sentence that says so. The program that runs a workspace listens here and tells the administrators, who
 * read it in the audit log: which kind of rule it was and for whom, never a command or a text. On the desktop nobody listens.
 *
 * Only what is refused is told. A rule that makes something wait (`threadsAtOnce`), asks a person first (`approvals`) or takes something away before the work
 * begins (`mode`, `secrets`, `size`) refuses nothing. Browser-safe.
 */
import type { RefusedByRight, RefusedByRules } from '@nexgile/platform-client'

export type RefusedWork = ({ by: 'right'; what: RefusedByRight } | { by: 'rules'; what: RefusedByRules }) & {
  /** The chat or thread that it was for. */
  sessionId?: string | undefined
  /** Where the work comes from, for what has no chat: `person:<id>` names whoever wanted it. */
  from?: readonly string[] | undefined
  /** The address that was asked for, without anything behind its host. */
  host?: string | undefined
  /** Somebody typed it at a terminal of the chat, and no agent did it. */
  isTyped?: boolean | undefined
}

let listener: ((refused: RefusedWork) => void) | null = null

/** The cloud runner sets it once; null takes it away (tests). */
export function onRefusedWork(next: typeof listener): void {
  listener = next
}

/** What is refused stays refused, whatever becomes of the news about it. */
export function noteRefusedWork(refused: RefusedWork): void {
  try {
    listener?.(refused)
  } catch {
    // whoever listens writes a log of its own
  }
}
