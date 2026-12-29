/**
 * RPL-9: closing the old system of a parity plan (`docs/specs/close-old-system.md`; service:
 * `apps/platform-api/src/specs/parity/closing`). Below `/orgs/:orgId/spec-projects/:projectId/parity/:planId/closing`:
 *
 * GET    /                              specs.closing.get             specs.document.read
 * POST   /                              specs.closing.start           specs.document.edit
 * POST   /points                        specs.closing.addPoint        specs.document.edit (201)
 * PATCH  /points/:pointId               specs.closing.updatePoint     specs.document.edit
 * DELETE /points/:pointId               specs.closing.deletePoint     specs.document.edit
 * PUT    /points/:pointId/proof         specs.closing.prove           specs.document.edit
 * POST   /points/:pointId/confirm       specs.closing.confirm         specs.document.edit
 * POST   /work-items                    specs.closing.makeItems       specs.document.edit
 * POST   /proposal                      specs.closing.acceptProposal  specs.document.edit
 * DELETE /proposal                      specs.closing.dropProposal    specs.document.edit
 * POST   /close                         specs.closing.close           specs.project.manage, on the old system's project too
 * POST   /reopen                        specs.closing.reopen          specs.project.manage, on the old system's project too
 * POST   /dates                         specs.closing.addDate         specs.document.edit (201)
 * PATCH  /dates/:dateId                 specs.closing.updateDate      specs.document.read, and the service's own rules
 * DELETE /dates/:dateId                 specs.closing.deleteDate      specs.document.read, and the service's own rules
 * POST   /dates/:dateId/done            specs.closing.doneDate        specs.document.read, and the service's own rules
 * POST   /dates/:dateId/confirm         specs.closing.confirmDate     specs.document.read, and the service's own rules
 *
 * Every answer is the whole list as it is then. The four routes of a date go on for whoever could edit the plan's project
 * before it was closed itself: the archive of the first system outlives the second one.
 *
 * Refusals are 409 `conflict` with `details.reason`, one of `CLOSING_REFUSALS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, ExternalUrl, Id, noBidiControls, Timestamp } from './common.ts'
import { AttachmentSummary } from './specs-attachments.ts'
import { WorkItemRefView } from './specs-work-items.ts'

export const CLOSING_LIMITS = {
  /** Points of one list (422 `limit_reached`, `closing_points`). */
  points: 200,
  /** Dates of one list (422 `limit_reached`, `closing_dates`). */
  dates: 500,
  /** Points of the agent's proposal, and the passages each was found in. */
  proposedPoints: 100,
  sources: 5,
  quoteChars: 500,
  nameChars: 200,
  noteChars: 2_000,
  /** What nobody knows, and why it was closed with open points. */
  unknownChars: 1_000,
  reasonChars: 1_000,
  /** Why and where data is kept, who may read it, the other side of an interface. */
  detailChars: 500,
  proofChars: 2_000,
  checkChars: 1_000,
  keepYears: 100,
  everyYears: 10,
  /** The newest checks of a date that an answer holds. */
  checksShown: 20,
  /** A date that nobody ticked is reminded of again after so many days. */
  remindEveryDays: 30,
} as const

export const CLOSING_KINDS = ['data_keep', 'data_delete', 'account', 'job', 'interface', 'certificate', 'licence', 'monitoring', 'document', 'test_system', 'other'] as const
export type ClosingKind = (typeof CLOSING_KINDS)[number]
/** The kinds whose proof a second person looks at: an archive nobody can read and data that is still there are found late. */
export const CLOSING_SECOND_KINDS = ['data_keep', 'data_delete'] as const satisfies readonly ClosingKind[]
export const needsSecondPerson = (kind: ClosingKind): boolean => (CLOSING_SECOND_KINDS as readonly string[]).includes(kind)
export const CLOSING_DATE_KINDS = ['read_sample', 'delete', 'other'] as const
export type ClosingDateKind = (typeof CLOSING_DATE_KINDS)[number]
export const CLOSING_ROLES = ['owner', 'admin', 'editor'] as const
export type ClosingRole = (typeof CLOSING_ROLES)[number]

