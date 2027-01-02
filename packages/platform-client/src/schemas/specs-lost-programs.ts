/**
 * DBR-10 (#1021): programs whose source is lost, recovered from what can be seen of them (docs/specs/lost-programs.md).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/lost-programs                            specs.lostPrograms.list
 * POST   …/lost-programs                                                                        specs.lostPrograms.create
 * GET    …/lost-programs/:programId                                                             specs.lostPrograms.get
 * PATCH  …/lost-programs/:programId                                                             specs.lostPrograms.update
 * DELETE …/lost-programs/:programId                                                             specs.lostPrograms.delete
 * POST   …/lost-programs/:programId/screens                                                     specs.lostPrograms.addScreen
 * PATCH  …/lost-programs/:programId/screens/:screenId                                           specs.lostPrograms.updateScreen
 * DELETE …/lost-programs/:programId/screens/:screenId                                           specs.lostPrograms.deleteScreen
 * POST   …/lost-programs/:programId/screens/:screenId/accept                                    specs.lostPrograms.acceptScreen
 * POST   …/lost-programs/:programId/screens/:screenId/tries                                     specs.lostPrograms.addTry
 * DELETE …/lost-programs/:programId/screens/:screenId/tries/:tryId                              specs.lostPrograms.deleteTry
 * POST   …/lost-programs/:programId/notes                                                       specs.lostPrograms.addNote
 * PATCH  …/lost-programs/:programId/notes/:noteId                                               specs.lostPrograms.updateNote
 * DELETE …/lost-programs/:programId/notes/:noteId                                               specs.lostPrograms.deleteNote
 * POST   …/lost-programs/:programId/session                                                     specs.lostPrograms.startSession
 * POST   …/lost-programs/:programId/session/stop                                                specs.lostPrograms.stopSession
 * POST   …/lost-programs/:programId/document                                                    specs.lostPrograms.writeDocument
 *
 * - **A program** is opened at the address of a test system (`web`), or known from pictures only (`pictures`). Values are
 *   tried only after a person said that it is a test system (409 `conflict`, `details.reason` `not_a_test_system`).
 * - **A screen** has its fields, buttons and messages, the pictures of it (attachments of the target `program_screen`) and
 *   the values that were tried in it. What the agent described waits (`waits`) until a person accepts it; what no page said
 *   (`missing`) is left out then.
 * - **`wanted`** is what is still to be looked at, made from the screens (`@nexgile/spec-model/program-screens`).
 * - **The document** is a feature document. Its rules are made from accepted screens, each with a source of the kind
 *   `observation`, and are in the state `observed` (RUL-2). Written again, what is new comes as suggestions.
 * - An address that is marked as the real system (`production`, or an environment of the kind production in the project's
 *   `.nexgile/browser.json`) is refused with `production_address`, and ends a session that comes to it.
 *
 * Everyone with a role on the project reads; whoever edits its documents changes. While the kill switch
 * `specs.lost_programs` is off, everything can be read (`enabled: false`), nothing changes (403 `feature_disabled`), and a
 * session that runs is stopped.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { AttachmentSummary } from './specs-attachments.ts'

/** As `@nexgile/spec-model/program-screens`, which this package cannot import; a test of platform-api holds them equal. */
export const PROGRAM_FIELD_KINDS = ['text', 'number', 'date', 'choice', 'yes_no', 'file', 'other'] as const
export type ProgramFieldKind = (typeof PROGRAM_FIELD_KINDS)[number]
export const WANTED_KINDS = ['start', 'screen', 'leads', 'limit', 'empty', 'picture'] as const
export type WantedKind = (typeof WANTED_KINDS)[number]

