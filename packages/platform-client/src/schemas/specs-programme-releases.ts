/**
 * The releases of a programme and its weekly state (SGN-4.2, docs/specs/programmes.md). A programme release names one
 * release of each project (SCP-4) and shows where each stands, in numbers that lead to the project's own lists. Whoever
 * has no role on a project reads its numbers only while its people publish them to the programme.
 *
 * GET    …/programmes/:programmeId/releases                        specs.programmeReleases.list        project.view on the programme
 * POST   …/programmes/:programmeId/releases                        specs.programmeReleases.create      project.manage on the programme
 * GET    …/programmes/:programmeId/releases/:releaseId             specs.programmeReleases.get         project.view
 * PATCH  …/programmes/:programmeId/releases/:releaseId             specs.programmeReleases.update      project.manage
 * DELETE …/programmes/:programmeId/releases/:releaseId             specs.programmeReleases.delete      project.manage (a planned one)
 * PUT    …/programmes/:programmeId/releases/:releaseId/projects/:projectId  specs.programmeReleases.leaveOut  project.manage
 * POST   …/programmes/:programmeId/releases/:releaseId/freeze      specs.programmeReleases.freeze      project.manage
 * GET    …/programmes/:programmeId/releases/:releaseId/export.csv  specs.programmeReleases.export      project.view
 * GET    …/spec-projects/:projectId/programme-releases             specs.programmeReleases.ofProject   project.manage on the project
 * PUT    …/spec-projects/:projectId/programme-releases/:releaseId  specs.programmeReleases.name        project.manage on the project
 *
 * GET    …/programmes/:programmeId/weeks                           specs.programmeWeeks.list           project.view
 * POST   …/programmes/:programmeId/weeks                           specs.programmeWeeks.write          project.manage (written again from today's numbers)
 * GET    …/programmes/:programmeId/weeks/:weekId                   specs.programmeWeeks.get            project.view
 * PATCH  …/programmes/:programmeId/weeks/:weekId                   specs.programmeWeeks.edit           project.manage
 * POST   …/programmes/:programmeId/weeks/:weekId/send              specs.programmeWeeks.send           project.manage
 * DELETE …/programmes/:programmeId/weeks/:weekId                   specs.programmeWeeks.delete         project.manage (one that was not sent)
 *
 * Changing anything takes a signed-in person: an agent only writes the draft of a week (the tool `write_programme_week`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, SpreadsheetQuery, Timestamp } from './common.ts'
import { RELEASE_LIMITS } from './limits-and-names.ts'
import { PROGRAMME_LIMITS } from './specs-programmes.ts'
import { RELEASE_STATES, ReleaseName, ReleaseNote } from './specs-releases.ts'
import { SpecsRoleSchema } from './specs.ts'

export const PROGRAMME_RELEASE_LIMITS = {
  /** Releases of one programme, planned and frozen. */
  perProgramme: 200,
  /** Characters of a weekly page: one line for each project and each planned release, with the longest names. */
  weekChars: 150_000,
  /** Open points and late requests a frozen release keeps by key, of each project. */
  listed: 500,
} as const
const L = PROGRAMME_RELEASE_LIMITS

const Count = z.number().int().min(0)

/** Where a project stands, counted as its own pages count it. */
export const ProgrammeNumbers = z.strictObject({
  /** The phases of its specs that take an approval, and those that have it. */
  phases: z.strictObject({ approved: Count, total: Count }),
  /** Open points (REG-1) in the state Open. */
  openPoints: Count,
  /** Work items in each of the seven states, whatever the project calls them. */
  items: z.strictObject({ backlog: Count, ready: Count, blocked: Count, in_progress: Count, in_review: Count, done: Count, canceled: Count }),
  /** Test cases, and those whose last result is Fail. */
  tests: z.strictObject({ failed: Count, total: Count }),
  /** Requests to other projects (SGN-5) promised for later than they are needed, or needed before today and not done. */
  lateRequests: Count,
})
export type ProgrammeNumbers = z.infer<typeof ProgrammeNumbers>

/**
 * Whether a project's part can be frozen: `none` (its people named no release), `named` (they did, and have not said that
 * it is ready, or changed it since), `ready`, or `frozen` (that release is frozen already).
 */
export const PROGRAMME_READINESS = ['none', 'named', 'ready', 'frozen'] as const
export type ProgrammeReadiness = (typeof PROGRAMME_READINESS)[number]