/** `details.reason` of the 409s of these routes. */
export const CLOSING_REFUSALS = [
  /** The system is closed: its points stay as they are, and a proof too. */
  'closing_closed',
  'closing_not_closed',
  /** Points have no proof, or nobody else looked at it (`details.points`): it is closed only with a reason. */
  'closing_open_points',
  /** Another person than the one who gave the proof has to look at it. */
  'closing_same_person',
  'closing_no_proof',
  /** The file of the proof is not there yet. */
  'closing_no_file',
  /** It was done, or somebody looked at it. */
  'closing_date_done',
  /** The proposal was answered, or there is a newer one. */
  'closing_proposal_gone',
] as const
export type ClosingRefusal = (typeof CLOSING_REFUSALS)[number]

/** What the activity and the audit log say about a change (`specs.closing.changed`). */
export const CLOSING_CHANGES = [
  'started',
  'point_added',
  'point_changed',
  'point_deleted',
  'proved',
  'proof_taken_back',
  'confirmed',
  'items_made',
  'proposed',
  'proposal_accepted',
  'proposal_refused',
  'date_added',
  'date_changed',
  'date_deleted',
  'date_done',
  'date_failed',
  'date_confirmed',
] as const
export type ClosingChange = (typeof CLOSING_CHANGES)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
// eslint-disable-next-line no-control-regex
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
// a rule and not a pattern: the agent's tool lists its input as JSON Schema, whose patterns know no `\p`
const words = (max: number, controls: (v: string) => boolean) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !controls(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const line = (max: number) => words(max, (v) => !NO_CONTROLS.test(v))
const text = (max: number) => words(max, (v) => TEXT_CONTROLS.test(v))
const Name = line(CLOSING_LIMITS.nameChars)
const Detail = text(CLOSING_LIMITS.detailChars)
const Version = z.number().int().min(1)
const KeepYears = z.number().int().min(1).max(CLOSING_LIMITS.keepYears)
const Day = z.iso.date().refine((d) => d >= '2000-01-01' && d < '2200-01-01', { message: 'must be between 2000 and 2199' })

/** What a point of some kinds says besides its name: `data_keep` the first four, `interface` the last. */
const DetailFields = { keepYears: KeepYears.nullable(), why: Detail.nullable(), where: Detail.nullable(), readers: Detail.nullable(), otherSide: Detail.nullable() }
export const ClosingDetails = z.strictObject(DetailFields)
export type ClosingDetails = z.infer<typeof ClosingDetails>
export const NO_CLOSING_DETAILS: ClosingDetails = { keepYears: null, why: null, where: null, readers: null, otherSide: null }
/** The details a point of this kind has. */
export const closingDetailsOf = (kind: ClosingKind): readonly (keyof ClosingDetails)[] => (kind === 'data_keep' ? ['keepYears', 'why', 'where', 'readers'] : kind === 'interface' ? ['otherSide'] : [])

/** Somebody with an account; one that was deleted has neither id nor name. */
export const ClosingPerson = z.strictObject({ userId: Id.nullable(), name: z.string().nullable() })
export type ClosingPerson = z.infer<typeof ClosingPerson>
const Done = z.strictObject({ by: ClosingPerson, at: Timestamp })

/** A passage a point was found in. Only for who reads that document: for everybody else it is left out. */
export const ClosingSource = z.strictObject({ documentId: Id, projectKey: z.string(), title: z.string(), kind: z.string(), specSlug: z.string().nullable(), name: z.string().nullable(), quote: z.string() })
export type ClosingSource = z.infer<typeof ClosingSource>

export const ClosingPoint = z.strictObject({
  id: Id,
  version: Version,
  kind: z.enum(CLOSING_KINDS),
  /** Where it came from: the usual list, what the project knew when the list was started, the agent, or a person. */
  madeBy: z.enum(['template', 'project', 'agent', 'person']),
  name: z.string(),
  note: z.string().nullable(),
  /** What nobody knows yet. */
  unknown: z.string().nullable(),
  details: ClosingDetails,
  sources: z.array(ClosingSource).max(CLOSING_LIMITS.sources),
  owner: ClosingPerson.nullable(),
  item: WorkItemRefView.nullable(),
  /** `text`: a sentence, the address of a link, or what is said about the file. `file`: null until it is there. */
  proof: z.strictObject({ kind: z.enum(['text', 'link', 'file']), text: z.string(), file: AttachmentSummary.nullable(), ...Done.shape }).nullable(),
  second: Done.nullable(),
  /** It is proved, and where that is needed somebody else looked at the proof. */
  done: z.boolean(),
})
export type ClosingPoint = z.infer<typeof ClosingPoint>

/** One time that it was done: for the day `dueOn`, with what was seen. */
export const ClosingCheck = z.strictObject({ id: Id, dueOn: z.string(), worked: z.boolean(), note: z.string(), ...Done.shape, second: Done.nullable() })
export type ClosingCheck = z.infer<typeof ClosingCheck>

export const ClosingDate = z.strictObject({
  id: Id,
  version: Version,
  kind: z.enum(CLOSING_DATE_KINDS),
  name: z.string(),
  pointId: Id.nullable(),
  /** The day it is due, or was when it is done. */
  dueOn: z.string(),
  /** Null: once. */
  everyYears: z.number().int().min(1).max(CLOSING_LIMITS.everyYears).nullable(),
  /** Who is reminded: whoever has this role on the project on that day. */
  role: z.enum(CLOSING_ROLES),
  doneOn: z.string().nullable(),
  /** The day has come, and nobody did it. */
  due: z.boolean(),
  /** Data was deleted, and nobody else looked at the proof. */
  waitsForSecond: z.boolean(),
  /** The newest first. */
  checks: z.array(ClosingCheck).max(CLOSING_LIMITS.checksShown),
})
export type ClosingDate = z.infer<typeof ClosingDate>

/** A point as the agent proposes it. `fills`: the point of the list it completes; absent, it is another one. */
export const ClosingProposedPoint = z.strictObject({
  kind: z.enum(CLOSING_KINDS),
  name: Name,
  fills: Id.optional(),
  note: text(CLOSING_LIMITS.noteChars).optional(),
  unknown: text(CLOSING_LIMITS.unknownChars).optional(),
  keepYears: KeepYears.optional(),
  why: Detail.optional(),
  where: Detail.optional(),
  readers: Detail.optional(),
  otherSide: Detail.optional(),
  sources: z
    .array(z.strictObject({ documentId: Id, quote: text(CLOSING_LIMITS.quoteChars) }))
    .max(CLOSING_LIMITS.sources)
    .default([]),
})
export type ClosingProposedPoint = z.infer<typeof ClosingProposedPoint>

export const ClosingList = z.strictObject({
  id: Id,
  version: Version,
  points: z.array(ClosingPoint).max(CLOSING_LIMITS.points),
  dates: z.array(ClosingDate).max(CLOSING_LIMITS.dates),
  /** What the agent proposes and nobody answered. */
  proposal: z.strictObject({ id: Id, at: Timestamp, points: z.array(ClosingProposedPoint.extend({ sources: z.array(ClosingSource) })).max(CLOSING_LIMITS.proposedPoints) }).nullable(),
  /** `on`: the day it was switched off. `reason`: why although points were open. */
  closed: z.strictObject({ on: z.string(), reason: z.string().nullable(), ...Done.shape }).nullable(),
})
export type ClosingList = z.infer<typeof ClosingList>

export const Closing = z.strictObject({
  /** The kill switch `specs.closing`. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  /** May close the system and open it again. */
  mayClose: z.boolean(),
  /** May say that a date was done, also when the plan's project is closed itself. */
  mayKeepDates: z.boolean(),
  /** Nobody else may edit the plan's project, so nobody can be the second person of a proof yet. */
  onlyYou: z.literal(true).optional(),
  /** The old system's name. `readOnly`: its project can only be read once the system is closed; not when it is the plan's own project, or gone. */
  old: z.strictObject({ name: z.string(), readOnly: z.boolean() }),
  /** Null until somebody starts the list. */
  list: ClosingList.nullable(),
})
export type Closing = z.infer<typeof Closing>

const Fields = {
  note: text(CLOSING_LIMITS.noteChars).nullable().optional(),
  unknown: text(CLOSING_LIMITS.unknownChars).nullable().optional(),
  details: ClosingDetails.partial().optional(),
  /** Somebody with a role on the plan's project. */
  ownerId: Id.nullable().optional(),
}
export const AddClosingPointBody = z.strictObject({ kind: z.enum(CLOSING_KINDS), name: Name, ...Fields })
export type AddClosingPointBody = z.infer<typeof AddClosingPointBody>
const changes = (b: object) => Object.keys(b).some((k) => k !== 'version')
const NOTHING = { message: 'names nothing to change' }
export const UpdateClosingPointBody = z.strictObject({ version: Version, kind: z.enum(CLOSING_KINDS).optional(), name: Name.optional(), ...Fields }).refine(changes, NOTHING)
export type UpdateClosingPointBody = z.infer<typeof UpdateClosingPointBody>

/** `file`: the file follows as an attachment (target `closing_point`, `targetId`: the point). Null takes the proof back. */
export const ClosingProof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('text'), text: text(CLOSING_LIMITS.proofChars) }),
  z.strictObject({ kind: z.literal('link'), text: ExternalUrl }),
  z.strictObject({ kind: z.literal('file'), text: text(CLOSING_LIMITS.proofChars) }),
])
export type ClosingProof = z.infer<typeof ClosingProof>
export const ProveClosingPointBody = z.strictObject({ version: Version, proof: ClosingProof.nullable() })
export type ProveClosingPointBody = z.infer<typeof ProveClosingPointBody>
const VersionBody = z.strictObject({ version: Version })

