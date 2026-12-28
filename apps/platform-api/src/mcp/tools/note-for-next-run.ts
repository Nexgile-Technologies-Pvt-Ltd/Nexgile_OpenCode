/**
 * LRN-3: `note_for_next_run`, how the project agent keeps what the next run of an automation has to know
 * (docs/specs/automations.md#notes, automations/notes.ts).
 *
 * - In a run: the changes are held with it and applied when it ends well. All of them are held or none.
 * - In the chat of a run that a person goes on with ("that is not a problem"): applied at once, for a person who may change the
 *   automation; the note names the run whose chat it is.
 *
 * Any other answer does not list it, and neither does a Test or an automation that keeps no notes (mcp/agent-turn.ts). What it
 * writes changes nothing of the project and gives no right: it is only read, by people on the automation's page and by the next run.
 * Refused: words that look like a credential (`secret_found`), an e-mail address (people are named as the project shows them), a
 * note that is not there, and a page that would be longer than it may be (`limit_reached`, with what to do).
 */
import { AUTOMATION_LIMITS } from '@nexgile/platform-client'
import { automationActionsOn } from '../../automations/authz.ts'
import { holdsAddress, noteText } from '../../automations/note-rules.ts'
import { holdRunNotes, type AskedNoteChange, type HeldNotes } from '../../automations/notes.ts'
import { auditNotes, personActor } from '../../automations/service.ts'
import { lockRun, readAutomation, readRun } from '../../automations/store.ts'
import { secretInTyped } from '../../knowledge/hide-secrets.ts'
import { isLetThrough, NO_NOTES } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { inOrg } from './lookup.ts'
import { turnPlace } from './propose.ts'

/** A changed note's words, checked: one line, no credential, nobody's address. */
function checked(text: string, at: number): string {
  const secret = secretInTyped(text)
  if (secret) throw new McpToolFailure('secret_found', `changes[${at}].text looks like it holds a credential, so nothing was noted: write where it is kept instead.`, { rule: secret.rule })
  if (holdsAddress(text)) throw new McpToolFailure('invalid_input', `changes[${at}].text holds an e-mail address, so nothing was noted: name people as the project shows them, by their name alone.`)
  return noteText(text)
}

function refused(held: Exclude<HeldNotes, { kind: 'held' }>): McpToolFailure {
  const { notesChars: max, notes, noteChangesPerRun } = AUTOMATION_LIMITS
  switch (held.kind) {
    case 'off':
      return new McpToolFailure('forbidden', NO_NOTES)
    case 'unknown':
      return new McpToolFailure('not_found', `There is no note ${held.note} (any more), so nothing was noted. The numbers are in the notes at the start of this conversation; a note you added in this run has none yet.`)
    case 'too_long':
      return new McpToolFailure('limit_reached', `There would be ${held.notes} notes with ${held.chars} characters, and there may be ${notes} with ${max}, so nothing was noted. Say other notes shorter or remove what is not needed any more, in the same call.`, { limit: 'automation_notes', max, chars: held.chars })
    case 'too_many':
      return new McpToolFailure('limit_reached', `One run changes at most ${noteChangesPerRun} notes, so nothing more was noted.`, { limit: 'automation_note_changes', max: noteChangesPerRun })
  }
}

export const noteForNextRunTool = defineSpecsTool(
  'note_for_next_run',
  async (deps, input, ctx) => {
    const { turn, org, projectId } = await turnPlace(deps, ctx, 'note_for_next_run')
    const asked = input.changes.map((c, i): AskedNoteChange => {
      if (c.note === undefined) return { op: 'add', part: c.part as NonNullable<typeof c.part>, text: checked(c.text as string, i) }
      return c.text === undefined ? { op: 'remove', note: c.note } : { op: 'change', note: c.note, text: checked(c.text, i) }
    })
    const { automation, afterRun } = turn
    const userId = ctx.principal.userId
    const at = new Date(deps.app.now())
    const { held, now } = await inOrg(deps, ctx, org, 'note_for_next_run', async (tx) => {
      const ended = new McpToolFailure('forbidden', 'This automation run has ended; nothing more can be noted from it.')
      if (automation) {
        const run = await lockRun(tx, automation.runId)
        // a call that waited for its person (TRC-9) may come after the run: its words count when the run ended well
        const late = isLetThrough(turn) && run?.status === 'succeeded'
        const going = run?.status === 'running' || (isLetThrough(turn) && run?.status === 'waiting')
        if (!run || !(late || (going && run.threadRef?.agentChatMessageId === turn.messageId))) throw ended
        const row = late ? await readAutomation(tx, run.automationId, { forUpdate: true }) : null
        const held = await holdRunNotes(tx, run, asked, at, late)
        if (held.kind === 'held' && held.changed && row) await auditNotes(tx, { audit: deps.app.auditSink }, { type: 'system', id: null }, row, { ...held.changed, runId: run.id })
        return { held, now: late }
      }
      if (!afterRun) throw new McpToolFailure('forbidden', NO_NOTES)
      if (!(await automationActionsOn(tx, userId, projectId))?.has('automations.manage')) {
        throw new McpToolFailure('forbidden', "Only people who may change the project's automations have notes kept for the next run: say in your answer what an Editor could note on the automation's page.")
      }
      const row = await readAutomation(tx, afterRun.automationId, { forUpdate: true })
      const run = await readRun(tx, afterRun.runId)
      if (!row || row.projectId !== projectId || !run) throw ended
      const held = await holdRunNotes(tx, run, asked, at, true)
      if (held.kind === 'held' && held.changed) await auditNotes(tx, { audit: deps.app.auditSink }, personActor(userId), row, { ...held.changed, runId: run.id })
      return { held, now: true }
    })
    if (held.kind !== 'held') throw refused(held)
    const result = { changes: held.changes, kept: now ? ('now' as const) : ('when_the_run_ends' as const), chars: held.chars, maxChars: AUTOMATION_LIMITS.notesChars }
    const when = now ? 'The next run reads them.' : 'They are kept when this run ends well, and the next run reads them.'
    return { result, text: held.changes === 0 ? 'The notes say this already; nothing changed.' : `Noted ${held.changes === 1 ? 'one change' : `${held.changes} changes`} (${held.chars} of ${result.maxChars} characters). ${when} People see them on the automation's page.` }
  },
  { isTried: true },
)
