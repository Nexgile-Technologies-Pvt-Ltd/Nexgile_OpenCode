/**
 * DOR-4 (#2309): what a thread that was started from outside asks a person to approve, as a chat program shows it, and the answer that
 * somebody pressed there. platform-api's `cowork-chat` service asks for it and answers it; it has checked that the person may approve.
 *
 * Nobody approves what they cannot see whole, and a chat shows less than the app. So these are answered in the app only (`inApp`):
 * - what asks each time by itself, or needs an administrator, a review or a person at their own computer;
 * - a change of a file, whose lines only the app shows. The terminal shows them too (CLI-2, `edits`), when the ask has them all;
 * - what is too long for a chat, or holds something that looks like a secret;
 * - a merge, and whatever else no standing approval ever covers (`threadCommandNeverCovered`).
 */
import { z } from 'zod'
import { redactSecretsInText } from '../utils/redaction.ts'
import { writtenOut } from '../utils/written-out.ts'
import { threadAskLine, threadAskReason, askCoveredByAllowForThread, THREAD_ASK_ANSWERS } from './approvals.ts'
import type { ThreadAsk } from './types.ts'

export const OUTSIDE_ASKS_MAX = 10
/** Characters of a command, or of a call with what it is called with. */
export const OUTSIDE_ASK_MAX = 1_500
/** Characters of the lines of an edit. */
export const OUTSIDE_ASK_EDIT_MAX = 20_000
/** A line of an edit that is longer comes cut (`fileChangePreview`). */
const EDIT_LINE_MAX = 400
const REASON_MAX = 500
const TOOL_MAX = 200

export interface OutsideAsk {
  id: string
  /** `run`: a command. `use`: a tool of a connected source. */
  action: 'run' | 'edit' | 'use' | 'other'
  /** The whole command, or the tool with what it is called with. Of one for the app: a part of it, or only its tool. */
  what: string
  /** Why it is asked. */
  reason?: string
  /** All lines of an edit, for a door that shows them. `replaces`: the file has so many lines now, and none of them stays. */
  edit?: { lines: Array<{ kind: 'added' | 'removed' | 'same' | 'gap'; text: string }>; replaces?: number }
  inApp?: true
}

/**
 * `key`: the same for the same press. Whoever did not hear what became of it asks once more, and hears the same. `project`: `id` is that of a thread of this
 * workstream, which lives in a channel (AUT-8); without it, that of a thread that came from outside. `edits`: this door shows the lines of an edit (CLI-2).
 */
export const answerOutsideAskRequest = z.object({
  id: z.string().min(1).max(200), project: z.string().min(1).max(200).optional(), askId: z.string().min(1).max(300), answer: z.enum(THREAD_ASK_ANSWERS),
  key: z.string().min(1).max(100).optional(), edits: z.boolean().optional(),
})
export type AnswerOutsideAskRequest = z.infer<typeof answerOutsideAskRequest>
/** `over`: it was answered before, or the thread asks something else by now. `in_app`: it is not answered from outside. */
export type AnswerOutsideAskResult = { result: 'taken' | 'over' | 'in_app' }

const ACTIONS: Readonly<Record<string, OutsideAsk['action']>> = { bash: 'run', skill_commands: 'run', file_write: 'edit', mcp_mutation: 'use', api_mutation: 'use' }
const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`).toWellFormed()

/** What it would do, whole; null: a part of it is missing. */
function wholeOf(ask: ThreadAsk): string | null {
  const { whole } = threadAskLine(ask)
  if (ACTIONS[ask.kind] !== 'use') return whole
  const called = ask.arguments ?? []
  if (called.some((a) => a.more)) return null
  return [whole, ...called.map(({ name, value }) => `${name}: ${value}`)].join('\n')
}

/** The lines of an edit, all of them as they will stand in the file; undefined: a part is missing, or something in them looks like a secret. */
function editOf({ change }: ThreadAsk): OutsideAsk['edit'] {
  const lines = change?.lines.map((line) => ({ ...line, text: writtenOut(line.text) })) ?? []
  if (!change || change.more || lines.some(({ text }) => text.length > EDIT_LINE_MAX)) return undefined
  const all = lines.map(({ text }) => text).join('\n')
  if (all.length > OUTSIDE_ASK_EDIT_MAX || redactSecretsInText(all) !== all || all.toWellFormed() !== all) return undefined
  return { lines, ...(change.replaces ? { replaces: change.replaces } : {}) }
}

/** `isNever`: whether a command does what no standing approval covers, such as a merge. `edits`: the door shows the lines of an edit. */
export function outsideAsks(asks: readonly ThreadAsk[], isNever: (command: string) => boolean, { edits = false }: { edits?: boolean } = {}): OutsideAsk[] {
  return asks.slice(0, OUTSIDE_ASKS_MAX).map((ask) => {
    const action = ACTIONS[ask.kind] ?? 'other'
    const asked = wholeOf(ask)
    const whole = asked && writtenOut(asked)
    const reason = threadAskReason(ask)
    const edit = edits && action === 'edit' ? editOf(ask) : undefined
    const isShown =
      whole !== null && (action === 'run' || action === 'use' || !!edit) && askCoveredByAllowForThread(ask) && whole.length <= OUTSIDE_ASK_MAX && redactSecretsInText(whole) === whole
      && (action === 'run' ? !isNever(asked!) : action === 'edit' || !/merge/i.test(ask.tool))
    return {
      id: ask.id,
      action,
      what: isShown ? whole.toWellFormed() : cut(redactSecretsInText(writtenOut(threadAskLine(ask).detail)), TOOL_MAX),
      ...(reason ? { reason: cut(redactSecretsInText(writtenOut(reason)), REASON_MAX) } : {}),
      ...(isShown ? (edit ? { edit } : {}) : { inApp: true as const }),
    }
  })
}
