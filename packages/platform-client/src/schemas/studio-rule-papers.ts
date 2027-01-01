/**
 * The papers that an assessor asks for (GRD-3, docs/agents/papers-for-an-assessor.md): for each point of a set for an assessment the files that show it,
 * and for each control of the standard behind it the state that somebody gave it, with the reason. All of it goes out as one archive that opens without
 * this product and holds the digest of each file. How it stands with a point itself is in the content rules, like every answer about a law.
 *
 * Under /api/v1/orgs/:orgId/studio/content-rules, behind the switch `studio.gaps.saf`:
 *
 * GET    /papers/:set                       studio.rulePapers.page      audit.read
 * PUT    /papers/:set/states/:point         studio.rulePapers.setState  studio.runtime.manage
 * POST   /papers/:set/files?name=&point=    studio.rulePapers.addFile   studio.runtime.manage   the bytes of one file
 * GET    /papers/:set/files/:fileId         studio.rulePapers.file      audit.read              the bytes again, as they came
 * PUT    /papers/:set/files/:fileId         studio.rulePapers.setPoints studio.runtime.manage   which points it shows
 * DELETE /papers/:set/files/:fileId         studio.rulePapers.delete    studio.runtime.manage
 * GET    /papers/:set/archive               studio.rulePapers.archive   audit.read              everything as a ZIP
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, ForSpreadsheet, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioAudit, studioPeople } from './studio-rights.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_RULE_PAPERS_LIMITS = {
  /** Bytes of one file. */
  fileBytes: 50 * 1024 * 1024,
  /** Files of a set, and their bytes together: a report of a test for weak spots with its pictures has some ten megabytes. */
  files: 1_000,
  bytes: 1024 * 1024 * 1024,
  /** Points that one file shows. A security plan says something about most of them. */
  pointsOfFile: 1_000,
  /** Characters of the reason for a state. */
  reason: 2_000,
  name: 200,
  /** Seconds in which the archive has begun. Its files take as long as they take after that. */
  archiveSeconds: 100,
} as const
const L = STUDIO_RULE_PAPERS_LIMITS

/** The sets that have a page of papers, each with the standard whose controls an assessor goes through. */
export const RULE_PAPERS_SETS = { irap: 'ism' } as const
export type RulePapersSet = keyof typeof RULE_PAPERS_SETS
export const RulePapersSet = z.enum(Object.keys(RULE_PAPERS_SETS) as [RulePapersSet, ...RulePapersSet[]])

/**
 * The seven outcomes of an assessment as the Australian Signals Directorate names them (IRAP common assessment framework). They are stored, so they never
 * change. The words for people are those of ASD too: an assessor looks for them.
 */
export const RULE_CONTROL_STATES = ['effective', 'ineffective', 'alternate', 'not_assessed', 'not_applicable', 'no_visibility', 'not_implemented'] as const
export type RuleControlState = (typeof RULE_CONTROL_STATES)[number]
/** How good the proof is, after the same framework. */
export const RULE_EVIDENCE_GRADES = ['excellent', 'good', 'fair', 'poor'] as const
export type RuleEvidenceGrade = (typeof RULE_EVIDENCE_GRADES)[number]

const Revision = z.number().int().min(1)
/** As the standard counts it, such as "ISM-0393" or "Papers.4". */
export const PaperPoint = z.string().min(1).max(40).regex(/^[A-Za-z][A-Za-z0-9.()-]*$/)
/** A point with its set, because one file can show points of both. */
export const PaperPointOf = z.string().min(3).max(60).regex(/^[a-z][a-z0-9-]{0,18}:[A-Za-z][A-Za-z0-9.()-]*$/)

export const StudioControlState = z.strictObject({
  point: PaperPoint,
  state: z.enum(RULE_CONTROL_STATES),
  evidence: z.enum(RULE_EVIDENCE_GRADES).nullable(),
  reason: z.string(),
  /** The edition of the standard that held when somebody said it, in its own words. A newer one asks to look again. */
  edition: z.string(),
  revision: Revision,
  changedBy: StudioPerson.nullable(),
  changedAt: Timestamp,
})
export type StudioControlState = z.infer<typeof StudioControlState>

export const StudioRulePaper = z.strictObject({
  id: Id,
  name: z.string(),
  /** By its name. Nobody looks into it. */
  type: z.string(),
  bytes: z.number().int().min(1),
  /** SHA-256 of its bytes, as in the list of digests in the archive. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  points: z.array(PaperPointOf).max(L.pointsOfFile),
  revision: Revision,
  addedBy: StudioPerson.nullable(),
  addedAt: Timestamp,
})
export type StudioRulePaper = z.infer<typeof StudioRulePaper>

export const StudioRulePapers = z.strictObject({
  /** Of the standard behind the set. A control that is not here was not looked at yet. */
  states: z.array(StudioControlState).max(5_000),
  /** The newest first. */
  files: z.array(StudioRulePaper).max(L.files),
  /** The reader may give a state, and add and delete files. */
  mayChange: z.boolean(),
})
export type StudioRulePapers = z.infer<typeof StudioRulePapers>

