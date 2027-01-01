/**
 * The copies of the Runtime that Nexgile runs for a customer, how one is brought back, its versions, and the way out with everything (RDY-7, docs/agents/hosted-runtime.md#backups-and-restore). It belongs to the Runtime of
 * `studio-hosted.ts`, and stands behind the same switch.
 *
 * Under /api/v1/orgs/:orgId/studio/hosted:
 *
 * GET    /copies                       studio.hosted.copies          studio.project.view     the last copy, the moments to go back to, the last tried restore, the version, the window
 * GET    /copies/history               studio.hosted.copiesHistory   studio.project.view     every copy, restore, update or export, the newest first
 * POST   /restores                     studio.hosted.askRestore      studio.hosted.order     an Owner wants a moment back. Nothing begins before a second person says yes
 * POST   /restores/:restoreId/answer   studio.hosted.answerRestore   studio.runtime.manage   another Owner or Admin says yes or no
 * POST   /restores/:restoreId/use      studio.hosted.useRestore      studio.hosted.order     the copy beside the Runtime takes its place
 * POST   /restores/:restoreId/drop     studio.hosted.dropRestore     studio.hosted.order     it is thrown away, or was never wanted
 * PUT    /window                       studio.hosted.setWindow       studio.runtime.manage   when it is updated
 * POST   /updates/:updateId/now        studio.hosted.updateNow       studio.hosted.order     the announced version comes now
 * POST   /exports                      studio.hosted.makeExport      studio.hosted.order     everything in one file, while the Runtime goes on
 * GET    /exports/:exportId            studio.hosted.takeExport      studio.hosted.order     where that file is, for a few minutes
 *
 * What an Owner alone does asks for a sign-in of the last minutes.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { AppLanguageSchema } from './languages.ts'
import { StudioHostedExport } from './studio-hosted.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_HOSTED_COPIES = {
  /** One whole copy a day is kept so long, and the files with their versions. */
  days: 35,
  /** Within so many days it goes back to each moment. */
  everyMomentDays: 7,
  /** A copy is brought back and looked through by the program at least so often. */
  tryDays: 30,
  /** Hours before an update that people hear of it, and before one that closes a hole. */
  noticeHours: 72,
  securityNoticeHours: 4,
  /** Hours in which a second person can say yes. */
  answerHours: 24,
  /** Days for which the copy beside the Runtime can be looked at. */
  lookDays: 3,
  /** Days for which the volume of before is kept, once another one took its place. */
  oldDays: 7,
  /** Days for which the file of an export stays. */
  exportDays: 7,
  reason: 500,
  list: 50,
} as const
const C = STUDIO_HOSTED_COPIES

const Count = z.number().int().min(0)
const line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine(isOneLine, ONE_LINE_MESSAGE)

/** `tried`: the program looked whether a copy is whole. `asked`: people wanted it. `lost`: the volume was lost, and the platform did it by itself. */
export const STUDIO_HOSTED_RESTORES = ['tried', 'asked', 'lost'] as const
export type StudioHostedRestoreKind = (typeof STUDIO_HOSTED_RESTORES)[number]
/**
 * `asked`: it waits for a second person. `making`: the copy is brought back, beside the Runtime. `ready`: people look at it. `using`: it takes the place of the Runtime. Then: `done`; `failed`; `thrown`, by somebody or because its days were
 * over; `refused` by the second person; `withdrawn` by the one who asked; `expired`, because nobody said yes.
 */
export const STUDIO_HOSTED_RESTORE_STATES = ['asked', 'making', 'ready', 'using', 'done', 'failed', 'thrown', 'refused', 'withdrawn', 'expired'] as const
export type StudioHostedRestoreState = (typeof STUDIO_HOSTED_RESTORE_STATES)[number]
/**
 * What did not work. `copy`: it cannot be brought back. `counts`: other rows than when it was made. `tables`: they do not come to the version of now. `record`: the proof of the record, or a file, is not whole. `start`: the Runtime does not begin
 * with it. `run`: the small run did not end well. `broken`: its machine ended again and again. `no_room`: the region was full.
 */
export const STUDIO_HOSTED_RESTORE_PROBLEMS = ['copy', 'counts', 'tables', 'record', 'start', 'run', 'broken', 'no_room'] as const
export type StudioHostedRestoreProblem = (typeof STUDIO_HOSTED_RESTORE_PROBLEMS)[number]

