/**
 * The checks of a spec, or of a product or steering document (SPC-08 step 8): `runSpecChecks` of
 * `@nexgile/spec-model/checks` on the stored Markdown, the same function the web app's Checks tab runs in the
 * browser, so people and agents (SAG-01, HND-01) see the same findings. The server adds ART-23's credential check,
 * which the browser cannot run (`SPEC_SECRET`, naming the rule, never the value).
 *
 * GET /api/v1/orgs/:orgId/specs/:specId/checks           specs.checks.get         specs.document.read (60 a minute a person)
 * GET /api/v1/orgs/:orgId/documents/:documentId/checks   specs.document.checks    specs.document.read (the same limit)
 * GET /api/v1/orgs/:orgId/specs/:specId/traceability     specs.traceability.get   specs.document.read (the same limit)
 *
 * An API contract of the spec (DSI-1) is checked against its standard (`@nexgile/spec-model/contracts/check`): findings
 * of source `contract` with the contract's file name in `document`, on lines of its text.
 *
 * Results are kept per set of document revisions. A run longer than 2 s is stopped: 503 `unavailable` with
 * `Retry-After: 5`, and nothing is kept. The traceability is the same run's (`runSpecChecks`'s `traceability`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { QUALITY_ENTRY_TOPICS } from './specs-quality.ts'
import { SpecDocumentKindSchema } from './specs.ts'

/** Which check found it (`SpecCheckSource`; a test keeps them equal). */
export const SPEC_CHECK_SOURCES = ['grammar', 'ears', 'analysis', 'values', 'variants', 'bugfix', 'migration', 'placeholder', 'quality', 'ai', 'terms', 'sources', 'frontMatter', 'secret', 'contract'] as const

/** One finding (`SpecCheckFinding` of `@nexgile/spec-model/checks`): its code, severity, document and 1-based line. */
export const SpecCheckFinding = z.strictObject({
  code: z.string().max(64),
  source: z.enum(SPEC_CHECK_SOURCES),
  severity: z.enum(['error', 'warning', 'info']),
  // the checks run on a spec's documents and the project's steering, product and system design documents, never on a
  // knowledge note (KB-3)
  file: SpecDocumentKindSchema.exclude(['knowledge']),
  /** The file name of an API contract (DSI-1); absent for every other document. */
  document: z.string().max(100).optional(),
  line: z.number().int().min(1),
  message: z.string().max(4000),
  messageKey: z.string().max(128).optional(),
  values: z.record(z.string(), z.union([z.string().max(4000), z.number()])).optional(),
  criterionId: z.string().max(64).optional(),
  column: z.number().int().min(1).optional(),
  length: z.number().int().min(0).optional(),
  suggestion: z.string().max(4000).optional(),
  /** What the text at `column` can be replaced by (`SPEC_TERM`, DSI-4). */
  replacement: z.string().max(4000).optional(),
  /** What the text at `column` can mean, each as it can be written instead (`SPEC_TWO_WAYS`: "3 April 2027", "4 March 2027"). */
  readings: z.tuple([z.string().max(100), z.string().max(100)]).readonly().optional(),
  /** SCP-5: the topic of the quality targets that puts a number to the vague word (`QUALITY_ENTRY_TOPICS`). */
  qualityTopic: z.enum(QUALITY_ENTRY_TOPICS).optional(),
  /** TRC-7: the place a source is missing at (`SPEC_NO_SOURCE`). */
  anchor: z.string().max(200).optional(),
  /** The source whose passage can be read in two ways (`SPEC_SOURCE_TWO_WAYS`). */
  sourceId: Id.optional(),
  /** #2547: of `SPEC_TWO_WAYS`: the sources of this place that say the same in the same way, while nobody has said of them which is meant. */
  copiedFrom: z.array(Id).max(500).optional(),
})

