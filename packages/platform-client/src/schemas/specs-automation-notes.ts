/**
 * LRN-3: the notes of an automation: what its runs learned, which the next run reads first
 * (docs/specs/automations.md#notes).
 *
 * GET   /api/v1/orgs/:orgId/automations/:automationId/notes           specs.automations.notes         automations.read
 * PATCH /api/v1/orgs/:orgId/automations/:automationId/notes           specs.automations.changeNotes   automations.manage
 * GET   /api/v1/orgs/:orgId/automations/:automationId/notes/versions  specs.automations.noteVersions  automations.read
 * POST  /api/v1/orgs/:orgId/automations/:automationId/notes/restore   specs.automations.restoreNotes  automations.manage
 *
 * One page for each automation that asks the project agent, with at most `AUTOMATION_LIMITS.notes` notes and `notesChars`
 * characters in four parts. A run that ended well adds, changes and removes notes; people do the same by hand, note by note, so two of them and
 * a run lose nothing of each other. A change says the words it was made on (`was`): when they are not there any more, the
 * answer is 409 `version_conflict` and nothing is changed. A note that is gone already is removed once. A page that would be
 * longer than it may be answers 422 `limit_reached`, words that look like a credential 422 `secret_in_page`.
 */
import { z } from 'zod'
import { AUTOMATION_LIMITS, AUTOMATION_NOTE_PARTS } from '../automations.ts'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'

const AutomationParams = z.strictObject({ orgId: Id, automationId: Id })
const Part = z.enum(AUTOMATION_NOTE_PARTS)
const NoteNo = z.number().int().min(1).max(2_147_483_647)

/** The words of one note as somebody sends them: one line. */
export const AutomationNoteText = z
  .string()
  .trim()
  .min(1)
  .max(AUTOMATION_LIMITS.noteChars)
  .regex(/^\P{Cc}*$/u, 'must be one line without control characters')
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/**
 * Where a note's words come from: a run (`runId` null once its record is gone, 90 days after it), or a person (null for a
 * deleted account, and for a change older than the versions that are kept).
 */
export const AutomationNoteSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('run'), runId: Id.nullable(), at: Timestamp }),
  z.strictObject({ kind: z.literal('person'), name: z.string().max(200).nullable(), at: Timestamp }),
])
export type AutomationNoteSource = z.infer<typeof AutomationNoteSource>

export const AutomationNote = z.strictObject({ no: NoteNo, part: Part, text: z.string().max(AUTOMATION_LIMITS.noteChars), source: AutomationNoteSource })
export type AutomationNote = z.infer<typeof AutomationNote>

export const AutomationNotes = z.strictObject({
  /** False: the switch "Do not keep notes" is on. The notes stay, but no run reads or changes them. */
  keeps: z.boolean(),
  /** False for an automation that starts an agent job, a cloud task or a webhook: none of them reads notes. */
  isRead: z.boolean(),
  /** Rises with each change of the page; 0 when nobody wrote a note yet. */
  version: z.number().int().min(0),
  notes: z.array(AutomationNote).max(AUTOMATION_LIMITS.notes),
  chars: z.number().int().min(0),
  /** What runs wanted to write when the page was full: the next run is told to shorten the page first. */
  noRoom: z.array(z.strictObject({ runId: Id, at: Timestamp, part: Part, text: z.string().max(AUTOMATION_LIMITS.noteChars) })).max(100),
  canManage: z.boolean(),
})
export type AutomationNotes = z.infer<typeof AutomationNotes>

export const AutomationNoteChange = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), part: Part, text: AutomationNoteText }),
  z.strictObject({ op: z.literal('change'), no: NoteNo, was: z.string().max(AUTOMATION_LIMITS.noteChars), text: AutomationNoteText }),
  z.strictObject({ op: z.literal('remove'), no: NoteNo, was: z.string().max(AUTOMATION_LIMITS.noteChars) }),
  /** Every note of the page, and what found no room. */
  z.strictObject({ op: z.literal('clear') }),
])
export type AutomationNoteChange = z.infer<typeof AutomationNoteChange>

export const ChangeAutomationNotesBody = z
  .strictObject({
    changes: z.array(AutomationNoteChange).max(50).default([]),
    /** The switch: false is "Do not keep notes". */
    keeps: z.boolean().optional(),
  })
  .refine((b) => b.changes.length > 0 || b.keeps !== undefined, { message: 'changes nothing' })
export type ChangeAutomationNotesBody = z.input<typeof ChangeAutomationNotesBody>

/** One change of the page: whose it was, and which words came and went with it. */
export const AutomationNoteVersion = z.strictObject({
  version: z.number().int().min(1),
  kind: z.enum(['run', 'person', 'restored']),
  runId: Id.nullable(),
  person: z.string().max(200).nullable(),
  restoredVersion: z.number().int().min(0).nullable(),
  at: Timestamp,
  added: z.array(z.strictObject({ part: Part, text: z.string().max(AUTOMATION_LIMITS.noteChars) })).max(AUTOMATION_LIMITS.notes),
  removed: z.array(z.strictObject({ part: Part, text: z.string().max(AUTOMATION_LIMITS.noteChars) })).max(AUTOMATION_LIMITS.notes),
  /** How many notes the page had after it. */
  notes: z.number().int().min(0),
})
export type AutomationNoteVersion = z.infer<typeof AutomationNoteVersion>

export const RestoreAutomationNotesBody = z.strictObject({
  /** The version whose page comes back; 0 is the empty page. */
  version: z.number().int().min(0),
  /** The version the person saw: a later one answers 409 `version_conflict`. */
  seen: z.number().int().min(0),
})
export type RestoreAutomationNotesBody = z.input<typeof RestoreAutomationNotesBody>

export const SPECS_AUTOMATION_NOTE_ROUTES = {
  'specs.automations.notes': defineRoute({
    id: 'specs.automations.notes',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations/:automationId/notes',
    params: AutomationParams,
    response: AutomationNotes,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.changeNotes': defineRoute({
    id: 'specs.automations.changeNotes',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/automations/:automationId/notes',
    params: AutomationParams,
    body: ChangeAutomationNotesBody,
    response: AutomationNotes,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.noteVersions': defineRoute({
    id: 'specs.automations.noteVersions',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations/:automationId/notes/versions',
    params: AutomationParams,
    query: PageQuery,
    response: Page(AutomationNoteVersion),
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.restoreNotes': defineRoute({
    id: 'specs.automations.restoreNotes',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/notes/restore',
    params: AutomationParams,
    body: RestoreAutomationNotesBody,
    response: AutomationNotes,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