export const ProgrammeRelease = z.strictObject({
  id: Id,
  programmeId: Id,
  name: z.string().max(RELEASE_LIMITS.nameChars),
  date: z.iso.date().nullable(),
  note: z.string().max(RELEASE_LIMITS.noteChars),
  state: z.enum(RELEASE_STATES),
  version: z.number().int().min(1),
  createdAt: Timestamp,
  createdByName: z.string().max(200).nullable(),
  frozenAt: Timestamp.nullable(),
  frozenByName: z.string().max(200).nullable(),
  /** Its projects without those left out, and those that are ready or frozen. */
  projects: Count,
  ready: Count,
})
export type ProgrammeRelease = z.infer<typeof ProgrammeRelease>

/** One project in a programme release, as the caller may know it. */
export const ProgrammeReleaseProject = z.strictObject({
  /** Null once the project was deleted for good. */
  id: Id.nullable(),
  name: z.string().max(120),
  /** Null without a role on the project. */
  key: z.string().max(6).nullable(),
  myRole: SpecsRoleSchema.nullable(),
  archived: z.boolean(),
  leftOut: z.boolean(),
  readiness: z.enum(PROGRAMME_READINESS),
  /** The project's own release; null while none is named, and for a caller who may not read its numbers. `id` only with a role. */
  release: z.strictObject({ id: Id.nullable(), name: z.string().max(RELEASE_LIMITS.nameChars), date: z.iso.date().nullable(), frozenAt: Timestamp.nullable() }).nullable(),
  /** Null when the project keeps them to itself, is left out or archived. */
  numbers: ProgrammeNumbers.nullable(),
  /** What a frozen release counted, by key, for a caller with a role on the project. */
  listed: z.strictObject({ openPoints: z.array(z.string().max(20)).max(L.listed), lateRequests: z.array(z.strictObject({ id: Id, key: z.string().max(20) })).max(L.listed) }).optional(),
  /** The caller runs the project: they name its release and say when it is ready. */
  mayName: z.boolean(),
})
export type ProgrammeReleaseProject = z.infer<typeof ProgrammeReleaseProject>

export const ProgrammeReleaseView = z.strictObject({
  release: ProgrammeRelease,
  /** The moment the numbers are of: now, or when it was frozen. */
  at: Timestamp,
  projects: z.array(ProgrammeReleaseProject).max(PROGRAMME_LIMITS.projects),
  /** The sum of the numbers the caller can read, and of how many projects. */
  totals: ProgrammeNumbers,
  counted: Count,
  mayManage: z.boolean(),
})
export type ProgrammeReleaseView = z.infer<typeof ProgrammeReleaseView>

export const ProgrammeReleases = z.strictObject({ items: z.array(ProgrammeRelease).max(L.perProgramme), mayManage: z.boolean() })
export type ProgrammeReleases = z.infer<typeof ProgrammeReleases>

const ReleaseDay = z.iso.date().nullable()
export const CreateProgrammeReleaseBody = z.strictObject({ name: ReleaseName, date: ReleaseDay.optional(), note: ReleaseNote.optional() })
export type CreateProgrammeReleaseBody = z.input<typeof CreateProgrammeReleaseBody>
/** `version` is the one the person saw (409 `version_conflict` otherwise). */
export const UpdateProgrammeReleaseBody = z
  .strictObject({ version: z.number().int().min(1), name: ReleaseName.optional(), date: ReleaseDay.optional(), note: ReleaseNote.optional() })
  .refine((b) => Object.keys(b).length > 1, { message: 'must change something' })
export type UpdateProgrammeReleaseBody = z.input<typeof UpdateProgrammeReleaseBody>
export const LeaveProjectOutBody = z.strictObject({ leftOut: z.boolean() })
export const FreezeProgrammeReleaseBody = z.strictObject({ version: z.number().int().min(1) })

/** Why a project stops the freeze of a programme release (409 `programme_not_ready`, `details.projects`). */
export const PROGRAMME_STOPS = ['no_release', 'not_ready', 'archived', 'blocked', 'empty', 'limit', 'changing'] as const
export type ProgrammeStop = (typeof PROGRAMME_STOPS)[number]
export const ProgrammeNotReady = z.strictObject({ projects: z.array(z.strictObject({ id: Id, name: z.string().max(120), reason: z.enum(PROGRAMME_STOPS) })).max(PROGRAMME_LIMITS.projects) })
export type ProgrammeNotReady = z.infer<typeof ProgrammeNotReady>

