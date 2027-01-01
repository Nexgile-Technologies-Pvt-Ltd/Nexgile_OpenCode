/**
 * Tests out of real cases, as the connected Runtimes propose them for a project (QUA-3, docs/agents/case-tests.md). Two people of the Runtime
 * have agreed to each one, and made-up data stands in the place of everybody's. Nothing is in the project before somebody takes it over.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/tests/proposals:
 *
 * GET    /                          studio.caseTests.list     studio.project.view
 * GET    /:proposalId               studio.caseTests.get      studio.project.view
 * POST   /:proposalId/take          studio.caseTests.take     studio.package.edit
 * POST   /:proposalId/decline       studio.caseTests.decline  studio.package.edit
 *
 * Both changes can be asked for again when an answer got lost: they answer how it stands.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioFinding } from './studio-finding.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_CASE_TEST_LIMITS = {
  /** Proposals of a project that wait. The Runtimes keep the others, and send them again. */
  open: 200,
  /** Those that somebody has decided about are kept, and the oldest goes when there are more. */
  decided: 500,
  /** Bytes of a proposal: those of a file of a package. */
  testBytes: 1024 * 1024,
  /** Problems of a test in the project, in one answer. */
  problems: 20,
} as const
const L = STUDIO_CASE_TEST_LIMITS

export const STUDIO_CASE_TEST_STATES = ['open', 'taken', 'declined'] as const
export type StudioCaseTestState = (typeof STUDIO_CASE_TEST_STATES)[number]

const VersionNumber = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

export const StudioCaseTestInfo = z.strictObject({
  id: Id,
  title: z.string(),
  state: z.enum(STUDIO_CASE_TEST_STATES),
  /** Where the case ran. `id` null: that Runtime was removed. */
  runtime: z.strictObject({ id: Id.nullable(), name: z.string() }),
  /** The release with which it ran. */
  package: z.string(),
  release: z.string(),
  cameAt: Timestamp,
  /** Null: nobody has decided yet. */
  decided: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }).nullable(),
  /** Where somebody took it over: the file, and the version of the project that was made for it. */
  taken: z.strictObject({ path: z.string(), version: VersionNumber }).nullable(),
})
export type StudioCaseTestInfo = z.infer<typeof StudioCaseTestInfo>

/** All of those, the newest first. */
export const StudioCaseTests = z.strictObject({ open: z.array(StudioCaseTestInfo).max(L.open), decided: z.array(StudioCaseTestInfo).max(L.decided) })
export type StudioCaseTests = z.infer<typeof StudioCaseTests>

export const StudioCaseTest = StudioCaseTestInfo.extend({
  /** The file as it came, or as it would come into the newest version of the project. */
  file: z.strictObject({ path: z.string(), content: z.string() }),
  /** What the check of a package says about the file there, the errors first. Null: the package is too large for it. */
  problems: z.strictObject({ all: z.number().int().min(0), first: z.array(StudioFinding).max(L.problems) }).nullable(),
  /** The newest version of the project. */
  version: VersionNumber,
})
export type StudioCaseTest = z.infer<typeof StudioCaseTest>

const PROPOSALS = '/api/v1/orgs/:orgId/studio/projects/:projectId/tests/proposals'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofProposal = ofProject.extend({ proposalId: Id })

export const STUDIO_CASE_TEST_ROUTES = {
  'studio.caseTests.list': defineRoute({ ...studioRead, id: 'studio.caseTests.list', method: 'GET', path: PROPOSALS, params: ofProject, response: StudioCaseTests }),
  'studio.caseTests.get': defineRoute({ ...studioRead, id: 'studio.caseTests.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROPOSALS}/:proposalId`, params: ofProposal, response: StudioCaseTest }),
  'studio.caseTests.take': defineRoute({ ...studioWrite, id: 'studio.caseTests.take', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${PROPOSALS}/:proposalId/take`, params: ofProposal, response: StudioCaseTestInfo }),
  'studio.caseTests.decline': defineRoute({ ...studioWrite, id: 'studio.caseTests.decline', method: 'POST', repeatable: true, path: `${PROPOSALS}/:proposalId/decline`, params: ofProposal, response: StudioCaseTestInfo }),
} as const