/**
 * The checks: `findings` in one shape (at most 1,000; `omitted` counts the rest), and each check's own result as
 * `runSpecChecks` returns it (`diagnostics` of `lintSpec`, `earsIssues` of `lintEarsRequirements`, `analysis` of
 * `analyzeRequirements`, `bugfix` of `validateBugfixMd`; lines 1-based), for a client that reads one check.
 */
export const SpecChecksResult = z.strictObject({
  /** The documents checked, at the revisions checked. */
  documents: z.array(z.strictObject({ id: Id, kind: SpecDocumentKindSchema, revision: z.number().int().min(1) })).max(20),
  findings: z.array(SpecCheckFinding).max(1000),
  omitted: z.number().int().min(0),
  diagnostics: z.array(z.unknown()),
  earsIssues: z.array(z.unknown()),
  analysis: z.unknown(),
  bugfix: z.array(z.unknown()).nullable(),
  /** LNG-3: the language each document with criteria was read in, and the checks that language has no words for yet. */
  languages: z.array(z.strictObject({ file: z.enum(['requirements', 'bugfix']), language: z.string().max(8), unavailable: z.array(z.string().max(32)).max(20) })).max(2),
})

/** The most criteria the traceability route lists (`omitted` counts the rest). */
export const MAX_TRACE_CRITERIA = 2000
/** The most tasks listed under one criterion. */
export const MAX_TRACE_TASKS_PER_CRITERION = 50
/** A task title is cut to this many characters. */
export const TRACE_TASK_TITLE_MAX = 300

/** A task of `tasks.md` that names a criterion in its `_Requirements:_`. */
export const SpecTraceTask = z.strictObject({
  id: z.string().max(128),
  title: z.string().max(TRACE_TASK_TITLE_MAX),
  state: z.enum(['pending', 'in_progress', 'done']),
  line: z.number().int().min(1),
})

/**
 * The traceability of a spec (SPC-08 step 7): each criterion of `requirements.md` or `bugfix.md` with the tasks that
 * name it. `covered` of the criteria have a task; the others are the `SPEC104` findings (none while `tasks.md` has
 * no tasks). `hasCriteria` is false for a spec without either document. SPC-10's work items join each task once
 * they exist.
 */
export const SpecTraceabilityResult = z.strictObject({
  documents: z.array(z.strictObject({ id: Id, kind: SpecDocumentKindSchema, revision: z.number().int().min(1) })).max(10),
  hasCriteria: z.boolean(),
  total: z.number().int().min(0),
  covered: z.number().int().min(0),
  tasks: z.number().int().min(0),
  criteria: z
    .array(
      z.strictObject({
        id: z.string().max(128),
        file: z.enum(['requirements', 'bugfix']),
        line: z.number().int().min(1),
        tasks: z.array(SpecTraceTask).max(MAX_TRACE_TASKS_PER_CRITERION),
        /** Tasks past {@link MAX_TRACE_TASKS_PER_CRITERION}. */
        omittedTasks: z.number().int().min(0),
        /** SCP-11: its requirement is "not now", so no task has to name it and `covered` leaves it out. */
        notNow: z.literal(true).optional(),
      }),
    )
    .max(MAX_TRACE_CRITERIA),
  /** Criteria past {@link MAX_TRACE_CRITERIA}. */
  omitted: z.number().int().min(0),
})

export type SpecCheckFinding = z.infer<typeof SpecCheckFinding>
export type SpecTraceabilityResult = z.infer<typeof SpecTraceabilityResult>
export type SpecChecksResult = z.infer<typeof SpecChecksResult>

export const SPECS_CHECKS_ROUTES = {
  'specs.checks.get': defineRoute({
    id: 'specs.checks.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/checks',
    params: z.strictObject({ orgId: Id, specId: Id }),
    response: SpecChecksResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.document.checks': defineRoute({
    id: 'specs.document.checks',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/checks',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: SpecChecksResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.traceability.get': defineRoute({
    id: 'specs.traceability.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/traceability',
    params: z.strictObject({ orgId: Id, specId: Id }),
    response: SpecTraceabilityResult,
    auth: 'session',
    scope: 'org',
  }),
} as const