/** A planned release of a programme the project is in, as the project's Owners and Admins read it. */
export const ProjectProgrammeRelease = z.strictObject({
  id: Id,
  programmeId: Id,
  name: z.string().max(RELEASE_LIMITS.nameChars),
  date: z.iso.date().nullable(),
  leftOut: z.boolean(),
  readiness: z.enum(PROGRAMME_READINESS),
  projectRelease: z.strictObject({ id: Id, name: z.string().max(RELEASE_LIMITS.nameChars), version: z.number().int().min(1) }).nullable(),
})
export type ProjectProgrammeRelease = z.infer<typeof ProjectProgrammeRelease>
export const ProjectProgrammeReleases = z.strictObject({ items: z.array(ProjectProgrammeRelease).max(PROGRAMME_LIMITS.perOrg * L.perProgramme) })
export type ProjectProgrammeReleases = z.infer<typeof ProjectProgrammeReleases>
/**
 * The project's release for it, or null for none. `readyVersion`: the version of that release the person says is ready
 * (409 `version_conflict` when it was changed since), which lets the programme's people freeze it as it is then; null
 * while it is not.
 */
export const NameProjectReleaseBody = z
  .strictObject({ projectReleaseId: Id.nullable(), readyVersion: z.number().int().min(1).nullable() })
  .refine((b) => b.projectReleaseId !== null || b.readyVersion === null, { message: 'needs a release', path: ['readyVersion'] })
export type NameProjectReleaseBody = z.input<typeof NameProjectReleaseBody>

// ---- the weekly state ----

/** Who wrote the text of a week: the server, from the numbers alone; the agent; or a person who changed it. */
export const PROGRAMME_WEEK_WRITERS = ['numbers', 'agent', 'person'] as const
export type ProgrammeWeekWriter = (typeof PROGRAMME_WEEK_WRITERS)[number]

export const ProgrammeWeekSummary = z.strictObject({
  id: Id,
  /** The day its numbers are of. */
  day: z.iso.date(),
  writtenBy: z.enum(PROGRAMME_WEEK_WRITERS),
  /** Null while it waits for a person to send it. */
  sentAt: Timestamp.nullable(),
  sentByName: z.string().max(200).nullable(),
})
export type ProgrammeWeekSummary = z.infer<typeof ProgrammeWeekSummary>
export const ProgrammeWeek = ProgrammeWeekSummary.extend({
  version: z.number().int().min(1),
  /** The day of the week it is compared with; null for the first one. */
  since: z.iso.date().nullable(),
  markdown: z.string().max(L.weekChars),
  /** Numbers in the text that are none of this week's or the last one's, for the person who sends it. */
  unknownNumbers: z.array(z.string().max(40)).max(50),
  mayManage: z.boolean(),
})
export type ProgrammeWeek = z.infer<typeof ProgrammeWeek>
/** The one that waits first, then the sent ones, newest first. */
export const ProgrammeWeeks = Page(ProgrammeWeekSummary).extend({ mayManage: z.boolean() })
export type ProgrammeWeeks = z.infer<typeof ProgrammeWeeks>

const WeekText = z
  .string()
  .max(L.weekChars)
  .regex(/^(?:[^\p{Cc}]|[\t\n\r])*$/u, { message: 'must not contain control characters other than line breaks and tabs' })
  .refine((v) => v.trim() !== '', { message: 'must not be empty' })
/** 422 `week_sentence_unproven` (`details.sentences`) while a sentence has neither a number nor a link. */
export const EditProgrammeWeekBody = z.strictObject({ version: z.number().int().min(1), markdown: WeekText })
export type EditProgrammeWeekBody = z.input<typeof EditProgrammeWeekBody>
export const SendProgrammeWeekBody = z.strictObject({ version: z.number().int().min(1) })

