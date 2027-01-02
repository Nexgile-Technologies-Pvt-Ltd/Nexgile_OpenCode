/** LRN-3: what the section Notes of an automation works out without a screen (NotesParts.tsx shows it). */
import { AUTOMATION_LIMITS, type AutomationNoteChange, type AutomationNotePart, type AutomationNotes } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const NOTE_PART_KEYS: Readonly<Record<AutomationNotePart, string>> = {
  decided: 'specs.automations.notes.part.decided',
  leave_out: 'specs.automations.notes.part.leaveOut',
  names: 'specs.automations.notes.part.names',
  open: 'specs.automations.notes.part.open',
}

export const VERSIONS_PAGE_SIZE = 10

/** The words a person types: a new note (`no` null), or other words for one that said `was` when they began. */
export interface NoteDraft {
  no: number | null
  part: AutomationNotePart
  was: string
  text: string
}

export const noteDraftChange = (d: NoteDraft): AutomationNoteChange => (d.no === null ? { op: 'add', part: d.part, text: d.text.trim() } : { op: 'change', no: d.no, was: d.was, text: d.text.trim() })

/** A note is one line: pasted lines become one. */
export const noteLine = (text: string): string => text.replace(/(?<!\s)\s*[\r\n]\s*/g, ' ').slice(0, AUTOMATION_LIMITS.noteChars)

/** As the server counts: a character is a character, also outside the first plane. */
const charsOf = (text: string): number => [...text].length

/** The characters the page would have with what is typed now. */
export function charsAfter(page: AutomationNotes, draft: NoteDraft | null): number {
  if (!draft) return page.chars
  const now = draft.no === null ? undefined : page.notes.find((n) => n.no === draft.no)
  return page.chars - (now ? charsOf(now.text) : 0) + charsOf(draft.text.trim())
}

export function notesProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.automations.notes.errors.changed' }
  if (code === 'secret_in_page') return { key: 'specs.automations.notes.errors.secret' }
  if (code === 'limit_reached') return { key: 'specs.automations.notes.errors.full' }
  return specsProblem(error)
}