export const StudioHostedRestore = z.strictObject({
  id: Id,
  kind: z.enum(STUDIO_HOSTED_RESTORES),
  state: z.enum(STUDIO_HOSTED_RESTORE_STATES),
  /** The moment to which it goes back. Null: as far as everything was copied, and that is not known yet. */
  moment: Timestamp.nullable(),
  askedBy: StudioPerson.nullable(),
  askedAt: Timestamp,
  reason: z.string().max(C.reason),
  answeredBy: StudioPerson.nullable(),
  answeredAt: Timestamp.nullable(),
  readyAt: Timestamp.nullable(),
  endedBy: StudioPerson.nullable(),
  endedAt: Timestamp.nullable(),
  /** `asked`: until then somebody can say yes. `ready`: until then it can be looked at. */
  until: Timestamp.nullable(),
  /** Where people look at it. */
  address: z.string().max(500).nullable(),
  /** `copy`: the whole copy comes back. `log`: what was done after it. */
  progress: z.strictObject({ phase: z.enum(['copy', 'log']), done: Count, all: Count }).nullable(),
  problem: z.enum(STUDIO_HOSTED_RESTORE_PROBLEMS).nullable(),
  /** What it found, in numbers. Null where nobody counted. */
  found: z.strictObject({ rows: Count.nullable(), runs: Count.nullable(), openRuns: Count.nullable(), files: Count.nullable(), minutes: Count.nullable(), doneSince: Count.nullable() }).nullable(),
  /** Whether this person may say yes or no: another one than the one who asked. */
  mayAnswer: z.boolean(),
})
export type StudioHostedRestore = z.infer<typeof StudioHostedRestore>

/**
 * `announced`: it comes at `beginsAt`. `checking`: the new version works on a copy beside the Runtime. `changing`: it takes its place, and whoever comes waits. Then: `done`; `failed`: the check said no, and nothing was changed; `back`: it did not
 * work in its place, and the version of before works again; `withdrawn`: another one came first.
 */
export const STUDIO_HOSTED_UPDATE_STATES = ['announced', 'checking', 'changing', 'done', 'failed', 'back', 'withdrawn'] as const
export type StudioHostedUpdateState = (typeof STUDIO_HOSTED_UPDATE_STATES)[number]
export const StudioHostedUpdate = z.strictObject({
  id: Id,
  state: z.enum(STUDIO_HOSTED_UPDATE_STATES),
  from: z.string().max(60).nullable(),
  to: z.string().max(60),
  isSecurity: z.boolean(),
  announcedAt: Timestamp,
  beginsAt: Timestamp,
  /** Who said "now". */
  askedBy: StudioPerson.nullable(),
  endedAt: Timestamp.nullable(),
  /** So long whoever came had to wait. */
  heldMs: Count.nullable(),
  /** So long the Runtime will be away, because its tables take longer than whoever comes can wait. Null: nobody notices anything but a pause under a minute. */
  awayMs: Count.nullable(),
  /** What was open when it changed, and how much of it is not there any more. Null: nobody counted. */
  work: z.strictObject({ runs: Count, conversations: Count, lost: Count }).nullable(),
  problem: z.enum(['copy', 'check', 'start']).nullable(),
})
export type StudioHostedUpdate = z.infer<typeof StudioHostedUpdate>

export const STUDIO_HOSTED_COPY_STATES = ['making', 'made', 'failed', 'deleted'] as const
export const StudioHostedCopy = z.strictObject({
  id: Id,
  why: z.enum(['daily', 'update', 'restore']),
  state: z.enum(STUDIO_HOSTED_COPY_STATES),
  /** The moment that it has. Null: it was not made. */
  at: Timestamp.nullable(),
  beganAt: Timestamp,
  bytes: Count.nullable(),
  rows: Count.nullable(),
  /** When nothing of it was left in the place. */
  deletedAt: Timestamp.nullable(),
})
export type StudioHostedCopy = z.infer<typeof StudioHostedCopy>

export const StudioHostedTakeaway = z.strictObject({
  id: Id,
  state: z.enum(['making', 'made', 'failed', 'deleted']),
  askedBy: StudioPerson.nullable(),
  askedAt: Timestamp,
  madeAt: Timestamp.nullable(),
  bytes: Count.nullable(),
  files: Count.nullable(),
  sha256: z.string().length(64).nullable(),
  deletesAt: Timestamp.nullable(),
  deletedAt: Timestamp.nullable(),
})
export type StudioHostedTakeaway = z.infer<typeof StudioHostedTakeaway>

const Window = z.strictObject({
  /** 0 is Sunday. */
  day: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23), timeZone: z.string().max(100),
})
/** As people choose it. */
export const StudioHostedWindowTime = Window.extend({ timeZone: TimeZone })
export type StudioHostedWindowTime = z.infer<typeof StudioHostedWindowTime>

export const StudioHostedCopies = z.strictObject({
  hostedId: Id,
  /** `edits` of the Runtime. */
  edits: Count,
  /** False: this installation has no second place for copies. */
  hasPlace: z.boolean(),
  /** Everything until then is in the second place. Null: nothing yet. */
  copiedUntil: Timestamp.nullable(),
  /** `away`: the second place does not answer. `full`: it takes no more. */
  problem: z.enum(['away', 'full']).nullable(),
  /** The newest whole copy. */
  whole: StudioHostedCopy.nullable(),
  /** Within them it goes back to each moment, the newest first. */
  moments: z.array(z.strictObject({ from: Timestamp, to: Timestamp })).max(200),
  /** To these it goes back exactly, the newest first. */
  days: z.array(z.strictObject({ id: Id, at: Timestamp })).max(200),
  tried: StudioHostedRestore.nullable(),
  /** One that people asked for, or that the platform did by itself: it is under way, or ended in the last 7 days. */
  restore: StudioHostedRestore.nullable(),
  /** Other Owners and Admins, who could say yes to a restore. */
  others: Count,
  version: z.string().max(60).nullable(),
  /** Null: this one is the newest. */
  newest: z.string().max(60).nullable(),
  window: Window.extend({ nextAt: Timestamp }),
  update: StudioHostedUpdate.nullable(),
  lastUpdate: StudioHostedUpdate.nullable(),
  export: StudioHostedTakeaway.nullable(),
})
export type StudioHostedCopies = z.infer<typeof StudioHostedCopies>

