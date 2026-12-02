/**
 * The checks of a spec, or of a product or steering document (SPC-08 step 8): `runSpecChecks` of
 * `@nexgile/spec-model/checks` on the stored Markdown, the same function the web app's Checks tab runs in the
 * browser, so people and agents (SAG-01, HND-01) see the same findings. The server adds ART-23's credential check,
 * which the browser cannot run (`SPEC_SECRET`, naming the rule, never the value).
 *
 * GET /api/v1/orgs/:orgId/specs/:specId/checks           specs.checks.get        specs.document.read (60 a minute a person)
 * GET /api/v1/orgs/:orgId/documents/:documentId/checks   specs.document.checks   specs.document.read (the same limit)
 *
 * Results are kept per set of document revisions. A run longer than 2 s is stopped: 503 `unavailable` with
 * `Retry-After: 5`, and nothing is kept.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { SpecDocumentKindSchema } from './specs.ts'

/** Which check found it (`SpecCheckSource`; a test keeps them equal). */
export const SPEC_CHECK_SOURCES = ['grammar', 'ears', 'analysis', 'bugfix', 'placeholder', 'frontMatter', 'secret'] as const

/** One finding (`SpecCheckFinding` of `@nexgile/spec-model/checks`): its code, severity, document and 1-based line. */
export const SpecCheckFinding = z.strictObject({
  code: z.string().max(64),
  source: z.enum(SPEC_CHECK_SOURCES),
  severity: z.enum(['error', 'warning', 'info']),
  file: SpecDocumentKindSchema,
  line: z.number().int().min(1),
  message: z.string().max(4000),
  messageKey: z.string().max(128).optional(),
  values: z.record(z.string(), z.union([z.string().max(4000), z.number()])).optional(),
  criterionId: z.string().max(64).optional(),
  column: z.number().int().min(1).optional(),
  length: z.number().int().min(0).optional(),
  suggestion: z.string().max(4000).optional(),
})

/**
 * The checks: `findings` in one shape (at most 1,000; `omitted` counts the rest), and each check's own result as
 * `runSpecChecks` returns it (`diagnostics` of `lintSpec`, `earsIssues` of `lintEarsRequirements`, `analysis` of
 * `analyzeRequirements`, `bugfix` of `validateBugfixMd`; lines 1-based), for a client that reads one check.
 */
export const SpecChecksResult = z.strictObject({
  /** The documents checked, at the revisions checked. */
  documents: z.array(z.strictObject({ id: Id, kind: SpecDocumentKindSchema, revision: z.number().int().min(1) })).max(10),
  findings: z.array(SpecCheckFinding).max(1000),
  omitted: z.number().int().min(0),
  diagnostics: z.array(z.unknown()),
  earsIssues: z.array(z.unknown()),
  analysis: z.unknown(),
  bugfix: z.array(z.unknown()).nullable(),
})

export type SpecCheckFinding = z.infer<typeof SpecCheckFinding>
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
} as const