const once = (ids: readonly string[]) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length
/** Absent: every point that has no work item and is not done. */
export const MakeClosingItemsBody = z.strictObject({ points: z.array(Id).min(1).max(CLOSING_LIMITS.points).refine(once, { message: 'names one twice' }).optional() })
export type MakeClosingItemsBody = z.infer<typeof MakeClosingItemsBody>

export const CloseSystemBody = z.strictObject({
  version: Version,
  /** The day it was switched off, not in the future. */
  on: Day,
  /** Why it is closed although points are open; needed then, and kept only then. */
  reason: text(CLOSING_LIMITS.reasonChars).optional(),
})
export type CloseSystemBody = z.infer<typeof CloseSystemBody>

const DateFields = { everyYears: z.number().int().min(1).max(CLOSING_LIMITS.everyYears).nullable().optional(), pointId: Id.nullable().optional() }
export const AddClosingDateBody = z.strictObject({ kind: z.enum(CLOSING_DATE_KINDS), name: Name, dueOn: Day, role: z.enum(CLOSING_ROLES), ...DateFields })
export type AddClosingDateBody = z.infer<typeof AddClosingDateBody>
export const UpdateClosingDateBody = z.strictObject({ version: Version, name: Name.optional(), dueOn: Day.optional(), role: z.enum(CLOSING_ROLES).optional(), ...DateFields }).refine(changes, NOTHING)
export type UpdateClosingDateBody = z.infer<typeof UpdateClosingDateBody>
/** `worked` false: it was tried and did not work; the date stays due. */
export const DoneClosingDateBody = z.strictObject({ version: Version, worked: z.boolean(), note: text(CLOSING_LIMITS.checkChars) })
export type DoneClosingDateBody = z.infer<typeof DoneClosingDateBody>