export const LOST_PROGRAM_LIMITS = {
  /** Programs of a project, screens of one, tries of a screen, notes of a program (422 `limit_reached`). */
  programs: 50,
  screens: 100,
  tries: 300,
  notes: 200,
  nameChars: 200,
  aboutChars: 2_000,
  addressChars: 2_048,
  production: 20,
  textChars: 500,
  valueChars: 1_000,
  noteChars: 1_000,
  answerChars: 2_000,
  fields: 100,
  buttons: 100,
  messages: 100,
  options: 50,
  /** The longest text that a field is said to take. */
  maxLength: 10_000_000,
  /** Sessions with the agent that one person starts in an hour. */
  sessionsPerHour: 20,
  /** The list of what to look at, in one answer. */
  wanted: 500,
} as const

const L = LOST_PROGRAM_LIMITS

export const LOST_PROGRAM_KINDS = ['web', 'pictures'] as const
export type LostProgramKind = (typeof LOST_PROGRAM_KINDS)[number]

export const PROGRAM_SESSION_STATUSES = ['queued', 'running', 'done', 'failed', 'stopped'] as const
export type ProgramSessionStatus = (typeof PROGRAM_SESSION_STATUSES)[number]
/** Why a session ended before the agent was done. */
export const PROGRAM_SESSION_ERRORS = [
  'stopped',
  'feature_disabled',
  /** The system of the project was switched off meanwhile: the project can only be read. */
  'project_read_only',
  /** The browser came to an address that is marked as the real system. */
  'production_address',
  /** The program was deleted, or its address changed. */
  'program_changed',
  'time_limit',
  'cost_limit',
  'agent_not_ready',
  'not_allowed',
  'runner_unavailable',
  /** The agent's machine could not start because of a limit of the organisation's plan. */
  'running_limit',
  'runner_time_limit',
  'plan_limit',
  /** A budget in money of the person or the organisation is used up. */
  'budget_ended',
  /** The agent's machine is of an earlier release and does not know these sessions. */
  'runner_old',
  'turn_failed',
  'lost',
] as const
export type ProgramSessionError = (typeof PROGRAM_SESSION_ERRORS)[number]

/** Why a change was refused (409 `conflict`, `details.reason`). */
export const LOST_PROGRAM_REFUSALS = [
  'name_taken',
  'screen_name_taken',
  'production_address',
  /** Nobody said that the program is a test system, so no value may be tried on it. */
  'not_a_test_system',
  'session_running',
  /** The screen has no field, no button and no message. */
  'screen_empty',
  /** No accepted screen has a rule that the document does not have yet. */
  'nothing_new',
  /** The document is approved: it is opened again first. */
  'document_locked',
  /** The document changed while the rules were written into it. */
  'document_changed',
] as const
export type LostProgramRefusal = (typeof LOST_PROGRAM_REFUSALS)[number]