export const STUDIO_HOSTED_HISTORY = ['copies', 'restores', 'updates', 'exports'] as const
export type StudioHostedHistoryOf = (typeof STUDIO_HOSTED_HISTORY)[number]
/** One of the four lists has something: the one that was asked for. */
export const StudioHostedHistory = z.strictObject({
  copies: z.array(StudioHostedCopy).max(C.list), restores: z.array(StudioHostedRestore).max(C.list), updates: z.array(StudioHostedUpdate).max(C.list), exports: z.array(StudioHostedTakeaway).max(C.list),
  next: z.string().max(200).nullable(), total: Count,
})
export type StudioHostedHistory = z.infer<typeof StudioHostedHistory>

/** A moment, or one of `days`. */
export const StudioHostedAskRestore = z.strictObject({ hostedId: Id, to: z.union([z.strictObject({ at: Timestamp }), z.strictObject({ copyId: Id })]), reason: line(C.reason).min(3) })
export type StudioHostedAskRestore = z.infer<typeof StudioHostedAskRestore>

const OrgParams = z.strictObject({ orgId: Id })
const RestoreParams = OrgParams.extend({ restoreId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/hosted'
const people = studioPeople('runtimes')
const Nothing = z.strictObject({})
const answers = { response: StudioHostedCopies, ...people } as const

/** What a page shows is what its search finds: a day by the clock of whoever looks (2026-12-12), and the words for a state or a cause in the language of the page. */
export const StudioHostedLookFor = z.strictObject({ find: z.string().trim().max(100).default(''), language: AppLanguageSchema.default('en'), timeZone: TimeZone.default('UTC'), after: z.string().max(200).optional() })

export const STUDIO_HOSTED_COPIES_ROUTES = {
  'studio.hosted.copies': defineRoute({ id: 'studio.hosted.copies', method: 'GET', path: `${PATH}/copies`, params: OrgParams, response: StudioHostedCopies, ...studioRead }),
  /** `find`: a part of a reason, of a name, of a version, of the words for its state, or of a day, such as 2026-12-12. */
  'studio.hosted.copiesHistory': defineRoute({
    id: 'studio.hosted.copiesHistory', method: 'GET', path: `${PATH}/copies/history`, params: OrgParams,
    query: StudioHostedLookFor.extend({ of: z.enum(STUDIO_HOSTED_HISTORY) }), response: StudioHostedHistory, ...studioRead,
  }),
  'studio.hosted.askRestore': defineRoute({ id: 'studio.hosted.askRestore', method: 'POST', path: `${PATH}/restores`, params: OrgParams, body: StudioHostedAskRestore, status: 201, idempotency: 'supported', ...answers }),
  'studio.hosted.answerRestore': defineRoute({ id: 'studio.hosted.answerRestore', method: 'POST', path: `${PATH}/restores/:restoreId/answer`, params: RestoreParams, body: z.strictObject({ yes: z.boolean() }), idempotency: 'supported', ...answers }),
  'studio.hosted.useRestore': defineRoute({ id: 'studio.hosted.useRestore', method: 'POST', path: `${PATH}/restores/:restoreId/use`, params: RestoreParams, body: Nothing, idempotency: 'supported', ...answers }),
  'studio.hosted.dropRestore': defineRoute({ id: 'studio.hosted.dropRestore', method: 'POST', path: `${PATH}/restores/:restoreId/drop`, params: RestoreParams, body: Nothing, idempotency: 'supported', ...answers }),
  'studio.hosted.setWindow': defineRoute({ id: 'studio.hosted.setWindow', method: 'PUT', path: `${PATH}/window`, params: OrgParams, body: StudioHostedWindowTime.extend({ was: Count }), idempotency: 'supported', ...answers }),
  'studio.hosted.updateNow': defineRoute({ id: 'studio.hosted.updateNow', method: 'POST', path: `${PATH}/updates/:updateId/now`, params: OrgParams.extend({ updateId: Id }), body: Nothing, idempotency: 'supported', ...answers }),
  'studio.hosted.makeExport': defineRoute({ id: 'studio.hosted.makeExport', method: 'POST', path: `${PATH}/exports`, params: OrgParams, body: z.strictObject({ hostedId: Id }), status: 201, idempotency: 'supported', ...answers }),
  'studio.hosted.takeExport': defineRoute({ id: 'studio.hosted.takeExport', method: 'GET', path: `${PATH}/exports/:exportId`, params: OrgParams.extend({ exportId: Id }), response: StudioHostedExport, ...people }),
} as const