const ORG = '/api/v1/orgs/:orgId'
const RELEASES = `${ORG}/programmes/:programmeId/releases`
const WEEKS = `${ORG}/programmes/:programmeId/weeks`
const OF_PROJECT = `${ORG}/spec-projects/:projectId/programme-releases`
const ProgrammeParams = z.strictObject({ orgId: Id, programmeId: Id })
const ReleaseParams = ProgrammeParams.extend({ releaseId: Id })
const WeekParams = ProgrammeParams.extend({ weekId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PROGRAMME_RELEASE_ROUTES = {
  'specs.programmeReleases.list': defineRoute({ id: 'specs.programmeReleases.list', method: 'GET', path: RELEASES, params: ProgrammeParams, response: ProgrammeReleases, ...session }),
  'specs.programmeReleases.create': defineRoute({ id: 'specs.programmeReleases.create', method: 'POST', path: RELEASES, params: ProgrammeParams, body: CreateProgrammeReleaseBody, response: ProgrammeRelease, status: 201, idempotency: 'supported', ...session }),
  'specs.programmeReleases.get': defineRoute({ id: 'specs.programmeReleases.get', method: 'GET', path: `${RELEASES}/:releaseId`, params: ReleaseParams, response: ProgrammeReleaseView, ...session }),
  'specs.programmeReleases.update': defineRoute({ id: 'specs.programmeReleases.update', method: 'PATCH', path: `${RELEASES}/:releaseId`, params: ReleaseParams, body: UpdateProgrammeReleaseBody, response: ProgrammeRelease, ...session }),
  'specs.programmeReleases.delete': defineRoute({ id: 'specs.programmeReleases.delete', method: 'DELETE', path: `${RELEASES}/:releaseId`, params: ReleaseParams, response: z.undefined(), status: 204, ...session }),
  'specs.programmeReleases.leaveOut': defineRoute({ id: 'specs.programmeReleases.leaveOut', method: 'PUT', path: `${RELEASES}/:releaseId/projects/:projectId`, params: ReleaseParams.extend({ projectId: Id }), body: LeaveProjectOutBody, response: ProgrammeReleaseView, ...session }),
  'specs.programmeReleases.freeze': defineRoute({ id: 'specs.programmeReleases.freeze', method: 'POST', path: `${RELEASES}/:releaseId/freeze`, params: ReleaseParams, body: FreezeProgrammeReleaseBody, response: ProgrammeReleaseView, ...session }),
  'specs.programmeReleases.export': defineRoute({ id: 'specs.programmeReleases.export', method: 'GET', path: `${RELEASES}/:releaseId/export.csv`, params: ReleaseParams, query: SpreadsheetQuery, response: { kind: 'stream', contentTypes: ['text/csv'] }, ...session }),
  'specs.programmeReleases.ofProject': defineRoute({ id: 'specs.programmeReleases.ofProject', method: 'GET', path: OF_PROJECT, params: ProjectParams, response: ProjectProgrammeReleases, ...session }),
  'specs.programmeReleases.name': defineRoute({ id: 'specs.programmeReleases.name', method: 'PUT', path: `${OF_PROJECT}/:releaseId`, params: ProjectParams.extend({ releaseId: Id }), body: NameProjectReleaseBody, response: ProjectProgrammeRelease, ...session }),
  'specs.programmeWeeks.list': defineRoute({ id: 'specs.programmeWeeks.list', method: 'GET', path: WEEKS, params: ProgrammeParams, query: PageQuery, response: ProgrammeWeeks, ...session }),
  'specs.programmeWeeks.write': defineRoute({ id: 'specs.programmeWeeks.write', method: 'POST', path: WEEKS, params: ProgrammeParams, response: ProgrammeWeek, ...session }),
  'specs.programmeWeeks.get': defineRoute({ id: 'specs.programmeWeeks.get', method: 'GET', path: `${WEEKS}/:weekId`, params: WeekParams, response: ProgrammeWeek, ...session }),
  'specs.programmeWeeks.edit': defineRoute({ id: 'specs.programmeWeeks.edit', method: 'PATCH', path: `${WEEKS}/:weekId`, params: WeekParams, body: EditProgrammeWeekBody, response: ProgrammeWeek, ...session }),
  'specs.programmeWeeks.send': defineRoute({ id: 'specs.programmeWeeks.send', method: 'POST', path: `${WEEKS}/:weekId/send`, params: WeekParams, body: SendProgrammeWeekBody, response: ProgrammeWeek, ...session }),
  'specs.programmeWeeks.delete': defineRoute({ id: 'specs.programmeWeeks.delete', method: 'DELETE', path: `${WEEKS}/:weekId`, params: WeekParams, response: z.undefined(), status: 204, ...session }),
} as const