const CONTROLS = /[\p{Cc}\u2028\u2029]/u
// a refinement and no pattern: the agent's tools take the same fields, and some clients read a pattern without its flag
const isLine = (v: string) => !CONTROLS.test(v)
const line = (max: number) => z.string().trim().min(1).max(max).refine(isLine, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Count = z.number().int().min(0)
const Person = z.strictObject({ id: Id, name: z.string().nullable() }).nullable()

export const ProgramField = z.strictObject({
  name: line(L.nameChars),
  kind: z.enum(PROGRAM_FIELD_KINDS),
  /** The most characters that the screen itself lets in. */
  maxLength: z.number().int().min(1).max(L.maxLength).nullable(),
  options: z.array(line(L.nameChars)).max(L.options),
})
export type ProgramField = z.infer<typeof ProgramField>
export const ProgramButton = z.strictObject({
  name: line(L.nameChars),
  /** The name of the screen that it opened, or what it did. */
  leadsTo: line(L.nameChars).nullable(),
})
export type ProgramButton = z.infer<typeof ProgramButton>
export const ProgramMessage = z.strictObject({
  text: line(L.textChars),
  /** What was done before it: "Save is pressed without a customer". */
  when: line(L.textChars).nullable(),
})
export type ProgramMessage = z.infer<typeof ProgramMessage>

const Entry = {
  name: line(L.nameChars),
  /** Where it is in the program: its address, or the way through the menus. */
  place: line(L.addressChars).nullable(),
  fields: z.array(ProgramField).max(L.fields),
  buttons: z.array(ProgramButton).max(L.buttons),
  messages: z.array(ProgramMessage).max(L.messages),
}

export const ProgramTryJson = z.strictObject({
  id: Id,
  field: z.string(),
  /** Empty: the field was left empty. */
  value: z.string(),
  taken: z.boolean(),
  answer: z.string().nullable(),
  /** The agent made it, and nobody accepted its screen since: no rule is made of it yet. */
  waits: z.boolean(),
  /** The agent named an answer that no page said: no rule is made of it. */
  missing: z.boolean(),
  byAgent: z.boolean(),
  /** The picture of the answer, one of the screen's `pictures`. */
  pictureId: Id.nullable(),
  by: Person,
  at: Timestamp,
})
export type ProgramTryJson = z.infer<typeof ProgramTryJson>

export const ProgramScreenJson = z.strictObject({
  id: Id,
  number: z.number().int().min(1),
  version: z.number().int().min(1),
  name: z.string(),
  place: z.string().nullable(),
  fields: z.array(ProgramField).max(L.fields),
  buttons: z.array(ProgramButton).max(L.buttons),
  messages: z.array(ProgramMessage).max(L.messages),
  /** Names and messages that the agent wrote and that no page it opened says. */
  missing: z.array(z.string()),
  /** It has more than what a person accepted: rules come from what was accepted only. */
  waits: z.boolean(),
  /** What the agent named on it is compared with the pages once its session is over: it cannot be accepted before. */
  checking: z.boolean(),
  /** The names and messages that came since it was accepted. */
  added: z.array(z.string()),
  byAgent: z.boolean(),
  by: Person,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Null until a person accepted it. */
  acceptedAt: Timestamp.nullable(),
  acceptedBy: Person,
  pictures: z.array(AttachmentSummary),
  tries: z.array(ProgramTryJson).max(L.tries),
})
export type ProgramScreenJson = z.infer<typeof ProgramScreenJson>

export const WantedThingJson = z.strictObject({
  key: z.string().max(600),
  kind: z.enum(WANTED_KINDS),
  screenId: Id.nullable(),
  /** The screen that is missing (`screen`), the button (`leads`), the field (`limit`, `empty`) or the screen without a picture. */
  name: z.string().nullable(),
  /** Only of a screen that is missing: the button that leads there. */
  button: z.string().nullable(),
  missing: z.enum(['taken', 'refused', 'both', 'larger']).nullable(),
})
export type WantedThingJson = z.infer<typeof WantedThingJson>

export const PROGRAM_NOTE_KINDS = ['wish', 'question', 'aside'] as const
export type ProgramNoteKind = (typeof PROGRAM_NOTE_KINDS)[number]

export const ProgramNote = z.strictObject({
  id: Id,
  /** `wish`: something to look at. `question`: what the screens do not answer. `aside`: an entry of `wanted` that a person set aside, and why. */
  kind: z.enum(PROGRAM_NOTE_KINDS),
  key: z.string().nullable(),
  text: z.string(),
  answer: z.string().nullable(),
  byAgent: z.boolean(),
  by: Person,
  createdAt: Timestamp,
  doneAt: Timestamp.nullable(),
  doneBy: Person,
})
export type ProgramNote = z.infer<typeof ProgramNote>

export const ProgramSession = z.strictObject({
  id: Id,
  status: z.enum(PROGRAM_SESSION_STATUSES),
  error: z.enum(PROGRAM_SESSION_ERRORS).nullable(),
  startedBy: Person,
  stoppedBy: Person,
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  /** What it described and tried. */
  screens: Count,
  tries: Count,
  costUsd: z.number().min(0),
  maxCostUsd: z.number().min(0),
})
export type ProgramSession = z.infer<typeof ProgramSession>

const Program = {
  id: Id,
  version: z.number().int().min(1),
  name: z.string(),
  about: z.string().nullable(),
  kind: z.enum(LOST_PROGRAM_KINDS),
  testAddress: z.string().nullable(),
  /** Who said that it is a test system, and when. */
  test: z.strictObject({ at: Timestamp, by: Person }).nullable(),
  production: z.array(z.string()).max(L.production),
  createdBy: Person,
  createdAt: Timestamp,
  updatedAt: Timestamp,
}

export const LostProgramDocument = z.strictObject({
  id: Id,
  name: z.string(),
  title: z.string(),
  /** Rules that accepted screens give and that the document does not have, not even as a suggestion. */
  waiting: Count,
})
export type LostProgramDocument = z.infer<typeof LostProgramDocument>

export const LostProgram = z.strictObject({
  ...Program,
  enabled: z.boolean(),
  /** The person edits the project. While `enabled` is false they only delete. */
  mayEdit: z.boolean(),
  /** The person may start the agent: they edit the project, its test agent is on, and no session of the project runs. */
  mayStart: z.boolean(),
  /** What the agent may cost at most when it is started now, in US dollars. Absent when it cannot be started, and from an older server. */
  mostUsd: z.number().min(0).optional(),
  /** Its own address is marked as the real system by now: no value may be tried, and no session starts. */
  onProduction: z.boolean(),
  screens: z.array(ProgramScreenJson).max(L.screens),
  /** Without the entries that somebody set aside. */
  wanted: z.array(WantedThingJson).max(L.wanted),
  wantedInAll: Count,
  notes: z.array(ProgramNote).max(L.notes),
  session: ProgramSession.nullable(),
  /** Null until it was written, and after it was deleted. */
  document: LostProgramDocument.nullable(),
  /** Rules that the accepted screens give in all. */
  rules: Count,
})
export type LostProgram = z.infer<typeof LostProgram>

export const LostProgramHead = z.strictObject({
  ...Program,
  screens: Count,
  /** Screens that wait for a person. */
  waiting: Count,
  questions: Count,
  running: z.boolean(),
  documentId: Id.nullable(),
})
export type LostProgramHead = z.infer<typeof LostProgramHead>

export const LostPrograms = z.strictObject({ enabled: z.boolean(), mayEdit: z.boolean(), programs: z.array(LostProgramHead).max(L.programs) })
export type LostPrograms = z.infer<typeof LostPrograms>

const Address = line(L.addressChars)
const Production = z.array(Address).max(L.production)

export const CreateLostProgramBody = z.strictObject({
  name: line(L.nameChars),
  about: text(L.aboutChars).nullable().default(null),
  /** Where the test system opens; null: the program is known from pictures only. */
  testAddress: Address.nullable(),
  /** The person says that it is a test system, where values may be tried. Needed with an address. */
  isTest: z.boolean(),
  production: Production.default([]),
})
export type CreateLostProgramBody = z.input<typeof CreateLostProgramBody>

export const UpdateLostProgramBody = z.strictObject({
  version: z.number().int().min(1),
  name: line(L.nameChars).optional(),
  about: text(L.aboutChars).nullable().optional(),
  testAddress: Address.nullable().optional(),
  isTest: z.boolean().optional(),
  production: Production.optional(),
})
export type UpdateLostProgramBody = z.input<typeof UpdateLostProgramBody>

/** A screen without any field, button or message is a place for its picture: it waits until somebody fills it. */
export const AddProgramScreenBody = z.strictObject(Entry)
export type AddProgramScreenBody = z.input<typeof AddProgramScreenBody>
export const UpdateProgramScreenBody = z.strictObject({ version: z.number().int().min(1), ...Entry })
export type UpdateProgramScreenBody = z.input<typeof UpdateProgramScreenBody>

const TriedValue = z.string().max(L.valueChars).refine(isLine, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const AddProgramTryBody = z.strictObject({
  /** A field of the screen. */
  field: line(L.nameChars),
  value: TriedValue,
  taken: z.boolean(),
  answer: line(L.textChars).nullable(),
  /** The picture of the answer: an attachment of the screen. */
  pictureId: Id.nullable().default(null),
})
export type AddProgramTryBody = z.input<typeof AddProgramTryBody>

export const AddProgramNoteBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('wish'), text: text(L.noteChars) }),
  z.strictObject({ kind: z.literal('question'), text: text(L.noteChars) }),
  z.strictObject({ kind: z.literal('aside'), key: z.string().min(1).max(600), text: text(L.noteChars) }),
])
export type AddProgramNoteBody = z.input<typeof AddProgramNoteBody>