/** Whether a state needs a reason in writing: every one that somebody gave after a look. */
export const needsReason = (state: RuleControlState): boolean => state !== 'not_assessed'
/** Whether a grade of the proof makes sense beside it: somebody has seen something. */
export const hasEvidence = (state: RuleControlState): boolean => state === 'effective' || state === 'ineffective' || state === 'alternate'

export const StudioControlStateChange = z.strictObject({
  state: z.enum(RULE_CONTROL_STATES),
  evidence: z.enum(RULE_EVIDENCE_GRADES).nullable().default(null),
  reason: z.string().trim().max(L.reason).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).default(''),
  /** The change that the person saw. Null: nobody had said anything yet. */
  seen: Revision.nullable(),
}).superRefine(({ state, evidence, reason }, ctx) => {
  if (needsReason(state) && reason === '') ctx.addIssue({ code: 'custom', path: ['reason'], message: 'every state but "not_assessed" needs a reason in writing' })
  if (evidence !== null && !hasEvidence(state)) ctx.addIssue({ code: 'custom', path: ['evidence'], message: `there is no proof beside "${state}"` })
})
export type StudioControlStateChange = z.input<typeof StudioControlStateChange>

/** 409: somebody else was faster. It stands beside it as it is now, or null when it is gone. */
export const StudioRulePapersConflict = z.strictObject({ reason: z.literal('changed'), state: StudioControlState.nullable().optional(), file: StudioRulePaper.nullable().optional() })
export type StudioRulePapersConflict = z.infer<typeof StudioRulePapersConflict>

const params = z.strictObject({ orgId: Id, set: RulePapersSet })
const ofFile = z.strictObject({ orgId: Id, set: RulePapersSet, fileId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/content-rules/papers/:set'
const Name = z.string().min(1).max(L.name).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

export const STUDIO_RULE_PAPERS_ROUTES = {
  'studio.rulePapers.page': defineRoute({ id: 'studio.rulePapers.page', method: 'GET', path: PATH, params, response: StudioRulePapers, ...studioAudit }),
  'studio.rulePapers.setState': defineRoute({
    id: 'studio.rulePapers.setState', method: 'PUT', repeatable: true, path: `${PATH}/states/:point`, params: z.strictObject({ orgId: Id, set: RulePapersSet, point: PaperPoint }), body: StudioControlStateChange, response: StudioControlState,
    ...studioPeople('settings'),
  }),
  'studio.rulePapers.addFile': defineRoute({
    id: 'studio.rulePapers.addFile', method: 'POST', path: `${PATH}/files`, params, query: z.strictObject({ name: Name, point: PaperPointOf }), response: StudioRulePaper, status: 201,
    rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 300 }, maxBodyBytes: L.fileBytes, idempotency: { refuse: 'the same file twice is two files, and each can be deleted' }, ...studioPeople('settings'),
  }),
  'studio.rulePapers.file': defineRoute({
    id: 'studio.rulePapers.file', method: 'GET', path: `${PATH}/files/:fileId`, params: ofFile, response: { kind: 'stream', contentTypes: ['application/octet-stream'] }, answerSeconds: 100, ...studioAudit,
  }),
  'studio.rulePapers.setPoints': defineRoute({
    id: 'studio.rulePapers.setPoints', method: 'PUT', repeatable: true, path: `${PATH}/files/:fileId`, params: ofFile,
    body: z.strictObject({ points: z.array(PaperPointOf).min(1).max(L.pointsOfFile).refine((points) => new Set(points).size === points.length, 'names a point twice'), seen: Revision }), response: StudioRulePaper, ...studioPeople('settings'),
  }),
  'studio.rulePapers.delete': defineRoute({ id: 'studio.rulePapers.delete', method: 'DELETE', repeatable: true, path: `${PATH}/files/:fileId`, params: ofFile, response: z.strictObject({}), ...studioPeople('settings') }),
  'studio.rulePapers.archive': defineRoute({
    id: 'studio.rulePapers.archive', method: 'GET', path: `${PATH}/archive`, params, query: z.strictObject({ timeZone: TimeZone.optional(), separator: ForSpreadsheet }),
    response: { kind: 'stream', contentTypes: ['application/zip'] }, answerSeconds: L.archiveSeconds, ...studioAudit,
  }),
} as const