/** Absent `points`: all of them, by their place in the proposal from 1. */
export const AcceptClosingProposalBody = z.strictObject({
  proposalId: Id,
  points: z
    .array(z.number().int().min(1).max(CLOSING_LIMITS.proposedPoints))
    .min(1)
    .max(CLOSING_LIMITS.proposedPoints)
    .refine((n) => new Set(n).size === n.length, { message: 'names one twice' })
    .optional(),
})
export type AcceptClosingProposalBody = z.infer<typeof AcceptClosingProposalBody>
/** The proposal that is refused; a newer one stays. */
export const DropClosingProposalQuery = z.strictObject({ proposalId: Id })

const PlanParams = z.strictObject({ orgId: Id, projectId: Id, planId: Id })
const PointParams = PlanParams.extend({ pointId: Id })
const DateParams = PlanParams.extend({ dateId: Id })
const CLOSING = '/api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/closing'
const POINT = `${CLOSING}/points/:pointId` as const
const DATE = `${CLOSING}/dates/:dateId` as const
const session = { auth: 'session', scope: 'org', response: Closing } as const
const creates = { status: 201, idempotency: 'supported', ...session } as const

export const SPECS_CLOSING_ROUTES = {
  'specs.closing.get': defineRoute({ id: 'specs.closing.get', method: 'GET', path: CLOSING, params: PlanParams, ...session }),
  'specs.closing.start': defineRoute({ id: 'specs.closing.start', method: 'POST', path: CLOSING, params: PlanParams, ...session }),
  'specs.closing.addPoint': defineRoute({ id: 'specs.closing.addPoint', method: 'POST', path: `${CLOSING}/points`, params: PlanParams, body: AddClosingPointBody, ...creates }),
  'specs.closing.updatePoint': defineRoute({ id: 'specs.closing.updatePoint', method: 'PATCH', path: POINT, params: PointParams, body: UpdateClosingPointBody, ...session }),
  'specs.closing.deletePoint': defineRoute({ id: 'specs.closing.deletePoint', method: 'DELETE', path: POINT, params: PointParams, ...session }),
  'specs.closing.prove': defineRoute({ id: 'specs.closing.prove', method: 'PUT', path: `${POINT}/proof`, params: PointParams, body: ProveClosingPointBody, ...session }),
  'specs.closing.confirm': defineRoute({ id: 'specs.closing.confirm', method: 'POST', path: `${POINT}/confirm`, params: PointParams, body: VersionBody, ...session }),
  'specs.closing.makeItems': defineRoute({ id: 'specs.closing.makeItems', method: 'POST', path: `${CLOSING}/work-items`, params: PlanParams, body: MakeClosingItemsBody, ...session }),
  'specs.closing.acceptProposal': defineRoute({ id: 'specs.closing.acceptProposal', method: 'POST', path: `${CLOSING}/proposal`, params: PlanParams, body: AcceptClosingProposalBody, ...session }),
  'specs.closing.dropProposal': defineRoute({ id: 'specs.closing.dropProposal', method: 'DELETE', path: `${CLOSING}/proposal`, params: PlanParams, query: DropClosingProposalQuery, ...session }),
  'specs.closing.close': defineRoute({ id: 'specs.closing.close', method: 'POST', path: `${CLOSING}/close`, params: PlanParams, body: CloseSystemBody, ...session }),
  'specs.closing.reopen': defineRoute({ id: 'specs.closing.reopen', method: 'POST', path: `${CLOSING}/reopen`, params: PlanParams, body: VersionBody, ...session }),
  'specs.closing.addDate': defineRoute({ id: 'specs.closing.addDate', method: 'POST', path: `${CLOSING}/dates`, params: PlanParams, body: AddClosingDateBody, ...creates }),
  'specs.closing.updateDate': defineRoute({ id: 'specs.closing.updateDate', method: 'PATCH', path: DATE, params: DateParams, body: UpdateClosingDateBody, ...session }),
  'specs.closing.deleteDate': defineRoute({ id: 'specs.closing.deleteDate', method: 'DELETE', path: DATE, params: DateParams, ...session }),
  'specs.closing.doneDate': defineRoute({ id: 'specs.closing.doneDate', method: 'POST', path: `${DATE}/done`, params: DateParams, body: DoneClosingDateBody, ...session }),
  'specs.closing.confirmDate': defineRoute({ id: 'specs.closing.confirmDate', method: 'POST', path: `${DATE}/confirm`, params: DateParams, body: VersionBody, ...session }),
} as const