export const UpdateProgramNoteBody = z.strictObject({
  done: z.boolean(),
  /** Of a question. */
  answer: text(L.answerChars).nullable().default(null),
  /** `doneAt` of the note as the person saw it. When somebody settled it or asked again since, the answer is 409 and theirs stays. */
  seenDoneAt: Timestamp.nullable().optional(),
})
export type UpdateProgramNoteBody = z.input<typeof UpdateProgramNoteBody>

export const WrittenProgramDocument = z.strictObject({
  documentId: Id,
  name: z.string(),
  /** False: it was there, and the rules came as suggestions. */
  created: z.boolean(),
  rules: Count,
  program: LostProgram,
})
export type WrittenProgramDocument = z.infer<typeof WrittenProgramDocument>

/** What a source of the kind `observation` names: a screen of a program whose source is lost. */
export const RequirementSourceObservation = z.strictObject({
  /** Null once the program or the screen was deleted: `name` and `quote` of the source stay. */
  program: z.strictObject({ id: Id, name: z.string() }).nullable(),
  screen: z.strictObject({ id: Id, number: z.number().int().min(1), name: z.string() }).nullable(),
  /** A picture of the screen, or of the answer. */
  pictureId: Id.nullable(),
})
export type RequirementSourceObservation = z.infer<typeof RequirementSourceObservation>

// ── what the agent records in a session (the tools `record_screen`, `record_try` and `note_program`) ──

export const SeenProgramScreen = {
  name: line(L.nameChars).describe('What the screen calls itself: its heading, else its title. The same screen always has the same name'),
  address: line(L.addressChars).optional().describe('The address of the page'),
  fields: z
    .array(
      z.strictObject({
        name: line(L.nameChars).describe('Its label as the screen writes it'),
        kind: z.enum(PROGRAM_FIELD_KINDS),
        maxLength: z.number().int().min(1).max(L.maxLength).optional().describe('Only when the page itself limits it: `fill` says so when a value is longer'),
        options: z.array(line(L.nameChars)).max(L.options).optional().describe('Of a choice'),
      }),
    )
    .max(L.fields)
    .default([]),
  buttons: z
    .array(z.strictObject({ name: line(L.nameChars), leadsTo: line(L.nameChars).optional().describe('The name of the screen it opened, once you pressed it') }))
    .max(L.buttons)
    .default([])
    .describe('Buttons, links and entries of menus. Of a button that a list has for each of its records, only the first'),
  messages: z
    .array(z.strictObject({ text: line(L.textChars).describe('Word for word'), when: line(L.textChars).optional().describe('What you did just before it, such as: Save pressed without a customer. Leave it out when you did nothing') }))
    .max(L.messages)
    .default([])
    .describe('Errors, warnings and confirmations that you saw. No labels or headings, and no data of a record'),
}
export const SeenProgramTry = {
  screen: line(L.nameChars).describe('The name of a screen that is recorded'),
  field: line(L.nameChars).describe('One of its fields'),
  value: TriedValue.describe('What you typed; empty when you left it empty'),
  taken: z.boolean().describe('Whether the program took it'),
  answer: line(L.textChars).optional().describe('What the program said, word for word'),
}
export const SeenProgramNote = {
  kind: z.enum(['wish', 'question']).describe('wish: something still to look at. question: what the screens do not answer, for a person'),
  text: text(L.noteChars),
}
/** What `read_program` answers at most: past it, screens come with their name only. */
export const READ_PROGRAM_LIMITS = { chars: 60_000, wanted: 100 } as const

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ProgramParams = ProjectParams.extend({ programId: Id })
const ScreenParams = ProgramParams.extend({ screenId: Id })
const NoteParams = ProgramParams.extend({ noteId: Id })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/lost-programs'
const ONE = `${BASE}/:programId`

export const SPECS_LOST_PROGRAM_ROUTES = {
  'specs.lostPrograms.list': defineRoute({ id: 'specs.lostPrograms.list', method: 'GET', path: BASE, params: ProjectParams, response: LostPrograms, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.create': defineRoute({
    id: 'specs.lostPrograms.create',
    method: 'POST',
    path: BASE,
    params: ProjectParams,
    body: CreateLostProgramBody,
    response: LostProgram,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.lostPrograms.get': defineRoute({ id: 'specs.lostPrograms.get', method: 'GET', path: ONE, params: ProgramParams, response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.update': defineRoute({ id: 'specs.lostPrograms.update', method: 'PATCH', path: ONE, params: ProgramParams, body: UpdateLostProgramBody, response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.delete': defineRoute({ id: 'specs.lostPrograms.delete', method: 'DELETE', path: ONE, params: ProgramParams, response: z.undefined(), status: 204, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.addScreen': defineRoute({
    id: 'specs.lostPrograms.addScreen',
    method: 'POST',
    path: `${ONE}/screens`,
    params: ProgramParams,
    body: AddProgramScreenBody,
    response: z.strictObject({ screenId: Id, program: LostProgram }),
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.lostPrograms.updateScreen': defineRoute({ id: 'specs.lostPrograms.updateScreen', method: 'PATCH', path: `${ONE}/screens/:screenId`, params: ScreenParams, body: UpdateProgramScreenBody, response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.deleteScreen': defineRoute({ id: 'specs.lostPrograms.deleteScreen', method: 'DELETE', path: `${ONE}/screens/:screenId`, params: ScreenParams, response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.acceptScreen': defineRoute({
    id: 'specs.lostPrograms.acceptScreen',
    method: 'POST',
    path: `${ONE}/screens/:screenId/accept`,
    params: ScreenParams,
    body: z.strictObject({ version: z.number().int().min(1) }),
    response: LostProgram,
    auth: 'session',
    scope: 'org',
  }),
  'specs.lostPrograms.addTry': defineRoute({
    id: 'specs.lostPrograms.addTry',
    method: 'POST',
    path: `${ONE}/screens/:screenId/tries`,
    params: ScreenParams,
    body: AddProgramTryBody,
    response: LostProgram,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.lostPrograms.deleteTry': defineRoute({ id: 'specs.lostPrograms.deleteTry', method: 'DELETE', path: `${ONE}/screens/:screenId/tries/:tryId`, params: ScreenParams.extend({ tryId: Id }), response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.addNote': defineRoute({
    id: 'specs.lostPrograms.addNote',
    method: 'POST',
    path: `${ONE}/notes`,
    params: ProgramParams,
    body: AddProgramNoteBody,
    response: LostProgram,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.lostPrograms.updateNote': defineRoute({ id: 'specs.lostPrograms.updateNote', method: 'PATCH', path: `${ONE}/notes/:noteId`, params: NoteParams, body: UpdateProgramNoteBody, response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.deleteNote': defineRoute({ id: 'specs.lostPrograms.deleteNote', method: 'DELETE', path: `${ONE}/notes/:noteId`, params: NoteParams, response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.startSession': defineRoute({
    id: 'specs.lostPrograms.startSession',
    method: 'POST',
    path: `${ONE}/session`,
    params: ProgramParams,
    body: z.strictObject({}),
    response: LostProgram,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.lostPrograms.stopSession': defineRoute({ id: 'specs.lostPrograms.stopSession', method: 'POST', path: `${ONE}/session/stop`, params: ProgramParams, body: z.strictObject({}), response: LostProgram, auth: 'session', scope: 'org' }),
  'specs.lostPrograms.writeDocument': defineRoute({
    id: 'specs.lostPrograms.writeDocument',
    method: 'POST',
    path: `${ONE}/document`,
    params: ProgramParams,
    body: z.strictObject({}),
    response: WrittenProgramDocument,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
} as const
